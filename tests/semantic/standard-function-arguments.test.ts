// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Arguments the standard functions do not take: conversions without a
 * meaning, shift counts and selectors that are no integer, BOOL beside a
 * number, numeric functions of a bit string. The accepted forms and their
 * values are in tests/integration/standard-function-checks-e2e.test.ts.
 */
import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";

const TWINCAT = JSON.parse(
  readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf8",
  ),
) as DialectProfile;

const IEC: Partial<CompileOptions> = { dialect: "iec-3" };
const TC: Partial<CompileOptions> = { dialect: TWINCAT };
const STRICT: Partial<CompileOptions> = { strict: true };

const VARS = `b : BOOL; yb : BYTE; w : WORD; i : INT; d : DINT; re : REAL; t : TIME; dat : DATE;
to1 : TOD; ldat : LDATE; c : CHAR; s : STRING;`;

/** The messages for `body` in a PROGRAM with VARS and `declarations`. */
function messages(
  body: string,
  options: Partial<CompileOptions> = {},
  declarations = "",
  pous = "",
): { errors: string[]; warnings: string[] } {
  const result = compile(
    `${pous}\nPROGRAM Main\nVAR ${VARS} ${declarations} END_VAR\n${body}\nEND_PROGRAM\n`,
    options,
  );
  return {
    errors: result.errors.map((e) => e.message),
    warnings: result.warnings.map((w) => w.message),
  };
}

const CLEAN = { errors: [], warnings: [] };

describe("conversions without a meaning", () => {
  const toChar =
    "'TIME_TO_CHAR': IEC 61131-3 defines no conversion of TIME to CHAR; convert it to a STRING with TIME_TO_STRING";

  it.each([{}, IEC, TC, STRICT])(
    "refuses a date or time into a character in every set (%o)",
    (options) => {
      expect(messages("c := TIME_TO_CHAR(t);", options).errors).toEqual([
        toChar,
      ]);
      expect(messages("c := TO_CHAR(ldat);", options).errors).toHaveLength(1);
    },
  );

  it.each([
    [
      "a STRUCT default",
      "x : Rec;",
      "TYPE Rec : STRUCT f : CHAR := TIME_TO_CHAR(T#5ms); END_STRUCT; END_TYPE",
    ],
    [
      "a TYPE default",
      "x : Ch;",
      "TYPE Ch : CHAR := TIME_TO_CHAR(T#5ms); END_TYPE",
    ],
    [
      "an array initializer",
      "x : ARRAY[0..1] OF CHAR := [TIME_TO_CHAR(T#5ms)];",
      "",
    ],
    ["an initial value", "x : CHAR := TIME_TO_CHAR(T#5ms);", ""],
  ])("refuses it in %s", (_, declarations, pous) => {
    expect(messages("", {}, declarations, pous).errors).toEqual([toChar]);
  });

  it.each([
    ["to1 := DATE_TO_TOD(dat);", "DATE to TOD"],
    ["to1 := TO_TOD(ldat);", "LDATE to TOD"],
    ["dat := TOD_TO_DATE(to1);", "TOD to DATE"],
    ["t := BOOL_TO_TIME(b);", "BOOL to TIME"],
    ["t := CHAR_TO_TIME(c);", "CHAR to TIME"],
  ])("warns of %s, an error under iec-3 and --strict", (body, pair) => {
    const text = `has no meaning: IEC 61131-3 defines no conversion of ${pair}`;
    for (const options of [{}, TC]) {
      const { errors, warnings } = messages(body, options);
      expect(errors).toEqual([]);
      expect(warnings).toEqual([expect.stringContaining(text)]);
    }
    for (const options of [IEC, STRICT]) {
      expect(messages(body, options).errors).toEqual([
        expect.stringContaining(text),
      ]);
    }
  });

  it("keeps the conversions of Tables 22 to 27 and the documented ones", () => {
    const body = `dat := DT_TO_DATE(DT#2020-01-01-00:00:00); to1 := DT_TO_TOD(DT#2020-01-01-00:00:00);
dat := TIME_TO_DATE(t); t := DATE_TO_TIME(dat); t := TOD_TO_TIME(to1); to1 := TIME_TO_TOD(t);
t := INT_TO_TIME(i); c := INT_TO_CHAR(65); c := STRING_TO_CHAR(s); s := DATE_TO_STRING(dat);`;
    expect(messages(body)).toEqual(CLEAN);
    expect(messages(body, IEC)).toEqual(CLEAN);
  });

  it("leaves a user FUNCTION of such a name alone", () => {
    expect(
      messages(
        "i := TIME_TO_CHAR(t);",
        {},
        "",
        "FUNCTION TIME_TO_CHAR : INT VAR_INPUT t : TIME; END_VAR TIME_TO_CHAR := 7; END_FUNCTION",
      ).errors,
    ).toEqual([]);
  });
});

describe("arguments in initial values", () => {
  it.each([
    [
      "x : Rec;",
      "TYPE Rec : STRUCT f : REAL := SQRT(WORD#3); END_STRUCT; END_TYPE",
      "expects ANY_REAL, got WORD",
    ],
    ["x : ARRAY[0..1] OF INT := [ABS(TRUE)];", "", "expects ANY_NUM, got BOOL"],
    [
      "x : Num;",
      "TYPE Num : INT := MAX(1, T#5ms); END_TYPE",
      "MAX cannot compare INT with TIME",
    ],
  ])("checks %s %s", (declarations, pous, text) => {
    expect(messages("", {}, declarations, pous).errors).toEqual([
      expect.stringContaining(text),
    ]);
  });
});
