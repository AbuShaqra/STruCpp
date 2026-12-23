// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The order in which initial values that name other variables of the same
 * block are stored: a variable after the ones its value reads.
 */

import { walkAST } from "../ast-utils.js";
import type {
  Expression,
  FunctionCallExpression,
  VariableExpression,
} from "../frontend/ast.js";

/** A variable and its initial value. */
export interface InitialValue {
  /** Upper case. */
  name: string;
  value: Expression | undefined;
}

/** The upper-cased names of variables whose values `value` reads: not the operands of ADR() and REF(). */
function namesRead(
  value: Expression,
  isEnumerator: (v: VariableExpression) => boolean,
): Set<string> {
  const addressed = new Set<unknown>();
  const names = new Set<string>();
  walkAST(value, (n) => {
    if (n.kind === "RefExpression") {
      addressed.add((n as { operand?: unknown }).operand);
    } else if (n.kind === "FunctionCallExpression") {
      const call = n as FunctionCallExpression;
      if (call.functionName.toUpperCase() === "ADR") {
        for (const a of call.arguments) addressed.add(a.value);
      }
    } else if (n.kind === "VariableExpression" && !addressed.has(n)) {
      const v = n as VariableExpression;
      if (isEnumerator(v)) return;
      const own =
        ["THIS", "SUPER"].includes(v.name.toUpperCase()) &&
        v.fieldAccess.length > 0;
      names.add((own ? v.fieldAccess[0]! : v.name).toUpperCase());
    }
  });
  return names;
}

/**
 * `variables`, each after the ones its initial value reads, with those and the
 * ones their values read in turn, in the same order.
 */
export function valuesAfterTheirReads(
  variables: readonly InitialValue[],
  /** A name that is an enumeration value, whatever variable shares it. */
  isEnumerator: (v: VariableExpression) => boolean,
): Array<{ name: string; reads: string[] }> {
  const byName = new Map(variables.map((v) => [v.name, v]));
  const visit = (name: string, seen: Set<string>, into: string[]): void => {
    if (seen.has(name)) return;
    seen.add(name);
    const value = byName.get(name)?.value;
    for (const n of value ? namesRead(value, isEnumerator) : []) {
      if (byName.has(n)) visit(n, seen, into);
    }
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
  /** A name that is an enumeration value, whatever variable shares it. */
  isEnumerator: (v: VariableExpression) => boolean,
): readonly string[] {
  const index = new Map(variables.map((v, i) => [v.name, i]));
  const reads = new Map(
    variables.map((v) => [
      v.name,
      v.value === undefined
        ? []
        : [...namesRead(v.value, isEnumerator)].filter((n) => index.has(n)),
    ]),
  );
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
  return ordered;
}
