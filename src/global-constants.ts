// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Global constants given beside the sources: `-D NAME=VALUE`, the
 * `globalConstants` option and a library archive's. Each is an integer with the
 * type DINT, or LINT past its range, as an integer literal has.
 */
import {
  createDefaultSourceSpan,
  type Expression,
  type LiteralExpression,
  type VarDeclaration,
} from "./frontend/ast.js";

/** Global constants by name. */
export type GlobalConstants = Readonly<Record<string, number>>;

/** Why `name` and `value` are no global constant; undefined when they are one. */
export function globalConstantProblem(
  name: string,
  value: unknown,
): string | undefined {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    return `${JSON.stringify(name)} is not an identifier`;
  }
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return `the value of '${name}' must be an integer, got ${String(value)}`;
  }
  return Number.isSafeInteger(value)
    ? undefined
    : `the value of '${name}' is past ${Number.MAX_SAFE_INTEGER} (2^53 - 1) and cannot be held exactly`;
}

/**
 * A copy of `constants` under upper-case names. Throws a TypeError for a name
 * or value that is no global constant, or a name given twice with two values.
 */
export function normalizedGlobalConstants(
  constants: GlobalConstants,
): Record<string, number> {
  const out = new Map<string, number>();
  for (const [name, value] of Object.entries(constants)) {
    const problem = globalConstantProblem(name, value);
    if (problem !== undefined)
      throw new TypeError(`globalConstants: ${problem}`);
    const upper = name.toUpperCase();
    if (out.has(upper) && out.get(upper) !== value) {
      throw new TypeError(
        `globalConstants: '${name}' is given twice, as ${out.get(upper)} and ${value}`,
      );
    }
    out.set(upper, value);
  }
  return Object.fromEntries(out);
}

/** The type of a global constant of `value`: that of an integer literal. */
export function globalConstantType(value: number): "DINT" | "LINT" {
  return value >= -2147483648 && value <= 2147483647 ? "DINT" : "LINT";
}

/** The declaration of the global constant `name`. */
export function globalConstantDeclaration(
  name: string,
  value: number,
): VarDeclaration {
  const sourceSpan = createDefaultSourceSpan();
  const magnitude = Math.abs(value);
  const literal: LiteralExpression = {
    kind: "LiteralExpression",
    sourceSpan,
    literalType: "INT",
    value: magnitude,
    rawValue: String(magnitude),
  };
  const initialValue: Expression =
    value < 0
      ? { kind: "UnaryExpression", operator: "-", operand: literal, sourceSpan }
      : literal;
  return {
    kind: "VarDeclaration",
    sourceSpan,
    names: [name],
    type: {
      kind: "TypeReference",
      sourceSpan,
      name: globalConstantType(value),
      isReference: false,
      referenceKind: "none",
    },
    initialValue,
  };
}
