// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 154: constant members behind properties on a library FB and
 * through an interface property prototype are followed.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const LIBRARY = compileStlib(
  [
    {
      source: `FUNCTION_BLOCK LB
VAR CONSTANT lk : INT := 5; END_VAR
VAR PUBLIC CONSTANT plk : INT := 9; END_VAR
VAR PUBLIC v : INT := 0; END_VAR
VAR_IN_OUT io : INT; END_VAR
END_FUNCTION_BLOCK`,
      fileName: "lb.st",
    },
  ],
  { name: "L", version: "1.0.0", namespace: "L" },
).archive;

const CHAIN_LIBRARY = compileStlib(
  [
    {
      source: `FUNCTION_BLOCK TGT
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LH
VAR PUBLIC p : POINTER TO TGT; END_VAR
PROPERTY PK : POINTER TO TGT
GET PK := p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK LB
VAR PUBLIC CONSTANT sub : LH := (p := NULL); END_VAR
END_FUNCTION_BLOCK`,
      fileName: "chain.st",
    },
  ],
  { name: "L", version: "1.0.0", namespace: "L" },
).archive;

const features = ["fb_property", "self_caret"];
const errors = (
  source: string,
  more: string[] = [],
  libraries = [LIBRARY],
): string[] =>
  compile(source, {
    headerFileName: "generated.hpp",
    features: [...features, ...more],
    libraries,
  }).errors.map((e) => e.message);

describe("S21 item 154: library blocks and interfaces in constant paths", () => {
  it("follows a property returning a POINTER TO a library FB", () => {
    expect(
      errors(`FUNCTION_BLOCK C
VAR p : POINTER TO LB; END_VAR
PROPERTY PK : POINTER TO LB
GET PK := p; END_GET
END_PROPERTY
METHOD m
THIS^.PK^.lk := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'p^.lk'"]);
    expect(
      errors(`PROGRAM Main
VAR p : POINTER TO LB; END_VAR
p^.v := 7;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("refuses a direct pointer dereference to a library FB's constant", () => {
    expect(
      errors(`PROGRAM Main
VAR p : POINTER TO LB; END_VAR
p^.lk := 3;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'p^.lk'"]);
  });

  it("follows an interface property prototype through an interface variable", () => {
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
INTERFACE I
PROPERTY PK : POINTER TO B
GET END_GET
END_PROPERTY
END_INTERFACE
INTERFACE I2 EXTENDS I
END_INTERFACE
PROGRAM Main
VAR it : I2; END_VAR
it.PK^.kf := 3;
END_PROGRAM`,
        ["property"],
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'it.PK^.kf'"]);
    expect(
      errors(
        `INTERFACE I
PROPERTY PL : POINTER TO LB
GET END_GET
END_PROPERTY
END_INTERFACE
PROGRAM Main
VAR it : I; END_VAR
it.PL^.lk := 3;
END_PROGRAM`,
        ["property"],
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'it.PL^.lk'"]);
  });
  it("follows interface property chains and container-typed interface properties", () => {
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
INTERFACE J
PROPERTY PK : POINTER TO B
GET END_GET
END_PROPERTY
END_INTERFACE
INTERFACE I
PROPERTY PJ : POINTER TO J
GET END_GET
END_PROPERTY
END_INTERFACE
PROGRAM Main
VAR it : I; END_VAR
it.PJ^.PK^.kf := 3;
END_PROGRAM`,
        ["property"],
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'it.PJ^.PK^.kf'"]);
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
TYPE AP : ARRAY[0..1] OF POINTER TO B; END_TYPE
INTERFACE I
PROPERTY P : AP
GET END_GET
END_PROPERTY
END_INTERFACE
PROGRAM Main
VAR it : I; END_VAR
it.P[0]^.kf := 3;
END_PROGRAM`,
        ["property"],
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'it.P[..]^.kf'"]);
  });

  it("follows a library FB's own property returning a pointer to LB", () => {
    expect(
      errors(`FUNCTION_BLOCK LH
VAR PUBLIC p : POINTER TO LB; END_VAR
PROPERTY PK : POINTER TO LB
GET PK := p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR lh : LH; END_VAR
lh.PK^.lk := 3;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'lh.PK^.lk'"]);
    expect(
      errors(`FUNCTION_BLOCK LH
VAR PUBLIC p : POINTER TO LB; END_VAR
PROPERTY PK : POINTER TO LB
GET PK := p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR lh : LH; END_VAR
lh.PK^.v := 3;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("keeps the interface getter's own VAR_INPUT CONSTANT refused", () => {
    expect(
      errors(
        `INTERFACE I
PROPERTY PK : POINTER TO B
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK B IMPLEMENTS I
VAR_INPUT CONSTANT ic : INT := 1; END_VAR
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^); END_GET
END_PROPERTY
METHOD m
VAR it : I; END_VAR
it := THIS^;
it.PK^.ic := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; END_VAR
b(); b.m();
END_PROGRAM`,
        ["property"],
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'it.PK^.ic'"]);
  });

  it("reports inherited library-base constants on a user FB and pointer", () => {
    expect(
      errors(`FUNCTION_BLOCK U EXTENDS LB
VAR PUBLIC u : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : U; p : POINTER TO U; END_VAR
u.plk := 3;
p^.plk := 3;
p^.lk := 3;
END_PROGRAM`),
    ).toEqual([
      "Cannot assign to CONSTANT variable 'u.plk'",
      "Cannot assign to CONSTANT variable 'p^.plk'",
      "Cannot assign to CONSTANT variable 'p^.lk'",
    ]);
  });

  it("does not add a constant error for a library FB VAR_IN_OUT", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT gl : LB; END_VAR
PROGRAM Main
gl.io := 3;
END_PROGRAM`),
    ).toEqual([
      "'io' is a VAR_IN_OUT of FUNCTION_BLOCK 'LB'; from outside it is bound in the call, not accessed through the instance",
    ]);
  });
  it("keeps a constant member before a library property in a declared chain", () => {
    expect(
      errors(
        `FUNCTION_BLOCK C
VAR p : POINTER TO LB; END_VAR
PROPERTY P : POINTER TO LB
GET P := p; END_GET
END_PROPERTY
METHOD m
THIS^.P^.sub.PK^.v := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        [CHAIN_LIBRARY],
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.P^.sub'"]);
    expect(
      errors(
        `PROGRAM Main
VAR p : POINTER TO LB; END_VAR
p^.sub.PK^.v := 3;
END_PROGRAM`,
        [],
        [CHAIN_LIBRARY],
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'p^.sub'"]);
  });
});
