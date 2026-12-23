// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 77: (1) a value (an FB instance, STRUCT, ARRAY, STRING, REAL, ...)
 * bound to a REF_TO input of an FB, FUNCTION or METHOD passed the checker and
 * failed g++ (or, into an FB input, stored its bits as an address); it is
 * refused as the assignment `r := f` is. (2) A base-FB REF_TO compared with
 * the address of a derived instance (`rb = ADR(d)`) now builds, as
 * `rb = REF(d)` did. (3) A METHOD called on a VAR_IN_OUT FB of a block
 * (`io.Add(1)`) now reaches the caller's instance.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const DECLS = `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
TYPE AI : ARRAY[1..2] OF INT; END_TYPE
FUNCTION_BLOCK FB1
VAR_INPUT k : INT; END_VAR
METHOD M : INT
VAR_INPUT rm : REF_TO FB1; END_VAR
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FB1
END_FUNCTION_BLOCK
FUNCTION Fn : INT
VAR_INPUT rf : REF_TO FB1; END_VAR
Fn := 1;
END_FUNCTION
FUNCTION Fi : INT
VAR_INPUT ri : REF_TO INT; END_VAR
Fi := 1;
END_FUNCTION
FUNCTION_BLOCK T
VAR_INPUT rt : REF_TO FB1; rn : REF_TO INT; rs : REF_TO ST;
  rstr : REF_TO STRING; ra : REF_TO AI; rr : REF_TO REAL; END_VAR
END_FUNCTION_BLOCK
`;

const program = (body: string): string =>
  `${DECLS}PROGRAM Main
VAR f : FB1; d : FD; t : T; s : ST; i : INT; x : INT; str : STRING;
  a : AI; re : REAL; rI : REF_TO INT; rF : REF_TO FB1; b : BOOL;
  af : ARRAY[1..2] OF FB1; END_VAR
${body}
END_PROGRAM`;

const REF_TAIL = "a REF_TO takes REF(...), another reference or 0";

for (const strict of [false, true]) {
  const mode = strict ? "--strict" : "default";
  const errors = (body: string): string[] =>
    compile(program(body), { strict }).errors.map(
      (e) => `${e.line}:${e.column} ${e.message}`,
    );

  describe(`S20 item 77, ${mode}: a value into a REF_TO input`, () => {
    it.each([
      ["t(rt := f);", "28:9", "FB1", "REF_TO FB1", "rt"],
      ["t(rt := d);", "28:9", "FD", "REF_TO FB1", "rt"],
      ["t(rn := f);", "28:9", "FB1", "REF_TO INT", "rn"],
      ["t(rt := af[1]);", "28:9", "FB1", "REF_TO FB1", "rt"],
      ["t(rt := rF^);", "28:9", "FB1", "REF_TO FB1", "rt"],
      ["t(rs := s);", "28:9", "ST", "REF_TO ST", "rs"],
      ["t(rstr := str);", "28:11", "STRING", "REF_TO STRING", "rstr"],
      ["t(ra := a);", "28:9", "AI", "REF_TO AI", "ra"],
      ["t(rr := re);", "28:9", "REAL", "REF_TO REAL", "rr"],
      ["t(rr := 'abc');", "28:9", "STRING", "REF_TO REAL", "rr"],
      ["t(rn := TRUE);", "28:9", "BOOL", "REF_TO INT", "rn"],
      ["x := Fn(rf := f);", "28:15", "FB1", "REF_TO FB1", "RF"],
      ["x := Fn(f);", "28:9", "FB1", "REF_TO FB1", "RF"],
      ["x := Fi(re);", "28:9", "REAL", "REF_TO INT", "RI"],
      ["x := f.M(rm := f);", "28:16", "FB1", "REF_TO FB1", "rm"],
      ["x := f.M(d);", "28:10", "FD", "REF_TO FB1", "rm"],
      ["x := af[1].M(f);", "28:14", "FB1", "REF_TO FB1", "rm"],
    ])("refuses %s", (body, at, what, ref, input) => {
      expect(errors(body)).toEqual([
        `${at} Cannot pass ${what} to the ${ref} input '${input}': ${REF_TAIL}`,
      ]);
    });

    it("keeps the assignment's own text for `t.rt := f`", () => {
      expect(errors("t.rt := f;")).toEqual([
        "28:9 Cannot assign FB1 to REF_TO FB1: take the variable's address with REF(...)",
      ]);
    });

    it("keeps the integer text for an integer argument", () => {
      expect(errors("t(rn := i);")).toEqual([
        "28:9 An integer cannot be passed to the REF_TO input 'rn'; pass REF(...) or 0",
      ]);
    });

    it.each([
      "t(rt := REF(f));",
      "t(rt := REF(d));",
      "t(rt := rF);",
      "t(rt := 0);",
      "t(rn := REF(i));",
      "t(rn := ADR(i));",
      "t(rn := rI);",
      "t(rs := REF(s));",
      "x := Fn(REF(f));",
      "x := Fn(ADR(d));",
      "x := f.M(REF(d));",
      "x := Fi(rI);",
    ])("accepts %s", (body) => {
      expect(errors(body)).toEqual([]);
    });
  });

  describe(`S20 item 77, ${mode}: the own instance into a REF_TO input`, () => {
    const inBlock = (arg: string, dialect?: "iec-3"): string[] =>
      compile(
        `FUNCTION_BLOCK FB2
END_FUNCTION_BLOCK
FUNCTION_BLOCK T
VAR_INPUT rt : REF_TO FB1; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB1
VAR t : T; t2 : FB2; END_VAR
t(rt := ${arg});
END_FUNCTION_BLOCK`,
        { strict, ...(dialect ? { dialect } : {}) },
      ).errors.map((e) => `${e.line}:${e.column} ${e.message}`);

    it("refuses THIS^ and a member through THIS", () => {
      expect(inBlock("THIS^")).toEqual([
        `8:9 Cannot pass FB1 to the REF_TO FB1 input 'rt': ${REF_TAIL}`,
      ]);
      expect(inBlock("THIS.t2")).toEqual([
        `8:9 Cannot pass FB2 to the REF_TO FB1 input 'rt': ${REF_TAIL}`,
      ]);
    });

    it("refuses a bare THIS under iec-3, where it is the instance", () => {
      expect(inBlock("THIS", "iec-3")).toEqual([
        `8:9 Cannot pass FB1 to the REF_TO FB1 input 'rt': ${REF_TAIL}`,
      ]);
    });

    it("accepts NULL for the own block", () => {
      expect(inBlock("0")).toEqual([]);
    });
  });

  describe(`S20 item 77, ${mode}: a base REF_TO compared with ADR of a derived instance`, () => {
    it("builds `rb = ADR(d)`, `ADR(d) <> rb` and EQ/NE as operators", () => {
      const r = compile(
        program(
          "rF := REF(d); b := rF = ADR(d); b := ADR(d) <> rF; b := EQ(rF, ADR(d)); b := NE(ADR(f), rF);",
        ),
        { strict },
      );
      expect(r.errors).toEqual([]);
      expect(r.cppCode).toContain("B = RF == &(D);");
      expect(r.cppCode).toContain("B = &(D) != RF;");
    });
  });
}

describe("S20 item 77: a METHOD called on a VAR_IN_OUT FB", () => {
  const SOURCE = `FUNCTION_BLOCK FBase
VAR_OUTPUT n : INT; END_VAR
METHOD Inh
VAR_INPUT k : INT; END_VAR
n := n + k;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB1 EXTENDS FBase
METHOD Add : INT
VAR_INPUT k : INT; END_VAR
Add := k;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK UBase
VAR_IN_OUT io : FB1; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK User EXTENDS UBase
VAR r : INT; END_VAR
METHOD Mm : INT
Mm := io.Add(10);
END_METHOD
r := io.Add(1) + io.Add(2);
io.Inh(3);
END_FUNCTION_BLOCK
FUNCTION_BLOCK Own
VAR_IN_OUT io : FB1; END_VAR
io.Add(5);
END_FUNCTION_BLOCK
FUNCTION Fx : INT
VAR_IN_OUT io : FB1; END_VAR
Fx := io.Add(1);
END_FUNCTION
PROGRAM Main
VAR f : FB1; u : User; o : Own; r : INT; END_VAR
u(io := f);
o(io := f);
r := Fx(f);
END_PROGRAM`;

  it("calls the method on the instance the VAR_IN_OUT is bound to", () => {
    const r = compile(SOURCE);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("(*IO).ADD(1), (*IO).ADD(2)");
    expect(r.cppCode).toContain("(*IO).INH(3);");
    expect(r.cppCode).toContain("MM_result = (*IO).ADD(10);");
    expect(r.cppCode).toContain("(*IO).ADD(5);");
    // A FUNCTION's VAR_IN_OUT is a C++ reference already
    expect(r.cppCode).toContain("FX_result = IO.ADD(1);");
  });
});
