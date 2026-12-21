// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A literal 0 or NULL bound to a REFERENCE TO input is an unbound reference
 * in the default/TwinCAT flavour; expressions, constants, other variables
 * and --strict keep their refusals.
 */
import { describe, it, expect } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";

const SRC = `TYPE ST : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION F_R : BOOL
VAR_INPUT r : REFERENCE TO INT; END_VAR
  F_R := __ISVALIDREF(r);
END_FUNCTION
FUNCTION_BLOCK FB_R
VAR_INPUT r : REFERENCE TO INT; k : INT; END_VAR
  r := r + k;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_M
METHOD M : BOOL
VAR_INPUT r : REFERENCE TO INT; END_VAR
  M := __ISVALIDREF(r);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b, b2 : BOOL; n : INT; cn : INT := 1; f : FB_R; m : FB_M;
  p : REFERENCE TO ST; END_VAR
VAR CONSTANT c : INT := 2; END_VAR
`;

const BODY_LINE = SRC.split("\n").length;
const at = (e: { line: number; column: number; message: string }): string =>
  `${e.line}:${e.column}: ${e.message}`;

function errors(body: string, opts: CompileOptions = {}): string[] {
  return compile(`${SRC}${body}\nEND_PROGRAM\n`, {
    headerFileName: "generated.hpp",
    ...opts,
  }).errors.map(at);
}

describe("REFERENCE TO input bound to 0 or NULL", () => {
  it("accepts literal 0 and NULL for function, FB and method inputs", () => {
    const body = `b := F_R(0); b := F_R(r := NULL);
f(r := 0, k := 1); f(0, 2);
b := m.M(r := 0);`;
    expect(errors(body)).toEqual([]);
    expect(errors(body, { strict: false })).toEqual([]);

    const r = compile(`${SRC}${body}\nEND_PROGRAM\n`, {
      headerFileName: "generated.hpp",
    });
    expect(r.cppCode).toContain("F_R(IEC_REFERENCE_TO<INT_t>())");
    expect(r.cppCode).toContain("F.R = decltype(F.R)();");
    expect(r.cppCode).toContain("M.M(IEC_REFERENCE_TO<INT_t>())");
  });

  it("accepts 0 for a REFERENCE TO STRUCT input and a REFERENCE TO ARRAY input", () => {
    const r = compile(
      `TYPE ST : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION F : BOOL
VAR_INPUT r : REFERENCE TO ST; END_VAR
  F := __ISVALIDREF(r);
END_FUNCTION
TYPE MyInt : INT; END_TYPE
FUNCTION_BLOCK FB_Obj
END_FUNCTION_BLOCK
FUNCTION G : BOOL
VAR_INPUT r : REFERENCE TO ARRAY[0..1] OF INT; END_VAR
  G := __ISVALIDREF(r);
END_FUNCTION
FUNCTION H : BOOL
VAR_INPUT r : REFERENCE TO MyInt; END_VAR
  H := __ISVALIDREF(r);
END_FUNCTION
FUNCTION K : BOOL
VAR_INPUT r : REFERENCE TO FB_Obj; END_VAR
  K := __ISVALIDREF(r);
END_FUNCTION
PROGRAM Main
VAR b : BOOL; END_VAR
b := F(0);
b := G(0);
b := H(NULL);
b := K(0);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
  });

  it("refuses 0 and NULL under --strict and iec-3", () => {
    const notExpression =
      "REFERENCE TO input 'r' needs a variable to refer to, not an expression";
    expect(errors("b := F_R(0);", { strict: true })).toEqual([
      `${BODY_LINE}:10: ${notExpression}`,
    ]);
    expect(errors("b := F_R(NULL);", { strict: true })).toEqual([
      `${BODY_LINE}:10: ${notExpression}`,
    ]);
    const iec = errors("b := F_R(0);", { dialect: "iec-3" });
    expect(iec).toContain("3:15: REFERENCE TO needs the feature reference_to");
    expect(iec).toContain("4:10: __ISVALIDREF needs the feature reference_to");
    expect(iec).toContain(`${BODY_LINE}:10: ${notExpression}`);
  });

  it("keeps other expressions, constants and variable type checks intact", () => {
    expect(errors("b := F_R(5);")).toEqual([
      `${BODY_LINE}:10: REFERENCE TO input 'r' needs a variable to refer to, not an expression`,
    ]);
    expect(errors("b := F_R(n + 1);")).toEqual([
      `${BODY_LINE}:10: REFERENCE TO input 'r' needs a variable to refer to, not an expression`,
    ]);
    expect(errors("b := F_R(c);")).toEqual([
      `${BODY_LINE}:10: REFERENCE TO input 'r' needs a variable to refer to, not a constant`,
    ]);
    expect(errors("f(r := c, k := 1);")).toEqual([
      `${BODY_LINE}:8: REFERENCE TO input 'r' needs a variable to refer to, not a constant`,
    ]);
    expect(errors("b := F_R(INT#0);")).toEqual([
      `${BODY_LINE}:10: REFERENCE TO input 'r' needs a variable to refer to, not an expression`,
    ]);
  });

  it("works with a profile that enables reference_to outside the default set", () => {
    expect(
      errors("b := F_R(0);", {
        dialect: "iec-3",
        features: ["+reference_to"],
      }),
    ).toEqual([]);
  });
});
