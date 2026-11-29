// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: programs that built and ran with a wrong value (or failed g++) now
 * give the value the ST source defines:
 * - operands and arguments evaluated left to right (IEC 61131-3 7.3.2): a
 *   call argument that writes an in-out, a global or an instance no longer
 *   reaches an earlier argument, also through an interface, a pointer, a
 *   METHOD calling its own block's METHOD, a getter, in an FB call
 *   statement or an EN/ENO call, and before an in-out or output index;
 * - a by-copy in-out copied back before the assignment that stores into the
 *   same variable, and nested by-copy calls of one variable;
 * - TIME / DATE bound to an LTIME / LDATE in-out, and the reverse;
 * - MEMCPY into a pointer (pinned);
 * - element defaults through library ARRAY types and of array FUNCTION /
 *   METHOD results (Table 11);
 * - an ARRAY OF a subrange input checked on entry.
 * The order cases also run under AddressSanitizer.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

/** A PROGRAM Main whose array `v` is printed, space-separated, after one cycle. */
const CASES: Array<{
  title: string;
  source: string;
  count: number;
  expected: string;
  asan?: true;
}> = [
  {
    title:
      "call arguments that write an in-out, a global or an instance, left to right",
    count: 6,
    asan: true,
    source: `FUNCTION BUMPS : INT VAR_IN_OUT q : STRING; END_VAR q := CONCAT(q, 'x'); BUMPS := 1; END_FUNCTION
FUNCTION FI : INT VAR_IN_OUT q : STRING; END_VAR q := CONCAT(q, 'x'); FI := LEN(q); END_FUNCTION
FUNCTION ADD2 : INT VAR_INPUT x, y : INT; END_VAR ADD2 := x * 10 + y; END_FUNCTION
VAR_GLOBAL g : INT; END_VAR
FUNCTION SETG : INT VAR_EXTERNAL g : INT; END_VAR g := g + 5; SETG := 1; END_FUNCTION
FUNCTION_BLOCK CNT
VAR n : INT; END_VAR
METHOD INC : INT n := n + 1; INC := n; END_METHOD
METHOD GET : INT GET := n; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : INT; END_VAR
VAR t, u : STRING; a16 : STRING(10); c : CNT; v : ARRAY[0..5] OF INT; END_VAR
v[0] := ADD2(LEN(t), BUMPS(q := t));
v[1] := ADD2(x := FI(q := a16) + LEN(a16), y := LEN(a16));
v[2] := ADD2(g, SETG());
v[3] := g;
v[4] := ADD2(c.GET(), c.INC());
v[5] := ADD2(LEN(u), LEN(u));
END_PROGRAM
`,
    // 0*10+1; (1+1)*10+1; 0*10+1; g = 5; 0*10+1; 0
    expected: "1 21 1 5 1 0",
  },
  {
    title:
      "a by-copy in-out of the assigned variable, and nested by-copy calls",
    count: 4,
    asan: true,
    source: `FUNCTION SO : INT VAR_IN_OUT a : ARRAY[*] OF STRING; END_VAR a[0] := CONCAT(a[0], 'x'); SO := 1; END_FUNCTION
FUNCTION BUMPK : INT
VAR_IN_OUT q : STRING; END_VAR
VAR_INPUT k : INT; END_VAR
q := CONCAT(q, 'x'); BUMPK := LEN(q) + k * 10;
END_FUNCTION
PROGRAM Main
VAR s : ARRAY[0..1] OF STRING(10); a, b : STRING(10); v : ARRAY[0..3] OF INT; END_VAR
s[1] := CONCAT(s[0], INT_TO_STRING(SO(a := s)));
v[0] := LEN(s[0]) * 10 + LEN(s[1]);
v[1] := BUMPK(q := a, k := BUMPK(q := a, k := 0));
v[2] := LEN(a);
BUMPK(q := b, k := BUMPK(q := b, k := 0));
v[3] := LEN(b);
END_PROGRAM
`,
    // s = ['x', '1']; inner a = 'x' gives 1, outer a = 'xx' gives 2 + 10
    expected: "11 12 2 2",
  },
  {
    title:
      "METHODs by their bodies, interfaces, FB call statements, EN/ENO, bound indices and getters",
    count: 15,
    asan: true,
    source: `VAR_GLOBAL g : INT := 10; END_VAR
FUNCTION Inc : INT VAR_IN_OUT x : INT; END_VAR x := x + 1; Inc := x; END_FUNCTION
FUNCTION F2 : INT VAR_INPUT a : INT; END_VAR VAR_IN_OUT io : INT; END_VAR F2 := io * 100 + a; END_FUNCTION
FUNCTION G2 : INT VAR_INPUT a : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := a; G2 := 0; END_FUNCTION
FUNCTION AB : INT VAR_INPUT a, b : INT; END_VAR AB := a * 100 + b; END_FUNCTION
INTERFACE I_B METHOD Bump : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK CNT IMPLEMENTS I_B
VAR_EXTERNAL g : INT; END_VAR
VAR_INPUT a, b : INT; END_VAR
VAR_OUTPUT n : INT := 3; q : INT; END_VAR
METHOD GET : INT GET := n; END_METHOD
METHOD Bump : INT n := n + 1; Bump := 0; END_METHOD
METHOD BumpG : INT g := g + 1; BumpG := 0; END_METHOD
METHOD ViaOwn : INT ViaOwn := BumpG(); END_METHOD
PROPERTY PG : INT GET g := g + 1; PG := 0; END_GET END_PROPERTY
q := a * 100 + b;
END_FUNCTION_BLOCK
FUNCTION_BLOCK OTHER
VAR_EXTERNAL g : INT; END_VAR
VAR c : CNT; END_VAR
VAR_OUTPUT r : INT; END_VAR
METHOD BumpG : INT BumpG := 0; END_METHOD
r := ADD(g, c.ViaOwn());
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : INT; END_VAR
VAR c, d : CNT; o : OTHER; itf : I_B; p : POINTER TO CNT; i : INT; ok : BOOL;
  xs : ARRAY[0..5] OF INT := [0, 1, 2, 3, 4, 5]; v : ARRAY[0..14] OF INT; END_VAR
v[0] := ADD(c.n, c.GET());
v[1] := ADD(c.n, c.Bump());
o(); v[2] := o.r;
v[3] := g;
itf := d; v[4] := ADD(d.n, itf.Bump());
p := ADR(d); v[5] := ADD(d.n, p^.Bump());
i := 0; c(a := ADD(i, Inc(i)), b := 0); v[6] := c.q;
i := 0; v[7] := F2(a := Inc(i), io := xs[i]);
i := 0; v[8] := G2(a := Inc(i), o => xs[i]); v[9] := xs[0] * 10 + xs[1];
i := 0; v[10] := AB(EN := TRUE, a := i, b := Inc(i), ENO => ok);
i := 0; AB(EN := TRUE, a := Inc(i), b := i, ENO => ok);
v[11] := ADD(g, c.PG);
v[12] := g;
i := 0; v[13] := ADD(i, Inc(i)) * 10 + ADD(i, Inc(i));
v[14] := ADD(g, c.BumpG());
END_PROGRAM
`,
    // 3+3; 3+0; g 10 read before ViaOwn: 10, g = 11; d.n 3 then 4;
    // a = 0+1; io = xs[1]; o => xs[1]; 0+1; g 11 before the getter, g = 12;
    // 1*10 + (1+2); g 12 before BumpG
    expected: "6 3 10 11 3 4 100 101 0 1 1 11 12 13 12",
  },
  {
    title: "TIME and DATE bound to LTIME and LDATE in-outs, and the reverse",
    count: 5,
    source: `FUNCTION FTm : TIME VAR_IN_OUT x : LTIME; END_VAR x := x + LT#1s; FTm := T#2s; END_FUNCTION
FUNCTION FTi : INT VAR_IN_OUT x : TIME; END_VAR x := x + T#1s; FTi := 2; END_FUNCTION
FUNCTION FD : INT VAR_IN_OUT x : LDATE; END_VAR x := LDATE#2000-01-03; FD := 1; END_FUNCTION
FUNCTION_BLOCK FB VAR_IN_OUT x : LTIME; END_VAR x := x + LT#3s; END_FUNCTION_BLOCK
PROGRAM Main
VAR tv, tv2, tv3 : TIME; lt : LTIME := LT#5s; d : DATE; fb : FB; i : INT; v : ARRAY[0..4] OF LINT; END_VAR
v[4] := TIME_TO_LINT(FTm(x := tv)); v[0] := TIME_TO_LINT(tv);
i := FTi(x := lt); v[1] := LTIME_TO_LINT(lt) / 1000000;
fb(x := tv2); v[2] := TIME_TO_LINT(tv2);
i := FD(x := d); v[3] := DATE_TO_LINT(d);
v[4] := TIME_TO_LINT(FTm(x := tv3) + tv3);
END_PROGRAM
`,
    expected: "1000 6000 3000 946857600 3000",
  },
  {
    title: "MEMCPY into a POINTER TO an FB, an INT and a STRUCT (pinned)",
    count: 3,
    source: `FUNCTION_BLOCK FX
VAR_INPUT k : INT := 7; END_VAR
METHOD M : INT M := k; END_METHOD
END_FUNCTION_BLOCK
TYPE ST : STRUCT a, b : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR fa, fb : FX; pf : POINTER TO FX; pi : POINTER TO INT; x : INT := 5; y : INT;
  s1, s2 : ST; ps : POINTER TO ST; u : ULINT; v : ARRAY[0..2] OF INT; END_VAR
fb.k := 9;
pf := ADR(fa); u := MEMCPY(pf, ADR(fb), SIZEOF(fb)); v[0] := fa.M();
pi := ADR(y); u := MEMCPY(pi, ADR(x), SIZEOF(x)); v[1] := y;
s2.a := 3; s2.b := 4; ps := ADR(s1); u := MEMCPY(ps, ADR(s2), SIZEOF(s2)); v[2] := s1.a * 10 + s1.b;
END_PROGRAM
`,
    expected: "9 5 34",
  },
  {
    title: "element defaults of array FUNCTION and METHOD results",
    count: 5,
    source: `TYPE AD : INT := 7; END_TYPE
TYPE R : INT(3..9); END_TYPE
TYPE A3D : ARRAY[0..2] OF INT := [21, 22, 23]; END_TYPE
TYPE A3R : ARRAY[0..2] OF R; END_TYPE
TYPE A2AD : ARRAY[0..1] OF AD; END_TYPE
FUNCTION F1 : A3D END_FUNCTION
FUNCTION F2 : A3R END_FUNCTION
FUNCTION F3 : A2AD END_FUNCTION
FUNCTION_BLOCK FB
METHOD M1 : A3D END_METHOD
METHOD M2 : A3R END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : A3D; b : A3R; c : A2AD; fb : FB; v : ARRAY[0..4] OF INT; END_VAR
a := F1(); v[0] := a[1];
b := F2(); v[1] := b[1];
c := F3(); v[2] := c[1];
a := fb.M1(); v[3] := a[2];
b := fb.M2(); v[4] := b[0];
END_PROGRAM
`,
    expected: "22 3 7 23 3",
  },
  {
    title: "an ARRAY OF a subrange input inside its range",
    count: 3,
    source: `TYPE R : INT(3..9); END_TYPE
TYPE AR : ARRAY[0..1] OF R; END_TYPE
FUNCTION FI : INT VAR_INPUT a : ARRAY[0..1] OF R; END_VAR FI := a[0] + a[1]; END_FUNCTION
FUNCTION FA : INT VAR_INPUT a : AR; END_VAR FA := a[0]; END_FUNCTION
FUNCTION_BLOCK FB VAR_INPUT a : ARRAY[0..1] OF R; END_VAR VAR_OUTPUT o : INT; END_VAR o := a[0]; END_FUNCTION_BLOCK
PROGRAM Main
VAR x : ARRAY[0..1] OF INT := [4, 5]; r : AR; fb : FB; v : ARRAY[0..2] OF INT; END_VAR
v[0] := FI(a := x); v[1] := FA(r); fb(a := x); v[2] := fb.o;
END_PROGRAM
`,
    expected: "9 3 4",
  },
];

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

describe.skipIf(!hasGpp)(
  "evaluation order and values (S16 F) — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16f-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const run = (
      source: string,
      count: number,
      name: string,
      options: { libraries?: StlibArchive[]; extraFlags?: string[] } = {},
    ): string => {
      const r = compile(source, {
        headerFileName: "generated.hpp",
        ...(options.libraries ? { libraries: options.libraries } : {}),
      });
      expect(r.errors).toEqual([]);
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: name,
        mainCode: mainPrinting(count),
        ...(options.extraFlags ? { extraFlags: options.extraFlags } : {}),
        timeout: 60000,
      }).trim();
    };

    it.each(CASES)("$title", ({ title, source, count, expected }) => {
      const i = CASES.findIndex((c) => c.title === title);
      expect(run(source, count, `s16f_${i}`)).toBe(expected);
    });

    it.each(CASES.filter((c) => c.asan === true))(
      "$title, under AddressSanitizer",
      ({ title, source, count, expected }) => {
        const i = CASES.findIndex((c) => c.title === title);
        expect(
          run(source, count, `s16f_asan_${i}`, {
            extraFlags: ["-fsanitize=address", "-fno-omit-frame-pointer"],
          }),
        ).toBe(expected);
      },
    );

    it("element defaults through library ARRAY types, and a nested list of one", () => {
      const lib = compileStlib(
        [
          {
            source: `TYPE R : INT(3..9); END_TYPE
TYPE AD : INT := 7; END_TYPE
TYPE ARR : ARRAY[0..2] OF R; END_TYPE
TYPE ARRD : ARRAY[0..1] OF AD; END_TYPE
TYPE ARR2 : ARRAY[0..1, 0..1] OF R; END_TYPE
`,
            fileName: "lx.st",
          },
        ],
        { name: "LX", version: "1.0.0", namespace: "LX", globalConstants: {} },
      );
      expect(lib.errors).toEqual([]);
      const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
      const out = run(
        `TYPE M2 : ARRAY[0..1] OF ARR; END_TYPE
TYPE ST : STRUCT f : ARRAY[0..1] OF ARR; g : M2; END_STRUCT; END_TYPE
VAR_GLOBAL gm : ARRAY[0..1] OF ARRD; END_VAR
FUNCTION_BLOCK FB
VAR_INPUT i : ARRAY[0..1] OF ARR; END_VAR
VAR m : ARRAY[0..1] OF ARR2; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i[1][2] * 10 + m[1][1, 1];
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL gm : ARRAY[0..1] OF ARRD; END_VAR
VAR st : ST; fb : FB; a3 : ARRAY[0..1, 0..1] OF ARRD; ap : ARRAY[0..1] OF ARR := [[4, 5, 6]];
  v : ARRAY[0..6] OF INT; END_VAR
fb();
v[0] := st.f[1][2]; v[1] := st.g[0][0]; v[2] := gm[1][1]; v[3] := fb.o; v[4] := a3[1, 1][0];
v[5] := ap[0][1]; v[6] := ap[1][2];
END_PROGRAM
`,
        7,
        "s16f_library_arrays",
        { libraries: [archive] },
      );
      expect(out).toBe("3 3 7 33 7 5 3");
    });

    it("an ARRAY OF a subrange input out of its range faults on entry", () => {
      expect(() =>
        run(
          `TYPE R : INT(3..9); END_TYPE
FUNCTION FI : INT VAR_INPUT a : ARRAY[0..1] OF R; END_VAR FI := a[0] + a[1]; END_FUNCTION
PROGRAM Main
VAR x : ARRAY[0..1] OF INT := [1, 2]; v : ARRAY[0..0] OF INT; END_VAR
v[0] := FI(a := x);
END_PROGRAM
`,
          1,
          "s16f_subrange_input",
        ),
      ).toThrow(/Value 1 outside 3\.\.9 stored in A in FI/);
    });
  },
);
