// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The bounds of a subrange TYPE and the integer constants stored into one. */
import type { Expression, TypeDeclaration } from "../frontend/ast.js";
import { exactIntegerValue } from "../literal-utils.js";
import {
  commonIntegerType,
  INTEGER_TYPES,
  type IntegerType,
} from "./calculation-type.js";
import type { Scope } from "./symbol-table.js";
import { canonicalElementaryName } from "./type-utils.js";

export interface SubrangeBounds {
  lo: bigint;
  hi: bigint;
}

/** A TYPE by upper-case name, of the sources or a library. */
export type TypeLookup = (upper: string) => TypeDeclaration | undefined;

const RECORDED_BOUND = /^[+-]?\d+$/;

/** The bounds of the subrange `name` is, through aliases; undefined for any other type or an unknown bound. */
export function subrangeBounds(
  name: string | undefined,
  lookup: TypeLookup,
): SubrangeBounds | undefined {
  let upper = name?.toUpperCase();
  for (let i = 0; i < 32 && upper !== undefined; i++) {
    const decl = lookup(upper);
    if (decl === undefined) return undefined;
    const recorded = decl.librarySubrange;
    if (recorded !== undefined) {
      return RECORDED_BOUND.test(recorded.low) &&
        recorded.high !== undefined &&
        RECORDED_BOUND.test(recorded.high)
        ? { lo: BigInt(recorded.low), hi: BigInt(recorded.high) }
        : undefined;
    }
    const def = decl.definition;
    if (def.kind === "SubrangeDefinition") {
      const lo = foldIntegerConstant(def.lowerBound, undefined, true);
      const hi = foldIntegerConstant(def.upperBound, undefined, true);
      return lo === undefined || hi === undefined ? undefined : { lo, hi };
    }
    if (
      def.kind !== "TypeReference" ||
      def.arrayDimensions !== undefined ||
      (def.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    upper = def.name.toUpperCase();
  }
  return undefined;
}

/** A folded constant: its value and its integer type; none for an untyped one, "other" for a type that is no integer. */
interface TypedConstant {
  value: bigint;
  type?: IntegerType | "other";
}

const DINT: IntegerType = { bits: 32, signed: true };

const wrapTo = (value: bigint, t: IntegerType): bigint =>
  t.signed ? BigInt.asIntN(t.bits, value) : BigInt.asUintN(t.bits, value);

/** The integer type the TYPE `name` is, through aliases and subranges. */
function integerTypeOf(name: string, scope: Scope): IntegerType | "other" {
  let upper = name.toUpperCase();
  for (let i = 0; i < 32; i++) {
    const elementary = INTEGER_TYPES[canonicalElementaryName(upper)];
    if (elementary !== undefined) return elementary;
    const symbol = scope.lookupTypeLike(upper);
    const def =
      symbol?.kind === "type" ? symbol.declaration?.definition : undefined;
    if (def?.kind === "SubrangeDefinition") {
      upper = def.baseType.name.toUpperCase();
    } else if (
      def?.kind === "TypeReference" &&
      def.arrayDimensions === undefined &&
      (def.referenceKind ?? "none") === "none"
    ) {
      upper = def.name.toUpperCase();
    } else {
      return "other";
    }
  }
  return "other";
}

/**
 * The result `value` of a calculation with `operands`, in the type it is
 * computed in (DINT at least); undefined where it leaves that type.
 */
function calculated(
  value: bigint,
  operands: readonly TypedConstant[],
): TypedConstant | undefined {
  if (operands.some((o) => o.type === "other")) return { value, type: "other" };
  const common = commonIntegerType(
    operands.map((o) =>
      o.type === undefined || o.type === "other" ? o.value : o.type,
    ),
  );
  if (common === undefined) return { value };
  const type = common.bits < 32 ? DINT : common;
  return wrapTo(value, type) === value ? { value, type } : undefined;
}

/**
 * The value of an integer constant expression: literals, constants of
 * `scope` as their declared type holds them, parentheses, signs, + - * and,
 * with `division`, / and MOD. Undefined for a result that leaves its type.
 */
export function foldIntegerConstant(
  e: Expression,
  scope: Scope | undefined,
  division = false,
): bigint | undefined {
  return foldTypedConstant(e, scope, division, 0)?.value;
}

function foldTypedConstant(
  e: Expression,
  scope: Scope | undefined,
  division: boolean,
  depth: number,
): TypedConstant | undefined {
  if (depth > 32) return undefined;
  const fold = (x: Expression): TypedConstant | undefined =>
    foldTypedConstant(x, scope, division, depth + 1);
  switch (e.kind) {
    case "LiteralExpression": {
      const value = exactIntegerValue(e);
      if (value === undefined) return undefined;
      const type = INTEGER_TYPES[canonicalElementaryName(e.typePrefix ?? "")];
      return type === undefined ? { value } : { value, type };
    }
    case "ParenthesizedExpression":
      return fold(e.expression);
    case "UnaryExpression": {
      const v = fold(e.operand);
      if (v === undefined) return undefined;
      if (e.operator === "+") return v;
      return e.operator === "-" ? calculated(-v.value, [v]) : undefined;
    }
    case "BinaryExpression": {
      const l = fold(e.left);
      const r = l === undefined ? undefined : fold(e.right);
      if (l === undefined || r === undefined) return undefined;
      const divides =
        division && r.value !== 0n && l.type !== "other" && r.type !== "other";
      switch (e.operator) {
        case "+":
          return calculated(l.value + r.value, [l, r]);
        case "-":
          return calculated(l.value - r.value, [l, r]);
        case "*":
          return calculated(l.value * r.value, [l, r]);
        case "/":
          return divides ? calculated(l.value / r.value, [l, r]) : undefined;
        case "MOD":
          return divides ? calculated(l.value % r.value, [l, r]) : undefined;
        default:
          return undefined;
      }
    }
    case "VariableExpression": {
      if (
        scope === undefined ||
        e.isDereference ||
        e.fieldAccess.length > 0 ||
        e.subscripts.length > 0
      ) {
        return undefined;
      }
      let symbol = scope.lookup(e.name);
      // A VAR_EXTERNAL CONSTANT stands for the global of its name
      if (
        symbol?.kind === "constant" &&
        symbol.declaration?.initialValue === undefined
      ) {
        let root: Scope = scope;
        while (root.parent !== undefined) root = root.parent;
        symbol = root.lookupLocal(e.name);
      }
      const declaration =
        symbol?.kind === "constant" || symbol?.kind === "variable"
          ? symbol.declaration
          : undefined;
      const value = declaration?.initialValue;
      // An archive's CONSTANT is a variable symbol with its recorded value
      if (
        value === undefined ||
        (symbol?.kind !== "constant" && declaration?.libraryConstant !== true)
      ) {
        return undefined;
      }
      // A constant's value is read where the constant is declared
      let declaring: Scope = scope;
      while (
        declaring.parent !== undefined &&
        declaring.lookupLocal(e.name) !== symbol
      ) {
        declaring = declaring.parent;
      }
      const written = foldTypedConstant(
        value,
        declaring.lookupLocal(e.name) === symbol ? declaring : scope,
        division,
        depth + 1,
      );
      const declared = declaration?.type;
      if (written === undefined || declared === undefined) return written;
      const type =
        declared.arrayDimensions === undefined &&
        (declared.referenceKind ?? "none") === "none"
          ? integerTypeOf(declared.name, scope)
          : "other";
      return type === "other"
        ? { value: written.value, type }
        : { value: wrapTo(written.value, type), type };
    }
    default:
      return undefined;
  }
}
