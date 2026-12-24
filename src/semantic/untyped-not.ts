// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * NOT of an untyped integer constant takes its type from where it is used:
 * into a BYTE, WORD, DWORD or LWORD it is that bit string's complement
 * (`w := NOT 16#00F0` is 16#FF0F); anywhere else it keeps its logical meaning.
 */

import { leftChain } from "../ast-utils.js";
import type { Expression } from "../frontend/ast.js";
import { exactIntegerValue } from "../literal-utils.js";
import { ELEMENTARY_TYPES } from "./type-utils.js";

const BIT_STRINGS: ReadonlySet<string> = new Set([
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
]);

/** An untyped integer constant, or NOT/AND/OR/XOR of such constants only. */
/** NOTs typed by typeUntypedNot (an integer type set elsewhere is no target). */
const integerTypedNots = new WeakSet<Expression>();

/** Integer targets: NOT of an untyped constant there is its complement in that type. */
const INTEGERS: ReadonlySet<string> = new Set([
  "SINT",
  "INT",
  "DINT",
  "LINT",
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
]);

export function isUntypedIntegerConstant(expr: Expression): boolean {
  switch (expr.kind) {
    case "LiteralExpression":
      return expr.literalType === "INT" && (expr.typePrefix ?? "") === "";
    case "ParenthesizedExpression":
      // A named constant in a STRUCT default keeps its declared type
      return (
        expr.foldedConstant !== true &&
        isUntypedIntegerConstant(expr.expression)
      );
    case "UnaryExpression":
      return expr.operator === "NOT" && isUntypedIntegerConstant(expr.operand);
    case "BinaryExpression": {
      const chain = leftChain(expr);
      return (
        chain.every((e) => ["AND", "OR", "XOR"].includes(e.operator)) &&
        isUntypedIntegerConstant(chain[0]!.left) &&
        chain.every((e) => isUntypedIntegerConstant(e.right))
      );
    }
    case "FunctionCallExpression": {
      const operand = notCallOperand(expr);
      return operand !== undefined && isUntypedIntegerConstant(operand);
    }
    default:
      return false;
  }
}

/** The operand of `NOT (x)`, which parses as a call of NOT; undefined otherwise. */
function notCallOperand(expr: Expression): Expression | undefined {
  if (
    expr.kind !== "FunctionCallExpression" ||
    expr.functionName.toUpperCase() !== "NOT" ||
    expr.arguments.length !== 1 ||
    expr.arguments[0]!.name !== undefined ||
    expr.arguments[0]!.isOutput
  ) {
    return undefined;
  }
  return expr.arguments[0]!.value;
}

/** The operand of a NOT, written `NOT x` or `NOT (x)`. */
function notOperand(expr: Expression): Expression | undefined {
  if (expr.kind === "UnaryExpression" && expr.operator === "NOT") {
    return expr.operand;
  }
  return notCallOperand(expr);
}

/** The values SEL or MUX returns one of: its arguments after the first. */
function selectedValues(expr: Expression): Expression[] {
  if (expr.kind !== "FunctionCallExpression") return [];
  const name = expr.functionName.toUpperCase();
  if (name !== "SEL" && name !== "MUX") return [];
  const args = expr.arguments.filter(
    (a) => !a.isOutput && !["EN", "ENO"].includes((a.name ?? "").toUpperCase()),
  );
  if (args.some((a) => a.name !== undefined)) return [];
  return args.slice(1).map((a) => a.value);
}

/**
 * Type each NOT of an untyped constant in `value` as `target` when `target`
 * (upper case, aliases resolved) is a bit string other than BOOL.
 */
export function typeUntypedNot(value: Expression, target: string): void {
  if (!BIT_STRINGS.has(target) && !INTEGERS.has(target)) return;
  const type = ELEMENTARY_TYPES[target];
  if (type === undefined) return;
  const walk = (from: Expression): void => {
    let e = from;
    while (
      e.kind === "BinaryExpression" &&
      ["AND", "OR", "XOR"].includes(e.operator)
    ) {
      walk(e.right);
      e = e.left;
    }
    switch (e.kind) {
      case "ParenthesizedExpression":
        walk(e.expression);
        return;
      case "UnaryExpression":
      case "FunctionCallExpression": {
        const operand = notOperand(e);
        if (operand !== undefined && isUntypedIntegerConstant(operand)) {
          e.resolvedType = type;
          integerTypedNots.add(e);
          walk(operand);
        }
        for (const v of selectedValues(e)) walk(v);
        return;
      }
      default:
        return;
    }
  };
  walk(value);
}

/** The bit string a NOT node was typed as by `typeUntypedNot`, if any. */
export function untypedNotTarget(expr: Expression): string | undefined {
  const operand = notOperand(expr);
  if (operand === undefined) return undefined;
  const t = expr.resolvedType;
  if (t?.typeKind !== "elementary" || !("name" in t)) return undefined;
  const name = String(t.name).toUpperCase();
  return (BIT_STRINGS.has(name) ||
    (INTEGERS.has(name) && integerTypedNots.has(expr))) &&
    isUntypedIntegerConstant(operand)
    ? name
    : undefined;
}

/** The value of NOT-expression `expr` of untyped constants in type `type`; undefined for another. */
export function untypedNotValue(
  expr: Expression,
  type: string,
): bigint | undefined {
  const bits = ELEMENTARY_TYPES[type]?.sizeBits;
  if (bits === undefined || !isUntypedIntegerConstant(expr)) return undefined;
  const value = (e: Expression): bigint | undefined => {
    const operand = notOperand(e);
    if (operand !== undefined) {
      const inner = value(operand);
      return inner === undefined ? undefined : ~inner;
    }
    if (e.kind === "ParenthesizedExpression") return value(e.expression);
    if (e.kind === "BinaryExpression") {
      const left = value(e.left);
      const right = value(e.right);
      if (left === undefined || right === undefined) return undefined;
      const op = e.operator;
      return op === "AND"
        ? left & right
        : op === "OR"
          ? left | right
          : left ^ right;
    }
    return exactIntegerValue(e);
  };
  const result = value(expr);
  if (result === undefined) return undefined;
  return BIT_STRINGS.has(type) || type.startsWith("U")
    ? BigInt.asUintN(bits, result)
    : BigInt.asIntN(bits, result);
}

/**
 * The C++ of NOT on an untyped constant typed as the bit string `type`: the
 * operand is widened first, so a 64-bit complement keeps its upper bits.
 */
export function untypedNotCpp(type: string, operandCpp: string): string {
  return `static_cast<${type}_t>(~static_cast<${type}_t>(${operandCpp}))`;
}
