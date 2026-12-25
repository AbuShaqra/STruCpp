// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** A BOOL stored in an integer or REAL: no implicit conversion in Ed. 3. */
import { describe, expect, it } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const source = (body: string): string => `
TYPE SR : INT(0..10); AL : INT; REC : STRUCT i : INT; END_STRUCT; END_TYPE
FUNCTION FO : INT VAR_INPUT n : INT; END_VAR VAR_OUTPUT q : BOOL; END_VAR FO := n; END_FUNCTION
FUNCTION_BLOCK FQ VAR_INPUT n : INT; END_VAR VAR_OUTPUT q : BOOL; END_VAR
METHOD PUBLIC M : INT VAR_INPUT n : INT; END_VAR M := n; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : INT; ui : UINT; b : BOOL; w : BYTE; wd : WORD; x : REAL; f : FQ; rec1 : REC;
a : ARRAY[0..1] OF INT; sub : SR; al1 : AL; END_VAR
${body}
END_PROGRAM
`;
const messages = (
  body: string,
  options: Partial<CompileOptions>,
): { errors: string[]; warnings: string[] } => {
  const { errors, warnings } = compile(source(body), options);
  return {
    errors: errors.map((e) => e.message),
    warnings: warnings.map((w) => w.message),
  };
};

const NUMBERS: [string, string][] = [
  ["i := b;", "INT"],
  ["ui := b;", "UINT"],
  ["x := b;", "REAL"],
  ["i := TRUE;", "INT"],
  ["i := w.3;", "INT"],
  ["i := ui > 3;", "INT"],
  ["sub := b;", "INT"],
  ["al1 := b;", "INT"],
  ["rec1.i := b;", "INT"],
  ["a[0] := b;", "INT"],
  ["f.n := b;", "INT"],
  ["f(n := b);", "INT"],
  ["f(q => i);", "INT"],
  ["i := f.M(n := b);", "INT"],
  ["i := FO(n := b);", "INT"],
  ["i := FO(n := 1, q => i);", "INT"],
  ["i := FO(n := 1, ENO => i);", "INT"],
];

describe("a BOOL stored in a number", () => {
  it.each(NUMBERS)("%s", (body, type) => {
    const message = `Implicit conversion from BOOL to ${type}; convert it with BOOL_TO_${type}`;
    for (const options of [{}, TWINCAT_PROFILE]) {
      expect(messages(body, options)).toEqual({
        errors: [],
        warnings: [message],
      });
    }
    expect(messages(body, { dialect: "iec-3" })).toEqual({
      errors: [message],
      warnings: [],
    });
    expect(messages(body, { strict: true }).errors).toHaveLength(1);
  });

  it.each([
    "w := b;",
    "wd := b;",
    "b := 1;",
    "i := BOOL_TO_INT(b);",
    "i := SEL(b, 0, 1);",
    "b := w.3;",
  ])("%s has no message", (body) => {
    for (const options of [{}, TWINCAT_PROFILE, { dialect: "iec-3" }]) {
      expect(messages(body, options)).toEqual({ errors: [], warnings: [] });
    }
  });
});
