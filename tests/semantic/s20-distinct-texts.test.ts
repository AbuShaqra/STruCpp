// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 6: each check that shared a diagnostic text with another one now
 * has its own, so a message names the check that fired. One test per site.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const REFS = ["+reference_to", "+ref_assign"];

const errors = (source: string, features?: string[]): string[] =>
  compile(source, features ? { features } : {}).errors.map((e) => e.message);

describe("S20-6: operator texts on date and time operands", () => {
  it("names AND, OR and XOR of a date or time operand", () => {
    expect(
      errors(`PROGRAM P
VAR t : TIME; x : TIME; END_VAR
x := t XOR 16#F0;
END_PROGRAM`),
    ).toEqual([
      "Operator 'XOR' does not apply to TIME and INT; AND, OR and XOR take no date or time operand",
    ]);
  });

  it("names a BOOL beside a date or time", () => {
    expect(
      errors(`PROGRAM P
VAR t : TIME; b : BOOL; y : TIME; END_VAR
y := t - b;
END_PROGRAM`),
    ).toEqual([
      "Operator '-' does not apply to TIME and BOOL; a BOOL has no arithmetic with a date or time",
    ]);
  });

  it("keeps the plain text for / and MOD of two date or time kinds", () => {
    expect(
      errors(`PROGRAM P
VAR d : DATE; t : TIME; x : DATE; END_VAR
x := d MOD t;
END_PROGRAM`),
    ).toEqual(["Operator 'MOD' does not apply to DATE and TIME"]);
  });
});

describe("S20-6: REF_TO initializer texts", () => {
  it("names a global REF_TO initial value", () => {
    expect(
      errors(
        `VAR_GLOBAL x : INT; q : REF_TO INT := x; END_VAR
PROGRAM M
END_PROGRAM`,
        REFS,
      ),
    ).toEqual([
      "A global REF_TO initial value takes only NULL, REF(...), ADR(...) or a REF_TO value of the same type; assign 'q' in the body instead",
    ]);
  });

  it("gives an inline REF_TO and a TYPE alias of one the same text", () => {
    const local = (decl: string): string[] =>
      errors(`TYPE RI : REF_TO INT; END_TYPE
PROGRAM M
VAR x : INT; ${decl} END_VAR
END_PROGRAM`);
    const message =
      "The initial value of the REF_TO 'r' is REF(...) of a variable or NULL; assign 'r' in the body instead";
    expect(local("r : REF_TO INT := 5;")).toEqual([message]);
    expect(local("r : RI := 5;")).toEqual([message]);
  });
});

describe("S20-6: REF_TO target type texts", () => {
  const HEADER = `PROGRAM M
VAR xi : INT; ri : REF_TO INT; rd : REF_TO DINT; rr : REF_TO REF_TO INT; END_VAR
`;

  it("names a reference stored into a REF_TO of another type", () => {
    expect(errors(`${HEADER}rd := ri;\nEND_PROGRAM`)).toEqual([
      "Cannot assign REF_TO INT to REF_TO DINT: a REF_TO can only hold a reference to its declared type",
    ]);
  });

  it("names an address of another type taken into a REF_TO", () => {
    expect(errors(`${HEADER}rr := REF(xi);\nEND_PROGRAM`)).toEqual([
      "Cannot assign REF_TO INT to REF_TO REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("gives a reference passed to a REF_TO input the same text as an address", () => {
    const source = `FUNCTION G : INT
VAR_INPUT i : REF_TO INT; END_VAR
G := 0;
END_FUNCTION
${HEADER}xi := G(i := rd);
END_PROGRAM`;
    expect(errors(source, REFS)).toContain(
      "Cannot assign REF_TO DINT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    );
  });

  it("names a function's REF_TO output captured into another REF_TO", () => {
    expect(
      errors(
        `FUNCTION FOI : INT
VAR_OUTPUT o : REF_TO INT; END_VAR
FOI := 1;
END_FUNCTION
PROGRAM M
VAR q : REF_TO DINT; n : INT; END_VAR
n := FOI(o => q);
END_PROGRAM`,
        REFS,
      ),
    ).toEqual([
      "Cannot assign REF_TO INT to REF_TO DINT: a function or method's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
  });

  it("names an FB's REF_TO output captured into another REF_TO", () => {
    expect(
      errors(
        `FUNCTION_BLOCK FBR
VAR_OUTPUT o : REF_TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM M
VAR u : FBR; q : REF_TO DINT; END_VAR
u(o => q);
END_PROGRAM`,
        REFS,
      ),
    ).toEqual([
      "Cannot assign REF_TO INT to REF_TO DINT: a function block's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
  });

  it("names a function's REF_TO output captured into a REFERENCE TO", () => {
    expect(
      errors(
        `FUNCTION FOI : INT
VAR_OUTPUT o : REF_TO INT; END_VAR
FOI := 1;
END_FUNCTION
TYPE MR : REFERENCE TO INT; END_TYPE
PROGRAM M
VAR i : INT; r : MR; n : INT; END_VAR
r REF= i;
n := FOI(o => r);
END_PROGRAM`,
        REFS,
      ),
    ).toEqual([
      "Cannot assign REF_TO INT to 'r': a function or method's REF_TO output needs a REF_TO variable or a 64-bit integer",
    ]);
  });

  it("names an FB's REF_TO output captured into a REFERENCE TO", () => {
    expect(
      errors(
        `FUNCTION_BLOCK FBR
VAR_OUTPUT o : REF_TO INT; END_VAR
END_FUNCTION_BLOCK
TYPE MR : REFERENCE TO INT; END_TYPE
PROGRAM M
VAR u : FBR; i : INT; r : MR; END_VAR
r REF= i;
u(o => r);
END_PROGRAM`,
        REFS,
      ),
    ).toEqual([
      "Cannot assign REF_TO INT to 'r': a function block's REF_TO output needs a REF_TO variable or a 64-bit integer",
    ]);
  });
});
