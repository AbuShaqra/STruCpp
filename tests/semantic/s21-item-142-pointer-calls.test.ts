// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 142: block calls with named parameters through pointer aliases,
 * dereferences and elements; duplicate named inputs; members of elementary
 * values; interface aliases and interface argument forms.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const FEATURES = [
  "self_caret",
  "struct_extends",
  "program_methods",
  "property",
  "named_global_lists",
  "call_result_access",
  "library_namespaces",
  "fb_init",
];

const compileOk = (source: string) =>
  compile(source, { headerFileName: "generated.hpp", features: FEATURES });

const errors = (source: string): string[] =>
  compileOk(source).errors.map((e) => e.message);

describe("S21 item 142: pointer block calls and argument names", () => {
  it("calls blocks with named parameters through pointer aliases, dereferences and elements", () => {
    const r = compileOk(`TYPE PC : POINTER TO C; END_TYPE
TYPE H : STRUCT c : C; END_STRUCT END_TYPE
FUNCTION_BLOCK C
VAR_INPUT R : BOOL; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK W
VAR k : C; END_VAR
THIS^.k(R := TRUE);
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : C; pc : PC; p : POINTER TO C; h : H; hp : POINTER TO H; w : W; END_VAR
pc := ADR(c); pc^(R := TRUE);
p := ADR(c); p^(R := TRUE);
hp := ADR(h); hp[0].c(R := TRUE);
w();
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("(*strucpp::iec_deref(P, ");
  });

  it("refuses duplicate named inputs on blocks, functions and methods", () => {
    const block = errors(`FUNCTION_BLOCK C
VAR_INPUT R : BOOL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : C; END_VAR
c(R := TRUE, R := FALSE);
END_PROGRAM`);
    expect(block).toEqual(["Parameter 'R' of 'C' is given more than once"]);

    const fn = errors(`FUNCTION F : INT
VAR_INPUT a : INT; END_VAR
F := a;
END_FUNCTION
PROGRAM Main
VAR r : INT; END_VAR
r := F(a := 1, a := 2);
END_PROGRAM`);
    expect(fn).toEqual(["Parameter 'a' of 'F' is given more than once"]);

    const method = errors(`FUNCTION_BLOCK K
METHOD M : INT
VAR_INPUT a : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR k : K; r : INT; END_VAR
r := k.M(a := 1, a := 2);
END_PROGRAM`);
    expect(method).toEqual(["Parameter 'a' of 'k.M' is given more than once"]);
  });

  it("reports a member of an elementary variable", () => {
    expect(
      errors(`FUNCTION_BLOCK W
VAR CU : BOOL; END_VAR
THIS.CU.foo := TRUE;
END_FUNCTION_BLOCK
PROGRAM Main VAR w : W; END_VAR w(); END_PROGRAM`),
    ).toEqual(["A value of type 'BOOL' has no member 'foo'"]);
  });

  it("resolves interfaces through TYPE aliases", () => {
    const source = (implementsLine: string): string =>
      `INTERFACE I METHOD M : INT END_METHOD END_INTERFACE
TYPE AL : I; END_TYPE
FUNCTION_BLOCK K ${implementsLine}
METHOD M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT VAR_INPUT x : AL; END_VAR F := x.M(); END_FUNCTION
PROGRAM Main VAR k : K; r : INT; END_VAR r := F(k); END_PROGRAM`;
    const ok = compileOk(source("IMPLEMENTS I"));
    expect(ok.errors).toEqual([]);
    expect(ok.cppCode).toContain("IEC_ITF<I> X");
    expect(errors(source(""))).toContain(
      "Cannot assign K to I: K does not implement I",
    );
  });

  it("accepts interface arguments from an alias, reference property, block result and dereferenced pointer", () => {
    const r = compileOk(`INTERFACE I METHOD M : INT END_METHOD END_INTERFACE
TYPE AL : I; END_TYPE
TYPE PZ : POINTER TO Z; END_TYPE
FUNCTION_BLOCK Z IMPLEMENTS I
VAR_INPUT v : INT := 4; END_VAR
METHOD M : INT M := v; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR b : Z; END_VAR
PROPERTY P : REFERENCE TO Z GET P REF= b; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION Make : Z VAR z : Z; END_VAR Make := z; END_FUNCTION
FUNCTION F : INT VAR_INPUT x : I; END_VAR F := x.M(); END_FUNCTION
FUNCTION FAL : INT VAR_INPUT x : AL; END_VAR FAL := x.M(); END_FUNCTION
PROGRAM Main
VAR z : Z; c : C; p : PZ; q : POINTER TO Z; r : INT; END_VAR
r := FAL(z) + F(c.P) + F(Make());
p := ADR(z); q := ADR(z);
r := r + F(p^) + F(q^);
END_PROGRAM`);
    expect(r.errors).toEqual([]);
  });
});
