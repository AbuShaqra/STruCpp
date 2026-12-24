// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A METHOD or PROPERTY whose declared type is POINTER TO gives an address, not
 * an integer of its target type: it may be stored in a POINTER TO.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";

const REFUSED =
  "An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0";

const BLOCKS = `INTERFACE I_B
METHOD GetB : POINTER TO INT
END_METHOD
END_INTERFACE
INTERFACE I_P EXTENDS I_B
METHOD GetP : POINTER TO INT
END_METHOD
METHOD GetI : INT
END_METHOD
PROPERTY P : POINTER TO INT
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB_H IMPLEMENTS I_P
VAR x : INT; t : POINTER TO INT; END_VAR
METHOD GetB : POINTER TO INT
GetB := ADR(x);
END_METHOD
METHOD GetP : POINTER TO INT
GetP := ADR(x);
END_METHOD
METHOD GetI : INT
GetI := x;
END_METHOD
PROPERTY P : POINTER TO INT
GET
P := ADR(x);
END_GET
END_PROPERTY
t := GetP();
t := P;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_D EXTENDS FB_H
t := GetP();
t := SUPER^.GetP();
END_FUNCTION_BLOCK
FUNCTION TK : INT
VAR_INPUT p : POINTER TO INT; END_VAR
TK := p^;
END_FUNCTION
`;

const errors = (statement: string): string[] =>
  compile(
    `${BLOCKS}PROGRAM Main
VAR g : I_P; h : FB_H; t : POINTER TO INT; k : INT; END_VAR
${statement}
END_PROGRAM
`,
    { features: ["+property"] },
  ).errors.map((e) => e.message);

describe("a METHOD or PROPERTY giving a POINTER TO", () => {
  it.each([
    "t := h.GetP();",
    "t := g.GetP();",
    "t := g.GetB();",
    "t := (g.GetP());",
    "t := h.P;",
    "t := g.P;",
    "k := TK(g.GetP()) + TK(h.P);",
    "t := h.GetP() + 2;",
    "t := h.GetP() - 2;",
    "t := h.P + 2;",
  ])("accepts %s", (statement) => {
    expect(errors(statement)).toEqual([]);
  });

  it.each(["t := h.GetI();", "t := g.GetI();"])("refuses %s", (statement) => {
    expect(errors(statement)).toEqual([REFUSED]);
  });

  it("keeps POINTER TO and REF_TO results apart", () => {
    const mixed = (statement: string): string[] =>
      compile(
        `FUNCTION_BLOCK FB_R
VAR x : INT; END_VAR
METHOD GetP : POINTER TO INT
GetP := ADR(x);
END_METHOD
METHOD GetR : REF_TO INT
GetR := REF(x);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_IN
VAR_INPUT p : POINTER TO INT; r : REF_TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : FB_R; f : FB_IN; t : POINTER TO INT; r : REF_TO INT; END_VAR
${statement}
END_PROGRAM
`,
      ).errors.map((e) => e.message);
    expect(mixed("t := h.GetP(); r := h.GetR();")).toEqual([]);
    expect(mixed("f(p := h.GetP(), r := h.GetR());")).toEqual([]);
    expect(mixed("r := h.GetP();")[0]).toContain(
      "Cannot assign POINTER TO INT to REF_TO INT",
    );
    expect(mixed("t := h.GetR();")[0]).toContain(
      "Cannot assign REF_TO INT to POINTER TO INT",
    );
    expect(mixed("f(r := h.GetP());")).toHaveLength(1);
    expect(mixed("f(p := h.GetR());")).toHaveLength(1);
  });

  it("does not take an own INT method for a FUNCTION of its name", () => {
    expect(
      compile(`FUNCTION Foo : POINTER TO INT
Foo := 0;
END_FUNCTION
FUNCTION_BLOCK FX
VAR x : INT; b : BOOL; END_VAR
METHOD Foo : INT
Foo := x;
END_METHOD
b := EQ(Foo(), 3);
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FX; END_VAR
f();
END_PROGRAM
`).errors.map((e) => e.message),
    ).toEqual([]);
  });

  it("still checks an elementary input given a pointer result", () => {
    const strict = (value: string): string[] =>
      compile(
        `${BLOCKS}FUNCTION TB : INT
VAR_INPUT i : BOOL; END_VAR
TB := 1;
END_FUNCTION
PROGRAM Main
VAR h : FB_H; k : INT; END_VAR
k := TB(${value});
END_PROGRAM
`,
        { features: ["+property"], strict: true },
      ).errors.map((e) => e.message);
    for (const value of ["h.GetP()", "h.P"]) {
      expect(strict(value), value).toHaveLength(1);
    }
  });

  it("follows a library block's declared result", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LB
VAR x : INT; END_VAR
METHOD PUBLIC GetP : POINTER TO INT
GetP := ADR(x);
END_METHOD
METHOD PUBLIC GetI : INT
GetI := x;
END_METHOD
END_FUNCTION_BLOCK
`,
          fileName: "lb.st",
        },
      ],
      { name: "LB", version: "1.0.0", namespace: "strucpp", dependencies: [] },
    );
    expect(lib.errors).toEqual([]);
    const messages = (call: string): string[] =>
      compile(
        `PROGRAM Main
VAR b : LB; t : POINTER TO INT; END_VAR
t := b.${call};
END_PROGRAM
`,
        { libraries: [lib.archive] },
      ).errors.map((e) => e.message);
    expect(messages("GetP()")).toEqual([]);
    expect(messages("GetI()")).toEqual([REFUSED]);
  });
});

describe("a pointer result stored in no pointer", () => {
  const stored = (
    type: string,
    value: string,
    strict = false,
  ): { errors: string[]; warnings: string[] } => {
    const r = compile(
      `${BLOCKS}FUNCTION GP : POINTER TO INT
VAR_INPUT n : INT; END_VAR
END_FUNCTION
PROGRAM Main
VAR h : FB_H; p : POINTER TO INT; v : ${type}; END_VAR
v := ${value};
END_PROGRAM
`,
      { strict, features: ["+property"] },
    );
    return {
      errors: r.errors.map((e) => e.message),
      warnings: r.warnings.map((w) => w.message),
    };
  };
  const message = (type: string): string =>
    `A POINTER TO value gives a 64-bit address, which ${type} cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT`;

  it.each(["p", "GP(1)", "h.GetP()", "h.P"])(
    "judges %s as a pointer variable",
    (value) => {
      for (const type of ["INT", "DWORD", "BOOL"]) {
        expect(stored(type, value)).toEqual({
          errors: [],
          warnings: [message(type)],
        });
        expect(stored(type, value, true).errors).toEqual([message(type)]);
      }
      // C++ converts a pointer to none of these
      for (const type of ["REAL", "TIME", "STRING"]) {
        expect(stored(type, value).errors).toEqual([message(type)]);
      }
      expect(stored("LWORD", value)).toEqual({ errors: [], warnings: [] });
    },
  );
});
