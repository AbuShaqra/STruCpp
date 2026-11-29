// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A duration, date or string bound to a subrange input, and a subrange bound
 * to (or stored in) one of them: refused, as C++ converts neither; an
 * integer into a subrange input is not.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const errorsOf = (body: string): string[] =>
  compile(
    `TYPE SR : INT(0..100); END_TYPE
FUNCTION F : INT VAR_INPUT s : SR; END_VAR F := s; END_FUNCTION
FUNCTION G : DINT VAR_INPUT t : TIME; END_VAR G := TIME_TO_DINT(t); END_FUNCTION
FUNCTION_BLOCK FBT VAR_INPUT t : TIME; s : SR; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR t : TIME := T#5ms; s : SR := 7; i : INT := 3; fb : FBT; o : INT; p : DINT; st : STRING; END_VAR
${body}
END_PROGRAM
`,
  ).errors.map((e) => `${e.line}: ${e.message}`);

describe("subranges and durations, dates and strings as arguments", () => {
  it("refuses a TIME into a subrange input and a subrange into a TIME input", () => {
    expect(errorsOf("o := F(t);\np := G(s);")).toEqual([
      "7: Cannot assign TIME to INT",
      "8: Cannot assign INT to TIME",
    ]);
  });

  it("refuses them as FB inputs, and a STRING into a subrange input", () => {
    expect(errorsOf("fb(t := s, s := t);\no := F(st);")).toEqual([
      "7: Cannot assign INT to TIME",
      "7: Cannot assign TIME to INT",
      "8: Cannot assign STRING to INT",
    ]);
  });

  it("refuses a subrange stored in a TIME", () => {
    expect(errorsOf("t := s;")).toEqual(["7: Cannot assign INT to TIME"]);
  });

  it("accepts an integer into a subrange input", () => {
    expect(errorsOf("o := F(i);\nfb(s := i);")).toEqual([]);
  });
});
