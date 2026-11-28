// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: forms that were refused and now build and run with their values
 * (IEC 61131-3 Table 35 ADD/SUB of dates and times and their typed names,
 * `NS.E#Member`, a test variable hiding a list global, a test PROGRAM
 * instance with an initial value), and the global creation order where a
 * wrong order shows as a wrong value: FB_init reading a late global, NULL
 * interface arrays, stores through pointers, references and in/outs.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");

describe.skipIf(!hasGpp)(
  "not supported yet, and global creation order — e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    let n = 0;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16e-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const build = (
      source: string,
      features: string[],
      print: string,
      libraries = BUNDLED,
    ): string => {
      const result = compile(source, {
        headerFileName: "generated.hpp",
        libraries,
        features,
      });
      expect(result.errors.map((e) => e.message)).toEqual([]);
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `s16e_${++n}`,
        mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${print} << std::endl;
    return 0;
}
`,
      }).trim();
    };

    it("ADD and SUB of dates and times, as the operators", () => {
      expect(
        build(
          `PROGRAM MAIN
VAR
  t1 : TIME := T#2s; t2 : TIME := T#500ms; r1 : TIME; r2 : TIME; r3: TIME;
  td : TOD := TOD#10:00:00; r4 : TOD; r5 : TIME;
  dt1 : DT := DT#2020-01-02-00:00:00; dt2 : DT := DT#2020-01-01-00:00:00; r6 : TIME; r7 : DT;
  d1 : DATE := D#2020-01-03; d2 : DATE := D#2020-01-01; r8 : TIME;
  i1 : DINT; i2 : DINT; i3: DINT; i4: DINT; i5: DINT; i6: DINT; i7:DINT; i8:DINT;
END_VAR
r1 := ADD(t1, t2); r2 := SUB(t1, t2); r3 := DIV(t1, 2);
r4 := ADD(td, t1); r5 := SUB(td, TOD#09:00:00);
r6 := SUB(dt1, dt2); r7 := SUB(dt1, t1); r8 := SUB(d1, d2);
i1 := TIME_TO_DINT(r1); i2 := TIME_TO_DINT(r2); i3 := TIME_TO_DINT(r3); i4 := TOD_TO_DINT(r4);
i5 := TIME_TO_DINT(r5); i6 := TIME_TO_DINT(r6); i7 := DT_TO_DINT(r7); i8 := TIME_TO_DINT(r8);
END_PROGRAM
`,
          [],
          '(long long)p.I1 << " " << (long long)p.I2 << " " << (long long)p.I3 << " " << (long long)p.I4 << " " << (long long)p.I5 << " " << (long long)p.I6 << " " << (long long)p.I7 << " " << (long long)p.I8',
        ),
      ).toBe("2500 1500 1000 36002000 3600000 86400000 1577923198 172800000");
    });

    it("the typed Table 35 names", () => {
      expect(
        build(
          `PROGRAM MAIN
VAR
  t1 : TIME := T#2s; t2 : TIME := T#500ms; r1 : TIME; r2 : TIME;
  td : TOD := TOD#10:00:00; r4 : TOD; r5 : TIME; r9: TOD;
  dt1 : DT := DT#2020-01-02-00:00:00; dt2 : DT := DT#2020-01-01-00:00:00; r6 : TIME; r7 : DT; r10 : DT;
  d1 : DATE := D#2020-01-03; d2 : DATE := D#2020-01-01; r8 : TIME;
  r11: TIME; r12: TIME;
  i1 : DINT; i2 : DINT; i4: DINT; i5: DINT; i6: DINT; i7:DINT; i8:DINT; i9:DINT; i10:DINT; i11: DINT; i12:DINT;
END_VAR
r1 := ADD_TIME(t1, t2); r2 := SUB_TIME(t1, t2);
r4 := ADD_TOD_TIME(td, t1); r5 := SUB_TOD_TOD(td, TOD#09:00:00); r9 := SUB_TOD_TIME(td, t1);
r6 := SUB_DT_DT(dt1, dt2); r7 := SUB_DT_TIME(dt1, t1); r10 := ADD_DT_TIME(dt1, t1); r8 := SUB_DATE_DATE(d1, d2);
r11 := MUL_TIME(t1, 3); r12 := DIV_TIME(t1, 4);
i1 := TIME_TO_DINT(r1); i2 := TIME_TO_DINT(r2); i4 := TOD_TO_DINT(r4);
i5 := TIME_TO_DINT(r5); i6 := TIME_TO_DINT(r6); i7 := DT_TO_DINT(r7); i8 := TIME_TO_DINT(r8);
i9 := TOD_TO_DINT(r9); i10 := DT_TO_DINT(r10); i11 := TIME_TO_DINT(r11); i12 := TIME_TO_DINT(r12);
END_PROGRAM
`,
          [],
          '(long long)p.I1 << " " << (long long)p.I2 << " " << (long long)p.I4 << " " << (long long)p.I5 << " " << (long long)p.I6 << " " << (long long)p.I7 << " " << (long long)p.I8 << " " << (long long)p.I9 << " " << (long long)p.I10 << " " << (long long)p.I11 << " " << (long long)p.I12',
        ),
      ).toBe(
        "2500 1500 36002000 3600000 86400000 1577923198 172800000 35998000 1577923202 6000 500",
      );
    });

    it("the long forms, overloaded and typed", () => {
      expect(
        build(
          `PROGRAM MAIN
VAR
  t1 : LTIME := LTIME#2s; t2 : LTIME := LTIME#500ms; r1 : LTIME; r2 : LTIME; r3: LTIME;
  td : LTOD := LTOD#10:00:00; r4 : LTOD; r5 : LTIME;
  dt1 : LDT := LDT#2020-01-02-00:00:00; dt2 : LDT := LDT#2020-01-01-00:00:00; r6 : LTIME; r7 : LDT;
  d1 : LDATE := LDATE#2020-01-03; d2 : LDATE := LDATE#2020-01-01; r8 : LTIME;
  r9: LTIME; r10: LTIME; r11 : LTOD; r12 : LDT; r13: LTIME; r14: LTIME;
  i1 : LINT; i2 : LINT; i3: LINT; i4: LINT; i5: LINT; i6: LINT; i7:LINT; i8:LINT; i9:LINT; i10:LINT;i11:LINT;i12:LINT;i13:LINT;i14:LINT;
END_VAR
r1 := ADD(t1, t2); r2 := SUB(t1, t2); r3 := DIV(t1, 2);
r4 := ADD(td, t1); r5 := SUB(td, LTOD#09:00:00);
r6 := SUB(dt1, dt2); r7 := SUB(dt1, t1); r8 := SUB(d1, d2);
r9 := ADD_LTIME(t1, t2); r10 := SUB_LDT_LDT(dt1, dt2); r11 := ADD_LTOD_LTIME(td, t1); r12 := ADD_LDT_LTIME(dt1, t1);
r13 := SUB_LDATE_LDATE(d1, d2); r14 := DIV_LTIME(t1, 4);
i1 := LTIME_TO_LINT(r1); i2 := LTIME_TO_LINT(r2); i3 := LTIME_TO_LINT(r3); i4 := LTOD_TO_LINT(r4);
i5 := LTIME_TO_LINT(r5); i6 := LTIME_TO_LINT(r6); i7 := LDT_TO_LINT(r7); i8 := LTIME_TO_LINT(r8);
i9 := LTIME_TO_LINT(r9); i10 := LTIME_TO_LINT(r10); i11 := LTOD_TO_LINT(r11); i12 := LDT_TO_LINT(r12); i13 := LTIME_TO_LINT(r13); i14 := LTIME_TO_LINT(r14);
END_PROGRAM
`,
          [],
          '(long long)p.I1 << " " << (long long)p.I2 << " " << (long long)p.I3 << " " << (long long)p.I4 << " " << (long long)p.I5 << " " << (long long)p.I6 << " " << (long long)p.I7 << " " << (long long)p.I8 << " " << (long long)p.I9 << " " << (long long)p.I10 << " " << (long long)p.I11 << " " << (long long)p.I12 << " " << (long long)p.I13 << " " << (long long)p.I14',
        ),
      ).toBe(
        "2500000000 1500000000 1000000000 36002000000000 3600000000000 86400000000000 1577923198000000000 172800000000000 2500000000 86400000000000 36002000000000 1577923202000000000 172800000000000 500000000",
      );
    });

    it("a long typed name given short arguments converts IN1 first; named arguments and EN/ENO", () => {
      expect(
        build(
          `PROGRAM MAIN
VAR td : TOD := TOD#10:00:00; t2 : TOD := TOD#23:00:00; t : TIME := T#1h; lt : LTIME; ld : LTOD; lt2 : LTIME; ok : BOOL;
  d1 : DATE := D#2020-01-01; d2 : DATE := D#2021-01-01; ltd : LTIME; I : LINT; J : LINT; K : LINT; L : LINT; M : LINT; N : DINT; O: DINT; P : DINT;
  tt : TIME; ts : TIME;
END_VAR
lt := SUB_LTOD_LTOD(td, t2); ld := ADD_LTOD_LTIME(IN1 := td, IN2 := t); lt2 := SUB_LTOD_LTOD(TO_LTOD(td), t2);
ltd := SUB_LDATE_LDATE(d2, d1);
tt := SUB(IN1 := td, IN2 := t2); ts := td - t2;
tt := SUB_TOD_TOD(EN := TRUE, IN1 := td, IN2 := t2, ENO => ok); N := TIME_TO_DINT(tt);
O := TIME_TO_DINT(tt); P := TIME_TO_DINT(ts);
I := LTIME_TO_LINT(lt); J := LTOD_TO_LINT(ld); K := LTIME_TO_LINT(lt2); L := LTIME_TO_LINT(ltd);
END_PROGRAM
`,
          [],
          '(long long)p.I << " " << (long long)p.J << " " << (long long)p.K << " " << (long long)p.L << " " << (long long)p.N << " " << (long long)p.O << " " << (long long)p.P << " " << (long long)p.OK',
        ),
      ).toBe(
        "-46800000000000 39600000000000 -46800000000000 31622400000000000 -46800000 -46800000 -46800000 1",
      );
    });

    it("a user FUNCTION named like a typed Table 35 name is called", () => {
      expect(
        build(
          `FUNCTION ADD_TOD_TIME : INT
VAR_INPUT a : INT; b : INT; END_VAR
ADD_TOD_TIME := a * b;
END_FUNCTION
PROGRAM MAIN
VAR I : INT; END_VAR
I := ADD_TOD_TIME(3, 4);
END_PROGRAM
`,
          [],
          "(long long)p.I",
        ),
      ).toBe("12");
    });

    it("FB_init reading a global created after the PROGRAM instances runs after it", () => {
      expect(
        build(
          `PROGRAM Setup
VAR_OUTPUT o : INT := 7; END_VAR
o := o + 1;
END_PROGRAM
FUNCTION F : INT
Setup();
F := Setup.o;
END_FUNCTION
FUNCTION_BLOCK FBG
VAR_OUTPUT v : INT; END_VAR
VAR_EXTERNAL gy : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := gy * 10;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  gfb : FBG;
  gy : INT := F();
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gfb : FBG; gy : INT; END_VAR
VAR V : INT; Y : INT; END_VAR
V := gfb.v; Y := gy;
END_PROGRAM
`,
          ["+fb_init", "+program_methods"],
          '(long long)p.V << " " << (long long)p.Y',
        ),
      ).toBe("80 8");
    });

    it("an all-NULL ARRAY OF interface global runs no implementer while globals are created", () => {
      expect(
        build(
          `INTERFACE I_X
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_X IMPLEMENTS I_X
VAR_EXTERNAL x : INT; END_VAR
METHOD M : INT
M := x + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_EXTERNAL gi : ARRAY[0..1] OF I_X; END_VAR
IF gi[0] <> 0 THEN F := gi[0].M(); ELSE F := 7; END_IF
END_FUNCTION
VAR_GLOBAL
  gi : ARRAY[0..1] OF I_X;
  fx : FB_X;
  x : INT := F();
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gi : ARRAY[0..1] OF I_X; fx : FB_X; x : INT; END_VAR
VAR O1 : INT; O2 : INT; END_VAR
O1 := x;
gi[0] := fx;
O2 := gi[0].M();
END_PROGRAM
`,
          [],
          '(long long)p.O1 << " " << (long long)p.O2',
        ),
      ).toBe("7 8");
    });

    it("pp^ := ADR(g) does not widen another pointer's dereference", () => {
      expect(
        build(
          `FUNCTION H : INT
VAR p : POINTER TO INT; pp : POINTER TO POINTER TO INT; END_VAR
VAR_EXTERNAL ga : INT; END_VAR
pp := ADR(p); pp^ := ADR(ga); H := 0;
END_FUNCTION
FUNCTION F : INT
VAR_EXTERNAL gq : POINTER TO INT; END_VAR
F := gq^ + H();
END_FUNCTION
FUNCTION K : INT
VAR_EXTERNAL gx : INT; END_VAR
VAR q : POINTER TO INT; END_VAR
q := ADR(gx); K := 0;
END_FUNCTION
VAR_GLOBAL
  gq : POINTER TO INT := ADR(gb);
  gx : INT := F();
  gk : INT := K();
  ga : INT := 4;
  gb : INT := 3;
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gx : INT; END_VAR
VAR X : INT; END_VAR
X := gx;
END_PROGRAM
`,
          ["+pointer_to"],
          "(long long)p.X",
        ),
      ).toBe("3");
    });

    it("a pointer stored through a pointer to it still orders the global it gets", () => {
      expect(
        build(
          `FUNCTION H : INT
VAR pp : POINTER TO POINTER TO INT; END_VAR
VAR_EXTERNAL gp : POINTER TO INT; gy : INT; END_VAR
pp := ADR(gp); pp^ := ADR(gy); H := 0;
END_FUNCTION
FUNCTION F : INT
VAR_EXTERNAL gp : POINTER TO INT; END_VAR
F := H() + gp^ * 10;
END_FUNCTION
VAR_GLOBAL
  ga : INT := 1;
  gp : POINTER TO INT := ADR(ga);
  gx : INT := F();
  gy : INT := 7;
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gx : INT; END_VAR
VAR X : INT; END_VAR
X := gx;
END_PROGRAM
`,
          ["+pointer_to"],
          "(long long)p.X",
        ),
      ).toBe("70");
    });

    it("the same through a TYPE alias of the pointer-to-pointer type", () => {
      expect(
        build(
          `TYPE PPINT : POINTER TO POINTER TO INT; END_TYPE
FUNCTION H : INT
VAR pp : PPINT; END_VAR
VAR_EXTERNAL gp : POINTER TO INT; gy : INT; END_VAR
pp := ADR(gp); pp^ := ADR(gy); H := 0;
END_FUNCTION
FUNCTION F : INT
VAR_EXTERNAL gp : POINTER TO INT; END_VAR
F := H() + gp^ * 10;
END_FUNCTION
VAR_GLOBAL
  ga : INT := 1;
  gp : POINTER TO INT := ADR(ga);
  gx : INT := F();
  gy : INT := 7;
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gx : INT; END_VAR
VAR X : INT; END_VAR
X := gx;
END_PROGRAM
`,
          ["+pointer_to"],
          "(long long)p.X",
        ),
      ).toBe("70");
    });

    it("a REFERENCE TO member rebound in code creation calls orders its new target", () => {
      expect(
        build(
          `TYPE ST_V : STRUCT v : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB_R
VAR_OUTPUT r : REFERENCE TO ST_V; END_VAR
VAR_EXTERNAL ga, gy : ST_V; END_VAR
METHOD First : BOOL
r REF= ga; First := TRUE;
END_METHOD
METHOD Rebind : BOOL
r REF= gy; Rebind := TRUE;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_EXTERNAL gfb : FB_R; END_VAR
gfb.First(); gfb.Rebind();
F := gfb.r.v * 10;
END_FUNCTION
FUNCTION K : INT
VAR_EXTERNAL gx : INT; END_VAR
VAR q : POINTER TO INT; END_VAR
q := ADR(gx); K := 0;
END_FUNCTION
VAR_GLOBAL
  ga : ST_V := (v := 1);
  gfb : FB_R;
  gx : INT := F();
  gk : INT := K();
  gy : ST_V := (v := 5);
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gx : INT; END_VAR
VAR X : INT; END_VAR
X := gx;
END_PROGRAM
`,
          ["+ref_assign", "+reference_to"],
          "(long long)p.X",
        ),
      ).toBe("50");
    });

    it("a store through a VAR_IN_OUT bound to a global keeps the declaration order with a later reader", () => {
      expect(
        build(
          `FUNCTION SetIt : INT
VAR_IN_OUT io : INT; END_VAR
io := 9; SetIt := 0;
END_FUNCTION
FUNCTION W : INT
VAR_EXTERNAL gs : INT; END_VAR
W := SetIt(gs);
END_FUNCTION
FUNCTION R : INT
VAR_EXTERNAL gs : INT; END_VAR
R := gs;
END_FUNCTION
FUNCTION Q : INT
VAR_EXTERNAL gr : INT; END_VAR
Q := gr;
END_FUNCTION
VAR_GLOBAL
  gs : INT := 1;
  gq : INT := Q();
  gw : INT := W();
  gr : INT := R();
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gr : INT; END_VAR
VAR X : INT; END_VAR
X := gr;
END_PROGRAM
`,
          [],
          "(long long)p.X",
        ),
      ).toBe("9");
    });

    it("a store through a pointer keeps the declaration order with a later reader", () => {
      expect(
        build(
          `FUNCTION SetIt : INT
VAR_IN_OUT io : INT; END_VAR
io := 9; SetIt := 0;
END_FUNCTION
FUNCTION W : INT
VAR p : POINTER TO INT; END_VAR
VAR_EXTERNAL gs : INT; END_VAR
p := ADR(gs); p^ := 9; W := 0;
END_FUNCTION
FUNCTION R : INT
VAR_EXTERNAL gs : INT; END_VAR
R := gs;
END_FUNCTION
FUNCTION Q : INT
VAR_EXTERNAL gr : INT; END_VAR
Q := gr;
END_FUNCTION
VAR_GLOBAL
  gs : INT := 1;
  gq : INT := Q();
  gw : INT := W();
  gr : INT := R();
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gr : INT; END_VAR
VAR X : INT; END_VAR
X := gr;
END_PROGRAM
`,
          ["+pointer_to"],
          "(long long)p.X",
        ),
      ).toBe("9");
    });

    it("a store through an FB VAR_IN_OUT keeps the declaration order with a later reader", () => {
      expect(
        build(
          `FUNCTION_BLOCK FB_S
VAR_IN_OUT io : INT; END_VAR
io := 9;
END_FUNCTION_BLOCK
FUNCTION W : INT
VAR_EXTERNAL gs : INT; END_VAR
VAR f : FB_S; END_VAR
f(io := gs); W := 0;
END_FUNCTION
FUNCTION R : INT
VAR_EXTERNAL gs : INT; END_VAR
R := gs;
END_FUNCTION
FUNCTION Q : INT
VAR_EXTERNAL gr : INT; END_VAR
Q := gr;
END_FUNCTION
VAR_GLOBAL
  gs : INT := 1;
  gq : INT := Q();
  gw : INT := W();
  gr : INT := R();
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gr : INT; END_VAR
VAR X : INT; END_VAR
X := gr;
END_PROGRAM
`,
          [],
          "(long long)p.X",
        ),
      ).toBe("9");
    });

    it("a store through a REFERENCE TO keeps the declaration order with a later reader", () => {
      expect(
        build(
          `FUNCTION SetIt : INT
VAR_IN_OUT io : INT; END_VAR
io := 9; SetIt := 0;
END_FUNCTION
FUNCTION W : INT
VAR r : REFERENCE TO INT; END_VAR
VAR_EXTERNAL gs : INT; END_VAR
r REF= gs; r := 9; W := 0;
END_FUNCTION
FUNCTION R : INT
VAR_EXTERNAL gs : INT; END_VAR
R := gs;
END_FUNCTION
FUNCTION Q : INT
VAR_EXTERNAL gr : INT; END_VAR
Q := gr;
END_FUNCTION
VAR_GLOBAL
  gs : INT := 1;
  gq : INT := Q();
  gw : INT := W();
  gr : INT := R();
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gr : INT; END_VAR
VAR X : INT; END_VAR
X := gr;
END_PROGRAM
`,
          ["+ref_assign", "+reference_to"],
          "(long long)p.X",
        ),
      ).toBe("9");
    });

    it("standard functions in FB_init do not count as storing a member", () => {
      expect(
        build(
          `FUNCTION_BLOCK FB_A
VAR_OUTPUT m : INT := 1; END_VAR
VAR k : INT := 3; s : STRING := 'ab'; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
k := ABS(-5) + LEN(s) + MAX(1, 2);
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  ga : FB_A;
  gv : INT := ga.m;
END_VAR
PROGRAM MAIN
VAR_EXTERNAL gv : INT; ga : FB_A; END_VAR
VAR V : INT; M : INT; END_VAR
V := gv; M := ga.m;
END_PROGRAM
`,
          ["+fb_init"],
          '(long long)p.V << " " << (long long)p.M',
        ),
      ).toBe("1 1");
    });

    it("NS.E#Member names a library enumeration value, also in CASE and initializers", () => {
      const lib = compileStlib(
        [{ source: "TYPE XE : (LA, LB2, LC); END_TYPE\n", fileName: "LB.st" }],
        {
          name: "LB",
          version: "1.0.0",
          namespace: "LB",
          dependencies: BUNDLED,
        },
      );
      expect(lib.errors).toEqual([]);
      const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
      expect(
        build(
          `PROGRAM MAIN
VAR f : LB.XE := LB.XE#LB2; I : INT; J : INT; K : INT;
  ar : ARRAY[0..2] OF LB.XE := [LB.XE#LC, LB.XE#LA, LB.XE#LB2]; END_VAR
CASE f OF
  LB.XE#LA: I := 1;
  LB.XE#LB2: I := 2;
ELSE I := 3;
END_CASE
J := TO_INT(ar[0]);
IF f = LB.XE#LB2 THEN K := 1; END_IF
END_PROGRAM
`,
          ["+library_namespaces"],
          '(int)p.I << " " << (int)p.J << " " << (int)p.K',
          [...BUNDLED, archive],
        ),
      ).toBe("2 2 1");
    });

    it("a library FUNCTION named like a Table 35 typed name is that FUNCTION", () => {
      const lib = compileStlib(
        [
          {
            source: `FUNCTION SUB_DT_DT : DINT
VAR_INPUT IN1 : DT; IN2 : DT; END_VAR
SUB_DT_DT := 42;
END_FUNCTION
FUNCTION ADD_TOD_TIME : TOD
VAR_INPUT IN1 : TOD; IN2 : TIME; END_VAR
ADD_TOD_TIME := TOD#12:00:00;
END_FUNCTION
`,
            fileName: "L35.st",
          },
        ],
        {
          name: "L35",
          version: "1.0.0",
          namespace: "l35",
          dependencies: BUNDLED,
        },
      );
      expect(lib.errors).toEqual([]);
      const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
      expect(
        build(
          `PROGRAM MAIN
VAR A : DINT; x : DT; o : TOD; T : TOD; END_VAR
T := ADD_TOD_TIME(o, T#1s);
A := SUB_DT_DT(x, x);
END_PROGRAM
`,
          [],
          '(long long)p.A << " " << TOD_TO_MS(p.T)',
          [...BUNDLED, archive],
        ),
      ).toBe("42 43200000");
    });

    it("a test variable hiding a list global reaches the global as LIST.x", () => {
      const { stdout, exitCode } = runE2ETestPipeline({
        sourceST:
          "PROGRAM P\nVAR y : INT; END_VAR\ny := GVL.x + 1;\nEND_PROGRAM\n",
        testST: `SETUP
  VAR x : INT := 40; END_VAR
  GVL.x := GVL.x + 1;
END_SETUP
TEST 'hide'
  VAR v : INT := GVL.x; x : INT := 10; END_VAR
  ASSERT_EQ(v, 4);
  GVL.x := x + 1;
  ASSERT_EQ(GVL.x, 11);
  ASSERT_EQ(x, 10);
END_TEST
TEST 'the setup variable'
  ASSERT_EQ(x, 40);
  ASSERT_EQ(GVL.x, 12);
END_TEST
`,
        compileOptions: {
          features: ["+named_global_lists"],
          additionalSources: [
            {
              source: "VAR_GLOBAL x : INT := 3; END_VAR\n",
              fileName: "GVL.st",
              globalListName: "GVL",
            },
          ],
        },
        passSourceAst: true,
        testFeatures: ["+named_global_lists"],
      });
      expect(stdout).toContain("2 tests, 2 passed, 0 failed");
      expect(exitCode).toBe(0);
    });

    it("a TEST variable named like a SETUP variable is the test's own", () => {
      const { stdout, exitCode } = runE2ETestPipeline({
        sourceST: "PROGRAM P\nEND_PROGRAM\n",
        testST: `SETUP
  VAR x : INT := 40; END_VAR
END_SETUP
TEST 'shadow'
  VAR x : INT := 10; END_VAR
  ASSERT_EQ(x, 10);
END_TEST
`,
      });
      expect(stdout).toContain("1 test, 1 passed, 0 failed");
      expect(exitCode).toBe(0);
    });

    it("a test PROGRAM instance with an initial value keeps its CONFIGURATION globals", () => {
      const { stdout, exitCode } = runE2ETestPipeline({
        sourceST: `CONFIGURATION C
VAR_GLOBAL cg : INT := 5; END_VAR
RESOURCE R ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM p WITH t : PExt;
END_RESOURCE
END_CONFIGURATION
PROGRAM PExt
VAR_EXTERNAL cg : INT; END_VAR
VAR n : INT; k : INT; END_VAR
n := cg + k;
END_PROGRAM
`,
        testST: `SETUP
  VAR q : PExt := (k := 3); END_VAR
END_SETUP
TEST 'init'
  VAR p : PExt := (k := 2); END_VAR
  p();
  ASSERT_EQ(p.n, 7);
  q();
  ASSERT_EQ(q.n, 8);
END_TEST
`,
        passSourceAst: true,
      });
      expect(stdout).toContain("1 test, 1 passed, 0 failed");
      expect(exitCode).toBe(0);
    });
  },
);
