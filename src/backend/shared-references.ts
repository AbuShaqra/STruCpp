// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Which REFERENCE TO variables, members and inputs a compilation unit can
 * actually bind into a shared CONFIGURATION global, per callable scope.
 */
import {
  blockNamed,
  typeNamed,
  declarationNamed,
} from "../frontend/declaration-index.js";
import type {
  ASTNode,
  Argument,
  AssignmentStatement,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  MethodDeclaration,
  ProgramDeclaration,
  ReferenceKind,
  RefAssignStatement,
  Statement,
  TypeReference,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";

export interface SharedReferenceLibraryField {
  type: string;
  referenceKind?: ReferenceKind;
  arrayDimensions?: readonly unknown[];
  elementTypeName?: string;
}

export interface SharedReferenceLibrary {
  fieldType?(
    fbName: string,
    fieldName: string,
  ): SharedReferenceLibraryField | undefined;
  methodsOf?(fbName: string): readonly MethodDeclaration[] | undefined;
  extendsOf?(fbName: string): string | undefined;
  isFB?(name: string): boolean;
}

export interface SharedReferenceAnalysis {
  /** Every reference is lock-capable (a library's chunks). */
  all: boolean;
  /** Scope key -> upper-case reference paths that may bind a shared global. */
  paths: ReadonlyMap<string, ReadonlySet<string>>;
  /** Callable scope key -> its enclosing POU scope keys. */
  parents: ReadonlyMap<string, readonly string[]>;
  /** Scope key -> names declared in that callable (shadows enclosing ones). */
  locals: ReadonlyMap<string, ReadonlySet<string>>;
  /** Scope key -> names declared VAR_EXTERNAL in that callable. */
  externals: ReadonlyMap<string, ReadonlySet<string>>;
  /** Method/property scope key -> the POU scope its `THIS` names. */
  selfScopes: ReadonlyMap<string, string>;
}

export const GLOBAL_REFERENCE_SCOPE = "GLOBAL";

export function programReferenceScope(name: string): string {
  return `PROGRAM:${name.toUpperCase()}`;
}

export function programMethodReferenceScope(
  name: string,
  method: string,
): string {
  return `${programReferenceScope(name)}.${method.toUpperCase()}`;
}

export function fbReferenceScope(name: string): string {
  return `FB:${name.toUpperCase()}`;
}

export function fbMethodReferenceScope(name: string, method: string): string {
  return `${fbReferenceScope(name)}.${method.toUpperCase()}`;
}

export function propertyReferenceScope(
  ownerScope: string,
  prop: string,
  access: "GET" | "SET",
): string {
  return `${ownerScope}.@${prop.toUpperCase()}:${access}`;
}

export function functionReferenceScope(name: string): string {
  return `FUNCTION:${name.toUpperCase()}`;
}

type PathToken =
  | { kind: "field"; name: string }
  | { kind: "subscript" }
  | { kind: "deref" };

function accessTokens(v: VariableExpression): PathToken[] {
  const steps = v.accessChain ?? [
    ...(v.subscripts.length > 0
      ? [{ kind: "subscript" as const, indices: v.subscripts }]
      : []),
    ...v.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ...(v.isDereference ? [{ kind: "dereference" as const }] : []),
  ];
  const tokens: PathToken[] = [];
  for (const step of steps) {
    if (step.kind === "field") {
      tokens.push({ kind: "field", name: step.name.toUpperCase() });
    } else if (step.kind === "subscript") {
      tokens.push({ kind: "subscript" });
    } else {
      tokens.push({ kind: "deref" });
    }
  }
  return tokens;
}

function tokenPath(tokens: readonly PathToken[]): string | undefined {
  const parts: string[] = [];
  for (const token of tokens) {
    if (token.kind === "field") {
      if (/^\d+$/.test(token.name)) return undefined;
      parts.push(token.name);
    } else if (token.kind === "subscript") {
      parts.push("*");
    } else {
      parts.push("^");
    }
  }
  return parts.length > 0 ? parts.join(".") : undefined;
}

/** `THIS`/`SUPER` drop the root; fields join with `.`, subscripts `*`, deref `^`. */
export function sharedReferencePath(expr: Expression): string | undefined {
  if (expr.kind !== "VariableExpression") return undefined;
  const v = expr;
  const upper = v.name.toUpperCase();
  const root = upper === "THIS" || upper === "SUPER" ? undefined : upper;
  const rest = tokenPath(accessTokens(v));
  if (root === undefined) return rest;
  return rest === undefined ? root : `${root}.${rest}`;
}

function partMatches(a: string, b: string): boolean {
  return a === "*" || b === "*" || a === b;
}

/** True when `sharedPath` is `queryPath` or a component-wise prefix of it. */
export function sharedPathCovers(
  sharedPath: string,
  queryPath: string,
): boolean {
  const shared = sharedPath.split(".");
  const query = queryPath.split(".");
  if (shared.length > query.length) return false;
  return shared.every((p, i) => partMatches(p, query[i]!));
}

/** True when any path in `paths` covers `queryPath`. */
export function sharedPathsContain(
  paths: ReadonlySet<string>,
  queryPath: string,
): boolean {
  for (const path of paths) {
    if (sharedPathCovers(path, queryPath)) return true;
  }
  return false;
}

type ResolvedType =
  | { kind: "fb"; name: string }
  | { kind: "interface"; name: string }
  | { kind: "struct"; name: string }
  | { kind: "program"; name: string }
  | { kind: "array"; element: ResolvedType }
  | { kind: "pointer"; target: ResolvedType; autoDeref: boolean }
  | { kind: "other"; name?: string };

function resolveTypeRef(
  ast: CompilationUnit,
  type: TypeReference,
  seen: Set<string> = new Set(),
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  const kind = type.referenceKind ?? "none";
  if (kind === "pointer_to" || kind === "ref_to" || kind === "reference_to") {
    const targetRef: TypeReference = {
      ...type,
      referenceKind: "none",
      isReference: false,
    };
    const target = resolveTypeRef(ast, targetRef, seen, library);
    return target === undefined
      ? undefined
      : { kind: "pointer", target, autoDeref: kind !== "pointer_to" };
  }
  if (
    type.arrayDimensions !== undefined &&
    type.elementTypeName !== undefined
  ) {
    const element = resolveTypeByName(ast, type.elementTypeName, seen, library);
    return element === undefined ? undefined : { kind: "array", element };
  }
  return resolveTypeByName(ast, type.name, seen, library);
}

function resolveTypeByName(
  ast: CompilationUnit,
  name: string,
  seen: Set<string>,
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  const upper = name.toUpperCase();
  if (seen.has(upper)) return undefined;
  seen.add(upper);
  const td = typeNamed(ast, upper);
  if (td !== undefined) {
    if (td.definition.kind === "TypeReference") {
      return resolveTypeRef(ast, td.definition, seen, library);
    }
    if (td.definition.kind === "StructDefinition") {
      return { kind: "struct", name: upper };
    }
    if (td.definition.kind === "ArrayDefinition") {
      const element = resolveTypeRef(
        ast,
        td.definition.elementType,
        seen,
        library,
      );
      return element === undefined ? undefined : { kind: "array", element };
    }
    return { kind: "other", name: upper };
  }
  if (blockNamed(ast, upper) !== undefined) {
    return { kind: "fb", name: upper };
  }
  if (
    ast.interfaces.some(
      (i) =>
        i.name.toUpperCase() === upper ||
        i.aliases?.some((alias) => alias.toUpperCase() === upper) === true,
    )
  ) {
    return { kind: "interface", name: upper };
  }
  if (declarationNamed(ast.programs, upper) !== undefined) {
    return { kind: "program", name: upper };
  }
  if (library?.isFB?.(upper) === true) return { kind: "fb", name: upper };
  return { kind: "other", name: upper };
}

function resolveLibraryField(
  ast: CompilationUnit,
  field: SharedReferenceLibraryField,
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  const baseRef: TypeReference = {
    kind: "TypeReference",
    name: field.type,
    isReference:
      field.referenceKind !== undefined && field.referenceKind !== "none",
    referenceKind: field.referenceKind ?? "none",
    sourceSpan: {
      file: "",
      startLine: 0,
      startCol: 0,
      endLine: 0,
      endCol: 0,
    },
  };
  if (field.arrayDimensions !== undefined) {
    baseRef.arrayDimensions = field.arrayDimensions as NonNullable<
      TypeReference["arrayDimensions"]
    >;
  }
  if (field.elementTypeName !== undefined) {
    baseRef.elementTypeName = field.elementTypeName;
  }
  return resolveTypeRef(ast, baseRef, new Set(), library);
}

function unwrapAuto(type: ResolvedType | undefined): ResolvedType | undefined {
  let current = type;
  while (current?.kind === "pointer" && current.autoDeref) {
    current = current.target;
  }
  return current;
}

function fbChain(
  ast: CompilationUnit,
  name: string,
): FunctionBlockDeclaration[] {
  const chain: FunctionBlockDeclaration[] = [];
  const seen = new Set<string>();
  let current: string | undefined = name.toUpperCase();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const fb = blockNamed(ast, current);
    if (fb === undefined) break;
    chain.push(fb);
    current = fb.extends?.toUpperCase();
  }
  return chain;
}

function findMethod(
  ast: CompilationUnit,
  fbName: string,
  methodName: string,
  library?: SharedReferenceLibrary,
): { method: MethodDeclaration; owner: string } | undefined {
  const upper = methodName.toUpperCase();
  for (const fb of fbChain(ast, fbName)) {
    const method = declarationNamed(fb.methods, upper);
    if (method !== undefined) {
      return { method, owner: fb.name.toUpperCase() };
    }
  }
  let current: string | undefined = fbName.toUpperCase();
  const seen = new Set<string>();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const method = library
      ?.methodsOf?.(current)
      ?.find((m) => m.name.toUpperCase() === upper);
    if (method !== undefined) return { method, owner: current };
    current = library?.extendsOf?.(current)?.toUpperCase();
  }
  return undefined;
}

function structFieldType(
  ast: CompilationUnit,
  structName: string,
  fieldUpper: string,
  seen: Set<string> = new Set(),
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  if (seen.has(structName)) return undefined;
  seen.add(structName);
  const td = typeNamed(ast, structName);
  if (td === undefined || td.definition.kind !== "StructDefinition") {
    return undefined;
  }
  for (const field of td.definition.fields) {
    if (field.names.some((n) => n.toUpperCase() === fieldUpper)) {
      return resolveTypeRef(ast, field.type, new Set(), library);
    }
  }
  if (td.extends !== undefined) {
    const base = resolveTypeByName(ast, td.extends.name, new Set(), library);
    if (base?.kind === "struct") {
      return structFieldType(ast, base.name, fieldUpper, seen, library);
    }
  }
  return undefined;
}

function fbMemberType(
  ast: CompilationUnit,
  fbName: string,
  fieldUpper: string,
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  for (const fb of fbChain(ast, fbName)) {
    for (const block of fb.varBlocks) {
      for (const decl of block.declarations) {
        if (decl.names.some((n) => n.toUpperCase() === fieldUpper)) {
          return resolveTypeRef(ast, decl.type, new Set(), library);
        }
      }
    }
  }
  const field = library?.fieldType?.(fbName, fieldUpper);
  return field === undefined
    ? undefined
    : resolveLibraryField(ast, field, library);
}

function programMemberType(
  ast: CompilationUnit,
  programName: string,
  fieldUpper: string,
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  const program = declarationNamed(ast.programs, programName);
  if (program === undefined) return undefined;
  for (const block of program.varBlocks) {
    for (const decl of block.declarations) {
      if (decl.names.some((n) => n.toUpperCase() === fieldUpper)) {
        return resolveTypeRef(ast, decl.type, new Set(), library);
      }
    }
  }
  return undefined;
}

function memberType(
  ast: CompilationUnit,
  current: ResolvedType,
  fieldUpper: string,
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  if (current.kind === "pointer") {
    return current.autoDeref
      ? memberType(ast, current.target, fieldUpper, library)
      : undefined;
  }
  if (current.kind === "fb") {
    return fbMemberType(ast, current.name, fieldUpper, library);
  }
  if (current.kind === "struct") {
    return structFieldType(ast, current.name, fieldUpper, new Set(), library);
  }
  if (current.kind === "program") {
    return programMemberType(ast, current.name, fieldUpper, library);
  }
  return undefined;
}

function subscribeType(
  current: ResolvedType | undefined,
): ResolvedType | undefined {
  const type = unwrapAuto(current);
  return type?.kind === "array" ? type.element : undefined;
}

function derefType(
  current: ResolvedType | undefined,
): ResolvedType | undefined {
  return current?.kind === "pointer" ? current.target : undefined;
}

interface ScopeState {
  key: string;
  paths: Set<string>;
  varTypes: Map<string, TypeReference>;
  locals: Set<string>;
  externals: Set<string>;
  bodies: Statement[];
  blocks: VarBlock[];
  parentKeys: string[];
  owner: ScopeOwner;
  selfKey: string;
}

interface ScopeOwner {
  fbName?: string;
  programName?: string;
  functionName?: string;
}

interface CallableTarget {
  scope: string;
  inputNames: string[];
  inputRefs: boolean[];
}

interface CallableInput {
  name: string;
  isRef: boolean;
  /** A VAR_IN_OUT: the callee binds the caller's own variable. */
  inOut: boolean;
}

interface CallableInfo {
  inputs: CallableInput[];
  targets: CallableTarget[];
}

function singleTargetCallable(
  scope: string,
  inputs: CallableInput[],
): CallableInfo {
  return {
    inputs,
    targets: [
      {
        scope,
        inputNames: inputs.map((i) => i.name),
        inputRefs: inputs.map((i) => i.isRef),
      },
    ],
  };
}

function aliasReferenceKind(
  ast: CompilationUnit,
  name: string,
): string | undefined {
  let upper = name.toUpperCase();
  for (let depth = 0; depth < 32; depth++) {
    const def = typeNamed(ast, upper)?.definition;
    if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
      return undefined;
    }
    if ((def.referenceKind ?? "none") !== "none") return def.referenceKind;
    upper = def.name.toUpperCase();
  }
  return undefined;
}

function isReferenceTo(ast: CompilationUnit, type: TypeReference): boolean {
  if (type.arrayDimensions !== undefined) return false;
  return (
    type.referenceKind === "reference_to" ||
    ((type.referenceKind ?? "none") === "none" &&
      aliasReferenceKind(ast, type.name) === "reference_to")
  );
}

function inputDecls(
  ast: CompilationUnit,
  blocks: readonly VarBlock[],
): CallableInput[] {
  const inputs: CallableInput[] = [];
  for (const block of blocks) {
    if (block.blockType !== "VAR_INPUT" && block.blockType !== "VAR_IN_OUT") {
      continue;
    }
    for (const decl of block.declarations) {
      const isRef = isReferenceTo(ast, decl.type);
      for (const name of decl.names) {
        inputs.push({
          name: name.toUpperCase(),
          isRef,
          inOut: block.blockType === "VAR_IN_OUT",
        });
      }
    }
  }
  return inputs;
}

function fbInputs(ast: CompilationUnit, fbName: string): CallableInput[] {
  const seen = new Set<string>();
  const result: CallableInput[] = [];
  for (const fb of fbChain(ast, fbName)) {
    for (const input of inputDecls(ast, fb.varBlocks)) {
      if (seen.has(input.name)) continue;
      seen.add(input.name);
      result.push(input);
    }
  }
  return result;
}

function addVarTypes(scope: ScopeState, blocks: readonly VarBlock[]): void {
  for (const block of blocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        const upper = name.toUpperCase();
        scope.varTypes.set(upper, decl.type);
        scope.locals.add(upper);
        if (block.blockType === "VAR_EXTERNAL") scope.externals.add(upper);
      }
    }
  }
}

function declarationScope(
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  nameUpper: string,
): ScopeState | undefined {
  const visited = new Set<string>();
  let key: string | undefined = scopeKey;
  while (key !== undefined && !visited.has(key)) {
    visited.add(key);
    const scope = scopes.get(key);
    if (scope === undefined) return undefined;
    if (scope.locals.has(nameUpper)) return scope;
    key = scope.parentKeys[0];
  }
  return undefined;
}

function resolveVarScope(
  ast: CompilationUnit,
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  nameUpper: string,
  library?: SharedReferenceLibrary,
): { key: string; type: ResolvedType } | undefined {
  const visited = new Set<string>();
  let key: string | undefined = scopeKey;
  let classKey: string | undefined;
  while (key !== undefined && !visited.has(key)) {
    visited.add(key);
    const scope = scopes.get(key);
    if (scope !== undefined) {
      if (
        classKey === undefined &&
        key.startsWith("FB:") &&
        !key.includes(".")
      ) {
        classKey = key;
      }
      if (scope.locals.has(nameUpper)) {
        const ref = scope.varTypes.get(nameUpper);
        const type =
          ref === undefined
            ? undefined
            : resolveTypeRef(ast, ref, new Set(), library);
        return type === undefined ? undefined : { key, type };
      }
      const parents = scope.parentKeys;
      key = parents.length > 0 ? parents[0] : undefined;
    } else {
      key = undefined;
    }
  }
  if (classKey !== undefined && library?.fieldType !== undefined) {
    const field = library.fieldType(classKey.slice("FB:".length), nameUpper);
    if (field !== undefined) {
      const type = resolveLibraryField(ast, field, library);
      if (type !== undefined) return { key: classKey, type };
    }
  }
  const global = scopes.get(GLOBAL_REFERENCE_SCOPE);
  const ref = global?.varTypes.get(nameUpper);
  if (global !== undefined && ref !== undefined) {
    const type = resolveTypeRef(ast, ref, new Set(), library);
    return type === undefined
      ? undefined
      : { key: GLOBAL_REFERENCE_SCOPE, type };
  }
  return undefined;
}

function resolveSelfType(
  ast: CompilationUnit,
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  superFlag: boolean,
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  const scope = scopes.get(scopeKey);
  const owner = scope?.owner;
  if (owner?.fbName !== undefined) {
    let name = owner.fbName.toUpperCase();
    if (superFlag) {
      const fb = blockNamed(ast, name);
      if (fb?.extends === undefined) return undefined;
      name = fb.extends.toUpperCase();
    }
    const resolved = resolveTypeByName(ast, name, new Set(), library);
    return resolved ?? { kind: "fb", name };
  }
  if (owner?.programName !== undefined) {
    return { kind: "program", name: owner.programName.toUpperCase() };
  }
  return undefined;
}

function methodReturnType(
  ast: CompilationUnit,
  receiver: ResolvedType | undefined,
  methodName: string,
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  const type = unwrapAuto(receiver);
  if (type?.kind === "fb") {
    const found = findMethod(ast, type.name, methodName, library);
    return found?.method.returnType === undefined
      ? undefined
      : resolveTypeRef(ast, found.method.returnType, new Set(), library);
  }
  if (type?.kind === "interface") {
    const method = interfaceMethod(ast, type.name, methodName);
    return method?.returnType === undefined
      ? undefined
      : resolveTypeRef(ast, method.returnType, new Set(), library);
  }
  if (type?.kind === "program") {
    const program = declarationNamed(ast.programs, type.name);
    const method = declarationNamed(program?.methods, methodName.toUpperCase());
    return method?.returnType === undefined
      ? undefined
      : resolveTypeRef(ast, method.returnType, new Set(), library);
  }
  return undefined;
}

function resolveExprType(
  ast: CompilationUnit,
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  expr: Expression,
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  if (expr.kind === "ParenthesizedExpression") {
    return resolveExprType(ast, scopes, scopeKey, expr.expression, library);
  }
  if (expr.kind === "CallResultAccessExpression") {
    let current = resolveExprType(ast, scopes, scopeKey, expr.call, library);
    for (const step of expr.accessChain) {
      if (current === undefined) return undefined;
      if (step.kind === "field") {
        current = memberType(ast, current, step.name.toUpperCase(), library);
      } else if (step.kind === "subscript") {
        current = subscribeType(current);
      } else {
        return undefined;
      }
    }
    return current;
  }
  if (expr.kind === "FunctionCallExpression") {
    const name = expr.functionName;
    if (name.includes(".")) {
      const dot = name.lastIndexOf(".");
      const receiver = resolveDottedType(
        ast,
        scopes,
        scopeKey,
        name.slice(0, dot),
        library,
      );
      return methodReturnType(ast, receiver, name.slice(dot + 1), library);
    }
    const upper = name.toUpperCase();
    const fn = declarationNamed(ast.functions, upper);
    if (fn !== undefined) {
      return fn.returnType === undefined
        ? undefined
        : resolveTypeRef(ast, fn.returnType, new Set(), library);
    }
    const owner = scopes.get(scopeKey)?.owner;
    if (owner?.fbName !== undefined) {
      const found = findMethod(ast, owner.fbName, upper, library);
      return found?.method.returnType === undefined
        ? undefined
        : resolveTypeRef(ast, found.method.returnType, new Set(), library);
    }
    if (owner?.programName !== undefined) {
      const program = declarationNamed(
        ast.programs,
        owner.programName.toUpperCase(),
      );
      const method = declarationNamed(program?.methods, upper);
      return method?.returnType === undefined
        ? undefined
        : resolveTypeRef(ast, method.returnType, new Set(), library);
    }
    return undefined;
  }
  if (expr.kind === "MethodCallExpression") {
    const receiver = resolveExprType(
      ast,
      scopes,
      scopeKey,
      expr.object,
      library,
    );
    return methodReturnType(ast, receiver, expr.methodName, library);
  }
  if (expr.kind !== "VariableExpression") return undefined;
  const v = expr;
  const upper = v.name.toUpperCase();
  let current: ResolvedType | undefined;
  if (upper === "THIS" || upper === "SUPER") {
    current = resolveSelfType(
      ast,
      scopes,
      scopeKey,
      upper === "SUPER",
      library,
    );
  } else {
    current = resolveVarScope(ast, scopes, scopeKey, upper, library)?.type;
    if (current === undefined) {
      current = resolveTypeByName(ast, upper, new Set(), library);
      if (current?.kind !== "program") current = undefined;
    }
  }
  if (current === undefined) return undefined;
  for (const token of accessTokens(v)) {
    if (token.kind === "deref") {
      current = derefType(current);
    } else if (token.kind === "subscript") {
      current = subscribeType(current);
    } else {
      if (/^\d+$/.test(token.name)) return undefined;
      current = memberType(ast, current, token.name, library);
    }
    if (current === undefined) return undefined;
  }
  return current;
}

function resolveDottedType(
  ast: CompilationUnit,
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  path: string,
  library?: SharedReferenceLibrary,
): ResolvedType | undefined {
  const parts = path.split(".").filter((p) => p !== "");
  if (parts.length === 0) return undefined;
  const root = parts[0]!.toUpperCase();
  let current: ResolvedType | undefined;
  if (root === "THIS" || root === "SUPER") {
    current = resolveSelfType(ast, scopes, scopeKey, root === "SUPER", library);
  } else {
    current = resolveVarScope(ast, scopes, scopeKey, root, library)?.type;
    if (current === undefined) {
      const named = resolveTypeByName(ast, root, new Set(), library);
      if (named?.kind === "program") current = named;
    }
  }
  for (const part of parts.slice(1)) {
    if (current === undefined) return undefined;
    current = memberType(ast, current, part.toUpperCase(), library);
  }
  return current;
}

function interfaceMethod(
  ast: CompilationUnit,
  ifaceName: string,
  methodName: string,
  seen: Set<string> = new Set(),
): MethodDeclaration | undefined {
  const upper = ifaceName.toUpperCase();
  if (seen.has(upper)) return undefined;
  seen.add(upper);
  const iface = ast.interfaces.find(
    (i) =>
      i.name.toUpperCase() === upper ||
      i.aliases?.some((alias) => alias.toUpperCase() === upper) === true,
  );
  if (iface === undefined) return undefined;
  const method = declarationNamed(iface.methods, methodName.toUpperCase());
  if (method !== undefined) return method;
  for (const base of iface.extends ?? []) {
    const inherited = interfaceMethod(ast, base, methodName, seen);
    if (inherited !== undefined) return inherited;
  }
  return undefined;
}

function interfaceExtends(
  ast: CompilationUnit,
  child: string,
  target: string,
  seen: Set<string> = new Set(),
): boolean {
  const iface = ast.interfaces.find(
    (i) =>
      i.name.toUpperCase() === child.toUpperCase() ||
      i.aliases?.some(
        (alias) => alias.toUpperCase() === child.toUpperCase(),
      ) === true,
  );
  const targetIface = ast.interfaces.find(
    (i) =>
      i.name.toUpperCase() === target.toUpperCase() ||
      i.aliases?.some(
        (alias) => alias.toUpperCase() === target.toUpperCase(),
      ) === true,
  );
  const upper = (iface?.name ?? child).toUpperCase();
  const targetName = (targetIface?.name ?? target).toUpperCase();
  if (upper === targetName) return true;
  if (seen.has(upper)) return false;
  seen.add(upper);
  if (iface === undefined) return false;
  return (iface.extends ?? []).some((base) =>
    interfaceExtends(ast, base, targetName, seen),
  );
}

function fbImplementsInterface(
  ast: CompilationUnit,
  fbName: string,
  ifaceName: string,
): boolean {
  for (const fb of fbChain(ast, fbName)) {
    if (
      (fb.implements ?? []).some((name) =>
        interfaceExtends(ast, name, ifaceName),
      )
    ) {
      return true;
    }
  }
  return false;
}

function callableForMethodType(
  ast: CompilationUnit,
  type: ResolvedType | undefined,
  methodName: string,
  library?: SharedReferenceLibrary,
): CallableInfo | undefined {
  const receiver = unwrapAuto(type);
  if (receiver?.kind === "fb") {
    const found = findMethod(ast, receiver.name, methodName, library);
    if (found === undefined) return undefined;
    return singleTargetCallable(
      fbMethodReferenceScope(found.owner, found.method.name),
      inputDecls(ast, found.method.varBlocks),
    );
  }
  if (receiver?.kind === "interface") {
    const method = interfaceMethod(ast, receiver.name, methodName);
    if (method === undefined) return undefined;
    const interfaceInputs = inputDecls(ast, method.varBlocks);
    const targets: CallableTarget[] = [];
    for (const fb of ast.functionBlocks) {
      if (!fbImplementsInterface(ast, fb.name, receiver.name)) continue;
      const found = findMethod(ast, fb.name, methodName);
      if (found === undefined) continue;
      const concreteInputs = inputDecls(ast, found.method.varBlocks);
      targets.push({
        scope: fbMethodReferenceScope(found.owner, found.method.name),
        inputNames: interfaceInputs.map(
          (input, i) => concreteInputs[i]?.name ?? input.name,
        ),
        inputRefs: interfaceInputs.map(
          (input, i) => concreteInputs[i]?.isRef ?? input.isRef,
        ),
      });
    }
    if (targets.length === 0) return undefined;
    return { inputs: interfaceInputs, targets };
  }
  if (receiver?.kind === "program") {
    const program = declarationNamed(ast.programs, receiver.name);
    const method = declarationNamed(program?.methods, methodName.toUpperCase());
    if (program === undefined || method === undefined) return undefined;
    return singleTargetCallable(
      programMethodReferenceScope(program.name, method.name),
      inputDecls(ast, method.varBlocks),
    );
  }
  return undefined;
}

function callableForFunctionCall(
  ast: CompilationUnit,
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  call: Extract<Expression, { kind: "FunctionCallExpression" }>,
  library?: SharedReferenceLibrary,
): CallableInfo | undefined {
  const name = call.functionName;
  if (call.instance !== undefined) {
    const instanceType = resolveExprType(
      ast,
      scopes,
      scopeKey,
      call.instance,
      library,
    );
    const fb = unwrapAuto(instanceType);
    return fb?.kind === "fb"
      ? singleTargetCallable(fbReferenceScope(fb.name), fbInputs(ast, fb.name))
      : undefined;
  }
  if (name.includes(".")) {
    const dot = name.lastIndexOf(".");
    const receiverPath = name.slice(0, dot);
    const methodName = name.slice(dot + 1);
    const receiverType = resolveDottedType(
      ast,
      scopes,
      scopeKey,
      receiverPath,
      library,
    );
    const method = callableForMethodType(
      ast,
      receiverType,
      methodName,
      library,
    );
    if (method !== undefined) return method;
    const instanceType = resolveDottedType(
      ast,
      scopes,
      scopeKey,
      name,
      library,
    );
    const fb = unwrapAuto(instanceType);
    return fb?.kind === "fb"
      ? singleTargetCallable(fbReferenceScope(fb.name), fbInputs(ast, fb.name))
      : undefined;
  }
  const upper = name.toUpperCase();
  const fn = declarationNamed(ast.functions, upper);
  if (fn !== undefined) {
    return singleTargetCallable(
      functionReferenceScope(fn.name),
      inputDecls(ast, fn.varBlocks),
    );
  }
  const varType = resolveVarScope(ast, scopes, scopeKey, upper, library)?.type;
  const fbVar = unwrapAuto(varType);
  if (fbVar?.kind === "fb") {
    return singleTargetCallable(
      fbReferenceScope(fbVar.name),
      fbInputs(ast, fbVar.name),
    );
  }
  const owner = scopes.get(scopeKey)?.owner;
  if (owner?.fbName !== undefined) {
    const found = findMethod(ast, owner.fbName, upper, library);
    if (found !== undefined) {
      return singleTargetCallable(
        fbMethodReferenceScope(found.owner, found.method.name),
        inputDecls(ast, found.method.varBlocks),
      );
    }
  }
  if (owner?.programName !== undefined) {
    const program = declarationNamed(
      ast.programs,
      owner.programName.toUpperCase(),
    );
    const method = declarationNamed(program?.methods, upper);
    if (program !== undefined && method !== undefined) {
      return singleTargetCallable(
        programMethodReferenceScope(program.name, method.name),
        inputDecls(ast, method.varBlocks),
      );
    }
  }
  return undefined;
}

function bindArguments(
  info: CallableInfo,
  args: readonly Argument[],
): Array<{ input: CallableInput; value: Expression }> {
  const named = new Set<string>();
  for (const arg of args) {
    if (arg.name !== undefined) {
      const upper = arg.name.toUpperCase();
      if (upper !== "EN" && upper !== "ENO") named.add(upper);
    }
  }
  const free = info.inputs.filter((i) => !named.has(i.name));
  const bound: Array<{
    input: CallableInput;
    value: Expression;
  }> = [];
  let position = 0;
  for (const arg of args) {
    if (arg.isOutput) continue;
    const argName = arg.name?.toUpperCase();
    if (argName === "EN" || argName === "ENO") continue;
    const input =
      argName !== undefined
        ? info.inputs.find((i) => i.name === argName)
        : free[position++];
    if (input === undefined) continue;
    bound.push({ input, value: arg.value });
  }
  return bound;
}

function addPath(
  scopes: Map<string, ScopeState>,
  key: string,
  path: string,
  changed: { value: boolean },
): void {
  const scope = scopes.get(key);
  if (scope === undefined) return;
  if (scope.paths.has(path)) return;
  scope.paths.add(path);
  changed.value = true;
}

function addFbChainPath(
  ast: CompilationUnit,
  scopes: Map<string, ScopeState>,
  fbName: string,
  path: string,
  changed: { value: boolean },
): void {
  for (const fb of fbChain(ast, fbName)) {
    addPath(scopes, fbReferenceScope(fb.name), path, changed);
  }
}

function addFbSuffixes(
  ast: CompilationUnit,
  scopes: Map<string, ScopeState>,
  startType: ResolvedType | undefined,
  tokens: readonly PathToken[],
  changed: { value: boolean },
  library?: SharedReferenceLibrary,
): void {
  let current = startType;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (
      token.kind === "field" &&
      current?.kind === "pointer" &&
      current.autoDeref
    ) {
      current = current.target;
    }
    if (current?.kind === "fb" && token.kind === "field") {
      const suffix = tokenPath(tokens.slice(i));
      if (suffix !== undefined) {
        addFbChainPath(ast, scopes, current.name, suffix, changed);
      }
    }
    if (token.kind === "deref") {
      current = derefType(current);
    } else if (token.kind === "subscript") {
      current = subscribeType(current);
    } else if (/^\d+$/.test(token.name)) {
      return;
    } else {
      current =
        current === undefined
          ? undefined
          : memberType(ast, current, token.name, library);
    }
  }
}

/**
 * `tokens` cut before the first field named twice (`n.next.next.r`): the
 * shorter path covers it, and a cyclic structure gives finitely many paths.
 */
function withoutRepeats(tokens: readonly PathToken[]): PathToken[] {
  const seen = new Set<string>();
  const end = tokens.findIndex((t) => {
    if (t.kind !== "field") return false;
    if (seen.has(t.name)) return true;
    seen.add(t.name);
    return false;
  });
  return tokens.slice(0, end < 0 ? tokens.length : end);
}

/** The steps of a path suffix (see tokenPath). */
function suffixTokens(suffix: string): PathToken[] {
  return suffix
    .split(".")
    .map((part) =>
      part === "*"
        ? { kind: "subscript" }
        : part === "^"
          ? { kind: "deref" }
          : { kind: "field", name: part },
    );
}

/**
 * The references inside `from` that may bind a shared global are ones of
 * `to` as well: `to` is a copy of it, or names the same variable.
 */
function shareMembers(
  ast: CompilationUnit,
  scopes: Map<string, ScopeState>,
  scopeKey: string,
  from: Expression,
  to: Expression,
  changed: { value: boolean },
  library?: SharedReferenceLibrary,
): void {
  if (from.kind === "ParenthesizedExpression") from = from.expression;
  if (from.kind !== "VariableExpression") return;
  const path = sharedReferencePath(from);
  if (path === undefined) return;
  const root = from.name.toUpperCase();
  const visible = visiblePathsForRoot(
    scopes,
    scopeKey,
    path.split(".")[0]!,
    root === "THIS" || root === "SUPER",
  );
  for (const suffix of memberSuffixes(visible, path)) {
    addBoundTarget(
      ast,
      scopes,
      scopeKey,
      to,
      changed,
      library,
      suffixTokens(suffix),
    );
  }
}

function addBoundTarget(
  ast: CompilationUnit,
  scopes: Map<string, ScopeState>,
  scopeKey: string,
  target: Expression,
  changed: { value: boolean },
  library?: SharedReferenceLibrary,
  /** Steps from `target` on to the reference that is bound. */
  suffix: readonly PathToken[] = [],
): void {
  if (target.kind !== "VariableExpression") return;
  const tokens =
    suffix.length === 0
      ? accessTokens(target)
      : withoutRepeats([...accessTokens(target), ...suffix]);
  const upper = target.name.toUpperCase();
  if (upper === "THIS" || upper === "SUPER") {
    const selfKey = scopes.get(scopeKey)?.selfKey ?? scopeKey;
    const selfType = resolveSelfType(
      ast,
      scopes,
      scopeKey,
      upper === "SUPER",
      library,
    );
    const path = tokenPath(tokens);
    if (path !== undefined) addPath(scopes, selfKey, path, changed);
    addFbSuffixes(ast, scopes, selfType, tokens, changed, library);
    return;
  }
  const resolved = resolveVarScope(ast, scopes, scopeKey, upper, library);
  if (resolved === undefined) return;
  const rootPath = tokenPath(tokens);
  const fullPath = rootPath === undefined ? upper : `${upper}.${rootPath}`;
  addPath(scopes, resolved.key, fullPath, changed);
  const scope = scopes.get(resolved.key);
  // A VAR_EXTERNAL names one variable in every POU that declares it
  if (scope?.externals.has(upper) === true) {
    addPath(scopes, GLOBAL_REFERENCE_SCOPE, fullPath, changed);
  }
  if (
    scope !== undefined &&
    scope.key.startsWith("FB:") &&
    !scope.key.includes(".")
  ) {
    addFbChainPath(
      ast,
      scopes,
      scope.key.slice("FB:".length),
      fullPath,
      changed,
    );
  }
  addFbSuffixes(ast, scopes, resolved.type, tokens, changed, library);
}

function sourceMayBindShared(
  expr: Expression,
  scopeKey: string,
  scopes: ReadonlyMap<string, ScopeState>,
  configNames: ReadonlySet<string>,
): boolean {
  if (expr.kind === "RefExpression") {
    return sourceMayBindShared(expr.operand, scopeKey, scopes, configNames);
  }
  if (expr.kind === "ParenthesizedExpression") {
    return sourceMayBindShared(expr.expression, scopeKey, scopes, configNames);
  }
  if (expr.kind !== "VariableExpression") return false;
  const v = expr;
  if (v.isDereference) return false;
  const root = v.name.toUpperCase();
  if (root !== "THIS" && root !== "SUPER" && configNames.has(root)) {
    const decl = declarationScope(scopes, scopeKey, root);
    if (
      decl === undefined ||
      decl.key === GLOBAL_REFERENCE_SCOPE ||
      decl.externals.has(root)
    ) {
      return true;
    }
  }
  const path = sharedReferencePath(v);
  if (path === undefined) return false;
  return scopePathsMayBind(
    scopes,
    scopeKey,
    path,
    root === "THIS" || root === "SUPER",
  );
}

function visibleScopeKeys(
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  root: string,
  selfFlag: boolean,
): string[] {
  let key: string | undefined = scopeKey;
  if (selfFlag) {
    key = scopes.get(key)?.selfKey ?? key;
  }
  const chain: string[] = [];
  const visited = new Set<string>();
  while (key !== undefined && !visited.has(key)) {
    visited.add(key);
    chain.push(key);
    const scope = scopes.get(key);
    if (scope === undefined) break;
    if (scope.locals.has(root) && !scope.externals.has(root)) return chain;
    key = scope.parentKeys[0];
  }
  if (!chain.includes(GLOBAL_REFERENCE_SCOPE)) {
    chain.push(GLOBAL_REFERENCE_SCOPE);
  }
  return chain;
}

function scopePathsMayBind(
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  path: string,
  selfFlag: boolean,
): boolean {
  const root = path.split(".")[0]!;
  return visibleScopeKeys(scopes, scopeKey, root, selfFlag).some((key) => {
    const scope = scopes.get(key);
    return scope !== undefined && sharedPathsContain(scope.paths, path);
  });
}

function visiblePathsForRoot(
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  root: string,
  selfFlag: boolean,
): ReadonlySet<string> {
  const collected = new Set<string>();
  for (const key of visibleScopeKeys(scopes, scopeKey, root, selfFlag)) {
    const scope = scopes.get(key);
    if (scope === undefined) continue;
    for (const path of scope.paths) collected.add(path);
  }
  return collected;
}

function memberSuffixes(paths: ReadonlySet<string>, argPath: string): string[] {
  const argParts = argPath.split(".");
  const suffixes: string[] = [];
  for (const path of paths) {
    if (path === argPath || !sharedPathCovers(argPath, path)) continue;
    const suffix = path.split(".").slice(argParts.length).join(".");
    if (suffix !== "") suffixes.push(suffix);
  }
  return suffixes;
}

function collectInitRefs(
  ast: CompilationUnit,
  scopes: Map<string, ScopeState>,
  scopeKey: string,
  rootName: string,
  rootType: ResolvedType | undefined,
  value: Expression,
  tokens: PathToken[],
  configNames: ReadonlySet<string>,
  changed: { value: boolean },
  library?: SharedReferenceLibrary,
): void {
  if (value.kind === "RefExpression") {
    if (!sourceMayBindShared(value.operand, scopeKey, scopes, configNames)) {
      return;
    }
    const suffix = tokenPath(tokens);
    const fullPath = suffix === undefined ? rootName : `${rootName}.${suffix}`;
    addPath(scopes, scopeKey, fullPath, changed);
    addFbSuffixes(ast, scopes, rootType, tokens, changed, library);
    return;
  }
  if (value.kind === "StructInitializerExpression") {
    for (const element of value.elements) {
      collectInitRefs(
        ast,
        scopes,
        scopeKey,
        rootName,
        rootType,
        element.value,
        [...tokens, { kind: "field", name: element.name.toUpperCase() }],
        configNames,
        changed,
        library,
      );
    }
    return;
  }
  if (value.kind === "ArrayLiteralExpression") {
    for (const element of value.elements) {
      collectInitRefs(
        ast,
        scopes,
        scopeKey,
        rootName,
        rootType,
        element,
        [...tokens, { kind: "subscript" }],
        configNames,
        changed,
        library,
      );
    }
  }
}

function callNodes(stmt: Statement, visit: (node: ASTNode) => void): void {
  walkAST(stmt, (node) => {
    if (
      node.kind === "RefAssignStatement" ||
      node.kind === "AssignmentStatement" ||
      node.kind === "FunctionCallExpression" ||
      node.kind === "MethodCallExpression"
    ) {
      visit(node);
    }
    return undefined;
  });
}

function walkCalls(node: ASTNode, visit: (node: ASTNode) => void): void {
  walkAST(node, (child) => {
    if (
      child.kind === "FunctionCallExpression" ||
      child.kind === "MethodCallExpression"
    ) {
      visit(child);
    }
    return undefined;
  });
}

function processCallNode(
  ast: CompilationUnit,
  scopes: Map<string, ScopeState>,
  scopeKey: string,
  configNames: ReadonlySet<string>,
  node: ASTNode,
  changed: { value: boolean },
  library?: SharedReferenceLibrary,
): void {
  if (node.kind === "FunctionCallExpression") {
    const call = node as Extract<
      Expression,
      { kind: "FunctionCallExpression" }
    >;
    const info = callableForFunctionCall(ast, scopes, scopeKey, call, library);
    if (info === undefined) return;
    propagateCallArguments(
      ast,
      scopes,
      scopeKey,
      configNames,
      info,
      call.arguments,
      changed,
      library,
    );
    return;
  }
  if (node.kind === "MethodCallExpression") {
    const call = node as Extract<Expression, { kind: "MethodCallExpression" }>;
    const receiver = resolveExprType(
      ast,
      scopes,
      scopeKey,
      call.object,
      library,
    );
    const info = callableForMethodType(ast, receiver, call.methodName, library);
    if (info === undefined) return;
    propagateCallArguments(
      ast,
      scopes,
      scopeKey,
      configNames,
      info,
      call.arguments,
      changed,
      library,
    );
  }
}

/**
 * Analyze the unit: which reference paths can bind a shared CONFIGURATION
 * global, directly, from another shared reference, or through a call input.
 */
export function analyzeSharedReferences(
  ast: CompilationUnit,
  library?: SharedReferenceLibrary,
): SharedReferenceAnalysis {
  const configNames = new Set<string>();
  for (const config of ast.configurations) {
    for (const block of config.varBlocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) configNames.add(name.toUpperCase());
      }
    }
  }
  const scopes = new Map<string, ScopeState>();
  const makeScope = (
    key: string,
    blocks: readonly VarBlock[],
    bodies: Statement[],
    owner: ScopeOwner,
    parentKeys: string[],
    selfKey: string = key,
  ): ScopeState => {
    const existing = scopes.get(key);
    const scope =
      existing ??
      ({
        key,
        paths: new Set<string>(),
        varTypes: new Map<string, TypeReference>(),
        locals: new Set<string>(),
        externals: new Set<string>(),
        bodies: [],
        blocks: [],
        parentKeys,
        owner,
        selfKey,
      } satisfies ScopeState);
    if (existing === undefined) scopes.set(key, scope);
    scope.owner = owner;
    scope.parentKeys = parentKeys;
    scope.selfKey = selfKey;
    for (const block of blocks) {
      scope.blocks.push(block);
      addVarTypes(scope, [block]);
    }
    scope.bodies.push(...bodies);
    return scope;
  };

  for (const program of ast.programs) {
    makeProgramScopes(ast, program, makeScope);
  }
  for (const fb of ast.functionBlocks) {
    makeFbScopes(ast, fb, makeScope);
  }
  for (const fn of ast.functions) {
    makeScope(
      functionReferenceScope(fn.name),
      fn.varBlocks,
      [...fn.body],
      { functionName: fn.name },
      [],
    );
  }
  const globalBlocks = [
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ];
  if (globalBlocks.length > 0) {
    makeScope(GLOBAL_REFERENCE_SCOPE, globalBlocks, [], {}, []);
  }
  for (const action of ast.actions) {
    if (action.owner === undefined) continue;
    const ownerUpper = action.owner.toUpperCase();
    const programKey = programReferenceScope(ownerUpper);
    const fbKey = fbReferenceScope(ownerUpper);
    if (scopes.has(programKey)) {
      scopes.get(programKey)!.bodies.push(...action.body);
    } else if (scopes.has(fbKey)) {
      scopes.get(fbKey)!.bodies.push(...action.body);
    }
  }

  const changed = { value: true };
  for (let pass = 0; pass < 128 && changed.value; pass++) {
    changed.value = false;
    for (const [key, scope] of scopes) {
      for (const block of scope.blocks) {
        for (const decl of block.declarations) {
          const rootType = resolveTypeRef(ast, decl.type, new Set(), library);
          if (decl.initialValue !== undefined) {
            for (const name of decl.names) {
              collectInitRefs(
                ast,
                scopes,
                key,
                name.toUpperCase(),
                rootType,
                decl.initialValue,
                [],
                configNames,
                changed,
                library,
              );
              if (!isReferenceTo(ast, decl.type)) continue;
              // `lr : REFERENCE TO T REF= gs`: one variable by two names
              const init = decl.initialValue;
              const source =
                init.kind === "RefExpression" ? init.operand : init;
              const own: VariableExpression = {
                kind: "VariableExpression",
                name,
                subscripts: [],
                fieldAccess: [],
                isDereference: false,
                sourceSpan: decl.sourceSpan,
              };
              shareMembers(ast, scopes, key, source, own, changed, library);
              shareMembers(ast, scopes, key, own, source, changed, library);
            }
            walkCalls(decl.initialValue, (node) =>
              processCallNode(
                ast,
                scopes,
                key,
                configNames,
                node,
                changed,
                library,
              ),
            );
          }
          if (decl.fbInitArguments === undefined) continue;
          let initType = unwrapAuto(rootType);
          while (initType?.kind === "array") initType = initType.element;
          if (initType?.kind === "fb") {
            const initMethod = findMethod(
              ast,
              initType.name,
              "FB_init",
              library,
            );
            if (initMethod !== undefined) {
              propagateCallArguments(
                ast,
                scopes,
                key,
                configNames,
                singleTargetCallable(
                  fbMethodReferenceScope(
                    initMethod.owner,
                    initMethod.method.name,
                  ),
                  inputDecls(ast, initMethod.method.varBlocks),
                ),
                decl.fbInitArguments,
                changed,
                library,
              );
            }
          }
          for (const arg of decl.fbInitArguments) {
            walkCalls(arg.value, (node) =>
              processCallNode(
                ast,
                scopes,
                key,
                configNames,
                node,
                changed,
                library,
              ),
            );
          }
        }
      }
      for (const body of scope.bodies) {
        callNodes(body, (node) => {
          if (node.kind === "RefAssignStatement") {
            const stmt = node as RefAssignStatement;
            if (sourceMayBindShared(stmt.source, key, scopes, configNames)) {
              addBoundTarget(ast, scopes, key, stmt.target, changed, library);
            }
            const { source, target } = stmt;
            shareMembers(ast, scopes, key, source, target, changed, library);
            shareMembers(ast, scopes, key, target, source, changed, library);
            return;
          }
          if (node.kind === "AssignmentStatement") {
            const stmt = node as AssignmentStatement;
            const { value, target } = stmt;
            if (value.kind !== "RefExpression") {
              shareMembers(ast, scopes, key, value, target, changed, library);
              return;
            }
            const { operand } = value;
            shareMembers(ast, scopes, key, operand, target, changed, library);
            shareMembers(ast, scopes, key, target, operand, changed, library);
            if (sourceMayBindShared(operand, key, scopes, configNames)) {
              addBoundTarget(ast, scopes, key, stmt.target, changed, library);
            }
            return;
          }
          processCallNode(
            ast,
            scopes,
            key,
            configNames,
            node,
            changed,
            library,
          );
        });
      }
    }
  }
  const paths = new Map<string, ReadonlySet<string>>();
  const parents = new Map<string, readonly string[]>();
  const locals = new Map<string, ReadonlySet<string>>();
  const externals = new Map<string, ReadonlySet<string>>();
  const selfScopes = new Map<string, string>();
  for (const [key, scope] of scopes) {
    paths.set(key, scope.paths);
    parents.set(key, scope.parentKeys);
    locals.set(key, scope.locals);
    externals.set(key, scope.externals);
    selfScopes.set(key, scope.selfKey);
  }
  return { all: false, paths, parents, locals, externals, selfScopes };
}

function propagateCallArguments(
  ast: CompilationUnit,
  scopes: Map<string, ScopeState>,
  scopeKey: string,
  configNames: ReadonlySet<string>,
  info: CallableInfo,
  args: readonly Argument[],
  changed: { value: boolean },
  library?: SharedReferenceLibrary,
): void {
  for (const { input, value } of bindArguments(info, args)) {
    const index = info.inputs.indexOf(input);
    const shared = sourceMayBindShared(value, scopeKey, scopes, configNames);
    for (const target of info.targets) {
      const name = target.inputNames[index] ?? input.name;
      const isRef = target.inputRefs[index] ?? input.isRef;
      if (isRef && shared) addPath(scopes, target.scope, name, changed);
    }
    let base = value;
    while (base.kind === "ParenthesizedExpression") {
      base = base.expression;
    }
    if (base.kind !== "VariableExpression") continue;
    const argPath = sharedReferencePath(base);
    if (argPath === undefined) continue;
    const root = argPath.split(".")[0]!;
    const selfFlag =
      base.name.toUpperCase() === "THIS" || base.name.toUpperCase() === "SUPER";
    const visible = visiblePathsForRoot(scopes, scopeKey, root, selfFlag);
    for (const suffix of memberSuffixes(visible, argPath)) {
      for (const target of info.targets) {
        const name = target.inputNames[index] ?? input.name;
        addPath(scopes, target.scope, `${name}.${suffix}`, changed);
      }
    }
    // What the callee binds inside the caller's variable
    for (const target of info.targets) {
      if (!input.inOut && target.inputRefs[index] !== true) continue;
      const name = target.inputNames[index] ?? input.name;
      const paths = scopes.get(target.scope)?.paths ?? new Set<string>();
      const suffixes = memberSuffixes(paths, name).map(suffixTokens);
      if (input.inOut && input.isRef && paths.has(name)) suffixes.push([]);
      for (const suffix of suffixes) {
        addBoundTarget(ast, scopes, scopeKey, base, changed, library, suffix);
      }
    }
  }
}

function makeProgramScopes(
  ast: CompilationUnit,
  program: ProgramDeclaration,
  makeScope: (
    key: string,
    blocks: readonly VarBlock[],
    bodies: Statement[],
    owner: ScopeOwner,
    parentKeys: string[],
    selfKey?: string,
  ) => ScopeState,
): void {
  const key = programReferenceScope(program.name);
  const actions = [
    ...program.actions,
    ...ast.actions.filter(
      (a) => a.owner?.toUpperCase() === program.name.toUpperCase(),
    ),
  ];
  makeScope(
    key,
    program.varBlocks,
    [...program.body, ...actions.flatMap((a) => a.body)],
    { programName: program.name },
    [],
  );
  for (const method of program.methods) {
    makeScope(
      programMethodReferenceScope(program.name, method.name),
      method.varBlocks,
      [...method.body],
      { programName: program.name },
      [key],
      key,
    );
  }
}

function makeFbScopes(
  ast: CompilationUnit,
  fb: FunctionBlockDeclaration,
  makeScope: (
    key: string,
    blocks: readonly VarBlock[],
    bodies: Statement[],
    owner: ScopeOwner,
    parentKeys: string[],
    selfKey?: string,
  ) => ScopeState,
): void {
  const key = fbReferenceScope(fb.name);
  const baseKey =
    fb.extends !== undefined &&
    blockNamed(ast, fb.extends.toUpperCase()) !== undefined
      ? fbReferenceScope(fb.extends)
      : undefined;
  const actions = [
    ...fb.actions,
    ...ast.actions.filter(
      (a) => a.owner?.toUpperCase() === fb.name.toUpperCase(),
    ),
  ];
  makeScope(
    key,
    fb.varBlocks,
    [...fb.body, ...actions.flatMap((a) => a.body)],
    { fbName: fb.name },
    baseKey === undefined ? [] : [baseKey],
  );
  for (const method of fb.methods) {
    makeScope(
      fbMethodReferenceScope(fb.name, method.name),
      method.varBlocks,
      [...method.body],
      { fbName: fb.name },
      [key],
      key,
    );
  }
  for (const property of fb.properties) {
    if (property.getter !== undefined) {
      const getterKey = propertyReferenceScope(key, property.name, "GET");
      makeScope(
        getterKey,
        property.getterVarBlocks ?? [],
        [...property.getter],
        { fbName: fb.name },
        [key],
        key,
      );
    }
    if (property.setter !== undefined) {
      const setterKey = propertyReferenceScope(key, property.name, "SET");
      makeScope(
        setterKey,
        property.setterVarBlocks ?? [],
        [...property.setter],
        { fbName: fb.name },
        [key],
        key,
      );
    }
  }
}

function analysisVisibleChain(
  analysis: SharedReferenceAnalysis,
  start: string,
  root: string,
): string[] {
  const chain: string[] = [];
  const visited = new Set<string>();
  let key: string | undefined = start;
  while (key !== undefined && !visited.has(key)) {
    visited.add(key);
    chain.push(key);
    const locals = analysis.locals.get(key);
    const externals = analysis.externals.get(key);
    if (locals?.has(root) === true && externals?.has(root) !== true) {
      return chain;
    }
    key = analysis.parents.get(key)?.[0];
  }
  if (!chain.includes(GLOBAL_REFERENCE_SCOPE)) {
    chain.push(GLOBAL_REFERENCE_SCOPE);
  }
  return chain;
}

/** Whether any scope path under a POU key may bind a shared global. */
export function sharedReferenceScopeHasPaths(
  analysis: SharedReferenceAnalysis,
  scopeKey: string,
): boolean {
  if (analysis.all) return true;
  const visit = (key: string, seen: Set<string>): boolean => {
    if (seen.has(key)) return false;
    seen.add(key);
    if ((analysis.paths.get(key)?.size ?? 0) > 0) return true;
    return (analysis.parents.get(key) ?? []).some((p) => visit(p, seen));
  };
  if (visit(scopeKey, new Set())) return true;
  return (analysis.paths.get(GLOBAL_REFERENCE_SCOPE)?.size ?? 0) > 0;
}

/** Whether any scope of the unit has a path that may bind a shared global. */
export function sharedReferencesExist(
  analysis: SharedReferenceAnalysis,
): boolean {
  if (analysis.all) return true;
  return [...analysis.paths.values()].some((paths) => paths.size > 0);
}

/** Whether `path` in `scopeKey` may bind a shared global. */
export function sharedReferencePathMayBind(
  analysis: SharedReferenceAnalysis,
  path: string,
  scopeKey: string,
  selfFlag = false,
): boolean {
  if (analysis.all) return true;
  const root = path.split(".")[0]!;
  const start = selfFlag
    ? (analysis.selfScopes.get(scopeKey) ?? scopeKey)
    : scopeKey;
  return analysisVisibleChain(analysis, start, root).some((key) => {
    const paths = analysis.paths.get(key);
    return paths !== undefined && sharedPathsContain(paths, path);
  });
}

/** Whether a longer shared path starts with `prefix` in `scopeKey`. */
export function sharedReferencePathMayLeadTo(
  analysis: SharedReferenceAnalysis,
  prefix: string,
  scopeKey: string,
  selfFlag = false,
): boolean {
  if (analysis.all) return true;
  const root = prefix.split(".")[0]!;
  const start = selfFlag
    ? (analysis.selfScopes.get(scopeKey) ?? scopeKey)
    : scopeKey;
  for (const key of analysisVisibleChain(analysis, start, root)) {
    const paths = analysis.paths.get(key);
    if (paths === undefined) continue;
    for (const path of paths) {
      if (path !== prefix && sharedPathCovers(prefix, path)) return true;
    }
  }
  return false;
}
