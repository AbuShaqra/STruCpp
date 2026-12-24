// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Lower anonymous types written inside declarations to TYPE declarations.
 *
 *   state : (Idle, Running) := Idle;    →  TYPE __INLINE_ENUM_MAIN_STATE : (Idle, Running); END_TYPE
 *   level : INT(0..100) := 50;          →  TYPE __INLINE_SUBRANGE_MAIN_LEVEL : INT(0..100); END_TYPE
 *
 * The parser keeps such a type where it was written (`TypeReference.
 * inlineDefinition`), so `parse()` returns the source as the user wrote it:
 * its `types` holds only declared types. Compilation calls this once on the
 * merged unit, before semantic analysis, and from then on the declaration is
 * an ordinary use of a declared type.
 *
 * Names are derived from the owning POU (or type) and the first declared
 * variable, so C++ code can name them. Two declarations that derive the same
 * name, or one that matches a declared TYPE, are reported as errors.
 *
 * An inline enumeration declared in a POU is not global: its bare members are
 * rewritten to the qualified form (`Running` becomes
 * `__INLINE_ENUM_FB1_ST.Running`) where the target is declared with it (an
 * assignment, a comparison, a call input, a CASE selector) and anywhere in its
 * own POU. The type carries `inline.owner` so the global enum member tables
 * leave it out.
 */

import type {
  AccessStep,
  Argument,
  AssertCall,
  AssignmentStatement,
  BinaryExpression,
  CompilationUnit,
  EnumDefinition,
  Expression,
  ForStatement,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  InterfaceDeclaration,
  MethodCallExpression,
  MethodDeclaration,
  MockFunctionStatement,
  TestFile,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "./ast.js";
import type { CompileError } from "../types.js";
import { featureRefusalMessage, hasFeature } from "../dialect/gates.js";
import { FEATURES } from "../dialect/features.js";
import {
  resolveArrayElementType,
  resolveFieldDeclaration,
} from "../semantic/type-utils.js";
import { declarationNamed, interfaceNamed } from "./declaration-index.js";
import { sameEnumDefinition } from "./inline-type-text.js";

/** Inline enumerations visible in one body, by uppercase member name. */
type LocalEnumMembers = Map<string, TypeDeclaration[]>;

interface QualifyContext {
  local: LocalEnumMembers;
  /** Uppercase names of the variables visible in the body. */
  variables: Set<string>;
  /** Uppercase member name to the global enumerations that declare it. */
  globalMembers: Map<string, string[]>;
  errors: CompileError[];
  /** Bare values a declared enumeration target already settles. */
  resolved?: WeakSet<VariableExpression>;
}

/** The refusal of an enumeration as an ARRAY's element; undefined where `features` allow it. */
export function inlineElementRefusal(
  features: ReadonlySet<string> | undefined,
): string | undefined {
  return hasFeature(features, FEATURES.inline_enum_elements)
    ? undefined
    : featureRefusalMessage(
        FEATURES.inline_enum_elements,
        "An enumeration as the element of an ARRAY",
      );
}

/** The element enumeration of each hoisted type made for one: refused where the feature is off. */
const elementTypes = new WeakSet<TypeDeclaration>();

/** An error for each of `hoisted` written as an ARRAY's element, with `refusal` as its message. */
function refuseElements(
  hoisted: readonly TypeDeclaration[],
  refusal: string | undefined,
): CompileError[] {
  if (refusal === undefined) return [];
  return hoisted
    .filter((t) => elementTypes.has(t))
    .map((t) => error(refusal, t.sourceSpan));
}

function lowerDeclaration(
  decl: VarDeclaration,
  container: string,
  owner: string | undefined,
  hoisted: TypeDeclaration[],
): void {
  const element = decl.type.elementEnum;
  const definition = element ?? decl.type.inlineDefinition;
  if (!definition) return;
  const kind =
    definition.kind === "EnumDefinition" ? "INLINE_ENUM" : "INLINE_SUBRANGE";
  const variable = decl.names[0] ?? `L${decl.sourceSpan.startLine}`;
  const name = `__${kind}_${container}_${variable}`.toUpperCase();
  hoisted.push({
    kind: "TypeDeclaration",
    sourceSpan: definition.sourceSpan,
    name,
    definition,
    inline:
      owner === undefined
        ? { variable, container }
        : { variable, container, owner },
  });
  if (element !== undefined) {
    renameElement(decl.type, name);
    delete decl.type.elementEnum;
  } else {
    decl.type.name = name;
    delete decl.type.inlineDefinition;
  }
  const made = hoisted[hoisted.length - 1]!;
  hoistedFor.set(made, decl.type);
  if (element !== undefined) elementTypes.add(made);
}

/** Give the inline array `type` the element type `name`. */
function renameElement(type: TypeReference, name: string): void {
  const prefix = /^(__INLINE_ARRAY_|__VLA_\d+D_)/.exec(type.name)?.[0] ?? "";
  type.name = prefix + name;
  if (type.elementTypeName !== undefined) type.elementTypeName = name;
}

/** `TYPE T : ARRAY[0..1] OF (A, B)`: its element is declared as a TYPE beside it. */
function lowerElementOf(
  container: string,
  element: TypeReference,
  hoisted: TypeDeclaration[],
): void {
  const { elementEnum } = element;
  const definition = elementEnum ?? element.inlineDefinition;
  if (definition?.kind !== "EnumDefinition") return;
  const name = `__INLINE_ENUM_${container}`.toUpperCase();
  const made: TypeDeclaration = {
    kind: "TypeDeclaration",
    sourceSpan: definition.sourceSpan,
    name,
    definition,
    inline: { variable: "element", container },
  };
  hoisted.push(made);
  hoistedFor.set(made, element);
  if (elementEnum !== undefined) {
    // `TYPE T : POINTER TO ARRAY[0..1] OF (A, B)`
    renameElement(element, name);
    delete element.elementEnum;
  } else {
    element.name = name;
    delete element.inlineDefinition;
  }
  elementTypes.add(made);
}

/** The type reference each hoisted type was made for, renamed with it on a collision. */
const hoistedFor = new WeakMap<TypeDeclaration, VarDeclaration["type"]>();

function lowerBlocks(
  blocks: readonly VarBlock[],
  container: string,
  owner: string | undefined,
  hoisted: TypeDeclaration[],
): void {
  for (const block of blocks) {
    for (const decl of block.declarations) {
      lowerDeclaration(decl, container, owner, hoisted);
    }
  }
}

/** The VAR_EXTERNAL blocks of `unit`'s POUs and their methods. */
function externalBlocks(unit: CompilationUnit): VarBlock[] {
  return [...unit.programs, ...unit.functions, ...unit.functionBlocks]
    .flatMap((pou) => [
      ...pou.varBlocks,
      ...("methods" in pou ? pou.methods.flatMap((m) => m.varBlocks) : []),
    ])
    .filter((block) => block.blockType === "VAR_EXTERNAL");
}

/**
 * `VAR_EXTERNAL s : (A, B);` of a global written with the same enumeration is
 * of the global's type, not of one of its own. Runs before the types are
 * hoisted; the function returned, run after it, names the global's.
 */
function shareGlobalEnums(
  unit: CompilationUnit,
  libraryDeclarations: (() => LibraryDeclarations | undefined) | undefined,
): () => void {
  const written = (type: TypeReference): EnumDefinition | undefined => {
    const def = type.elementEnum ?? type.inlineDefinition;
    return def?.kind === "EnumDefinition" ? def : undefined;
  };
  const linked: Array<{ own: TypeReference; global: TypeReference }> = [];
  let globals: Map<string, TypeReference> | undefined;
  let libraries: LibraryDeclarations | undefined;
  const libraryEnum = (type: TypeReference): EnumDefinition | undefined => {
    const name = (type.elementTypeName ?? type.name).toUpperCase();
    if (!name.startsWith("__INLINE_ENUM_")) return undefined;
    const def = libraries?.types.find((t) => t.name.toUpperCase() === name);
    return def?.definition.kind === "EnumDefinition"
      ? def.definition
      : undefined;
  };
  for (const block of externalBlocks(unit)) {
    if (!block.declarations.some((d) => written(d.type))) continue;
    if (globals === undefined) {
      libraries = libraryDeclarations?.();
      globals = globalVariableTypes({
        ...unit,
        globalVarBlocks: [
          ...unit.globalVarBlocks,
          ...(libraries?.globalVarBlocks ?? []),
        ],
      });
    }
    const types = globals;
    // Each name can be of a global with an enumeration of its own
    block.declarations = block.declarations.flatMap((decl) =>
      written(decl.type) === undefined || decl.names.length < 2
        ? [decl]
        : decl.names.map((name) => ({
            ...decl,
            names: [name],
            type: { ...decl.type },
          })),
    );
    for (const { names, type: own } of block.declarations) {
      const definition = written(own);
      const global = types.get(names[0]!.toUpperCase());
      if (definition === undefined || global === undefined) continue;
      const other = written(global) ?? libraryEnum(global);
      if (
        other === undefined ||
        !sameEnumDefinition(definition, other) ||
        (own.elementEnum !== undefined) !==
          (global.elementTypeName !== undefined)
      ) {
        continue;
      }
      if (own.elementEnum === undefined) delete own.inlineDefinition;
      delete own.elementEnum;
      linked.push({ own, global });
    }
  }
  return () => {
    for (const { own, global } of linked) {
      if (own.elementTypeName === undefined) own.name = global.name;
      else renameElement(own, global.elementTypeName!);
    }
  };
}

/** `inline enumeration of 'MAIN.state'`, as a diagnostic names a hoisted type. */
export function describeInlineType(type: TypeDeclaration): string {
  const what =
    type.definition.kind === "EnumDefinition" ? "enumeration" : "subrange";
  const where = type.inline
    ? `${type.inline.container}.${type.inline.variable}`
    : type.name;
  return `inline ${what} of '${where}'`;
}

/** Each message's inline enumerations and subranges of `types` shown by their variable. */
export function displayInlineTypes(
  diagnostics: readonly CompileError[],
  types: readonly TypeDeclaration[],
): void {
  const named = diagnostics.filter((d) =>
    /__INLINE_(?:ENUM|SUBRANGE)_/i.test(d.message),
  );
  if (named.length === 0) return;
  const inline = new Map(
    types
      .filter((t) => t.inline !== undefined)
      .map((t) => [t.name.toUpperCase(), `the ${describeInlineType(t)}`]),
  );
  for (const d of named) {
    // A taken name is what `type name '...'` reports: kept
    d.message = d.message.replace(
      /(?<!type name )(?:\ban? )?(['"`]?)(__INLINE_(?:ENUM|SUBRANGE)_\w+)\1/gi,
      (whole: string, _quote: string, name: string) =>
        inline.get(name.toUpperCase()) ?? whole,
    );
  }
}

function error(
  message: string,
  span: { startLine: number; startCol: number; file?: string },
): CompileError {
  return {
    message,
    line: span.startLine,
    column: span.startCol,
    severity: "error",
    ...(span.file !== undefined ? { file: span.file } : {}),
  };
}

/** Name `type` and the reference it was made for `name`. */
function renameHoisted(type: TypeDeclaration, name: string): void {
  type.name = name;
  const ref = hoistedFor.get(type);
  if (ref === undefined) return;
  if (elementTypes.has(type)) renameElement(ref, name);
  else ref.name = name;
}

/**
 * Report each hoisted type whose name is taken. It is kept under a free
 * name, so the analysis after it sees the type its variable was declared
 * with (no code is generated after the error).
 */
function rejectNameCollisions(
  hoisted: readonly TypeDeclaration[],
  declared: readonly TypeDeclaration[],
  errors: CompileError[],
): TypeDeclaration[] {
  const taken = new Map<string, TypeDeclaration>();
  for (const type of declared) taken.set(type.name.toUpperCase(), type);
  const kept: TypeDeclaration[] = [];
  for (const type of hoisted) {
    const other = taken.get(type.name);
    if (other === undefined) {
      taken.set(type.name, type);
      kept.push(type);
      continue;
    }
    const otherText = other.inline
      ? `the ${describeInlineType(other)}`
      : `the declared TYPE '${other.name}'`;
    errors.push(
      error(
        `The ${describeInlineType(type)} and ${otherText} both use the type ` +
          `name '${type.name}'; rename one of them.`,
        type.sourceSpan,
      ),
    );
    let n = 2;
    while (taken.has(`${type.name}__${n}`)) n++;
    type.name = `${type.name}__${n}`;
    renameHoisted(type, type.name);
    taken.set(type.name, type);
    kept.push(type);
  }
  return kept;
}

function enumMembers(type: TypeDeclaration): string[] {
  return type.definition.kind === "EnumDefinition"
    ? type.definition.members.map((m) => m.name)
    : [];
}

function localEnumMembers(types: readonly TypeDeclaration[]): LocalEnumMembers {
  const map: LocalEnumMembers = new Map();
  for (const type of types) {
    for (const member of enumMembers(type)) {
      const key = member.toUpperCase();
      map.set(key, [...(map.get(key) ?? []), type]);
    }
  }
  return map;
}

function mergeLocal(
  a: LocalEnumMembers,
  b: LocalEnumMembers,
): LocalEnumMembers {
  const map: LocalEnumMembers = new Map(a);
  for (const [key, types] of b) {
    map.set(key, [...(map.get(key) ?? []), ...types]);
  }
  return map;
}

function variableNames(
  blocks: readonly VarBlock[],
  into: Set<string>,
): Set<string> {
  for (const block of blocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) into.add(name.toUpperCase());
    }
  }
  return into;
}

function isBare(expr: VariableExpression): boolean {
  return (
    expr.subscripts.length === 0 &&
    expr.fieldAccess.length === 0 &&
    (expr.accessChain === undefined || expr.accessChain.length === 0) &&
    !expr.isDereference
  );
}

function qualifyExpression(
  expr: VariableExpression,
  ctx: QualifyContext,
): void {
  if (!isBare(expr) || ctx.resolved?.has(expr) === true) return;
  const upper = expr.name.toUpperCase();
  const owners = ctx.local.get(upper);
  if (owners === undefined || ctx.variables.has(upper)) return;
  const globals = ctx.globalMembers.get(upper) ?? [];
  if (owners.length > 1 || globals.length > 0) {
    const names = [
      ...globals.map((g) => `'${g}'`),
      ...owners.map((o) => `the ${describeInlineType(o)}`),
    ];
    const qualified =
      globals.length > 0 ? `, or write ${globals[0]}#${expr.name}` : "";
    ctx.errors.push(
      error(
        `Ambiguous enum member '${expr.name}': it is a value of ` +
          `${names.join(" and of ")}; rename one of the values${qualified}.`,
        expr.sourceSpan,
      ),
    );
    return;
  }
  qualify(expr, owners[0]!);
}

/** The inline enumeration each rewritten bare member was given. */
const qualifiedMembers = new WeakMap<VariableExpression, TypeDeclaration>();

/** Rewrite a bare member to `Type.Member`. */
function qualify(expr: VariableExpression, type: TypeDeclaration): void {
  const member = expr.name;
  qualifiedMembers.set(expr, type);
  expr.name = type.name;
  expr.fieldAccess = [member];
  expr.accessChain = [{ kind: "field", name: member }];
}

/** What the loaded libraries declare, beside a unit's own declarations. */
export type LibraryDeclarations = Pick<
  CompilationUnit,
  "types" | "functions" | "functionBlocks" | "globalVarBlocks"
> &
  Partial<Pick<CompilationUnit, "interfaces">>;

/** `unit` with the libraries' declarations after its own, which win. */
function withLibraries(
  unit: CompilationUnit,
  libraries: LibraryDeclarations | undefined,
): CompilationUnit {
  if (libraries === undefined) return unit;
  return {
    ...unit,
    types: [...unit.types, ...libraries.types],
    functions: [...unit.functions, ...libraries.functions],
    functionBlocks: [...unit.functionBlocks, ...libraries.functionBlocks],
    globalVarBlocks: [...unit.globalVarBlocks, ...libraries.globalVarBlocks],
    interfaces: [...unit.interfaces, ...(libraries.interfaces ?? [])],
  };
}

interface TargetContext {
  unit: CompilationUnit;
  /** Uppercase variable name to its declared type, for one body. */
  varTypes: Map<string, TypeReference>;
  /** The FB whose inherited members a bare name can reach. */
  fbName?: string;
  /** Inline enumerations by uppercase type name. */
  inlineEnums: Map<string, TypeDeclaration>;
  /** Bare values a declared enumeration target already settles. */
  resolved?: WeakSet<VariableExpression>;
  /** The containers whose values a bare name reads: the METHOD's before its POU's. */
  containers?: readonly string[];
  /** Such a value is written `E.Member`, clear beside other enumerations'. */
  qualifies?: true;
  /** The function or method whose result name a target may be. */
  result?: { name: string; type: TypeReference };
}

/** The declared enumeration `typeName` is (through aliases), when it has `member`. */
function declaredEnumWithMember(
  typeName: string,
  member: string,
  unit: CompilationUnit,
): TypeDeclaration | undefined {
  const seen = new Set<string>();
  let current = typeName.toUpperCase();
  while (!seen.has(current)) {
    seen.add(current);
    const type = declarationNamed(unit.types, current);
    if (type === undefined) return undefined;
    if (type.definition.kind === "EnumDefinition") {
      return type.definition.members.some(
        (m) => m.name.toUpperCase() === member,
      )
        ? type
        : undefined;
    }
    const def = type.definition;
    if (
      def.kind !== "TypeReference" ||
      def.arrayDimensions !== undefined ||
      (def.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    current = def.name.toUpperCase();
  }
  return undefined;
}

interface InputDecl {
  name: string;
  type: TypeReference;
}

function typeRef(
  name: string,
  sourceSpan: TypeReference["sourceSpan"],
): TypeReference {
  return {
    kind: "TypeReference",
    name,
    isReference: false,
    referenceKind: "none",
    sourceSpan,
  };
}

/** The type a pointer or reference `type` points at, through aliases. */
function dereferenceType(
  type: TypeReference,
  unit: CompilationUnit,
): TypeReference | undefined {
  if (type.referenceKind === "pointer_to" || type.referenceKind === "ref_to") {
    return typeRef(type.name, type.sourceSpan);
  }
  const seen = new Set<string>();
  let current = type.name.toUpperCase();
  while (!seen.has(current)) {
    seen.add(current);
    const declaration = declarationNamed(unit.types, current);
    if (declaration?.definition.kind !== "TypeReference") return undefined;
    const def = declaration.definition;
    if (def.referenceKind === "pointer_to" || def.referenceKind === "ref_to") {
      return typeRef(def.name, type.sourceSpan);
    }
    if (
      (def.referenceKind ?? "none") !== "none" ||
      def.arrayDimensions !== undefined
    ) {
      return undefined;
    }
    current = def.name.toUpperCase();
  }
  return undefined;
}

/** The member `name` of `typeName`: a variable, a field or a PROPERTY, inherited ones included. */
function memberType(
  typeName: string,
  name: string,
  unit: CompilationUnit,
): TypeReference | undefined {
  const owner = resolveAlias(typeName, unit);
  const declared = resolveFieldDeclaration(owner, name, unit)?.type;
  if (declared !== undefined) return declared;
  const upper = name.toUpperCase();
  return overBases(
    owner,
    unit,
    (block) => declarationNamed(block.properties, upper)?.type,
  );
}

/** The type of the variable `name` of the global variable list `list`. */
function listVariableType(
  list: string,
  name: string,
  unit: CompilationUnit,
): TypeReference | undefined {
  const upper = name.toUpperCase();
  for (const block of unit.globalVarBlocks) {
    if (block.globalListName?.toUpperCase() !== list) continue;
    for (const decl of block.declarations) {
      if (
        decl.names.some((n) => n.toUpperCase() === upper) ||
        Object.values(decl.listRenames ?? {}).some(
          (n) => n.toUpperCase() === upper,
        )
      ) {
        return decl.type;
      }
    }
  }
  return undefined;
}

/** The declared type of a variable or member access (`x`, `m.cmd`, `a[0]`). */
function typeOfAccess(
  expr: Expression | undefined,
  ctx: TargetContext,
): TypeReference | undefined {
  if (expr?.kind !== "VariableExpression") return undefined;
  const root = expr.name.toUpperCase();
  let type: TypeReference | undefined;
  if (root === "THIS" || root === "SUPER") {
    type =
      ctx.fbName !== undefined
        ? typeRef(ctx.fbName, expr.sourceSpan)
        : undefined;
  } else {
    type =
      ctx.varTypes.get(root) ??
      (ctx.result !== undefined && root === ctx.result.name.toUpperCase()
        ? ctx.result.type
        : undefined) ??
      (ctx.fbName !== undefined
        ? memberType(ctx.fbName, expr.name, ctx.unit)
        : undefined);
  }
  let steps: readonly AccessStep[] = expr.accessChain ?? [
    ...(expr.subscripts.length > 0
      ? [{ kind: "subscript" as const, indices: expr.subscripts }]
      : []),
    ...expr.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ...(expr.isDereference ? [{ kind: "dereference" as const }] : []),
  ];
  const first = steps[0];
  if (type === undefined && first?.kind === "field") {
    const owner = declarationNamed(ctx.unit.types, root);
    if (declarationNamed(ctx.unit.programs, root) !== undefined) {
      type = typeRef(root, expr.sourceSpan);
    } else if (
      owner !== undefined &&
      steps.length === 1 &&
      declaredEnumWithMember(root, first.name.toUpperCase(), ctx.unit)
    ) {
      // `E.Member`
      return typeRef(owner.name, expr.sourceSpan);
    } else {
      type = listVariableType(root, first.name, ctx.unit);
      steps = steps.slice(1);
    }
  }
  for (const step of steps) {
    if (type === undefined) return undefined;
    if (step.kind === "field") {
      type = memberType(type.name, step.name, ctx.unit);
    } else if (step.kind === "subscript") {
      const element = resolveArrayElementType(type.name, ctx.unit);
      if (element === undefined) return undefined;
      type = typeRef(element, type.sourceSpan);
    } else if (step.kind === "dereference") {
      type = dereferenceType(type, ctx.unit);
    } else {
      return undefined;
    }
  }
  return type;
}

/** The inputs of each selection function that are no value it returns. */
const SELECTORS: ReadonlyMap<string, string | undefined> = new Map([
  ["SEL", "G"],
  ["MUX", "K"],
  ["MAX", undefined],
  ["MIN", undefined],
  ["LIMIT", undefined],
  ["MOVE", undefined],
  ["TO_BIG_ENDIAN", undefined],
  ["TO_LITTLE_ENDIAN", undefined],
  ["FROM_BIG_ENDIAN", undefined],
  ["FROM_LITTLE_ENDIAN", undefined],
]);

/** The values a standard selection function returns one of; undefined for any other call. */
function selectedValues(
  expr: Expression,
  ctx: TargetContext,
): Expression[] | undefined {
  if (expr.kind !== "FunctionCallExpression" || expr.instance !== undefined) {
    return undefined;
  }
  const upper = expr.functionName.toUpperCase();
  if (
    !SELECTORS.has(upper) ||
    ctx.varTypes.has(upper) ||
    declarationNamed(ctx.unit.functions, upper) !== undefined
  ) {
    return undefined;
  }
  const selector = SELECTORS.get(upper);
  const given = expr.arguments.filter((a) => {
    const name = a.name?.toUpperCase();
    return !a.isOutput && name !== "EN" && name !== "ENO";
  });
  if (selector === undefined) return given.map((a) => a.value);
  const named = given.some((a) => a.name?.toUpperCase() === selector);
  const first = given.find((a) => a.name === undefined);
  return given
    .filter((a) => (named ? a.name?.toUpperCase() !== selector : a !== first))
    .map((a) => a.value);
}

/** The result type of a call of a FUNCTION or METHOD declared in the unit. */
function callResultType(
  call: FunctionCallExpression | MethodCallExpression,
  ctx: TargetContext,
): TypeReference | undefined {
  if (call.kind === "MethodCallExpression") {
    const owner = typeOfValue(call.object, ctx);
    return owner === undefined
      ? undefined
      : methodNamed(owner.name, call.methodName, ctx.unit)?.returnType;
  }
  if (call.instance !== undefined) return undefined;
  const fn = declarationNamed(
    ctx.unit.functions,
    call.functionName.toUpperCase(),
  );
  if (fn !== undefined) return fn.returnType;
  const method = calledMethod(call, ctx);
  if (method !== undefined) return method.returnType;
  return ctx.fbName !== undefined && !call.functionName.includes(".")
    ? methodNamed(ctx.fbName, call.functionName, ctx.unit)?.returnType
    : undefined;
}

/** The declared type of an access, a call's result or the value a selection returns. */
function typeOfValue(
  expr: Expression | undefined,
  ctx: TargetContext,
): TypeReference | undefined {
  switch (expr?.kind) {
    case "ParenthesizedExpression":
      return typeOfValue(expr.expression, ctx);
    case "MethodCallExpression":
      return callResultType(expr, ctx);
    case "FunctionCallExpression": {
      const values = selectedValues(expr, ctx);
      if (values === undefined) return callResultType(expr, ctx);
      for (const value of values) {
        const type = typeOfValue(value, ctx);
        if (type !== undefined) return type;
      }
      return undefined;
    }
    default:
      return typeOfAccess(expr, ctx);
  }
}

function hasMember(type: TypeDeclaration, upper: string): boolean {
  return enumMembers(type).some((m) => m.toUpperCase() === upper);
}

/**
 * The last enumeration with the member `upper` that the POU of `own` declares,
 * when that is another one. None where the body reads no bare name of that POU,
 * or a METHOD's own enumeration has the member too.
 */
function lastEnumWith(
  upper: string,
  own: TypeDeclaration,
  ctx: TargetContext,
): TypeDeclaration | undefined {
  const { containers = [] } = ctx;
  const having = [...ctx.inlineEnums.values()].filter(
    (t) => containers.includes(t.inline!.container) && hasMember(t, upper),
  );
  const container = containers.find((c) =>
    having.some((t) => t.inline?.container === c),
  );
  if (container !== own.inline?.container) return undefined;
  const last = having.filter((t) => t.inline?.container === container).pop();
  return last === own ? undefined : last;
}

/** Qualify `value` when it is a bare member of the inline enumeration `type`. */
function qualifyAs(
  value: Expression | undefined,
  type: TypeReference | undefined,
  ctx: TargetContext,
): void {
  if (value === undefined || type === undefined) return;
  if (value.kind === "ParenthesizedExpression") {
    qualifyAs(value.expression, type, ctx);
    return;
  }
  const selected = selectedValues(value, ctx);
  if (selected !== undefined) {
    const own = typeOfValue(value, ctx) ?? type;
    for (const item of selected) qualifyAs(item, own, ctx);
    return;
  }
  if (value.kind === "ArrayLiteralExpression") {
    const element = resolveArrayElementType(type.name, ctx.unit);
    if (element === undefined) return;
    const elementType = typeRef(element, type.sourceSpan);
    for (const item of value.elements) qualifyAs(item, elementType, ctx);
    if (value.fillRest !== undefined) {
      qualifyAs(value.fillRest, elementType, ctx);
    }
    return;
  }
  if (value.kind === "StructInitializerExpression") {
    for (const element of value.elements) {
      const field = resolveFieldDeclaration(type.name, element.name, ctx.unit);
      if (field !== undefined) qualifyAs(element.value, field.type, ctx);
    }
    return;
  }
  if (value.kind !== "VariableExpression") return;
  if (!isBare(value)) return;
  const upper = value.name.toUpperCase();
  if (ctx.varTypes.has(upper)) return;
  const enumType = ctx.inlineEnums.get(type.name.toUpperCase());
  if (enumType !== undefined) {
    if (!hasMember(enumType, upper)) return;
    const last = lastEnumWith(upper, enumType, ctx);
    if (last !== undefined) value.laterEnum = last.name;
    qualify(value, enumType);
    return;
  }
  if (ctx.resolved === undefined) return;
  const declared = declaredEnumWithMember(type.name, upper, ctx.unit);
  if (declared === undefined) return;
  ctx.resolved.add(value);
  // A variable named like the enumeration would take `E.Member`
  const hiding = ctx.varTypes.get(declared.name.toUpperCase());
  if (
    ctx.qualifies === true &&
    declared.qualifiedOnly !== true &&
    (hiding === undefined ||
      hiding.name.toUpperCase() === declared.name.toUpperCase())
  ) {
    qualify(value, declared);
  }
}

function inputDeclarations(blocks: readonly VarBlock[]): InputDecl[] {
  return blocks
    .filter((b) => b.blockType === "VAR_INPUT" || b.blockType === "VAR_IN_OUT")
    .flatMap((b) => b.declarations)
    .flatMap((d) => d.names.map((name) => ({ name, type: d.type })));
}

/** Resolve a TYPE alias chain to the type it names (upper case). */
function resolveAlias(typeName: string, unit: CompilationUnit): string {
  const seen = new Set<string>();
  let current = typeName.toUpperCase();
  while (!seen.has(current)) {
    seen.add(current);
    const declaration = declarationNamed(unit.types, current);
    if (
      declaration?.definition.kind !== "TypeReference" ||
      declaration.definition.arrayDimensions !== undefined ||
      (declaration.definition.referenceKind ?? "none") !== "none"
    ) {
      return current;
    }
    current = declaration.definition.name.toUpperCase();
  }
  return current;
}

/** A function block's inputs and in-outs, base inputs first. */
function fbInputs(typeName: string, unit: CompilationUnit): InputDecl[] {
  const chain: InputDecl[][] = [];
  const seen = new Set<string>();
  let current = resolveAlias(typeName, unit);
  while (!seen.has(current)) {
    seen.add(current);
    const fb = declarationNamed(unit.functionBlocks, current);
    if (fb === undefined) break;
    chain.unshift(inputDeclarations(fb.varBlocks));
    if (fb.extends === undefined) break;
    current = resolveAlias(fb.extends, unit);
  }
  return chain.flat();
}

/** The first hit of `find` in the block or INTERFACE `typeName` and those it extends. */
function overBases<T>(
  typeName: string,
  unit: CompilationUnit,
  find: (
    block: FunctionBlockDeclaration | InterfaceDeclaration,
  ) => T | undefined,
): T | undefined {
  const seen = new Set<string>();
  const queue = [typeName];
  for (const name of queue) {
    const current = resolveAlias(name, unit);
    if (seen.has(current)) continue;
    seen.add(current);
    const block =
      declarationNamed(unit.functionBlocks, current) ??
      interfaceNamed(unit.interfaces, current);
    if (block === undefined) continue;
    const found = find(block);
    if (found !== undefined) return found;
    if (block.kind === "InterfaceDeclaration") {
      queue.push(...(block.extends ?? []));
    } else if (block.extends !== undefined) {
      queue.push(block.extends);
    }
  }
  return undefined;
}

/** The METHOD `methodName` of a block, INTERFACE or PROGRAM, inherited ones included. */
function methodNamed(
  typeName: string,
  methodName: string,
  unit: CompilationUnit,
): MethodDeclaration | undefined {
  const wanted = methodName.toUpperCase();
  return (
    overBases(typeName, unit, (block) =>
      declarationNamed(block.methods, wanted),
    ) ??
    declarationNamed(
      declarationNamed(unit.programs, typeName.toUpperCase())?.methods,
      wanted,
    )
  );
}

/** Match arguments to inputs: named by name, positional into unclaimed slots. */
function bindInputs(
  inputs: readonly InputDecl[],
  args: readonly { name?: string }[],
): Array<InputDecl | undefined> {
  const claimed = new Set(
    args.flatMap((a) => (a.name === undefined ? [] : [a.name.toUpperCase()])),
  );
  const free = inputs.filter((i) => !claimed.has(i.name.toUpperCase()));
  let next = 0;
  return args.map((arg) => {
    if (arg.name !== undefined) {
      const name = arg.name.toUpperCase();
      return inputs.find((i) => i.name.toUpperCase() === name);
    }
    return free[next++];
  });
}

/** The METHOD a call written `inst.M(...)` runs. */
function calledMethod(
  call: FunctionCallExpression,
  ctx: TargetContext,
): MethodDeclaration | undefined {
  const parts = call.functionName.split(".");
  if (parts.length < 2) return undefined;
  const fields = parts.slice(1, -1);
  const object: VariableExpression = {
    kind: "VariableExpression",
    sourceSpan: call.sourceSpan,
    name: parts[0]!,
    subscripts: [],
    fieldAccess: fields,
    isDereference: false,
    ...(fields.length > 0
      ? {
          accessChain: fields.map((name) => ({
            kind: "field" as const,
            name,
          })),
        }
      : {}),
  };
  const owner =
    typeOfAccess(object, ctx)?.name ??
    (fields.length === 0
      ? declarationNamed(ctx.unit.programs, parts[0]!.toUpperCase())?.name
      : undefined);
  return owner === undefined
    ? undefined
    : methodNamed(owner, parts[parts.length - 1]!, ctx.unit);
}

function functionCallInputs(
  call: FunctionCallExpression,
  ctx: TargetContext,
): InputDecl[] {
  const upper = call.functionName.toUpperCase();
  const fn = declarationNamed(ctx.unit.functions, upper);
  if (fn !== undefined) return inputDeclarations(fn.varBlocks);
  const method = calledMethod(call, ctx);
  if (method !== undefined) return inputDeclarations(method.varBlocks);
  const [name, ...fields] = call.functionName.split(".");
  const instanceType = typeOfAccess(
    call.instance ?? {
      kind: "VariableExpression",
      sourceSpan: call.sourceSpan,
      name: name!,
      subscripts: [],
      fieldAccess: fields,
      isDereference: false,
    },
    ctx,
  );
  return instanceType === undefined
    ? []
    : fbInputs(instanceType.name, ctx.unit);
}

/** The inputs of `typeName`'s FB_init that a declaration gives. */
function fbInitInputs(typeName: string, unit: CompilationUnit): InputDecl[] {
  const method = methodNamed(typeName, "FB_INIT", unit);
  return inputDeclarations(method?.varBlocks ?? []).filter(
    (i) => !/^(bInitRetains|bInCopyCode)$/i.test(i.name),
  );
}

/** Qualify each of two values compared with each other by the other's type. */
function qualifyBeside(
  left: Expression,
  right: Expression,
  ctx: TargetContext,
): void {
  qualifyAs(right, typeOfValue(left, ctx), ctx);
  qualifyAs(left, typeOfValue(right, ctx), ctx);
}

/** Qualify a call's arguments by the inputs they are given to. */
function qualifyArguments(
  args: readonly Argument[],
  inputs: readonly InputDecl[],
  ctx: TargetContext,
): void {
  const bound = bindInputs(inputs, args);
  args.forEach((arg, i) => {
    if (!arg.isOutput) qualifyAs(arg.value, bound[i]?.type, ctx);
  });
}

/**
 * Qualify bare members by the inline enumeration their target is declared
 * with: an assignment target, the other side of a comparison, a call input, a
 * selection's other values or a CASE selector. This is how a caller names another POU's values.
 */
function qualifyByTarget(node: unknown, ctx: TargetContext): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) qualifyByTarget(item, ctx);
    return;
  }
  const record = node as Record<string, unknown> & { kind?: string };
  switch (record.kind) {
    case "AssignmentStatement": {
      const stmt = record as unknown as AssignmentStatement;
      qualifyAs(stmt.value, typeOfValue(stmt.target, ctx), ctx);
      break;
    }
    case "BinaryExpression": {
      const { left, right } = record as unknown as BinaryExpression;
      qualifyBeside(left, right, ctx);
      break;
    }
    case "AssertCall": {
      const [first, second] = (record as unknown as AssertCall).args;
      if (first !== undefined && second !== undefined) {
        qualifyBeside(first, second, ctx);
      }
      break;
    }
    case "MockFunctionStatement": {
      const mock = record as unknown as MockFunctionStatement;
      const fn = declarationNamed(
        ctx.unit.functions,
        mock.functionName.toUpperCase(),
      );
      qualifyAs(mock.returnValue, fn?.returnType, ctx);
      break;
    }
    case "ForStatement": {
      const loop = record as unknown as ForStatement;
      const type =
        ctx.varTypes.get(loop.controlVariable.toUpperCase()) ??
        (ctx.fbName !== undefined
          ? memberType(ctx.fbName, loop.controlVariable, ctx.unit)
          : undefined);
      qualifyAs(loop.start, type, ctx);
      qualifyAs(loop.end, type, ctx);
      break;
    }
    case "FunctionCallExpression": {
      const call = record as unknown as FunctionCallExpression;
      if (selectedValues(call, ctx) !== undefined) {
        // Beside a value of a known type; a target gave its own before this
        qualifyAs(call, typeOfValue(call, ctx), ctx);
        break;
      }
      qualifyArguments(call.arguments, functionCallInputs(call, ctx), ctx);
      break;
    }
    case "MethodCallExpression": {
      const call = record as unknown as MethodCallExpression;
      const owner = typeOfValue(call.object, ctx);
      const method =
        owner === undefined
          ? undefined
          : methodNamed(owner.name, call.methodName, ctx.unit);
      qualifyArguments(
        call.arguments,
        inputDeclarations(method?.varBlocks ?? []),
        ctx,
      );
      break;
    }
    case "VarDeclaration": {
      const decl = record as unknown as VarDeclaration;
      qualifyAs(decl.initialValue, decl.type, ctx);
      if (decl.fbInitArguments !== undefined) {
        const block =
          resolveArrayElementType(decl.type.name, ctx.unit) ?? decl.type.name;
        qualifyArguments(
          decl.fbInitArguments,
          fbInitInputs(block, ctx.unit),
          ctx,
        );
      }
      break;
    }
    case "CaseStatement": {
      const stmt = record as unknown as {
        selector: Expression;
        cases: Array<{
          labels: Array<{ start: Expression; end?: Expression }>;
        }>;
      };
      const type = typeOfValue(stmt.selector, ctx);
      for (const element of stmt.cases) {
        for (const label of element.labels) {
          qualifyAs(label.start, type, ctx);
          qualifyAs(label.end, type, ctx);
        }
      }
      break;
    }
  }
  for (const [key, value] of Object.entries(record)) {
    if (key !== "sourceSpan") qualifyByTarget(value, ctx);
  }
}

function variableTypes(
  blocks: readonly VarBlock[],
  into: Map<string, TypeReference>,
): Map<string, TypeReference> {
  for (const block of blocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) into.set(name.toUpperCase(), decl.type);
    }
  }
  return into;
}

/** The types of the global variables, the libraries' behind the unit's own. */
function globalVariableTypes(
  unit: CompilationUnit,
): Map<string, TypeReference> {
  const types = new Map<string, TypeReference>();
  for (const block of [...unit.globalVarBlocks].reverse()) {
    variableTypes([block], types);
  }
  for (const config of unit.configurations) {
    variableTypes(config.varBlocks, types);
  }
  return types;
}

function globalEnumMembers(
  types: readonly TypeDeclaration[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const type of types) {
    if (type.inline?.owner !== undefined) continue;
    if (type.qualifiedOnly === true) continue;
    for (const member of enumMembers(type)) {
      const key = member.toUpperCase();
      map.set(key, [...(map.get(key) ?? []), type.name]);
    }
  }
  return map;
}

function qualifyBody(
  node: unknown,
  local: LocalEnumMembers,
  variables: Set<string>,
  globalMembers: Map<string, string[]>,
  errors: CompileError[],
  resolved?: WeakSet<VariableExpression>,
): void {
  if (local.size === 0) return;
  const ctx: QualifyContext = {
    local,
    variables,
    globalMembers,
    errors,
    ...(resolved !== undefined ? { resolved } : {}),
  };
  walkVariables(node, (v) => qualifyExpression(v, ctx));
}

/**
 * Declare every anonymous enumeration and subrange in `unit` as a TYPE and
 * point its declaration at it. Mutates `unit`; a unit with none is untouched.
 * Returns the name collisions and ambiguous members it found.
 */
export function lowerInlineTypes(
  unit: CompilationUnit,
  /** The refusal of an enumeration as an ARRAY's element, where its feature is off. */
  elementRefusal?: string,
  /** The upper-case names of the loaded libraries' types: a hoisted type takes none of them. */
  libraryTypes: ReadonlySet<string> = new Set(),
  /** The loaded libraries' declarations, read only where the unit has an inline enumeration. */
  libraryDeclarations?: (unit: CompilationUnit) => LibraryDeclarations,
): CompileError[] {
  const hoisted: TypeDeclaration[] = [];
  const nameGlobalEnums = shareGlobalEnums(unit, () =>
    libraryDeclarations?.(unit),
  );

  for (const program of unit.programs) {
    lowerBlocks(program.varBlocks, program.name, program.name, hoisted);
    for (const method of program.methods) {
      lowerBlocks(
        method.varBlocks,
        `${program.name}_${method.name}`,
        program.name,
        hoisted,
      );
    }
  }
  for (const fn of unit.functions) {
    lowerBlocks(fn.varBlocks, fn.name, fn.name, hoisted);
  }
  for (const fb of unit.functionBlocks) {
    lowerBlocks(fb.varBlocks, fb.name, fb.name, hoisted);
    for (const method of fb.methods) {
      lowerBlocks(
        method.varBlocks,
        `${fb.name}_${method.name}`,
        fb.name,
        hoisted,
      );
    }
  }
  for (const iface of unit.interfaces) {
    for (const method of iface.methods) {
      lowerBlocks(
        method.varBlocks,
        `${iface.name}_${method.name}`,
        iface.name,
        hoisted,
      );
    }
  }
  for (const config of unit.configurations) {
    lowerBlocks(config.varBlocks, config.name, undefined, hoisted);
  }
  lowerBlocks(unit.globalVarBlocks, "GLOBAL", undefined, hoisted);
  for (const type of unit.types) {
    if (type.definition.kind === "StructDefinition") {
      for (const field of type.definition.fields) {
        lowerDeclaration(field, type.name, undefined, hoisted);
      }
    } else if (type.definition.kind === "ArrayDefinition") {
      lowerElementOf(type.name, type.definition.elementType, hoisted);
    } else if (type.definition.kind === "TypeReference") {
      lowerElementOf(type.name, type.definition, hoisted);
    }
  }
  // A PROPERTY of type REFERENCE TO ARRAY[..] OF (A, B)
  for (const owner of [...unit.functionBlocks, ...unit.interfaces]) {
    for (const { name, type } of owner.properties) {
      lowerElementOf(`${owner.name}_${name}`, type, hoisted);
    }
  }
  if (hoisted.length === 0) {
    nameGlobalEnums();
    return [];
  }

  const errors: CompileError[] = refuseElements(hoisted, elementRefusal);
  for (const type of hoisted) {
    if (!libraryTypes.has(type.name)) continue;
    let name = `${type.name}__OWN`;
    while (libraryTypes.has(name) || hoisted.some((t) => t.name === name)) {
      name += "_";
    }
    renameHoisted(type, name);
  }
  const kept = rejectNameCollisions(hoisted, unit.types, errors);
  unit.types.push(...kept);
  nameGlobalEnums();

  const owned = kept.filter(
    (t) =>
      t.inline?.owner !== undefined && t.definition.kind === "EnumDefinition",
  );
  if (owned.length === 0) return errors;

  const inlineEnums = new Map(owned.map((t) => [t.name, t]));
  const resolvedTargets = new WeakSet<VariableExpression>();
  const whole = withLibraries(unit, libraryDeclarations?.(unit));
  const globalTypes = globalVariableTypes(whole);
  const byTarget = (
    containers: readonly string[],
    node: unknown,
    blocks: readonly VarBlock[],
    fbName?: string,
    result?: { name: string; type: TypeReference },
  ): void =>
    qualifyByTarget(node, {
      unit: whole,
      varTypes: variableTypes(blocks, new Map(globalTypes)),
      inlineEnums,
      resolved: resolvedTargets,
      ...(fbName !== undefined ? { fbName } : {}),
      ...(result !== undefined ? { result } : {}),
      containers,
    });
  for (const program of unit.programs) {
    byTarget(
      [program.name],
      [program.varBlocks, program.body],
      program.varBlocks,
    );
    for (const method of program.methods) {
      byTarget(
        [`${program.name}_${method.name}`, program.name],
        [method.varBlocks, method.body],
        [...program.varBlocks, ...method.varBlocks],
        undefined,
        method.returnType !== undefined
          ? { name: method.name, type: method.returnType }
          : undefined,
      );
    }
  }
  for (const fn of unit.functions) {
    byTarget(
      [fn.name],
      [fn.varBlocks, fn.body],
      fn.varBlocks,
      undefined,
      fn.returnType !== undefined
        ? { name: fn.name, type: fn.returnType }
        : undefined,
    );
  }
  for (const fb of unit.functionBlocks) {
    byTarget(
      [fb.name],
      [fb.varBlocks, fb.body, fb.properties],
      fb.varBlocks,
      fb.name,
    );
    for (const method of fb.methods) {
      byTarget(
        [`${fb.name}_${method.name}`, fb.name],
        [method.varBlocks, method.body],
        [...fb.varBlocks, ...method.varBlocks],
        fb.name,
        method.returnType !== undefined
          ? { name: method.name, type: method.returnType }
          : undefined,
      );
    }
  }

  const globalMembers = globalEnumMembers(unit.types);
  const globals = variableNames(unit.globalVarBlocks, new Set());
  for (const config of unit.configurations) {
    variableNames(config.varBlocks, globals);
  }
  const ownedBy = (container: string): LocalEnumMembers =>
    localEnumMembers(owned.filter((t) => t.inline!.container === container));
  const visible = (blocks: readonly VarBlock[]): Set<string> =>
    variableNames(blocks, new Set(globals));

  for (const program of unit.programs) {
    const programLocal = ownedBy(program.name);
    qualifyBody(
      [program.varBlocks, program.body],
      programLocal,
      visible(program.varBlocks),
      globalMembers,
      errors,
      resolvedTargets,
    );
    for (const method of program.methods) {
      qualifyBody(
        [method.varBlocks, method.body],
        mergeLocal(programLocal, ownedBy(`${program.name}_${method.name}`)),
        visible([...program.varBlocks, ...method.varBlocks]),
        globalMembers,
        errors,
        resolvedTargets,
      );
    }
  }
  for (const fn of unit.functions) {
    qualifyBody(
      [fn.varBlocks, fn.body],
      ownedBy(fn.name),
      visible(fn.varBlocks),
      globalMembers,
      errors,
      resolvedTargets,
    );
  }
  for (const fb of unit.functionBlocks) {
    const fbLocal = ownedBy(fb.name);
    qualifyBody(
      [fb.varBlocks, fb.body, fb.properties],
      fbLocal,
      visible(fb.varBlocks),
      globalMembers,
      errors,
      resolvedTargets,
    );
    for (const method of fb.methods) {
      qualifyBody(
        [method.varBlocks, method.body],
        mergeLocal(fbLocal, ownedBy(`${fb.name}_${method.name}`)),
        visible([...fb.varBlocks, ...method.varBlocks]),
        globalMembers,
        errors,
        resolvedTargets,
      );
    }
  }
  return errors;
}

/** `T_COUNTER` for `t_counter.st`: the file part of a TEST container name. */
export function testFileTag(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "");
  return base.replace(/[^A-Za-z0-9]/g, "_").toUpperCase() || "TEST";
}

/** The SETUP container name of a test file, for hoisted inline types. */
export function testSetupContainer(fileName: string): string {
  return `${testFileTag(fileName)}_SETUP`;
}

/** The TEST case container name of a test file, for hoisted inline types. */
export function testCaseContainer(fileName: string, index: number): string {
  return `${testFileTag(fileName)}_T${index + 1}`;
}

/**
 * Lower the inline enumerations and subranges of a test file's SETUP and
 * TEST blocks into `testFile.inlineTypes`, and qualify their bare members.
 */
export function lowerTestInlineTypes(
  testFile: TestFile,
  elementRefusal?: string,
): CompileError[] {
  const setupContainer = testSetupContainer(testFile.fileName);
  const testContainer = (i: number): string =>
    testCaseContainer(testFile.fileName, i);
  const setupBlocks = testFile.setup?.varBlocks ?? [];
  const hoisted: TypeDeclaration[] = [];
  lowerBlocks(setupBlocks, setupContainer, setupContainer, hoisted);
  testFile.testCases.forEach((tc, i) => {
    lowerBlocks(tc.varBlocks, testContainer(i), testContainer(i), hoisted);
  });
  if (hoisted.length === 0) return [];

  const errors = refuseElements(hoisted, elementRefusal);
  const kept = rejectNameCollisions(hoisted, [], errors);
  for (const type of kept) {
    if (type.inline !== undefined && type.inlineScope === undefined) {
      type.inlineScope = { pou: type.inline.container };
    }
  }
  testFile.inlineTypes = kept;

  const byContainer = (container: string): LocalEnumMembers =>
    localEnumMembers(
      kept.filter(
        (t) =>
          t.inline!.container === container &&
          t.definition.kind === "EnumDefinition",
      ),
    );
  const setupLocal = byContainer(setupContainer);
  const noGlobals = new Map<string, string[]>();
  const setupVars = variableNames(setupBlocks, new Set());
  if (testFile.setup) {
    qualifyBody(
      [setupBlocks, testFile.setup.body],
      setupLocal,
      setupVars,
      noGlobals,
      errors,
    );
  }
  if (testFile.teardown) {
    qualifyBody(
      testFile.teardown.body,
      setupLocal,
      setupVars,
      noGlobals,
      errors,
    );
  }
  testFile.testCases.forEach((tc, i) => {
    qualifyBody(
      [tc.varBlocks, tc.body],
      mergeLocal(setupLocal, byContainer(testContainer(i))),
      variableNames(tc.varBlocks, new Set(setupVars)),
      noGlobals,
      errors,
    );
  });
  return errors;
}

/**
 * Give each bare member lowerTestInlineTypes qualified to the declared
 * enumeration of `unit` its target has, as in a POU: `e := B` with `e : E1`.
 * A bare member of a source POU's inline enumeration is its target's too.
 */
export function settleTestInlineMembers(
  testFile: TestFile,
  unit: CompilationUnit,
  libraryDeclarations?: (unit: CompilationUnit) => LibraryDeclarations,
): void {
  const inline = testFile.inlineTypes ?? [];
  const targets = [
    ...unit.types.filter(
      (t) =>
        t.inline?.owner !== undefined && t.definition.kind === "EnumDefinition",
    ),
    ...inline,
  ];
  if (targets.length === 0) return;
  const inlineEnums = new Map(targets.map((d) => [d.name.toUpperCase(), d]));
  const whole = withLibraries(
    { ...unit, types: [...unit.types, ...inline] },
    libraryDeclarations?.(unit),
  );
  const globals = globalVariableTypes(whole);
  const setupBlocks = testFile.setup?.varBlocks ?? [];
  const settle = (node: unknown, blocks: readonly VarBlock[]): void => {
    const bare = new Map<VariableExpression, TypeDeclaration>();
    walkVariables(node, (v) => {
      const type = qualifiedMembers.get(v);
      const member = v.fieldAccess[0];
      if (type === undefined || v.name !== type.name || member === undefined) {
        return;
      }
      bare.set(v, type);
      v.name = member;
      v.fieldAccess = [];
      delete v.accessChain;
    });
    const resolved = new WeakSet<VariableExpression>();
    qualifyByTarget(node, {
      unit: whole,
      varTypes: variableTypes(blocks, new Map(globals)),
      inlineEnums,
      ...(bare.size > 0 ? { resolved, qualifies: true as const } : {}),
    });
    for (const [v, type] of bare) {
      if (!resolved.has(v) && isBare(v)) qualify(v, type);
    }
  };
  settle([setupBlocks, testFile.setup?.body], setupBlocks);
  settle(testFile.teardown?.body, setupBlocks);
  for (const tc of testFile.testCases) {
    settle([tc.varBlocks, tc.body], [...setupBlocks, ...tc.varBlocks]);
  }
}

/** Visit every VariableExpression under `node`, whatever its kind. */
function walkVariables(
  node: unknown,
  visit: (v: VariableExpression) => void,
): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkVariables(item, visit);
    return;
  }
  const record = node as Record<string, unknown>;
  if (record.kind === "VariableExpression") {
    visit(record as unknown as VariableExpression);
  }
  for (const [key, value] of Object.entries(record)) {
    if (key !== "sourceSpan" && key !== "resolvedType") {
      walkVariables(value, visit);
    }
  }
}
