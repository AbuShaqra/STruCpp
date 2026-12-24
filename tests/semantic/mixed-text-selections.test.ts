// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * SEL, MUX, MAX, MIN and LIMIT with a STRING or CHAR beside a value of another
 * kind: one error for the one fault, whatever that value is.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const errorsOf = (statement: string): string[] =>
  compile(`TYPE S1 : STRUCT v : INT; END_STRUCT E1 : (k0, k1); A1 : ARRAY[0..1] OF INT; SR : INT(0..5); END_TYPE
FUNCTION FI : INT FI := 1; END_FUNCTION
FUNCTION FS : S1 FS.v := 1; END_FUNCTION
FUNCTION FA : A1 FA[0] := 1; END_FUNCTION
FUNCTION FE : E1 FE := k1; END_FUNCTION
PROGRAM Main
VAR i : INT; s : S1; a : A1; e : E1; p : POINTER TO INT; c : CHAR; t : STRING; sr : SR; END_VAR
${statement}
END_PROGRAM
`).errors.map((x) => x.message);

const mixesArray = (fn: string): string =>
  `'${fn}' mixes an ARRAY with a value; a selection of an ARRAY takes ARRAYs of its declared type only`;
const text = (fn: string, other: string, kind = "STRING"): string =>
  `Argument of '${fn}' is ${other} where the others are ${kind}; ${kind} does not convert implicitly`;

describe("a text beside another value in a selection", () => {
  it.each([
    ["a := SEL(TRUE, FA(), 'abc');", mixesArray("SEL")],
    ["a := SEL(TRUE, a, t);", mixesArray("SEL")],
    ["a := MUX(1, FA(), 'abc');", mixesArray("MUX")],
    ["a := SEL(TRUE, FA(), c);", mixesArray("SEL")],
    [
      "s := SEL(TRUE, FS(), 'abc');",
      "'SEL' mixes S1 and STRING; a selection takes one type",
    ],
    [
      "s := SEL(TRUE, s, c);",
      "'SEL' mixes S1 and CHAR; a selection takes one type",
    ],
    [
      "e := SEL(TRUE, FE(), 'abc');",
      "The inputs of SEL must be of one type: got E1 and STRING",
    ],
    [
      "c := SEL(TRUE, p, c);",
      "'SEL' mixes POINTER TO INT and CHAR; a selection takes one type",
    ],
    ["i := SEL(TRUE, FI(), 'abc');", text("SEL", "INT")],
    ["i := MAX('abc', i);", text("MAX", "INT")],
    ["i := MAX(t, FI());", text("MAX", "INT")],
    ["i := MIN(c, i);", text("MIN", "INT", "CHAR")],
  ])("gives one error: %s", (statement, message) => {
    expect(errorsOf(statement)).toEqual([message]);
  });

  it.each([
    ["t := MAX('abc', sr);", text("MAX", "SR")],
    ["t := SEL(TRUE, 'abc', sr);", text("SEL", "SR")],
    ["c := SEL(TRUE, c, sr);", text("SEL", "SR", "CHAR")],
    ["c := MAX(c, sr);", text("MAX", "SR", "CHAR")],
  ])("refuses a subrange beside a text: %s", (statement, message) => {
    expect(errorsOf(statement)).toEqual([message]);
  });

  it("takes values of one type", () => {
    expect(
      errorsOf(
        "t := SEL(TRUE, t, 'abc'); c := MAX(c, 'x'); a := SEL(TRUE, FA(), a); i := LEN(MUX(0, 'a', t));",
      ),
    ).toEqual([]);
  });
});
