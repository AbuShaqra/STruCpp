// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S22: a GET-only REFERENCE TO property is writable through its getter's
 * reference, on an FB instance and through an interface.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const errors = (source: string): string[] =>
  compile(source, {
    headerFileName: "generated.hpp",
    features: ["property"],
  }).errors.map((e) => e.message);

describe("S22: writes through REFERENCE TO properties", () => {
  it("allows writing an FB's GET-only REFERENCE TO property and its members", () => {
    expect(
      errors(`FUNCTION_BLOCK Z
VAR PUBLIC v : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR PUBLIC targetZ : Z; targetN : INT; END_VAR
PROPERTY P : REFERENCE TO Z
GET P REF= targetZ; END_GET
END_PROPERTY
PROPERTY N : REFERENCE TO INT
GET N REF= targetN; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : C; END_VAR
c.P.v := 1;
c.P := c.targetZ;
c.N := 2;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("allows writing through an interface's GET-only REFERENCE TO property", () => {
    const r = compile(
      `INTERFACE I
PROPERTY P : REFERENCE TO Z
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Z
VAR PUBLIC v : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C IMPLEMENTS I
VAR PUBLIC z : Z; END_VAR
PROPERTY P : REFERENCE TO Z
GET P REF= z; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : C; it : I; END_VAR
it := c;
it.P.v := 3;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features: ["property"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("itf_ref(IT).get_P()");
  });

  it("follows FB aliases and reference aliases to the property owner", () => {
    const r = compile(
      `FUNCTION_BLOCK Z
VAR PUBLIC v : INT; END_VAR
PROPERTY Q : INT
GET Q := v; END_GET
SET v := Q; END_SET
END_PROPERTY
PROPERTY RO : INT
GET RO := v; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR PUBLIC b : Z; targetN : INT; END_VAR
PROPERTY P : REFERENCE TO Z
GET P REF= b; END_GET
END_PROPERTY
PROPERTY N : REFERENCE TO INT
GET N REF= targetN; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE CA : C; END_TYPE
TYPE RC : REFERENCE TO C; END_TYPE
PROGRAM Main
VAR c : CA; c2 : C; r : RC; END_VAR
r REF= c2;
c.P.Q := 5;
r.N := 2;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features: ["property"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("set_Q(5)");
    expect(r.cppCode).not.toContain("set_N(");
  });

  it("refuses GET-only value properties behind a reference property and nested fields", () => {
    const r = compile(
      `FUNCTION_BLOCK Z
VAR PUBLIC v : INT; END_VAR
PROPERTY RO : INT
GET RO := v; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR PUBLIC z : Z; targetZ : Z; END_VAR
PROPERTY P : REFERENCE TO Z
GET P REF= targetZ; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : C; END_VAR
c.P.RO := 2;
c.z.RO := 3;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features: ["property"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Property 'RO' of 'Z' is read-only (no SET accessor).",
      "Property 'RO' of 'Z' is read-only (no SET accessor).",
    ]);
  });

  it("writes nested SET properties through THIS, bare and SUPER reference properties", () => {
    const r = compile(
      `FUNCTION_BLOCK Z
VAR PUBLIC v : INT; END_VAR
PROPERTY Q : INT
GET Q := v; END_GET
SET v := Q; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
VAR PUBLIC targetZ : Z; END_VAR
PROPERTY P : REFERENCE TO Z
GET P REF= targetZ; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD m
THIS.P.Q := 5;
P.Q := 6;
SUPER.P.Q := 7;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : Derived; END_VAR
d();
END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        features: ["property", "struct_extends"],
      },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode.match(/\.set_Q\([567]\)/g)).toEqual([
      ".set_Q(5)",
      ".set_Q(6)",
      ".set_Q(7)",
    ]);
    expect(r.cppCode).not.toMatch(/this->P|set_RO/);
  });

  it("refuses nested GET-only value properties on THIS, bare, SUPER and inherited fields", () => {
    const r = compile(
      `FUNCTION_BLOCK Z
VAR PUBLIC v : INT; END_VAR
PROPERTY RO : INT
GET RO := v; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
VAR PUBLIC z : Z; END_VAR
PROPERTY ROB : INT
GET ROB := z.v; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR PUBLIC targetZ : Z; END_VAR
PROPERTY P : REFERENCE TO Z
GET P REF= targetZ; END_GET
END_PROPERTY
METHOD m
THIS.P.RO := 1;
P.RO := 2;
THIS.ROB := 3;
ROB := 4;
SUPER.ROB := 5;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; END_VAR
d.z.RO := 6;
END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        features: ["property", "struct_extends"],
      },
    );
    expect(r.errors.map((e) => e.message).sort()).toEqual(
      [
        "Property 'RO' of 'Z' is read-only (no SET accessor).",
        "Property 'RO' of 'Z' is read-only (no SET accessor).",
        "Property 'RO' of 'Z' is read-only (no SET accessor).",
        "Property 'ROB' of 'Derived' is read-only (no SET accessor).",
        "Property 'ROB' of 'Derived' is read-only (no SET accessor).",
        "Property 'ROB' of 'Base' is read-only (no SET accessor).",
      ].sort(),
    );
  });

  it("still refuses a GET-only value property", () => {
    expect(
      errors(`FUNCTION_BLOCK C
VAR b : INT; END_VAR
PROPERTY P : INT
GET P := b; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR
c.P := 1;
END_PROGRAM`),
    ).toEqual(["Property 'P' of 'C' is read-only (no SET accessor)."]);
  });
});
