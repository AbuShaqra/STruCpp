// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 8: a function or method REF_TO output binds by C++ reference, so it
 * is captured only into a REF_TO of its exact type (a base FB's REF_TO fails
 * g++). A function block output is copied after the call, so a base FB's
 * REF_TO takes it, as an assignment does. A derived FB's REF_TO takes neither.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const FBS = `FUNCTION_BLOCK FBase
VAR_OUTPUT v : DINT; END_VAR
v := 42;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBase
METHOD M : INT
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
o := p;
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FO : INT
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
o := p;
FO := 1;
END_FUNCTION
FUNCTION FOB : INT
VAR_INPUT p : REF_TO FBase; END_VAR
VAR_OUTPUT o : REF_TO FBase; END_VAR
o := p;
FOB := 1;
END_FUNCTION
FUNCTION_BLOCK FBO
VAR_INPUT p : REF_TO FBase; END_VAR
VAR_OUTPUT o : REF_TO FBase; END_VAR
o := p;
END_FUNCTION_BLOCK
`;

const errors = (body: string): string[] =>
  compile(
    `${FBS}PROGRAM MAIN
VAR d : FDer; rd : REF_TO FDer; rb : REF_TO FBase; n : INT; u : FBO; END_VAR
${body}
END_PROGRAM`,
  ).errors.map((e) => e.message);

const FN_TEXT =
  "a function or method's REF_TO output can only be captured into a REF_TO of its declared type";

describe("S20-8: REF_TO outputs into a base or derived FB's REF_TO", () => {
  it("refuses a function's derived output into a base REF_TO", () => {
    expect(errors("n := FO(p := REF(d), o => rb);")).toEqual([
      `Cannot assign REF_TO FDer to REF_TO FBase: ${FN_TEXT}`,
    ]);
  });

  it("refuses a method's derived output into a base REF_TO", () => {
    expect(errors("n := d.M(p := REF(d), o => rb);")).toEqual([
      `Cannot assign REF_TO FDer to REF_TO FBase: ${FN_TEXT}`,
    ]);
  });

  it("refuses a function's base output into a derived REF_TO", () => {
    expect(errors("n := FOB(p := REF(d), o => rd);")).toEqual([
      `Cannot assign REF_TO FBase to REF_TO FDer: ${FN_TEXT}`,
    ]);
  });

  it("accepts a function's output into a REF_TO of its type", () => {
    expect(errors("n := FO(p := REF(d), o => rd);")).toEqual([]);
  });

  it("refuses an FB's base output into a derived REF_TO", () => {
    expect(errors("u(p := REF(d), o => rd);")).toEqual([
      "Cannot assign REF_TO FBase to REF_TO FDer: a function block's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
  });
});

describe("S20-8: interface method and POINTER TO outputs", () => {
  const ITF = `FUNCTION_BLOCK FBase
VAR_OUTPUT v : DINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBase
END_FUNCTION_BLOCK
INTERFACE IHold
METHOD M : INT
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
END_METHOD
END_INTERFACE
INTERFACE IHold2 EXTENDS IHold
END_INTERFACE
FUNCTION_BLOCK H IMPLEMENTS IHold2
METHOD M : INT
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
o := p;
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FP : INT
VAR_INPUT p : POINTER TO FDer; END_VAR
VAR_OUTPUT o : POINTER TO FDer; END_VAR
o := p;
FP := 1;
END_FUNCTION
PROGRAM MAIN
VAR d : FDer; h : H; i : IHold; i2 : IHold2; rb : REF_TO FBase; rd : REF_TO FDer;
  pb : POINTER TO FBase; pd : POINTER TO FDer; n : INT; END_VAR
i := h; i2 := h;
`;
  const errs = (body: string): string[] =>
    compile(`${ITF}${body}\nEND_PROGRAM`).errors.map((e) => e.message);

  it("refuses an interface method's derived output into a base REF_TO", () => {
    expect(errs("n := i.M(p := REF(d), o => rb);")).toEqual([
      `Cannot assign REF_TO FDer to REF_TO FBase: ${FN_TEXT}`,
    ]);
  });

  it("refuses it through an extended interface", () => {
    expect(errs("n := i2.M(p := REF(d), o => rb);")).toEqual([
      `Cannot assign REF_TO FDer to REF_TO FBase: ${FN_TEXT}`,
    ]);
  });

  it("accepts an interface method's output into a REF_TO of its type", () => {
    expect(errs("n := i.M(p := REF(d), o => rd);")).toEqual([]);
  });

  it("refuses a function's POINTER TO output into a base pointer", () => {
    expect(errs("n := FP(p := ADR(d), o => pb);")).toEqual([
      "Cannot assign POINTER TO FDer to POINTER TO FBase: a function or method's POINTER TO output can only be captured into a POINTER TO of its declared type",
    ]);
  });

  it("accepts a function's POINTER TO output into a pointer of its type", () => {
    expect(errs("n := FP(p := ADR(d), o => pd);")).toEqual([]);
  });
});

describe("S20-8: POINTER TO outputs of arrays and into references", () => {
  const PT =
    "a function or method's POINTER TO output can only be captured into a POINTER TO of its declared type";
  const src = (decls: string, body: string): string[] =>
    compile(`TYPE ARR3 : ARRAY[0..2] OF INT; END_TYPE
FUNCTION FA : INT
VAR_OUTPUT o : POINTER TO ARR3; END_VAR
FA := 1;
END_FUNCTION
FUNCTION FI : INT
VAR_OUTPUT o : POINTER TO ARRAY[0..2] OF INT; END_VAR
FI := 1;
END_FUNCTION
FUNCTION FP : INT
VAR_OUTPUT o : POINTER TO INT; END_VAR
FP := 1;
END_FUNCTION
PROGRAM MAIN
VAR n : INT; ${decls} END_VAR
${body}
END_PROGRAM`).errors.map((e) => e.message);

  it("accepts an array pointer output into a pointer of the same array", () => {
    expect(
      src("t : POINTER TO ARRAY[0..2] OF INT;", "n := FA(o => t);"),
    ).toEqual([]);
    expect(src("t : POINTER TO ARR3;", "n := FI(o => t);")).toEqual([]);
    expect(
      src("t : POINTER TO ARRAY[0..2] OF INT;", "n := FI(o => t);"),
    ).toEqual([]);
  });

  it("refuses other bounds, another element type or another rank", () => {
    expect(
      src("t : POINTER TO ARRAY[0..3] OF INT;", "n := FA(o => t);"),
    ).toEqual([
      `Cannot assign POINTER TO ARRAY[0..2] OF INT to POINTER TO ARRAY[0..3] OF INT: ${PT}`,
    ]);
    expect(
      src("t : POINTER TO ARRAY[0..2] OF DINT;", "n := FI(o => t);"),
    ).toEqual([
      `Cannot assign POINTER TO ARRAY[0..2] OF INT to POINTER TO ARRAY[0..2] OF DINT: ${PT}`,
    ]);
    expect(
      src("t : POINTER TO ARRAY[0..2, 0..1] OF INT;", "n := FI(o => t);"),
    ).toEqual([
      `Cannot assign POINTER TO ARRAY[0..2] OF INT to POINTER TO ARRAY[0..2, 0..1] OF INT: ${PT}`,
    ]);
  });

  it("refuses a POINTER TO output into a REF_TO", () => {
    expect(src("r : REF_TO INT;", "n := FP(o => r);")).toEqual([
      `Cannot assign POINTER TO INT to REF_TO INT: ${PT}`,
    ]);
  });
});
