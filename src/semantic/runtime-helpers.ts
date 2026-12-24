// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The date and time helpers of the C++ runtime a program can call though no
 * library declares them (`GT_TIME(a, b)`, `ADD_DT(d, t)`, `TIME_TO_US(t)`):
 * their inputs and results, so that a call is checked and its named arguments
 * bound as those of a declared FUNCTION. The names Table 35 defines are in
 * table35-functions.ts.
 */

import { isEnEnoArgument } from "../ast-utils.js";
import type { Argument } from "../frontend/ast.js";
import type { StdFunctionParam } from "./std-function-registry.js";

/** A date or time kind by its short name; the long form is taken too. */
export type HelperKind = "TIME" | "DATE" | "TOD" | "DT";

/** An input: the kinds it takes, "INTEGER" for an integer or a bit string. */
export interface HelperInput {
  name: string;
  takes: readonly (HelperKind | "INTEGER")[];
  optional?: boolean;
}

export interface RuntimeHelper {
  inputs: readonly HelperInput[];
  /** A kind is of the length (short or long) of the first input. */
  result: HelperKind | "LDATE" | "BOOL" | "LINT";
}

const one = (
  kind: HelperKind | "INTEGER",
  result: RuntimeHelper["result"],
): RuntimeHelper => ({ inputs: [{ name: "IN", takes: [kind] }], result });

const two = (
  first: HelperKind,
  second: HelperInput["takes"],
  result: RuntimeHelper["result"],
): RuntimeHelper => ({
  inputs: [
    { name: "IN1", takes: [first] },
    { name: "IN2", takes: second },
  ],
  result,
});

const integers = (
  result: HelperKind,
  names: readonly string[],
  optional: readonly string[] = [],
): RuntimeHelper => ({
  inputs: [
    ...names.map((name) => ({ name, takes: ["INTEGER"] as const })),
    ...optional.map((name) => ({
      name,
      takes: ["INTEGER"] as const,
      optional: true,
    })),
  ],
  result,
});

const KINDS: readonly HelperKind[] = ["TIME", "DATE", "TOD", "DT"];

export const RUNTIME_HELPERS: ReadonlyMap<string, RuntimeHelper> = new Map([
  ...["GT", "GE", "EQ", "LE", "LT", "NE"].flatMap((op) =>
    KINDS.map((kind): [string, RuntimeHelper] => [
      `${op}_${kind}`,
      two(kind, [kind], "BOOL"),
    ]),
  ),
  ["ABS_TIME", one("TIME", "TIME")],
  ["DIVTIME", two("TIME", ["TIME"], "LINT")],
  ["ADD_DATE", two("DATE", ["INTEGER"], "DATE")],
  ["SUB_DATE", two("DATE", ["INTEGER"], "DATE")],
  ["ADD_TOD", two("TOD", ["TIME", "INTEGER"], "TOD")],
  ["SUB_TOD", two("TOD", ["TIME", "INTEGER"], "TOD")],
  ["ADD_DT", two("DT", ["TIME", "INTEGER"], "DT")],
  ["SUB_DT", two("DT", ["TIME", "INTEGER"], "DT")],
  ["DIFF_DATE", two("DATE", ["DATE"], "LINT")],
  ["DIFF_TOD", two("TOD", ["TOD"], "LINT")],
  ["DIFF_DT", two("DT", ["DT"], "LINT")],
  ["DATE_OF_DT", one("DT", "DATE")],
  ["TOD_OF_DT", one("DT", "TOD")],
  ["TIME_TO_D", one("TIME", "LINT")],
  ["TIME_TO_H", one("TIME", "LINT")],
  ["TIME_TO_M", one("TIME", "LINT")],
  ["TIME_TO_US", one("TIME", "LINT")],
  ["TIME_TO_NS", one("TIME", "LINT")],
  ["DATE_TO_DAYS", one("DATE", "LINT")],
  ["DATE_TO_SECONDS", one("DATE", "LINT")],
  ["DATE_TO_NS", one("DATE", "LINT")],
  ["TOD_TO_MS", one("TOD", "LINT")],
  ["TOD_TO_NS", one("TOD", "LINT")],
  ["DT_TO_SECONDS", one("DT", "LINT")],
  ["DT_TO_MS", one("DT", "LINT")],
  ["DT_TO_NS", one("DT", "LINT")],
  ["DATE_FROM_DAYS", one("INTEGER", "DATE")],
  ["DATE_FROM_SECONDS", one("INTEGER", "DATE")],
  ["DATE_FROM_NS", one("INTEGER", "LDATE")],
  ["DATE_FROM_YMD", integers("DATE", ["YEAR", "MONTH", "DAY"])],
  ["TOD_FROM_MS", one("INTEGER", "TOD")],
  ["TOD_FROM_NS", one("INTEGER", "TOD")],
  [
    "TOD_FROM_HMS",
    integers("TOD", ["HOUR", "MINUTE", "SECOND"], ["MILLISECOND"]),
  ],
  ["DT_FROM_SECONDS", one("INTEGER", "DT")],
  ["DT_FROM_NS", one("INTEGER", "DT")],
  [
    "DT_FROM_COMPONENTS",
    integers(
      "DT",
      ["YEAR", "MONTH", "DAY", "HOUR", "MINUTE", "SECOND"],
      ["MILLISECOND", "MICROSECOND", "NANOSECOND"],
    ),
  ],
]);

/**
 * The parameters the arguments of a call of helper `name` are bound to: its
 * inputs, the optional ones only as far as the call gives them. Undefined for
 * a name that is no helper.
 */
export function runtimeHelperParams(
  name: string,
  args: readonly Argument[],
): StdFunctionParam[] | undefined {
  const helper = RUNTIME_HELPERS.get(name);
  if (helper === undefined) return undefined;
  const given = args.filter((a) => !isEnEnoArgument(a));
  const named = new Set(given.map((a) => a.name?.toUpperCase()));
  let count = helper.inputs.length;
  while (
    count > given.length &&
    helper.inputs[count - 1]!.optional === true &&
    !named.has(helper.inputs[count - 1]!.name)
  ) {
    count--;
  }
  return helper.inputs.slice(0, count).map(({ name: input }) => ({
    name: input,
    constraint: "ANY",
    isByRef: false,
  }));
}
