// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The integer type an ST calculation has, by its operands' types. */

export interface IntegerType {
  bits: number;
  signed: boolean;
}

const type = (bits: number, signed: boolean): IntegerType => ({ bits, signed });

/** The integer types and the bit strings that calculate as one. */
export const INTEGER_TYPES: Readonly<Record<string, IntegerType>> = {
  SINT: type(8, true),
  INT: type(16, true),
  DINT: type(32, true),
  LINT: type(64, true),
  USINT: type(8, false),
  UINT: type(16, false),
  UDINT: type(32, false),
  ULINT: type(64, false),
  BYTE: type(8, false),
  WORD: type(16, false),
  DWORD: type(32, false),
  LWORD: type(64, false),
};

const lowest = (t: IntegerType): bigint =>
  t.signed ? -(1n << BigInt(t.bits - 1)) : 0n;
const highest = (t: IntegerType): bigint =>
  (1n << BigInt(t.signed ? t.bits - 1 : t.bits)) - 1n;

/** The smallest type that holds both every value of `t` and `constant`. */
function holding(t: IntegerType, constant: bigint): IntegerType {
  if (constant >= lowest(t) && constant <= highest(t)) return t;
  const signed = t.signed || constant < 0n;
  for (const bits of [8, 16, 32]) {
    const wider = type(bits, signed);
    if (
      lowest(wider) <= lowest(t) &&
      highest(wider) >= highest(t) &&
      constant >= lowest(wider) &&
      constant <= highest(wider)
    ) {
      return wider;
    }
  }
  return type(64, signed);
}

/**
 * The type of a calculation with `operands`, each a type or the value of an
 * untyped constant: the widest, signed when one is. A constant takes the other
 * operands' type and widens it when it does not fit (`usint + 300` is UINT).
 * Undefined when an operand is no integer; constants alone have no type.
 */
export function commonIntegerType(
  operands: ReadonlyArray<IntegerType | bigint | undefined>,
): IntegerType | undefined {
  let common: IntegerType | undefined;
  for (const operand of operands) {
    if (operand === undefined) return undefined;
    if (typeof operand === "bigint") continue;
    common = {
      bits: Math.max(operand.bits, common?.bits ?? 0),
      signed: operand.signed || common?.signed === true,
    };
  }
  if (common === undefined) return undefined;
  for (const operand of operands) {
    if (typeof operand === "bigint") common = holding(common, operand);
  }
  return common;
}
