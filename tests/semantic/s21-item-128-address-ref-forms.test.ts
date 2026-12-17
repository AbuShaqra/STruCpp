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

  it("binds a REF_TO to ADR of a REF_TO dereference and of pointer-to-pointer", () => {
    const r = compileWith(`TYPE PI : POINTER TO INT; END_TYPE
PROGRAM MAIN
VAR x : INT; r : REF_TO INT; rd : REF_TO INT;
  px : POINTER TO INT; ppx : POINTER TO POINTER TO INT; rp : REF_TO POINTER TO INT;
  up : POINTER TO PI; rup : REF_TO PI; out : INT; END_VAR
r := REF(x);
rd := ADR(r^);
px := ADR(x);
ppx := ADR(px);
rp := ADR(ppx^);
rup := ADR(up^);
out := rd^;
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      'RD = &((*strucpp::iec_deref(R, strucpp::iec_site{"MAIN", 7})));',
    );
    expect(r.cppCode).toContain(
      'RP = &((*strucpp::iec_deref(PPX, strucpp::iec_site{"MAIN", 10})));',
    );
    expect(r.cppCode).toContain(
      'RUP = &((*strucpp::iec_deref(UP, strucpp::iec_site{"MAIN", 11})));',
    );
    expect(r.cppCode).not.toContain("iec_pointee_var((*strucpp::iec_deref(R");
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
    const r = compileWith(`TYPE MI : INT; END_TYPE
TYPE S10 : STRING(10); END_TYPE
TYPE SR : INT(0..10); END_TYPE
PROGRAM MAIN
VAR x : INT; y : DINT; z : MI; px : POINTER TO INT; r : REF_TO INT;
  s : STRING(10); s2 : STRING(20); a : S10;
  ar1 : ARRAY[1..3] OF INT; ar2 : ARRAY[1..4] OF INT;
  am : ARRAY[1..3] OF MI; asr1 : ARRAY[1..3] OF SR; asr2 : ARRAY[1..4] OF SR; b : BOOL; END_VAR
b := ADR(x) = ADR(y);
b := ADR(x) = ADR(z);
b := ADR(x) = ADR(px);
b := ADR(x) = ADR(r);
b := ADR(s) = ADR(s2);
b := ADR(a) = ADR(s);
b := ADR((x)) = ADR((y));
b := ADR(ar1) = ADR(ar2);
b := ADR(am) = ADR(ar1);
b := ADR(asr1) = ADR(asr2);
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    for (const [l, r2] of [
      ["X", "Y"],
      ["X", "Z"],
      ["X", "PX"],
      ["X", "R"],
      ["S", "S2"],
      ["A", "S"],
      ["(X)", "(Y)"],
      ["AR1", "AR2"],
      ["AM", "AR1"],
      ["ASR1", "ASR2"],
    ]) {
      expect(r.cppCode).toContain(`strucpp::address_equal(&(${l}), &(${r2}));`);
    }
  });

  it("refuses MAX of an interface variable address for a pointer input", () => {
    const base = `INTERFACE ITF END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS ITF END_FUNCTION_BLOCK
FUNCTION F2 : INT
VAR_INPUT p : POINTER TO ITF; END_VAR
F2 := 1;
END_FUNCTION
FUNCTION F4 : INT
VAR_INPUT r : REF_TO FB; END_VAR
F4 := 1;
END_FUNCTION
FUNCTION F5 : INT
VAR_INPUT p : POINTER TO INT; END_VAR
F5 := 1;
END_FUNCTION
`;
    expect(
      errors(
        `${base}PROGRAM MAIN
VAR f : FB; itf : ITF; out : INT; END_VAR
itf := f; out := F2(MAX(ADR(itf), ADR(itf)));
END_PROGRAM
`,
      ),
    ).toEqual([
      "ADR of a variable of interface ITF gives the address of the variable, but a POINTER TO an interface points at the implementing instance: take ADR of the FUNCTION_BLOCK instance, or use the interface variable itself",
    ]);
    expect(
      errors(
        `${base}PROGRAM MAIN
VAR f : FB; itf : ITF; out : INT; END_VAR
itf := f; out := F4(MAX(ADR(itf), ADR(f)));
END_PROGRAM
`,
      ),
    ).toEqual([
      "ADR of a variable of interface ITF gives the address of the interface variable, not of an instance: take ADR of the FUNCTION_BLOCK instance, or use the interface variable itself",
    ]);
    // A POINTER TO a non-interface type takes any address, as a plain call does.
    expect(
      errors(`${base}PROGRAM MAIN
VAR itf : ITF; out : INT; END_VAR
out := F5(SEL(TRUE, ADR(itf), ADR(itf)));
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("compares ADR of an alias of an interface variable", () => {
    const r = compileWith(`TYPE ITFA : ITF; END_TYPE
INTERFACE ITF END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS ITF END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; a : ITFA; rf : REF_TO FB; b : BOOL; END_VAR
rf := REF(f); b := rf = ADR(a);
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("B = strucpp::address_equal(RF, &(A));");
  });
});
