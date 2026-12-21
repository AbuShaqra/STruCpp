// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * VAR_IN_OUT CONSTANT is a read-only reference parameter: reads reach the
 * caller's variable, writes are refused, ADR() of it is allowed, and values
 * that are not matching variables pass through a temporary copy.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";

const errorsOf = (source: string, options: CompileOptions = {}): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

const READ_ONLY = `FUNCTION F : INT
VAR_IN_OUT CONSTANT x : INT;
END_VAR
F := x + 1;
END_FUNCTION
`;

describe("VAR_IN_OUT CONSTANT", () => {
  it("is accepted in functions, function blocks, methods and programs by default", () => {
    const source = `${READ_ONLY}
FUNCTION_BLOCK FB
VAR_IN_OUT CONSTANT x : INT; END_VAR
METHOD M : INT
VAR_IN_OUT CONSTANT y : INT; END_VAR
M := x + y;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM P
VAR_IN_OUT CONSTANT x : INT; END_VAR
VAR y : INT; END_VAR
y := x + 2;
END_PROGRAM
PROGRAM Main
VAR a : INT := 5; fb : FB; p : P; r : INT; END_VAR
r := F(a);
r := fb.M(a);
p(x := a);
r := p.y;
END_PROGRAM
`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("IEC_INT& X");
    expect(r.headerCode).toContain("IEC_INOUT<IEC_INT> X");
  });

  it("needs the var_in_out_constant feature", () => {
    const expected = [
      "VAR_IN_OUT CONSTANT needs the feature var_in_out_constant",
    ];
    expect(errorsOf(READ_ONLY, { dialect: "iec-3" })).toEqual(expected);
    expect(errorsOf(READ_ONLY, { features: ["-var_in_out_constant"] })).toEqual(
      expected,
    );
    expect(
      errorsOf(READ_ONLY, {
        dialect: "iec-3",
        features: ["+var_in_out_constant"],
      }),
    ).toEqual([]);
  });

  it("gates an interface method's read-only in-out", () => {
    const src = `INTERFACE I
METHOD M : INT
VAR_IN_OUT CONSTANT x : INT; END_VAR
END_METHOD
END_INTERFACE
PROGRAM Main END_PROGRAM`;
    expect(errorsOf(src)).toEqual([]);
    expect(errorsOf(src, { dialect: "iec-3" })).toEqual([
      "VAR_IN_OUT CONSTANT needs the feature var_in_out_constant",
    ]);
  });

  it("refuses every write to the parameter, its members and elements", () => {
    expect(
      errorsOf(
        `${READ_ONLY.replace(
          "F := x + 1;",
          "x := 2; F := x;",
        )}PROGRAM Main VAR a : INT; r : INT; END_VAR r := F(a); END_PROGRAM`,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'x'"]);
    expect(
      errorsOf(`TYPE S : STRUCT v : ARRAY[0..1] OF INT; END_STRUCT END_TYPE
FUNCTION F : INT VAR_IN_OUT CONSTANT x : S; END_VAR x.v[0] := 2; F := x.v[0]; END_FUNCTION
PROGRAM Main VAR a : S; r : INT; END_VAR r := F(a); END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'x'"]);
    expect(
      errorsOf(
        `FUNCTION F : INT VAR_IN_OUT CONSTANT x : INT; END_VAR FOR x := 0 TO 1 DO END_FOR; F := x; END_FUNCTION PROGRAM Main VAR a : INT; r : INT; END_VAR r := F(a); END_PROGRAM`,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'x'"]);
  });

  it("allows ADR() of the parameter, a member or an element, and keeps REF/REF_LINK refused", () => {
    const adr = compile(
      `TYPE S : STRUCT v : ARRAY[0..1] OF INT; END_STRUCT END_TYPE
FUNCTION F : BOOL
VAR_IN_OUT CONSTANT x : S;
END_VAR
VAR p : POINTER TO S; q : POINTER TO INT; b : BOOL;
END_VAR
p := ADR(x);
q := ADR(x.v[1]);
b := SIZEOF(x) > 0;
F := b AND (p = ADR(x));
END_FUNCTION
PROGRAM Main VAR a : S; r : BOOL; END_VAR r := F(a); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(adr.errors).toEqual([]);
    expect(adr.cppCode).toContain("&(X)");

    expect(
      errorsOf(
        `FUNCTION F : ULINT VAR_IN_OUT CONSTANT x : INT; END_VAR F := REF_LINK(x); END_FUNCTION PROGRAM Main VAR a : INT; r : ULINT; END_VAR r := F(a); END_PROGRAM`,
      ),
    ).toEqual([
      "REF_LINK() cannot take the constant 'x': a write through the address would change it",
    ]);
  });

  it("passes variables by reference and other values through a temporary copy", () => {
    const r = compile(
      `${READ_ONLY}PROGRAM Main
VAR a : INT := 4; r : INT; END_VAR
r := F(a);
r := F(5);
r := F(a + 1);
r := F(TRUE);
r := F(2.5);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("R = F(A)");
    expect(r.cppCode).toMatch(/__carg_\d+ = 5/);
    expect(r.cppCode).toMatch(/__carg_\d+ = true/);
    expect(r.cppCode).not.toMatch(/static_cast<IEC_INT>\(__carg/);
  });

  it("accepts constants, enum values, strings and arrays", () => {
    const r = compile(
      `TYPE E : (A := 1, B := 2); END_TYPE
FUNCTION F : INT VAR_IN_OUT CONSTANT x : INT; END_VAR F := x + 1; END_FUNCTION
FUNCTION FS : INT VAR_IN_OUT CONSTANT s : STRING(10); END_VAR FS := LEN(s); END_FUNCTION
FUNCTION FA : INT VAR_IN_OUT CONSTANT a : ARRAY[0..1] OF INT; END_VAR FA := a[0] + a[1]; END_FUNCTION
FUNCTION FE : INT VAR_IN_OUT CONSTANT e : E; END_VAR FE := TO_INT(e); END_FUNCTION
PROGRAM Main
VAR CONSTANT k : INT := 9; END_VAR
VAR s : STRING(10) := 'abc'; arr : ARRAY[0..1] OF INT := [2, 3]; e : E := E#B; r : INT; END_VAR
r := F(k);
r := FS('xyz');
r := FA(arr);
r := FE(e);
r := FE(E#A);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toMatch(/__carg_\d+ = K/);
    expect(r.cppCode).toContain("FA(ARR)");
  });

  it("refuses a writable in-out target and accepts another read-only one", () => {
    const writable = `FUNCTION G : INT VAR_IN_OUT y : INT; END_VAR y := y + 1; G := y; END_FUNCTION
FUNCTION F : INT VAR_IN_OUT CONSTANT x : INT; END_VAR F := G(x); END_FUNCTION
PROGRAM Main VAR a : INT; r : INT; END_VAR r := F(a); END_PROGRAM`;
    expect(errorsOf(writable)).toEqual([
      "VAR_IN_OUT 'y' must be bound to a variable, not the constant 'x'",
    ]);
    expect(
      errorsOf(`FUNCTION G : INT VAR_IN_OUT CONSTANT y : INT; END_VAR G := y + 1; END_FUNCTION
FUNCTION F : INT VAR_IN_OUT CONSTANT x : INT; END_VAR F := G(x); END_FUNCTION
PROGRAM Main VAR a : INT; r : INT; END_VAR r := F(a); END_PROGRAM`),
    ).toEqual([]);
  });

  it("binds function block, method and program read-only in-outs by call", () => {
    const r = compile(
      `FUNCTION_BLOCK FB
VAR_IN_OUT CONSTANT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
METHOD M : INT
VAR_IN_OUT CONSTANT v : INT; END_VAR
M := x + v;
END_METHOD
y := x + 1;
END_FUNCTION_BLOCK
PROGRAM P
VAR_IN_OUT CONSTANT x : INT; END_VAR
VAR y : INT; END_VAR
y := x + 2;
END_PROGRAM
PROGRAM Main
VAR a : INT := 4; fb : FB; p : P; r : INT; END_VAR
fb(x := a);
r := fb.y;
r := fb.M(a);
r := fb.M(7);
p(x := a);
r := p.y;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toMatch(/FB_\.X\.bind\(A\)/);
    expect(r.cppCode).toMatch(/__carg_\d+ = 7/);
  });

  it("checks array literals passed to read-only in-outs", () => {
    const vlaEmpty =
      "VAR_IN_OUT 'a' cannot take this array literal: an ARRAY[*] parameter has no fixed bounds; store the values in an array variable first";
    expect(
      errorsOf(
        `FUNCTION F : INT VAR_IN_OUT CONSTANT a : ARRAY[*] OF INT; END_VAR F := 1; END_FUNCTION PROGRAM Main VAR r : INT; END_VAR r := F([]); END_PROGRAM`,
      ),
    ).toEqual([vlaEmpty]);
    expect(
      errorsOf(
        `FUNCTION F : INT VAR_IN_OUT CONSTANT a : ARRAY[0..1] OF INT; END_VAR F := a[0]; END_FUNCTION PROGRAM Main VAR r : INT; END_VAR r := F(['a', 'b']); END_PROGRAM`,
      ),
    ).toEqual(["Cannot assign STRING to INT", "Cannot assign STRING to INT"]);
    expect(
      errorsOf(
        `FUNCTION F : INT VAR_IN_OUT CONSTANT a : ARRAY[0..1] OF INT; END_VAR F := a[0]; END_FUNCTION PROGRAM Main VAR r : INT; END_VAR r := F([1, 2, 3]); END_PROGRAM`,
      ),
    ).toEqual([
      "VAR_IN_OUT 'a' cannot take an array literal with 3 elements: the parameter has 2",
    ]);
  });

  it("passes ARRAY[*] variables, constants and literals through read-only in-outs", () => {
    const r = compile(
      `FUNCTION F : INT
VAR_IN_OUT CONSTANT a : ARRAY[*] OF INT; END_VAR
F := a[0] + a[1];
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT CONSTANT a : ARRAY[*] OF INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
y := a[0] + a[1];
END_FUNCTION_BLOCK
PROGRAM Main
VAR CONSTANT k : ARRAY[0..1] OF INT := [2, 3]; END_VAR
VAR arr : ARRAY[0..1] OF INT := [1, 2]; fb : FB; r : INT; END_VAR
r := F(arr);
r := F(k);
r := F([4, 5]);
fb(a := k);
r := fb.y;
fb(a := [6, 7]);
r := fb.y;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("Array1D<IEC_INT, 0, 1>");
  });

  it("records read-only in-outs in a library archive and keeps the gate in consumers", () => {
    const built = compileStlib(
      [
        {
          source: `FUNCTION LF : INT
VAR_IN_OUT CONSTANT x : INT; END_VAR
LF := x + 5;
END_FUNCTION
FUNCTION_BLOCK LFB
VAR_IN_OUT CONSTANT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
METHOD LM : INT
VAR_IN_OUT CONSTANT v : INT; END_VAR
LM := x + v;
END_METHOD
y := x + 7;
END_FUNCTION_BLOCK`,
          fileName: "L.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.errors).toEqual([]);
    expect(built.archive?.manifest.functions[0]?.parameters).toEqual([
      { name: "x", type: "INT", direction: "inout", readOnly: true },
    ]);
    expect(built.archive?.manifest.functionBlocks[0]?.inouts).toEqual([
      { name: "x", type: "INT", readOnly: true },
    ]);
    expect(
      built.archive?.manifest.functionBlocks[0]?.methods?.[0]?.parameters,
    ).toEqual([
      expect.objectContaining({
        name: "v",
        direction: "inout",
        readOnly: true,
      }),
    ]);
    const consumer = `PROGRAM Main
VAR a : INT := 3; lfb : LFB; r : INT; END_VAR
r := LF(a);
r := LF(10);
lfb(x := a);
r := lfb.y;
r := lfb.LM(4);
END_PROGRAM`;
    expect(
      compile(consumer, {
        headerFileName: "generated.hpp",
        libraries: [built.archive!],
      }).errors,
    ).toEqual([]);
    expect(
      errorsOf(consumer, {
        dialect: "iec-3",
        libraries: [built.archive!],
      }),
    ).toEqual([
      "VAR_IN_OUT CONSTANT needs the feature var_in_out_constant",
      "VAR_IN_OUT CONSTANT needs the feature var_in_out_constant",
      "VAR_IN_OUT CONSTANT needs the feature var_in_out_constant",
      "VAR_IN_OUT CONSTANT needs the feature var_in_out_constant",
    ]);
  });

  it("gates library interface read-only in-outs at the call site, not on an unused archive", () => {
    const built = compileStlib(
      [
        {
          source: `INTERFACE I
METHOD M : INT
VAR_IN_OUT CONSTANT x : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD M : INT
VAR_IN_OUT CONSTANT x : INT; END_VAR
M := x + 1;
END_METHOD
END_FUNCTION_BLOCK`,
          fileName: "L.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.errors).toEqual([]);
    expect(
      errorsOf(`PROGRAM Main VAR r : INT; END_VAR r := 0; END_PROGRAM`, {
        dialect: "iec-3",
        libraries: [built.archive!],
      }),
    ).toEqual([]);
    expect(
      errorsOf(
        `PROGRAM Main VAR itf : I; fb : FB; r : INT; END_VAR itf := fb; r := itf.M(7); END_PROGRAM`,
        {
          dialect: "iec-3",
          libraries: [built.archive!],
        },
      ),
    ).toEqual(["VAR_IN_OUT CONSTANT needs the feature var_in_out_constant"]);
    expect(
      errorsOf(
        `PROGRAM Main VAR itf : I; fb : FB; r : INT; END_VAR itf := fb; r := itf.M(7); END_PROGRAM`,
        { libraries: [built.archive!] },
      ),
    ).toEqual([]);
  });
});
