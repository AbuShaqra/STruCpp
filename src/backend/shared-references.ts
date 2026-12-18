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
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";

export interface SharedReferenceAnalysis {
  /** Every reference is lock-capable (a library's chunks). */
  all: boolean;
  /** Callable scope key -> upper-case paths that may bind a shared global. */
  paths: ReadonlyMap<string, ReadonlySet<string>>;
}

export const GLOBAL_REFERENCE_SCOPE = "GLOBAL";

export function programReferenceScope(name: string): string {
  return `PROGRAM:${name.toUpperCase()}`;
}

export function fbReferenceScope(name: string): string {
  return `FB:${name.toUpperCase()}`;
}

export function functionReferenceScope(name: string): string {
  return `FUNCTION:${name.toUpperCase()}`;
}

/** `THIS`/`SUPER` drop the root; fields join with `.`, subscripts become `*`. */
export function sharedReferencePath(expr: Expression): string | undefined {
  if (expr.kind !== "VariableExpression") return undefined;
  const v = expr;
  const upper = v.name.toUpperCase();
  const parts: string[] = upper === "THIS" || upper === "SUPER" ? [] : [upper];
  const steps = v.accessChain ?? [
    ...(v.subscripts.length > 0
      ? [{ kind: "subscript" as const, indices: v.subscripts }]
      : []),
    ...v.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ...(v.isDereference ? [{ kind: "dereference" as const }] : []),
  ];
  for (const step of steps) {
    if (step.kind === "field") {
      if (/^\d+$/.test(step.name)) return undefined;
      parts.push(step.name.toUpperCase());
    } else if (step.kind === "subscript") {
      parts.push("*");
    } else {
      return undefined;
    }
  }
  return parts.length > 0 ? parts.join(".") : undefined;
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
    if (block.blockType !== "VAR_INPUT") continue;
    for (const decl of block.declarations) {
      const isRef = isReferenceTo(ast, decl.type);
      for (const name of decl.names) {
        inputs.push({ name: name.toUpperCase(), isRef });
      }
    }
  }
  return inputs;
}

function resolveAliasType(ast: CompilationUnit, name: string): string {
  let upper = name.toUpperCase();
  for (let depth = 0; depth < 32; depth++) {
    const def = ast.types.find(
      (t) => t.name.toUpperCase() === upper,
    )?.definition;
    if (
      def?.kind === "TypeReference" &&
      (def.referenceKind ?? "none") === "none" &&
      def.arrayDimensions === undefined
    ) {
      upper = def.name.toUpperCase();
      continue;
    }
    return upper;
  }
  return upper;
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
): MethodDeclaration | undefined {
  const upper = methodName.toUpperCase();
  for (const fb of fbChain(ast, fbName)) {
    const method = fb.methods.find((m) => m.name.toUpperCase() === upper);
    if (method !== undefined) return method;
  }
  return undefined;
}

interface ScopeState {
  key: string;
  paths: Set<string>;
  varTypes: Map<string, string>;
  bodies: Statement[];
  blocks: VarBlock[];
}

interface CallableInfo {
  targetScope: string;
  inputs: Array<{ name: string; isRef: boolean }>;
}

interface ScopeOwner {
  fbName?: string;
  programName?: string;
  functionName?: string;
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
      const type = decl.type.name.toUpperCase();
      for (const name of decl.names) {
        scope.varTypes.set(name.toUpperCase(), type);
      }
    }
  }
}

function resolveCallable(
  ast: CompilationUnit,
  scopes: ReadonlyMap<string, ScopeState>,
  fbExtends: ReadonlyMap<string, string>,
  scopeKey: string,
  owner: ScopeOwner,
  functionName: string,
): CallableInfo | undefined {
  const dot = functionName.lastIndexOf(".");
  if (dot >= 0) {
    const receiver = functionName.slice(0, dot).toUpperCase();
    const methodName = functionName.slice(dot + 1).toUpperCase();
    let receiverType: string | undefined;
    if (receiver === "THIS") {
      receiverType = owner.fbName?.toUpperCase();
    } else if (receiver === "SUPER") {
      const fb = owner.fbName?.toUpperCase();
      receiverType = fb === undefined ? undefined : fbExtends.get(fb);
    } else {
      receiverType = varTypeOf(ast, scopes, fbExtends, scopeKey, receiver);
    }
    if (receiverType === undefined) return undefined;
    const sourceFb = ast.functionBlocks.find(
      (f) => f.name.toUpperCase() === receiverType,
    );
    if (sourceFb !== undefined) {
      const method = findMethod(ast, receiverType, methodName);
      if (method === undefined) return undefined;
      return {
        targetScope: fbReferenceScope(receiverType),
        inputs: inputDecls(ast, method.varBlocks),
      };
    }
    const program = ast.programs.find(
      (p) => p.name.toUpperCase() === receiverType,
    );
    if (program !== undefined) {
      const method = program.methods.find(
        (m) => m.name.toUpperCase() === methodName,
      );
      if (method === undefined) return undefined;
      return {
        targetScope: programReferenceScope(program.name),
        inputs: inputDecls(ast, method.varBlocks),
      };
    }
    return undefined;
  }
  const upper = functionName.toUpperCase();
  const fn = ast.functions.find((f) => f.name.toUpperCase() === upper);
  if (fn !== undefined) {
    return {
      targetScope: functionReferenceScope(fn.name),
      inputs: inputDecls(ast, fn.varBlocks),
    };
  }
  const fbType = varTypeOf(ast, scopes, fbExtends, scopeKey, upper);
  if (
    fbType !== undefined &&
    ast.functionBlocks.some((f) => f.name.toUpperCase() === fbType)
  ) {
    return {
      targetScope: fbReferenceScope(fbType),
      inputs: fbInputs(ast, fbType),
    };
  }
  if (owner.fbName !== undefined) {
    const method = findMethod(ast, owner.fbName, upper);
    if (method !== undefined) {
      return {
        targetScope: fbReferenceScope(owner.fbName),
        inputs: inputDecls(ast, method.varBlocks),
      };
    }
  }
  return undefined;
}

function varTypeOf(
  ast: CompilationUnit,
  scopes: ReadonlyMap<string, ScopeState>,
  fbExtends: ReadonlyMap<string, string>,
  scopeKey: string,
  nameUpper: string,
): string | undefined {
  const direct = scopes.get(scopeKey)?.varTypes.get(nameUpper);
  if (direct !== undefined) return resolveAliasType(ast, direct);
  if (!scopeKey.startsWith("FB:")) {
    if (scopeKey.startsWith("PROGRAM:")) {
      const program = scopeKey.slice("PROGRAM:".length);
      const methodScopes = scopes.get(scopeKey);
      void methodScopes;
      for (const key of scopes.keys()) {
        if (key.startsWith(`PROGRAM:${program}`) && key !== scopeKey) {
          const value = scopes.get(key)?.varTypes.get(nameUpper);
          if (value !== undefined) return resolveAliasType(ast, value);
        }
      }
    }
    return undefined;
  }
  let fb = scopeKey.slice("FB:".length);
  const seen = new Set<string>();
  while (!seen.has(fb)) {
    seen.add(fb);
    const base = fbExtends.get(fb);
    if (base === undefined) return undefined;
    const value = scopes.get(fbReferenceScope(base))?.varTypes.get(nameUpper);
    if (value !== undefined) return resolveAliasType(ast, value);
    fb = base;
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

function sourceMayBindShared(
  expr: Expression,
  scopePaths: ReadonlySet<string>,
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
  return path !== undefined && sharedPathsContain(scopePaths, path);
}

function collectDeclarations(
  scope: ScopeState,
  blocks: readonly VarBlock[],
): void {
  for (const block of blocks) scope.blocks.push(block);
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

/** A bound reference target in `scopeKey`, and an FB member's class scope. */
function addBoundTarget(
  ast: CompilationUnit,
  scopes: Map<string, ScopeState>,
  fbExtends: ReadonlyMap<string, string>,
  scopeKey: string,
  target: Expression,
  changed: { value: boolean },
): void {
  const targetPath = sharedReferencePath(target);
  if (targetPath === undefined) return;
  addPath(scopes, scopeKey, targetPath, changed);
  if (target.kind !== "VariableExpression") return;
  const parts = targetPath.split(".");
  if (parts.length < 2) return;
  const root = target.name.toUpperCase();
  if (root === "THIS" || root === "SUPER") return;
  const type = varTypeOf(ast, scopes, fbExtends, scopeKey, root);
  if (
    type === undefined ||
    !ast.functionBlocks.some((f) => f.name.toUpperCase() === type)
  ) {
    return;
  }
  const suffix = parts.slice(1).join(".");
  for (const fb of fbChain(ast, type)) {
    addPath(scopes, fbReferenceScope(fb.name), suffix, changed);
  }
}

/** Paths under `argPath` in `paths`, with `argPath` replaced by `inputName`. */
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
  const fbExtends = new Map<string, string>();
  const owners = new Map<string, ScopeOwner>();
  const makeScope = (
    key: string,
    blocks: readonly VarBlock[],
    bodies: Statement[],
    owner: ScopeOwner,
  ): ScopeState => {
    const existing = scopes.get(key);
    const scope =
      existing ??
      ({
        key,
        paths: new Set<string>(),
        varTypes: new Map<string, string>(),
        bodies: [],
        blocks: [],
      } satisfies ScopeState);
    if (existing === undefined) scopes.set(key, scope);
    for (const block of blocks) collectDeclarations(scope, [block]);
    for (const block of blocks) addVarTypes(scope, [block]);
    scope.bodies.push(...bodies);
    owners.set(key, owner);
    return scope;
  };

  for (const program of ast.programs) {
    makeProgramScope(program, makeScope);
  }
  for (const fb of ast.functionBlocks) {
    if (fb.extends !== undefined) {
      fbExtends.set(fb.name.toUpperCase(), fb.extends.toUpperCase());
    }
    makeFbScope(ast, fb, makeScope);
  }
  for (const fn of ast.functions) {
    const key = functionReferenceScope(fn.name);
    makeScope(key, fn.varBlocks, [...fn.body], { functionName: fn.name });
  }
  const globalBlocks = [
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ];
  if (globalBlocks.length > 0) {
    makeScope(GLOBAL_REFERENCE_SCOPE, globalBlocks, [], {});
  }
  // Actions lowered outside their POU owner's list belong to that POU.
  for (const action of ast.actions) {
    if (action.owner === undefined) continue;
    const ownerUpper = action.owner.toUpperCase();
    for (const [key, scopeOwner] of owners) {
      if (
        (scopeOwner.fbName?.toUpperCase() === ownerUpper ||
          scopeOwner.programName?.toUpperCase() === ownerUpper) &&
        !key.includes(".")
      ) {
        scopes.get(key)?.bodies.push(...action.body);
      }
    }
  }

  const changed = { value: true };
  for (let pass = 0; pass < 128 && changed.value; pass++) {
    changed.value = false;
    for (const [key, scope] of scopes) {
      const owner = owners.get(key) ?? {};
      for (const block of scope.blocks) {
        for (const decl of block.declarations) {
          if (
            !isReferenceTo(ast, decl.type) ||
            decl.initialValue?.kind !== "RefExpression"
          ) {
            continue;
          }
          if (
            sourceMayBindShared(
              decl.initialValue.operand,
              scope.paths,
              configNames,
            )
          ) {
            for (const name of decl.names) {
              addPath(scopes, key, name.toUpperCase(), changed);
            }
          }
        }
      }
      for (const body of scope.bodies) {
        callNodes(body, (node) => {
          if (node.kind === "RefAssignStatement") {
            const stmt = node as RefAssignStatement;
            if (sourceMayBindShared(stmt.source, scope.paths, configNames)) {
              addBoundTarget(ast, scopes, fbExtends, key, stmt.target, changed);
            }
            return;
          }
          if (node.kind === "AssignmentStatement") {
            const stmt = node as AssignmentStatement;
            if (stmt.value.kind !== "RefExpression") return;
            const operand = (stmt.value as { operand: Expression }).operand;
            if (!sourceMayBindShared(operand, scope.paths, configNames)) {
              return;
            }
            addBoundTarget(ast, scopes, fbExtends, key, stmt.target, changed);
            return;
          }
          if (node.kind === "FunctionCallExpression") {
            const call = node as Extract<
              Expression,
              { kind: "FunctionCallExpression" }
            >;
            const info = resolveCallable(
              ast,
              scopes,
              fbExtends,
              key,
              owner,
              call.functionName,
            );
            if (info === undefined) return;
            for (const { input, value } of bindArguments(
              info,
              call.arguments,
            )) {
              if (
                input.isRef &&
                sourceMayBindShared(value, scope.paths, configNames)
              ) {
                addPath(scopes, info.targetScope, input.name, changed);
              }
              if (value.kind === "VariableExpression") {
                const argPath = sharedReferencePath(value);
                if (argPath === undefined) continue;
                for (const suffix of memberSuffixes(scope.paths, argPath)) {
                  addPath(
                    scopes,
                    info.targetScope,
                    `${input.name}.${suffix}`,
                    changed,
                  );
                }
              }
            }
            return;
          }
          if (node.kind === "MethodCallExpression") {
            const call = node as Extract<
              Expression,
              { kind: "MethodCallExpression" }
            >;
            const object = call.object;
            if (object.kind !== "VariableExpression") return;
            const info = resolveCallable(
              ast,
              scopes,
              fbExtends,
              key,
              owner,
              `${object.name}.${call.methodName}`,
            );
            if (info === undefined) return;
            for (const { input, value } of bindArguments(
              info,
              call.arguments,
            )) {
              if (
                input.isRef &&
                sourceMayBindShared(value, scope.paths, configNames)
              ) {
                addPath(scopes, info.targetScope, input.name, changed);
              }
              if (value.kind === "VariableExpression") {
                const argPath = sharedReferencePath(value);
                if (argPath === undefined) continue;
                for (const suffix of memberSuffixes(scope.paths, argPath)) {
                  addPath(
                    scopes,
                    info.targetScope,
                    `${input.name}.${suffix}`,
                    changed,
                  );
                }
              }
            }
          }
        });
      }
    }
    for (const [fbName, baseName] of fbExtends) {
      const base = scopes.get(fbReferenceScope(baseName));
      if (base === undefined) continue;
      for (const path of base.paths) {
        addPath(scopes, fbReferenceScope(fbName), path, changed);
      }
    }
  }
  const paths = new Map<string, ReadonlySet<string>>();
  for (const [key, scope] of scopes) paths.set(key, scope.paths);
  return { all: false, paths };
}

function makeProgramScope(
  program: ProgramDeclaration,
  makeScope: (
    key: string,
    blocks: readonly VarBlock[],
    bodies: Statement[],
    owner: ScopeOwner,
  ) => ScopeState,
): void {
  const key = programReferenceScope(program.name);
  const methodBlocks = program.methods.flatMap((m) => m.varBlocks);
  makeScope(
    key,
    [...program.varBlocks, ...methodBlocks],
    [...program.body, ...program.methods.flatMap((m) => m.body)],
    { programName: program.name },
  );
}

function makeFbScope(
  ast: CompilationUnit,
  fb: FunctionBlockDeclaration,
  makeScope: (
    key: string,
    blocks: readonly VarBlock[],
    bodies: Statement[],
    owner: ScopeOwner,
  ) => ScopeState,
): void {
  const key = fbReferenceScope(fb.name);
  const baseBlocks = fbChain(ast, fb.name)
    .slice(1)
    .flatMap((base) => base.varBlocks);
  const methodBlocks = fb.methods.flatMap((m) => m.varBlocks);
  const propertyBlocks = fb.properties.flatMap((p) => [
    ...(p.getterVarBlocks ?? []),
    ...(p.setterVarBlocks ?? []),
  ]);
  const bodies: Statement[] = [
    ...fb.body,
    ...fb.methods.flatMap((m) => m.body),
    ...fb.properties.flatMap((p) => [...(p.getter ?? []), ...(p.setter ?? [])]),
    ...fb.actions.flatMap((a) => a.body),
  ];
  const localActions = ast.actions.filter(
    (a) => a.owner?.toUpperCase() === fb.name.toUpperCase(),
  );
  bodies.push(...localActions.flatMap((a) => a.body));
  makeScope(
    key,
    [...fb.varBlocks, ...baseBlocks, ...methodBlocks, ...propertyBlocks],
    bodies,
    { fbName: fb.name },
  );
}
