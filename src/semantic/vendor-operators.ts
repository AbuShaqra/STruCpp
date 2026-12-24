// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Built-in operators beyond IEC 61131-3, each enabled by a dialect feature:
 *
 * - `__ISVALIDREF(r)` (feature reference_to): TRUE when the REFERENCE TO
 *   variable `r` is bound.
 * - `XSIZEOF(x)` (feature vendor_operators): the size of `x` in bytes, as
 *   SIZEOF gives it, of the pointer-sized unsigned type (ULINT on the 64-bit
 *   target).
 *
 * A POU, variable or FUNCTION of the same name wins, and with the feature off
 * the name means what it meant before. See docs/DIALECTS.md.
 */

import { FEATURES, type FeatureDef } from "../dialect.js";
import type {
  FunctionCallExpression,
  VendorOperator,
} from "../frontend/ast.js";

/** The feature each operator needs. */
const OPERATOR_FEATURES: ReadonlyMap<string, FeatureDef> = new Map<
  VendorOperator,
  FeatureDef
>([
  ["__ISVALIDREF", FEATURES.reference_to],
  ["XSIZEOF", FEATURES.vendor_operators],
  ["__QUERYINTERFACE", FEATURES.query_interface],
  ["__QUERYPOINTER", FEATURES.query_pointer],
]);

/** The operator an upper-case call name spells, if any. */
export function vendorOperatorNamed(
  nameUpper: string,
): VendorOperator | undefined {
  return OPERATOR_FEATURES.has(nameUpper)
    ? (nameUpper as VendorOperator)
    : undefined;
}

/** The dialect feature an operator needs. */
export function vendorOperatorFeature(op: VendorOperator): FeatureDef {
  return OPERATOR_FEATURES.get(op)!;
}

/** The elementary result type of an operator. */
export function vendorOperatorResultType(op: VendorOperator): string {
  return op === "XSIZEOF" ? "ULINT" : "BOOL";
}

/** The runtime helper a query operator lowers to. */
export function queryOperatorCpp(op: VendorOperator): string | undefined {
  return op === "__QUERYINTERFACE"
    ? "query_interface"
    : op === "__QUERYPOINTER"
      ? "query_pointer"
      : undefined;
}

/**
 * The error for a call of `op` whose arguments do not fit, or undefined.
 * `isReferenceTo` is true for a REFERENCE TO variable, else says what the argument is.
 */
export function vendorOperatorArgumentError(
  expr: FunctionCallExpression,
  op: VendorOperator,
  isReferenceTo: (
    arg: FunctionCallExpression["arguments"][number],
  ) => true | string,
): string | undefined {
  const args = expr.arguments;
  if (args.length !== 1) {
    return `${op} takes one argument, got ${args.length}`;
  }
  if (args[0]!.name !== undefined || args[0]!.isOutput) {
    return `${op} takes its argument without a name`;
  }
  if (op === "__ISVALIDREF") {
    const found = isReferenceTo(args[0]!);
    if (found !== true) return `${op} needs a REFERENCE TO variable; ${found}`;
  }
  return undefined;
}

/** The C++ of an operator call; `arg` is its argument (the reference itself for `__ISVALIDREF`). */
export function vendorOperatorCpp(
  op: VendorOperator,
  args: readonly string[],
  queryPointerAddress = false,
  queryInstance = false,
): string {
  const query = queryOperatorCpp(op);
  if (query !== undefined) {
    const helper = queryPointerAddress ? "query_pointer_address" : query;
    const [source = "", ...rest] = args;
    return `static_cast<IEC_BOOL>(strucpp::${helper}(${[queryInstance ? `strucpp::query_source(${source})` : source, ...rest].join(", ")}))`;
  }
  const arg = args[0] ?? "";
  // The size is the type's: a pointer on the way may be NULL (no lambda in a C++17 decltype)
  if (op === "XSIZEOF" && arg.includes("iec_deref(") && !arg.includes("[")) {
    return `static_cast<IEC_ULINT>(strucpp::iec_size_of_type<std::decay_t<decltype(${arg})>>::value)`;
  }
  return op === "XSIZEOF"
    ? `static_cast<IEC_ULINT>(IEC_SIZEOF(${arg}))`
    : `(!(${arg}).is_null())`;
}
