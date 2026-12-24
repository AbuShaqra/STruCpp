// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The date and time functions of IEC 61131-3 Table 35: the overloaded ADD and
 * SUB of a date or time, and the typed names (`ADD_TIME`, `SUB_DT_DT`,
 * `MUL_LTIME`, ...). Each is checked against its row and built as the operator
 * (type-checker.ts), so it has the operator's semantics.
 */

/** One row: the operator and the short kinds of IN1 and IN2. */
export interface Table35Row {
  operator: "+" | "-";
  in1: "TIME" | "DATE" | "TOD" | "DT";
  in2: "TIME" | "DATE" | "TOD" | "DT";
}

/** The rows of the overloaded ADD and SUB, by short kinds (rows 1 to 9). */
export const TABLE35_OVERLOADED_ROWS: readonly Table35Row[] = [
  { operator: "+", in1: "TIME", in2: "TIME" },
  { operator: "+", in1: "TOD", in2: "TIME" },
  { operator: "+", in1: "DT", in2: "TIME" },
  { operator: "-", in1: "TIME", in2: "TIME" },
  { operator: "-", in1: "DATE", in2: "DATE" },
  { operator: "-", in1: "TOD", in2: "TIME" },
  { operator: "-", in1: "TOD", in2: "TOD" },
  { operator: "-", in1: "DT", in2: "TIME" },
  { operator: "-", in1: "DT", in2: "DT" },
];

/** A typed name of a row: the row and whether its arguments are the long forms. */
export interface Table35Function extends Table35Row {
  long: boolean;
}

const named = (
  operator: "+" | "-",
  in1: Table35Row["in1"],
  in2: Table35Row["in2"],
  long: boolean,
): Table35Function => ({ operator, in1, in2, long });

/** The typed names of ADD and SUB (upper-case), rows 1 to 9 a and b. */
export const TABLE35_FUNCTIONS: ReadonlyMap<string, Table35Function> = new Map([
  ["ADD_TIME", named("+", "TIME", "TIME", false)],
  ["SUB_TIME", named("-", "TIME", "TIME", false)],
  ["ADD_LTIME", named("+", "TIME", "TIME", true)],
  ["SUB_LTIME", named("-", "TIME", "TIME", true)],
  ["ADD_TOD_TIME", named("+", "TOD", "TIME", false)],
  ["ADD_DT_TIME", named("+", "DT", "TIME", false)],
  ["SUB_DATE_DATE", named("-", "DATE", "DATE", false)],
  ["SUB_TOD_TIME", named("-", "TOD", "TIME", false)],
  ["SUB_TOD_TOD", named("-", "TOD", "TOD", false)],
  ["SUB_DT_TIME", named("-", "DT", "TIME", false)],
  ["SUB_DT_DT", named("-", "DT", "DT", false)],
  ["ADD_LTOD_LTIME", named("+", "TOD", "TIME", true)],
  ["ADD_LDT_LTIME", named("+", "DT", "TIME", true)],
  ["SUB_LDATE_LDATE", named("-", "DATE", "DATE", true)],
  ["SUB_LTOD_LTIME", named("-", "TOD", "TIME", true)],
  ["SUB_LTOD_LTOD", named("-", "TOD", "TOD", true)],
  ["SUB_LDT_LTIME", named("-", "DT", "TIME", true)],
  ["SUB_LDT_LDT", named("-", "DT", "DT", true)],
]);

/** The typed names of MUL and DIV (upper-case), rows 10 and 11: a duration by a number. */
export const TABLE35_SCALING: ReadonlyMap<
  string,
  { operator: "*" | "/"; long: boolean }
> = new Map([
  ["MUL_TIME", { operator: "*", long: false }],
  ["DIV_TIME", { operator: "/", long: false }],
  ["MUL_LTIME", { operator: "*", long: true }],
  ["DIV_LTIME", { operator: "/", long: true }],
]);

/** The name pairs CONCAT_DATE_TOD's inputs are given by. */
export const CONCAT_DATE_TOD_INPUTS: readonly (readonly [string, string])[] = [
  ["DATE_IN", "TOD_IN"],
  ["IN1", "IN2"],
];

/** The long form of a short date or time kind. */
export const TABLE35_LONG: Readonly<Record<string, string>> = {
  TIME: "LTIME",
  DATE: "LDATE",
  TOD: "LTOD",
  DT: "LDT",
};

/** The result's short kind of a row (an instant minus an instant is a TIME). */
export function table35ResultKind(row: Table35Row): string {
  return row.operator === "-" && row.in1 !== "TIME" && row.in2 === row.in1
    ? "TIME"
    : row.in1;
}
