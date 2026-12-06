// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 13: the --strict hint for an implicit conversion names a function
 * that exists. `__XWORD` has no typed `__XWORD_TO_<T>` conversions, so the
 * hint for it is `TO_<T>`; elementary sources keep `<S>_TO_<T>`.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { conversionFunctionFor } from "../../src/semantic/std-function-registry.js";

const program = (body: string): string => `PROGRAM MAIN
VAR x : INT; u : UDINT; l : LWORD; d : DINT; i : INT; ul : ULINT; li : LINT; END_VAR
${body}
END_PROGRAM`;

const messages = (body: string, strict: boolean): string[] =>
  compile(program(body), { strict }).errors.map((e) => e.message);

describe("S20 item 13: conversion hint", () => {
  it("hints TO_<T> for an __XWORD source", () => {
    expect(messages("ul := LWORD_TO_ULINT(ADR(x));", true)).toEqual([
      "Implicit conversion from __XWORD to LWORD is not allowed; use TO_LWORD",
    ]);
  });

  it("hints TO_<T> for an __XWORD source into a non-bit type", () => {
    expect(messages("li := TIME_TO_LINT(ADR(x));", true)).toEqual([
      "Implicit conversion from __XWORD to TIME is not allowed; use TO_TIME",
    ]);
    expect(messages("li := TIME_TO_LINT(TO_TIME(ADR(x)));", true)).toEqual([]);
  });

  it("the hinted form compiles in every mode", () => {
    const body = "ul := LWORD_TO_ULINT(TO_LWORD(ADR(x)));";
    expect(messages(body, true)).toEqual([]);
    expect(messages(body, false)).toEqual([]);
  });

  it("keeps <S>_TO_<T> for an elementary source, and that form compiles", () => {
    expect(messages("i := d;", true)).toEqual([
      "Implicit conversion from DINT to INT is not allowed; use DINT_TO_INT",
    ]);
    expect(messages("i := DINT_TO_INT(d);", true)).toEqual([]);
  });

  it("names a resolvable function for each pairing", () => {
    expect(conversionFunctionFor("__XWORD", "LWORD")).toBe("TO_LWORD");
    expect(conversionFunctionFor("dint", "int")).toBe("DINT_TO_INT");
    expect(conversionFunctionFor("__XWORD", "TIME")).toBe("TO_TIME");
  });
});
