// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Which REFERENCE TO variables, members and inputs a compilation unit can
 * actually bind into a shared CONFIGURATION global, per callable scope.
 */
import type {
  ASTNode,
  Argument,
  AssignmentStatement,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  MethodDeclaration,
  ProgramDeclaration,
  RefAssignStatement,
  Statement,
  TypeReference,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";

export interface SharedReferenceAnalysis {
  /** Every reference is lock-capable (a library's chunks). */
  all: boolean;
  /** Scope key -> upper-case reference paths that may bind a shared global. */
  paths: ReadonlyMap<string, ReadonlySet<string>>;
  /** Callable scope key -> its enclosing POU scope keys. */
  parents: ReadonlyMap<string, readonly string[]>;
  /** Scope key -> names declared in that callable (shadows enclosing ones). */
  locals: ReadonlyMap<string, ReadonlySet<string>>;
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
  | { kind: "struct"; name: string }
  | { kind: "program"; name: string }
  | { kind: "array"; element: ResolvedType }
  | { kind: "pointer"; target: ResolvedType; autoDeref: boolean }
  | { kind: "other"; name?: string };

function resolveTypeRef(
  ast: CompilationUnit,
  type: TypeReference,
  seen: Set<string> = new Set(),
): ResolvedType | undefined {
  const kind = type.referenceKind ?? "none";
  if (kind === "pointer_to" || kind === "ref_to" || kind === "reference_to") {
    const targetRef: TypeReference = {
      ...type,
      referenceKind: "none",
      isReference: false,
    };
    const target = resolveTypeRef(ast, targetRef, seen);
    return target === undefined
      ? undefined
      : { kind: "pointer", target, autoDeref: kind !== "pointer_to" };
  }
  if (
    type.arrayDimensions !== undefined &&
    type.elementTypeName !== undefined
  ) {
    const element = resolveTypeByName(ast, type.elementTypeName, seen);
    return element === undefined ? undefined : { kind: "array", element };
  }
  return resolveTypeByName(ast, type.name, seen);
}

function resolveTypeByName(
  ast: CompilationUnit,
  name: string,
  seen: Set<string>,
): ResolvedType | undefined {
  const upper = name.toUpperCase();
  if (seen.has(upper)) return undefined;
  seen.add(upper);
  const td = ast.types.find((t) => t.name.toUpperCase() === upper);
  if (td !== undefined) {
    if (td.definition.kind === "TypeReference") {
      return resolveTypeRef(ast, td.definition, seen);
    }
    if (td.definition.kind === "StructDefinition") {
      return { kind: "struct", name: upper };
    }
    if (td.definition.kind === "ArrayDefinition") {
      const element = resolveTypeRef(ast, td.definition.elementType, seen);
      return element === undefined ? undefined : { kind: "array", element };
    }
    return { kind: "other", name: upper };
  }
  if (ast.functionBlocks.some((f) => f.name.toUpperCase() === upper)) {
    return { kind: "fb", name: upper };
  }
  if (ast.programs.some((p) => p.name.toUpperCase() === upper)) {
    return { kind: "program", name: upper };
  }
  return { kind: "other", name: upper };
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
    const fb = ast.functionBlocks.find((f) => f.name.toUpperCase() === current);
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
): { method: MethodDeclaration; owner: string } | undefined {
  const upper = methodName.toUpperCase();
  for (const fb of fbChain(ast, fbName)) {
    const method = fb.methods.find((m) => m.name.toUpperCase() === upper);
    if (method !== undefined) {
      return { method, owner: fb.name.toUpperCase() };
    }
  }
  return undefined;
}

function structFieldType(
  ast: CompilationUnit,
  structName: string,
  fieldUpper: string,
  seen: Set<string> = new Set(),
): ResolvedType | undefined {
  if (seen.has(structName)) return undefined;
  seen.add(structName);
  const td = ast.types.find((t) => t.name.toUpperCase() === structName);
  if (td === undefined || td.definition.kind !== "StructDefinition") {
    return undefined;
  }
  for (const field of td.definition.fields) {
    if (field.names.some((n) => n.toUpperCase() === fieldUpper)) {
      return resolveTypeRef(ast, field.type);
    }
  }
  if (td.extends !== undefined) {
    const base = resolveTypeByName(ast, td.extends.name, new Set());
    if (base?.kind === "struct") {
      return structFieldType(ast, base.name, fieldUpper, seen);
    }
  }
  return undefined;
}

function fbMemberType(
  ast: CompilationUnit,
  fbName: string,
  fieldUpper: string,
): ResolvedType | undefined {
  for (const fb of fbChain(ast, fbName)) {
    for (const block of fb.varBlocks) {
      for (const decl of block.declarations) {
        if (decl.names.some((n) => n.toUpperCase() === fieldUpper)) {
          return resolveTypeRef(ast, decl.type);
        }
      }
    }
  }
  return undefined;
}

function programMemberType(
  ast: CompilationUnit,
  programName: string,
  fieldUpper: string,
): ResolvedType | undefined {
  const program = ast.programs.find(
    (p) => p.name.toUpperCase() === programName,
  );
  if (program === undefined) return undefined;
  for (const block of program.varBlocks) {
    for (const decl of block.declarations) {
      if (decl.names.some((n) => n.toUpperCase() === fieldUpper)) {
        return resolveTypeRef(ast, decl.type);
      }
    }
  }
  return undefined;
}

function memberType(
  ast: CompilationUnit,
  current: ResolvedType,
  fieldUpper: string,
): ResolvedType | undefined {
  if (current.kind === "pointer") {
    return current.autoDeref
      ? memberType(ast, current.target, fieldUpper)
      : undefined;
  }
  if (current.kind === "fb") {
    return fbMemberType(ast, current.name, fieldUpper);
  }
  if (current.kind === "struct") {
    return structFieldType(ast, current.name, fieldUpper);
  }
  if (current.kind === "program") {
    return programMemberType(ast, current.name, fieldUpper);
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

interface CallableInfo {
  targetScope: string;
  inputs: Array<{ name: string; isRef: boolean }>;
}

function aliasReferenceKind(
  ast: CompilationUnit,
  name: string,
): string | undefined {
  let upper = name.toUpperCase();
  for (let depth = 0; depth < 32; depth++) {
    const def = ast.types.find(
      (t) => t.name.toUpperCase() === upper,
    )?.definition;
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
): Array<{ name: string; isRef: boolean }> {
  const inputs: Array<{ name: string; isRef: boolean }> = [];
  for (const block of blocks) {
    if (block.blockType !== "VAR_INPUT" && block.blockType !== "VAR_IN_OUT") {
      continue;
    }
    for (const decl of block.declarations) {
      const isRef = isReferenceTo(ast, decl.type);
      if (block.blockType === "VAR_IN_OUT" && !isRef) continue;
      for (const name of decl.names) {
        inputs.push({ name: name.toUpperCase(), isRef });
      }
    }
  }
  return inputs;
}

function fbInputs(
  ast: CompilationUnit,
  fbName: string,
): Array<{ name: string; isRef: boolean }> {
  const seen = new Set<string>();
  const result: Array<{ name: string; isRef: boolean }> = [];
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
      }
    }
  }
}

function resolveVarScope(
  ast: CompilationUnit,
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  nameUpper: string,
): { key: string; type: ResolvedType } | undefined {
  const visited = new Set<string>();
  let key: string | undefined = scopeKey;
  while (key !== undefined && !visited.has(key)) {
    visited.add(key);
    const scope = scopes.get(key);
    if (scope !== undefined) {
      if (scope.locals.has(nameUpper)) {
        const ref = scope.varTypes.get(nameUpper);
        const type = ref === undefined ? undefined : resolveTypeRef(ast, ref);
        return type === undefined ? undefined : { key, type };
      }
      const parents = scope.parentKeys;
      key = parents.length > 0 ? parents[0] : undefined;
    } else {
      key = undefined;
    }
  }
  const global = scopes.get(GLOBAL_REFERENCE_SCOPE);
  const ref = global?.varTypes.get(nameUpper);
  if (global !== undefined && ref !== undefined) {
    const type = resolveTypeRef(ast, ref);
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
): ResolvedType | undefined {
  const scope = scopes.get(scopeKey);
  const owner = scope?.owner;
  if (owner?.fbName !== undefined) {
    let name = owner.fbName.toUpperCase();
    if (superFlag) {
      const fb = ast.functionBlocks.find((f) => f.name.toUpperCase() === name);
      if (fb?.extends === undefined) return undefined;
      name = fb.extends.toUpperCase();
    }
    const resolved = resolveTypeByName(ast, name, new Set());
    return resolved ?? { kind: "fb", name };
  }
  if (owner?.programName !== undefined) {
    return { kind: "program", name: owner.programName.toUpperCase() };
  }
  return undefined;
}

function resolveExprType(
  ast: CompilationUnit,
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  expr: Expression,
): ResolvedType | undefined {
  if (expr.kind !== "VariableExpression") return undefined;
  const v = expr;
  const upper = v.name.toUpperCase();
  let current: ResolvedType | undefined;
  if (upper === "THIS" || upper === "SUPER") {
    current = resolveSelfType(ast, scopes, scopeKey, upper === "SUPER");
  } else {
    current = resolveVarScope(ast, scopes, scopeKey, upper)?.type;
    if (current === undefined) {
      current = resolveTypeByName(ast, upper, new Set());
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
      current = memberType(ast, current, token.name);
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
): ResolvedType | undefined {
  const parts = path.split(".").filter((p) => p !== "");
  if (parts.length === 0) return undefined;
  const root = parts[0]!.toUpperCase();
  let current: ResolvedType | undefined;
  if (root === "THIS" || root === "SUPER") {
    current = resolveSelfType(ast, scopes, scopeKey, root === "SUPER");
  } else {
    current = resolveVarScope(ast, scopes, scopeKey, root)?.type;
    if (current === undefined) {
      const named = resolveTypeByName(ast, root, new Set());
      if (named?.kind === "program") current = named;
    }
  }
  for (const part of parts.slice(1)) {
    if (current === undefined) return undefined;
    current = memberType(ast, current, part.toUpperCase());
  }
  return current;
}

function callableForMethodType(
  ast: CompilationUnit,
  type: ResolvedType | undefined,
  methodName: string,
): CallableInfo | undefined {
  const receiver = unwrapAuto(type);
  if (receiver?.kind === "fb") {
    const found = findMethod(ast, receiver.name, methodName);
    if (found === undefined) return undefined;
    return {
      targetScope: fbMethodReferenceScope(found.owner, found.method.name),
      inputs: inputDecls(ast, found.method.varBlocks),
    };
  }
  if (receiver?.kind === "program") {
    const program = ast.programs.find(
      (p) => p.name.toUpperCase() === receiver.name,
    );
    const method = program?.methods.find(
      (m) => m.name.toUpperCase() === methodName.toUpperCase(),
    );
    if (program === undefined || method === undefined) return undefined;
    return {
      targetScope: programMethodReferenceScope(program.name, method.name),
      inputs: inputDecls(ast, method.varBlocks),
    };
  }
  return undefined;
}

function callableForFunctionCall(
  ast: CompilationUnit,
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  call: Extract<Expression, { kind: "FunctionCallExpression" }>,
): CallableInfo | undefined {
  const name = call.functionName;
  if (call.instance !== undefined) {
    const instanceType = resolveExprType(ast, scopes, scopeKey, call.instance);
    const fb = unwrapAuto(instanceType);
    return fb?.kind === "fb"
      ? {
          targetScope: fbReferenceScope(fb.name),
          inputs: fbInputs(ast, fb.name),
        }
      : undefined;
  }
  if (name.includes(".")) {
    const dot = name.lastIndexOf(".");
    const receiverPath = name.slice(0, dot);
    const methodName = name.slice(dot + 1);
    const receiverType = resolveDottedType(ast, scopes, scopeKey, receiverPath);
    const method = callableForMethodType(ast, receiverType, methodName);
    if (method !== undefined) return method;
    const instanceType = resolveDottedType(ast, scopes, scopeKey, name);
    const fb = unwrapAuto(instanceType);
    return fb?.kind === "fb"
      ? {
          targetScope: fbReferenceScope(fb.name),
          inputs: fbInputs(ast, fb.name),
        }
      : undefined;
  }
  const upper = name.toUpperCase();
  const fn = ast.functions.find((f) => f.name.toUpperCase() === upper);
  if (fn !== undefined) {
    return {
      targetScope: functionReferenceScope(fn.name),
      inputs: inputDecls(ast, fn.varBlocks),
    };
  }
  const varType = resolveVarScope(ast, scopes, scopeKey, upper)?.type;
  const fbVar = unwrapAuto(varType);
  if (fbVar?.kind === "fb") {
    return {
      targetScope: fbReferenceScope(fbVar.name),
      inputs: fbInputs(ast, fbVar.name),
    };
  }
  const owner = scopes.get(scopeKey)?.owner;
  if (owner?.fbName !== undefined) {
    const found = findMethod(ast, owner.fbName, upper);
    if (found !== undefined) {
      return {
        targetScope: fbMethodReferenceScope(found.owner, found.method.name),
        inputs: inputDecls(ast, found.method.varBlocks),
      };
    }
  }
  if (owner?.programName !== undefined) {
    const program = ast.programs.find(
      (p) => p.name.toUpperCase() === owner.programName!.toUpperCase(),
    );
    const method = program?.methods.find((m) => m.name.toUpperCase() === upper);
    if (program !== undefined && method !== undefined) {
      return {
        targetScope: programMethodReferenceScope(program.name, method.name),
        inputs: inputDecls(ast, method.varBlocks),
      };
    }
  }
  return undefined;
}

function bindArguments(
  info: CallableInfo,
  args: readonly Argument[],
): Array<{ input: { name: string; isRef: boolean }; value: Expression }> {
  const named = new Set<string>();
  for (const arg of args) {
    if (arg.name !== undefined) {
      const upper = arg.name.toUpperCase();
      if (upper !== "EN" && upper !== "ENO") named.add(upper);
    }
  }
  const free = info.inputs.filter((i) => !named.has(i.name));
  const bound: Array<{
    input: { name: string; isRef: boolean };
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
          : memberType(ast, current, token.name);
    }
  }
}

function addBoundTarget(
  ast: CompilationUnit,
  scopes: Map<string, ScopeState>,
  scopeKey: string,
  target: Expression,
  changed: { value: boolean },
): void {
  if (target.kind !== "VariableExpression") return;
  const tokens = accessTokens(target);
  const upper = target.name.toUpperCase();
  if (upper === "THIS" || upper === "SUPER") {
    const selfKey = scopes.get(scopeKey)?.selfKey ?? scopeKey;
    const selfType = resolveSelfType(ast, scopes, scopeKey, upper === "SUPER");
    const path = tokenPath(tokens);
    if (path !== undefined) addPath(scopes, selfKey, path, changed);
    addFbSuffixes(ast, scopes, selfType, tokens, changed);
    return;
  }
  const resolved = resolveVarScope(ast, scopes, scopeKey, upper);
  if (resolved === undefined) return;
  const rootPath = tokenPath(tokens);
  const fullPath = rootPath === undefined ? upper : `${upper}.${rootPath}`;
  addPath(scopes, resolved.key, fullPath, changed);
  const scope = scopes.get(resolved.key);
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
  addFbSuffixes(ast, scopes, resolved.type, tokens, changed);
}

function sourceMayBindShared(
  expr: Expression,
  scopeKey: string,
  scopes: ReadonlyMap<string, ScopeState>,
  configNames: ReadonlySet<string>,
): boolean {
  if (expr.kind !== "VariableExpression") return false;
  const v = expr;
  if (v.isDereference) return false;
  const root = v.name.toUpperCase();
  if (root !== "THIS" && root !== "SUPER" && configNames.has(root)) {
    return true;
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

function scopePathsMayBind(
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  path: string,
  selfFlag: boolean,
): boolean {
  const root = path.split(".")[0]!;
  let start = scopeKey;
  if (selfFlag) {
    start = scopes.get(scopeKey)?.selfKey ?? scopeKey;
  }
  const visited = new Set<string>();
  const visit = (key: string): boolean => {
    if (visited.has(key)) return false;
    visited.add(key);
    const scope = scopes.get(key);
    if (scope === undefined) return false;
    if (scope.locals.has(root)) {
      return sharedPathsContain(scope.paths, path);
    }
    if (sharedPathsContain(scope.paths, path)) return true;
    return scope.parentKeys.some(visit);
  };
  return visit(start);
}

function visiblePathsForRoot(
  scopes: ReadonlyMap<string, ScopeState>,
  scopeKey: string,
  root: string,
  selfFlag: boolean,
): ReadonlySet<string> {
  let key: string | undefined = scopeKey;
  if (selfFlag) {
    key = scopes.get(key)?.selfKey ?? key;
  }
  const collected = new Set<string>();
  const visited = new Set<string>();
  while (key !== undefined && !visited.has(key)) {
    visited.add(key);
    const scope = scopes.get(key);
    if (scope === undefined) break;
    for (const path of scope.paths) collected.add(path);
    if (scope.locals.has(root)) return collected;
    key = scope.parentKeys[0];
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
): void {
  if (value.kind === "RefExpression") {
    if (!sourceMayBindShared(value.operand, scopeKey, scopes, configNames)) {
      return;
    }
    const suffix = tokenPath(tokens);
    const fullPath = suffix === undefined ? rootName : `${rootName}.${suffix}`;
    addPath(scopes, scopeKey, fullPath, changed);
    addFbSuffixes(ast, scopes, rootType, tokens, changed);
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

/**
 * Analyze the unit: which reference paths can bind a shared CONFIGURATION
 * global, directly, from another shared reference, or through a call input.
 */
export function analyzeSharedReferences(
  ast: CompilationUnit,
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
          if (decl.initialValue === undefined) continue;
          const rootType = resolveTypeRef(ast, decl.type);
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
            );
          }
        }
      }
      for (const body of scope.bodies) {
        callNodes(body, (node) => {
          if (node.kind === "RefAssignStatement") {
            const stmt = node as RefAssignStatement;
            if (sourceMayBindShared(stmt.source, key, scopes, configNames)) {
              addBoundTarget(ast, scopes, key, stmt.target, changed);
            }
            return;
          }
          if (node.kind === "AssignmentStatement") {
            const stmt = node as AssignmentStatement;
            if (stmt.value.kind !== "RefExpression") return;
            if (
              sourceMayBindShared(stmt.value.operand, key, scopes, configNames)
            ) {
              addBoundTarget(ast, scopes, key, stmt.target, changed);
            }
            return;
          }
          if (node.kind === "FunctionCallExpression") {
            const call = node as Extract<
              Expression,
              { kind: "FunctionCallExpression" }
            >;
            const info = callableForFunctionCall(ast, scopes, key, call);
            if (info === undefined) return;
            propagateCallArguments(
              scopes,
              key,
              configNames,
              info,
              call.arguments,
              changed,
            );
            return;
          }
          if (node.kind === "MethodCallExpression") {
            const call = node as Extract<
              Expression,
              { kind: "MethodCallExpression" }
            >;
            const receiver = resolveExprType(ast, scopes, key, call.object);
            const info = callableForMethodType(ast, receiver, call.methodName);
            if (info === undefined) return;
            propagateCallArguments(
              scopes,
              key,
              configNames,
              info,
              call.arguments,
              changed,
            );
          }
        });
      }
    }
  }
  const paths = new Map<string, ReadonlySet<string>>();
  const parents = new Map<string, readonly string[]>();
  const locals = new Map<string, ReadonlySet<string>>();
  const selfScopes = new Map<string, string>();
  for (const [key, scope] of scopes) {
    paths.set(key, scope.paths);
    parents.set(key, scope.parentKeys);
    locals.set(key, scope.locals);
    selfScopes.set(key, scope.selfKey);
  }
  return { all: false, paths, parents, locals, selfScopes };
}

function propagateCallArguments(
  scopes: Map<string, ScopeState>,
  scopeKey: string,
  configNames: ReadonlySet<string>,
  info: CallableInfo,
  args: readonly Argument[],
  changed: { value: boolean },
): void {
  for (const { input, value } of bindArguments(info, args)) {
    if (
      input.isRef &&
      sourceMayBindShared(value, scopeKey, scopes, configNames)
    ) {
      addPath(scopes, info.targetScope, input.name, changed);
    }
    if (value.kind !== "VariableExpression") continue;
    const argPath = sharedReferencePath(value);
    if (argPath === undefined) continue;
    const root = argPath.split(".")[0]!;
    const selfFlag =
      value.name.toUpperCase() === "THIS" ||
      value.name.toUpperCase() === "SUPER";
    const visible = visiblePathsForRoot(scopes, scopeKey, root, selfFlag);
    for (const suffix of memberSuffixes(visible, argPath)) {
      addPath(scopes, info.targetScope, `${input.name}.${suffix}`, changed);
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
    ast.functionBlocks.some(
      (f) => f.name.toUpperCase() === fb.extends!.toUpperCase(),
    )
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
  return visit(scopeKey, new Set());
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
  const visited = new Set<string>();
  const visit = (key: string): boolean => {
    if (visited.has(key)) return false;
    visited.add(key);
    const paths = analysis.paths.get(key);
    const locals = analysis.locals.get(key);
    if (locals?.has(root) === true) {
      return paths !== undefined && sharedPathsContain(paths, path);
    }
    if (paths !== undefined && sharedPathsContain(paths, path)) return true;
    return (analysis.parents.get(key) ?? []).some(visit);
  };
  return visit(start);
}

/** Whether a longer shared path starts with `prefix` in `scopeKey`. */
export function sharedReferencePathMayLeadTo(
  analysis: SharedReferenceAnalysis,
  prefix: string,
  scopeKey: string,
  selfFlag = false,
): boolean {
  if (analysis.all) return true;
  const start = selfFlag
    ? (analysis.selfScopes.get(scopeKey) ?? scopeKey)
    : scopeKey;
  const visited = new Set<string>();
  const visit = (key: string): boolean => {
    if (visited.has(key)) return false;
    visited.add(key);
    const paths = analysis.paths.get(key);
    if (paths !== undefined) {
      for (const path of paths) {
        if (path !== prefix && sharedPathCovers(prefix, path)) return true;
      }
    }
    return (analysis.parents.get(key) ?? []).some(visit);
  };
  return visit(start);
}
