// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: forms now accepted with a warning, or newly typed, build and run with
 * the values their counterparts give:
 * - `w ** 2` and EXPT(w, 2) on a WORD, EXPT with a bit string exponent;
 * - LTIME outputs of a FUNCTION, a METHOD and a member FB captured into TIME,
 *   and an LTIME FB_init argument into a TIME input (converted);
 * - `-1` into UDINT / ULINT (wraps), a SEL constant outside its target;
 * - a TYPE alias of REFERENCE TO ARRAY used as a variable, input and member;
 * - ADR of what a returned pointer reaches;
 * - SEL and MUX of a name that is a user enum value and a library FB global;
 * - `v := p^` typed: narrowing and LTIME into TIME keep their values;
 * - signed SHL / SHR keep their values (warned only).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

/** A PROGRAM Main whose array `v` is printed after `cycles` cycles (one by default). */
const CASES: Array<{
  title: string;
  source: string;
  count: number;
  expected: string;
  options?: Partial<CompileOptions>;
  cycles?: number;
}> = [
  {
    title: "a bit string base or exponent of ** and EXPT",
    count: 5,
    source: `PROGRAM Main
VAR w : WORD := 3; b : BYTE := 2; d : DINT; lr : LREAL; v : ARRAY[0..4] OF LREAL; END_VAR
d := w ** 2; v[0] := d;
d := EXPT(w, 2); v[1] := d;
lr := EXPT(LREAL#2.0, w); v[2] := lr;
d := 2 ** b; v[3] := d;
lr := EXPT(LREAL#1.5, b); v[4] := lr;
END_PROGRAM
`,
    expected: "9 9 8 4 2.25",
  },
  {
    title: "LTIME outputs captured into TIME, an LTIME FB_init argument",
    count: 7,
    options: { features: ["+fb_init"] },
    source: `VAR_GLOBAL CONSTANT KL : LTIME := LTIME#5s; END_VAR
FUNCTION F : INT
VAR_OUTPUT o : LTIME; END_VAR
o := LTIME#2s; F := 1;
END_FUNCTION
FUNCTION G : INT
VAR_OUTPUT o : LTIME; END_VAR
G := 2;
END_FUNCTION
FUNCTION_BLOCK FBO
VAR_OUTPUT o : LTIME; END_VAR
o := LTIME#3s;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBH
VAR_OUTPUT inst : FBO; END_VAR
METHOD M : INT
VAR_OUTPUT o : LTIME; END_VAR
o := LTIME#4500ms; M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBA
VAR_OUTPUT h : FBH; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBI
VAR_OUTPUT t : TIME; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; lt : TIME; END_VAR
t := lt;
END_METHOD
END_FUNCTION_BLOCK
TYPE ST : STRUCT t : TIME; END_STRUCT; END_TYPE
PROGRAM Main
VAR t1, t2, t3, t4 : TIME := T#7s; s : ST; h : FBH; a : FBA; i : FBI(lt := KL); k : INT; v : ARRAY[0..6] OF DINT; END_VAR
k := F(o => t1);
k := h.M(o => t2);
k := G(o => t3);
a.h.inst(o => t4);
k := F(o => s.t);
v[0] := TIME_TO_DINT(t1); v[1] := TIME_TO_DINT(t2); v[2] := TIME_TO_DINT(t3);
v[3] := TIME_TO_DINT(t4); v[4] := TIME_TO_DINT(s.t); v[5] := TIME_TO_DINT(i.t); v[6] := k;
END_PROGRAM
`,
    expected: "2000 4500 7000 3000 2000 5000 1",
  },
  {
    title: "-1 into UDINT and ULINT, and SEL constants, wrap",
    count: 6,
    source: `PROGRAM Main
VAR ul : ULINT := -1; ud : UDINT; aul : ARRAY[0..1] OF ULINT := [-1, 2]; si : SINT := 1; b : BYTE := 1; x : BOOL := TRUE; v : ARRAY[0..5] OF ULINT; END_VAR
ud := -1;
v[0] := ul; v[1] := ud; v[2] := aul[0];
si := SEL(x, si, 300); v[3] := SINT_TO_ULINT(si);
b := MUX(1, b, 300); v[4] := b;
v[5] := aul[1];
END_PROGRAM
`,
    expected: "18446744073709551615 4294967295 18446744073709551615 44 44 2",
  },
  {
    title: "a TYPE alias of REFERENCE TO ARRAY as a variable, input and member",
    count: 4,
    source: `TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
TYPE ST : STRUCT r : RA; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT ri : RA; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ri[2];
END_FUNCTION_BLOCK
PROGRAM Main
VAR arr : ARRAY[0..2] OF INT := [1, 2, 3]; ra : RA; s : ST; f : FB; v : ARRAY[0..3] OF INT; END_VAR
ra REF= arr;
v[0] := ra[1];
s.r REF= arr;
f(ri := arr);
v[2] := f.o;
ra[0] := 9;
v[1] := s.r[0]; v[3] := arr[0];
END_PROGRAM
`,
    expected: "2 9 3 9",
  },
  {
    title: "ADR of what a returned pointer reaches",
    count: 2,
    options: { features: ["+call_result_access"] },
    source: `TYPE ST : STRUCT a : INT; b : INT; END_STRUCT; END_TYPE
VAR_GLOBAL g : ST := (a := 3, b := 4); END_VAR
FUNCTION FP : POINTER TO ST
FP := ADR(g);
END_FUNCTION
PROGRAM Main
VAR p : POINTER TO ST; q : POINTER TO INT; v : ARRAY[0..1] OF INT; END_VAR
p := ADR(FP()^);
q := ADR(FP()^.b);
q^ := q^ + 10;
v[0] := p^.a; v[1] := g.b;
END_PROGRAM
`,
    expected: "3 14",
  },
  {
    title: "a dereference stored with narrowing and LTIME into TIME",
    count: 4,
    source: `PROGRAM Main
VAR lt : LTIME := LTIME#1500ms; pl : POINTER TO LTIME; t : TIME; x : INT := 300; px : POINTER TO INT;
  si : SINT; r : REAL := 2.7; pr : POINTER TO REAL; i : INT; v : ARRAY[0..3] OF DINT; END_VAR
pl := ADR(lt); px := ADR(x); pr := ADR(r);
t := pl^; si := px^; i := pr^;
v[0] := TIME_TO_DINT(t); v[1] := si; v[2] := i; v[3] := x;
END_PROGRAM
`,
    expected: "1500 44 2 300",
  },
  {
    title: "signed SHL and SHR keep their values",
    count: 4,
    source: `PROGRAM Main
VAR si : SINT := -8; d : DINT := -5; i : INT := 16#4001; v : ARRAY[0..3] OF DINT; END_VAR
v[0] := SHL(si, 2); v[1] := SHR(d, 1); v[2] := SHL(i, 2); v[3] := SHR(si, 10);
END_PROGRAM
`,
    expected: "-32 -3 4 -1",
  },
  {
    title:
      "VAR_TEMP references, inline and through an alias, are unbound each call",
    count: 4,
    source: `TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
FUNCTION_BLOCK FB
VAR_TEMP rt : RA; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR a : ARRAY[0..2] OF INT := [4, 5, 6]; END_VAR
rt REF= a; o := rt[2];
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; a : ARRAY[0..2] OF INT := [1, 2, 3]; i : INT := 4; v : ARRAY[0..3] OF INT; END_VAR
VAR_TEMP rt : REFERENCE TO ARRAY[0..2] OF INT; ra : RA; ri : REFERENCE TO INT; END_VAR
ri REF= i; v[0] := ri;
rt REF= a; v[1] := rt[1];
ra REF= a; v[2] := ra[2];
f(); v[3] := f.o;
END_PROGRAM
`,
    expected: "4 2 3 6",
  },
  {
    title: "LTIME FUNCTION outputs captured into dereferences",
    count: 2,
    source: `TYPE ST : STRUCT t : TIME; END_STRUCT; END_TYPE
FUNCTION F : INT
VAR_INPUT x : LTIME; END_VAR
VAR_OUTPUT o : LTIME; END_VAR
o := x; F := 1;
END_FUNCTION
PROGRAM Main
VAR t : TIME; pt : POINTER TO TIME; s : ST; ps : POINTER TO ST; k : INT; v : ARRAY[0..1] OF LINT; END_VAR
pt := ADR(t); ps := ADR(s);
k := F(x := LTIME#2s, o => pt^); v[0] := TIME_TO_LINT(t);
k := F(x := LTIME#5s, o => ps^.t); v[1] := TIME_TO_LINT(s.t);
END_PROGRAM
`,
    expected: "2000 5000",
  },
  {
    title: "an initialized VAR_TEMP reference of an FB is rebound each call",
    count: 4,
    source: `VAR_GLOBAL g : INT := 7; h : INT := 8; END_VAR
FUNCTION_BLOCK FB
VAR_INPUT other : BOOL; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR_TEMP r : REFERENCE TO INT := REF(g); END_VAR
IF other THEN r REF= h; END_IF
o := r;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; v : ARRAY[0..3] OF INT; END_VAR
f(other := FALSE); v[0] := f.o;
f(other := TRUE); v[1] := f.o;
f(other := FALSE); v[2] := f.o;
v[3] := g * 10 + h;
END_PROGRAM
`,
    expected: "7 8 7 78",
  },
  {
    title:
      "an initialized VAR_TEMP reference of a PROGRAM is rebound each cycle",
    count: 3,
    cycles: 2,
    source: `PROGRAM Main
VAR c : INT; x : INT := 5; y : INT := 6; v : ARRAY[0..2] OF INT; END_VAR
VAR_TEMP r : REFERENCE TO INT := REF(x); END_VAR
c := c + 1;
IF c = 1 THEN r REF= y; END_IF
v[0] := r; v[1] := x; v[2] := y;
END_PROGRAM
`,
    expected: "5 5 6",
  },
  {
    title: "SHL of constants across the sign bit and a nested SEL into UDINT",
    count: 4,
    source: `PROGRAM Main
VAR i : INT; si : SINT; u : UDINT; x : BOOL := TRUE; y : BOOL; v : ARRAY[0..3] OF LINT; END_VAR
i := SHL(INT#16#4000, 1); v[0] := i;
si := SHL(SINT#64, 1); v[1] := si;
u := SEL(x, 1, SEL(y, -1, 2)); v[2] := u;
v[3] := SHL(LINT#1, 62);
END_PROGRAM
`,
    expected: "-32768 -128 4294967295 4611686018427387904",
  },
];

/** Print `v[0..count-1]` of Main, space-separated, after `cycles` cycles. */
function mainPrinting(count: number, cycles = 1): string {
  return `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  for (int c = 0; c < ${cycles}; ++c) p.run();
  for (int i = 0; i < ${count}; ++i) std::cout << (i ? " " : "") << +p.V[i];
  std::cout << std::endl;
  return 0;
}
`;
}

describe.skipIf(!hasGpp)("missing checks (S16 C) — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16c-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(CASES)(
    "$title",
    ({ title, source, count, expected, options, cycles }) => {
      const r = compile(source, {
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(r.errors).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `s16c_${CASES.findIndex((c) => c.title === title)}`,
        mainCode: mainPrinting(count, cycles),
      });
      expect(out.trim()).toBe(expected);
    },
  );

  it("SEL and MUX of a user enum value named like a library FB global", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LFB
VAR_INPUT x : INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL GS : LFB; GF : LFB; END_VAR
`,
          fileName: "lib.st",
        },
      ],
      { name: "LE", version: "1.0.0", namespace: "LE", globalConstants: {} },
    );
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const r = compile(
      `TYPE EU : (GS, GF); END_TYPE
PROGRAM Main
VAR u : EU; b : BOOL; v : ARRAY[0..2] OF INT; END_VAR
u := SEL(TRUE, GS, GF); v[0] := TO_INT(u);
b := SEL(FALSE, GS, GF) = GS; v[1] := BOOL_TO_INT(b);
u := MUX(0, GF, GS); v[2] := TO_INT(u);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [archive] },
    );
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "s16c_sel_enum",
      mainCode: mainPrinting(3),
    });
    expect(out.trim()).toBe("1 1 1");
  });

  it("a library POINTER alias to a library STRUCT read through: LTIME into TIME converted", () => {
    const lib = compileStlib(
      [
        {
          source: `TYPE LS : STRUCT t : LTIME; END_STRUCT; END_TYPE
TYPE LSP : POINTER TO LS; END_TYPE
VAR_GLOBAL gs : LS; gsp : LSP; END_VAR
`,
          fileName: "lib.st",
        },
      ],
      { name: "LP", version: "1.0.0", namespace: "LP", globalConstants: {} },
    );
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const r = compile(
      `PROGRAM Main
VAR t : TIME; v : ARRAY[0..0] OF LINT; END_VAR
gs.t := LTIME#3s; gsp := ADR(gs);
t := gsp^.t; v[0] := TIME_TO_LINT(t);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [archive] },
    );
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "s16c_lib_pointer",
      mainCode: mainPrinting(1),
    });
    expect(out.trim()).toBe("3000");
  });
});
