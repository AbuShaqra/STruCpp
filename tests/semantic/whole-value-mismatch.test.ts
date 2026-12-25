// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** A whole ARRAY, STRUCT or block beside a value of another kind: refused here, not by g++. */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const errors = (statement: string, options = {}): string[] =>
  compile(
    `FUNCTION_BLOCK FB VAR_INPUT v : INT; END_VAR END_FUNCTION_BLOCK
TYPE REC : STRUCT x : INT; END_STRUCT; ROW : ARRAY[0..2] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..2] OF INT; a2 : ROW; p : REF_TO INT; pa : REF_TO ROW; pe : ARRAY[0..1] OF REF_TO INT;
  f : FB; s1 : REC; b : BOOL; k : INT; txt : STRING; END_VAR
${statement}
END_PROGRAM
`,
    options,
  ).errors.map((e) => e.message);

const ARRAY_COMPARED =
  "'a' is an ARRAY, which = cannot compare; compare its elements";
const SINGLE = "Cannot assign a single value to an array";

describe.each([
  ["the default set", {}],
  ["the TwinCAT set", TWINCAT_PROFILE],
])("whole values in %s", (_name, options) => {
  it.each([
    ["a := 'a';", SINGLE],
    ["a2 := 'abc';", SINGLE],
    ["a := NULL;", SINGLE],
    ["f := NULL;", "Cannot assign NULL to FB"],
    ["s1 := NULL;", "Cannot assign NULL to REC"],
    ["b := a = p;", ARRAY_COMPARED],
    ["b := p = a;", ARRAY_COMPARED],
    [
      "FOR k := a TO 3 DO b := TRUE; END_FOR",
      "FOR start value type ARRAY OF INT is not compatible with control variable type INT",
    ],
  ])("refuses %s", (statement, message) => {
    expect(errors(statement, options)).toEqual([message]);
  });

  it("takes NULL and texts where they belong", () => {
    expect(
      errors(
        "p := NULL; pa := NULL; pe[1] := NULL; txt := 'a'; b := pa = REF(a2); b := pe[1] = p; pa^ := a2;",
        options,
      ),
    ).toEqual([]);
  });
});
