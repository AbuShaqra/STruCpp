// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The global stores an instance's FB_init certainly makes, and the global
 * parts a global's initial value reads directly: what the global creation
 * order (global-order.ts) needs to tell a read the FB_init provably changes.
 *
 * A path is the access to a global after its root: field names and constant
 * indices, `*` for an index that is no constant. Two paths overlap provably
 * when one is a prefix of the other with no `*` on the shared part.
 */

import type {
  AccessStep,
  Argument,
  AssignmentStatement,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  Statement,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import { exactIntegerLiteralValue } from "../literal-utils.js";

/** A global's upper-case name and the path accessed after it. */
export interface GlobalAccess {
  global: string;
  path: string[];
}

/** Calls whose argument is not read as a value. */
const NOT_READ = new Set(["ADR", "REF", "SIZEOF", "XSIZEOF", "__ISVALIDREF"]);

/** The path of `v` after its root; undefined through a dereference. */
function accessPath(v: VariableExpression): string[] | undefined {
  const steps: AccessStep[] = v.accessChain ?? [
    ...(v.subscripts.length > 0
      ? [{ kind: "subscript" as const, indices: v.subscripts }]
      : []),
    ...v.fieldAccess.map((name) => ({ kind: "field" as const, name })),
  ];
  if (v.isDereference) return undefined;
  const path: string[] = [];
  for (const step of steps) {
    if (step.kind === "dereference") return undefined;
    if (step.kind === "field") {
      path.push(`.${step.name.toUpperCase()}`);
      continue;
    }
    for (const ix of step.indices) path.push(constantIndex(ix));
  }
  return path;
}

/** `[n]` for an integer literal index (signed), `*` for anything else. */
function constantIndex(ix: Expression): string {
  let sign = 1n;
  let e = ix;
  while (e.kind === "ParenthesizedExpression") e = e.expression;
  if (e.kind === "UnaryExpression" && e.operator === "-") {
    sign = -1n;
    e = e.operand;
  }
  if (e.kind !== "LiteralExpression" || e.literalType !== "INT") return "*";
  const raw =
    (e.typePrefix ?? "") !== ""
      ? e.rawValue.slice(e.rawValue.indexOf("#") + 1)
      : e.rawValue;
  const value = exactIntegerLiteralValue(raw);
  return value === undefined ? "*" : `[${sign * value}]`;
}

/** Paths `a` and `b` certainly reach a common part. */
export function pathsOverlap(
  a: readonly string[],
  b: readonly string[],
): boolean {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] === "*" || b[i] === "*" || a[i] !== b[i]) return false;
  }
  return true;
}

/** The globals and paths `decl`'s initial value and init arguments read directly. */
export function initialValueReads(
  decl: VarDeclaration,
  owner: ReadonlyMap<string, string>,
): GlobalAccess[] {
  const out: GlobalAccess[] = [];
  const roots: Expression[] = [
    ...(decl.initialValue ? [decl.initialValue] : []),
    ...(decl.fbInitArguments ?? []).map((a) => a.value),
  ];
  for (const root of roots) {
    walkAST(root, (node): boolean => {
      if (
        node.kind === "FunctionCallExpression" &&
        NOT_READ.has(
          (node as FunctionCallExpression).functionName.toUpperCase(),
        )
      ) {
        return false;
      }
      if (node.kind !== "VariableExpression") return true;
      const v = node as VariableExpression;
      const global = owner.get(v.name.toUpperCase());
      const path = global === undefined ? undefined : accessPath(v);
      if (global !== undefined && path !== undefined) {
        out.push({ global, path });
      }
      return true;
    });
  }
  return out;
}

/**
 * The global stores the FB_init of an instance `decl` declares certainly
 * makes: unconditional assignments at the top of an FB_init of its block's
 * EXTENDS chain, with no RETURN before them, into a VAR_EXTERNAL. Empty for
 * anything but a single instance of a block of this unit.
 */
export function certainFbInitStores(
  pous: CompilationUnit,
  decl: VarDeclaration,
  owner: ReadonlyMap<string, string>,
): GlobalAccess[] {
  const out: GlobalAccess[] = [];
  for (const { body, externals } of fbInitBodies(pous, decl)) {
    out.push(...topLevelStores(body, externals, owner));
  }
  return out;
}

/** The FB_init bodies of a single instance `decl`'s EXTENDS chain, each with its VAR_EXTERNAL names. */
function fbInitBodies(
  pous: CompilationUnit,
  decl: VarDeclaration,
): Array<{ body: readonly Statement[]; externals: Set<string> }> {
  if (
    decl.type.arrayDimensions !== undefined ||
    (decl.type.referenceKind ?? "none") !== "none"
  ) {
    return [];
  }
  const fbs = new Map(
    pous.functionBlocks.map((fb) => [fb.name.toUpperCase(), fb]),
  );
  const chain: FunctionBlockDeclaration[] = [];
  for (
    let fb = fbs.get(decl.type.name.toUpperCase());
    fb !== undefined && chain.length < 32;
    fb =
      fb.extends === undefined ? undefined : fbs.get(fb.extends.toUpperCase())
  ) {
    chain.push(fb);
  }
  const out: Array<{ body: readonly Statement[]; externals: Set<string> }> = [];
  for (const fb of chain) {
    const init = fb.methods.find((m) => m.name.toUpperCase() === "FB_INIT");
    if (init === undefined) continue;
    const externals = externalNames([
      ...chain.flatMap((c) => c.varBlocks),
      ...init.varBlocks,
    ]);
    out.push({ body: init.body, externals });
  }
  return out;
}

/**
 * The globals the FB_init bodies of a single instance `decl`'s EXTENDS chain
 * name through VAR_EXTERNAL (`named`), and the accesses among them that are
 * read (`reads`): no store target, with its path, the whole global (`[]`)
 * through a dereference.
 */
export function fbInitReadPaths(
  pous: CompilationUnit,
  decl: VarDeclaration,
  owner: ReadonlyMap<string, string>,
): { named: Set<string>; reads: GlobalAccess[] } {
  const named = new Set<string>();
  const reads: GlobalAccess[] = [];
  for (const { body, externals } of fbInitBodies(pous, decl)) {
    const stored = new Set<VariableExpression>();
    for (const statement of body) {
      walkAST(statement, (n) => {
        if (n.kind === "AssignmentStatement") {
          const target = (n as AssignmentStatement).target;
          if (target.kind === "VariableExpression") stored.add(target);
        } else if (
          n.kind === "Argument" &&
          (n as Argument).isOutput === true &&
          (n as Argument).value.kind === "VariableExpression"
        ) {
          stored.add((n as Argument).value as VariableExpression);
        }
      });
    }
    for (const statement of body) {
      walkAST(statement, (node): boolean => {
        if (
          node.kind === "FunctionCallExpression" &&
          NOT_READ.has(
            (node as FunctionCallExpression).functionName.toUpperCase(),
          )
        ) {
          return false;
        }
        if (node.kind !== "VariableExpression") return true;
        const v = node as VariableExpression;
        const upper = v.name.toUpperCase();
        const global = externals.has(upper) ? owner.get(upper) : undefined;
        if (global === undefined) return true;
        named.add(global);
        if (!stored.has(v)) reads.push({ global, path: accessPath(v) ?? [] });
        return true;
      });
    }
  }
  return { named, reads };
}

/** The VAR_EXTERNAL names of `blocks` that no other block declares. */
function externalNames(blocks: readonly VarBlock[]): Set<string> {
  const external = new Set<string>();
  const other = new Set<string>();
  for (const block of blocks) {
    for (const d of block.declarations) {
      for (const n of d.names) {
        (block.blockType === "VAR_EXTERNAL" ? external : other).add(
          n.toUpperCase(),
        );
      }
    }
  }
  for (const n of other) external.delete(n);
  return external;
}

/** The stores into a VAR_EXTERNAL at the top of `body`, up to the first statement holding a RETURN. */
function topLevelStores(
  body: readonly Statement[],
  externals: ReadonlySet<string>,
  owner: ReadonlyMap<string, string>,
): GlobalAccess[] {
  const out: GlobalAccess[] = [];
  for (const statement of body) {
    let returns = false;
    walkAST(statement, (n) => {
      if (n.kind === "ReturnStatement") returns = true;
    });
    if (returns) break;
    if (statement.kind !== "AssignmentStatement") continue;
    const target = statement.target;
    if (target.kind !== "VariableExpression") continue;
    const upper = target.name.toUpperCase();
    if (!externals.has(upper)) continue;
    const global = owner.get(upper);
    const path = accessPath(target);
    if (global !== undefined && path !== undefined) out.push({ global, path });
  }
  return out;
}
