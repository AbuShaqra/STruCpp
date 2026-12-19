// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 158: TwinCAT/CODESYS call-argument and literal syntax parses and
 * compiles: omitted named values, trailing commas, empty init parentheses and
 * empty array literals.
 */
import { describe, it, expect } from "vitest";
import { compile, parse } from "../../src/index.js";

const errorsOf = (source: string): string[] =>
  compile(source, { headerFileName: "generated.hpp" }).errors.map(
    (e) => e.message,
  );

describe("S21 item 158: TwinCAT call and literal syntax", () => {
  it("accepts omitted named argument values and trailing commas", () => {
    const source = `FUNCTION F : INT
VAR_INPUT a : INT := 5; b : INT := 6; END_VAR
F := a * 10 + b;
END_FUNCTION
FUNCTION_BLOCK M
METHOD m : INT
VAR_INPUT a : INT := 3; b : INT := 4; END_VAR
m := a * 10 + b;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR m : M; x : INT; END_VAR
x := F(a := , b := 2);
x := F(1, 2,);
x := m.m(a := , b := 5,);
END_PROGRAM`;
    expect(parse(source).errors).toEqual([]);
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("F(5, 2)");
    expect(r.cppCode).toContain("F(1, 2)");
    expect(r.cppCode).toContain("M_.M__(3, 5)");
  });

  it("accepts omitted named outputs, empty init parentheses and empty array literals", () => {
    const source = `FUNCTION_BLOCK FB
VAR_INPUT a : INT := 5; b : INT := 6; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := a * 10 + b;
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB(); a : ARRAY[0..1] OF INT := []; b : ARRAY[0..1] OF INT; x : INT; END_VAR
fb(a := , b := 2,);
fb(o => , a := 1,);
b := [];
x := fb.o;
END_PROGRAM`;
    expect(parse(source).errors).toEqual([]);
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("FB_.B = 2;");
    expect(r.cppCode).toContain("FB_.A = 1;");
    expect(r.cppCode).toContain("B = {};");
    expect(r.headerCode).toContain("Array1D<IEC_INT, 0, 1> A;");
  });

  it("reports unknown named inputs even when their value is omitted", () => {
    expect(
      errorsOf(`FUNCTION F : INT
VAR_INPUT a : INT; END_VAR
F := a;
END_FUNCTION
PROGRAM Main VAR x : INT; END_VAR
x := F(a := , zz := 1);
END_PROGRAM`),
    ).toContain("Function 'F' has no parameter named 'ZZ'");
    expect(
      errorsOf(`FUNCTION F : INT
VAR_INPUT a : INT := 1; END_VAR
F := a;
END_FUNCTION
PROGRAM Main VAR x : INT; END_VAR
x := F(zz := );
END_PROGRAM`),
    ).toEqual(["Function 'F' has no parameter named 'ZZ'"]);
    expect(
      errorsOf(`FUNCTION_BLOCK FB
VAR_INPUT a : INT := 1; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; x : INT; END_VAR
fb(zz := );
x := 1;
END_PROGRAM`),
    ).toEqual(["FB has no input or output named ZZ"]);
    const init = `FUNCTION_BLOCK FB
METHOD FB_init
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; a : INT := 1; END_VAR
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB(zz := ); x : INT; END_VAR
x := 1;
END_PROGRAM`;
    expect(
      compile(init, {
        headerFileName: "generated.hpp",
        features: ["fb_init"],
      }).errors.map((e) => e.message),
    ).toEqual(["'FB' has no FB_init input 'ZZ'"]);
    expect(
      errorsOf(`FUNCTION_BLOCK M
METHOD m : INT
VAR_INPUT a : INT := 7; END_VAR
m := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR m : M; x : INT; END_VAR
x := m.m(zz := );
END_PROGRAM`),
    ).toEqual(["Method 'M' of 'M' has no parameter named 'ZZ'"]);
    expect(
      errorsOf(`FUNCTION_BLOCK B
METHOD m
VAR_INPUT a : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
METHOD t
THIS.m(zz := );
SUPER.m(zz := );
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR
d();
d.t();
END_PROGRAM`),
    ).toEqual([
      "Method 'm' of 'D' has no parameter named 'ZZ'",
      "Method 'm' of 'B' has no parameter named 'ZZ'",
    ]);
  });

  it("rejects double commas, empty init parentheses on non-FB types and array comparisons", () => {
    const double = `FUNCTION F : INT
VAR_INPUT a : INT; END_VAR
F := a;
END_FUNCTION
PROGRAM Main VAR x : INT; END_VAR
x := F(1,,2);
END_PROGRAM`;
    expect(parse(double).errors).not.toEqual([]);
    expect(errorsOf(double)).not.toEqual([]);
    expect(
      errorsOf(`PROGRAM Main VAR x : INT(); y : STRING(); END_VAR END_PROGRAM`),
    ).toEqual([
      "Init arguments need a FUNCTION_BLOCK instance, but 'x' is of type 'INT'",
      "Init arguments need a FUNCTION_BLOCK instance, but 'y' is of type 'STRING'",
    ]);
    expect(
      errorsOf(`PROGRAM Main
VAR a : ARRAY[0..1] OF INT; b : BOOL; END_VAR
b := a = [];
END_PROGRAM`),
    ).toEqual([
      "'a' is an ARRAY, which = cannot compare; compare its elements",
    ]);
  });
});
