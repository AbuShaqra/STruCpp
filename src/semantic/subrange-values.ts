// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The bounds of a subrange TYPE and the integer constants stored into one. */
import type { Expression, TypeDeclaration } from "../frontend/ast.js";
import { exactIntegerValue } from "../literal-utils.js";
import type { Scope } from "./symbol-table.js";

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

/**
 * The value of an integer constant expression: literals, constants of
 * `scope`, parentheses, signs, + - * and, with `division`, / and MOD.
 */
export function foldIntegerConstant(
  e: Expression,
  scope: Scope | undefined,
  division = false,
  depth = 0,
): bigint | undefined {
  if (depth > 32) return undefined;
  const fold = (x: Expression): bigint | undefined =>
    foldIntegerConstant(x, scope, division, depth + 1);
  switch (e.kind) {
    case "LiteralExpression":
      return exactIntegerValue(e);
    case "ParenthesizedExpression":
      return fold(e.expression);
    case "UnaryExpression": {
      const v = fold(e.operand);
      if (v === undefined) return undefined;
      return e.operator === "-" ? -v : e.operator === "+" ? v : undefined;
    }
    case "BinaryExpression": {
      const l = fold(e.left);
      const r = l === undefined ? undefined : fold(e.right);
      if (l === undefined || r === undefined) return undefined;
      switch (e.operator) {
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return division && r !== 0n ? l / r : undefined;
        case "MOD":
          return division && r !== 0n ? l % r : undefined;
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
      return foldIntegerConstant(
        value,
        declaring.lookupLocal(e.name) === symbol ? declaring : scope,
        division,
        depth + 1,
      );
    }
    default:
      return undefined;
  }
}
