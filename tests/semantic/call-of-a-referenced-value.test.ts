// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** `p^()` through an alias of a reference: a block instance is called, any other value refused. */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const errors = (call: string, options = {}): string[] =>
  compile(
    `FUNCTION_BLOCK FB VAR_INPUT x : INT; END_VAR END_FUNCTION_BLOCK
TYPE RI : REF_TO INT; RF : REF_TO FB; REC : STRUCT i : RI; f : RF; END_STRUCT; END_TYPE
PROGRAM Main
VAR rec1 : REC; p : RI; pp : REF_TO RI; a : ARRAY[0..1] OF RI; f : RF; af : ARRAY[0..1] OF RF; END_VAR
${call}
END_PROGRAM
`,
    options,
  ).errors.map((e) => e.message);

describe.each([
  ["the default set", {}],
  ["the TwinCAT set", TWINCAT_PROFILE],
])("a call through an alias of a reference in %s", (_name, options) => {
  it.each([
    ["p^();", "p^"],
    ["rec1.i^();", "rec1.i^"],
    ["pp^^();", "pp^^"],
    ["a[0]^();", "a[...]^"],
  ])("%s of an INT is refused", (call, shown) => {
    expect(errors(call, options)).toEqual([
      `Cannot call '${shown}': a value of type 'INT' is not a function block instance`,
    ]);
  });

  it.each(["f^();", "rec1.f^(x := 1);", "af[1]^();"])(
    "%s of a block is called",
    (call) => {
      expect(errors(call, options)).toEqual([]);
    },
  );
});
