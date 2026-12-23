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
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionCallStatement,
  PropertyDeclaration,
  Statement,
  TypeReference,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import { blockNamed, typeNamed } from "../frontend/declaration-index.js";
import type {
  LibraryFBEntry,
  LibraryManifest,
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

class PropertyCalls {
  constructor(
    private readonly unit: CompilationUnit,
    private readonly libraries: readonly LibraryManifest[],
    private readonly libraryBlock: LibraryBlockLookup,
  ) {}

  /** The type `t` stands for, through the aliases and ARRAY types of the sources. */
  private through(t: Declared | undefined): Declared | undefined {
    let at = t;
    for (let i = 0; at !== undefined && i < 32; i++) {
      if (at.element !== undefined || at.isSelf === true) return at;
      const definition = typeNamed(
        this.unit,
        at.name.toUpperCase(),
      )?.definition;
      let next: Declared;
      if (definition?.kind === "TypeReference") {
        next = declared(definition);
      } else if (definition?.kind === "ArrayDefinition") {
        next = {
          name: at.name,
          refs: [],
          element: declared(definition.elementType),
        };
      } else {
        return at;
      }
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
    const program = this.unit.programs.find(
      (p) => p.name.toUpperCase() === owner.toUpperCase(),
    );
    if (program !== undefined) return variableIn(program.varBlocks, upper);
    const seen = new Set<string>();
    const open = [owner.toUpperCase()];
    let library: string | undefined;
    let from: string | undefined;
    for (let name = open.pop(); name !== undefined; name = open.pop()) {
      if (seen.has(name)) continue;
      seen.add(name);
      const fb = from === undefined ? blockNamed(this.unit, name) : undefined;
      if (fb !== undefined) {
        const found =
          propertyIn(fb.properties, upper) ?? variableIn(fb.varBlocks, upper);
        if (found !== undefined) return found;
        if (fb.extends !== undefined) open.push(fb.extends.toUpperCase());
        continue;
      }
      const itf = this.unit.interfaces.find(
        (i) => i.name.toUpperCase() === name,
      );
      if (itf !== undefined) {
        const found = propertyIn(itf.properties, upper);
        if (found !== undefined) return found;
        open.push(...(itf.extends ?? []).map((e) => e.toUpperCase()));
        continue;
      }
      const block = this.libraryBlock(name, library, from);
      if (block === undefined) {
        const entry = this.libraries
          .flatMap((l) => l.interfaces ?? [])
          .find((i) => i.name.toUpperCase() === name);
        const of = entry?.properties?.find(
          (p) => p.name.toUpperCase() === upper && p.get === true,
        );
        if (of !== undefined)
          return { ...ofLibrary(of.type), isProperty: true };
        open.push(...(entry?.extends ?? []).map((e) => e.toUpperCase()));
        continue;
      }
      const property = (block.properties ?? []).find(
        (p) => p.name.toUpperCase() === upper && p.get === true,
      );
      const variable = [
        ...block.inputs,
        ...block.outputs,
        ...block.inouts,
        ...(block.locals ?? []),
      ].find((v) => v.name.toUpperCase() === upper);
      // A variable's entry is itself a LibraryVarType
      const type = property?.type ?? variable;
      if (type !== undefined) {
        return {
          ...ofLibrary(type),
          ...(property !== undefined ? { isProperty: true as const } : {}),
        };
      }
      library = block.library;
      from = name;
      if (block.extends !== undefined) open.push(block.extends.toUpperCase());
    }
    return undefined;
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
    const program = this.unit.programs.find(
      (p) => p.name.toUpperCase() === owner,
    );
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

  /** The block type a PROPERTY call of `stmt` reaches, with the PROPERTY as an expression. */
  target(
    stmt: FunctionCallStatement,
    fb: FunctionBlockDeclaration | undefined,
    locals: readonly VarBlock[],
  ):
    | { source: VariableExpression; type: string }
    | { refusal: string }
    | undefined {
    const { call } = stmt;
    let steps: AccessStep[];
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
    // `f.Sv.a[1](...)`, `f.P^(...)`: the call on an element or a dereference
    const instance =
      call.kind === "FunctionCallExpression" ? call.instance : undefined;
    if (call.kind === "MethodCallExpression") {
      const { object } = call;
      if (object.kind !== "VariableExpression") return undefined;
      steps = [...pathOf(object), { kind: "field", name: call.methodName }];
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
    const upper = root.name.toUpperCase();
    const { globalDot } =
      call.kind === "MethodCallExpression"
        ? (call.object as VariableExpression)
        : instance?.kind === "VariableExpression"
          ? instance
          : call;
    let at: Declared | undefined;
    let walked = rest;
    if (upper === "THIS" || upper === "SUPER") {
      const owner = upper === "THIS" ? fb?.name : fb?.extends;
      if (owner === undefined || rest.length === 0) return undefined;
      at = { name: owner, refs: [], isSelf: true };
    } else {
      at =
        (globalDot === undefined
          ? (variableIn(locals, upper) ??
            (fb !== undefined ? this.member(fb.name, upper) : undefined))
          : undefined) ?? this.global(upper);
      const [first, ...others] = rest;
      if (at === undefined && first?.kind === "field") {
        at = this.memberOfList(upper, first.name.toUpperCase());
        walked = others;
      }
    }
    at = this.through(at);
    // Whether a PROPERTY giving an address is behind the block called
    let behind = false;
    let property = false;
    for (const step of walked) {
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
    // `f.Sr.c(...)`: a block in what the PROPERTY `Sr` refers to
    // `f.Sv.rc(...)`: the block a REFERENCE TO in the STRUCT a PROPERTY gives refers to
    const held =
      at?.isProperty !== true &&
      ((behind && at?.refs.length === 0) ||
        (property && at?.refs.length === 1 && at.refs[0] === "reference_to"));
    if (
      at === undefined ||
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
    const plain = rest.filter((s) => s.kind === "field");
    if (at.isProperty === true && at.refs.length === 0) {
      const path = [root.name, ...plain.map((s) => s.name)].join(".");
      return {
        refusal: `'${path}' is a PROPERTY of type ${at.name}, a copy of the block: only a PROPERTY of type REFERENCE TO ${at.name} can be called`,
      };
    }
    return {
      type: at.name,
      source: {
        kind: "VariableExpression",
        sourceSpan: call.sourceSpan,
        name: root.name,
        subscripts: [],
        fieldAccess: plain.map((s) => s.name),
        isDereference: false,
        ...(globalDot !== undefined ? { globalDot } : {}),
        ...(rest.length > 0 ? { accessChain: rest } : {}),
      },
    };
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
      const target = calls.target(stmt, fb, locals);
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
      const fb = library.functionBlocks.find(
        (f) => f.name.toUpperCase() === upper,
      );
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
    lower(setup.body as Statement[], () => shared, undefined, shared, "SETUP");
  }
  if (teardown !== undefined) {
    lower(
      teardown.body as Statement[],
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
      test.body as Statement[],
      () => test.varBlocks,
      undefined,
      [...test.varBlocks, ...shared],
      "TEST",
    );
  }
  return errors;
}
