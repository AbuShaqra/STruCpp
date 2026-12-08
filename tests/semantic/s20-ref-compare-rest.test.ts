// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 85: REF_TO comparisons item 78 left, each of which passed the
 * checker and failed g++. A subrange's REF_TO beside its base (`rsr = ri`),
 * an INT alias beside INT (`ri = REF(mi)`) and REF_TOs of two interfaces
 * (`ritf = ritf2`) now build; ARRAY targets of other bounds or elements
 * (`rai = REF(ai4)`), a subrange of another base (`rs8 = ri`), REF of an
 * interface variable beside any other address (`ritf = REF(itf)`) and another
 * number of reference levels (`rb = REF(rb)`) are refused in every mode. A
 * REF_TO given the address of a subrange beside its base, or of an ARRAY of
 * other bounds (`ri := REF(s)`, `rai := REF(ai4)`), is refused as its REF_TO
 * store is. Targets of one C++ storage but other IEC types (a subrange of
 * WORD beside UINT, ARRAY OF WORD beside ARRAY OF UINT, REF_TO REF_TO DWORD
 * beside REF_TO REF_TO UDINT) are refused, as `rdw := rud` is. Built and run:
 * tests/integration/s20-ref-compare-rest-e2e.test.ts.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const DECLS = `TYPE SR : INT(0..10); END_TYPE
TYPE SR2 : INT(0..5); END_TYPE
TYPE SR8 : SINT(0..10); END_TYPE
TYPE SRA : SR; END_TYPE
TYPE SRW : WORD(0..10); END_TYPE
TYPE MI : INT; END_TYPE
TYPE RI : REF_TO INT; END_TYPE
TYPE A3 : ARRAY[1..3] OF INT; END_TYPE
TYPE A3B : ARRAY[1..3] OF INT; END_TYPE
TYPE A3X : A3; END_TYPE
TYPE A3D : ARRAY[1..3] OF DINT; END_TYPE
TYPE A4 : ARRAY[1..4] OF INT; END_TYPE
TYPE A3W : ARRAY[1..3] OF WORD; END_TYPE
TYPE A3U : ARRAY[1..3] OF UINT; END_TYPE
TYPE M2 : ARRAY[1..2, 1..3] OF INT; END_TYPE
INTERFACE ITF
END_INTERFACE
INTERFACE ITF2
END_INTERFACE
INTERFACE ITFX EXTENDS ITF
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS ITF
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBBase
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBBase
END_FUNCTION_BLOCK
`;

const program = (body: string): string =>
  `${DECLS}PROGRAM Main
VAR i : INT; s : SR; s8 : SR8; sa : SRA; mi : MI; b : BOOL;
  rsr : REF_TO SR; rs2 : REF_TO SR2; rs8 : REF_TO SR8; rsa : REF_TO SRA;
  rsw : REF_TO SRW; ri : REF_TO INT; rdi : REF_TO DINT; ru : REF_TO UINT;
  rmi : REF_TO MI; pi : POINTER TO INT; psr : POINTER TO SR;
  a3 : ARRAY[1..3] OF INT; a4 : ARRAY[1..4] OF INT; a30 : ARRAY[0..2] OF INT;
  ai3 : A3; ai3b : A3B; ai3x : A3X; ai3d : A3D; ai4 : A4; m2 : M2;
  rai : REF_TO A3; rai3b : REF_TO A3B; rai3x : REF_TO A3X; rad : REF_TO A3D;
  rai4 : REF_TO A4; rm : REF_TO M2; pai : POINTER TO A3;
  f : FB; itf : ITF; it2 : ITF2; itx : ITFX; ritf : REF_TO ITF;
  ritf2 : REF_TO ITF2; ritx : REF_TO ITFX; rf : REF_TO FB; pitf : POINTER TO ITF;
  fb : FBBase; rb : REF_TO FBBase; rd : REF_TO FDer; pb : POINTER TO FBBase;
  rrb : REF_TO REF_TO FBBase; rrd : REF_TO REF_TO FDer;
  prb : POINTER TO REF_TO FBBase; rpb : REF_TO POINTER TO FBBase;
  rri : REF_TO REF_TO INT; rali : REF_TO RI; ali : RI;
  rrdw : REF_TO REF_TO DWORD; rrud : REF_TO REF_TO UDINT;
  rrsr : REF_TO REF_TO SR; aw : A3W; au : A3U; raw : REF_TO A3W;
  au3 : ARRAY[1..3] OF UINT; END_VAR
${body}
END_PROGRAM`;

const TAIL = "the targets are unrelated types";
const ITF_TAIL =
  "cannot give a REF_TO: take REF of the FUNCTION_BLOCK instance, or use the interface variable itself";
const ASSIGN_TAIL =
  "a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type";
const quoted = (text: string): string =>
  text.replace(/[()[\].]/g, (c) => `\\${c}`);

for (const strict of [false, true]) {
  const mode = strict ? "--strict" : "default";
  const errors = (body: string): string[] =>
    compile(program(body), { strict }).errors.map(
      (e) => `${e.line}:${e.column} ${e.message}`,
    );

  describe(`S20 item 85, ${mode}: comparisons of targets C++ holds apart`, () => {
    it.each([
      // A subrange of another base
      ["b := rs8 = ri;", "REF_TO SR8", "REF_TO INT"],
      ["b := rs8 = rsr;", "REF_TO SR8", "REF_TO SR"],
      ["b := rsw = ri;", "REF_TO SRW", "REF_TO INT"],
      ["b := rsr = rdi;", "REF_TO SR", "REF_TO DINT"],
      // A subrange of WORD beside UINT (one C++ storage, other IEC types)
      ["b := rsw = ru;", "REF_TO SRW", "REF_TO UINT"],
      // ARRAY targets of other bounds or elements
      ["b := rai = REF(ai4);", "REF_TO A3", "REF_TO A4"],
      ["b := rai = REF(a4);", "REF_TO A3", "REF_TO ARRAY[1..4] OF INT"],
      ["b := rai = REF(a30);", "REF_TO A3", "REF_TO ARRAY[0..2] OF INT"],
      ["b := rai = REF(ai3d);", "REF_TO A3", "REF_TO A3D"],
      ["b := rai = rai4;", "REF_TO A3", "REF_TO A4"],
      ["b := rai = rad;", "REF_TO A3", "REF_TO A3D"],
      ["b := rai = ADR(ai4);", "REF_TO A3", "POINTER TO A4"],
      ["b := rm = rai;", "REF_TO M2", "REF_TO A3"],
      ["b := pai = REF(ai4);", "POINTER TO A3", "REF_TO A4"],
      ["b := NE(rai, REF(ai4));", "REF_TO A3", "REF_TO A4"],
      // Elements of one C++ storage, other IEC types (WORD and UINT)
      ["b := raw = REF(au);", "REF_TO A3W", "REF_TO A3U"],
      ["b := raw = REF(au3);", "REF_TO A3W", "REF_TO ARRAY[1..3] OF UINT"],
      // Another number of reference levels, or other targets below the first
      ["b := rb = REF(rb);", "REF_TO FBBase", "REF_TO REF_TO FBBase"],
      ["b := REF(rb) <> rb;", "REF_TO REF_TO FBBase", "REF_TO FBBase"],
      ["b := EQ(rb, REF(rb));", "REF_TO FBBase", "REF_TO REF_TO FBBase"],
      ["b := rrb = rb;", "REF_TO REF_TO FBBase", "REF_TO FBBase"],
      ["b := rb = ADR(rb);", "REF_TO FBBase", "POINTER TO REF_TO FBBase"],
      ["b := rrb = rpb;", "REF_TO REF_TO FBBase", "REF_TO POINTER TO FBBase"],
      [
        "b := rrb = REF(pb);",
        "REF_TO REF_TO FBBase",
        "REF_TO POINTER TO FBBase",
      ],
      ["b := rrb = rrd;", "REF_TO REF_TO FBBase", "REF_TO REF_TO FDer"],
      ["b := ri = rri;", "REF_TO INT", "REF_TO REF_TO INT"],
      ["b := ri = REF(ali);", "REF_TO INT", "REF_TO REF_TO INT"],
      ["b := rali = ri;", "REF_TO REF_TO INT", "REF_TO INT"],
      ["b := rrsr = rri;", "REF_TO REF_TO SR", "REF_TO REF_TO INT"],
      ["b := rrdw = rrud;", "REF_TO REF_TO DWORD", "REF_TO REF_TO UDINT"],
    ])("refuses %s", (body, left, right) => {
      const found = errors(body);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatch(
        new RegExp(
          `^\\d+:\\d+ Cannot compare ${quoted(left)} with ${quoted(right)}: ${TAIL}$`,
        ),
      );
    });

    it.each([
      ["b := ritf = REF(itf);", "ITF"],
      ["b := REF(itf) <> ritf;", "ITF"],
      ["b := EQ(ritf, REF(itf));", "ITF"],
      ["b := rf = REF(itf);", "ITF"],
      ["b := pitf = REF(itf);", "ITF"],
      ["b := REF(itf) = REF(it2);", "ITF"],
      ["b := REF(itx) = REF(itf);", "ITFX"],
      ["b := ADR(itf) = REF(it2);", "ITF2"],
    ])("refuses REF of an interface variable in %s", (body, name) => {
      const found = errors(body);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatch(
        new RegExp(
          `^\\d+:\\d+ REF of a variable of interface ${name} ${quoted(ITF_TAIL)}$`,
        ),
      );
    });

    it.each([
      ["ri := REF(s);", "REF_TO SR", "REF_TO INT"],
      ["ri := ADR(s);", "REF_TO SR", "REF_TO INT"],
      ["rsr := REF(i);", "REF_TO INT", "REF_TO SR"],
      ["rsr := REF(s8);", "REF_TO SR8", "REF_TO SR"],
      ["rai := REF(ai4);", "REF_TO A4", "REF_TO A3"],
      ["rai := ADR(ai4);", "REF_TO A4", "REF_TO A3"],
      ["rai := REF(a4);", "REF_TO ARRAY[1..4] OF INT", "REF_TO A3"],
      ["raw := REF(au);", "REF_TO A3U", "REF_TO A3W"],
      ["raw := REF(au3);", "REF_TO ARRAY[1..3] OF UINT", "REF_TO A3W"],
    ])("refuses the store %s", (body, value, target) => {
      const found = errors(body);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatch(
        new RegExp(
          `^\\d+:\\d+ Cannot assign ${quoted(value)} to ${quoted(target)}: ${quoted(ASSIGN_TAIL)}$`,
        ),
      );
    });

    it.each([
      // A subrange beside its base, or a subrange of the same base
      "b := rsr = ri;",
      "b := ri <> rsr;",
      "b := EQ(rsr, REF(i));",
      "b := NE(REF(i), rsr);",
      "b := ri = REF(s);",
      "b := rsr = ADR(i);",
      "b := ADR(i) = rsr;",
      "b := ri = ADR(s);",
      "b := rsr = pi;",
      "b := pi = rsr;",
      "b := ri = psr;",
      "b := rsr = psr;",
      "b := rs2 = rsr;",
      "b := rsa = ri;",
      "b := ri = REF(sa);",
      // An INT alias beside INT
      "b := ri = REF(mi);",
      "b := rmi = ri;",
      // ARRAY targets of the same bounds and elements
      "b := rai = REF(ai3);",
      "b := rai = REF(a3);",
      "b := rai = REF(ai3b);",
      "b := rai = REF(ai3x);",
      "b := rai = rai3b;",
      "b := rai = rai3x;",
      "b := rai = pai;",
      "b := rai = ADR(ai3);",
      "b := rm = REF(m2);",
      // Interfaces
      "b := ritf = ritf2;",
      "b := ritf = ritx;",
      "b := ritf = rf;",
      "b := ritf = REF(f);",
      "b := ritf = pitf;",
      "b := REF(itf) = REF(itf);",
      "b := REF(itf) = ADR(itf);",
      // The same levels and targets
      "b := rrb = REF(rb);",
      "b := rrb = ADR(rb);",
      "b := rrb = prb;",
      "b := rri = REF(ri);",
      "b := rri = REF(ali);",
      "b := rali = rri;",
      "b := ri = ali;",
      "b := rrsr = REF(rsr);",
      // Stores that build
      "rsr := REF(sa);",
      "rs2 := REF(s);",
      "rai := REF(a3);",
      "rai := REF(ai3x);",
      "raw := REF(aw);",
      "b := raw = REF(aw);",
    ])("accepts %s", (body) => {
      expect(errors(body)).toEqual([]);
    });
  });
}
