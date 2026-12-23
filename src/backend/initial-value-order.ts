// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The order in which initial values that name other variables of the same
 * block are stored: a variable after the ones its value reads.
 */

import { walkAST } from "../ast-utils.js";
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
  ownBody?: (name: string) => readonly ASTNode[] | undefined;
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
        visit(e.left);
        visit(e.right);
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

/**
 * The upper-cased names of variables whose values `value` reads, in the bodies
 * of the block's own METHODs it calls too. A variable whose address is all it
 * takes is not read, but one whose address goes into a call is.
 */
function namesRead(
  value: Expression,
  { isEnumerator, ownBody }: InitialNames,
): Set<string> {
  const addressed = addressedOperands(value);
  const names = new Set<string>();
  const bodies = new Set<string>();
  const add = (name: string): void => {
    names.add(name);
    if (bodies.has(name)) return;
    bodies.add(name);
    ownBody?.(name)?.forEach(walk);
  };
  const walk = (root: ASTNode): void => {
    walkAST(root, (n) => {
      if (n.kind === "FunctionCallExpression") {
        add(calledRoot((n as FunctionCallExpression).functionName));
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
        const own =
          ["THIS", "SUPER"].includes(v.name.toUpperCase()) &&
          v.fieldAccess.length > 0;
        add((own ? v.fieldAccess[0]! : v.name).toUpperCase());
      }
    });
  };
  walk(value);
  return names;
}

/** The names each variable's initial value reads, through the pointers and references it reads too. */
function readsOf(
  variables: readonly InitialValue[],
  names: InitialNames,
): Map<string, string[]> {
  const direct = new Map(
    variables.map((v) => [
      v.name,
      v.value ? namesRead(v.value, names) : new Set<string>(),
    ]),
  );
  const targets = new Map(
    variables.map((v) => [
      v.name,
      [
        ...(v.value ? addressedOperands(v.value) : []),
        ...(v.bound
          ? [v.bound.kind === "RefExpression" ? v.bound.operand : v.bound]
          : []),
      ].flatMap((e) => [...namesRead(e, names)]),
    ]),
  );
  return new Map(
    [...direct].map(([name, read]) => {
      const all = new Set<string>();
      for (const r of read) {
        if (!direct.has(r)) continue;
        all.add(r);
        for (const t of targets.get(r) ?? []) {
          if (t !== name && direct.has(t)) all.add(t);
        }
      }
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
