// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 128: address and REF_TO forms that failed g++: ADR(px^) into a
 * REF_TO, MAX(ADR(x), ADR(y)) into a POINTER TO input, and comparisons of the
 * address of an interface variable.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const FEATURES = [
  "+pointer_to",
  "+reference_to",
  "+ref_assign",
  "+library_namespaces",
];
const compileWith = (
  source: string,
  options: NonNullable<Parameters<typeof compile>[1]> = {},
): ReturnType<typeof compile> =>
  compile(source, {
    headerFileName: "generated.hpp",
    features: FEATURES,
    ...options,
  });

const errors = (
  source: string,
  options: NonNullable<Parameters<typeof compile>[1]> = {},
): string[] => compileWith(source, options).errors.map((e) => e.message);

describe("S21 item 128: address and REF_TO forms", () => {
  it("binds a REF_TO to ADR of a pointer dereference", () => {
    const r = compileWith(`PROGRAM MAIN
VAR x : INT := 3; px : POINTER TO INT; rd : REF_TO INT; out : INT; END_VAR
px := ADR(x);
rd := ADR(px^);
out := rd^;
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      'RD = &(strucpp::iec_pointee_var((*strucpp::iec_deref(PX, strucpp::iec_site{"MAIN", 4}))));',
    );
  });

  it("passes ADR of a pointer dereference to a REF_TO input", () => {
    expect(
      errors(`FUNCTION FRD : INT
VAR_INPUT r : REF_TO INT; END_VAR
FRD := r^;
END_FUNCTION
PROGRAM MAIN
VAR x : INT := 3; px : POINTER TO INT; out : INT; END_VAR
px := ADR(x);
out := FRD(ADR(px^));
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("passes MAX of addresses to a POINTER TO and REF_TO input", () => {
    for (const param of ["p : POINTER TO INT", "r : REF_TO INT"]) {
      const decl = param.startsWith("p") ? "p" : "r";
      const r = compileWith(`FUNCTION F : INT
VAR_INPUT ${param}; END_VAR
F := ${decl}^;
END_FUNCTION
PROGRAM MAIN
VAR x : INT := 3; y : INT := 7; out : INT; END_VAR
out := F(MAX(ADR(x), ADR(y)));
END_PROGRAM
`);
      expect(r.errors).toEqual([]);
      expect(r.cppCode).toContain("strucpp::selected_address(MAX(");
    }
  });

  it("refuses MAX of an address and an integer into a POINTER TO input", () => {
    expect(
      errors(`FUNCTION F : INT
VAR_INPUT p : POINTER TO INT; END_VAR
F := p^;
END_FUNCTION
PROGRAM MAIN
VAR x : INT := 3; n : INT := 0; out : INT; END_VAR
out := F(MAX(ADR(x), n));
END_PROGRAM
`),
    ).toEqual([
      "'MAX' selects an address or an integer: an integer cannot be passed to the POINTER TO input 'p'; select addresses (ADR) only",
    ]);
  });

  it("compares the address of interface variables and a REF_TO beside one", () => {
    const r = compileWith(`INTERFACE ITF END_INTERFACE
INTERFACE ITF2 END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS ITF END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; itf : ITF; it2 : ITF2; rf : REF_TO FB; b1, b2, b3, b4 : BOOL; END_VAR
itf := f; rf := REF(f);
b1 := rf = ADR(itf);
b2 := ADR(itf) = ADR(it2);
b3 := REF(itf) = ADR(itf);
b4 := ADR(itf) = ADR(itf);
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("B1 = strucpp::address_equal(RF, &(ITF_));");
    expect(r.cppCode).toContain(
      "B2 = strucpp::address_equal(&(ITF_), &(IT2));",
    );
  });

  it("compares ADR of variables of different types by address", () => {
    const r = compileWith(`PROGRAM MAIN
VAR x : INT; y : DINT; b : BOOL; END_VAR
b := ADR(x) = ADR(y);
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("B = strucpp::address_equal(&(X), &(Y));");
  });
});
