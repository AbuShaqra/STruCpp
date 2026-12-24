// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The order in which initial values that name other variables of the same
 * block are stored: a variable after the ones its value reads.
 */

import { leftChain, walkAST } from "../ast-utils.js";
import type {
  ASTNode,
  Expression,
  FunctionCallExpression,
  MethodCallExpression,
  VariableExpression,
} from "../frontend/ast.js";

/** A variable and its initial value. */
export interface InitialValue {
  /** Upper case. */
  name: string;
  value: Expression | undefined;
  /** What a REFERENCE TO is bound to. */
  bound?: Expression;
}

/** What the names in an initial value stand for. */
export interface InitialNames {
  /** A name that is an enumeration value, whatever variable shares it. */
  isEnumerator: (v: VariableExpression) => boolean;
  /** The bodies of the block's own METHOD or PROPERTY of this upper-cased name. */
  ownBody?: (name: string) => OwnBody | undefined;
}

/** The body of a METHOD or accessor, and the upper-cased names it declares itself. */
export interface OwnBody {
  statements: readonly ASTNode[];
  declared: ReadonlySet<string>;
}

/** The name a call written with a dot starts at: an instance, or THIS and its member. */
function calledRoot(functionName: string): string {
  const [head = "", next = ""] = functionName.toUpperCase().split(".");
  return head === "THIS" || head === "SUPER" ? next.replace("^", "") : head;
}

/** The operands of the ADR() and REF() that are `value` itself or an element or member of it. */
function addressedOperands(value: Expression): Set<Expression> {
  const out = new Set<Expression>();
  const visit = (e: Expression): void => {
    switch (e.kind) {
      case "ParenthesizedExpression":
        visit(e.expression);
        break;
      case "BinaryExpression":
        for (const b of leftChain(e)) {
          if (b.left.kind !== "BinaryExpression") visit(b.left);
          visit(b.right);
        }
        break;
      case "RefExpression":
        out.add(e.operand);
        break;
      case "FunctionCallExpression":
        if (e.functionName.toUpperCase() === "ADR") {
          for (const a of e.arguments) out.add(a.value);
        } else if (["SEL", "MUX"].includes(e.functionName.toUpperCase())) {
          for (const a of e.arguments) visit(a.value);
        }
        break;
      case "ArrayLiteralExpression":
        e.elements.forEach(visit);
        break;
      case "StructInitializerExpression":
        for (const el of e.elements) visit(el.value);
        break;
    }
  };
  visit(value);
  return out;
}

/** Names read, and through how many pointers at most. */
interface NamesRead {
  names: Set<string>;
  levels: number;
}

/**
 * The upper-cased names of variables whose values `value` reads, in the bodies
 * of the block's own METHODs it calls too. A variable whose address is all it
 * takes is not read, but one whose address goes into a call is.
 */
function namesRead(
  value: Expression,
  { isEnumerator, ownBody }: InitialNames,
): NamesRead {
  const addressed = addressedOperands(value);
  const names = new Set<string>();
  const bodies = new Set<string>();
  let levels = 1;
  const add = (name: string): void => {
    names.add(name);
    if (bodies.has(name)) return;
    bodies.add(name);
    const body = ownBody?.(name);
    body?.statements.forEach((s) => walk(s, body.declared));
  };
  const walk = (root: ASTNode, declared: ReadonlySet<string>): void => {
    walkAST(root, (n) => {
      if (n.kind === "FunctionCallExpression") {
        const { functionName } = n as FunctionCallExpression;
        const called = calledRoot(functionName);
        const ofInstance = /^(THIS|SUPER)\b/i.test(functionName);
        if (ofInstance || !declared.has(called)) add(called);
      } else if (n.kind === "MethodCallExpression") {
        const { object, methodName } = n as MethodCallExpression;
        const own =
          object.kind === "VariableExpression" &&
          ["THIS", "SUPER"].includes(object.name.toUpperCase()) &&
          object.fieldAccess.length === 0;
        if (own) add(methodName.toUpperCase());
      } else if (
        n.kind === "VariableExpression" &&
        !addressed.has(n as VariableExpression)
      ) {
        const v = n as VariableExpression;
        if (isEnumerator(v)) return;
        levels = Math.max(levels, dereferences(v));
        const own =
          ["THIS", "SUPER"].includes(v.name.toUpperCase()) &&
          v.fieldAccess.length > 0;
        if (!own && declared.has(v.name.toUpperCase())) return;
        add((own ? v.fieldAccess[0]! : v.name).toUpperCase());
      }
    });
  };
  walk(value, new Set());
  return { names, levels };
}

/** The names in the subscripts of what a REFERENCE TO is bound to, and the pointers it goes through. */
function namesReadToBind(target: Expression, names: InitialNames): Set<string> {
  const out = new Set<string>();
  const add = (e: Expression): void =>
    namesRead(e, names).names.forEach((n) => out.add(n));
  if (target.kind !== "VariableExpression") {
    if (target.kind !== "RefExpression") add(target);
    return out;
  }
  if (dereferences(target) > 0) out.add(target.name.toUpperCase());
  target.subscripts.forEach(add);
  for (const step of target.accessChain ?? []) {
    if (step.kind === "subscript") step.indices.forEach(add);
  }
  return out;
}

/** How many `^` an access goes through. */
function dereferences(v: VariableExpression): number {
  const steps = (v.accessChain ?? []).filter((s) => s.kind === "dereference");
  return Math.max(steps.length, v.isDereference ? 1 : 0);
}

/** The names each variable's initial value reads, through the pointers and references it reads too. */
function readsOf(
  variables: readonly InitialValue[],
  names: InitialNames,
): Map<string, string[]> {
  const direct = new Map<string, NamesRead>(
    variables.map((v) => {
      if (v.value) return [v.name, namesRead(v.value, names)];
      const bound =
        v.bound === undefined
          ? new Set<string>()
          : namesReadToBind(
              v.bound.kind === "RefExpression" ? v.bound.operand : v.bound,
              names,
            );
      return [v.name, { names: bound, levels: 1 }];
    }),
  );
  const references = new Set(
    variables.filter((v) => v.bound !== undefined).map((v) => v.name),
  );
  const targets = new Map(
    variables.map((v) => [
      v.name,
      [
        ...(v.value ? addressedOperands(v.value) : []),
        ...(v.bound
          ? [v.bound.kind === "RefExpression" ? v.bound.operand : v.bound]
          : []),
      ].flatMap((e) => [...namesRead(e, names).names]),
    ]),
  );
  return new Map(
    [...direct].map(([name, read]) => {
      const all = new Set<string>();
      // The pointers a read can still go through, for each name reached
      const reached = new Map<string, number>();
      const reach = (r: string, left: number): void => {
        if (!direct.has(r) || (reached.get(r) ?? -1) >= left) return;
        reached.set(r, left);
        all.add(r);
        const next = references.has(r) ? left : left - 1;
        if (next < 0) return;
        for (const t of targets.get(r) ?? []) {
          if (t !== name) reach(t, next);
        }
      };
      for (const r of read.names) reach(r, read.levels);
      return [name, [...all]];
    }),
  );
}

/**
 * `variables`, each after the ones its initial value reads, with those and the
 * ones their values read in turn, in the same order.
 */
export function valuesAfterTheirReads(
  variables: readonly InitialValue[],
  names: InitialNames,
): Array<{ name: string; reads: string[] }> {
  const readBy = readsOf(variables, names);
  const visit = (name: string, seen: Set<string>, into: string[]): void => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const n of readBy.get(name) ?? []) visit(n, seen, into);
    into.push(name);
  };
  const ordered: string[] = [];
  const all = new Set<string>();
  for (const { name } of variables) visit(name, all, ordered);
  return ordered.map((name) => {
    const reads: string[] = [];
    visit(name, new Set(), reads);
    return { name, reads: reads.filter((r) => r !== name) };
  });
}

/**
 * Of `variables`, in declaration order, the ones whose initial value reads a
 * variable declared later, itself, or another of these: in the order to store
 * them. Variables naming each other in a cycle read the type's default value.
 */
export function valuesStoredLate(
  variables: readonly InitialValue[],
  names: InitialNames,
): ReadonlyArray<{ name: string; readsItself: boolean }> {
  const index = new Map(variables.map((v, i) => [v.name, i]));
  const reads = readsOf(variables, names);
  const late = new Set<string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const { name } of variables) {
      if (late.has(name)) continue;
      const waits = reads
        .get(name)!
        .some((r) => index.get(r)! >= index.get(name)! || late.has(r));
      if (waits) {
        late.add(name);
        changed = true;
      }
    }
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  const store = (name: string): void => {
    if (seen.has(name) || !late.has(name)) return;
    seen.add(name);
    reads.get(name)!.forEach(store);
    ordered.push(name);
  };
  for (const { name } of variables) store(name);
  return ordered.map((name) => ({
    name,
    readsItself: reads.get(name)!.includes(name),
  }));
}
