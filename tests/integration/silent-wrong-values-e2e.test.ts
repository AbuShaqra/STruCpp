// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: programs that built and ran with a wrong value now give the right one
 * (or fault as the scalar form does):
 * - element defaults (Ed. 3 Table 11, 6.4.4.1): an ARRAY of an array TYPE with a
 *   default, nested partial initializers, ARRAY-alias types, STRUCT fields of
 *   those, an ARRAY of a subrange starting at its lower bound;
 * - a TYPE default `(LTIME#1s + LTIME#500ms) * 2` computed as a duration;
 * - a whole ARRAY OF INT stored into an ARRAY OF a subrange is range-checked;
 * - `(d ** 2) MOD 3` computed as an integer power;
 * - AND/OR/XOR of a signed integer with a bit string in initializers and
 *   defaults typed as in a body;
 * - a by-copy argument copied back right after its call, so the rest of the
 *   statement reads the callee's write;
 * - a library alias default that calls a standard function;
 * - in a test assertion, NOT of a BYTE / WORD expression complemented in
 *   that bit string, not at int width.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { execSync } from "child_process";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

/** A PROGRAM Main whose array `v` is printed, space-separated, after one cycle. */
const CASES: Array<{
  title: string;
  source: string;
  count: number;
  expected: string;
}> = [
  {
    title:
      "element defaults of array TYPEs, aliases, nested lists and subranges",
    count: 17,
    source: `TYPE AI : INT := 9; END_TYPE
TYPE A3 : ARRAY[1..3] OF INT := [7, 8, 9]; END_TYPE
TYPE AAI : ARRAY[1..3] OF AI; END_TYPE
TYPE AL : AAI; END_TYPE
TYPE AL3 : A3; END_TYPE
TYPE SR : INT(5..10); END_TYPE
TYPE ST : STRUCT a : A3; b : AAI; c : ARRAY[1..2] OF A3; END_STRUCT END_TYPE
PROGRAM Main
VAR
  x : ARRAY[1..2] OF A3;
  x2 : ARRAY[1..2] OF A3 := [[1], [2, 3]];
  n : ARRAY[1..2, 1..3] OF AI := [[1], [2, 3]];
  n1 : ARRAY[1..2] OF AAI := [[1], [2, 3]];
  aa : AAI;
  ab : AAI := [2];
  al : AL;
  al3 : AL3;
  s : ST;
  sa : ARRAY[1..3] OF SR;
  sa2 : ARRAY[1..2, 1..2] OF SR;
  v : ARRAY[0..16] OF INT;
END_VAR
v[0] := x[2][3]; v[1] := x2[1][1]; v[2] := x2[1][2]; v[3] := n[1, 2]; v[4] := n[2, 2];
v[5] := n[2, 3]; v[6] := n1[1][2]; v[7] := n1[2][3]; v[8] := aa[2]; v[9] := ab[1];
v[10] := ab[2]; v[11] := al[3]; v[12] := al3[2]; v[13] := s.b[1]; v[14] := s.c[2][1];
v[15] := sa[2]; v[16] := sa2[2, 2];
END_PROGRAM
`,
    // x2[1] = [1] replaces A3's default; INT elements after it are 0
    expected: "9 1 0 9 3 9 9 9 9 2 9 9 8 9 7 5 5",
  },
  {
    title: "a TYPE default that scales an LTIME sum",
    count: 2,
    source: `TYPE LB : LTIME := (LTIME#1s + LTIME#500ms) * 2; END_TYPE
TYPE LC : LTIME := LTIME#1s * 3; END_TYPE
PROGRAM Main
VAR lb : LB; lc : LC; v : ARRAY[0..1] OF LINT; END_VAR
v[0] := LTIME_TO_LINT(lb); v[1] := LTIME_TO_LINT(lc);
END_PROGRAM
`,
    expected: "3000000000 3000000000",
  },
  {
    title: "an integer power under MOD in a real or Boolean context",
    count: 3,
    source: `PROGRAM Main
VAR d : DINT := 4; r : LREAL; b : BOOL; l : LINT; v : ARRAY[0..2] OF LREAL; END_VAR
r := (d ** 2) MOD 3;
b := ((d ** 2) MOD 3) = 1;
l := (d ** 20) MOD 7;
v[0] := r; v[1] := BOOL_TO_LREAL(b); v[2] := LINT_TO_LREAL(l);
END_PROGRAM
`,
    expected: "1 1 2",
  },
  {
    title: "a signed integer with a bit string in initializers and defaults",
    count: 6,
    source: `TYPE ST : STRUCT f : INT; h : INT := SINT#-1 OR BYTE#0; END_STRUCT END_TYPE
TYPE AXT : INT := SINT#-1 OR BYTE#0; END_TYPE
VAR_GLOBAL gs : ST := (f := SINT#-1 OR BYTE#0); ga : ARRAY[0..1] OF INT := [SINT#-1 OR BYTE#0, 1]; gt : AXT; END_VAR
PROGRAM Main
VAR_EXTERNAL gs : ST; ga : ARRAY[0..1] OF INT; gt : AXT; END_VAR
VAR ls : ST := (f := INT#-8 XOR WORD#0); v : ARRAY[0..5] OF DINT; END_VAR
v[0] := gs.f; v[1] := gs.h; v[2] := ga[0]; v[3] := gt; v[4] := ls.f; v[5] := ls.h;
END_PROGRAM
`,
    // INT#-8 XOR WORD#0 is the WORD 65528, cut to INT on the store
    expected: "255 255 255 255 -8 255",
  },
  {
    title: "a by-copy argument is copied back before the rest of the statement",
    count: 4,
    source: `FUNCTION SO : INT
VAR_IN_OUT a : ARRAY[*] OF STRING; END_VAR
a[0] := 'xyz';
SO := 1;
END_FUNCTION
FUNCTION SV : INT
VAR_OUTPUT b : ARRAY[*] OF STRING; END_VAR
b[0] := 'abcd';
SV := 1;
END_FUNCTION
PROGRAM Main
VAR s3, s4, s5 : ARRAY[0..1] OF STRING(10); v : ARRAY[0..3] OF INT; END_VAR
v[0] := SO(a := s3) + LEN(s3[0]);
v[1] := SV(b => s4) + LEN(s4[0]);
v[2] := LEN(s5[0]) + SO(a := s5);
v[3] := LEN(s5[0]);
END_PROGRAM
`,
    // a read before the call still sees the old value
    expected: "4 5 1 3",
  },
  {
    title: "a by-copy call copies back in place only where ST order is kept",
    count: 13,
    source: `FUNCTION SO : INT
VAR_IN_OUT a : ARRAY[*] OF STRING; END_VAR
a[0] := CONCAT(a[0], 'x');
SO := 1;
END_FUNCTION
FUNCTION ADD2 : INT
VAR_INPUT x, y : INT; END_VAR
ADD2 := x * 10 + y;
END_FUNCTION
PROGRAM Main
VAR s1, s2, s3, s4, s5, s6, s7, s8, s9, s10, s11 : ARRAY[0..1] OF STRING(10);
  b : BOOL; t : STRING; v : ARRAY[0..12] OF INT; END_VAR
v[0] := MAX(LEN(s1[0]), SO(a := s1) - 1);
v[1] := ADD2(x := LEN(s2[0]), y := SO(a := s2));
v[2] := ADD2(LEN(s3[0]), SO(a := s3));
v[3] := SO(a := s4) + LEN(s4[0]) + LEN(s4[0]);
v[4] := SO(a := s5) + SO(a := s5) * 10 + LEN(s5[0]) * 100;
b := LEN(s6[0]) < SO(a := s6); v[5] := BOOL_TO_INT(b);
b := (LEN(s7[0]) = 0) AND (SO(a := s7) = 1); v[6] := BOOL_TO_INT(b);
t := CONCAT(s8[0], INT_TO_STRING(SO(a := s8))); v[7] := LEN(t);
v[8] := LIMIT(LEN(s9[0]), 0, SO(a := s9));
v[9] := LEN(s10[0]) * SO(a := s10);
v[10] := LEN(s11[0]) - SO(a := s11);
v[11] := LEN(s11[0]);
v[LEN(s1[0])] := SO(a := s1) + 100;
END_PROGRAM
`,
    // A read before the call sees the old value, one after it the new one;
    // through function arguments (v[0], v[1], v[2], v[7], v[8]) the copy-back
    // stays after the statement. The last line stores into v[1] (index read before).
    expected: "0 101 1 3 211 1 1 1 0 0 -1 1 0",
  },
  {
    title: "a 2-D or 3-D ARRAY of an array TYPE with element defaults",
    count: 5,
    source: `TYPE T5 : INT := 5; END_TYPE
TYPE ROW : ARRAY[0..1] OF T5; END_TYPE
TYPE M2 : ARRAY[0..1, 0..1] OF ROW; END_TYPE
TYPE ROWD : ARRAY[0..1] OF INT := [6, 7]; END_TYPE
PROGRAM Main
VAR m : M2; n : ARRAY[0..1, 0..1] OF ROW; o : ARRAY[0..1, 0..1, 0..1] OF ROWD;
  v : ARRAY[0..4] OF INT; END_VAR
v[0] := m[0, 0][0]; v[1] := m[1, 1][1]; v[2] := n[1, 0][1]; v[3] := n[0, 1][0];
v[4] := o[1, 1, 1][1];
END_PROGRAM
`,
    expected: "5 5 5 5 7",
  },
  {
    title:
      "an operand read before a by-copy call keeps its value, a plain variable too",
    count: 6,
    source: `FUNCTION INC : INT VAR_IN_OUT x : DINT; END_VAR x := x + 10; INC := 1; END_FUNCTION
FUNCTION FS : STRING VAR_IN_OUT q : STRING; END_VAR q := CONCAT(q, 'x'); FS := q; END_FUNCTION
PROGRAM Main
VAR n1, n2, n4, n6 : INT; s3 : STRING(10); sa : ARRAY[0..1] OF STRING(10); v : ARRAY[0..5] OF INT; END_VAR
v[0] := n1 + INC(x := n1);
v[1] := n2 * 100 + INC(x := n2);
v[2] := BOOL_TO_INT(s3 = FS(q := s3));
v[3] := INC(x := n4) + n4;
v[4] := BOOL_TO_INT(sa[0] < FS(q := sa[0]));
v[5] := (n6) - INC(x := n6);
END_PROGRAM
`,
    expected: "1 1 0 11 1 -1",
  },
  {
    title:
      "a subrange STRUCT field and global start at the lower bound, ARRAY TYPE defaults inside STRUCTs",
    count: 5,
    source: `TYPE R : INT(3..9); END_TYPE
TYPE A3 : ARRAY[0..2] OF R; END_TYPE
TYPE A3D : ARRAY[0..2] OF INT := [21, 22, 23]; END_TYPE
TYPE ST1 : STRUCT a : R; c : A3; d : A3D; END_STRUCT; END_TYPE
VAR_GLOBAL gr : R; ga : ARRAY[0..1] OF R; END_VAR
PROGRAM Main
VAR_EXTERNAL gr : R; ga : ARRAY[0..1] OF R; END_VAR
VAR s : ST1; v : ARRAY[0..4] OF INT; END_VAR
v[0] := s.a; v[1] := s.c[2]; v[2] := s.d[1]; v[3] := gr; v[4] := ga[1];
END_PROGRAM
`,
    expected: "3 3 22 3 3",
  },
];

/** True when g++ links an AddressSanitizer build here. */
const hasAsan = ((): boolean => {
  if (!hasGpp) return false;
  try {
    execSync(
      "echo 'int main(){return 0;}' | g++ -fsanitize=address -x c++ - -o /dev/null",
      {
        stdio: "ignore",
      },
    );
    return true;
  } catch {
    return false;
  }
})();

/** Print `v[0..count-1]` of Main, space-separated. */
function mainPrinting(count: number): string {
  return `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; ++i) std::cout << (i ? " " : "") << +p.V[i];
  std::cout << std::endl;
  return 0;
}
`;
}

describe.skipIf(!hasGpp)("silent wrong values (S16 A) — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16a-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(CASES)("$title", ({ title, source, count, expected }) => {
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `s16a_${CASES.findIndex((c) => c.title === title)}`,
      mainCode: mainPrinting(count),
    });
    expect(out.trim()).toBe(expected);
  });

  it("a whole ARRAY OF INT stored into an ARRAY OF a subrange faults out of range", () => {
    const r = compile(
      `TYPE S10 : INT(0..10); END_TYPE
PROGRAM Main
VAR ai : ARRAY[1..3] OF INT := [1, 50, 3]; ok : ARRAY[1..3] OF INT := [1, 2, 3];
  asr : ARRAY[1..3] OF S10; v : ARRAY[0..0] OF INT; END_VAR
asr := ok;
v[0] := asr[3];
asr := ai;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(() =>
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "s16a_subrange_store",
        mainCode: mainPrinting(1),
      }),
    ).toThrow(/Value 50 outside 0\.\.10 stored in ASR/);
  });

  it("a library alias default calling a standard function, and a TIME alias of an LTIME constant", () => {
    const lib = compileStlib(
      [
        {
          source: `VAR_GLOBAL CONSTANT KTC : LTIME := LTIME#2s; END_VAR
TYPE ATT : TIME := KTC; END_TYPE
TYPE AW : TIME := LTIME_TO_TIME(LTIME#4s); END_TYPE
`,
          fileName: "lb.st",
        },
      ],
      { name: "LB", version: "1.0.0", namespace: "LB", globalConstants: {} },
    );
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const r = compile(
      `PROGRAM Main
VAR att : ATT; aw : AW; v : ARRAY[0..1] OF LINT; END_VAR
v[0] := TIME_TO_LINT(att); v[1] := TIME_TO_LINT(aw);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [archive] },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "s16a_library_defaults",
      mainCode: mainPrinting(2),
    });
    expect(out.trim()).toBe("2000 4000");
  });

  it("NOT of a BYTE or WORD expression in a test assertion is complemented in its type", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `PROGRAM PX
VAR n : INT; END_VAR
n := 1;
END_PROGRAM
`,
      testST: `TEST 'not of a promoted bit string'
  VAR b : BYTE := 16#F0; w : WORD := 16#F0F0; END_VAR
  ASSERT_EQ(NOT (b AND 16#0F), 255);
  ASSERT_EQ(NOT (w AND 16#0F0F), 65535);
  ASSERT_EQ(NOT (b OR 16#01), 16#0E);
  ASSERT_TRUE(NOT (b XOR 16#F0) = 255);
  ASSERT_EQ(NOT b, 16#0F);
END_TEST
`,
    });
    expect(stdout).toContain("[PASS] not of a promoted bit string");
    expect(exitCode).toBe(0);
  });

  it("a library alias, subrange and ARRAY type start at their defaults", () => {
    const lib = compileStlib(
      [
        {
          source: `TYPE
  LI : INT;
  LSR : INT(3..9);
  LNEG : INT(-4..9);
  LT5 : INT := 5;
  LROW : ARRAY[0..2] OF LT5;
  LSROW : ARRAY[0..1] OF LSR;
END_TYPE
`,
          fileName: "lt.st",
        },
      ],
      { name: "LT", version: "1.0.0", namespace: "LT", globalConstants: {} },
    );
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const r = compile(
      `PROGRAM Main
VAR pad : ARRAY[0..3] OF INT := [111, 222, 333, 444];
  li : LI; lsr : LSR; lneg : LNEG; row : LROW; srow : LSROW; d : ARRAY[0..1] OF LSR; e : LROW := [1];
  v : ARRAY[0..7] OF INT; END_VAR
v[0] := li; v[1] := lsr; v[2] := lneg; v[3] := row[2]; v[4] := srow[1]; v[5] := d[1]; v[6] := e[0]; v[7] := e[2];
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
      testName: "s16a_library_alias_init",
      mainCode: mainPrinting(8),
    });
    expect(out.trim()).toBe("0 3 -4 5 3 3 1 5");
  });

  it("a call result read beside a by-copy call is taken by value (call_result_access)", () => {
    const r = compile(
      `TYPE S : STRUCT n : INT; t : STRING(10); END_STRUCT; END_TYPE
TYPE AR : ARRAY[0..3] OF INT; END_TYPE
FUNCTION FSt : S VAR_IN_OUT q : STRING; END_VAR q := CONCAT(q, 'x'); FSt.n := 40; FSt.t := q; END_FUNCTION
FUNCTION FAr : AR VAR_IN_OUT q : STRING; END_VAR q := CONCAT(q, 'x'); FAr[0] := 50; FAr[1] := 60; END_FUNCTION
PROGRAM Main
VAR a1, a2, a3 : STRING(10); v : ARRAY[0..2] OF INT; END_VAR
v[0] := FSt(q := a1).n + LEN(a1);
v[1] := FAr(q := a2)[1] + LEN(a2);
v[2] := LEN(a3) + FAr(q := a3)[0];
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+call_result_access"] },
    );
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "s16a_call_result_snapshot",
      mainCode: mainPrinting(3),
      extraFlags: hasAsan ? ["-fsanitize=address", "-g"] : [],
    });
    expect(out.trim()).toBe("41 61 50");
  });

  it("library subranges keep exact 64-bit bounds and their own defaults; a library ARRAY TYPE its default", () => {
    const lib = compileStlib(
      [
        {
          source: `TYPE
  BL : LINT(-9223372036854775807..0);
  BU : ULINT(18446744073709551000..18446744073709551615);
  B53 : LINT(9007199254740993..9007199254740999);
  RD : INT(4..8) := 6;
  R : INT(3..9);
  ARRX : ARRAY[0..1] OF INT := [11, 12];
  SRT : STRUCT a : R; b : INT; END_STRUCT;
END_TYPE
`,
          fileName: "lb64.st",
        },
      ],
      {
        name: "LB64",
        version: "1.0.0",
        namespace: "LB64",
        globalConstants: {},
      },
    );
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const r = compile(
      `PROGRAM Main
VAR bl : BL; bu : BU; b53 : B53; rd : RD; ax : ARRX; sr : SRT; v : ARRAY[0..5] OF LREAL;
  o1 : LINT; o2 : ULINT; o3 : LINT; END_VAR
o1 := bl; o2 := bu; o3 := b53; v[0] := rd; v[1] := ax[1]; v[2] := sr.a;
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
      testName: "s16a_library_subrange_bounds",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << p.O1.get() << " " << p.O2.get() << " " << p.O3.get() << " "
            << +p.V[0] << " " << +p.V[1] << " " << +p.V[2] << std::endl;
  return 0;
}
`,
    });
    expect(out.trim()).toBe(
      "-9223372036854775807 18446744073709551000 9007199254740993 6 12 3",
    );
  });
});
