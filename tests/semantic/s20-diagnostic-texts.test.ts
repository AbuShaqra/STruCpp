// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 23: texts that several checks shared now name the check that
 * fired where the rules differ, and a BOOL beside a date or time gets the
 * same text in either order. One test per changed text.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const errors = (source: string, strict = false): string[] =>
  compile(source, strict ? { strict: true } : {}).errors.map((e) => e.message);

const warnings = (source: string): string[] =>
  compile(source, {}).warnings.map((e) => e.message);

describe("S20-23: comparison texts name their rule", () => {
  it("names the CHAR rule", () => {
    expect(
      errors(`PROGRAM P
VAR c : CHAR; w : WCHAR; x : BOOL; END_VAR
x := c = w;
END_PROGRAM`),
    ).toEqual([
      "Cannot compare CHAR with WCHAR; a CHAR compares only with a CHAR",
    ]);
  });

  it("names the STRING rule", () => {
    expect(
      errors(`PROGRAM P
VAR s : STRING; i : INT; x : BOOL; END_VAR
x := s = i;
END_PROGRAM`),
    ).toEqual([
      "Cannot compare STRING with INT; a STRING compares only with a STRING",
    ]);
  });

  it("names the enumeration rule", () => {
    const source = `TYPE E : (A, B); END_TYPE
PROGRAM P
VAR e : E; i : INT; x : BOOL; END_VAR
x := e = i;
END_PROGRAM`;
    expect(errors(source)).toEqual([]);
    expect(errors(source, true)).toEqual([
      "Cannot compare E with INT; an enumeration compares only with a value of its own enumeration",
    ]);
  });

  it("names the date and time rule for an error", () => {
    expect(
      errors(`PROGRAM P
VAR t : TIME; i : INT; x : BOOL; END_VAR
x := t = i;
END_PROGRAM`),
    ).toEqual([
      "Cannot compare TIME with INT; a date or time compares only with a date or time of its own kind",
    ]);
  });

  it("names the date and time rule under --strict, keeps the default warning", () => {
    const source = `PROGRAM P
VAR lt : LTIME; i : INT; x : BOOL; END_VAR
x := lt = i;
END_PROGRAM`;
    expect(errors(source, true)).toEqual([
      "Cannot compare LTIME with INT; a date or time compares only with a date or time of its own kind",
    ]);
    expect(warnings(source)).toEqual([
      "Cannot compare LTIME with INT; it compares the raw values (in their units); refused under iec-3 and --strict",
    ]);
  });
});

describe("S20-23: an enumeration given to an ordering function", () => {
  it("names the enumeration, not only the constraint", () => {
    expect(
      errors(`TYPE E : (A, B); END_TYPE
TYPE F : (C, D); END_TYPE
PROGRAM P
VAR e : E; f : F; r : E; END_VAR
r := MAX(e, f);
END_PROGRAM`),
    ).toEqual([
      "Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got E; an enumeration is not ANY_ELEMENTARY: convert it with TO_INT or the like",
    ]);
  });

  it("keeps the plain text for a pointer into ANY_ELEMENTARY", () => {
    expect(
      errors(`PROGRAM P
VAR p : POINTER TO INT; r : BOOL; END_VAR
r := EQ(p, 1.5);
END_PROGRAM`),
    ).toContain(
      "Argument 'IN1' of 'EQ' expects ANY_ELEMENTARY, got POINTER TO INT",
    );
  });
});

describe("S20-23: a PROTECTED method through a member chain", () => {
  const source = `FUNCTION_BLOCK B
METHOD PROTECTED M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR_OUTPUT b : B; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR h : H; i : INT; END_VAR
i := h.b.M();
END_FUNCTION_BLOCK
PROGRAM P
VAR h : H; i : INT; END_VAR
i := h.b.M();
END_PROGRAM`;

  it("names the other instance from a derived block", () => {
    expect(errors(source)).toContain(
      "Cannot call PROTECTED method 'M' of 'B' on another instance from 'D'; a derived block calls it on itself only",
    );
  });

  it("keeps the plain text from a block not derived from it", () => {
    expect(errors(source)).toContain(
      "Cannot call PROTECTED method 'M' of 'B' from 'PROGRAM'.",
    );
  });
});

describe("S20-23: a BOOL beside a date or time, either order", () => {
  const bool = (op: string, l: string, r: string): string =>
    `Operator '${op}' does not apply to ${l} and ${r}; a BOOL has no arithmetic with a date or time`;

  for (const op of ["/", "MOD", "*"]) {
    it(`gives the BOOL text for ${op} in both orders`, () => {
      expect(
        errors(`PROGRAM P
VAR t : TIME; b : BOOL; y : TIME; END_VAR
y := b ${op} t;
y := t ${op} b;
END_PROGRAM`),
      ).toEqual([bool(op, "BOOL", "TIME"), bool(op, "TIME", "BOOL")]);
    });
  }

  it("gives the BOOL text beside a DATE in both orders", () => {
    expect(
      errors(`PROGRAM P
VAR d : DATE; b : BOOL; y : DATE; END_VAR
y := b / d;
y := d / b;
END_PROGRAM`),
    ).toEqual([bool("/", "BOOL", "DATE"), bool("/", "DATE", "BOOL")]);
  });
});
