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
  EnumType,
  Expression,
  FunctionDeclaration,
  FunctionBlockDeclaration,
  MethodDeclaration,
  ProgramDeclaration,
  PropertyDeclaration,
  ReferenceKind,
  Statement,
  TypeDeclaration,
  TypeReference,
  VarDeclaration,
  VariableExpression,
  IECType,
} from "../frontend/ast.js";
import { ELEMENTARY_TYPES } from "./type-utils.js";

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
}

/**
 * Constant symbol
 */
export interface ConstantSymbol extends BaseSymbol {
  kind: "constant";
  declaration: VarDeclaration;
  /** A `VAR_INPUT CONSTANT`: constant inside its own instance only. */
  isInput?: true;
  value?: unknown;
  /** Set on a global reached through a list-qualified name (`name` is then `LIST.NAME`). */
  globalList?: string;
}

/**
 * Function symbol
 */
export interface FunctionSymbol extends BaseSymbol {
  kind: "function";
  declaration: FunctionDeclaration;
  returnType: IECType;
  parameters: VariableSymbol[];
  /** Name of the library this function came from, set only by `registerLibrarySymbols`. */
  libraryName?: string;
  /** A library function whose parameters carry their POINTER TO, REF_TO and ARRAY shapes. */
  parameterShapes?: true;
  /** A library function whose archive records every written STRING length. */
  stringLengthsRecorded?: true;
}

/**
 * Function block symbol
 */
export interface FunctionBlockSymbol extends BaseSymbol {
  kind: "functionBlock";
  declaration: FunctionBlockDeclaration;
  inputs: VariableSymbol[];
  outputs: VariableSymbol[];
  inouts: VariableSymbol[];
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
  /** The C++ name the archive records, when it cannot keep the declared name (`ABS__L`). */
  cppName?: string;
  /**
   * The library that declares the block this library block extends, when the
   * extending archive records it. A bare base name resolved through the global
   * scope would take another loaded library's block of that name.
   */
  libraryBaseLibrary?: string;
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
  /** A library FB whose archive lists a METHOD named FB_init, recorded or not. */
  fbInitMethod?: true;
  /** A library FB whose archive lists no methods or no locals (older archives): its FB_init work is not known. */
  fbInitUnknown?: true;
  /** A library FB: the global instances with FB_init work creating an instance reads (manifest `fbInitReads`). */
  fbInitReads?: readonly string[];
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
      (sym.declaration as VarDeclaration | undefined)?.libraryConstant === true)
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
    },
  );
  return walked?.constant?.root === false ? walked.constant : undefined;
}

/**
 * The FUNCTION_BLOCK instance `expr` names, when its whole path resolves to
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
): { path: string; constant: boolean } | undefined {
  const walked = walkConstantPath(
    expr,
    scope,
    tables,
    ownFb,
    internals,
    false,
    {
      followPublic: true,
    },
  );
  if (walked === undefined) return undefined;
  const end = walked.end;
  return end.libraryFb === true ||
    (end.scope !== undefined && tables.isFBScope(end.scope))
    ? { path: walked.path, constant: walked.constant !== undefined }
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
): string | undefined {
  const walked = walkConstantPath(expr, scope, tables, ownFb, internals, true, {
    followPublic: true,
  });
  return walked?.reference === true && walked.constant !== undefined
    ? walked.path
    : undefined;
}

/** How far walkConstantPath got: the path walked, where it ends, and the constant it passed. */
interface WalkedPath {
  path: string;
  end: PathContainer;
  constant?: (ConstantMember & { root: boolean }) | undefined;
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
  const symbol = tables.globalScope.lookup(type.name);
  if (symbol?.kind !== "type") return "none";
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
  memo = new Map<string, Expression[]>(),
): Expression[] {
  if (property === undefined) return [];
  const key = `${dynamic.name.toUpperCase()}|${owner.name.toUpperCase()}|${property.name.toUpperCase()}`;
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  if (visited.has(key)) return [];
  visited.add(key);
  try {
    const result = getterValue(property, owner, tables, dynamic, visited, memo);
    if (result.length > 0) memo.set(key, result);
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
  memo: Map<string, Expression[]>,
): Expression[] {
  const body =
    property.getter !== undefined && property.getter.length > 0
      ? property.getter
      : property.getterMethod === undefined
        ? undefined
        : owner.declaration.methods.find(
            (m) =>
              m.name.toUpperCase() === property.getterMethod!.toUpperCase(),
          )?.body;
  if (body === undefined) return [];
  const upper = property.name.toUpperCase();
  // The accessor's own names hide a property of the same name
  const accessor =
    property.getterMethod === undefined
      ? undefined
      : owner.declaration.methods.find(
          (m) => m.name.toUpperCase() === property.getterMethod!.toUpperCase(),
        );
  const locals = new Set(
    [...(property.getterVarBlocks ?? []), ...(accessor?.varBlocks ?? [])]
      .flatMap((b) => b.declarations)
      .flatMap((d) => d.names.map((n) => n.toUpperCase())),
  );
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
  /** The expressions a value stands for now, a local's copy included. */
  const deref = (value: Expression, guard: Set<string>): Expression[] => {
    let current = value;
    for (let depth = 0; depth < 32; depth++) {
      while (current.kind === "ParenthesizedExpression") {
        current = current.expression;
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
        }
        return out;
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
  const unique = (list: readonly Expression[]): Expression[] =>
    list.filter((e, i) => list.indexOf(e) === i);
  /** The values the property can hold along each path of `stmts`. */
  const evalBlock = (
    stmts: readonly Statement[],
    state: readonly Expression[],
    depth: number,
  ): Flow => {
    let values = [...state];
    const returned: Expression[] = [];
    for (const stmt of stmts) {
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
        const name = target.name.toUpperCase();
        if (name === upper) values = assignedValues;
        if (assignedValues.length > 0) assigned.set(name, assignedValues);
        else assigned.delete(name);
        continue;
      }
      if (
        depth < 8 &&
        (stmt.kind === "IfStatement" || stmt.kind === "CaseStatement")
      ) {
        const { bodies, hasElse } = branchBodies(stmt);
        const merged: Expression[] = [];
        let allReturn = bodies.length > 0;
        for (const branch of bodies) {
          const flow = evalBlock(branch, values, depth + 1);
          // A path that returns leaves with its own value, always
          returned.push(...flow.returned);
          if (flow.always) continue;
          allReturn = false;
          merged.push(...flow.values);
        }
        if (!hasElse) {
          allReturn = false;
          merged.push(...values);
        }
        values = unique(merged);
        if (allReturn) {
          return { values: [], returned: unique(returned), always: true };
        }
        continue;
      }
      if (
        depth < 8 &&
        (stmt.kind === "ForStatement" ||
          stmt.kind === "WhileStatement" ||
          stmt.kind === "RepeatStatement")
      ) {
        const loopBody =
          (stmt as { body?: Statement[] }).body ??
          (stmt as { statements?: Statement[] }).statements ??
          [];
        const flow = evalBlock(loopBody, values, depth + 1);
        returned.push(...flow.returned);
        values = unique([...values, ...flow.values]);
        continue;
      }
    }
    return { values, returned: unique(returned), always: false };
  };
  const flow = evalBlock(body, [], 0);
  return unique([...flow.returned, ...flow.values]);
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
  } = {},
): WalkedPath | undefined {
  if ((context.depth ?? 0) > 32) return undefined;
  const expanded = context.expanded ?? new Set<string>();
  const expanding = context.expanding ?? new Set<string>();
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
    const sym = tables.globalScope.lookup(name);
    if (sym?.kind === "functionBlock") return { libraryFb: true };
    if (sym?.kind !== "type" || depth > 16) return {};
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
  let steps: readonly AccessStep[] =
    e.accessChain ?? e.fieldAccess.map((name) => ({ kind: "field", name }));
  let at: PathContainer;
  let path: string;
  let constant: WalkedPath["constant"];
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
    ownInstance = context.ownInstance ?? true;
    if (steps[0]?.kind === "dereference") steps = steps.slice(1);
  } else {
    const sym = scope.lookupStorage(e.name);
    if (sym?.kind === "program") {
      at = { scope: tables.getProgramScope(sym.name) };
      path = sym.declaration.name;
    } else if (sym?.kind === "variable" || sym?.kind === "constant") {
      const declared = (sym.declaration as VarDeclaration | undefined)?.type;
      at = containerOf(declared);
      path = spelledName(sym, e.name);
      // A constant REFERENCE TO is the reference: what it refers to is not
      reference =
        declared?.referenceKind === "reference_to" && !e.isDereference;
      const bound = rebind && steps.length === 0 && reference;
      if (
        isConstantSymbol(sym) &&
        (declared?.referenceKind !== "reference_to" || bound)
      ) {
        constant = { path, member: sym, root: true };
      }
      if (e.isDereference && e.accessChain === undefined) {
        at = at.pointee === undefined ? {} : containerOf(at.pointee);
        path += "^";
        constant = undefined;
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
      at = containerOf(at.pointee);
      path += "^";
      ownInstance = false;
      viaPointer = true;
      continue;
    }
    if (step.kind === "subscript") {
      at = at.element === undefined ? {} : containerOf(at.element);
      path += "[..]";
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
      path += `.${field.names.find((n) => n.toUpperCase() === upperField)!}`;
      // A REFERENCE TO field leaves the constant, as a dereference does
      if (field.type.referenceKind === "reference_to") {
        reference = last;
        if (!(rebind && last)) constant = undefined;
      }
      // A pointer or reference member reaches another object
      viaPointer =
        field.type.referenceKind === "pointer_to" ||
        field.type.referenceKind === "reference_to";
      at = containerOf(field.type);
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
      if (
        found !== undefined &&
        (explicit || implicit) &&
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
              },
            );
          } finally {
            expanded.delete(key);
          }
        };
        // The call site sees the property's declared type: the returned
        // pointer or reference is dereferenced, and its pointee's members
        // resolve statically, whichever instance the GET returns
        const declared = containerOf(found.property.type);
        const pointee =
          kind === "pointer_to" || isReferenceKind(kind)
            ? declared.pointee !== undefined
              ? containerOf(declared.pointee)
              : declared.scope !== undefined
                ? declared
                : undefined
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
        const declaredWalk =
          declaredOwner === undefined
            ? undefined
            : walkOn(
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
              );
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
        /** Whether a THIS-rooted path stays in the instance's storage. */
        const valuePathInside = (
          root: VariableExpression,
          storage: boolean,
          depth: number,
        ): boolean => {
          if (depth > 8) return true;
          const first = candidates[0];
          const rootName = root.name.toUpperCase();
          const ownScope =
            first === undefined ? undefined : tables.getFBScope(first.name);
          const instanceScope =
            rootName === "SUPER" ? ownScope?.baseScope : ownScope;
          let at: PathContainer = { scope: instanceScope };
          if (instanceScope === undefined) return true;
          // The expression currently denotes the instance itself
          let atInstance = true;
          for (const step of expressionSteps(root)) {
            if (step.kind === "dereference") {
              // Dereferencing the instance keeps it; another pointer leaves
              if (!atInstance) return false;
              continue;
            }
            if (step.kind === "subscript") {
              atInstance = false;
              if (at.element === undefined) return true;
              const kind = referenceKindOf(at.element, tables);
              if (
                !storage &&
                (kind === "pointer_to" || isReferenceKind(kind))
              ) {
                return false;
              }
              at = containerOf(at.element);
              continue;
            }
            if (at.fields !== undefined) {
              atInstance = false;
              const field = at.fields.find((f) =>
                f.names.some(
                  (n) => n.toUpperCase() === step.name.toUpperCase(),
                ),
              );
              if (field === undefined) return false;
              const kind = referenceKindOf(field.type, tables);
              if (
                !storage &&
                (kind === "pointer_to" || isReferenceKind(kind))
              ) {
                return false;
              }
              at = containerOf(field.type);
              continue;
            }
            const holder = at.scope;
            const ownerFb =
              holder === undefined ? undefined : tables.fbSymbolOfScope(holder);
            const member = holder?.lookupMember(step.name);
            if (member !== undefined) {
              atInstance = false;
              const type = (member.declaration as VarDeclaration | undefined)
                ?.type;
              if (type === undefined) return false;
              const kind = referenceKindOf(type, tables);
              if (
                !storage &&
                (kind === "pointer_to" || isReferenceKind(kind))
              ) {
                return false;
              }
              at = containerOf(type);
              continue;
            }
            // A property read: the object's own type picks the getter, and
            // its values decide; a value that may be the instance keeps it
            const property = tables.propertyInChain(ownerFb, step.name);
            if (property === undefined) return false;
            const values = propertyGetterValue(
              property.property,
              property.owner,
              tables,
              ownerFb ?? property.owner,
            );
            if (values.length === 0) return true;
            if (!values.some((value) => valueIsInside(value, depth + 1))) {
              return false;
            }
            if (values.some(isInstanceValue)) {
              atInstance = true;
              at = { scope: holder };
            } else {
              atInstance = false;
              at = containerOf(property.property.type);
            }
          }
          return true;
        };
        /** A value the getter can return, and whether it may lie in the instance. */
        const valueIsInside = (value: Expression, depth = 0): boolean => {
          const operand = pointerOperandOf(value);
          const root = withoutParens(operand ?? value);
          if (root?.kind !== "VariableExpression") return false;
          if (
            root.name.toUpperCase() !== "THIS" &&
            root.name.toUpperCase() !== "SUPER"
          ) {
            return false;
          }
          return valuePathInside(root, operand !== undefined, depth);
        };
        /** Whether some value a getter can leave with may stay in the instance. */
        const valueInside = (): boolean =>
          candidates.some((candidate) => {
            const chosen =
              tables.propertyInChain(candidate, step.name, false) ?? found;
            const values = propertyGetterValue(
              chosen.property,
              chosen.owner,
              tables,
              candidate,
            );
            return (
              values.length === 0 ||
              values.some((value) => valueIsInside(value))
            );
          });
        if (declaredWalk !== undefined) {
          // A getter that returns a pointer outside the instance the path
          // reached leaves the outer constant behind
          const inside = valueInside();
          if (declaredWalk.constant === undefined) {
            // The declared type has no such constant: the static view
            // decides, and the walk ends where the property value does
            return {
              path:
                inside && declaredWalk.reference === true
                  ? declaredWalk.path.replace(/^THIS\^/, path)
                  : path,
              end: declaredWalk.end,
              constant: inside ? constant : undefined,
              ...(inside && declaredWalk.reference === true
                ? { reference: true }
                : {}),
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
          const written = `${path}.${step.name}${explicit ? "^" : ""}`;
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
            constant: hit.constant ?? (valueInside() ? constant : undefined),
            ...(hit.reference === true ? { reference: true } : {}),
          };
        }
        return {
          path,
          end: {},
          constant: valueInside() ? constant : undefined,
        };
      }
    }
    const member = container?.lookupMember(step.name);
    // Another FB's VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT are reachable, and a
    // PUBLIC CONSTANT member is one the language lets another block write
    const publicConstant = (): boolean => {
      if (!isConstantSymbol(member)) return false;
      const upper = step.name.toUpperCase();
      let owner = tables.fbSymbolOfScope(container!);
      for (let depth = 0; owner !== undefined && depth < 32; depth++) {
        const block = owner.declaration.varBlocks.find(
          (b) =>
            b.access?.[0] === "PUBLIC" &&
            b.declarations.some((d) =>
              d.names.some((n) => n.toUpperCase() === upper),
            ),
        );
        if (block !== undefined) return true;
        owner = tables.lookupFunctionBlockBase(owner);
      }
      return false;
    };
    const visible =
      (member?.kind === "variable" &&
        (member.isInput || member.isOutput || member.isInOut)) ||
      publicConstant();
    if (
      member === undefined ||
      !(visible || reachable(container!) || context.byType === true)
    ) {
      return { path, end: {}, constant };
    }
    const spelled = spelledName(member, step.name);
    const input =
      member.kind === "constant" &&
      member.isInput === true &&
      !ownInstance &&
      tables.isFBScope(container!);
    path += `.${spelled}`;
    const declared = (member.declaration as VarDeclaration | undefined)?.type;
    if (declared?.referenceKind === "reference_to") {
      // A REFERENCE TO member leaves the constant, as a dereference does
      reference = last;
      if (rebind && last) {
        if (constant === undefined && isConstantSymbol(member) && !input) {
          constant = { path, member, root: false };
        }
      } else {
        constant = undefined;
      }
    } else if (constant === undefined && isConstantSymbol(member) && !input) {
      constant = { path, member, root: false };
    }
    viaPointer =
      declared?.referenceKind === "pointer_to" ||
      declared?.referenceKind === "reference_to";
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
): string | undefined {
  return constantMemberAt(expr, scope, tables, ownFb, internals)?.path;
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

/** `name` is a value of an enumeration of `types` or of `globalScope` (a library's). */
export function isEnumValueNameIn(
  name: string,
  types: readonly TypeDeclaration[],
  globalScope: Scope,
): boolean {
  const upper = name.toUpperCase();
  const named = (values: readonly string[]): boolean =>
    values.some((v) => v.toUpperCase() === upper);
  if (
    types.some(
      (t) =>
        t.definition.kind === "EnumDefinition" &&
        named(t.definition.members.map((m) => m.name)),
    )
  ) {
    return true;
  }
  return globalScope
    .getAllSymbols()
    .some(
      (sym) =>
        sym.kind === "type" &&
        sym.resolvedType?.typeKind === "enum" &&
        named((sym.resolvedType as EnumType).values),
    );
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
  /** Symbols registered by a library; a user declaration may replace them. */
  private librarySymbols: WeakSet<AnySymbol> = new WeakSet();

  /** A type-like or value-like symbol whose name the other kind took first. */
  private alternate: Map<string, AnySymbol> = new Map();

  constructor(
    public readonly name: string,
    public readonly parent?: Scope,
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

  /**
   * Define a symbol in this scope.
   * @throws DuplicateSymbolError if symbol already exists in this scope
   */
  define(symbol: AnySymbol): void {
    const normalizedName = symbol.name.toUpperCase();
    if (this.symbols.has(normalizedName)) {
      throw new DuplicateSymbolError(symbol.name, this.name);
    }
    this.symbols.set(normalizedName, symbol);
  }

  /**
   * Define a symbol registered by a library. User declarations of the same
   * name replace it instead of clashing with it (see `definedByLibrary`).
   * @throws DuplicateSymbolError if symbol already exists in this scope
   */
  defineFromLibrary(symbol: AnySymbol): void {
    const upper = symbol.name.toUpperCase();
    const existing = this.symbols.get(upper);
    // A library's TYPE and another library's value (an enum member) may share
    // a name (`Float` and `TYPE FLOAT`): the first keeps the plain lookup,
    // the other is still found by kind (lookupTypeLike)
    // Only an enumeration value and a type share a name (item 137): a
    // FUNCTION or global of the name keeps hiding the type, as it did
    if (
      existing !== undefined &&
      isTypeLikeSymbol(existing) !== isTypeLikeSymbol(symbol) &&
      (existing.kind === "enumValue" || symbol.kind === "enumValue") &&
      !this.alternate.has(upper)
    ) {
      this.alternate.set(upper, symbol);
      this.librarySymbols.add(symbol);
      return;
    }
    this.define(symbol);
    this.librarySymbols.add(symbol);
  }

  /** A TYPE, FUNCTION_BLOCK or PROGRAM of `name`, also one a same-named value hides. */
  lookupTypeLike(name: string): AnySymbol | undefined {
    const upper = name.toUpperCase();
    const symbol = this.lookup(upper);
    if (symbol !== undefined) {
      if (isTypeLikeSymbol(symbol)) return symbol;
      // A user declaration of the name hides every library symbol of it
      if (!this.librarySymbols.has(symbol)) return undefined;
    }
    const alternate = this.alternate.get(upper);
    return alternate !== undefined && isTypeLikeSymbol(alternate)
      ? alternate
      : undefined;
  }

  /** Define a library symbol in place of the one of its name. */
  replaceFromLibrary(symbol: AnySymbol): void {
    this.symbols.set(symbol.name.toUpperCase(), symbol);
    this.librarySymbols.add(symbol);
  }

  /**
   * True when `name` is currently bound to a symbol a library registered.
   */
  definedByLibrary(name: string): boolean {
    const symbol = this.symbols.get(name.toUpperCase());
    return symbol !== undefined && this.librarySymbols.has(symbol);
  }

  /**
   * Define a symbol, replacing any existing definition.
   * Used by the analyzer when user code redefines a library-registered symbol.
   */
  defineOrReplace(symbol: AnySymbol): void {
    const upper = symbol.name.toUpperCase();
    this.symbols.set(upper, symbol);
    this.alternate.delete(upper);
    this.librarySymbols.delete(symbol);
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
    this.globalScope = new Scope("global");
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
        if (!scope.hasLocal(v.name)) scope.define(v);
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
      const property = current.declaration.properties.find(
        (p) => p.name.toUpperCase() === upper,
      );
      if (property !== undefined) return { property, owner: current };
      if (
        membersHide &&
        current.declaration.varBlocks.some((b) =>
          b.declarations.some((d) =>
            d.names.some((n) => n.toUpperCase() === upper),
          ),
        )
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
