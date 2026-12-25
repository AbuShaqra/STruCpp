// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** SEL and MUX of an unsigned input beside a signed one, taken as signed in the TwinCAT set. */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const warnings = (statement: string, options = {}): string[] => {
  const result = compile(
    `PROGRAM Main VAR ud : UDINT; ul : ULINT; dw : DWORD; us : USINT; d : DINT; i : INT; l : LINT; t : BOOL; END_VAR
${statement}
END_PROGRAM
`,
    options,
  );
  expect(result.errors).toEqual([]);
  return result.warnings.map((w) => w.message);
};

describe("a selection that makes a large unsigned value negative", () => {
  it.each([
    ["l := SEL(t, ud, d);", "SEL takes a UDINT as DINT", "2147483648"],
    ["l := MUX(1, d, dw, 3);", "MUX takes a DWORD as DINT", "2147483648"],
    ["l := SEL(t, ul, l);", "SEL takes a ULINT as LINT", "9223372036854775808"],
  ])("%s warns in the TwinCAT set", (statement, start, from) => {
    expect(warnings(statement, TWINCAT_PROFILE)).toEqual([
      `${start} beside a signed value: from ${from} on it becomes negative; convert one of them`,
    ]);
  });

  it.each([
    "l := SEL(t, us, i);",
    "l := SEL(t, UDINT#5, d);",
    "ud := SEL(t, ud, 5);",
    "l := SEL(t, UDINT_TO_LINT(ud), d);",
  ])("%s does not", (statement) => {
    expect(warnings(statement, TWINCAT_PROFILE)).toEqual([]);
  });

  it("keeps the value in the default set, without a warning", () => {
    expect(warnings("l := SEL(t, ud, d);")).toEqual([]);
  });
});
