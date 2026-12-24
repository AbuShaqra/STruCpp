// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The values an ARRAY index that is no literal certainly takes: those of a
 * FOR loop with constant bounds that runs each pass whole, or the initial
 * value of a variable nothing sets. A path step holds them as `*lo..hi`; a
 * step `*` is an index not known.
 */

import { walkAST } from "../ast-utils.js";
import type {
  ASTNode,
  Argument,
  AssignmentStatement,
  CompilationUnit,
  Expression,
  ForStatement,
  RefAssignStatement,
  RefExpression,
  Statement,
  VariableExpression,
} from "../frontend/ast.js";
import { constantIndex } from "./fb-init-stores.js";

/** The integer literal `e` is, signed. */
function literalOf(e: Expression): bigint | undefined {
  const n = /^\[(-?\d+)\]$/.exec(constantIndex(e));
  return n === null ? undefined : BigInt(n[1]!);
}

/** The path step of the indices `lo` to `hi`. */
const rangeStep = (lo: bigint, hi: bigint): string => `*${lo}..${hi}`;

/** The path step of an index that is always the value of `e`, or 0 with none. */
export function steadyStep(e: Expression | undefined): string | undefined {
  const value = e === undefined ? 0n : literalOf(e);
  return value === undefined ? undefined : rangeStep(value, value);
}

/** `path` with each index that is no literal as `*`. */
export function withoutRanges(path: readonly string[]): string[] {
  return path.map((step) => (step.startsWith("*") ? "*" : step));
}

function boundsOf(step: string): { lo: bigint; hi: bigint } | undefined {
  const m = /^(?:\[(-?\d+)\]|\*(-?\d+)\.\.(-?\d+))$/.exec(step);
  if (m === null) return undefined;
  return { lo: BigInt(m[1] ?? m[2]!), hi: BigInt(m[1] ?? m[3]!) };
}

/** Whether `a` and `b` certainly name one place at some time. */
export function samePlace(a: readonly string[], b: readonly string[]): boolean {
  return (
    a.length === b.length &&
    a.every((step, i) => {
      const x = boundsOf(step);
      const y = boundsOf(b[i]!);
      return x === undefined || y === undefined
        ? step !== "*" && step === b[i]
        : x.lo <= y.hi && y.lo <= x.hi;
    })
  );
}

const LEAVES: ReadonlySet<string> = new Set([
  "ExitStatement",
  "ContinueStatement",
  "ReturnStatement",
]);

/** Statements whose own statements may not run in each pass. */
const CONDITIONAL: ReadonlySet<string> = new Set([
  "IfStatement",
  "CaseStatement",
  "WhileStatement",
  "RepeatStatement",
]);

/**
 * The control variables of the FOR loops in `statements` used where each pass
 * of the loop comes by, with the step of the values they take there. `stores`
 * are the accesses the body may store into.
 */
export function loopIndices(
  statements: readonly Statement[],
  stores: (access: ASTNode) => boolean,
): Map<ASTNode, string> {
  const found = new Map<ASTNode, string>();
  const visit = (
    body: readonly Statement[],
    active: ReadonlyMap<string, string>,
  ): void => {
    for (const s of body) {
      if (s.kind === "ForStatement") {
        visit(s.body, withLoop(s, active, stores));
      } else if (CONDITIONAL.has(s.kind)) {
        walkAST(s, (node) => {
          if (node.kind !== "ForStatement") return undefined;
          visit([node as ForStatement], new Map());
          return false;
        });
      } else if (active.size > 0) {
        walkAST(s, (node) => {
          if (node.kind !== "VariableExpression") return;
          const { name } = node as VariableExpression;
          const step = active.get(name.toUpperCase());
          if (step !== undefined) found.set(node, step);
        });
      }
    }
  };
  visit(statements, new Map());
  return found;
}

function withLoop(
  loop: ForStatement,
  outer: ReadonlyMap<string, string>,
  stores: (access: ASTNode) => boolean,
): Map<string, string> {
  const control = loop.controlVariable.toUpperCase();
  const active = new Map(outer);
  active.delete(control);
  const from = literalOf(loop.start);
  const to = literalOf(loop.end);
  const by = loop.step === undefined ? 1n : literalOf(loop.step);
  let whole = true;
  for (const s of loop.body) {
    walkAST(s, (node) => {
      if (
        LEAVES.has(node.kind) ||
        (node.kind === "VariableExpression" &&
          (node as VariableExpression).name.toUpperCase() === control &&
          stores(node)) ||
        (node.kind === "ForStatement" &&
          (node as ForStatement).controlVariable.toUpperCase() === control)
      ) {
        whole = false;
      }
    });
  }
  if (!whole) return new Map();
  if (from === undefined || to === undefined) return active;
  if (by === 1n && from <= to) active.set(control, rangeStep(from, to));
  if (by === -1n && to <= from) active.set(control, rangeStep(to, from));
  return active;
}

/**
 * Upper-cased names code of `ast` may set: stored into, counted by a FOR,
 * given to a call or addressed, under any owner.
 */
export function namesSet(ast: CompilationUnit): ReadonlySet<string> {
  const names = new Set<string>();
  const add = (e: Expression): void => {
    if (e.kind !== "VariableExpression") return;
    names.add(e.name.toUpperCase());
    for (const field of e.fieldAccess) names.add(field.toUpperCase());
  };
  walkAST(ast, (node) => {
    switch (node.kind) {
      case "AssignmentStatement":
        add((node as AssignmentStatement).target);
        break;
      case "RefAssignStatement":
        add((node as RefAssignStatement).target);
        add((node as RefAssignStatement).source);
        break;
      case "Argument":
        add((node as Argument).value);
        break;
      case "RefExpression":
        add((node as RefExpression).operand);
        break;
      case "ForStatement":
        names.add((node as ForStatement).controlVariable.toUpperCase());
        break;
    }
  });
  return names;
}
