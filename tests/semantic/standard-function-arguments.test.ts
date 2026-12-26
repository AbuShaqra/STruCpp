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
import { TWINCAT_WITHOUT_LIBRARIES } from "../support/twincat-profile.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";

const TWINCAT = JSON.parse(
  readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf8",
  ),
) as DialectProfile;

const IEC: Partial<CompileOptions> = { dialect: "iec-3" };
const TC: Partial<CompileOptions> = {
  dialectIO: nodeDialectIO,
  dialect: TWINCAT,
};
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

/** `r := <expression>` for a result of the given type. */
const call = (
  expression: string,
  type: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } =>
  messages(`res := ${expression};`, options, `res : ${type};`);

describe("shift counts, selectors, lengths and positions", () => {
  it.each([
    ["SHL(w, b)", "WORD", "Argument 'N' of 'SHL' expects ANY_INT, got BOOL"],
    [
      "ROR(w, i > 3)",
      "WORD",
      "Argument 'N' of 'ROR' expects ANY_INT, got BOOL",
    ],
    ["SHR(w, 1.5)", "WORD", "Argument 'N' of 'SHR' expects ANY_INT, got REAL"],
    ["ROL(w, re)", "WORD", "Argument 'N' of 'ROL' expects ANY_INT, got REAL"],
    ["MUX(b, 1, 2)", "INT", "Argument 'K' of 'MUX' expects ANY_INT, got BOOL"],
    [
      "MUX(K := re, IN0 := 1, IN1 := 2)",
      "INT",
      "Argument 'K' of 'MUX' expects ANY_INT, got REAL",
    ],
    [
      "LEFT(s, b)",
      "STRING",
      "Argument 'L' of 'LEFT' expects ANY_INT, got BOOL",
    ],
    [
      "MID(s, 2, b)",
      "STRING",
      "Argument 'P' of 'MID' expects ANY_INT, got BOOL",
    ],
  ])("refuses %s in every set", (expression, type, text) => {
    for (const options of [{}, IEC, TWINCAT_WITHOUT_LIBRARIES]) {
      expect(call(expression, type, options).errors).toEqual([
        expect.stringContaining(text),
      ]);
    }
  });

  it("takes every integer type as a shift count, and a bit string but under --strict", () => {
    expect(call("SHL(w, d)", "WORD")).toEqual(CLEAN);
    expect(call("ROL(w, LINT#3)", "WORD", STRICT)).toEqual(CLEAN);
    expect(call("SHL(w, yb)", "WORD", IEC)).toEqual(CLEAN);
    expect(call("SHL(w, yb)", "WORD", STRICT).errors).toEqual([
      "Implicit conversion from BYTE to INT is not allowed; use BYTE_TO_INT",
    ]);
  });

  it("warns of a REAL string length, an error under iec-3", () => {
    const { errors, warnings } = call("LEFT(s, re)", "STRING");
    expect(errors).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(call("LEFT(s, re)", "STRING", IEC).errors).toHaveLength(1);
  });

  it.each([
    ["SHL(w, -1)", "SHL by the negative count -1"],
    ["ROL(w, INT#-2)", "ROL by the negative count -2"],
  ])("warns of %s, an error under iec-3 and --strict", (expression, text) => {
    for (const options of [{}, TC]) {
      const { errors, warnings } = call(expression, "WORD", options);
      expect(errors).toEqual([]);
      expect(warnings).toEqual([expect.stringContaining(text)]);
    }
    for (const options of [IEC, STRICT]) {
      expect(call(expression, "WORD", options).errors).toEqual([
        expect.stringContaining(text),
      ]);
    }
  });

  it("sees the negative count of a constant and in a STRUCT default", () => {
    const shifted = messages(
      "w := SHL(w, down);",
      {},
      "",
      "VAR_GLOBAL CONSTANT down : INT := -3; END_VAR",
    );
    expect(shifted.warnings).toEqual([
      expect.stringContaining("SHL by the negative count -3"),
    ]);
    expect(
      messages(
        "",
        IEC,
        "x : Rec;",
        "TYPE Rec : STRUCT f : WORD := SHL(WORD#1, -1); END_STRUCT; END_TYPE",
      ).errors,
    ).toHaveLength(1);
  });
});

describe("BOOL beside a number", () => {
  it.each([
    ["MAX(b, i)", "INT", "MAX"],
    ["MIN(b, re)", "REAL", "MIN"],
    ["MAX(b, 4)", "INT", "MAX"],
    ["MAX(i, d, i > 3)", "DINT", "MAX"],
    ["LIMIT(b, i, i)", "INT", "LIMIT"],
  ])("refuses %s in every set", (expression, type, name) => {
    for (const options of [{}, IEC, TC]) {
      expect(call(expression, type, options).errors).toEqual([
        expect.stringContaining(
          `The inputs of '${name}' are of one type, and a BOOL is no `,
        ),
      ]);
    }
    expect(call(expression, type, STRICT).errors[0]).toMatch(
      /^Implicit conversion from BOOL to (INT|REAL) is not allowed/,
    );
  });

  it.each([
    ["SEL(b, b, i)", "INT"],
    ["MUX(1, b, 3)", "INT"],
    ["GT(b, i)", "BOOL"],
    ["EQ(i, b)", "BOOL"],
  ])("warns of %s, an error under iec-3", (expression, type) => {
    for (const options of [{}, TC]) {
      const { errors, warnings } = call(expression, type, options);
      expect(errors).toEqual([]);
      expect(warnings).toEqual([expect.stringContaining("a BOOL is no INT")]);
    }
    expect(call(expression, type, IEC).errors).toHaveLength(1);
  });

  it("takes 0, 1 and a bit string beside a BOOL", () => {
    expect(call("MAX(b, 1)", "BOOL")).toEqual(CLEAN);
    expect(call("EQ(b, 0)", "BOOL", IEC)).toEqual(CLEAN);
    expect(call("SEL(b, b, 0)", "BOOL")).toEqual(CLEAN);
    expect(call("MAX(b, yb)", "BYTE")).toEqual(CLEAN);
  });
});

describe("ABS of a bit string, NE of three inputs", () => {
  it("warns of ABS(BYTE), an error under iec-3 and --strict, taken with unsigned_abs", () => {
    const text = "Argument 'IN' of 'ABS' expects ANY_NUM, got BYTE";
    expect(call("ABS(yb)", "BYTE")).toEqual({
      errors: [],
      warnings: [expect.stringContaining(text)],
    });
    expect(call("ABS(yb)", "BYTE", TC)).toEqual(CLEAN);
    for (const options of [IEC, STRICT]) {
      expect(call("ABS(yb)", "BYTE", options).errors).toEqual([
        expect.stringContaining(text),
      ]);
    }
  });

  it("refuses a third input of NE, which is not extensible", () => {
    expect(call("NE(1, 2, 1)", "BOOL").errors).toEqual([
      "'NE' requires 2 argument(s), got 3",
    ]);
    expect(call("NE(1, 2)", "BOOL")).toEqual(CLEAN);
    expect(call("EQ(1, 2, 1)", "BOOL")).toEqual(CLEAN);
  });
});
