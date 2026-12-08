// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 78: a REF_TO compared by =, <>, EQ or NE with a REF_TO, POINTER
 * TO, ADR(...) or REF(...) of an unrelated target (`rb = ro`, `rb = ADR(i)`,
 * `rb = pb`, `rb = REF(i)`, `ri = rdi`) passed the checker and failed g++; it
 * is refused in every mode. Targets of the same type, or a block and a base
 * it extends either way (`rd = rb`, `rd = ADR(f)`, `rb = pd`) are accepted
 * and build (tests/integration/s20-ref-compare-types-e2e.test.ts).
 * Elementary targets C++ holds alike but IEC names apart
 * (`REF_TO DWORD = REF_TO UDINT`) are refused, as `rdw := rud` is.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const DECLS = `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
TYPE E1 : (A1, B1); END_TYPE
TYPE RB : REF_TO FBBase; END_TYPE
TYPE DWA : DWORD; END_TYPE
TYPE UDS : UDINT(0..100); END_TYPE
FUNCTION_BLOCK FBBase
VAR_OUTPUT q : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBOther
VAR_OUTPUT q : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBBase
END_FUNCTION_BLOCK
FUNCTION GetRo : REF_TO FBOther
END_FUNCTION
`;

const program = (body: string): string =>
  `${DECLS}PROGRAM Main
VAR f : FBBase; o : FBOther; d : FDer; i : INT; di : DINT; c : BOOL;
  b : BOOL; lw : LWORD; s : ST; ud : UDINT; e1 : E1;
  rb : REF_TO FBBase; rb2 : REF_TO FBBase; ro : REF_TO FBOther;
  rd : REF_TO FDer; ra : RB; pb : POINTER TO FBOther; pd : POINTER TO FDer;
  pf : POINTER TO FBBase; ri : REF_TO INT; rdi : REF_TO DINT;
  pi : POINTER TO INT; rs : REF_TO ST; ps : POINTER TO ST;
  rdw : REF_TO DWORD; rs10 : REF_TO STRING(10); rs20 : REF_TO STRING(20);
  re : REF_TO E1; rud : REF_TO UDINT; rl : REF_TO LINT; rlt : REF_TO LTIME;
  rw : REF_TO WORD; ru : REF_TO UINT; rby : REF_TO BYTE; rus : REF_TO USINT;
  rlw : REF_TO LWORD; rul : REF_TO ULINT; rdwa : REF_TO DWA; rus2 : REF_TO UDS;
  dw : DWORD; dwa : DWA; uds : UDS; pud : POINTER TO UDINT; END_VAR
${body}
END_PROGRAM`;

const TAIL = "the targets are unrelated types";

for (const strict of [false, true]) {
  const mode = strict ? "--strict" : "default";
  const result = (body: string) => compile(program(body), { strict });
  const errors = (body: string): string[] =>
    result(body).errors.map((e) => `${e.line}:${e.column} ${e.message}`);

  describe(`S20 item 78, ${mode}: addresses of unrelated targets`, () => {
    it.each([
      ["b := rb = ro;", "REF_TO FBBase", "REF_TO FBOther"],
      ["b := ro = rb;", "REF_TO FBOther", "REF_TO FBBase"],
      ["b := rb <> ro;", "REF_TO FBBase", "REF_TO FBOther"],
      ["b := rd = ro;", "REF_TO FDer", "REF_TO FBOther"],
      ["b := rb = ADR(i);", "REF_TO FBBase", "POINTER TO INT"],
      ["b := ADR(i) = rb;", "POINTER TO INT", "REF_TO FBBase"],
      ["b := rb = ADR(o);", "REF_TO FBBase", "POINTER TO FBOther"],
      ["b := rb = ADR(lw);", "REF_TO FBBase", "POINTER TO LWORD"],
      ["b := rb = pb;", "REF_TO FBBase", "POINTER TO FBOther"],
      ["b := pb = rb;", "POINTER TO FBOther", "REF_TO FBBase"],
      ["b := rb = REF(i);", "REF_TO FBBase", "REF_TO INT"],
      ["b := REF(i) = rb;", "REF_TO INT", "REF_TO FBBase"],
      ["b := rb = REF(o);", "REF_TO FBBase", "REF_TO FBOther"],
      ["b := ri = rdi;", "REF_TO INT", "REF_TO DINT"],
      ["b := ri = ADR(di);", "REF_TO INT", "POINTER TO DINT"],
      ["b := ri = REF(ud);", "REF_TO INT", "REF_TO UDINT"],
      ["b := ri = rs;", "REF_TO INT", "REF_TO ST"],
      ["b := re = ri;", "REF_TO E1", "REF_TO INT"],
      ["b := rw = rdw;", "REF_TO WORD", "REF_TO DWORD"],
      // One C++ storage type, but the IEC types differ (as `rdw := rud` does)
      ["b := rdw = rud;", "REF_TO DWORD", "REF_TO UDINT"],
      ["b := rud <> rdw;", "REF_TO UDINT", "REF_TO DWORD"],
      ["b := EQ(rdw, rud);", "REF_TO DWORD", "REF_TO UDINT"],
      ["b := NE(rud, rdw);", "REF_TO UDINT", "REF_TO DWORD"],
      ["b := rdw = REF(ud);", "REF_TO DWORD", "REF_TO UDINT"],
      ["b := REF(dw) = rud;", "REF_TO DWORD", "REF_TO UDINT"],
      ["b := rdw = ADR(ud);", "REF_TO DWORD", "POINTER TO UDINT"],
      ["b := rdw = pud;", "REF_TO DWORD", "POINTER TO UDINT"],
      ["b := rw = ru;", "REF_TO WORD", "REF_TO UINT"],
      ["b := rby = rus;", "REF_TO BYTE", "REF_TO USINT"],
      ["b := rlw = rul;", "REF_TO LWORD", "REF_TO ULINT"],
      ["b := rl = rlt;", "REF_TO LINT", "REF_TO LTIME"],
      // An alias is reported as its base
      ["b := rdwa = rud;", "REF_TO DWORD", "REF_TO UDINT"],
      ["b := rdwa = REF(ud);", "REF_TO DWORD", "REF_TO UDINT"],
      ["b := rus2 = rdw;", "REF_TO UDS", "REF_TO DWORD"],
      ["b := rs10 = rs20;", "REF_TO STRING(10)", "REF_TO STRING(20)"],
      ["b := ra = ro;", "REF_TO FBBase", "REF_TO FBOther"],
      ["b := rb = GetRo();", "REF_TO FBBase", "REF_TO FBOther"],
      ["b := rb = SEL(c, ro, ro);", "REF_TO FBBase", "REF_TO FBOther"],
      ["b := EQ(rb, ro);", "REF_TO FBBase", "REF_TO FBOther"],
      ["b := NE(rb, ro);", "REF_TO FBBase", "REF_TO FBOther"],
      ["b := EQ(rb, ADR(o));", "REF_TO FBBase", "POINTER TO FBOther"],
      ["b := NE(ADR(i), rb);", "POINTER TO INT", "REF_TO FBBase"],
    ])("refuses %s", (body, left, right) => {
      const found = errors(body);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatch(
        new RegExp(
          `^\\d+:\\d+ Cannot compare ${left.replace(/[()]/g, "\\$&")} with ${right.replace(/[()]/g, "\\$&")}: ${TAIL}$`,
        ),
      );
    });

    it.each([
      "b := rb = rb2;",
      "b := rb = rd;",
      "b := rd = rb;",
      "b := EQ(rd, rb);",
      "b := rb = ADR(d);",
      "b := rd = ADR(f);",
      "b := NE(ADR(f), rd);",
      "b := rb = REF(d);",
      "b := rd = REF(f);",
      "b := rb = pd;",
      "b := rd = pf;",
      "b := ri = pi;",
      "b := ri = ADR(i);",
      "b := rs = ADR(s);",
      "b := rs = ps;",
      "b := ra = rb;",
      "b := rb = 0;",
      "b := 0 <> rb;",
      "b := rb = lw;",
      "b := rb = SEL(c, rb, rb2);",
      "b := ri = SEL(c, ADR(i), ADR(i));",
      "b := rb = SEL(c, ADR(o), ADR(o));",
      // An alias of DWORD beside DWORD, a subrange of UDINT beside UDINT
      "b := rdwa = rdw;",
      "b := rdw = REF(dwa);",
      "b := rdwa = REF(dw);",
      "b := rus2 = rud;",
      "b := rud = REF(uds);",
      "b := rus2 = REF(ud);",
      "b := rud = rud;",
      // POINTER TO beside POINTER TO is not judged
      "b := pud = ADR(dw);",
    ])("accepts %s", (body) => {
      expect(errors(body)).toEqual([]);
    });
  });
}

describe("S20 item 78: ordering stays with its own check", () => {
  it("adds no unrelated-type error to rb > ro", () => {
    const found = compile(program("b := rb > ro;"), {}).errors.map(
      (e) => e.message,
    );
    expect(found.some((m) => m.endsWith(TAIL))).toBe(false);
  });
});
