// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `Cfg(IN := 1);` where `Cfg` is a PROPERTY of type REFERENCE TO a function
 * block calls the block it refers to. Written as
 *
 *   __CALLED_FB_0 REF= Cfg;  __CALLED_FB_0(IN := 1);
 *
 * with a VAR_TEMP of the PROPERTY's type, so the getter runs once and the call
 * is checked as one through any reference. The PROPERTY may be the block's own
 * (`Cfg`, `THIS^.Cfg`) or another instance's (`a.b[1].Cfg`, `GVL.f.Cfg`).
 */

import type {
  AccessStep,
  CallResultAccessExpression,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallStatement,
  InterfaceDeclaration,
  MethodCallExpression,
  MethodDeclaration,
  PropertyDeclaration,
  Statement,
  TypeReference,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import {
  blockNamed,
  typeNamed,
  declarationNamed,
} from "../frontend/declaration-index.js";
import type {
  LibraryFBEntry,
  LibraryInterfaceEntry,
  LibraryManifest,
  LibraryTypeEntry,
} from "../library/library-manifest.js";
import type { TestFile } from "../testing/test-model.js";
import type { CompileError } from "../types.js";
import { rewriteStatementLists } from "./lower-super-call.js";

type LibraryBlockLookup = (
  upper: string,
  fromLibrary?: string,
  fromBlock?: string,
) => (LibraryFBEntry & { library: string }) | undefined;

/** What a member or variable is declared as, as far as a call through it needs. */
interface Declared {
  name: string;
  /** Its reference levels, outermost first. */
  refs: readonly string[];
  /** An ARRAY's element. */
  element?: Declared;
  isProperty?: true;
  /** THIS or SUPER, with or without `^`. */
  isSelf?: true;
}

type RecordedType = Pick<
  TypeReference,
  | "referenceChain"
  | "arrayDimensions"
  | "elementTypeName"
  | "elementReferenceChain"
> & { referenceKind?: string };

const shaped = (name: string, t: RecordedType): Declared => ({
  name,
  refs:
    t.referenceChain ??
    (t.referenceKind === undefined || t.referenceKind === "none"
      ? []
      : [t.referenceKind]),
  ...(t.arrayDimensions !== undefined
    ? {
        element: {
          name: t.elementTypeName ?? "",
          refs: t.elementReferenceChain ?? [],
        },
      }
    : {}),
});

const declared = (t: TypeReference): Declared => shaped(t.name, t);

const ofLibrary = (t: RecordedType & { type: string }): Declared =>
  shaped(t.type, t);

/** What the library TYPE `t` stands for; undefined for one that is no alias or ARRAY. */
function aliasTarget(t: LibraryTypeEntry): Declared | undefined {
  if (t.kind !== "alias") return undefined;
  const shape = t.referenceShape ?? t.referenceArray;
  if (shape !== undefined) return ofLibrary(shape);
  for (const [name, kind] of [
    [t.referenceTarget, "reference_to"],
    [t.pointerTarget, "pointer_to"],
    [t.refTarget, "ref_to"],
  ] as const) {
    if (name !== undefined) return { name, refs: [kind] };
  }
  if (t.elementTypeName !== undefined) {
    return {
      name: t.name,
      refs: t.referenceKind !== undefined ? [t.referenceKind] : [],
      element: {
        name: t.elementTypeName,
        refs: t.elementReferenceChain ?? [],
      },
    };
  }
  return t.baseType !== undefined && t.baseType !== t.name
    ? { name: t.baseType, refs: [] }
    : undefined;
}

function variableIn(
  blocks: readonly VarBlock[],
  upper: string,
): Declared | undefined {
  for (const block of blocks) {
    for (const d of block.declarations) {
      if (d.names.some((n) => n.toUpperCase() === upper)) {
        return declared(d.type);
      }
    }
  }
  return undefined;
}

const propertyIn = (
  properties: readonly PropertyDeclaration[],
  upper: string,
): Declared | undefined => {
  const found = properties.find(
    (p) => p.name.toUpperCase() === upper && p.getter !== undefined,
  );
  return found && { ...declared(found.type), isProperty: true };
};

/** The block and variables the names of a body are looked up in. */
interface BodyScope {
  fb: FunctionBlockDeclaration | undefined;
  /** The block or PROGRAM whose METHODs a bare call names. */
  owner: string | undefined;
  locals: readonly VarBlock[];
}

/** Where a path ends. */
interface Walked {
  at: Declared;
  /** A PROPERTY giving an address is before the end. */
  behind: boolean;
  /** A PROPERTY is before the end. */
  property: boolean;
}

const pathOf = (e: VariableExpression): AccessStep[] => [
  { kind: "field", name: e.name },
  ...(e.accessChain ?? [
    ...(e.subscripts.length > 0
      ? [{ kind: "subscript" as const, indices: e.subscripts }]
      : []),
    ...e.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ...(e.isDereference ? [{ kind: "dereference" as const }] : []),
  ]),
];

const fieldNames = (steps: readonly AccessStep[]): string[] =>
  steps.flatMap((s) => (s.kind === "field" ? [s.name] : []));

/** `F().a.P` of the call `F().a.P(...)`, undefined for any other receiver. */
function resultMember(
  call: MethodCallExpression,
): CallResultAccessExpression | undefined {
  const { object } = call;
  const member: AccessStep = { kind: "field", name: call.methodName };
  if (object.kind === "CallResultAccessExpression") {
    return {
      ...object,
      sourceSpan: call.sourceSpan,
      accessChain: [...object.accessChain, member],
    };
  }
  if (
    object.kind !== "FunctionCallExpression" &&
    object.kind !== "MethodCallExpression"
  ) {
    return undefined;
  }
  return {
    kind: "CallResultAccessExpression",
    sourceSpan: call.sourceSpan,
    call: object,
    accessChain: [member],
    selectorSpan: call.methodNameSpan ?? call.sourceSpan,
  };
}

class PropertyCalls {
  constructor(
    private readonly unit: CompilationUnit,
    private readonly libraries: readonly LibraryManifest[],
    private readonly libraryBlock: LibraryBlockLookup,
  ) {
    const aliases = new Map<string, Declared>();
    for (const type of libraries.flatMap((l) => l.types)) {
      const upper = type.name.toUpperCase();
      const target = aliasTarget(type);
      if (
        target !== undefined &&
        !aliases.has(upper) &&
        blockNamed(unit, upper) === undefined
      ) {
        aliases.set(upper, target);
      }
    }
    this.libraryAliases = aliases;
  }

  /** The alias and ARRAY types of the libraries, by upper-cased name; a block of the sources hides one. */
  private readonly libraryAliases: ReadonlyMap<string, Declared>;

  /** The type `t` stands for, through aliases and ARRAY types. */
  private through(t: Declared | undefined): Declared | undefined {
    let at = t;
    for (let i = 0; at !== undefined && i < 32; i++) {
      if (at.element !== undefined || at.isSelf === true) return at;
      const definition = typeNamed(
        this.unit,
        at.name.toUpperCase(),
      )?.definition;
      let next: Declared | undefined;
      if (definition?.kind === "TypeReference") {
        next = declared(definition);
      } else if (definition?.kind === "ArrayDefinition") {
        next = {
          name: at.name,
          refs: [],
          element: declared(definition.elementType),
        };
      } else if (definition === undefined) {
        next = this.libraryAliases.get(at.name.toUpperCase());
      }
      if (next === undefined) return at;
      at = {
        ...next,
        refs: [...at.refs, ...next.refs],
        ...(at.isProperty === true ? { isProperty: true as const } : {}),
      };
    }
    return at;
  }

  /** Member `upper` of block or interface `owner` (with its bases), or field of a STRUCT. */
  private member(owner: string, upper: string): Declared | undefined {
    const struct = typeNamed(this.unit, owner.toUpperCase())?.definition;
    if (struct?.kind === "StructDefinition") {
      const field = struct.fields.find((f) =>
        f.names.some((n) => n.toUpperCase() === upper),
      );
      return field && declared(field.type);
    }
    if (blockNamed(this.unit, owner.toUpperCase()) === undefined) {
      const entry = this.libraries
        .flatMap((l) => l.types)
        .find(
          (t) =>
            t.kind === "struct" && t.name.toUpperCase() === owner.toUpperCase(),
        );
      const field = entry?.fields?.find((f) => f.name.toUpperCase() === upper);
      if (field !== undefined) return ofLibrary(field);
    }
    // A PROGRAM a test declares an instance of
    const program = declarationNamed(this.unit.programs, owner.toUpperCase());
    if (program !== undefined) return variableIn(program.varBlocks, upper);
    return this.inChain(
      owner,
      (own) =>
        propertyIn(own.properties, upper) ??
        (own.kind === "FunctionBlockDeclaration"
          ? variableIn(own.varBlocks, upper)
          : undefined),
      (entry) => {
        const property = (entry.properties ?? []).find(
          (p) => p.name.toUpperCase() === upper && p.get === true,
        );
        if (property !== undefined) {
          return { ...ofLibrary(property.type), isProperty: true };
        }
        const variable =
          "inputs" in entry
            ? [
                ...entry.inputs,
                ...entry.outputs,
                ...entry.inouts,
                ...(entry.locals ?? []),
              ].find((v) => v.name.toUpperCase() === upper)
            : undefined;
        // A variable's entry is itself a LibraryVarType
        return variable && ofLibrary(variable);
      },
    );
  }

  /** What METHOD `upper` of block, INTERFACE or PROGRAM `owner` (with its bases) returns. */
  private methodResult(owner: string, upper: string): Declared | undefined {
    const returned = (
      methods: readonly MethodDeclaration[],
    ): Declared | undefined => {
      const type = declarationNamed(methods, upper)?.returnType;
      return type && declared(type);
    };
    const program = declarationNamed(this.unit.programs, owner.toUpperCase());
    if (program !== undefined) return returned(program.methods);
    return this.inChain(
      owner,
      (own) => returned(own.methods),
      (entry) => {
        const type = entry.methods?.find(
          (m) => m.name.toUpperCase() === upper,
        )?.returnType;
        return type && ofLibrary(type);
      },
    );
  }

  /** The first answer for the block or INTERFACE `owner` and, in turn, its bases. */
  private inChain(
    owner: string,
    inSources: (
      own: FunctionBlockDeclaration | InterfaceDeclaration,
    ) => Declared | undefined,
    inLibrary: (
      entry: LibraryFBEntry | LibraryInterfaceEntry,
    ) => Declared | undefined,
  ): Declared | undefined {
    const seen = new Set<string>();
    const open = [owner.toUpperCase()];
    let library: string | undefined;
    let from: string | undefined;
    for (let name = open.pop(); name !== undefined; name = open.pop()) {
      if (seen.has(name)) continue;
      seen.add(name);
      const fb = from === undefined ? blockNamed(this.unit, name) : undefined;
      if (fb !== undefined) {
        const found = inSources(fb);
        if (found !== undefined) return found;
        if (fb.extends !== undefined) open.push(fb.extends.toUpperCase());
        continue;
      }
      const itf = declarationNamed(this.unit.interfaces, name);
      if (itf !== undefined) {
        const found = inSources(itf);
        if (found !== undefined) return found;
        open.push(...(itf.extends ?? []).map((e) => e.toUpperCase()));
        continue;
      }
      const block = this.libraryBlock(name, library, from);
      const entry =
        block ??
        this.libraries
          .flatMap((l) => l.interfaces ?? [])
          .find((i) => i.name.toUpperCase() === name);
      const found = entry && inLibrary(entry);
      if (found !== undefined) return found;
      if (block === undefined) {
        open.push(
          ...((entry as LibraryInterfaceEntry | undefined)?.extends ?? []).map(
            (e) => e.toUpperCase(),
          ),
        );
        continue;
      }
      library = block.library;
      from = name;
      if (block.extends !== undefined) open.push(block.extends.toUpperCase());
    }
    return undefined;
  }

  /** What FUNCTION `upper` returns; `library` names the one it is qualified by. */
  private functionResult(
    upper: string,
    library: string | undefined,
  ): Declared | undefined {
    const own =
      library === undefined
        ? declarationNamed(this.unit.functions, upper)
        : undefined;
    if (own !== undefined) {
      return own.returnType && declared(own.returnType);
    }
    for (const l of this.libraries) {
      if (library !== undefined && l.name !== library) continue;
      const entry = l.functions.find((f) => f.name.toUpperCase() === upper);
      if (entry === undefined) continue;
      if (entry.returnType === undefined) return undefined;
      const { returnReferenceChain, returnReferenceKind } = entry;
      return ofLibrary({
        ...entry.returnArray,
        type: entry.returnType,
        ...(returnReferenceKind !== undefined
          ? { referenceKind: returnReferenceKind }
          : {}),
        ...(returnReferenceChain !== undefined
          ? { referenceChain: returnReferenceChain }
          : {}),
      });
    }
    return undefined;
  }

  /** What `expr` is, for a call, an access on its result or a variable. */
  private typeOf(expr: Expression, scope: BodyScope): Declared | undefined {
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.typeOf(expr.expression, scope);
      case "VariableExpression":
        return this.reached(pathOf(expr), scope, expr.globalDot !== undefined)
          ?.at;
      case "CallResultAccessExpression":
        return this.walk(this.typeOf(expr.call, scope), expr.accessChain)?.at;
      case "MethodCallExpression": {
        const owner = this.instanceType(this.typeOf(expr.object, scope));
        return owner === undefined
          ? undefined
          : this.through(
              this.methodResult(owner, expr.methodName.toUpperCase()),
            );
      }
      case "FunctionCallExpression": {
        if (expr.instance !== undefined) return undefined;
        const steps = expr.functionName.split(".");
        const upper = steps.pop()!.toUpperCase();
        if (steps.length === 0) {
          return this.through(
            (scope.owner !== undefined &&
            expr.globalDot === undefined &&
            blockNamed(
              this.unit,
              scope.owner.toUpperCase(),
            )?.functionsPastPrivate?.has(upper) !== true
              ? this.methodResult(scope.owner, upper)
              : undefined) ?? this.functionResult(upper, expr.namespaceLibrary),
          );
        }
        const path = steps.map((name): AccessStep => ({ kind: "field", name }));
        const isGlobal =
          expr.globalDot !== undefined || expr.globalList !== undefined;
        const owner =
          steps.length === 1 &&
          this.reached(path, scope, isGlobal) === undefined
            ? declarationNamed(this.unit.programs, steps[0]!.toUpperCase())
                ?.name
            : this.instanceType(this.reached(path, scope, isGlobal)?.at);
        return owner === undefined
          ? undefined
          : this.through(this.methodResult(owner, upper));
      }
      default:
        return undefined;
    }
  }

  /** The block or INTERFACE a METHOD is called on for a value declared `t`. */
  private instanceType(t: Declared | undefined): string | undefined {
    return t !== undefined &&
      t.element === undefined &&
      (t.refs.length === 0 ||
        (t.refs.length === 1 && t.refs[0] === "reference_to"))
      ? t.name
      : undefined;
  }

  private global(upper: string): Declared | undefined {
    const own = variableIn(
      [
        ...this.unit.globalVarBlocks,
        ...this.unit.configurations.flatMap((c) => c.varBlocks),
      ],
      upper,
    );
    if (own !== undefined) return own;
    const entry = this.libraries
      .flatMap((l) => l.globals ?? [])
      .find((g) => g.name.toUpperCase() === upper);
    return entry && ofLibrary(entry);
  }

  /** Variable `upper` of the global list or PROGRAM `owner`. */
  private memberOfList(owner: string, upper: string): Declared | undefined {
    const program = declarationNamed(this.unit.programs, owner);
    if (program !== undefined) return variableIn(program.varBlocks, upper);
    for (const block of this.unit.globalVarBlocks) {
      if (block.globalListName?.toUpperCase() !== owner) continue;
      // A qualified-only list's variables are declared under their internal names
      const d = block.declarations.find((v) =>
        v.names.some((n) => (v.listRenames?.[n] ?? n).toUpperCase() === upper),
      );
      if (d !== undefined) return declared(d.type);
    }
    return undefined;
  }

  /** What the variable path `steps` reaches; `isGlobal` when it names a global past the POU's own names. */
  private reached(
    steps: readonly AccessStep[],
    scope: BodyScope,
    isGlobal: boolean,
  ): Walked | undefined {
    const [root, ...rest] = steps;
    if (root?.kind !== "field") return undefined;
    const upper = root.name.toUpperCase();
    const { fb, locals } = scope;
    if (upper === "THIS" || upper === "SUPER") {
      const name = upper === "THIS" ? fb?.name : fb?.extends;
      return name === undefined
        ? undefined
        : this.walk({ name, refs: [], isSelf: true }, rest);
    }
    const at =
      (!isGlobal
        ? (variableIn(locals, upper) ??
          (fb !== undefined ? this.member(fb.name, upper) : undefined))
        : undefined) ?? this.global(upper);
    const [first, ...others] = rest;
    return at === undefined && first?.kind === "field"
      ? this.walk(this.memberOfList(upper, first.name.toUpperCase()), others)
      : this.walk(at, rest);
  }

  /** What `steps` reach from a value declared `from`. */
  private walk(
    from: Declared | undefined,
    steps: readonly AccessStep[],
  ): Walked | undefined {
    let at = this.through(from);
    let behind = false;
    let property = false;
    for (const step of steps) {
      if (at === undefined) return undefined;
      property ||= at.isProperty === true;
      behind ||= at.isProperty === true && at.refs.length > 0;
      // A REFERENCE TO is what it refers to
      const refs: readonly string[] =
        at.refs[0] === "reference_to" ? at.refs.slice(1) : at.refs;
      if (step.kind === "dereference") {
        // `THIS^`: the block itself
        if (at.isSelf === true) at = { name: at.name, refs: [] };
        else if (refs.length === 0) return undefined;
        else {
          at = {
            name: at.name,
            refs: refs.slice(1),
            ...(at.element !== undefined ? { element: at.element } : {}),
          };
        }
      } else if (refs.length > 0) {
        return undefined;
      } else if (step.kind === "subscript") {
        at = at.element;
      } else {
        if (at.element !== undefined) return undefined;
        at = this.member(at.name, step.name.toUpperCase());
      }
      at = this.through(at);
    }
    return at === undefined ? undefined : { at, behind, property };
  }

  /** The block type a PROPERTY call of `stmt` reaches, with the PROPERTY as an expression. */
  target(
    stmt: FunctionCallStatement,
    scope: BodyScope,
  ):
    | { source: VariableExpression | CallResultAccessExpression; type: string }
    | { refusal: string }
    | undefined {
    const { call } = stmt;
    // `f.Sv.a[1](...)`, `f.P^(...)`: the call on an element or a dereference
    const instance =
      call.kind === "FunctionCallExpression" ? call.instance : undefined;
    let steps: AccessStep[];
    let found: Walked | undefined;
    let source: VariableExpression | CallResultAccessExpression;
    if (
      call.kind === "MethodCallExpression" &&
      call.object.kind !== "VariableExpression"
    ) {
      // `f.M().P(...)`: the call on what another call returns
      const access = resultMember(call);
      if (access === undefined) return undefined;
      source = access;
      steps = access.accessChain;
      found = this.walk(this.typeOf(access.call, scope), steps);
    } else {
      if (call.kind === "MethodCallExpression") {
        steps = [
          ...pathOf(call.object as VariableExpression),
          { kind: "field", name: call.methodName },
        ];
      } else if (instance?.kind === "VariableExpression") {
        steps = pathOf(instance);
      } else {
        if (
          call.instance !== undefined ||
          call.globalList !== undefined ||
          call.namespaceLibrary !== undefined
        ) {
          return undefined;
        }
        steps = call.functionName
          .split(".")
          .map((name): AccessStep => ({ kind: "field", name }));
      }
      const [root, ...rest] = steps;
      if (root?.kind !== "field") return undefined;
      if (rest.length === 0 && /^(THIS|SUPER)$/i.test(root.name)) {
        return undefined;
      }
      const { globalDot } =
        call.kind === "MethodCallExpression"
          ? (call.object as VariableExpression)
          : instance?.kind === "VariableExpression"
            ? instance
            : call;
      found = this.reached(steps, scope, globalDot !== undefined);
      source = {
        kind: "VariableExpression",
        sourceSpan: call.sourceSpan,
        name: root.name,
        subscripts: [],
        fieldAccess: fieldNames(rest),
        isDereference: false,
        ...(globalDot !== undefined ? { globalDot } : {}),
        ...(rest.length > 0 ? { accessChain: rest } : {}),
      };
    }
    if (found === undefined) return undefined;
    const { at, behind, property } = found;
    // `f.Sr.c(...)`: a block in what the PROPERTY `Sr` refers to
    // `f.Sv.rc(...)`: the block a REFERENCE TO in the STRUCT a PROPERTY gives refers to
    const held =
      at.isProperty !== true &&
      ((behind && at.refs.length === 0) ||
        (property && at.refs.length === 1 && at.refs[0] === "reference_to"));
    if (
      at.isSelf === true ||
      !(
        held ||
        (at.isProperty === true &&
          (at.refs.length === 0
            ? behind && instance === undefined
            : at.refs.length === 1 && at.refs[0] === "reference_to"))
      ) ||
      at.element !== undefined ||
      (blockNamed(this.unit, at.name.toUpperCase()) === undefined &&
        this.libraryBlock(at.name.toUpperCase()) === undefined)
    ) {
      return undefined;
    }
    if (at.isProperty === true && at.refs.length === 0) {
      return {
        refusal: `'${fieldNames(steps).join(".")}' is a PROPERTY of type ${at.name}, a copy of the block: only a PROPERTY of type REFERENCE TO ${at.name} can be called`,
      };
    }
    return { type: at.name, source };
  }

  /** Whether any PROPERTY could be called: the work is skipped for a unit without one. */
  present(): boolean {
    const structs = new Set([
      ...this.unit.types
        .filter((t) => t.definition.kind === "StructDefinition")
        .map((t) => t.name.toUpperCase()),
      ...this.libraries.flatMap((l) =>
        l.types
          .filter((t) => t.kind === "struct")
          .map((t) => t.name.toUpperCase()),
      ),
    ]);
    const refers = (t: {
      referenceKind?: string | undefined;
      name?: string;
      type?: string;
    }): boolean =>
      t.referenceKind === "reference_to" ||
      structs.has((t.type ?? t.name ?? "").toUpperCase());
    return (
      [...this.unit.functionBlocks, ...this.unit.interfaces].some((o) =>
        o.properties.some((p) => refers(p.type)),
      ) ||
      this.libraries.some((l) =>
        l.functionBlocks.some((b) =>
          (b.properties ?? []).some((p) => refers(p.type)),
        ),
      )
    );
  }
}

type LowerBody = (
  body: readonly Statement[] | undefined,
  blocks: () => VarBlock[],
  fb: FunctionBlockDeclaration | undefined,
  locals: readonly VarBlock[],
  owner: string,
) => void;

/** Lowers the calls through a PROPERTY in one body; the errors go to `errors`. */
function bodyLowering(calls: PropertyCalls, errors: CompileError[]): LowerBody {
  let count = 0;
  return (body, blocks, fb, locals, owner) => {
    if (body === undefined) return;
    rewriteStatementLists({ body }, (stmt) => {
      if (stmt.kind !== "FunctionCallStatement") return undefined;
      const target = calls.target(stmt, { fb, owner, locals });
      if (target === undefined) return undefined;
      const span = stmt.sourceSpan;
      if ("refusal" in target) {
        errors.push({
          message: target.refusal,
          line: span.startLine,
          column: span.startCol,
          file: span.file,
          severity: "error",
        });
        return undefined;
      }
      const name = `__CALLED_${owner.toUpperCase()}_${count++}`;
      blocks().push({
        kind: "VarBlock",
        sourceSpan: span,
        blockType: "VAR_TEMP",
        isConstant: false,
        isRetain: false,
        isNonRetain: false,
        declarations: [
          {
            kind: "VarDeclaration",
            sourceSpan: span,
            names: [name],
            type: {
              kind: "TypeReference",
              sourceSpan: span,
              name: target.type,
              isReference: false,
              referenceKind: "reference_to",
            },
          },
        ],
      });
      return [
        {
          kind: "RefAssignStatement",
          sourceSpan: span,
          target: {
            kind: "VariableExpression",
            sourceSpan: stmt.call.sourceSpan,
            name,
            subscripts: [],
            fieldAccess: [],
            isDereference: false,
          },
          source: target.source,
        },
        {
          ...stmt,
          call: {
            kind: "FunctionCallExpression",
            sourceSpan: stmt.call.sourceSpan,
            functionName: name,
            arguments: stmt.call.arguments,
            ...(stmt.call.omittedArguments !== undefined
              ? { omittedArguments: stmt.call.omittedArguments }
              : {}),
            ...(stmt.call.trailingComma !== undefined
              ? { trailingComma: stmt.call.trailingComma }
              : {}),
          },
        },
      ];
    });
  };
}

/** Lowers every call of a function block through a PROPERTY of `unit`; refuses one of a copy behind another PROPERTY. */
export function lowerPropertyCalls(
  unit: CompilationUnit,
  libraries: readonly LibraryManifest[],
  libraryBlock: LibraryBlockLookup,
): CompileError[] {
  const calls = new PropertyCalls(unit, libraries, libraryBlock);
  if (!calls.present()) return [];
  const errors: CompileError[] = [];
  const lower = bodyLowering(calls, errors);
  for (const program of unit.programs) {
    lower(
      program.body,
      () => program.varBlocks,
      undefined,
      program.varBlocks,
      program.name,
    );
    for (const m of program.methods) {
      lower(
        m.body,
        () => m.varBlocks,
        undefined,
        [...m.varBlocks, ...program.varBlocks],
        program.name,
      );
    }
  }
  for (const func of unit.functions) {
    lower(
      func.body,
      () => func.varBlocks,
      undefined,
      func.varBlocks,
      func.name,
    );
  }
  for (const fb of unit.functionBlocks) {
    lower(fb.body, () => fb.varBlocks, fb, [], fb.name);
    for (const m of fb.methods)
      lower(m.body, () => m.varBlocks, fb, m.varBlocks, fb.name);
    for (const p of fb.properties) {
      lower(
        p.getter,
        () => (p.getterVarBlocks ??= []),
        fb,
        p.getterVarBlocks ?? [],
        fb.name,
      );
      lower(
        p.setter,
        () => (p.setterVarBlocks ??= []),
        fb,
        p.setterVarBlocks ?? [],
        fb.name,
      );
    }
  }
  return errors;
}

/** Lowers the calls of a function block through a PROPERTY in the bodies of a test file. */
export function lowerTestPropertyCalls(
  testFile: TestFile,
  sources: CompilationUnit,
  libraries: readonly LibraryManifest[],
): CompileError[] {
  const unit = {
    ...sources,
    types: [...sources.types, ...(testFile.inlineTypes ?? [])],
  };
  const calls = new PropertyCalls(unit, libraries, (upper, fromLibrary) => {
    const own = libraries.find(
      (l) => l.name.toUpperCase() === fromLibrary?.toUpperCase(),
    );
    for (const library of own !== undefined ? [own, ...libraries] : libraries) {
      const fb = declarationNamed(library.functionBlocks, upper);
      if (fb !== undefined) return { ...fb, library: library.name };
    }
    return undefined;
  });
  if (!calls.present()) return [];
  const errors: CompileError[] = [];
  const lower = bodyLowering(calls, errors);
  const { setup, teardown } = testFile;
  const shared = setup?.varBlocks ?? [];
  if (setup !== undefined) {
    lower(setup.body, () => shared, undefined, shared, "SETUP");
  }
  if (teardown !== undefined) {
    lower(
      teardown.body,
      () => {
        testFile.setup ??= {
          sourceSpan: teardown.sourceSpan,
          varBlocks: shared,
          body: [],
        };
        return shared;
      },
      undefined,
      shared,
      "TEARDOWN",
    );
  }
  for (const test of testFile.testCases) {
    lower(
      test.body,
      () => test.varBlocks,
      undefined,
      [...test.varBlocks, ...shared],
      "TEST",
    );
  }
  return errors;
}
