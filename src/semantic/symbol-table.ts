// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Symbol Table
 *
 * Manages symbol tables for name resolution during semantic analysis.
 * Supports nested scopes and different symbol kinds.
 */

import type {
  AccessStep,
  Argument,
  CompilationUnit,
  ElementaryType,
  EnumType,
  Expression,
  FunctionCallExpression,
  FunctionDeclaration,
  FunctionBlockDeclaration,
  InterfaceDeclaration,
  MethodCallExpression,
  MethodDeclaration,
  ProgramDeclaration,
  PropertyDeclaration,
  RefExpression,
  ReferenceKind,
  Statement,
  TestFile,
  TestStatement,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
  IECType,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import { ELEMENTARY_TYPES } from "./type-utils.js";
import type { StlibArchive } from "../library/library-manifest.js";
import type { FunctionRole } from "./memory-roles.js";
import type { InternalAccess } from "./group-internal.js";
import {
  declarationNamed,
  declarationRenames,
} from "../frontend/declaration-index.js";

// =============================================================================
// Symbol Types
// =============================================================================

/**
 * Kind of symbol
 */
export type SymbolKind =
  | "variable"
  | "constant"
  | "function"
  | "functionBlock"
  | "program"
  | "type"
  | "enumValue";

/**
 * Base interface for all symbols
 */
export interface BaseSymbol {
  /** Symbol name */
  name: string;

  /** Kind of symbol */
  kind: SymbolKind;

  /** Resolved type (if applicable) */
  type?: IECType;
}

/**
 * Variable symbol
 */
export interface VariableSymbol extends BaseSymbol {
  kind: "variable";
  declaration: VarDeclaration;
  isInput: boolean;
  isOutput: boolean;
  isInOut: boolean;
  isExternal: boolean;
  isGlobal: boolean;
  isRetain: boolean;
  /** A library block's member of a `NON_RETAIN` section. */
  isNonRetain?: true;
  /** A library block's member of a `CONSTANT` section. */
  isReadOnly?: true;
  /** A library block's `VAR_STAT` member. */
  isStatic?: true;
  address?: string | undefined;
  /** Default value as an ST expression string, for library function/FB
   *  parameters reconstructed from a manifest (whose `declaration` carries no
   *  AST initial value). Presence marks the input as OPTIONAL. User-defined
   *  POUs instead carry their default on `declaration.initialValue`. */
  initialValue?: string | undefined;
  /**
   * The C++ member name, when the declaring unit mangled it and that unit was
   * a LIBRARY (see `LibraryVarType.cppName`).
   *
   * Only set for symbols reconstructed from a manifest. A consuming
   * compilation cannot always re-derive the mangling — both rules are answered
   * against the declaring unit — and naming a member the class does not
   * declare fails the build of `generated_debug.cpp`.
   */
  cppName?: string | undefined;
  /** Set on a global reached through a list-qualified name (`name` is then `LIST.NAME`). */
  globalList?: string;
  /** A library block's member from a PUBLIC or PRIVATE `VAR` section. */
  access?: "PUBLIC" | "PRIVATE";
  /** A library's global instance whose FB_init the program's start-up runs (manifest `fbInit`). */
  libraryFbInit?: true;
  /** That FB_init work changes nothing that is read of the instance. */
  libraryFbInitUnread?: true;
  /** A library's global whose name is `LIST__X`: `LIST.X`, as messages show it. */
  libraryListName?: string;
  /** A `VAR_IN_OUT CONSTANT` parameter: a read-only reference to the caller's storage. */
  isInOutConstant?: true;
}

/**
 * Constant symbol
 */
export interface ConstantSymbol extends BaseSymbol {
  kind: "constant";
  declaration: VarDeclaration;
  /** A `VAR_INPUT CONSTANT`: constant inside its own instance only. */
  isInput?: true;
  /** A `VAR_EXTERNAL CONSTANT`: the global constant it names has the value. */
  isExternal?: true;
  value?: unknown;
  /** A global constant given beside the sources (`-D`, `globalConstants`, a library's). */
  supplied?: true;
  /** Set on a global reached through a list-qualified name (`name` is then `LIST.NAME`). */
  globalList?: string;
}

/**
 * Function symbol
 */
export interface FunctionSymbol extends BaseSymbol {
  kind: "function";
  declaration: FunctionDeclaration;
  /** Absent for a FUNCTION without a result. */
  returnType?: IECType;
  parameters: VariableSymbol[];
  /** Name of the library this function came from, set only by `registerLibrarySymbols`. */
  libraryName?: string;
  /** The C++ name the archive records, when it cannot keep the declared name (`LIMIT__L`). */
  cppName?: string;
  /** Called instead of the standard function of its name, where its arguments fit it. */
  replacesStandard?: true;
  /** Of the library a dialect has for its standard functions: every call of the name means it. */
  ofDialect?: true;
  /** A library function's role (manifest `role`): what it does to memory. */
  memoryRole?: FunctionRole;
  /** A library function: the global instances with FB_init work calling it reads (manifest `fbInitReads`). */
  fbInitReads?: readonly string[];
  /** A library function whose parameters carry their POINTER TO, REF_TO and ARRAY shapes. */
  parameterShapes?: true;
  /** A library function whose archive records every written STRING length. */
  stringLengthsRecorded?: true;
}

/**
 * Function block symbol
 */
/** The variable `upper` a library block itself declares; its declaration has no variable blocks. */
export function ownLibraryVariable(
  block: FunctionBlockSymbol,
  upper: string,
): VariableSymbol | undefined {
  return [
    ...block.inputs,
    ...block.outputs,
    ...block.inouts,
    ...block.locals,
    ...(block.temps ?? []),
  ].find((v) => v.name.toUpperCase() === upper);
}

export interface FunctionBlockSymbol extends BaseSymbol {
  kind: "functionBlock";
  declaration: FunctionBlockDeclaration;
  inputs: VariableSymbol[];
  outputs: VariableSymbol[];
  inouts: VariableSymbol[];
  /** The place of each in-out among a library block's inputs and in-outs together. */
  inoutPositions?: readonly number[];
  locals: VariableSymbol[];
  /**
   * Name of the library this function block came from, set only by
   * `registerLibrarySymbols`.
   *
   * The explicit marker that tells a library FB from a user-defined one. The
   * leaf walk used to infer it from "are the flat arrays populated", which is
   * a proxy that fails quietly in both directions — a user FB read as a
   * library one loses its whole subtree, and vice versa names members that do
   * not exist.
   */
  libraryName?: string;
  /** Of the library a dialect has for its standard blocks. */
  ofDialect?: true;
  /** The C++ name the archive records, when it cannot keep the declared name (`ABS__L`). */
  cppName?: string;
  /**
   * The library that declares the block this library block extends, when the
   * extending archive records it. A bare base name resolved through the global
   * scope would take another loaded library's block of that name.
   */
  libraryBaseLibrary?: string;
  /** The library of that block when it is recorded but not loaded. */
  libraryBaseUnloaded?: string;
  /** The VAR_INST variables of a library FB's methods, as `METHOD.VARIABLE`. */
  methodVariables?: VariableSymbol[];
  /** The archive lists the library FB's own VAR members (`locals`), none included. */
  localsRecorded?: boolean;
  /** A library FB's `VAR_TEMP` members, from archives that list them. */
  temps?: VariableSymbol[];
  /**
   * A library FB's method and action names, set only when its archive lists
   * every member of the block (properties, temps, base): a name that is none of
   * them, nor a variable or property, is then not a member.
   */
  libraryMethodNames?: string[];
  /** A library FB whose archive records its METHOD FB_init as its start-up FB_init (manifest `fbInit`). */
  fbInit?: true;
  /** A library FB whose C++ class runs its members' FB_init (manifest `fbInitMembers`). */
  fbInitMembers?: true;
  /** A library FB: what each of its code reads (manifest `fbInitCodeReads`). */
  fbInitCodeReads?: Readonly<Record<string, readonly string[]>>;
  /** A library FB whose archive lists a METHOD named FB_init, recorded or not. */
  fbInitMethod?: true;
  /** A library FB whose archive lists no methods or no locals (older archives): its FB_init work is not known. */
  fbInitUnknown?: true;
  /** A library FB: the global instances with FB_init work creating an instance reads (manifest `fbInitReads`). */
  fbInitReads?: readonly string[];
  /** A library FB whose C++ class has `__fb_exit_all` (manifest `fbExit`). */
  fbExit?: true;
  /** A library FB whose archive lists a METHOD named FB_exit, recorded or not. */
  fbExitMethod?: true;
  /** A library FB's own METHODs as declarations without bodies, parsed on first call from archives that list them. */
  libraryMethods?: () => MethodDeclaration[] | undefined;
  /** A library FB whose archive records every written STRING length. */
  stringLengthsRecorded?: true;
  /** An older archive's block whose C++ class gave every STRING in/out's length. */
  inOutLengthsRecovered?: true;
  /** An older archive's METHODs (upper case) whose C++ prototypes gave every STRING length. */
  prototypeShapedMethods?: string[];
}

/**
 * Program symbol
 */
export interface ProgramSymbol extends BaseSymbol {
  kind: "program";
  declaration: ProgramDeclaration;
  variables: VariableSymbol[];
}

/**
 * Type symbol
 */
export interface TypeSymbol extends BaseSymbol {
  kind: "type";
  declaration: TypeDeclaration;
  resolvedType: IECType;
  /** A library TYPE: the global instances with FB_init work creating one reads (manifest `fbInitReads`). */
  fbInitReads?: readonly string[];
  /** The name a library declares its TYPE under, where `name` is the emitted one. */
  declaredName?: string;
}

/**
 * Enum value symbol
 */
export interface EnumValueSymbol extends BaseSymbol {
  kind: "enumValue";
  enumType: string;
  value: number;
}

/**
 * Union of all symbol types
 */
export type AnySymbol =
  | VariableSymbol
  | ConstantSymbol
  | FunctionSymbol
  | FunctionBlockSymbol
  | ProgramSymbol
  | TypeSymbol
  | EnumValueSymbol;

/**
 * Whether `sym` names a constant: a VAR CONSTANT, a VAR_GLOBAL CONSTANT, a
 * VAR_EXTERNAL CONSTANT, or a library's constant global (a variable symbol
 * whose declaration carries `libraryConstant`).
 */
export function isConstantSymbol(sym: AnySymbol | undefined): boolean {
  return (
    sym?.kind === "constant" ||
    // A result or PROPERTY value symbol may carry no declaration
    (sym?.kind === "variable" &&
      ((sym.declaration as VarDeclaration | undefined)?.libraryConstant ===
        true ||
        sym.isInOutConstant === true))
  );
}

/** Whether `sym` is a `VAR_IN_OUT CONSTANT` parameter. */
export function isInOutConstantSymbol(sym: AnySymbol | undefined): boolean {
  return (
    sym?.kind === "variable" &&
    (sym.isInOutConstant === true ||
      (sym.isInOut === true &&
        (sym.declaration as VarDeclaration | undefined)?.libraryConstant ===
          true))
  );
}

/**
 * The constant whose storage `expr` names in `scope`, as written (`kc`, also
 * for `karr[1]` or `ks.m`); undefined for a variable, and where a dereference
 * leaves the constant (`kp^`, a REFERENCE TO). `THIS^.m` is not resolved here.
 */
export function constantStorageName(
  expr: Expression,
  scope: Scope,
): string | undefined {
  let e = expr;
  while (e.kind === "ParenthesizedExpression") e = e.expression;
  if (e.kind !== "VariableExpression") return undefined;
  if (
    e.isDereference ||
    e.accessChain?.some((st) => st.kind === "dereference") === true
  ) {
    return undefined;
  }
  const sym = scope.lookupStorage(e.name);
  if (sym?.kind !== "constant" && sym?.kind !== "variable") return undefined;
  if (!isConstantSymbol(sym)) return undefined;
  const declared = (sym.declaration as VarDeclaration | undefined)?.type;
  if (declared?.referenceKind === "reference_to") return undefined;
  return e.name;
}

/** What a step of an access path stands on: an FB or PROGRAM, a STRUCT, an array, a pointer. */
interface PathContainer {
  scope?: Scope | undefined;
  /** A library FUNCTION_BLOCK, whose members are not followed. */
  libraryFb?: true;
  /** A library FUNCTION_BLOCK's symbol, for its constant members. */
  library?: FunctionBlockSymbol | undefined;
  /** An INTERFACE type, for its property prototypes. */
  interface?: InterfaceDeclaration | undefined;
  fields?: readonly VarDeclaration[] | undefined;
  element?: TypeReference | undefined;
  pointee?: TypeReference | undefined;
}

/** A constant member and the path that reaches it. */
export interface ConstantMember {
  /** The path as written (`m.k`, `THIS^.KB`, `pp^.k`, `g3[..][..].kf`). */
  path: string;
  member: VariableSymbol | ConstantSymbol;
}

/**
 * The constant member a path through a variable reaches, as written
 * (`m.k`, `THIS^.kb`, `SUPER^.kb`, `Main.k`, `a[..].kf`, `pg^.kf`,
 * `sg.g.kf`): a `VAR CONSTANT` of a PROGRAM or FUNCTION_BLOCK (or of its
 * base), reached through an instance (directly, as an array element, a
 * STRUCT field, through a REFERENCE TO or a dereferenced pointer), the
 * PROGRAM's name, or THIS^/SUPER^ in `ownFb`. A `VAR_INPUT CONSTANT` counts
 * only as the own instance's (THIS^, SUPER^) or a PROGRAM's: another FB
 * instance's is how its input is set. A constant root is
 * constantStorageName's. An FB member is reported only from inside that FB
 * or a block derived from it (`internals`: anywhere, as a test file may);
 * outside, the access itself is refused.
 */
export function constantMemberAt(
  expr: Expression,
  scope: Scope,
  tables: SymbolTables,
  ownFb: string | undefined,
  internals = false,
  ast?: CompilationUnit,
): ConstantMember | undefined {
  const walked = walkConstantPath(
    expr,
    scope,
    tables,
    ownFb,
    internals,
    false,
    {
      followPublic: true,
      ...(ast !== undefined ? { ast } : {}),
    },
  );
  return walked?.constant?.root === false ? walked.constant : undefined;
}

/**
 * The FUNCTION_BLOCK or PROGRAM instance `expr` names, when its whole path resolves to
 * one: the path as written (`kfb`, `kfbs[..]`, `ks.c`, `pr.kc`, `THIS^.KD`,
 * `s.fa[..].kc`), and whether it is, or lies in, a constant with no
 * dereference or REFERENCE TO after it. Calling such an instance changes it.
 */
export function fbInstanceAt(
  expr: Expression,
  scope: Scope,
  tables: SymbolTables,
  ownFb: string | undefined,
  internals = false,
  ast?: CompilationUnit,
): { path: string; constant: boolean; program?: true } | undefined {
  const walked = walkConstantPath(
    expr,
    scope,
    tables,
    ownFb,
    internals,
    false,
    {
      followPublic: true,
      ...(ast !== undefined ? { ast } : {}),
    },
  );
  if (walked === undefined) return undefined;
  const end = walked.end;
  const program = end.scope !== undefined && tables.isProgramScope(end.scope);
  return end.libraryFb === true ||
    program ||
    (end.scope !== undefined && tables.isFBScope(end.scope))
    ? {
        path: walked.path,
        constant: walked.reference !== true && walked.constant !== undefined,
        ...(program ? { program } : {}),
      }
    : undefined;
}

/**
 * The constant a `REF=` to `expr` rebinds, as written (`kr`, `kh.rc`,
 * `ks.rc`, `THIS^.kh.rc`): `expr` ends at a REFERENCE TO that is, or lies
 * in, a constant. Rebinding it changes that constant.
 */
export function constantReboundAt(
  expr: Expression,
  scope: Scope,
  tables: SymbolTables,
  ownFb: string | undefined,
  internals = false,
  ast?: CompilationUnit,
): string | undefined {
  const walked = walkConstantPath(expr, scope, tables, ownFb, internals, true, {
    followPublic: true,
    ...(ast !== undefined ? { ast } : {}),
  });
  return walked?.reference === true && walked.constant !== undefined
    ? walked.path
    : undefined;
}

/** How far walkConstantPath got: the path walked, where it ends, and the constant it passed. */
interface WalkedPath {
  path: string;
  end: PathContainer;
  constant?:
    | (ConstantMember & { root: boolean; readOnlyInOut?: true })
    | undefined;
  /** The path's last step (or its root, with no step) is declared REFERENCE TO. */
  reference?: boolean;
}

/** `expr`'s own access steps, legacy fields converted when it has no chain. */
function expressionSteps(expr: VariableExpression): AccessStep[] {
  return (
    expr.accessChain ?? [
      ...(expr.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: expr.subscripts }]
        : []),
      ...expr.fieldAccess.map((name) => ({ kind: "field" as const, name })),
      ...(expr.isDereference ? [{ kind: "dereference" as const }] : []),
    ]
  );
}

/** Whether `name` is `fb` or one of its bases. */
function chainHas(
  tables: SymbolTables,
  fb: FunctionBlockSymbol,
  name: string,
): boolean {
  const upper = name.toUpperCase();
  const seen = new Set<string>();
  let current: FunctionBlockSymbol | undefined = fb;
  while (current !== undefined && !seen.has(current.name.toUpperCase())) {
    if (current.name.toUpperCase() === upper) return true;
    seen.add(current.name.toUpperCase());
    current = tables.lookupFunctionBlockBase(current);
  }
  return false;
}

/** A value without its parentheses. */
function withoutParens(value: Expression | undefined): Expression | undefined {
  let e = value;
  while (e?.kind === "ParenthesizedExpression") e = e.expression;
  return e;
}

/** The ADR/REF/REF_LINK operand a value is, when it is one. */
function pointerOperandOf(
  value: Expression | undefined,
): Expression | undefined {
  const call = withoutParens(value);
  if (call?.kind === "RefExpression") return withoutParens(call.operand);
  return call?.kind === "FunctionCallExpression" &&
    call.arguments.length === 1 &&
    ["ADR", "REF", "REF_LINK"].includes(call.functionName.toUpperCase())
    ? withoutParens(call.arguments[0]!.value)
    : undefined;
}

/** Whether a type's reference kind is a REFERENCE TO (aliasing the object). */
function isReferenceKind(kind: ReferenceKind): boolean {
  return kind === "ref_to" || kind === "reference_to";
}

/** The reference kind a type declares, a TYPE alias chain followed. */
function referenceKindOf(
  type: TypeReference,
  tables: SymbolTables,
  depth = 0,
): ReferenceKind {
  if (type.referenceKind !== "none" || depth > 16) return type.referenceKind;
  const symbol = tables.lookupType(type.name);
  if (symbol === undefined) return "none";
  const definition = symbol.declaration?.definition;
  return definition?.kind === "TypeReference"
    ? referenceKindOf(definition, tables, depth + 1)
    : "none";
}

/** Whether a value denotes the instance itself (`ADR(THIS^)`, `THIS^`). */
function isInstanceValue(value: Expression | undefined): boolean {
  if (isSelfPointer(value)) return true;
  let e = value;
  while (e?.kind === "ParenthesizedExpression") e = e.expression;
  return (
    e?.kind === "VariableExpression" &&
    (e.name.toUpperCase() === "THIS" || e.name.toUpperCase() === "SUPER") &&
    expressionSteps(e).every((s) => s.kind === "dereference")
  );
}

/** Whether a value is the instance itself (`ADR(THIS^)`). */
function isSelfPointer(value: Expression | undefined): boolean {
  const operand = pointerOperandOf(value);
  return (
    operand?.kind === "VariableExpression" &&
    operand.name.toUpperCase() === "THIS" &&
    operand.fieldAccess.length === 0 &&
    operand.subscripts.length === 0 &&
    (operand.accessChain === undefined ||
      operand.accessChain.every((st) => st.kind === "dereference"))
  );
}

const expressionUniqueIds = new WeakMap<object, number>();
let nextExpressionUniqueId = 1;

/** A stable key for a getter value: same path/call/literal, casing folded. */
function getterValueKey(value: Expression): string {
  const e = withoutParens(value) ?? value;
  switch (e.kind) {
    case "VariableExpression":
      return `V:${e.name.toUpperCase()}${expressionSteps(e)
        .map((step) =>
          step.kind === "field"
            ? `.${step.name.toUpperCase()}`
            : step.kind === "dereference"
              ? "^"
              : `[${step.indices.map(getterValueKey).join(",")}]`,
        )
        .join("")}`;
    case "RefExpression":
      return `REF:${getterValueKey(e.operand)}`;
    case "FunctionCallExpression":
      return `CALL:${e.functionName.toUpperCase()}(${e.arguments
        .map(
          (arg) =>
            `${arg.name?.toUpperCase() ?? ""}${arg.isOutput ? "=>" : ":"}${getterValueKey(arg.value)}`,
        )
        .join(",")})`;
    case "LiteralExpression":
      return `LIT:${e.typePrefix?.toUpperCase() ?? ""}:${e.literalType}:${String(e.value)}`;
    case "UnaryExpression":
      return `UN:${e.operator}:${getterValueKey(e.operand)}`;
    case "BinaryExpression":
      return `BIN:${e.operator}:${getterValueKey(e.left)}:${getterValueKey(e.right)}`;
    default: {
      let id = expressionUniqueIds.get(e);
      if (id === undefined) {
        id = nextExpressionUniqueId++;
        expressionUniqueIds.set(e, id);
      }
      return `?${id}`;
    }
  }
}

/** The most getter values one getter, or one constant-path walk, may expand. */
const MAX_GETTER_MAY_SET = 64;

type GetterMemo = Map<string, Expression[] | null>;

/**
 * The values a PROPERTY's GET can return (`PK := ADR(THIS^)`), its statements
 * read as the getter runs: a local keeps the value assigned before its use, a
 * property the GET names is followed on the instance (`dynamic` is the type
 * the getter runs on, an override included), a branch adds the values its
 * paths can leave, and a RETURN leaves with the values its path holds.
 */
function propertyGetterValue(
  property: PropertyDeclaration | undefined,
  owner: FunctionBlockSymbol,
  tables: SymbolTables,
  dynamic: FunctionBlockSymbol = owner,
  visited = new Set<string>(),
  memo: GetterMemo = new Map(),
  unknown?: { value: boolean },
): Expression[] {
  if (property === undefined) return [];
  const key = `${dynamic.name.toUpperCase()}|${owner.name.toUpperCase()}|${property.name.toUpperCase()}`;
  const cached = memo.get(key);
  if (cached !== undefined) {
    if (cached === null && unknown !== undefined) unknown.value = true;
    return cached ?? [];
  }
  if (visited.has(key)) {
    if (unknown !== undefined) unknown.value = true;
    return [];
  }
  visited.add(key);
  try {
    const result = getterValue(
      property,
      owner,
      tables,
      dynamic,
      visited,
      memo,
      unknown ?? { value: false },
    );
    const value = result.length > 0 ? result : null;
    memo.set(key, value);
    if (value === null && unknown !== undefined) unknown.value = true;
    return result;
  } finally {
    visited.delete(key);
  }
}

/** propertyGetterValue's body, once its property is on the visited path. */
function getterValue(
  property: PropertyDeclaration,
  owner: FunctionBlockSymbol,
  tables: SymbolTables,
  dynamic: FunctionBlockSymbol,
  visited: Set<string>,
  memo: GetterMemo,
  unknown: { value: boolean },
): Expression[] {
  const body =
    property.getter !== undefined && property.getter.length > 0
      ? property.getter
      : property.getterMethod === undefined
        ? undefined
        : declarationNamed(
            owner.declaration.methods,
            property.getterMethod.toUpperCase(),
          )?.body;
  if (body === undefined) return [];
  const upper = property.name.toUpperCase();
  // The accessor's own names hide a property of the same name
  const accessor =
    property.getterMethod === undefined
      ? undefined
      : declarationNamed(
          owner.declaration.methods,
          property.getterMethod.toUpperCase(),
        );
  const localBlocks = [
    ...(property.getterVarBlocks ?? []),
    ...(accessor?.varBlocks ?? []),
  ];
  const locals = new Set(
    localBlocks
      .flatMap((b) => b.declarations)
      .flatMap((d) => d.names.map((n) => n.toUpperCase())),
  );
  const referenceLocals = new Set<string>();
  for (const block of localBlocks) {
    for (const decl of block.declarations) {
      const kind = referenceKindOf(decl.type, tables);
      if (kind !== "reference_to" && kind !== "ref_to") continue;
      for (const name of decl.names) referenceLocals.add(name.toUpperCase());
    }
  }
  /** The value an accessor local is declared with, before any assignment. */
  const initializers = new Map<string, Expression>();
  for (const block of [
    ...(property.getterVarBlocks ?? []),
    ...(accessor?.varBlocks ?? []),
  ]) {
    for (const decl of block.declarations) {
      if (decl.initialValue === undefined) continue;
      for (const n of decl.names) {
        initializers.set(n.toUpperCase(), decl.initialValue);
      }
    }
  }
  const unique = (list: readonly Expression[]): Expression[] => {
    const out: Expression[] = [];
    const seen = new Set<string>();
    for (const e of list) {
      const key = getterValueKey(e);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(e);
      if (out.length > MAX_GETTER_MAY_SET) {
        unknown.value = true;
        return [];
      }
    }
    return out;
  };
  /** The expressions a value stands for now, a local's copy included. */
  const deref = (value: Expression, guard: Set<string>): Expression[] => {
    let current = value;
    for (let depth = 0; depth < 32; depth++) {
      while (current.kind === "ParenthesizedExpression") {
        current = current.expression;
      }
      const referenceLocalTargets = (
        operand: Expression | undefined,
      ): Expression[] | undefined => {
        if (
          operand?.kind !== "VariableExpression" ||
          operand.fieldAccess.length > 0 ||
          operand.subscripts.length > 0 ||
          operand.isDereference ||
          (operand.accessChain?.length ?? 0) > 0
        ) {
          return undefined;
        }
        const localName = operand.name.toUpperCase();
        if (!referenceLocals.has(localName)) return undefined;
        if (guard.has(localName)) return [];
        let held = assigned.get(localName);
        if (held === undefined && locals.has(localName)) {
          const initial = initializers.get(localName);
          if (initial !== undefined) {
            const copy = new Set(guard);
            copy.add(localName);
            held = deref(initial, copy);
          }
        }
        if (held === undefined) return undefined;
        return unique(
          held.map((target) =>
            target.kind === "RefExpression" ? target.operand : target,
          ),
        );
      };
      if (current.kind === "FunctionCallExpression") {
        const callName = current.functionName.toUpperCase();
        const arg = current.arguments[0];
        if (
          (callName === "ADR" ||
            callName === "REF" ||
            callName === "REF_LINK") &&
          arg !== undefined &&
          current.arguments.length === 1
        ) {
          const held = referenceLocalTargets(withoutParens(arg.value));
          if (held !== undefined) {
            return unique(
              held.map((target) => ({
                ...current,
                arguments: [{ ...arg, value: target }],
              })),
            );
          }
        }
      } else if (current.kind === "RefExpression") {
        const held = referenceLocalTargets(withoutParens(current.operand));
        if (held !== undefined) {
          return unique(
            held.map((target) => ({ ...current, operand: target })),
          );
        }
      }
      if (
        current.kind !== "VariableExpression" ||
        current.fieldAccess.length > 0 ||
        current.subscripts.length > 0 ||
        current.isDereference
      ) {
        return [current];
      }
      const name = current.name.toUpperCase();
      const held = assigned.get(name);
      if (held !== undefined) {
        if (guard.has(name)) return [];
        const out: Expression[] = [];
        for (const next of held) {
          const copy = new Set(guard);
          copy.add(name);
          out.push(...deref(next, copy));
          if (unknown.value) return [];
        }
        return unique(out);
      }
      // An accessor local starts at its initializer; unassigned it holds
      // its default, which is no path to follow
      if (locals.has(name)) {
        const initial = initializers.get(name);
        if (initial === undefined || guard.has(name)) return [];
        guard.add(name);
        current = initial;
        continue;
      }
      // The getter's own C++ scope names the property it sees; the access is
      // virtual, so the most derived override on the instance answers
      const lexical = tables.propertyInChain(owner, name);
      if (lexical !== undefined) {
        const chosen = tables.propertyInChain(dynamic, name, false) ?? lexical;
        return propertyGetterValue(
          chosen.property,
          chosen.owner,
          tables,
          dynamic,
          visited,
          memo,
          unknown,
        );
      }
      return [current];
    }
    return [];
  };
  // The accessor's local values, straight-line; a branch's local assignment
  // is not merged (the property's own values are)
  const assigned = new Map<string, Expression[]>();
  /** The value paths of a conditional: its branch bodies and an else. */
  const branchBodies = (
    stmt: Statement,
  ): { bodies: Statement[][]; hasElse: boolean } => {
    if (stmt.kind === "CaseStatement") {
      const cases = stmt.cases ?? [];
      const elseStatements = stmt.elseStatements ?? [];
      return {
        bodies: [
          ...cases.map((c) => c.statements),
          ...(elseStatements.length > 0 ? [elseStatements] : []),
        ],
        hasElse: elseStatements.length > 0,
      };
    }
    if (stmt.kind !== "IfStatement") return { bodies: [], hasElse: true };
    const condition = stmt.condition;
    const literal =
      condition.kind === "LiteralExpression" && condition.literalType === "BOOL"
        ? condition.value === true
        : undefined;
    const elseStatements = stmt.elseStatements ?? [];
    if (literal === true)
      return { bodies: [stmt.thenStatements ?? []], hasElse: true };
    if (literal === false) {
      return {
        bodies: [
          ...(stmt.elsifClauses ?? []).map((c) => c.statements),
          ...(elseStatements.length > 0 ? [elseStatements] : []),
        ],
        hasElse: elseStatements.length > 0,
      };
    }
    return {
      bodies: [
        stmt.thenStatements ?? [],
        ...(stmt.elsifClauses ?? []).map((c) => c.statements),
        ...(elseStatements.length > 0 ? [elseStatements] : []),
      ],
      hasElse: elseStatements.length > 0,
    };
  };
  interface Flow {
    values: Expression[];
    returned: Expression[];
    always: boolean;
  }
  const cloneAssigned = (): Map<string, Expression[]> => {
    const copy = new Map(
      [...assigned].map(([name, values]) => [name, [...values]]),
    );
    for (const name of locals) {
      if (copy.has(name)) continue;
      const initial = initializers.get(name);
      if (initial === undefined) continue;
      const values = deref(initial, new Set([name]));
      if (unknown.value) return copy;
      if (values.length > 0) copy.set(name, values);
    }
    return copy;
  };
  const restoreAssigned = (snapshot: Map<string, Expression[]>): void => {
    assigned.clear();
    for (const [name, values] of snapshot) assigned.set(name, [...values]);
  };
  const mergeAssigned = (
    snapshots: readonly Map<string, Expression[]>[],
  ): void => {
    const keys = new Set<string>();
    for (const snapshot of snapshots) {
      for (const key of snapshot.keys()) keys.add(key);
    }
    const next = new Map<string, Expression[]>();
    for (const key of keys) {
      const values: Expression[] = [];
      for (const snapshot of snapshots) {
        const part = snapshot.get(key);
        if (part !== undefined) values.push(...part);
      }
      const merged = unique(values);
      if (unknown.value) return;
      if (merged.length > 0) next.set(key, merged);
    }
    assigned.clear();
    for (const [key, values] of next) assigned.set(key, values);
  };
  /** The values the property can hold along each path of `stmts`. */
  const evalBlock = (
    stmts: readonly Statement[],
    state: readonly Expression[],
  ): Flow => {
    let values = [...state];
    const returned: Expression[] = [];
    for (const stmt of stmts) {
      if (unknown.value) {
        return { values: [], returned: [], always: false };
      }
      if (stmt.kind === "ReturnStatement") {
        return {
          values: [],
          returned: unique([...returned, ...values]),
          always: true,
        };
      }
      if (
        stmt.kind === "AssignmentStatement" ||
        stmt.kind === "RefAssignStatement"
      ) {
        const target = stmt.target;
        if (target.kind !== "VariableExpression") continue;
        if (
          target.fieldAccess.length > 0 ||
          target.subscripts.length > 0 ||
          target.isDereference
        ) {
          continue;
        }
        const source =
          stmt.kind === "AssignmentStatement" ? stmt.value : stmt.source;
        const assignedValues = deref(source, new Set());
        if (unknown.value) {
          return { values: [], returned: [], always: false };
        }
        const name = target.name.toUpperCase();
        if (name === upper) values = assignedValues;
        if (assignedValues.length > 0) assigned.set(name, assignedValues);
        else assigned.delete(name);
        continue;
      }
      if (stmt.kind === "IfStatement" || stmt.kind === "CaseStatement") {
        const { bodies, hasElse } = branchBodies(stmt);
        const baseAssigned = cloneAssigned();
        const snapshots: Map<string, Expression[]>[] = [];
        const merged: Expression[] = [];
        let allReturn = bodies.length > 0;
        for (const branch of bodies) {
          restoreAssigned(baseAssigned);
          const flow = evalBlock(branch, values);
          if (unknown.value) {
            return { values: [], returned: [], always: false };
          }
          // A path that returns leaves with its own value, always
          returned.push(...flow.returned);
          if (flow.always) continue;
          allReturn = false;
          merged.push(...flow.values);
          snapshots.push(cloneAssigned());
        }
        if (!hasElse) {
          allReturn = false;
          merged.push(...values);
          snapshots.push(baseAssigned);
        }
        if (allReturn) {
          return { values: [], returned: unique(returned), always: true };
        }
        if (snapshots.length > 0) {
          mergeAssigned(snapshots);
          if (unknown.value) {
            return { values: [], returned: [], always: false };
          }
        } else {
          restoreAssigned(baseAssigned);
        }
        values = unique(merged);
        if (unknown.value) {
          return { values: [], returned: [], always: false };
        }
        continue;
      }
      if (
        stmt.kind === "ForStatement" ||
        stmt.kind === "WhileStatement" ||
        stmt.kind === "RepeatStatement"
      ) {
        const loopBody =
          (stmt as { body?: Statement[] }).body ??
          (stmt as { statements?: Statement[] }).statements ??
          [];
        const baseAssigned = cloneAssigned();
        const flow = evalBlock(loopBody, values);
        if (unknown.value) {
          return { values: [], returned: [], always: false };
        }
        returned.push(...flow.returned);
        const bodyAssigned = cloneAssigned();
        mergeAssigned(
          flow.always ? [baseAssigned] : [baseAssigned, bodyAssigned],
        );
        if (unknown.value) {
          return { values: [], returned: [], always: false };
        }
        values = unique([...values, ...flow.values]);
        if (unknown.value) {
          return { values: [], returned: [], always: false };
        }
        continue;
      }
    }
    return { values, returned: unique(returned), always: false };
  };
  const flow = evalBlock(body, []);
  if (unknown.value) return [];
  return unique([...flow.returned, ...flow.values]);
}

/** A pointer/reference value the getter points-to walk can follow. */
interface PendingTarget {
  value: Expression;
  /** `REF=` stores the address of the source expression. */
  asAddress?: true;
  /** The FB whose body or initializer the expression is written in. */
  ownerName?: string;
  /** The POU body the expression is written in, for its locals. */
  scopeKey?: string;
  members: ReadonlySet<string>;
  locals: ReadonlyMap<string, TypeReference>;
}

/** An initializer expression with the FB scope its THIS and members resolve in. */
interface InitValue {
  expr: Expression;
  owner?: FunctionBlockSymbol;
  /** THIS in `expr` is the receiver object inside the guarded constant. */
  thisIsReceiver: boolean;
}

/** The initializer of a receiver object; unknown when it cannot be matched. */
interface ObjectInit {
  value?: InitValue;
  known: boolean;
}

interface GetterPointsData {
  globals: Map<string, PendingTarget[]>;
  members: Map<string, PendingTarget[]>;
  paths: Map<string, PendingTarget[]>;
  locals: Map<string, PendingTarget[]>;
  /** The bodies that pass their own result variable on, by scope key: a call may set it. */
  passedResults: Set<string>;
}

const getterPointsCache = new WeakMap<CompilationUnit, GetterPointsData>();
const testGetterPointsCache = new WeakMap<
  CompilationUnit,
  WeakMap<TestFile, GetterPointsData>
>();

/** The names a body declares with their types, a FUNCTION's or METHOD's result included. */
function localsOfCallable(
  blocks: readonly VarBlock[],
  callable: FunctionDeclaration | MethodDeclaration | undefined,
): Map<string, TypeReference> {
  const locals = new Map<string, TypeReference>();
  if (callable?.returnType !== undefined) {
    locals.set(callable.name.toUpperCase(), callable.returnType);
  }
  for (const block of blocks) {
    // A constant global keeps its own storage, which is no local's
    if (
      callable !== undefined &&
      block.blockType === "VAR_EXTERNAL" &&
      block.isConstant
    ) {
      continue;
    }
    for (const decl of block.declarations) {
      for (const name of decl.names) locals.set(name.toUpperCase(), decl.type);
    }
  }
  return locals;
}

/** Whether `callable`'s body gives its result variable to a call, which may set it. */
function passesResult(
  callable: FunctionDeclaration | MethodDeclaration,
): boolean {
  const upper = callable.name.toUpperCase();
  let passed = false;
  for (const stmt of callable.body) {
    walkAST(stmt, (node) => {
      const operand =
        node.kind === "RefExpression"
          ? (node as RefExpression).operand
          : node.kind === "Argument"
            ? (node as Argument).value
            : undefined;
      const value = withoutParens(operand);
      if (
        value?.kind === "VariableExpression" &&
        value.name.toUpperCase() === upper
      ) {
        passed = true;
      }
    });
  }
  return passed;
}

/** Pointer/reference initializers and assignments across `ast`, for getter values. */
function getterPointsData(
  ast: CompilationUnit,
  testFile?: TestFile,
): GetterPointsData {
  if (testFile !== undefined) {
    const cached = testGetterPointsCache.get(ast)?.get(testFile);
    if (cached !== undefined) return cached;
  } else {
    const cached = getterPointsCache.get(ast);
    if (cached !== undefined) return cached;
  }
  const data: GetterPointsData = {
    globals: new Map(),
    members: new Map(),
    paths: new Map(),
    locals: new Map(),
    passedResults: new Set(),
  };
  const add = (
    map: Map<string, PendingTarget[]>,
    key: string,
    value: PendingTarget,
  ): void => {
    map.set(key, [...(map.get(key) ?? []), value]);
  };
  const namesAndTypes = (
    blocks: readonly VarBlock[],
  ): Map<string, TypeReference> => {
    const names = new Map<string, TypeReference>();
    for (const block of blocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          names.set(name.toUpperCase(), decl.type);
        }
      }
    }
    return names;
  };
  const fbs = new Map(
    ast.functionBlocks.map((fb) => [fb.name.toUpperCase(), fb]),
  );
  const chainNames = (name: string): Set<string> => {
    const names = new Set<string>();
    const seen = new Set<string>();
    let current: string | undefined = name.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const fb = fbs.get(current);
      if (fb === undefined) break;
      for (const n of namesAndTypes(fb.varBlocks).keys()) names.add(n);
      current = fb.extends?.toUpperCase();
    }
    return names;
  };
  const declaringFb = (
    ownerName: string,
    member: string,
  ): string | undefined => {
    const upper = member.toUpperCase();
    const seen = new Set<string>();
    let current: string | undefined = ownerName.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const fb = fbs.get(current);
      if (fb === undefined) break;
      for (const block of fb.varBlocks) {
        for (const decl of block.declarations) {
          if (decl.names.some((n) => n.toUpperCase() === upper)) {
            return fb.name;
          }
        }
      }
      current = fb.extends?.toUpperCase();
    }
    return undefined;
  };
  interface CollectContext {
    ownerName?: string;
    scopeKey?: string;
    members: ReadonlySet<string>;
    locals: ReadonlyMap<string, TypeReference>;
  }
  const pendingOf = (
    value: Expression,
    asAddress: boolean,
    ctx: CollectContext,
  ): PendingTarget => ({
    value,
    ...(asAddress ? { asAddress: true as const } : {}),
    ...(ctx.ownerName !== undefined ? { ownerName: ctx.ownerName } : {}),
    ...(ctx.scopeKey !== undefined ? { scopeKey: ctx.scopeKey } : {}),
    members: ctx.members,
    locals: ctx.locals,
  });
  const recordTarget = (
    target: Expression,
    value: Expression,
    asAddress: boolean,
    ctx: CollectContext,
  ): void => {
    if (target.kind !== "VariableExpression") return;
    const steps = expressionSteps(target);
    const root = target.name.toUpperCase();
    if (steps.length === 0) {
      if (ctx.locals.has(root)) {
        if (ctx.scopeKey !== undefined) {
          add(
            data.locals,
            `${ctx.scopeKey}:${root}`,
            pendingOf(value, asAddress, ctx),
          );
        }
        return;
      }
      if (ctx.members.has(root) && ctx.ownerName !== undefined) {
        const owner = declaringFb(ctx.ownerName, root);
        if (owner !== undefined) {
          add(
            data.members,
            `${owner.toUpperCase()}.${root}`,
            pendingOf(value, asAddress, ctx),
          );
        }
        return;
      }
      add(data.globals, root, pendingOf(value, asAddress, ctx));
      return;
    }
    let index = 0;
    if (
      (root === "THIS" || root === "SUPER") &&
      steps[0]?.kind === "dereference"
    ) {
      index = 1;
    }
    const rest = steps.slice(index);
    const segments = rest.map((step) =>
      step.kind === "field"
        ? step.name.toUpperCase()
        : step.kind === "subscript"
          ? "[..]"
          : "^",
    );
    if (segments.length === 0) return;
    const pending = pendingOf(value, asAddress, ctx);
    if ((root === "THIS" || root === "SUPER") && ctx.ownerName !== undefined) {
      add(
        data.paths,
        `THIS:${ctx.ownerName.toUpperCase()}:${segments.join(".")}`,
        pending,
      );
      return;
    }
    if (ctx.locals.has(root)) {
      if (ctx.scopeKey !== undefined) {
        add(
          data.locals,
          `${ctx.scopeKey}:${[root, ...segments].join(".")}`,
          pending,
        );
      }
      return;
    }
    if (ctx.members.has(root) && ctx.ownerName !== undefined) {
      add(
        data.paths,
        `THIS:${ctx.ownerName.toUpperCase()}:${[root, ...segments].join(".")}`,
        pending,
      );
      return;
    }
    add(data.paths, `PATH:${[root, ...segments].join(".")}`, pending);
  };
  const collectBody = (
    body: readonly Statement[],
    ctx: CollectContext,
  ): void => {
    for (const stmt of body) {
      walkAST(stmt, (node) => {
        if (node.kind === "AssignmentStatement") {
          const assignment = node as Extract<
            Statement,
            { kind: "AssignmentStatement" }
          >;
          recordTarget(assignment.target, assignment.value, false, ctx);
        } else if (node.kind === "RefAssignStatement") {
          const assignment = node as Extract<
            Statement,
            { kind: "RefAssignStatement" }
          >;
          recordTarget(assignment.target, assignment.source, true, ctx);
        }
      });
    }
  };
  const collectScope = (
    blocks: readonly VarBlock[],
    body: readonly Statement[],
    ownerName: string | undefined,
    members: ReadonlySet<string>,
    scopeKey: string,
    /** The FUNCTION or METHOD the body is of: its name is its result variable. */
    callable?: FunctionDeclaration | MethodDeclaration,
  ): void => {
    const locals = localsOfCallable(blocks, callable);
    if (callable !== undefined && passesResult(callable)) {
      data.passedResults.add(scopeKey);
    }
    const ctx: CollectContext = {
      ...(ownerName !== undefined ? { ownerName } : {}),
      scopeKey,
      members,
      locals,
    };
    for (const block of blocks) {
      for (const decl of block.declarations) {
        if (decl.initialValue === undefined) continue;
        for (const name of decl.names) {
          add(
            data.locals,
            `${scopeKey}:${name.toUpperCase()}`,
            pendingOf(decl.initialValue, false, ctx),
          );
        }
      }
    }
    collectBody(body, ctx);
  };
  // Globals and their declaration initializers
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      if (decl.initialValue === undefined) continue;
      for (const name of decl.names) {
        add(
          data.globals,
          name.toUpperCase(),
          pendingOf(decl.initialValue, false, {
            members: new Set(),
            locals: new Map(),
          }),
        );
      }
    }
  }
  for (const fb of ast.functionBlocks) {
    const members = chainNames(fb.name);
    collectScope([], fb.body, fb.name, members, `FB:${fb.name.toUpperCase()}`);
    for (const method of fb.methods) {
      collectScope(
        method.varBlocks,
        method.body,
        fb.name,
        members,
        `METHOD:${fb.name.toUpperCase()}:${method.name.toUpperCase()}`,
        method,
      );
    }
    for (const prop of fb.properties) {
      if (prop.getter !== undefined && prop.getter.length > 0) {
        collectScope(
          prop.getterVarBlocks ?? [],
          prop.getter,
          fb.name,
          members,
          `GET:${fb.name.toUpperCase()}:${prop.name.toUpperCase()}`,
        );
      }
      if (prop.setter !== undefined && prop.setter.length > 0) {
        collectScope(
          prop.setterVarBlocks ?? [],
          prop.setter,
          fb.name,
          members,
          `SET:${fb.name.toUpperCase()}:${prop.name.toUpperCase()}`,
        );
      }
    }
    for (const action of fb.actions) {
      collectScope(
        [],
        action.body,
        fb.name,
        members,
        `ACTION:${fb.name.toUpperCase()}:${action.name.toUpperCase()}`,
      );
    }
  }
  for (const prog of ast.programs) {
    const progLocals = namesAndTypes(prog.varBlocks);
    collectScope(
      prog.varBlocks,
      prog.body,
      undefined,
      new Set(),
      `PROG:${prog.name.toUpperCase()}`,
    );
    for (const method of prog.methods) {
      const locals = new Map(progLocals);
      for (const [name, type] of namesAndTypes(method.varBlocks)) {
        locals.set(name, type);
      }
      const scopeKey = `PROGMETHOD:${prog.name.toUpperCase()}:${method.name.toUpperCase()}`;
      const ctx: CollectContext = {
        scopeKey,
        members: new Set(),
        locals,
      };
      for (const block of method.varBlocks) {
        for (const decl of block.declarations) {
          if (decl.initialValue === undefined) continue;
          for (const name of decl.names) {
            add(
              data.locals,
              `${scopeKey}:${name.toUpperCase()}`,
              pendingOf(decl.initialValue, false, ctx),
            );
          }
        }
      }
      collectBody(method.body, ctx);
    }
    for (const action of prog.actions) {
      collectScope(
        prog.varBlocks,
        action.body,
        undefined,
        new Set(),
        `PROGACTION:${prog.name.toUpperCase()}:${action.name.toUpperCase()}`,
      );
    }
  }
  for (const fn of ast.functions) {
    collectScope(
      fn.varBlocks,
      fn.body,
      undefined,
      new Set(),
      `FN:${fn.name.toUpperCase()}`,
      fn,
    );
  }
  if (testFile !== undefined) {
    const setupBlocks = testFile.setup?.varBlocks ?? [];
    const setupLocals = namesAndTypes(setupBlocks);
    const collectTestScope = (
      blocks: readonly VarBlock[],
      body: readonly TestStatement[],
      locals: ReadonlyMap<string, TypeReference>,
      scopeKey: string,
    ): void => {
      const ctx: CollectContext = {
        scopeKey,
        members: new Set(),
        locals,
      };
      for (const block of blocks) {
        for (const decl of block.declarations) {
          if (decl.initialValue === undefined) continue;
          for (const name of decl.names) {
            add(
              data.locals,
              `${scopeKey}:${name.toUpperCase()}`,
              pendingOf(decl.initialValue, false, ctx),
            );
          }
        }
      }
      collectBody(body as unknown as Statement[], ctx);
    };
    const setupKey = "SETUP";
    collectTestScope(
      setupBlocks,
      testFile.setup?.body ?? [],
      setupLocals,
      setupKey,
    );
    collectTestScope(
      [],
      testFile.teardown?.body ?? [],
      setupLocals,
      "TEARDOWN",
    );
    testFile.testCases.forEach((testCase, index) => {
      const locals = new Map(setupLocals);
      for (const [name, type] of namesAndTypes(testCase.varBlocks)) {
        locals.set(name, type);
      }
      collectTestScope(
        testCase.varBlocks,
        testCase.body,
        locals,
        `TEST:${index}`,
      );
    });
    let byTest = testGetterPointsCache.get(ast);
    if (byTest === undefined) {
      byTest = new WeakMap<TestFile, GetterPointsData>();
      testGetterPointsCache.set(ast, byTest);
    }
    byTest.set(testFile, data);
  } else {
    getterPointsCache.set(ast, data);
  }
  return data;
}

/**
 * Walk the access path of `expr` (see constantMemberAt), recording the
 * first constant it passes (its root, or a member) unless a dereference
 * or a REFERENCE TO leaves it; an unresolved step ends the walk where it
 * is. With `rebind`, a REFERENCE TO as the last step keeps the constant:
 * `REF=` rebinds the reference itself, which is the constant's storage.
 */
function walkConstantPath(
  expr: Expression,
  scope: Scope,
  tables: SymbolTables,
  ownFb: string | undefined,
  internals: boolean,
  rebind = false,
  context: {
    /** The block THIS names, when a getter's value is walked on its instance. */
    thisOwner?: FunctionBlockSymbol;
    /** The synthetic paths already expanded, so a getter returning itself ends. */
    expanded?: Set<string>;
    /** How many getter values this walk is nested in; a bound ends a growing path. */
    depth?: number;
    /** How many may-set getter paths one top-level walk may still expand. */
    maySet?: { remaining: number };
    /** Follow a PUBLIC property on an instance the walk cannot reach. */
    followPublic?: boolean;
    /** The getter expansions in progress; a property read again ends there. */
    expanding?: Set<string>;
    /** The walk names the property's declared type: its members are read by type. */
    byType?: boolean;
    /** Whether THIS is the enclosing block's own instance (a property may return another). */
    ownInstance?: boolean;
    /** The block whose getter is being read: its own scope is reachable too. */
    getterOwner?: string;
    /** The compilation unit, for getter pointer points-to. */
    ast?: CompilationUnit;
  } = {},
): WalkedPath | undefined {
  if ((context.depth ?? 0) > 32) return undefined;
  const expanded = context.expanded ?? new Set<string>();
  const expanding = context.expanding ?? new Set<string>();
  const maySet = context.maySet ?? { remaining: MAX_GETTER_MAY_SET };
  let e = expr;
  while (e.kind === "ParenthesizedExpression") e = e.expression;
  if (e.kind !== "VariableExpression") return undefined;
  const own = ownFb === undefined ? undefined : tables.getFBScope(ownFb);
  const getterOwn =
    context.getterOwner === undefined
      ? undefined
      : tables.getFBScope(context.getterOwner);
  const reachable = (container: Scope): boolean => {
    if (internals || !tables.isFBScope(container)) return true;
    for (const start of [own, getterOwn]) {
      for (let s = start, d = 0; s !== undefined && d < 32; d++) {
        if (s === container) return true;
        s = s.baseScope;
      }
    }
    return false;
  };
  const named = (name: string, depth: number): PathContainer => {
    const scope = tables.getFBScope(name) ?? tables.getProgramScope(name);
    if (scope !== undefined) return { scope };
    const sym = tables.globalScope.lookupTypeLike(name);
    if (sym?.kind === "functionBlock") {
      return sym.libraryName !== undefined
        ? { libraryFb: true, library: sym }
        : { libraryFb: true };
    }
    if (sym?.kind !== "type" || depth > 16) return {};
    const resolved = sym.resolvedType;
    if (resolved?.typeKind === "elementary" && context.ast !== undefined) {
      const upper = (resolved as ElementaryType).name.toUpperCase();
      const iface = context.ast.interfaces.find(
        (i) =>
          i.name.toUpperCase() === upper ||
          i.aliases?.some((alias) => alias.toUpperCase() === upper) === true,
      );
      if (iface !== undefined) return { interface: iface };
    }
    const def = sym.declaration?.definition;
    if (def?.kind === "StructDefinition") return { fields: def.fields };
    if (def?.kind === "ArrayDefinition") return { element: def.elementType };
    return def?.kind === "TypeReference" ? containerOf(def, depth + 1) : {};
  };
  const containerOf = (
    type: TypeReference | undefined,
    depth = 0,
  ): PathContainer => {
    if (type === undefined) return {};
    if (
      type.referenceKind === "pointer_to" ||
      type.referenceKind === "ref_to"
    ) {
      // A multi-level pointer keeps the remaining levels on its pointee
      const levels = type.referenceChain ?? [type.referenceKind];
      const rest = levels.slice(1);
      const pointee: TypeReference = {
        ...type,
        isReference: rest[0] === "ref_to",
        referenceKind: rest[0] ?? "none",
      };
      if (rest.length > 1) pointee.referenceChain = [...rest];
      else delete pointee.referenceChain;
      return { pointee };
    }
    if (type.arrayDimensions !== undefined) {
      if (type.elementTypeName === undefined) return {};
      // The element keeps its reference levels (`ARRAY OF POINTER TO SH`)
      const levels = type.elementReferenceChain ?? [];
      const element: TypeReference = {
        kind: "TypeReference",
        sourceSpan: type.sourceSpan,
        name: type.elementTypeName,
        isReference: levels[0] === "ref_to",
        referenceKind: levels[0] ?? "none",
      };
      if (levels.length > 1) element.referenceChain = [...levels];
      return { element };
    }
    return named(type.name, depth);
  };
  const libraryMemberOf = (
    library: FunctionBlockSymbol,
    name: string,
  ): VariableSymbol | undefined => {
    const upper = name.toUpperCase();
    const seen = new Set<FunctionBlockSymbol>();
    let current: FunctionBlockSymbol | undefined = library;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const members = [
        ...current.inputs,
        ...current.outputs,
        ...current.inouts,
        ...current.locals,
        ...(current.temps ?? []),
      ];
      const found = members.find((m) => m.name.toUpperCase() === upper);
      if (found !== undefined) return found;
      current = tables.lookupFunctionBlockBase(current);
    }
    return undefined;
  };
  const interfacePropertyOf = (
    iface: InterfaceDeclaration,
    name: string,
  ): PropertyDeclaration | undefined => {
    const upper = name.toUpperCase();
    const pending: InterfaceDeclaration[] = [iface];
    const seen = new Set<string>();
    while (pending.length > 0) {
      const current = pending.shift()!;
      const key = current.name.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const found = declarationNamed(current.properties, upper);
      if (found !== undefined) return found;
      for (const base of current.extends ?? []) {
        const baseUpper = base.toUpperCase();
        const resolved = context.ast?.interfaces.find(
          (i) =>
            i.name.toUpperCase() === baseUpper ||
            i.aliases?.some((alias) => alias.toUpperCase() === baseUpper) ===
              true,
        );
        if (resolved !== undefined) pending.push(resolved);
      }
    }
    return undefined;
  };
  /** Follow a declared pointee container through remaining access steps. */
  const staticTypeWalk = (
    start: PathContainer,
    restSteps: readonly AccessStep[],
    returnsSelf: boolean,
  ): WalkedPath | undefined => {
    let at: PathContainer = start;
    let declaredPath = "THIS^";
    let constantHit: WalkedPath["constant"];
    let referenceHit = false;
    for (const [index, step] of restSteps.entries()) {
      const last = index === restSteps.length - 1;
      if (step.kind === "dereference") {
        constantHit = undefined;
        referenceHit = false;
        if (at.pointee === undefined) {
          return { path: declaredPath, end: {}, constant: undefined };
        }
        at = containerOf(at.pointee);
        declaredPath += "^";
        continue;
      }
      if (step.kind === "subscript") {
        const element = at.element;
        const elementKind =
          element === undefined ? "none" : referenceKindOf(element, tables);
        if (
          elementKind === "reference_to" ||
          (rebind && last && elementKind === "ref_to")
        ) {
          referenceHit = last;
          if (!(rebind && last)) constantHit = undefined;
        } else {
          referenceHit = false;
        }
        at = element === undefined ? {} : containerOf(element);
        declaredPath += "[..]";
        continue;
      }
      if (at.interface !== undefined) {
        const property = interfacePropertyOf(at.interface, step.name);
        if (property !== undefined) {
          const propKind = referenceKindOf(property.type, tables);
          const nextStep = restSteps[index + 1];
          const explicit = nextStep?.kind === "dereference";
          const implicit = !explicit && isReferenceKind(propKind);
          const restAfter = restSteps.slice(index + (explicit ? 2 : 1));
          const written = `${declaredPath}.${step.name}${explicit ? "^" : ""}`;
          const sub = prototypePropertyWalk(
            property,
            written,
            explicit || implicit,
            restAfter,
          );
          if (sub !== undefined) {
            return sub.constant === undefined && constantHit !== undefined
              ? { ...sub, constant: constantHit }
              : sub;
          }
          return { path: declaredPath, end: {}, constant: constantHit };
        }
      }
      if (at.fields !== undefined) {
        const upperField = step.name.toUpperCase();
        const field = at.fields.find((f) =>
          f.names.some((n) => n.toUpperCase() === upperField),
        );
        if (field === undefined) {
          return { path: declaredPath, end: {}, constant: constantHit };
        }
        declaredPath += `.${field.names.find((n) => n.toUpperCase() === upperField)!}`;
        const fieldKind = referenceKindOf(field.type, tables);
        if (
          fieldKind === "reference_to" ||
          (rebind && last && fieldKind === "ref_to")
        ) {
          referenceHit = last;
          if (!(rebind && last)) constantHit = undefined;
        }
        at = containerOf(field.type);
        continue;
      }
      if (at.library !== undefined) {
        const foundProp = tables.propertyInChain(at.library, step.name);
        if (foundProp !== undefined) {
          const propKind = referenceKindOf(foundProp.property.type, tables);
          const nextStep = restSteps[index + 1];
          const explicit = nextStep?.kind === "dereference";
          const implicit = !explicit && isReferenceKind(propKind);
          const restAfter = restSteps.slice(index + (explicit ? 2 : 1));
          const written = `${declaredPath}.${step.name}${explicit ? "^" : ""}`;
          const sub = prototypePropertyWalk(
            foundProp.property,
            written,
            explicit || implicit,
            restAfter,
          );
          if (sub !== undefined) {
            return sub.constant === undefined && constantHit !== undefined
              ? { ...sub, constant: constantHit }
              : sub;
          }
          return { path: declaredPath, end: {}, constant: constantHit };
        }
        const member = libraryMemberOf(at.library, step.name);
        if (member === undefined) {
          return { path: declaredPath, end: {}, constant: constantHit };
        }
        declaredPath += `.${spelledName(member, step.name)}`;
        const declaredType = (member.declaration as VarDeclaration | undefined)
          ?.type;
        const declaredKind =
          declaredType === undefined
            ? "none"
            : referenceKindOf(declaredType, tables);
        const input =
          isConstantSymbol(member) && member.isInput === true && !returnsSelf;
        const inOut = member.kind === "variable" && member.isInOut === true;
        if (declaredKind === "reference_to" || inOut) {
          referenceHit = last;
          if (rebind && last) {
            if (
              constantHit === undefined &&
              isConstantSymbol(member) &&
              !input
            ) {
              constantHit = { path: declaredPath, member, root: false };
            }
          } else {
            constantHit = undefined;
          }
        } else if (rebind && last && declaredKind === "ref_to") {
          referenceHit = true;
          if (constantHit === undefined && isConstantSymbol(member) && !input) {
            constantHit = { path: declaredPath, member, root: false };
          }
        } else if (
          constantHit === undefined &&
          isConstantSymbol(member) &&
          !input
        ) {
          constantHit = { path: declaredPath, member, root: false };
        }
        at = containerOf(declaredType);
        continue;
      }
      const container = at.scope;
      if (container === undefined) {
        return { path: declaredPath, end: {}, constant: constantHit };
      }
      const member = container.lookupMember(step.name);
      if (member === undefined) {
        return { path: declaredPath, end: {}, constant: constantHit };
      }
      declaredPath += `.${spelledName(member, step.name)}`;
      const declaredType = (member.declaration as VarDeclaration | undefined)
        ?.type;
      const input =
        member.kind === "constant" &&
        member.isInput === true &&
        !returnsSelf &&
        tables.isFBScope(container);
      const declaredKind =
        declaredType === undefined
          ? "none"
          : referenceKindOf(declaredType, tables);
      if (declaredKind === "reference_to") {
        referenceHit = last;
        if (rebind && last) {
          if (constantHit === undefined && isConstantSymbol(member) && !input) {
            constantHit = { path: declaredPath, member, root: false };
          }
        } else {
          constantHit = undefined;
        }
      } else if (rebind && last && declaredKind === "ref_to") {
        referenceHit = true;
        if (constantHit === undefined && isConstantSymbol(member) && !input) {
          constantHit = { path: declaredPath, member, root: false };
        }
      } else if (
        constantHit === undefined &&
        isConstantSymbol(member) &&
        !input
      ) {
        constantHit = { path: declaredPath, member, root: false };
      }
      at = containerOf(declaredType);
    }
    return {
      path: declaredPath,
      end: at,
      constant: constantHit,
      ...(referenceHit ? { reference: true } : {}),
    };
  };

  /** The container a property prototype's declared value has after its read. */
  function prototypePropertyStart(
    property: PropertyDeclaration,
    consumeDeref: boolean,
  ): PathContainer | undefined {
    const propKind = referenceKindOf(property.type, tables);
    if (consumeDeref) {
      const declared = containerOf(property.type);
      return propKind === "pointer_to" || propKind === "ref_to"
        ? declared.pointee !== undefined
          ? containerOf(declared.pointee)
          : undefined
        : isReferenceKind(propKind)
          ? declared
          : undefined;
    }
    return containerOf(property.type);
  }

  /** Whether steps from a container leave the constant's own storage. */
  function pathLeavesFrom(
    start: PathContainer | undefined,
    steps: readonly AccessStep[],
  ): boolean {
    if (start === undefined) return false;
    let at = start;
    let mayBeInside = true;
    for (const [index, step] of steps.entries()) {
      const last = index === steps.length - 1;
      if (step.kind === "dereference") {
        if (mayBeInside) {
          mayBeInside = false;
          at = at.pointee === undefined ? {} : containerOf(at.pointee);
          continue;
        }
        return true;
      }
      mayBeInside = false;
      if (step.kind === "subscript") {
        const element = at.element;
        const elementKind =
          element === undefined ? "none" : referenceKindOf(element, tables);
        if (
          !last &&
          (elementKind === "reference_to" || elementKind === "ref_to")
        ) {
          return true;
        }
        at = element === undefined ? {} : containerOf(element);
        continue;
      }
      if (at.fields !== undefined) {
        const field = at.fields.find((f) =>
          f.names.some((n) => n.toUpperCase() === step.name.toUpperCase()),
        );
        if (field === undefined) return false;
        if (!last && referenceKindOf(field.type, tables) === "reference_to") {
          return true;
        }
        at = containerOf(field.type);
        continue;
      }
      const holder = at.scope;
      const member = holder?.lookupMember(step.name);
      if (member !== undefined) {
        const type = (member.declaration as VarDeclaration | undefined)?.type;
        if (type === undefined) return false;
        if (!last && referenceKindOf(type, tables) === "reference_to") {
          return true;
        }
        at = containerOf(type);
        continue;
      }
      const property = tables.propertyInChain(
        holder === undefined ? undefined : tables.fbSymbolOfScope(holder),
        step.name,
      );
      if (property === undefined) return false;
      mayBeInside = true;
      at = containerOf(property.property.type);
    }
    return false;
  }

  /** Follow a property prototype's declared type through the steps after it. */
  function prototypePropertyWalk(
    property: PropertyDeclaration,
    written: string,
    consumeDeref: boolean,
    restSteps: readonly AccessStep[],
  ): WalkedPath | undefined {
    const start = prototypePropertyStart(property, consumeDeref);
    if (start === undefined) return undefined;
    const sub = staticTypeWalk(start, restSteps, true);
    if (sub === undefined) return undefined;
    const suffix = sub.path.replace(/^THIS\^/, "");
    const full = `${written}${suffix}`;
    return sub.constant !== undefined
      ? { ...sub, path: full, constant: { ...sub.constant, path: full } }
      : { ...sub, path: full };
  }

  let steps: readonly AccessStep[] =
    e.accessChain ?? e.fieldAccess.map((name) => ({ kind: "field", name }));
  let at: PathContainer;
  let path: string;
  let constant: WalkedPath["constant"];
  let objectInit: ObjectInit = { known: true };
  let walkedType: TypeReference | undefined;
  // Points-to for a property getter's returned pointer/reference: whether it
  // may point inside the constant being walked (unknown counts as inside).
  const points =
    context.ast === undefined
      ? undefined
      : getterPointsData(context.ast, tables.getterTestFile);
  type InsideResult = "inside" | "outside" | "unknown";
  interface ResolveContext {
    owner?: FunctionBlockSymbol;
    members: ReadonlySet<string>;
    locals: ReadonlyMap<string, TypeReference>;
    scopeKey?: string;
    receiverInit?: ObjectInit;
    thisIsReceiver: boolean;
    seen: Set<string>;
    /** What the parameters of the FUNCTION or METHOD being read were given. */
    given?: ReadonlyMap<string, InsideResult>;
  }
  type TargetState =
    | {
        kind: "receiver";
        inside: boolean;
        type: TypeReference;
        init: ObjectInit;
        path: string[];
        rootOwner?: FunctionBlockSymbol;
      }
    | {
        kind: "global";
        path: string[];
        type?: TypeReference;
        init: ObjectInit;
      }
    | { kind: "local" }
    | { kind: "unknown" };
  const mergeResults = (results: readonly InsideResult[]): InsideResult =>
    results.includes("inside")
      ? "inside"
      : results.includes("unknown")
        ? "unknown"
        : results.length === 0
          ? "unknown"
          : "outside";
  const emptyMembers: ReadonlySet<string> = new Set<string>();
  const emptyLocals: ReadonlyMap<string, TypeReference> = new Map();
  const namesAndTypes = (
    blocks: readonly VarBlock[],
  ): Map<string, TypeReference> => {
    const names = new Map<string, TypeReference>();
    for (const block of blocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          names.set(name.toUpperCase(), decl.type);
        }
      }
    }
    return names;
  };
  const objectInitOf = (
    expr: Expression | undefined,
    owner: FunctionBlockSymbol | undefined,
    thisIsReceiver: boolean,
  ): ObjectInit =>
    expr === undefined
      ? { known: true }
      : {
          known: true,
          value: {
            expr,
            ...(owner !== undefined ? { owner } : {}),
            thisIsReceiver,
          },
        };
  const initFieldOf = (init: ObjectInit, name: string): ObjectInit => {
    if (!init.known) return { known: false };
    if (init.value === undefined) return { known: true };
    const e = withoutParens(init.value.expr);
    if (e?.kind !== "StructInitializerExpression") return { known: false };
    const upper = name.toUpperCase();
    const element = e.elements.find((el) => el.name.toUpperCase() === upper);
    if (element === undefined) return { known: true };
    return { known: true, value: { ...init.value, expr: element.value } };
  };
  const arrayLowerBound = (type: TypeReference | undefined): number => {
    if (type === undefined) return 0;
    if (type.arrayDimensions !== undefined && type.arrayDimensions.length > 0) {
      return type.arrayDimensions[0]!.start;
    }
    const def = tables.lookupType(type.name)?.declaration?.definition;
    if (def?.kind !== "ArrayDefinition" || def.dimensions.length === 0) {
      return 0;
    }
    const start = def.dimensions[0]!.start;
    if (
      start?.kind === "LiteralExpression" &&
      start.literalType === "INT" &&
      typeof start.value === "number"
    ) {
      return start.value;
    }
    return 0;
  };
  const initElementOf = (
    init: ObjectInit,
    indices: readonly Expression[],
    arrayType: TypeReference | undefined,
  ): ObjectInit => {
    if (!init.known) return { known: false };
    if (init.value === undefined) return { known: true };
    const e = withoutParens(init.value.expr);
    if (e?.kind !== "ArrayLiteralExpression") return { known: false };
    if (indices.length !== 1) return { known: false };
    const index = withoutParens(indices[0]);
    if (
      index?.kind !== "LiteralExpression" ||
      index.literalType !== "INT" ||
      typeof index.value !== "number"
    ) {
      return { known: false };
    }
    const offset = index.value - arrayLowerBound(arrayType);
    if (e.fill === true && e.elements[0] !== undefined) {
      return { known: true, value: { ...init.value, expr: e.elements[0] } };
    }
    const element =
      offset >= 0 && offset < e.elements.length
        ? e.elements[offset]
        : e.fillRest;
    if (element === undefined) return { known: true };
    return { known: true, value: { ...init.value, expr: element } };
  };
  const fbMembersOf = (fb: FunctionBlockSymbol): Set<string> => {
    const names = new Set<string>();
    const seen = new Set<FunctionBlockSymbol>();
    let current: FunctionBlockSymbol | undefined = fb;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      for (const block of current.declaration.varBlocks) {
        for (const decl of block.declarations) {
          for (const name of decl.names) names.add(name.toUpperCase());
        }
      }
      current = tables.lookupFunctionBlockBase(current);
    }
    return names;
  };
  const memberOwner = (
    fb: FunctionBlockSymbol,
    name: string,
  ): FunctionBlockSymbol | undefined => {
    const upper = name.toUpperCase();
    const seen = new Set<FunctionBlockSymbol>();
    let current: FunctionBlockSymbol | undefined = fb;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      for (const block of current.declaration.varBlocks) {
        for (const decl of block.declarations) {
          if (decl.names.some((n) => n.toUpperCase() === upper)) {
            return current;
          }
        }
      }
      current = tables.lookupFunctionBlockBase(current);
    }
    return undefined;
  };
  const getterScopeOf = (
    owner: FunctionBlockSymbol,
    property: PropertyDeclaration,
  ): { scopeKey?: string; locals: Map<string, TypeReference> } => {
    const blocks = [...(property.getterVarBlocks ?? [])];
    const hasGetter =
      property.getter !== undefined && property.getter.length > 0;
    if (!hasGetter && property.getterMethod !== undefined) {
      const accessor = declarationNamed(
        owner.declaration.methods,
        property.getterMethod.toUpperCase(),
      );
      if (accessor !== undefined) blocks.push(...accessor.varBlocks);
      return {
        scopeKey: `METHOD:${owner.name.toUpperCase()}:${property.getterMethod.toUpperCase()}`,
        locals: namesAndTypes(blocks),
      };
    }
    return {
      ...(hasGetter
        ? {
            scopeKey: `GET:${owner.name.toUpperCase()}:${property.name.toUpperCase()}`,
          }
        : {}),
      locals: namesAndTypes(blocks),
    };
  };
  const globalSymbolOf = (name: string): AnySymbol | undefined =>
    tables.globalScope.lookupStorage(name) ?? tables.globalScope.lookup(name);
  const classifyGlobalPath = (targetPath: readonly string[]): InsideResult => {
    const root = targetPath[0];
    if (root === undefined) return "unknown";
    const sym = globalSymbolOf(root);
    if (
      sym === undefined ||
      (sym.kind !== "variable" && sym.kind !== "constant")
    ) {
      return "unknown";
    }
    if (isConstantSymbol(sym)) return "inside";
    if (constant === undefined) return "unknown";
    const parts = (text: string): string[] =>
      text
        .replace(/\^/g, "")
        .split(/[.[\]]+/)
        .filter((p) => p.length > 0)
        .map((p) => p.toUpperCase());
    const constantParts = parts(constant.path);
    const targetParts = targetPath.map((p) => p.toUpperCase());
    const prefix = (a: readonly string[], b: readonly string[]): boolean =>
      a.length <= b.length && a.every((v, i) => v === b[i]);
    if (
      constantParts.length > 0 &&
      (prefix(constantParts, targetParts) || prefix(targetParts, constantParts))
    ) {
      return "inside";
    }
    return "outside";
  };
  const classifyState = (state: TargetState): InsideResult => {
    if (state.kind === "receiver") {
      return state.inside ? "inside" : "unknown";
    }
    if (state.kind === "global") return classifyGlobalPath(state.path);
    if (state.kind === "local") return "unknown";
    return "unknown";
  };
  const pendingContext = (
    pending: PendingTarget,
    seen: Set<string>,
    given: ReadonlyMap<string, InsideResult> | undefined,
  ): ResolveContext => {
    const owner =
      pending.ownerName === undefined
        ? undefined
        : tables.lookupFunctionBlock(pending.ownerName);
    return {
      ...(owner !== undefined ? { owner } : {}),
      members: pending.members,
      locals: pending.locals,
      ...(pending.scopeKey !== undefined ? { scopeKey: pending.scopeKey } : {}),
      thisIsReceiver: false,
      seen,
      ...(given !== undefined ? { given } : {}),
    };
  };
  const initContext = (init: InitValue, seen: Set<string>): ResolveContext => ({
    ...(init.owner !== undefined ? { owner: init.owner } : {}),
    members: init.owner !== undefined ? fbMembersOf(init.owner) : emptyMembers,
    locals: emptyLocals,
    thisIsReceiver: init.thisIsReceiver,
    seen,
  });
  const classifyValue = (
    value: Expression,
    ctx: ResolveContext,
  ): InsideResult => {
    if (points === undefined) return "unknown";
    const e = withoutParens(value);
    if (e === undefined) return "unknown";
    if (e.kind === "RefExpression") {
      return classifyPlace(e.operand, ctx);
    }
    if (e.kind === "FunctionCallExpression") {
      const name = e.functionName.toUpperCase();
      if (
        (name === "ADR" || name === "REF" || name === "REF_LINK") &&
        e.arguments.length === 1
      ) {
        return classifyPlace(e.arguments[0]!.value, ctx);
      }
      return classifyCall(e, ctx);
    }
    if (e.kind === "MethodCallExpression") return classifyCall(e, ctx);
    if (e.kind === "VariableExpression") {
      return classifyVariable(e, ctx, false);
    }
    if (e.kind === "LiteralExpression") return "outside";
    return "unknown";
  };
  /** The METHOD `name` a call on `fb`'s own instance runs, and the block declaring it. */
  const methodInChain = (
    fb: FunctionBlockSymbol,
    name: string,
  ): { owner: FunctionBlockSymbol; method: MethodDeclaration } | undefined => {
    const seen = new Set<FunctionBlockSymbol>();
    let current: FunctionBlockSymbol | undefined = fb;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const method = declarationNamed(current.declaration.methods, name);
      if (method !== undefined) return { owner: current, method };
      current = tables.lookupFunctionBlockBase(current);
    }
    return undefined;
  };
  /** Where the result of a source FUNCTION, or of a METHOD of the own instance, points. */
  const classifyCall = (
    call: FunctionCallExpression | MethodCallExpression,
    ctx: ResolveContext,
  ): InsideResult => {
    if (points === undefined || context.ast === undefined) return "unknown";
    let name: string;
    let onSelf = false;
    if (call.kind === "MethodCallExpression") {
      const object = withoutParens(call.object);
      if (
        object?.kind !== "VariableExpression" ||
        object.name.toUpperCase() !== "THIS" ||
        expressionSteps(object).some((step) => step.kind !== "dereference")
      ) {
        return "unknown";
      }
      name = call.methodName.toUpperCase();
      onSelf = true;
    } else {
      if (call.instance !== undefined) return "unknown";
      name = call.functionName.toUpperCase();
      if (name.startsWith("THIS.")) {
        name = name.slice("THIS.".length);
        onSelf = true;
      }
    }
    const own =
      ctx.owner === undefined ||
      (!onSelf && ctx.owner.declaration.functionsPastPrivate?.has(name))
        ? undefined
        : methodInChain(ctx.owner, name);
    if (!onSelf && (ctx.locals.has(name) || ctx.members.has(name))) {
      return "unknown";
    }
    const callable =
      own?.method ??
      (onSelf ? undefined : declarationNamed(context.ast.functions, name));
    if (callable === undefined) return "unknown";
    const scopeKey =
      own === undefined
        ? `FN:${name}`
        : `METHOD:${own.owner.name.toUpperCase()}:${name}`;
    if (points.passedResults.has(scopeKey)) return "unknown";
    // Each parameter's value, or the variable an in-out is bound to
    const given = new Map<string, InsideResult>();
    const inputs = call.arguments.filter((a) => !a.isOutput);
    let position = 0;
    for (const block of callable.varBlocks) {
      const inOut = block.blockType === "VAR_IN_OUT";
      if (block.blockType !== "VAR_INPUT" && !inOut) continue;
      for (const decl of block.declarations) {
        const reference = referenceKindOf(decl.type, tables) !== "none";
        for (const n of decl.names) {
          const upperName = n.toUpperCase();
          const arg =
            inputs.find((a) => a.name?.toUpperCase() === upperName) ??
            (inputs[position]?.name === undefined
              ? inputs[position]
              : undefined);
          position++;
          if (!inOut && !reference) continue;
          given.set(
            upperName,
            arg === undefined
              ? "unknown"
              : inOut && reference
                ? "unknown"
                : inOut || referenceKindOf(decl.type, tables) === "reference_to"
                  ? classifyPlace(arg.value, ctx)
                  : classifyValue(arg.value, ctx),
          );
        }
      }
    }
    return classifyPending(
      points.locals,
      `${scopeKey}:${name}`,
      ctx.seen,
      "L",
      given,
    );
  };
  const classifyPlace = (
    value: Expression,
    ctx: ResolveContext,
  ): InsideResult => {
    if (points === undefined) return "unknown";
    const e = withoutParens(value);
    if (e === undefined) return "unknown";
    if (e.kind === "VariableExpression") {
      return classifyVariable(e, ctx, true);
    }
    return "unknown";
  };
  const classifyPending = (
    map: Map<string, PendingTarget[]>,
    key: string,
    seen: Set<string>,
    kind: "G" | "M" | "P" | "L",
    given?: ReadonlyMap<string, InsideResult>,
  ): InsideResult => {
    const entries = map.get(key);
    if (entries === undefined || entries.length === 0) return "unknown";
    const guard = `${kind}:${key}`;
    if (seen.has(guard)) return "unknown";
    seen.add(guard);
    try {
      return mergeResults(
        entries.map((pending) => {
          const ctx = pendingContext(pending, seen, given);
          if (pending.asAddress === true) {
            return pointerOperandOf(pending.value) !== undefined
              ? classifyValue(pending.value, ctx)
              : classifyPlace(pending.value, ctx);
          }
          return classifyValue(pending.value, ctx);
        }),
      );
    } finally {
      seen.delete(guard);
    }
  };
  const classifyMemberPointer = (
    state: TargetState,
    ownerFB: FunctionBlockSymbol | undefined,
    fieldName: string,
    decl: VarDeclaration,
    ctx: ResolveContext,
  ): InsideResult => {
    if (state.kind !== "receiver" && state.kind !== "global") {
      return "unknown";
    }
    const results: InsideResult[] = [];
    const fieldInit = initFieldOf(state.init, fieldName);
    if (!fieldInit.known) {
      results.push("unknown");
    } else if (fieldInit.value !== undefined) {
      results.push(
        classifyValue(
          fieldInit.value.expr,
          initContext(fieldInit.value, ctx.seen),
        ),
      );
    } else if (decl.initialValue !== undefined) {
      const owner = ownerFB ?? ctx.owner;
      const init: InitValue = {
        expr: decl.initialValue,
        ...(owner !== undefined ? { owner } : {}),
        thisIsReceiver:
          state.kind === "receiver"
            ? state.inside
            : classifyGlobalPath(state.path) === "inside",
      };
      results.push(
        classifyValue(decl.initialValue, initContext(init, ctx.seen)),
      );
    }
    const ownerType =
      ownerFB ??
      (state.type?.name === undefined
        ? undefined
        : tables.lookupFunctionBlock(state.type.name));
    const declaring =
      ownerType === undefined ? undefined : memberOwner(ownerType, fieldName);
    if (points !== undefined) {
      const addPending = (
        map: Map<string, PendingTarget[]>,
        key: string,
        kind: "M" | "P",
      ): void => {
        if ((map.get(key)?.length ?? 0) > 0) {
          results.push(classifyPending(map, key, ctx.seen, kind));
        }
      };
      if (declaring !== undefined) {
        addPending(
          points.members,
          `${declaring.name.toUpperCase()}.${fieldName.toUpperCase()}`,
          "M",
        );
      }
      const upperField = fieldName.toUpperCase();
      if (state.kind === "global") {
        addPending(
          points.paths,
          `PATH:${[...state.path, upperField].join(".")}`,
          "P",
        );
      } else {
        const rootOwner = state.rootOwner ?? ctx.owner;
        const seenOwners = new Set<FunctionBlockSymbol>();
        let owner: FunctionBlockSymbol | undefined = rootOwner;
        const segments = [...state.path, upperField].join(".");
        while (owner !== undefined && !seenOwners.has(owner)) {
          seenOwners.add(owner);
          addPending(
            points.paths,
            `THIS:${owner.name.toUpperCase()}:${segments}`,
            "P",
          );
          owner = tables.lookupFunctionBlockBase(owner);
        }
      }
    }
    return mergeResults(results);
  };
  const classifyVariable = (
    e: VariableExpression,
    ctx: ResolveContext,
    placeMode: boolean,
  ): InsideResult => {
    if (points === undefined) return "unknown";
    const root = e.name.toUpperCase();
    let steps: readonly AccessStep[] = expressionSteps(e);
    if (ctx.locals.has(root)) {
      if (steps.length > 0) return "unknown";
      const type = ctx.locals.get(root);
      const refKind =
        type === undefined ? "none" : referenceKindOf(type, tables);
      const given = ctx.given?.get(root);
      if (given !== undefined) {
        // An assignment in the body may replace what the call gave
        const key = `${ctx.scopeKey ?? ""}:${root}`;
        return points.locals.has(key)
          ? mergeResults([
              given,
              classifyPending(points.locals, key, ctx.seen, "L", ctx.given),
            ])
          : given;
      }
      if (placeMode) {
        if (refKind === "reference_to" && ctx.scopeKey !== undefined) {
          return classifyPending(
            points.locals,
            `${ctx.scopeKey}:${root}`,
            ctx.seen,
            "L",
            ctx.given,
          );
        }
        return "outside";
      }
      if (ctx.scopeKey !== undefined) {
        const local = classifyPending(
          points.locals,
          `${ctx.scopeKey}:${root}`,
          ctx.seen,
          "L",
          ctx.given,
        );
        if (local !== "unknown") return local;
      }
      return "unknown";
    }
    let state: TargetState;
    if (root === "THIS" || root === "SUPER") {
      if (ctx.owner === undefined) return "unknown";
      const ownerSym =
        root === "THIS" ? ctx.owner : tables.lookupFunctionBlockBase(ctx.owner);
      if (ownerSym === undefined) return "unknown";
      state = {
        kind: "receiver",
        inside: ctx.thisIsReceiver,
        type: {
          kind: "TypeReference",
          sourceSpan: e.sourceSpan,
          name: ownerSym.name,
          isReference: false,
          referenceKind: "none",
        },
        init: ctx.receiverInit ?? { known: true },
        path: [],
        rootOwner: ctx.owner,
      };
      if (steps[0]?.kind === "dereference") steps = steps.slice(1);
    } else if (ctx.members.has(root) && ctx.owner !== undefined) {
      state = {
        kind: "receiver",
        inside: ctx.thisIsReceiver,
        type: {
          kind: "TypeReference",
          sourceSpan: e.sourceSpan,
          name: ctx.owner.name,
          isReference: false,
          referenceKind: "none",
        },
        init: ctx.receiverInit ?? { known: true },
        path: [],
        rootOwner: ctx.owner,
      };
      steps = [{ kind: "field", name: root }, ...steps];
    } else {
      const sym = globalSymbolOf(e.name);
      if (
        sym === undefined ||
        (sym.kind !== "variable" && sym.kind !== "constant")
      ) {
        return "unknown";
      }
      const declared = sym.declaration as VarDeclaration | undefined;
      if (declared === undefined) return "unknown";
      if (!placeMode && referenceKindOf(declared.type, tables) !== "none") {
        return classifyPending(points.globals, root, ctx.seen, "G");
      }
      state = {
        kind: "global",
        path: [root],
        type: declared.type,
        init: objectInitOf(declared.initialValue, undefined, false),
      };
    }
    for (const [index, step] of steps.entries()) {
      const last = index === steps.length - 1;
      if (step.kind === "field") {
        const container = containerOf(state.type);
        const ownerFB =
          container.scope === undefined
            ? undefined
            : tables.fbSymbolOfScope(container.scope);
        let decl: VarDeclaration | undefined;
        if (container.fields !== undefined) {
          const upperField = step.name.toUpperCase();
          decl = container.fields.find((f) =>
            f.names.some((n) => n.toUpperCase() === upperField),
          );
        } else if (container.scope !== undefined) {
          const member = container.scope.lookupMember(step.name);
          decl =
            member === undefined
              ? undefined
              : (member.declaration as VarDeclaration | undefined);
        }
        if (decl === undefined) {
          if (ownerFB !== undefined) {
            const foundProp = tables.propertyInChain(ownerFB, step.name);
            if (foundProp !== undefined) {
              const values = propertyGetterValue(
                foundProp.property,
                foundProp.owner,
                tables,
                ownerFB,
              );
              if (values.length === 0) return "unknown";
              const receiverInside =
                state.kind === "receiver"
                  ? state.inside
                  : classifyGlobalPath(state.path) !== "outside";
              const scope = getterScopeOf(foundProp.owner, foundProp.property);
              const pctx: ResolveContext = {
                owner: ownerFB,
                members: fbMembersOf(ownerFB),
                locals: scope.locals,
                ...(scope.scopeKey !== undefined
                  ? { scopeKey: scope.scopeKey }
                  : {}),
                receiverInit: state.init,
                thisIsReceiver: receiverInside,
                seen: ctx.seen,
              };
              const classified: InsideResult[] = [];
              for (const value of values) {
                if (maySet.remaining <= 0) return "unknown";
                maySet.remaining--;
                classified.push(classifyValue(value, pctx));
              }
              const result = mergeResults(classified);
              return last ? result : mergeResults([result, "unknown"]);
            }
          }
          return "unknown";
        }
        const parentInside =
          state.kind === "receiver"
            ? state.inside
            : state.kind === "global"
              ? classifyGlobalPath(state.path) === "inside"
              : false;
        const parentInit = state.init;
        const childInit = (
          name: string,
          fieldDecl: VarDeclaration,
        ): ObjectInit => {
          const override = initFieldOf(parentInit, name);
          if (!override.known) return { known: false };
          if (override.value !== undefined) return override;
          return objectInitOf(fieldDecl.initialValue, ownerFB, parentInside);
        };
        const fieldRef = referenceKindOf(decl.type, tables);
        if (fieldRef !== "none") {
          if (placeMode && last) {
            if (state.kind === "global") {
              state = {
                ...state,
                path: [...state.path, step.name.toUpperCase()],
                type: decl.type,
                init: childInit(step.name, decl),
              };
            } else if (state.kind === "receiver") {
              state = {
                ...state,
                type: decl.type,
                init: childInit(step.name, decl),
                path: [...state.path, step.name.toUpperCase()],
              };
            } else {
              return "unknown";
            }
            continue;
          }
          const result = classifyMemberPointer(
            state,
            ownerFB,
            step.name,
            decl,
            ctx,
          );
          if (!last) return mergeResults([result, "unknown"]);
          return result;
        }
        if (state.kind === "global") {
          state = {
            ...state,
            path: [...state.path, step.name.toUpperCase()],
            type: decl.type,
            init: childInit(step.name, decl),
          };
        } else if (state.kind === "receiver") {
          state = {
            ...state,
            type: decl.type,
            init: childInit(step.name, decl),
            path: [...state.path, step.name.toUpperCase()],
          };
        } else {
          return "unknown";
        }
        continue;
      }
      if (step.kind === "subscript") {
        const container = containerOf(state.type);
        if (container.element === undefined) return "unknown";
        const elementInit = initElementOf(state.init, step.indices, state.type);
        state =
          state.kind === "receiver"
            ? {
                ...state,
                type: container.element,
                init: elementInit,
                path: [...state.path, "[..]"],
              }
            : {
                ...state,
                path: [...state.path, "[..]"],
                type: container.element,
                init: elementInit,
              };
        continue;
      }
      if (state.kind === "global") {
        if (
          state.path.length === 1 &&
          state.type !== undefined &&
          referenceKindOf(state.type, tables) !== "none"
        ) {
          return classifyPending(points.globals, state.path[0]!, ctx.seen, "G");
        }
        return "unknown";
      }
      if (state.kind === "receiver") {
        return state.inside ? "inside" : "unknown";
      }
      return "unknown";
    }
    if (
      !placeMode &&
      state.kind === "receiver" &&
      referenceKindOf(state.type, tables) !== "none" &&
      steps.length === 0
    ) {
      return "unknown";
    }
    if (
      !placeMode &&
      state.kind === "global" &&
      state.type !== undefined &&
      referenceKindOf(state.type, tables) !== "none" &&
      steps.length > 0
    ) {
      return "unknown";
    }
    return classifyState(state);
  };

  let reference = false;
  // The own instance, where a VAR_INPUT CONSTANT is constant too
  let ownInstance = false;
  /** Whether the path left the own instance through a pointer or reference. */
  let viaPointer = false;
  const upper = e.name.toUpperCase();
  if (upper === "THIS" || upper === "SUPER") {
    const root =
      context.thisOwner === undefined
        ? own
        : tables.getFBScope(context.thisOwner.name);
    if (root === undefined) return undefined;
    at = { scope: upper === "THIS" ? root : root.baseScope };
    path = `${upper}^`;
    objectInit = { known: true };
    ownInstance = context.ownInstance ?? true;
    if (steps[0]?.kind === "dereference") steps = steps.slice(1);
  } else {
    const sym = scope.lookupStorage(e.name);
    if (sym?.kind === "program") {
      at = { scope: tables.getProgramScope(sym.name) };
      path = sym.declaration.name;
      objectInit = { known: true };
    } else if (sym?.kind === "variable" || sym?.kind === "constant") {
      const declared = (sym.declaration as VarDeclaration | undefined)?.type;
      const rootKind =
        declared === undefined ? "none" : referenceKindOf(declared, tables);
      at = containerOf(declared);
      walkedType = declared;
      path = spelledName(sym, e.name);
      objectInit = objectInitOf(
        (sym.declaration as VarDeclaration | undefined)?.initialValue,
        undefined,
        false,
      );
      // A constant REFERENCE TO is the reference: what it refers to is not
      reference =
        !e.isDereference &&
        (rootKind === "reference_to" ||
          (rebind && steps.length === 0 && rootKind === "ref_to"));
      const bound = rebind && steps.length === 0 && reference;
      if (isConstantSymbol(sym) && (rootKind !== "reference_to" || bound)) {
        constant = {
          path,
          member: sym,
          root: true,
          ...(isInOutConstantSymbol(sym)
            ? { readOnlyInOut: true as const }
            : {}),
        };
      }
      if (e.isDereference && e.accessChain === undefined) {
        const pointee = at.pointee;
        at = pointee === undefined ? {} : containerOf(pointee);
        walkedType = pointee;
        path += "^";
        constant = undefined;
        objectInit = { known: false };
      }
    } else {
      return undefined;
    }
  }
  for (const [index, step] of steps.entries()) {
    const last = index === steps.length - 1;
    reference = false;
    if (step.kind === "dereference") {
      // A dereference leaves the constant (`THIS^.kp^`)
      constant = undefined;
      if (at.pointee === undefined) return { path, end: {}, constant };
      const pointee = at.pointee;
      at = containerOf(pointee);
      walkedType = pointee;
      path += "^";
      objectInit = { known: false };
      ownInstance = false;
      viaPointer = true;
      continue;
    }
    if (step.kind === "subscript") {
      const elementType = at.element;
      const elementKind =
        elementType === undefined
          ? "none"
          : referenceKindOf(elementType, tables);
      if (
        elementKind === "reference_to" ||
        (rebind && last && elementKind === "ref_to")
      ) {
        reference = last;
        if (!(rebind && last)) constant = undefined;
      }
      const elementInit = initElementOf(objectInit, step.indices, walkedType);
      at = elementType === undefined ? {} : containerOf(elementType);
      walkedType = elementType;
      path += "[..]";
      objectInit = elementInit;
      ownInstance = false;
      viaPointer = false;
      continue;
    }
    if (at.fields !== undefined) {
      const upperField = step.name.toUpperCase();
      const field = at.fields.find((f) =>
        f.names.some((n) => n.toUpperCase() === upperField),
      );
      if (field === undefined) return { path, end: {}, constant };
      const parentInside = constant !== undefined;
      const override = initFieldOf(objectInit, step.name);
      objectInit = !override.known
        ? { known: false }
        : override.value !== undefined
          ? override
          : objectInitOf(field.initialValue, undefined, parentInside);
      path += `.${field.names.find((n) => n.toUpperCase() === upperField)!}`;
      // A REFERENCE TO field leaves the constant, as a dereference does
      const fieldKind = referenceKindOf(field.type, tables);
      if (
        fieldKind === "reference_to" ||
        (rebind && last && fieldKind === "ref_to")
      ) {
        reference = last;
        if (!(rebind && last)) constant = undefined;
      }
      // A pointer or reference member reaches another object
      viaPointer = fieldKind === "pointer_to" || fieldKind === "reference_to";
      walkedType = field.type;
      at = containerOf(field.type);
      ownInstance = false;
      continue;
    }
    if (at.interface !== undefined) {
      const property = interfacePropertyOf(at.interface, step.name);
      if (property !== undefined) {
        const propKind = referenceKindOf(property.type, tables);
        const nextStep = steps[index + 1];
        const explicit = nextStep?.kind === "dereference";
        const implicit = !explicit && isReferenceKind(propKind);
        const rest = steps.slice(index + (explicit ? 2 : 1));
        const written = `${path}.${step.name}${explicit ? "^" : ""}`;
        const consume = explicit || implicit;
        const declaredWalk = prototypePropertyWalk(
          property,
          written,
          consume,
          rest,
        );
        const leaves = pathLeavesFrom(
          prototypePropertyStart(property, consume),
          rest,
        );
        const receiverConstantFor = (
          reference?: boolean,
        ): WalkedPath["constant"] | undefined =>
          constant === undefined || leaves || (reference === true && !rebind)
            ? undefined
            : { ...constant, root: false };
        if (declaredWalk === undefined) {
          return {
            path,
            end: {},
            constant: receiverConstantFor(true),
          };
        }
        return {
          path: declaredWalk.path,
          end: declaredWalk.end,
          constant:
            declaredWalk.constant === undefined
              ? receiverConstantFor(declaredWalk.reference)
              : declaredWalk.constant,
          ...(declaredWalk.reference === true ? { reference: true } : {}),
        };
      }
    }
    if (at.library !== undefined) {
      const foundProp = tables.propertyInChain(at.library, step.name);
      if (foundProp !== undefined) {
        const propKind = referenceKindOf(foundProp.property.type, tables);
        const nextStep = steps[index + 1];
        const explicit = nextStep?.kind === "dereference";
        const implicit = !explicit && isReferenceKind(propKind);
        const rest = steps.slice(index + (explicit ? 2 : 1));
        const written = `${path}.${step.name}${explicit ? "^" : ""}`;
        const consume = explicit || implicit;
        const declaredWalk = prototypePropertyWalk(
          foundProp.property,
          written,
          consume,
          rest,
        );
        const leaves = pathLeavesFrom(
          prototypePropertyStart(foundProp.property, consume),
          rest,
        );
        const receiverConstantFor = (
          reference?: boolean,
        ): WalkedPath["constant"] | undefined =>
          constant === undefined || leaves || (reference === true && !rebind)
            ? undefined
            : { ...constant, root: false };
        if (declaredWalk === undefined) {
          return {
            path,
            end: {},
            constant: receiverConstantFor(true),
          };
        }
        return {
          path: declaredWalk.path,
          end: declaredWalk.end,
          constant:
            declaredWalk.constant === undefined
              ? receiverConstantFor(declaredWalk.reference)
              : declaredWalk.constant,
          ...(declaredWalk.reference === true ? { reference: true } : {}),
        };
      }
      const member = libraryMemberOf(at.library, step.name);
      if (member === undefined) return { path, end: {}, constant };
      const spelled = spelledName(member, step.name);
      path += `.${spelled}`;
      const declared = (member.declaration as VarDeclaration | undefined)?.type;
      const memberKind =
        declared === undefined ? "none" : referenceKindOf(declared, tables);
      const input =
        isConstantSymbol(member) && member.isInput === true && !ownInstance;
      const inOut = member.kind === "variable" && member.isInOut === true;
      if (memberKind === "reference_to" || inOut) {
        reference = last;
        if (rebind && last) {
          if (constant === undefined && isConstantSymbol(member) && !input) {
            constant = { path, member, root: false };
          }
        } else {
          constant = undefined;
        }
      } else if (rebind && last && memberKind === "ref_to") {
        reference = true;
        if (constant === undefined && isConstantSymbol(member) && !input) {
          constant = { path, member, root: false };
        }
      } else if (constant === undefined && isConstantSymbol(member) && !input) {
        constant = { path, member, root: false };
      }
      viaPointer = memberKind === "pointer_to" || memberKind === "reference_to";
      walkedType = declared;
      at = containerOf(declared);
      objectInit = { known: false };
      ownInstance = false;
      continue;
    }
    const container = at.scope;
    // `THIS^.PG^.kf`: a PROPERTY whose GET returns ADR(THIS^) is the
    // instance the path has reached, so the dereference after it continues
    // there (also after a member, an index or a dereference before it); a
    // REFERENCE TO property names it without a dereference
    const next = steps[index + 1];
    if (
      container !== undefined &&
      (reachable(container) ||
        context.followPublic === true ||
        context.byType === true)
    ) {
      const staticOwner = tables.fbSymbolOfScope(container);
      const found = tables.propertyInChain(staticOwner, step.name);
      const kind =
        found === undefined
          ? "none"
          : referenceKindOf(found.property.type, tables);
      const explicit = next?.kind === "dereference";
      const implicit = !explicit && isReferenceKind(kind);
      const propContainer =
        found === undefined ? {} : containerOf(found.property.type);
      const valueContainer =
        found !== undefined &&
        kind === "none" &&
        (next?.kind === "subscript" || next?.kind === "field") &&
        (propContainer.element !== undefined ||
          propContainer.fields !== undefined ||
          propContainer.scope !== undefined);
      if (
        found !== undefined &&
        (explicit || implicit || valueContainer) &&
        (found.property.visibility === "PUBLIC" || reachable(container))
      ) {
        // A getter is virtual: on THIS/SUPER's own instance the enclosing
        // block is exact; a by-value object is its declared type; a pointer
        // or reference may hold any block deriving from its declared type
        const ownSym =
          ownFb === undefined ? undefined : tables.lookupFunctionBlock(ownFb);
        const candidates =
          (upper === "THIS" || upper === "SUPER") &&
          ownInstance &&
          ownSym !== undefined
            ? [ownSym]
            : staticOwner === undefined
              ? [found.owner]
              : viaPointer
                ? tables.functionBlocksDerivingFrom(staticOwner.name)
                : [staticOwner];
        const rest = steps.slice(index + (explicit ? 2 : 1));
        /** A getter value's path walked once, with THIS on `target`. */
        const walkOn = (
          synthetic: VariableExpression,
          target: FunctionBlockSymbol,
          options: {
            byType?: boolean;
            /** The block whose scope the getter's body is read in. */
            owner?: string;
            ownInstance?: boolean;
          } = {},
        ): WalkedPath | undefined => {
          if (maySet.remaining <= 0) return undefined;
          maySet.remaining--;
          const key = `${target.name.toUpperCase()}|${synthetic.name.toUpperCase()}${expressionSteps(
            synthetic,
          )
            .map((s) =>
              s.kind === "field"
                ? `.${s.name.toUpperCase()}`
                : s.kind === "dereference"
                  ? "^"
                  : "[..]",
            )
            .join("")}`;
          if (expanded.has(key)) return undefined;
          expanded.add(key);
          try {
            return walkConstantPath(
              synthetic,
              scope,
              tables,
              ownFb,
              internals,
              rebind,
              {
                thisOwner: target,
                expanded,
                expanding,
                maySet,
                depth: (context.depth ?? 0) + 1,
                ...(context.followPublic === true
                  ? { followPublic: true }
                  : {}),
                ...(options.byType === true ? { byType: true } : {}),
                ...(options.ownInstance !== undefined
                  ? { ownInstance: options.ownInstance }
                  : {}),
                ...(options.owner !== undefined
                  ? { getterOwner: options.owner }
                  : {}),
                ...(context.ast !== undefined ? { ast: context.ast } : {}),
              },
            );
          } finally {
            expanded.delete(key);
          }
        };
        // The call site sees the property's declared type: the returned
        // pointer or reference is dereferenced, and its pointee's members
        // resolve statically, whichever instance the GET returns
        const declared = propContainer;
        const pointee =
          kind === "pointer_to" || kind === "ref_to"
            ? declared.pointee !== undefined
              ? containerOf(declared.pointee)
              : undefined
            : isReferenceKind(kind)
              ? declared
              : undefined;
        const declaredOwner =
          pointee?.scope === undefined
            ? undefined
            : tables.fbSymbolOfScope(pointee.scope);
        /** Whether a candidate's getter may return the instance it runs on. */
        const returnsSelf = candidates.some((candidate) => {
          const chosen =
            tables.propertyInChain(candidate, step.name, false) ?? found;
          const values = propertyGetterValue(
            chosen.property,
            chosen.owner,
            tables,
            candidate,
          );
          return values.length === 0 || values.some(isInstanceValue);
        });
        const staticDeclared = declaredOwner === undefined;
        const declaredStart =
          pointee ?? (valueContainer ? declared : undefined);
        const declaredWalk =
          declaredOwner !== undefined
            ? walkOn(
                {
                  ...e,
                  name: "THIS",
                  subscripts: [],
                  fieldAccess: [],
                  isDereference: false,
                  accessChain: [{ kind: "dereference" }, ...rest],
                },
                declaredOwner,
                // The pointee's members are read as the declared type's
                { byType: true, ownInstance: returnsSelf },
              )
            : staticTypeWalk(declaredStart ?? {}, rest, returnsSelf);
        /** The getter's own target walk, when it reaches the constant `name`. */
        const tracedHit = (
          name?: string,
          any = false,
        ): WalkedPath | undefined => {
          // A walk that names no constant still ends somewhere: an instance
          // call asks for that when the declared pointee is not a block
          let fallback: WalkedPath | undefined;
          for (const candidate of candidates) {
            // A getter that reads its own property again would expand for
            // ever: the property it read names the write instead
            const read = `${candidate.name.toUpperCase()}|${step.name.toUpperCase()}`;
            if (expanding.has(read)) continue;
            expanding.add(read);
            try {
              // The call is virtual too: the candidate's own override of the
              // property answers
              const chosen =
                tables.propertyInChain(candidate, step.name, false) ?? found;
              const values = propertyGetterValue(
                chosen.property,
                chosen.owner,
                tables,
                candidate,
              );
              // The getter's own value answers the question, so every value
              // a branch can leave with is walked
              for (const value of values) {
                const operand = pointerOperandOf(value);
                const root =
                  operand?.kind === "VariableExpression"
                    ? operand
                    : value.kind === "VariableExpression"
                      ? value
                      : undefined;
                if (root === undefined) continue;
                // A pointer's value is the target after a dereference; an
                // ADR/REF operand, or a REFERENCE TO's value, is the target.
                // An operand's storage is the target too (`ADR(THIS^.pptr)`).
                const fromRoot = [...expressionSteps(root)];
                const forms: AccessStep[][] = [];
                const isReference = isReferenceKind(
                  referenceKindOf(chosen.property.type, tables),
                );
                if (operand === undefined && !isReference) {
                  forms.push([...fromRoot, { kind: "dereference" }, ...rest]);
                } else {
                  forms.push([...fromRoot, ...rest]);
                  if (operand !== undefined) {
                    forms.push([...fromRoot, { kind: "dereference" }, ...rest]);
                  }
                }
                for (const accessChain of forms) {
                  const hit = walkOn(
                    {
                      ...root,
                      subscripts: [],
                      fieldAccess: [],
                      isDereference: false,
                      accessChain,
                    },
                    candidate,
                    // The getter's body is read in its own block's scope,
                    // and the members after it as the declared type's
                    { owner: chosen.owner.name, byType: true },
                  );
                  if (hit === undefined) continue;
                  if (
                    name !== undefined &&
                    hit.constant?.member.name.toUpperCase() !==
                      name.toUpperCase()
                  ) {
                    continue;
                  }
                  // A path that keeps growing names no further member
                  if (hit.path.toUpperCase().split(/[.[\]^]+/).length > 16) {
                    continue;
                  }
                  if (hit.constant !== undefined) return hit;
                  if (any && hit.end.scope !== undefined) {
                    fallback ??= hit;
                  }
                }
              }
            } finally {
              expanding.delete(read);
            }
          }
          return fallback;
        };
        // A getter value may point into the instance through any pointer it
        // holds; without a points-to analysis it is treated as possibly inside
        /** Whether the steps after the property leave the instance's storage. */
        const pathLeaves = (): boolean => pathLeavesFrom(declaredStart, rest);
        /** Whether the getter's pointer values may point inside the constant. */
        const getterMayPointInside = (receiverInit: ObjectInit): boolean => {
          if (points === undefined || candidates.length === 0) return true;
          for (const candidate of candidates) {
            const chosen =
              tables.propertyInChain(candidate, step.name, false) ?? found;
            const values = propertyGetterValue(
              chosen.property,
              chosen.owner,
              tables,
              candidate,
            );
            if (values.length === 0) return true;
            const scope = getterScopeOf(chosen.owner, chosen.property);
            const ctx: ResolveContext = {
              owner: candidate,
              members: fbMembersOf(candidate),
              locals: scope.locals,
              ...(scope.scopeKey !== undefined
                ? { scopeKey: scope.scopeKey }
                : {}),
              receiverInit,
              thisIsReceiver: true,
              seen: new Set<string>(),
            };
            for (const value of values) {
              if (classifyValue(value, ctx) !== "outside") return true;
            }
          }
          return false;
        };
        const externalGetter =
          constant !== undefined && !getterMayPointInside(objectInit);
        /** The constant the property read, unless the path then leaves it. */
        const baseReceiverConstant =
          constant === undefined || externalGetter || pathLeaves()
            ? undefined
            : { ...constant, root: false };
        const receiverConstantFor = (
          reference?: boolean,
        ): WalkedPath["constant"] | undefined =>
          reference === true && !rebind ? undefined : baseReceiverConstant;
        if (declaredWalk !== undefined) {
          const written = `${path}.${step.name}${explicit ? "^" : ""}`;
          if (declaredWalk.constant === undefined) {
            if (staticDeclared) {
              const hit = tracedHit(undefined, true);
              if (hit !== undefined) {
                return {
                  path: hit.path.replace(/^THIS\^/, path),
                  end: hit.end,
                  constant: hit.constant ?? receiverConstantFor(hit.reference),
                  ...(hit.reference === true ? { reference: true } : {}),
                };
              }
            }
            // The declared type has no such constant: the static view
            // decides, and the walk ends where the property value does
            return {
              path:
                declaredWalk.reference === true
                  ? declaredWalk.path.replace(/^THIS\^/, path)
                  : staticDeclared
                    ? `${written}${declaredWalk.path.replace(/^THIS\^/, "")}`
                    : path,
              end: declaredWalk.end,
              constant: receiverConstantFor(declaredWalk.reference),
              ...(declaredWalk.reference === true ? { reference: true } : {}),
            };
          }
          const hit = tracedHit(declaredWalk.constant.member.name);
          if (hit?.constant !== undefined) {
            return {
              path: hit.path,
              end: hit.end,
              constant: hit.constant,
              ...(hit.reference === true ? { reference: true } : {}),
            };
          }
          // The name the write reaches is the property it read
          const reached = declaredWalk.constant.path.replace(
            /^THIS\^/,
            written,
          );
          return {
            path: reached,
            end: declaredWalk.end,
            constant: { ...declaredWalk.constant, path: reached },
            ...(declaredWalk.reference === true ? { reference: true } : {}),
          };
        }
        // The declared pointee is not a block this walk can resolve (an
        // alias, a further pointer level, an array or a STRUCT): the
        // getter's own value answers
        const hit = tracedHit(undefined, true);
        if (hit !== undefined) {
          return {
            // Name the write by the path it was written as
            path: hit.path.replace(/^THIS\^/, path),
            end: hit.end,
            constant: hit.constant ?? receiverConstantFor(hit.reference),
            ...(hit.reference === true ? { reference: true } : {}),
          };
        }
        return {
          path,
          end: {},
          constant: baseReceiverConstant,
        };
      }
    }
    const member = container?.lookupMember(step.name);
    // Another FB's VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT are reachable, and a
    // PUBLIC or externally accessible default-VAR member is open to other blocks
    const externallyAccessible = (block: VarBlock): boolean =>
      block.access?.[0] === "PUBLIC" ||
      (tables.defaultVarExternalAccess &&
        block.blockType === "VAR" &&
        (block.access?.length ?? 0) === 0);
    const publicConstant = (): boolean => {
      if (!isConstantSymbol(member)) return false;
      const upper = step.name.toUpperCase();
      let owner = tables.fbSymbolOfScope(container!);
      for (let depth = 0; owner !== undefined && depth < 32; depth++) {
        const block = owner.declaration.varBlocks.find(
          (b) =>
            externallyAccessible(b) &&
            b.declarations.some((d) =>
              d.names.some((n) => n.toUpperCase() === upper),
            ),
        );
        if (block !== undefined) return true;
        owner = tables.lookupFunctionBlockBase(owner);
      }
      return false;
    };
    const publicMember = (): boolean => {
      if (member === undefined) return false;
      const upper = step.name.toUpperCase();
      let owner = tables.fbSymbolOfScope(container!);
      for (let depth = 0; owner !== undefined && depth < 32; depth++) {
        const block = owner.declaration.varBlocks.find(
          (b) =>
            externallyAccessible(b) &&
            b.declarations.some((d) =>
              d.names.some((n) => n.toUpperCase() === upper),
            ),
        );
        if (block !== undefined) return true;
        owner = tables.lookupFunctionBlockBase(owner);
      }
      return false;
    };
    const libraryBaseMember = (): boolean => {
      if (member === undefined) return false;
      if (member.kind === "variable" && member.access === "PRIVATE") {
        return false;
      }
      if (member.kind === "variable" && member.access === "PUBLIC") {
        return true;
      }
      const upper = step.name.toUpperCase();
      let owner = tables.fbSymbolOfScope(container!);
      for (let depth = 0; owner !== undefined && depth < 32; depth++) {
        if (owner.libraryName !== undefined) {
          const found = libraryMemberOf(owner, upper);
          if (
            found === member ||
            (found !== undefined && found.declaration === member.declaration)
          ) {
            return true;
          }
        }
        owner = tables.lookupFunctionBlockBase(owner);
      }
      return false;
    };
    const visible =
      (member?.kind === "variable" &&
        (member.isInput ||
          member.isOutput ||
          member.isInOut ||
          publicMember())) ||
      (member?.kind === "constant" && member.isInput === true) ||
      publicConstant() ||
      libraryBaseMember();
    if (member === undefined) {
      return { path, end: {}, constant };
    }
    const declaredEarly = (member.declaration as VarDeclaration | undefined)
      ?.type;
    const earlyKind =
      declaredEarly === undefined
        ? "none"
        : referenceKindOf(declaredEarly, tables);
    if (
      rebind &&
      last &&
      (earlyKind === "reference_to" || earlyKind === "ref_to")
    ) {
      const spelledEarly = spelledName(member, step.name);
      path += `.${spelledEarly}`;
      const inputEarly =
        member.kind === "constant" &&
        member.isInput === true &&
        !ownInstance &&
        tables.isFBScope(container!);
      if (constant === undefined && isConstantSymbol(member) && !inputEarly) {
        constant = { path, member, root: false };
      }
      return {
        path,
        end: containerOf(declaredEarly),
        constant,
        reference: true,
      };
    }
    if (!(visible || reachable(container!) || context.byType === true)) {
      return { path, end: {}, constant };
    }
    const spelled = spelledName(member, step.name);
    const input =
      member.kind === "constant" &&
      member.isInput === true &&
      !ownInstance &&
      tables.isFBScope(container!);
    const memberParentInside = constant !== undefined;
    const memberOverride = initFieldOf(objectInit, step.name);
    objectInit = !memberOverride.known
      ? { known: false }
      : memberOverride.value !== undefined
        ? memberOverride
        : objectInitOf(
            (member.declaration as VarDeclaration | undefined)?.initialValue,
            container === undefined
              ? undefined
              : tables.fbSymbolOfScope(container),
            memberParentInside,
          );
    path += `.${spelled}`;
    const declared = (member.declaration as VarDeclaration | undefined)?.type;
    const memberKind =
      declared === undefined ? "none" : referenceKindOf(declared, tables);
    // A VAR_IN_OUT is bound to the caller's storage: it leaves the constant
    // as a REFERENCE TO member does, reaching what the call bound it to
    const inOut = member.kind === "variable" && member.isInOut === true;
    if (memberKind === "reference_to" || inOut) {
      reference = last;
      if (rebind && last) {
        if (constant === undefined && isConstantSymbol(member) && !input) {
          constant = { path, member, root: false };
        }
      } else {
        constant = undefined;
      }
    } else if (rebind && last && memberKind === "ref_to") {
      reference = true;
      if (constant === undefined && isConstantSymbol(member) && !input) {
        constant = { path, member, root: false };
      }
    } else if (constant === undefined && isConstantSymbol(member) && !input) {
      constant = { path, member, root: false };
    }
    viaPointer =
      memberKind === "pointer_to" || memberKind === "reference_to" || inOut;
    walkedType = declared;
    at = containerOf(declared);
    ownInstance = false;
  }
  return { path, end: at, constant, reference };
}

/** The path of constantMemberAt's constant member. */
export function constantMemberPath(
  expr: Expression,
  scope: Scope,
  tables: SymbolTables,
  ownFb: string | undefined,
  internals = false,
  ast?: CompilationUnit,
): string | undefined {
  return constantMemberAt(expr, scope, tables, ownFb, internals, ast)?.path;
}

/** The constant a write to `expr` would change, root or member; undefined where a dereference, VAR_IN_OUT or REFERENCE TO leaves it. */
export function constantWriteTarget(
  expr: Expression,
  scope: Scope,
  tables: SymbolTables,
  ownFb: string | undefined,
  internals = false,
  ast?: CompilationUnit,
): { path: string; root: boolean; readOnlyInOut?: true } | undefined {
  const walked = walkConstantPath(
    expr,
    scope,
    tables,
    ownFb,
    internals,
    false,
    {
      followPublic: true,
      ...(ast !== undefined ? { ast } : {}),
    },
  );
  const constant = walked?.constant;
  return constant === undefined
    ? undefined
    : {
        path: constant.path,
        root: constant.root,
        ...(constant.readOnlyInOut === true
          ? { readOnlyInOut: true as const }
          : {}),
      };
}

/** `sym`'s name as its declaration spells it, else `fallback`. */
function spelledName(
  sym: VariableSymbol | ConstantSymbol,
  fallback: string,
): string {
  const names = (sym.declaration as VarDeclaration | undefined)?.names ?? [];
  return (
    names.find((n) => n.toUpperCase() === sym.name.toUpperCase()) ?? fallback
  );
}

interface EnumValueNames {
  types: readonly TypeDeclaration[];
  length: number;
  renames: number;
  revision: number;
  names: ReadonlySet<string>;
}

const enumValueNames = new WeakMap<Scope, EnumValueNames>();

/** The upper-case names of the values {@link isEnumValueNameIn} knows. */
function collectEnumValueNames(
  types: readonly TypeDeclaration[],
  globalScope: Scope,
): Set<string> {
  const names = new Set<string>();
  const qualifiedOnly = new Set<string>();
  for (const type of types) {
    if (type.qualifiedOnly === true) {
      qualifiedOnly.add(type.name.toUpperCase());
    } else if (type.definition.kind === "EnumDefinition") {
      for (const m of type.definition.members) names.add(m.name.toUpperCase());
    }
  }
  const marked = (sym: AnySymbol | undefined): boolean =>
    (sym as TypeSymbol | undefined)?.declaration?.qualifiedOnly === true;
  for (const sym of globalScope.getAllSymbols()) {
    if (sym.kind !== "type" || sym.resolvedType?.typeKind !== "enum") continue;
    const type = sym.resolvedType as EnumType;
    const enumName = type.name.toUpperCase();
    if (
      marked(sym) ||
      qualifiedOnly.has(enumName) ||
      marked(globalScope.lookupTypeLike(enumName))
    ) {
      continue;
    }
    for (const value of type.values) names.add(value.toUpperCase());
  }
  return names;
}

/** `name` is a value of an enumeration of `types` or of `globalScope` (a library's). */
export function isEnumValueNameIn(
  name: string,
  types: readonly TypeDeclaration[],
  globalScope: Scope,
): boolean {
  let known = enumValueNames.get(globalScope);
  if (
    known === undefined ||
    known.types !== types ||
    known.length !== types.length ||
    known.renames !== declarationRenames() ||
    known.revision !== globalScope.revision
  ) {
    known = {
      types,
      length: types.length,
      renames: declarationRenames(),
      revision: globalScope.revision,
      names: collectEnumValueNames(types, globalScope),
    };
    enumValueNames.set(globalScope, known);
  }
  return known.names.has(name.toUpperCase());
}

// =============================================================================
// Symbol Table
// =============================================================================

/**
 * Error thrown when a symbol is not found
 */
export class SymbolNotFoundError extends Error {
  constructor(
    public readonly symbolName: string,
    public readonly scope: string,
  ) {
    super(`Symbol '${symbolName}' not found in scope '${scope}'`);
    this.name = "SymbolNotFoundError";
  }
}

/**
 * Error thrown when a symbol is already defined
 */
export class DuplicateSymbolError extends Error {
  constructor(
    public readonly symbolName: string,
    public readonly scope: string,
  ) {
    super(`Symbol '${symbolName}' already defined in scope '${scope}'`);
    this.name = "DuplicateSymbolError";
  }
}

/**
 * A single scope in the symbol table hierarchy.
 */
export class Scope {
  private symbols: Map<string, AnySymbol> = new Map();
  /** Symbols registered by a library, with the library that registered each. */
  private librarySymbols: WeakMap<AnySymbol, string> = new WeakMap();

  /** Changes with each change of what a type name finds here. */
  revision = 0;

  /** Upper-case names of library globals another library's symbol of the name hides. */
  private readonly hiddenGlobals = new Set<string>();

  /** A type-like or value-like symbol whose name the other kind took first. */
  private alternate: Map<string, AnySymbol> = new Map();

  constructor(
    public readonly name: string,
    public readonly parent?: Scope,
    /** Global scope: a value and a TYPE/FB may share a name. */
    private readonly separateTypeValueNames = false,
  ) {}

  /** The scope of the base FB, for an FB scope whose block EXTENDS one. */
  private inheritedScope: Scope | undefined;

  /** Make the variables of `base` (an FB's base) visible here, before the parent scopes. */
  setInheritedScope(base: Scope | undefined): void {
    this.inheritedScope = base;
  }

  /** Upper-cased names of the `VAR PRIVATE` variables, which a derived FB does not inherit. */
  private privateNames: ReadonlySet<string> = new Set();

  setPrivateNames(names: ReadonlySet<string>): void {
    this.privateNames = names;
  }

  /** A variable this scope or its bases declare (not the parent scopes) that a derived FB sees. */
  lookupInheritedVariable(
    upper: string,
    depth = 0,
  ): VariableSymbol | undefined {
    const symbol = this.symbols.get(upper);
    if (symbol?.kind === "variable") {
      return this.privateNames.has(upper) || symbol.access === "PRIVATE"
        ? undefined
        : symbol;
    }
    if (symbol !== undefined || depth > 32) return undefined;
    return this.inheritedScope?.lookupInheritedVariable(upper, depth + 1);
  }

  /**
   * The storage `name` names here, as `lookup` finds it, except that a base
   * FB's `VAR CONSTANT` is found too (lookup inherits variables only): what
   * a write or an address taken would reach.
   */
  lookupStorage(name: string): AnySymbol | undefined {
    const upper = name.toUpperCase();
    const symbol = this.symbols.get(upper);
    if (symbol !== undefined) return symbol;
    const inherited = this.inheritedScope?.lookupInheritedStorage(upper);
    if (inherited !== undefined) return inherited;
    return this.parent?.lookupStorage(upper);
  }

  /** The base FB's scope (what SUPER^ reaches); undefined without EXTENDS. */
  get baseScope(): Scope | undefined {
    return this.inheritedScope;
  }

  /**
   * A variable or constant this FB or PROGRAM scope declares, or a base FB
   * declares and a derived FB sees; never a global.
   */
  lookupMember(name: string): VariableSymbol | ConstantSymbol | undefined {
    const upper = name.toUpperCase();
    const symbol = this.symbols.get(upper);
    if (symbol?.kind === "variable" || symbol?.kind === "constant") {
      return symbol;
    }
    if (symbol !== undefined) return undefined;
    return this.inheritedScope?.lookupInheritedStorage(upper);
  }

  /** A variable or constant this scope or its bases declare that a derived FB sees. */
  private lookupInheritedStorage(
    upper: string,
    depth = 0,
  ): VariableSymbol | ConstantSymbol | undefined {
    const symbol = this.symbols.get(upper);
    if (symbol?.kind === "variable" || symbol?.kind === "constant") {
      return this.privateNames.has(upper) ||
        (symbol.kind === "variable" && symbol.access === "PRIVATE")
        ? undefined
        : symbol;
    }
    if (symbol !== undefined || depth > 32) return undefined;
    return this.inheritedScope?.lookupInheritedStorage(upper, depth + 1);
  }

  /** Whether a global value and a TYPE/FB may share a name. */
  private canShareTypeValue(
    existing: AnySymbol,
    symbol: AnySymbol,
    libraryName: string | undefined,
  ): boolean {
    if (!this.separateTypeValueNames) return false;
    const existingSpace = symbolSpace(existing);
    const symbolSpaceName = symbolSpace(symbol);
    if (
      !(
        (existingSpace === "type" && symbolSpaceName === "value") ||
        (existingSpace === "value" && symbolSpaceName === "type")
      )
    ) {
      return false;
    }
    const existingLibrary = this.librarySymbols.get(existing);
    if (existingLibrary === undefined || libraryName === undefined) {
      return existingLibrary === undefined && libraryName === undefined;
    }
    return (
      existingLibrary !== "" &&
      existingLibrary.toUpperCase() === libraryName.toUpperCase()
    );
  }

  /** Insert `symbol` in the slot its space leaves free in this scope. */
  private addSymbol(symbol: AnySymbol, libraryName?: string): void {
    const upper = symbol.name.toUpperCase();
    const existing = this.symbols.get(upper);
    if (existing !== undefined || isTypeLikeSymbol(symbol)) this.revision++;
    if (existing === undefined) {
      this.symbols.set(upper, symbol);
      if (libraryName !== undefined) {
        this.librarySymbols.set(symbol, libraryName);
      }
      return;
    }
    if (
      !this.alternate.has(upper) &&
      this.canShareTypeValue(existing, symbol, libraryName)
    ) {
      // The value keeps the plain lookup: expressions name the global
      // variable, type references use lookupTypeLike.
      if (symbolSpace(symbol) === "value") {
        this.alternate.set(upper, existing);
        this.symbols.set(upper, symbol);
      } else {
        this.alternate.set(upper, symbol);
      }
      if (libraryName !== undefined) {
        this.librarySymbols.set(symbol, libraryName);
      }
      return;
    }
    throw new DuplicateSymbolError(symbol.name, this.name);
  }

  /**
   * Define a symbol in this scope.
   * @throws DuplicateSymbolError if symbol already exists in this scope
   */
  define(symbol: AnySymbol): void {
    this.addSymbol(symbol);
  }

  /**
   * Define a symbol registered by a library. User declarations of the same
   * name replace it instead of clashing with it (see `definedByLibrary`).
   * @throws DuplicateSymbolError if symbol already exists in this scope
   */
  defineFromLibrary(symbol: AnySymbol, libraryName = ""): void {
    const upper = symbol.name.toUpperCase();
    if (symbol.kind === "enumValue") {
      const owners = this.libraryEnumOwners.get(upper) ?? [];
      if (!owners.includes(symbol.enumType)) owners.push(symbol.enumType);
      this.libraryEnumOwners.set(upper, owners);
    }
    const existing = this.symbols.get(upper);
    // A library's global keeps the plain lookup beside a library's enumeration
    // value, in any load order: the value is found by libraryEnumsOwning
    if (
      existing?.kind === "enumValue" &&
      this.librarySymbols.has(existing) &&
      (symbol.kind === "variable" || symbol.kind === "constant")
    ) {
      this.symbols.set(upper, symbol);
      this.librarySymbols.set(symbol, libraryName);
      return;
    }
    // A library's TYPE and another library's value (an enum member) may share
    // a name (`Float` and `TYPE FLOAT`): the first keeps the plain lookup,
    // the other is still found by kind (lookupTypeLike)
    // Only an enumeration value and a type share a name (item 137), and a
    // global with a type/FB of its own library (Global type/value namespace separation)
    if (
      existing !== undefined &&
      isTypeLikeSymbol(existing) !== isTypeLikeSymbol(symbol) &&
      (existing.kind === "enumValue" ||
        symbol.kind === "enumValue" ||
        // The global took an enumeration value's place above
        (isTypeLikeSymbol(symbol) && this.libraryEnumOwners.has(upper))) &&
      !this.alternate.has(upper)
    ) {
      this.revision++;
      this.alternate.set(upper, symbol);
      this.librarySymbols.set(symbol, libraryName);
      return;
    }
    this.addSymbol(symbol, libraryName);
  }

  /** Upper-cased enumeration value → the library enumerations that have it, in load order. */
  private readonly libraryEnumOwners = new Map<string, string[]>();

  /** The library enumerations with a bare value `name`, also one a library's global hides. */
  libraryEnumsOwning(name: string): readonly string[] {
    return this.libraryEnumOwners.get(name.toUpperCase()) ?? [];
  }

  /** Record that a library's global `name` found the name taken by another library's FUNCTION. */
  noteHiddenGlobal(name: string): void {
    this.hiddenGlobals.add(name.toUpperCase());
  }

  /** Whether `name` is a library's FUNCTION here that hides another library's global. */
  hidesLibraryGlobal(name: string): boolean {
    return (
      this.hiddenGlobals.has(name.toUpperCase()) && this.definedByLibrary(name)
    );
  }

  /** A TYPE, FUNCTION_BLOCK or PROGRAM defined in this scope, also one a local value hides. */
  lookupTypeLikeLocal(name: string): AnySymbol | undefined {
    const upper = name.toUpperCase();
    const symbol = this.symbols.get(upper);
    if (symbol !== undefined && isTypeLikeSymbol(symbol)) return symbol;
    const alternate = this.alternate.get(upper);
    return alternate !== undefined && isTypeLikeSymbol(alternate)
      ? alternate
      : undefined;
  }

  /** A TYPE, FUNCTION_BLOCK or PROGRAM of `name`, also one a same-named value hides. */
  lookupTypeLike(name: string): AnySymbol | undefined {
    const upper = name.toUpperCase();
    if (!this.symbols.has(upper) && !this.alternate.has(upper)) {
      return this.parent?.lookupTypeLike(upper);
    }
    const symbol = this.symbols.get(upper);
    if (symbol !== undefined && isTypeLikeSymbol(symbol)) return symbol;
    const alternate = this.alternate.get(upper);
    if (alternate === undefined || !isTypeLikeSymbol(alternate)) {
      return undefined;
    }
    // A user declaration of the name hides every library symbol of it, but an
    // enumeration's value, which names no type
    if (
      symbol !== undefined &&
      symbol.kind !== "enumValue" &&
      !this.librarySymbols.has(symbol) &&
      this.librarySymbols.has(alternate)
    ) {
      return undefined;
    }
    return alternate;
  }

  /** Define a library symbol in place of the one of its name. */
  replaceFromLibrary(symbol: AnySymbol, libraryName = ""): void {
    this.revision++;
    this.symbols.set(symbol.name.toUpperCase(), symbol);
    this.librarySymbols.set(symbol, libraryName);
  }

  /**
   * True when `name` is currently bound to a symbol a library registered.
   */
  definedByLibrary(name: string): boolean {
    const symbol = this.symbols.get(name.toUpperCase());
    return symbol !== undefined && this.librarySymbols.has(symbol);
  }

  /** Whether a library registered `symbol` here. */
  isLibrarySymbol(symbol: AnySymbol): boolean {
    return this.librarySymbols.has(symbol);
  }

  /** The library whose symbol `name` is bound to; undefined for none. */
  definingLibrary(name: string): string | undefined {
    const symbol = this.symbols.get(name.toUpperCase());
    return symbol === undefined ? undefined : this.librarySymbols.get(symbol);
  }

  /**
   * Define a symbol, replacing any existing definition.
   * Used by the analyzer when user code redefines a library-registered symbol.
   */
  defineOrReplace(symbol: AnySymbol): void {
    const upper = symbol.name.toUpperCase();
    this.revision++;
    this.symbols.set(upper, symbol);
    // An enumeration's value takes a library value's place, not its TYPE's
    if (symbol.kind !== "enumValue") this.alternate.delete(upper);
    this.librarySymbols.delete(symbol);
  }

  /** Run `body` with `symbols` defined here beside the scope's own, and take them out again. */
  withSymbols(symbols: readonly AnySymbol[], body: () => void): void {
    const added = symbols.filter(
      (s) => !this.symbols.has(s.name.toUpperCase()),
    );
    const types = added.some(isTypeLikeSymbol);
    if (types) this.revision++;
    for (const s of added) this.symbols.set(s.name.toUpperCase(), s);
    try {
      body();
    } finally {
      for (const s of added) this.symbols.delete(s.name.toUpperCase());
      if (types) this.revision++;
    }
  }

  /**
   * Look up a symbol in this scope only (not parent scopes).
   */
  lookupLocal(name: string): AnySymbol | undefined {
    return this.symbols.get(name.toUpperCase());
  }

  /**
   * Look up a symbol in this scope and parent scopes.
   */
  lookup(name: string): AnySymbol | undefined {
    const normalizedName = name.toUpperCase();
    const symbol = this.symbols.get(normalizedName);
    if (symbol !== undefined) {
      return symbol;
    }
    // A base FB's variable hides a global of its name
    const inherited =
      this.inheritedScope?.lookupInheritedVariable(normalizedName);
    if (inherited !== undefined) return inherited;
    if (this.parent !== undefined) {
      return this.parent.lookup(normalizedName);
    }
    return undefined;
  }

  /**
   * Check if a symbol exists in this scope only.
   */
  hasLocal(name: string): boolean {
    return this.symbols.has(name.toUpperCase());
  }

  /**
   * Check if a symbol exists in this scope or parent scopes.
   */
  has(name: string): boolean {
    return this.lookup(name) !== undefined;
  }

  /**
   * Get all symbols in this scope.
   */
  getAllSymbols(): AnySymbol[] {
    return [...this.symbols.values(), ...this.alternate.values()];
  }

  /**
   * Get all symbols of a specific kind.
   */
  getSymbolsByKind<K extends SymbolKind>(
    kind: K,
  ): Extract<AnySymbol, { kind: K }>[] {
    return this.getAllSymbols().filter(
      (s): s is Extract<AnySymbol, { kind: K }> => s.kind === kind,
    );
  }
}

/**
 * Global symbol tables for a compilation unit.
 */
export class SymbolTables {
  /** Global scope containing types, functions, FBs, programs */
  public readonly globalScope: Scope;

  /** The compilation's supplied global constants, which a `STRING(NAME)` length may name. */
  public globalConstants: Readonly<Record<string, number>> = {};

  /** Default `VAR` members of source blocks are externally accessible (feature default_var_external_access). */
  public defaultVarExternalAccess = true;

  /** Who compiles, for the INTERNAL members of libraries. */
  internalAccess: InternalAccess = { librariesWarn: false };

  /** The resolved library archives, for a `--test` file's analysis. */
  resolvedLibraries: readonly StlibArchive[] = [];

  /** The library declarations the program's C++ holds under a name beside another declaration, by library. */
  clashRenames: ReadonlyMap<string, ReadonlySet<string>> = new Map();

  /** The test file whose bodies the current analysis adds to getter points-to. */
  getterTestFile: TestFile | undefined;

  /** Map of function names to their local scopes */
  private functionScopes: Map<string, Scope> = new Map();

  /** Map of function block names to their local scopes */
  private fbScopes: Map<string, Scope> = new Map();

  /** Map of program names to their local scopes */
  private programScopes: Map<string, Scope> = new Map();

  /** Map of "FBNAME.METHODNAME" to their local scopes (parent = FB scope) */
  private methodScopes: Map<string, Scope> = new Map();

  /** Every library FUNCTION by upper-case name, also those another library's of the name shadows. */
  private libraryFunctions: Map<string, FunctionSymbol[]> = new Map();

  /** Record a FUNCTION a library declares, whether or not its name was free. */
  addLibraryFunction(symbol: FunctionSymbol): void {
    const key = symbol.name.toUpperCase();
    const list = this.libraryFunctions.get(key) ?? [];
    list.push(symbol);
    this.libraryFunctions.set(key, list);
  }

  /** The library FUNCTIONs of a name, in registration order. */
  libraryFunctionsNamed(name: string): readonly FunctionSymbol[] {
    return this.libraryFunctions.get(name.toUpperCase()) ?? [];
  }

  /** Every library FUNCTION_BLOCK by upper-case library name and upper-case block name. */
  private libraryFunctionBlocks: Map<string, Map<string, FunctionBlockSymbol>> =
    new Map();

  /** Record a FUNCTION_BLOCK a library declares, whether or not its name was free. */
  addLibraryFunctionBlock(symbol: FunctionBlockSymbol): void {
    const library = symbol.libraryName?.toUpperCase();
    if (library === undefined) return;
    const blocks =
      this.libraryFunctionBlocks.get(library) ??
      new Map<string, FunctionBlockSymbol>();
    blocks.set(symbol.name.toUpperCase(), symbol);
    // An archive records a base under the base's C++ name (`ABS__L`).
    if (
      symbol.cppName !== undefined &&
      !blocks.has(symbol.cppName.toUpperCase())
    ) {
      blocks.set(symbol.cppName.toUpperCase(), symbol);
    }
    this.libraryFunctionBlocks.set(library, blocks);
  }

  /** The FUNCTION_BLOCK `name` that `library` declares, undefined when it declares none. */
  lookupLibraryFunctionBlock(
    library: string,
    name: string,
  ): FunctionBlockSymbol | undefined {
    return this.libraryFunctionBlocks
      .get(library.toUpperCase())
      ?.get(name.toUpperCase());
  }

  /**
   * The base of a library FUNCTION_BLOCK: the declaration of the library its
   * archive records for the base, else the global symbol of the base name (an
   * archive that records neither its chunks nor its dependencies).
   */
  lookupFunctionBlockBase(
    fb: FunctionBlockSymbol,
  ): FunctionBlockSymbol | undefined {
    const base = fb.declaration.extends;
    if (base === undefined) return undefined;
    if (fb.libraryBaseLibrary !== undefined) {
      const found = this.lookupLibraryFunctionBlock(
        fb.libraryBaseLibrary,
        base,
      );
      if (found !== undefined) return found;
    }
    return this.lookupFunctionBlock(base);
  }

  /** A library FUNCTION_BLOCK and its library bases, nearest first; stops on a cycle. */
  libraryFunctionBlockChain(fb: FunctionBlockSymbol): FunctionBlockSymbol[] {
    const chain: FunctionBlockSymbol[] = [];
    const seen = new Set<FunctionBlockSymbol>();
    let current: FunctionBlockSymbol | undefined = fb;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      chain.push(current);
      current = this.lookupFunctionBlockBase(current);
    }
    return chain;
  }

  constructor() {
    this.globalScope = new Scope("global", undefined, true);
    this.initializeBuiltinTypes();
  }

  /**
   * Initialize built-in IEC types.
   */
  private initializeBuiltinTypes(): void {
    const builtinTypes = [
      "BOOL",
      "BYTE",
      "WORD",
      "DWORD",
      "LWORD",
      "SINT",
      "INT",
      "DINT",
      "LINT",
      "USINT",
      "UINT",
      "UDINT",
      "ULINT",
      "__XWORD",
      "REAL",
      "LREAL",
      "TIME",
      "DATE",
      "TIME_OF_DAY",
      "TOD",
      "DATE_AND_TIME",
      "DT",
      "STRING",
      "WSTRING",
    ];

    for (const typeName of builtinTypes) {
      this.globalScope.define({
        name: typeName,
        kind: "type",
        declaration: undefined as unknown as TypeDeclaration,
        resolvedType: ELEMENTARY_TYPES[typeName] ?? {
          typeKind: "elementary",
          name: typeName,
          sizeBits: 0,
        },
      } as TypeSymbol);
    }
  }

  /**
   * Create a new scope for a function.
   */
  createFunctionScope(name: string): Scope {
    const scope = new Scope(name, this.globalScope);
    this.functionScopes.set(name.toUpperCase(), scope);
    return scope;
  }

  /**
   * Create a new scope for a function block.
   */
  createFBScope(name: string): Scope {
    const scope = new Scope(name, this.globalScope);
    this.fbScopes.set(name.toUpperCase(), scope);
    return scope;
  }

  /**
   * Link each FB scope of `fbs` to its base's: an in-unit base's scope, or a
   * scope of a library base's inputs, outputs, in-outs and VARs.
   */
  linkInheritedScopes(
    fbs: ReadonlyArray<{
      name: string;
      extends?: string | undefined;
      varBlocks: ReadonlyArray<{
        blockType: string;
        access?: readonly string[] | undefined;
        declarations: ReadonlyArray<{ names: readonly string[] }>;
      }>;
    }>,
  ): void {
    for (const fb of fbs) {
      const names = fb.varBlocks
        .filter((b) => b.blockType === "VAR" && b.access?.[0] === "PRIVATE")
        .flatMap((b) => b.declarations.flatMap((d) => d.names))
        .map((n) => n.toUpperCase());
      if (names.length > 0) {
        this.fbScopes
          .get(fb.name.toUpperCase())
          ?.setPrivateNames(new Set(names));
      }
    }
    const libraryScopes = new Map<string, Scope>();
    const libraryScope = (
      sym: FunctionBlockSymbol,
      depth: number,
    ): Scope | undefined => {
      const key = `${sym.libraryName?.toUpperCase() ?? ""}:${sym.name.toUpperCase()}`;
      const cached = libraryScopes.get(key);
      if (cached !== undefined) return cached;
      const scope = new Scope(sym.name);
      libraryScopes.set(key, scope);
      for (const v of [
        ...sym.inputs,
        ...sym.outputs,
        ...sym.inouts,
        ...sym.locals,
      ]) {
        if (scope.hasLocal(v.name)) continue;
        // An archive's member carries its type's name only
        const type = this.lookupLibraryType(v.declaration?.type?.name);
        scope.define(
          type?.resolvedType === undefined
            ? v
            : { ...v, type: type.resolvedType },
        );
      }
      if (depth < 32) {
        // The base in the library the archive records, not one of the name.
        const base = this.lookupFunctionBlockBase(sym);
        if (base !== undefined && base.libraryName !== undefined) {
          scope.setInheritedScope(libraryScope(base, depth + 1));
        }
      }
      return scope;
    };
    const baseScope = (base: string, depth: number): Scope | undefined => {
      const upper = base.toUpperCase();
      const own = this.fbScopes.get(upper);
      if (own !== undefined) return own;
      const sym = this.lookupFunctionBlock(upper);
      if (sym === undefined || sym.libraryName === undefined) {
        return undefined;
      }
      return libraryScope(sym, depth);
    };
    for (const fb of fbs) {
      if (fb.extends === undefined) continue;
      this.fbScopes
        .get(fb.name.toUpperCase())
        ?.setInheritedScope(baseScope(fb.extends, 0));
    }
  }

  /**
   * Create a new scope for a program.
   */
  createProgramScope(name: string): Scope {
    const scope = new Scope(name, this.globalScope);
    this.programScopes.set(name.toUpperCase(), scope);
    return scope;
  }

  /**
   * Get the scope for a function.
   */
  getFunctionScope(name: string): Scope | undefined {
    return this.functionScopes.get(name.toUpperCase());
  }

  /**
   * Get the scope for a function block.
   */
  getFBScope(name: string): Scope | undefined {
    return this.fbScopes.get(name.toUpperCase());
  }

  /** Whether `scope` is a FUNCTION_BLOCK's own scope. */
  isFBScope(scope: Scope): boolean {
    return [...this.fbScopes.values()].includes(scope);
  }

  /** Whether `scope` is a PROGRAM's own scope. */
  isProgramScope(scope: Scope): boolean {
    return [...this.programScopes.values()].includes(scope);
  }

  /** The FUNCTION_BLOCK whose own scope is `scope`, when it is one. */
  fbSymbolOfScope(scope: Scope): FunctionBlockSymbol | undefined {
    for (const [name, s] of this.fbScopes) {
      if (s === scope) return this.lookupFunctionBlock(name);
    }
    return undefined;
  }

  /**
   * Property `name` on `fb` or a base, and the block declaring it; with
   * `membersHide`, a member of the name in a nearer block hides it.
   */
  propertyInChain(
    fb: FunctionBlockSymbol | undefined,
    name: string,
    membersHide = true,
  ): { property: PropertyDeclaration; owner: FunctionBlockSymbol } | undefined {
    const upper = name.toUpperCase();
    const seen = new Set<string>();
    let current = fb;
    while (current !== undefined && !seen.has(current.name.toUpperCase())) {
      seen.add(current.name.toUpperCase());
      // A property of the same block wins over its member of the name;
      // a nearer block's member hides a base's property
      const property = declarationNamed(current.declaration.properties, upper);
      if (property !== undefined) return { property, owner: current };
      if (
        membersHide &&
        (ownLibraryVariable(current, upper) !== undefined ||
          current.declaration.varBlocks.some((b) =>
            b.declarations.some((d) =>
              d.names.some((n) => n.toUpperCase() === upper),
            ),
          ))
      ) {
        return undefined;
      }
      current = this.lookupFunctionBlockBase(current);
    }
    return undefined;
  }

  /** Every FUNCTION_BLOCK, source or library, that is `baseName` or derives from it. */
  functionBlocksDerivingFrom(baseName: string): FunctionBlockSymbol[] {
    const upper = baseName.toUpperCase();
    const seen = new Set<string>();
    const out: FunctionBlockSymbol[] = [];
    const add = (sym: FunctionBlockSymbol | undefined): void => {
      if (sym === undefined) return;
      const key = `${sym.libraryName?.toUpperCase() ?? ""}|${sym.name.toUpperCase()}`;
      if (seen.has(key) || !chainHas(this, sym, upper)) return;
      seen.add(key);
      out.push(sym);
    };
    for (const name of this.fbScopes.keys()) {
      add(this.lookupFunctionBlock(name));
    }
    for (const blocks of this.libraryFunctionBlocks.values()) {
      for (const sym of blocks.values()) add(sym);
    }
    return out;
  }

  /**
   * Get the scope for a program.
   */
  getProgramScope(name: string): Scope | undefined {
    return this.programScopes.get(name.toUpperCase());
  }

  /**
   * Create a new scope for a method within a function block or a program.
   * The method scope's parent is the owner's scope, giving the lookup chain:
   * method locals → FB (or program) members → globals.
   */
  createMethodScope(fbName: string, methodName: string): Scope {
    const parent =
      this.getFBScope(fbName) ??
      this.getProgramScope(fbName) ??
      this.globalScope;
    const key = `${fbName.toUpperCase()}.${methodName.toUpperCase()}`;
    const scope = new Scope(`${fbName}.${methodName}`, parent);
    this.methodScopes.set(key, scope);
    return scope;
  }

  /**
   * Get the scope for a method within a function block.
   */
  getMethodScope(fbName: string, methodName: string): Scope | undefined {
    const key = `${fbName.toUpperCase()}.${methodName.toUpperCase()}`;
    return this.methodScopes.get(key);
  }

  /**
   * Look up a type by name.
   */
  lookupType(name: string): TypeSymbol | undefined {
    const symbol = this.globalScope.lookupTypeLike(name);
    return symbol?.kind === "type" ? symbol : undefined;
  }

  /** The TYPE of `name` when a loaded library declares it. */
  private lookupLibraryType(name: string | undefined): TypeSymbol | undefined {
    const symbol = name === undefined ? undefined : this.lookupType(name);
    return symbol !== undefined && this.globalScope.isLibrarySymbol(symbol)
      ? symbol
      : undefined;
  }

  /**
   * Look up a function by name.
   */
  lookupFunction(name: string): FunctionSymbol | undefined {
    const symbol = this.globalScope.lookup(name);
    if (symbol?.kind === "function") {
      return symbol;
    }
    return undefined;
  }

  /**
   * Look up a function block by name.
   */
  lookupFunctionBlock(name: string): FunctionBlockSymbol | undefined {
    const symbol = this.globalScope.lookupTypeLike(name);
    return symbol?.kind === "functionBlock" ? symbol : undefined;
  }

  /**
   * Look up a program by name.
   */
  lookupProgram(name: string): ProgramSymbol | undefined {
    const symbol = this.globalScope.lookupTypeLike(name);
    return symbol?.kind === "program" ? symbol : undefined;
  }
}

/** A symbol that names a type in a type position: a TYPE, FUNCTION_BLOCK or PROGRAM. */
function isTypeLikeSymbol(symbol: AnySymbol): boolean {
  return (
    symbol.kind === "type" ||
    symbol.kind === "functionBlock" ||
    symbol.kind === "program"
  );
}

/** The naming space of a symbol: TYPE/FB, global variable/constant, or all others. */
function symbolSpace(symbol: AnySymbol): "type" | "value" | "other" {
  if (symbol.kind === "type" || symbol.kind === "functionBlock") {
    return "type";
  }
  if (symbol.kind === "variable" || symbol.kind === "constant") return "value";
  return "other";
}
