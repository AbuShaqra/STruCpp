// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 153: constant members behind properties when the declared pointee
 * is an alias, a further pointer level, an ARRAY or a STRUCT; ADR of an
 * accessor REFERENCE TO local; and REF= rebinding a constant REF_TO member.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const features = ["fb_property", "self_caret"];
const errors = (source: string): string[] =>
  compile(source, { headerFileName: "generated.hpp", features }).errors.map(
    (e) => e.message,
  );

const BASE = `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL g : B; END_VAR
`;

describe("S21 item 153: declared pointee and getter reference gaps", () => {
  it("follows an alias pointee when the getter value is untraced", () => {
    expect(
      errors(`${BASE}
TYPE PB : POINTER TO B; END_TYPE
FUNCTION mk : PB
mk := ADR(g);
END_FUNCTION
FUNCTION_BLOCK C
PROPERTY PK : PB
GET PK := mk(); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PK^.kf'"]);
  });

  it("follows further pointer levels, ARRAY and STRUCT pointees when untraced", () => {
    expect(
      errors(`${BASE}
FUNCTION mkpp : POINTER TO POINTER TO B
VAR pp : POINTER TO POINTER TO B; p : POINTER TO B; END_VAR
p := ADR(g); pp := ADR(p); mkpp := pp;
END_FUNCTION
FUNCTION_BLOCK C
PROPERTY PP : POINTER TO POINTER TO B
GET PP := mkpp(); END_GET
END_PROPERTY
METHOD m
THIS^.PP^^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PP^^.kf'"]);
    expect(
      errors(`${BASE}
TYPE AB : ARRAY[0..1] OF B; END_TYPE
FUNCTION mkarr : POINTER TO AB
VAR a : AB; END_VAR
mkarr := ADR(a);
END_FUNCTION
FUNCTION_BLOCK C
PROPERTY PK : POINTER TO AB
GET PK := mkarr(); END_GET
END_PROPERTY
METHOD m
THIS^.PK^[0].kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PK^[..].kf'"]);
    expect(
      errors(`${BASE}
TYPE S : STRUCT b : B; END_STRUCT END_TYPE
FUNCTION mks : POINTER TO S
VAR s : S; END_VAR
mks := ADR(s);
END_FUNCTION
FUNCTION_BLOCK C
PROPERTY PK : POINTER TO S
GET PK := mks(); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.b.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PK^.b.kf'"]);
  });

  it("follows ADR of an accessor REFERENCE TO local bound by REF=", () => {
    expect(
      errors(`TYPE S : STRUCT b : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR s : S; END_VAR
PROPERTY PK : POINTER TO S
GET
VAR t : REFERENCE TO S; END_VAR
t REF= THIS^.s;
PK := ADR(t);
END_GET
END_PROPERTY
METHOD m
THIS^.PK^.b.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.S.b.kf'"]);
  });

  it("reports REF= rebinding a constant REF_TO member or root", () => {
    expect(
      errors(`FUNCTION_BLOCK B
VAR PUBLIC m : REF_TO INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gi : INT; END_VAR
VAR_GLOBAL CONSTANT gb : B; END_VAR
PROGRAM Main
gb.m REF= gi;
END_PROGRAM`),
    ).toEqual([
      "REF= cannot rebind 'gb.m': the reference is part of a constant",
    ]);
    expect(
      errors(`VAR_GLOBAL gi : INT; END_VAR
VAR_GLOBAL CONSTANT gr : REF_TO INT; END_VAR
PROGRAM Main
gr REF= gi;
END_PROGRAM`),
    ).toEqual(["REF= cannot rebind 'gr': the reference is part of a constant"]);
    expect(
      errors(`FUNCTION_BLOCK B
VAR PUBLIC m : REF_TO INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gi : INT; END_VAR
VAR_GLOBAL gb : B; END_VAR
PROGRAM Main
gb.m REF= gi;
END_PROGRAM`),
    ).toEqual([
      "REF= binds a REFERENCE TO; 'gb.m' is a REF_TO: assign it with ':= REF(...)'",
    ]);
  });
  it("keeps a constant struct member reached through an untraced struct pointee", () => {
    expect(
      errors(`TYPE ST : STRUCT m : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK BB
VAR CONSTANT ks : ST := (m := 0); END_VAR
END_FUNCTION_BLOCK
TYPE S : STRUCT b : BB; END_STRUCT END_TYPE
FUNCTION mk : POINTER TO S
VAR s : S; END_VAR
mk := ADR(s);
END_FUNCTION
FUNCTION_BLOCK C
PROPERTY PK : POINTER TO S
GET PK := mk(); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.b.ks.m := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PK^.b.ks'"]);
  });

  it("reports constant REF_TO and REFERENCE TO members behind an untraced pointee", () => {
    for (const kind of ["REF_TO INT := NULL", "REFERENCE TO INT := REF(gy)"]) {
      const name = kind.startsWith("REF_TO") ? "m" : "kr";
      expect(
        errors(`VAR_GLOBAL gy : INT; END_VAR
FUNCTION_BLOCK B
VAR CONSTANT ${name} : ${kind}; END_VAR
END_FUNCTION_BLOCK
TYPE S : STRUCT b : B; END_STRUCT END_TYPE
FUNCTION mk : POINTER TO S
VAR s : S; END_VAR
mk := ADR(s);
END_FUNCTION
FUNCTION_BLOCK C
PROPERTY PK : POINTER TO S
GET PK := mk(); END_GET
END_PROPERTY
VAR y : INT; END_VAR
METHOD m
THIS^.PK^.b.${name} REF= y;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`),
      ).toEqual([
        `REF= cannot rebind 'THIS^.PK^.b.${name}': the reference is part of a constant`,
      ]);
    }
  });

  it("resolves REF(t) and REFERENCE TO initializers of accessor locals", () => {
    const SOURCE = (
      getter: string,
      prop: string,
    ): string => `TYPE S : STRUCT b : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR s, other : S; END_VAR
PROPERTY PK : ${prop}
GET
${getter}
END_GET
END_PROPERTY
METHOD m
THIS^.PK^.b.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`;
    expect(
      errors(
        SOURCE(
          "VAR t : REFERENCE TO S; END_VAR t REF= THIS^.other; PK := REF(t);",
          "REF_TO S",
        ),
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.other.b.kf'"]);
    expect(
      errors(
        SOURCE(
          "VAR t : REFERENCE TO S := REF(THIS^.other); END_VAR PK := ADR(t);",
          "POINTER TO S",
        ),
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.other.b.kf'"]);
  });

  it("resolves aliases of REFERENCE TO and REF_TO on rebind checks", () => {
    expect(
      errors(`TYPE RI : REF_TO INT; END_TYPE
VAR_GLOBAL gi : INT; END_VAR
VAR_GLOBAL CONSTANT gr : RI; END_VAR
PROGRAM Main
gr REF= gi;
END_PROGRAM`),
    ).toEqual(["REF= cannot rebind 'gr': the reference is part of a constant"]);
    expect(
      errors(`TYPE RI : REF_TO INT; END_TYPE
FUNCTION_BLOCK B
VAR PUBLIC m : RI; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gi : INT; END_VAR
VAR_GLOBAL CONSTANT gb : B; END_VAR
PROGRAM Main
gb.m REF= gi;
END_PROGRAM`),
    ).toEqual([
      "REF= cannot rebind 'gb.m': the reference is part of a constant",
    ]);
    expect(
      errors(`TYPE RI : REFERENCE TO INT; END_TYPE
TYPE S : STRUCT n : INT; r : RI; END_STRUCT END_TYPE
VAR_GLOBAL gi : INT; END_VAR
VAR_GLOBAL CONSTANT gs : S := (n := 1); END_VAR
PROGRAM Main
gs.r REF= gi;
END_PROGRAM`),
    ).toEqual([
      "REF= cannot rebind 'gs.r': the reference is part of a constant",
    ]);
  });

  it("reports REF= rebinding a constant array element of a reference type", () => {
    expect(
      errors(`VAR_GLOBAL gi : INT; END_VAR
VAR_GLOBAL CONSTANT ga : ARRAY[0..1] OF REF_TO INT; END_VAR
PROGRAM Main
ga[0] REF= gi;
END_PROGRAM`),
    ).toEqual([
      "REF= cannot rebind 'ga[..]': the reference is part of a constant",
    ]);
    expect(
      errors(`FUNCTION_BLOCK B
VAR PUBLIC arr : ARRAY[0..1] OF REF_TO INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gi : INT; END_VAR
VAR_GLOBAL CONSTANT gb : B; END_VAR
PROGRAM Main
gb.arr[0] REF= gi;
END_PROGRAM`),
    ).toEqual([
      "REF= cannot rebind 'gb.arr[..]': the reference is part of a constant",
    ]);
  });
  it("reports REF= through an array pointee's reference element", () => {
    for (const [prop, body, use] of [
      ["REFERENCE TO ARR", "GET PK REF= THIS^.a; END_GET", "gd.PK[0] REF= y;"],
      [
        "POINTER TO ARR",
        "GET PK := ADR(THIS^.a); END_GET",
        "gd.PK^[0] REF= y;",
      ],
    ] as const) {
      expect(
        errors(`TYPE ARR : ARRAY[0..1] OF REF_TO INT; END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC a : ARR; END_VAR
PROPERTY PK : ${prop}
${body}
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gy : INT; END_VAR
VAR_GLOBAL CONSTANT gd : D := (a := [REF(gy), REF(gy)]); END_VAR
PROGRAM Main
VAR y : INT; END_VAR
${use}
END_PROGRAM`),
      ).toEqual([
        "REF= cannot rebind 'gd[..]': the reference is part of a constant",
      ]);
    }
  });
});
