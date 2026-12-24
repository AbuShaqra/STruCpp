// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The values of a TASK's INTERVAL and PRIORITY: constant expressions of
 * literals, CONSTANT globals, signs and the four basic operations.
 */

import type { Expression } from "../frontend/ast.js";
import { exactTimeLiteralNanoseconds } from "../literal-utils.js";

/** A folded constant: a duration in nanoseconds, whole in its type's `unit`, a number or a BOOL. */
export type TaskConstant =
  | { kind: "time"; value: bigint; unit: bigint }
  | { kind: "int"; value: bigint }
  | { kind: "real"; value: number }
  | { kind: "bool"; value: boolean };

/** A CONSTANT global: its declared type through aliases, with its initial value or its known number. */
export interface TaskConstantSource {
  typeName: string;
  initialValue?: Expression;
  value?: number;
}

/** Finds the CONSTANT global a name expression means. */
export type TaskConstantLookup = (
  name: string,
  member: string | undefined,
) => TaskConstantSource | undefined;

/** What a constant of the elementary type `typeName` holds. */
function kindOfType(typeName: string): TaskConstant["kind"] | undefined {
  const upper = typeName.toUpperCase();
  if (upper === "TIME" || upper === "LTIME") return "time";
  if (upper === "REAL" || upper === "LREAL") return "real";
  if (upper === "BOOL") return "bool";
  return /^(U?[SDL]?INT|BYTE|[DL]?WORD)$/.test(upper) ? "int" : undefined;
}

/** What a TIME counts, in nanoseconds; an LTIME counts nanoseconds. */
const TIME_UNIT = 1_000_000n;

const duration = (value: bigint, unit: bigint): TaskConstant => ({
  kind: "time",
  value: value - (value % unit),
  unit,
});

function negated(v: TaskConstant): TaskConstant | undefined {
  switch (v.kind) {
    case "bool":
      return undefined;
    case "real":
      return { kind: "real", value: -v.value };
    default:
      return { ...v, value: -v.value };
  }
}

const wholeBigInt = (value: number): bigint | undefined =>
  Number.isFinite(value) ? BigInt(Math.trunc(value)) : undefined;

/** A duration times or divided by a number. */
function scaled(
  time: { value: bigint; unit: bigint },
  by: TaskConstant,
  divide: boolean,
): TaskConstant | undefined {
  if (by.kind === "int") {
    if (divide && by.value === 0n) return undefined;
    return duration(
      divide ? time.value / by.value : time.value * by.value,
      time.unit,
    );
  }
  if (by.kind !== "real") return undefined;
  const value = wholeBigInt(
    divide ? Number(time.value) / by.value : Number(time.value) * by.value,
  );
  return value === undefined ? undefined : duration(value, time.unit);
}

function calculated(
  operator: string,
  a: TaskConstant,
  b: TaskConstant,
): TaskConstant | undefined {
  if (a.kind === "bool" || b.kind === "bool") return undefined;
  if (operator === "+" || operator === "-") {
    if (a.kind !== "real" && a.kind === b.kind) {
      const value = operator === "+" ? a.value + b.value : a.value - b.value;
      return a.kind === "time" && b.kind === "time"
        ? duration(value, a.unit < b.unit ? a.unit : b.unit)
        : { kind: "int", value };
    }
    if (a.kind === "time" || b.kind === "time") return undefined;
  } else if (operator === "MOD") {
    return a.kind === "int" && b.kind === "int" && b.value !== 0n
      ? { kind: "int", value: a.value % b.value }
      : undefined;
  } else if (operator !== "*" && operator !== "/") {
    return undefined;
  }
  if (a.kind === "time") return scaled(a, b, operator === "/");
  if (b.kind === "time") {
    return operator === "*" ? scaled(b, a, false) : undefined;
  }
  if (a.kind === "int" && b.kind === "int") {
    if (operator === "*") return { kind: "int", value: a.value * b.value };
    return b.value === 0n
      ? undefined
      : { kind: "int", value: a.value / b.value };
  }
  const x = Number(a.value);
  const y = Number(b.value);
  const value =
    operator === "+"
      ? x + y
      : operator === "-"
        ? x - y
        : operator === "*"
          ? x * y
          : x / y;
  return Number.isFinite(value) ? { kind: "real", value } : undefined;
}

/** The value of the constant expression `expr`, or undefined when it is none. */
export function foldTaskConstant(
  expr: Expression,
  lookup: TaskConstantLookup,
  open: ReadonlySet<string> = new Set(),
): TaskConstant | undefined {
  switch (expr.kind) {
    case "ParenthesizedExpression":
      return foldTaskConstant(expr.expression, lookup, open);
    case "LiteralExpression": {
      const { literalType, value, rawValue } = expr;
      if (literalType === "TIME" || literalType === "LTIME") {
        return duration(
          exactTimeLiteralNanoseconds(
            typeof value === "string" ? value : rawValue,
          ),
          literalType === "TIME" ? TIME_UNIT : 1n,
        );
      }
      if (typeof value === "boolean") return { kind: "bool", value };
      if (typeof value !== "number") return undefined;
      if (literalType === "REAL") return { kind: "real", value };
      return literalType === "INT" && Number.isSafeInteger(value)
        ? { kind: "int", value: BigInt(value) }
        : undefined;
    }
    case "UnaryExpression": {
      if (expr.operator !== "-" && expr.operator !== "+") return undefined;
      const operand = foldTaskConstant(expr.operand, lookup, open);
      return operand === undefined || operand.kind === "bool"
        ? undefined
        : expr.operator === "-"
          ? negated(operand)
          : operand;
    }
    case "BinaryExpression": {
      const left = foldTaskConstant(expr.left, lookup, open);
      const right = foldTaskConstant(expr.right, lookup, open);
      return left === undefined || right === undefined
        ? undefined
        : calculated(expr.operator, left, right);
    }
    case "VariableExpression": {
      if (
        expr.isDereference ||
        expr.subscripts.length > 0 ||
        expr.fieldAccess.length > 1
      ) {
        return undefined;
      }
      const key = [expr.name, ...expr.fieldAccess].join(".").toUpperCase();
      const source = open.has(key)
        ? undefined
        : lookup(expr.name, expr.fieldAccess[0]);
      if (source === undefined) return undefined;
      const kind = kindOfType(source.typeName);
      const value: TaskConstant | undefined =
        source.initialValue !== undefined
          ? foldTaskConstant(
              source.initialValue,
              lookup,
              new Set([...open, key]),
            )
          : source.value !== undefined && Number.isSafeInteger(source.value)
            ? { kind: "int", value: BigInt(source.value) }
            : undefined;
      // An integer initial value of a REAL constant is that REAL
      if (kind === "real" && value?.kind === "int") {
        return { kind, value: Number(value.value) };
      }
      if (value?.kind !== kind) return undefined;
      return value?.kind === "time" && source.typeName.toUpperCase() === "TIME"
        ? duration(value.value, TIME_UNIT)
        : value;
    }
    default:
      return undefined;
  }
}
