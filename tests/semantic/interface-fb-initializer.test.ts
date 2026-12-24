// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * Interface-typed variables initialized with an FB instance implementing the
 * interface, in local/POU/global declarations, across derived FBs, extending
 * interfaces, library blocks and the interface_zero feature.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const errorsOf = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

const BASE = `INTERFACE IA
METHOD M : INT
END_METHOD
END_INTERFACE
INTERFACE IB
METHOD N : INT
END_METHOD
END_INTERFACE
INTERFACE IC EXTENDS IA, IB
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IA
VAR PUBLIC x : INT := 5; END_VAR
METHOD PUBLIC M : INT
M := x;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2 EXTENDS FB
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBC IMPLEMENTS IC
METHOD PUBLIC M : INT
M := 10;
END_METHOD
METHOD PUBLIC N : INT
N := 20;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Plain
END_FUNCTION_BLOCK
`;

describe("interface variable initializers", () => {
  it("accepts an implementing FB instance in PROGRAM, FB and global declarations", () => {
    expect(
      errorsOf(
        `${BASE}
FUNCTION_BLOCK Holder
VAR PUBLIC fb : FB; ip : IA := fb; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; b : FB2; c : FBC; ia : IA := a; ib : IA := b; ic : IA := c;
  END_VAR
END_PROGRAM`,
        { dialect: "iec-3" },
      ),
    ).toEqual([]);
    expect(
      errorsOf(`${BASE}
VAR_GLOBAL gfb : FB; gip : IA := gfb;
END_VAR
PROGRAM Main END_PROGRAM`),
    ).toEqual([]);
  });

  it("accepts initializers in FUNCTION, METHOD and property accessor locals", () => {
    expect(
      errorsOf(`${BASE}
FUNCTION F : INT
VAR fb : FB; ip : IA := fb; END_VAR
F := ip.M();
END_FUNCTION
FUNCTION_BLOCK H
METHOD PUBLIC M : INT
VAR fb : FB2; ip : IA := fb; END_VAR
M := ip.M();
END_METHOD
PROPERTY P : INT
GET
VAR fb : FB; ip : IA := fb; END_VAR
P := ip.M();
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : INT; END_VAR
r := F();
END_PROGRAM`),
    ).toEqual([]);
  });

  it("binds a bare THIS in an FB member initializer", () => {
    expect(
      errorsOf(`INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
VAR PUBLIC ip : I := THIS; END_VAR
METHOD PUBLIC M : INT
M := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; r : INT; END_VAR r := fb.ip.M(); END_PROGRAM`),
    ).toEqual([]);
  });

  it("accepts another interface variable of the same or an extending interface", () => {
    expect(
      errorsOf(`${BASE}
PROGRAM Main
VAR c : FBC; ic : IC; ia : IA := ic; ib : IB; END_VAR
ic := c;
ib := ic;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("accepts NULL and refuses 0 unless interface_zero is on, locally and globally", () => {
    expect(
      errorsOf(
        `${BASE}VAR_GLOBAL gip : IA := NULL; END_VAR PROGRAM Main VAR ip : IA := NULL; END_VAR END_PROGRAM`,
      ),
    ).toEqual([]);
    const local = `${BASE}PROGRAM Main VAR ip : IA := 0; END_VAR END_PROGRAM`;
    const global = `${BASE}VAR_GLOBAL ip : IA := 0; END_VAR PROGRAM Main END_PROGRAM`;
    const message =
      "Assigning 0 to interface IA needs the feature interface_zero";
    expect(errorsOf(local)).toEqual([message]);
    expect(errorsOf(global)).toEqual([message]);
    expect(errorsOf(local, { features: ["+interface_zero"] })).toEqual([]);
    expect(errorsOf(global, { features: ["+interface_zero"] })).toEqual([]);
  });

  it("refuses an FB that does not implement the interface, an unrelated interface, a non-instance and a constant instance", () => {
    const local = (value: string): string =>
      `${BASE}PROGRAM Main
VAR p : Plain; ib : IB; x : INT; END_VAR
VAR CONSTANT k : FB; END_VAR
VAR ip : IA := ${value}; END_VAR
END_PROGRAM`;
    const errors = (value: string): string[] =>
      errorsOf(local(value), { dialect: "iec-3" });
    expect(errors("p")).toEqual([
      "Cannot assign Plain to IA: Plain does not implement IA",
    ]);
    expect(errors("ib")).toEqual([
      "Cannot assign IB to IA: IB does not extend IA",
    ]);
    expect(errors("x")).toEqual(["Cannot assign INT to IA"]);
    expect(errors("k")).toEqual([
      "The CONSTANT instance 'k' cannot be bound to interface IA: a method called through it could change it",
    ]);
    const globals = (value: string): string =>
      `${BASE}VAR_GLOBAL p : Plain; ib : IB; x : INT; ip : IA := ${value}; END_VAR PROGRAM Main END_PROGRAM`;
    expect(errorsOf(globals("p"))).toEqual([
      "Cannot assign Plain to IA: Plain does not implement IA",
    ]);
    expect(errorsOf(globals("ib"))).toEqual([
      "Cannot assign IB to IA: IB does not extend IA",
    ]);
    expect(errorsOf(globals("x"))).toEqual(["Cannot assign INT to IA"]);
  });

  it("initializes interface arrays and STRUCT fields, checking their elements", () => {
    expect(
      errorsOf(`${BASE}
TYPE S : STRUCT ip : IA; ips : ARRAY[0..1] OF IA; END_STRUCT END_TYPE
PROGRAM Main
VAR fb : FB; s : S := (ip := fb, ips := [fb, fb]);
  ips : ARRAY[0..1] OF IA := [fb, fb]; END_VAR
END_PROGRAM`),
    ).toEqual([]);
    expect(
      errorsOf(`${BASE}
PROGRAM Main
VAR fb : FB; p : Plain; ips : ARRAY[0..1] OF IA := [fb, p]; END_VAR
END_PROGRAM`),
    ).toEqual(["Cannot assign Plain to IA: Plain does not implement IA"]);
    expect(
      errorsOf(`${BASE}
PROGRAM Main
VAR fb : FB; p : Plain; ips : ARRAY[0..1] OF IA := [fb, 0]; END_VAR
END_PROGRAM`),
    ).toEqual(["Assigning 0 to interface IA needs the feature interface_zero"]);
  });

  it("validates nested interface initializers in METHOD/PROPERTY scopes and type defaults", () => {
    expect(
      errorsOf(`${BASE}
FUNCTION_BLOCK H
VAR p : Plain; END_VAR
METHOD PUBLIC M : INT
VAR pl : Plain; ips : ARRAY[0..1] OF IA := [pl, NULL]; END_VAR
VAR CONSTANT k : FB; END_VAR
VAR ks : ARRAY[0..1] OF IA := [k, NULL]; END_VAR
M := 0;
END_METHOD
PROPERTY P : INT
GET
VAR pl : Plain; ips : ARRAY[0..1] OF IA := [pl, NULL]; END_VAR
P := 0;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR h : H; END_VAR END_PROGRAM`),
    ).toEqual([
      "Cannot assign Plain to IA: Plain does not implement IA",
      "The CONSTANT instance 'k' cannot be bound to interface IA: a method called through it could change it",
      "Cannot assign Plain to IA: Plain does not implement IA",
    ]);
    expect(
      errorsOf(`${BASE}
FUNCTION_BLOCK H
VAR p : Plain; END_VAR
METHOD PUBLIC M : INT
VAR p : FB; ips : ARRAY[0..1] OF IA := [p, NULL]; END_VAR
M := 0;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR h : H; r : INT; END_VAR r := h.M(); END_PROGRAM`),
    ).toEqual([]);
    expect(
      errorsOf(`${BASE}
TYPE S : STRUCT ips : ARRAY[0..1] OF IA := [NULL, NULL]; END_STRUCT END_TYPE
PROGRAM Main VAR s : S; END_VAR END_PROGRAM`),
    ).toEqual([]);
    const zero = compile(
      `${BASE}
TYPE S : STRUCT ips : ARRAY[0..1] OF IA := [0, 0]; END_STRUCT END_TYPE
PROGRAM Main VAR s : S; END_VAR END_PROGRAM`,
      { headerFileName: "generated.hpp", features: ["+interface_zero"] },
    );
    expect(zero.errors).toEqual([]);
    expect(zero.headerCode).toContain("static_cast<typename Array1D");
  });

  it("refuses REF() values stored in an interface variable or initializer", () => {
    expect(
      errorsOf(`${BASE}
PROGRAM Main
VAR fb : FB; ip : IA := REF(fb); END_VAR
ip := REF(fb);
END_PROGRAM`),
    ).toEqual([
      "Cannot assign REF_TO FB to IA",
      "Cannot assign REF_TO FB to IA: write '^' after the pointer to take what it points to",
    ]);
  });

  it("accepts a library FB implementing an interface and a library interface", () => {
    const built = compileStlib(
      [
        {
          fileName: "L.st",
          source: `INTERFACE LI
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK LFB IMPLEMENTS LI
METHOD PUBLIC M : INT
M := 9;
END_METHOD
END_FUNCTION_BLOCK`,
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.errors).toEqual([]);
    expect(built.archive?.manifest.functionBlocks?.[0]?.implements).toEqual([
      "LI",
    ]);
    expect(
      errorsOf(
        `PROGRAM Main
VAR lfb : LFB; ip : LI := lfb; r : INT; END_VAR
r := ip.M();
END_PROGRAM`,
        { libraries: [built.archive!] },
      ),
    ).toEqual([]);
  });
});
