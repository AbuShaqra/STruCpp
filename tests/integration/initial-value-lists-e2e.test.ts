// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Initial values and type defaults: lists of ARRAYs of any rank, of library
 * types and of test files, what they are padded with, REFERENCE TO members
 * and elements, and STRUCT field defaults that need the globals.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileResult } from "../../src/types.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const RANK_4 = "ARRAY[0..1,0..1,0..1,0..1]";

const TYPES = `TYPE D : INT := 7; END_TYPE
TYPE SR : INT(2..9); END_TYPE
TYPE TA : ARRAY[0..1] OF D; END_TYPE
TYPE P : STRUCT w : INT := 3; f : ARRAY[0..1] OF D; END_STRUCT END_TYPE
`;

interface Case {
  name: string;
  /** Compiled with the program, and once more as a library of its own. */
  shared: string;
  program: string;
  expected: string;
}

const CASES: readonly Case[] = [
  {
    name: "four dimensions, padded with the element's default",
    shared: `${TYPES}TYPE T4 : ${RANK_4} OF D; END_TYPE
TYPE T4I : ${RANK_4} OF D := [1]; END_TYPE
`,
    program: `PROGRAM Main
VAR a : ${RANK_4} OF D := [1]; b : T4 := [2]; c : T4I; d : T4; e : ${RANK_4} OF SR := [5]; f : ${RANK_4} OF D := [[[[1],[2]]],[[[3]]]];
r : ARRAY[0..12] OF DINT; END_VAR
r[0] := a[0,0,0,0]; r[1] := a[0,0,0,1]; r[2] := a[1,1,1,1]; r[3] := b[0,0,0,1]; r[4] := c[0,0,0,0]; r[5] := c[1,1,1,1]; r[6] := d[0,1,0,0];
r[7] := e[1,1,1,1]; r[8] := f[0,0,0,0]; r[9] := f[0,0,0,1]; r[10] := f[0,0,1,0]; r[11] := f[1,0,0,0]; r[12] := f[1,1,1,1];
END_PROGRAM
`,
    expected: "1 7 7 7 1 7 7 2 1 7 2 3 7",
  },
  {
    name: "short rows of four and five dimensions without a default",
    shared: TYPES,
    program: `PROGRAM Main
VAR a : ${RANK_4} OF INT := [[[[1],[2]]],[[[3]]]]; b : ARRAY[0..1,0..0,0..1,0..1,1..2] OF INT := [[[[[1],[2,3]]]],[[[[4]]]]]; c : ${RANK_4} OF P := [[[[(f := [1])],[(w := 5)]]],[[[(w := 6)]]]];
r : ARRAY[0..9] OF DINT; END_VAR
r[0] := a[0,0,0,0]; r[1] := a[0,0,0,1]; r[2] := a[0,0,1,0]; r[3] := a[1,0,0,0]; r[4] := b[0,0,0,1,2]; r[5] := b[1,0,0,0,1];
r[6] := c[0,0,0,0].w; r[7] := c[0,0,1,0].w; r[8] := c[1,0,0,0].w; r[9] := c[1,1,1,1].f[1];
END_PROGRAM
`,
    expected: "1 0 2 3 3 4 3 5 6 7",
  },
  {
    name: "four dimensions of arrays",
    shared: TYPES,
    program: `PROGRAM Main
VAR a : ${RANK_4} OF TA := [[1],[2,3]]; b : ${RANK_4} OF TA := [[[[[1]],[[2,3]]]]]; r : ARRAY[0..6] OF DINT; END_VAR
r[0] := a[0,0,0,0][0]; r[1] := a[0,0,0,0][1]; r[2] := a[0,0,0,1][1]; r[3] := a[1,1,1,1][1]; r[4] := b[0,0,0,0][1]; r[5] := b[0,0,1,0][1]; r[6] := b[1,1,1,1][0];
END_PROGRAM
`,
    expected: "1 7 3 7 7 3 7",
  },
  {
    name: "four dimensions in members, constants, FUNCTIONs and METHODs",
    shared: `${TYPES}TYPE H : STRUCT q : ${RANK_4} OF D := [4]; z : ${RANK_4} OF D; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : ${RANK_4} OF D := [[[[1]]],[[[2]]]]; END_VAR
VAR_GLOBAL g : ${RANK_4} OF D := [1, 2]; END_VAR
FUNCTION F : DINT
VAR a : ${RANK_4} OF D := [1]; END_VAR
F := a[0,0,0,0] * 10 + a[1,0,0,0];
END_FUNCTION
FUNCTION_BLOCK FB
VAR PUBLIC q : ${RANK_4} OF D := [[[[5]]]]; END_VAR
METHOD M : DINT
VAR a : ${RANK_4} OF D := [[[[2]]]]; END_VAR
M := a[0,0,0,0] * 10 + a[1,0,0,0];
END_METHOD
END_FUNCTION_BLOCK
`,
    program: `PROGRAM Main
VAR x : INT := K[1,0,0,0]; y : INT := K[1,1,1,1]; h : H; b : FB; r : ARRAY[0..8] OF DINT; END_VAR
r[0] := x; r[1] := y; r[2] := g[0,0,0,1]; r[3] := g[1,0,0,1]; r[4] := F(); r[5] := b.M(); r[6] := b.q[1,1,1,1]; r[7] := h.q[0,0,0,1]; r[8] := h.z[1,1,1,1];
END_PROGRAM
`,
    expected: "2 7 2 7 17 27 7 7 7",
  },
  {
    name: "four dimensions and more of blocks set through a PROPERTY",
    shared: `FUNCTION_BLOCK K
VAR PUBLIC h : INT; END_VAR
PROPERTY PUBLIC P : INT
GET
P := h;
END_GET
SET
h := P * 2;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    program: `PROGRAM Main
VAR a : ${RANK_4} OF K := [(P := 4), (P := 5)]; b : ${RANK_4} OF K := [[[[(P := 4)],[(P := 5)]]]]; c : ARRAY[0..1,0..1,0..1,0..1,0..1] OF K := [[[[[(P := 6)],[(P := 7)]]]]]; r : ARRAY[0..6] OF DINT; END_VAR
r[0] := a[0,0,0,0].h; r[1] := a[0,0,0,1].h; r[2] := a[1,1,1,1].h; r[3] := b[0,0,0,0].h; r[4] := b[0,0,1,0].h; r[5] := c[0,0,0,0,0].h; r[6] := c[0,0,0,1,0].h;
END_PROGRAM
`,
    expected: "8 10 0 8 10 12 14",
  },
  {
    name: "rows of one STRUCT each",
    shared: TYPES,
    program: `PROGRAM Main
VAR v : P := (w := 5); i : INT := 6; a : ARRAY[0..1,0..1] OF P := [[(w := 1)],[(w := 2)]]; b : ARRAY[0..1,0..1] OF P := [[v],[v]]; c : ARRAY[0..1,0..1] OF INT := [[i],[i + 1]];
r : ARRAY[0..4] OF DINT; END_VAR
r[0] := a[1,0].w; r[1] := a[1,1].w; r[2] := b[1,0].w; r[3] := b[0,1].w; r[4] := c[1,0];
END_PROGRAM
`,
    expected: "2 3 5 3 7",
  },
  {
    name: "ARRAY members of STRUCT and block initializers",
    shared: `${TYPES}TYPE T3 : ARRAY[0..2] OF D; END_TYPE
TYPE H : STRUCT f : ARRAY[0..2] OF D; t : T3; m : ARRAY[0..1,0..1] OF D; END_STRUCT END_TYPE
TYPE HA : ARRAY[0..1] OF H; END_TYPE
TYPE HX : STRUCT h : H; hh : HA; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT a : ARRAY[0..2] OF D; h : H; END_VAR
VAR PUBLIC hh : HA; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FB
END_FUNCTION_BLOCK
`,
    program: `TYPE H2 EXTENDS H : STRUCT z : ARRAY[0..1] OF D; END_STRUCT END_TYPE
TYPE W : STRUCT h : H := (f := [3]); hs : HA := [(t := [2])]; END_STRUCT END_TYPE
VAR_GLOBAL gh : H := (f := [6]); END_VAR
FUNCTION_BLOCK FD EXTENDS FB
VAR PUBLIC z : ARRAY[0..1] OF D; END_VAR
END_FUNCTION_BLOCK
FUNCTION F : DINT
VAR h : H := (f := [5]); END_VAR
F := h.f[1];
END_FUNCTION
PROGRAM Main
VAR h : H := (f := [4]); x : HX := (h := (f := [1]), hh := [(f := [2], m := [[1],[2]])]); b : FB := (a := [8], hh := [(f := [4])]); c : FC := (a := [8]); d : FD := (a := [8], z := [4], h := (t := [2])); e : H2 := (f := [1], z := [2]); w : W;
r : ARRAY[0..15] OF DINT; END_VAR
r[0] := h.f[0]; r[1] := h.f[1]; r[2] := x.h.f[2]; r[3] := x.hh[0].f[1]; r[4] := x.hh[0].m[1,0]; r[5] := x.hh[0].m[0,1]; r[6] := b.a[1]; r[7] := b.hh[0].f[1]; r[8] := c.a[2];
r[9] := d.a[1]; r[10] := d.h.t[1]; r[11] := e.f[1]; r[12] := w.h.f[1]; r[13] := w.hs[0].t[1]; r[14] := gh.f[1]; r[15] := F();
END_PROGRAM
`,
    expected: "4 7 7 7 2 7 7 7 7 7 7 7 7 7 7 7",
  },
  {
    name: "TYPE defaults that call a FUNCTION",
    shared: `FUNCTION KF : INT
KF := 4;
END_FUNCTION
FUNCTION KG : INT
VAR_INPUT a : INT; END_VAR
KG := a * 2;
END_FUNCTION
VAR_GLOBAL CONSTANT KC : INT := 5; END_VAR
TYPE S : STRUCT a : INT; b : INT := 2; END_STRUCT END_TYPE
TYPE TA : INT := KF(); END_TYPE
TYPE TB : TA; END_TYPE
TYPE TC : INT := KG(KC) + 1; END_TYPE
TYPE TL : ARRAY[0..2] OF INT := [KF(), 2, KG(3)]; END_TYPE
TYPE T2 : ARRAY[0..1,0..1] OF INT := [[KF(), 1], [KG(1), 3]]; END_TYPE
TYPE TS : S := (a := KF()); END_TYPE
TYPE TSA : ARRAY[0..1] OF S := [(a := KG(1))]; END_TYPE
TYPE TR : INT(0..50) := KF(); END_TYPE
VAR_GLOBAL lg : TA; END_VAR
FUNCTION_BLOCK FB
VAR PUBLIC m : TA; a : ARRAY[0..1] OF TA; END_VAR
END_FUNCTION_BLOCK
`,
    program: `VAR_GLOBAL g : TA; ga : ARRAY[0..1] OF TA; END_VAR
FUNCTION FR : TA
;
END_FUNCTION
FUNCTION_BLOCK FC
VAR PUBLIC m : TA; END_VAR
METHOD M1 : INT
VAR t : TC; END_VAR
M1 := t;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR kf : INT := 1; x : TB; c : TC; l : TL; l2 : T2; st : TS; sa : TSA; q : TR; a : ARRAY[0..2] OF TA := [1]; b : FB; d : FC; r : ARRAY[0..17] OF DINT; END_VAR
r[0] := x; r[1] := c; r[2] := l[0]; r[3] := l[2]; r[4] := l2[0,0]; r[5] := l2[1,0]; r[6] := st.a; r[7] := st.b; r[8] := sa[0].a; r[9] := q; r[10] := a[1];
r[11] := g; r[12] := ga[1]; r[13] := FR(); r[14] := lg; r[15] := b.a[1]; r[16] := d.m; r[17] := d.M1();
END_PROGRAM
`,
    expected: "4 11 4 6 4 2 4 2 2 4 4 4 4 4 4 4 4 11",
  },
  {
    name: "calls as the elements of a list",
    shared: `FUNCTION F : INT
VAR_INPUT a : INT; b : INT := 2; END_VAR
F := a + b;
END_FUNCTION
`,
    program: `FUNCTION_BLOCK K
VAR a : ARRAY[0..2] OF INT := [M(1), THIS^.M(2), F(b := 1, a := 3)]; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT x : INT; END_VAR
M := x * 3;
END_METHOD
METHOD PUBLIC S : INT
S := a[0] + a[1] * 10 + a[2] * 100;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gl : ARRAY[0..2] OF INT := [F(1), F(a := 2), ABS(-3)]; END_VAR
PROGRAM Main
VAR k1 : K; i : INT := 3; l : ARRAY[0..2] OF INT := [2(F(i)), MAX(1, i)]; r : ARRAY[0..6] OF DINT; END_VAR
r[0] := k1.S(); r[1] := gl[0]; r[2] := gl[1]; r[3] := gl[2]; r[4] := l[0]; r[5] := l[1]; r[6] := l[2];
END_PROGRAM
`,
    expected: "463 3 4 3 5 5 3",
  },
  {
    name: "REFERENCE TO members and elements bound to a variable",
    shared: `TYPE RI : REFERENCE TO INT; END_TYPE
TYPE S : STRUCT x : REFERENCE TO INT; y : RI; k : INT := 5; END_STRUCT END_TYPE
TYPE T : STRUCT s : S; a : ARRAY[0..1] OF S; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT x : REFERENCE TO INT; y : RI; END_VAR
END_FUNCTION_BLOCK
`,
    program: `VAR_GLOBAL g : INT := 1; gs : S := (x := g, y := g); gp : POINTER TO INT := ADR(gs.x); END_VAR
FUNCTION F : INT
VAR i : INT := 2; s : S := (x := i, y := i); END_VAR
s.x := s.x + 1; F := i * 10 + s.y;
END_FUNCTION
FUNCTION_BLOCK K
VAR PUBLIC i : INT := 6; a : ARRAY[0..1] OF INT := [3, 4]; s : S := (x := a[1]); END_VAR
METHOD PUBLIC MM : INT
VAR m : INT := 7; t : S := (x := m, y := i); END_VAR
t.x := 8; MM := m * 10 + t.y;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : INT := 4; s : S := (x := i, y := i); t : T := (s := (x := i), a := [(y := i)]); b : FB := (x := i, y := REF(i)); c : K; a : ARRAY[0..1] OF REFERENCE TO INT := [i, REF(i)]; e : ARRAY[0..1] OF RI := [i, i]; r : ARRAY[0..12] OF DINT; END_VAR
i := 9; g := 11;
r[0] := s.x; r[1] := s.y; r[2] := t.s.x; r[3] := t.a[0].y; r[4] := b.x; r[5] := b.y; r[6] := gs.x + gs.y; r[7] := gp^; r[8] := F(); r[9] := c.s.x; r[10] := c.MM(); r[11] := a[0] + a[1]; r[12] := e[1];
END_PROGRAM
`,
    expected: "9 9 9 9 9 9 22 11 33 4 86 18 9",
  },
  {
    name: "REFERENCE TO members bound by a call that returns one",
    shared: `TYPE RI : REFERENCE TO INT; END_TYPE
VAR_GLOBAL g : INT := 5; END_VAR
FUNCTION GR : REFERENCE TO INT
GR REF= g;
END_FUNCTION
TYPE S : STRUCT x : REFERENCE TO INT; y : RI; END_STRUCT END_TYPE
`,
    program: `PROGRAM Main
VAR a : S := (x := GR(), y := GR()); r : ARRAY[0..1] OF DINT; END_VAR
g := 9; r[0] := a.x; r[1] := a.y;
END_PROGRAM
`,
    expected: "9 9",
  },
  {
    name: "STRUCT fields of TYPEs whose default reads a global or calls",
    shared: `FUNCTION_BLOCK L
VAR_OUTPUT q : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION KF : INT
KF := 4;
END_FUNCTION
VAR_GLOBAL lg : L; n : INT := 3; END_VAR
TYPE TI : INT := lg.q; END_TYPE
TYPE TN : INT := n; END_TYPE
TYPE TK : INT := KF(); END_TYPE
TYPE TL : ARRAY[0..1] OF INT := [n, 8]; END_TYPE
TYPE H : STRUCT f : TI; a : ARRAY[0..1] OF TN; k : TK; l : TL; p : ARRAY[0..1] OF TN := [1]; n : INT := 5; END_STRUCT END_TYPE
TYPE H2 EXTENDS H : STRUCT z : TN; END_STRUCT END_TYPE
TYPE T : STRUCT h : H; hh : ARRAY[0..1] OF H; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR PUBLIC h : H; END_VAR
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR h : H; END_VAR
F := h.f + h.l[1];
END_FUNCTION
`,
    program: `TYPE U : STRUCT h : H; t : TI; END_STRUCT END_TYPE
VAR_GLOBAL gh : H; gi : INT := gh.f + 1; END_VAR
PROGRAM Main
VAR h : H; t : T; h2 : H2; b : FB; u : U; hp : H := (f := 1); r : ARRAY[0..17] OF DINT; END_VAR
r[0] := h.f; r[1] := h.a[1]; r[2] := h.k; r[3] := h.l[0]; r[4] := h.l[1]; r[5] := h.p[0]; r[6] := h.p[1]; r[7] := h.n; r[8] := t.hh[1].f; r[9] := h2.p[1]; r[10] := h2.z;
r[11] := b.h.k; r[12] := u.h.f; r[13] := u.t; r[14] := gi; r[15] := hp.f; r[16] := hp.k; r[17] := F();
END_PROGRAM
`,
    expected: "7 3 4 3 8 1 3 5 7 3 3 4 7 7 8 1 4 15",
  },
  {
    name: "STRUCT field defaults that bind a REFERENCE TO",
    shared: `TYPE P : STRUCT v : INT := 3; END_STRUCT END_TYPE
FUNCTION_BLOCK FQ
VAR_OUTPUT q : INT := 13; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL g : INT := 6; gp : P; ga : ARRAY[0..2] OF INT := [1,2,3]; gf : FQ; gs : STRING := 'abc'; END_VAR
TYPE RI : REFERENCE TO INT; END_TYPE
TYPE S : STRUCT x : REFERENCE TO INT := REF(g); y : REFERENCE TO INT := g; z : REFERENCE TO INT REF= ga[1]; w : RI := g; p : REFERENCE TO P := gp; a : REFERENCE TO ARRAY[0..2] OF INT := ga;
f : REFERENCE TO FQ := gf; m : REFERENCE TO INT := gp.v; s : REFERENCE TO STRING := gs; k : INT := 5; END_STRUCT END_TYPE
TYPE T : STRUCT s : S; ss : ARRAY[0..1] OF S; END_STRUCT END_TYPE
`,
    program: `VAR_GLOBAL mine : INT := 77; qs : S; qp : POINTER TO INT := ADR(qs.x); END_VAR
PROGRAM Main
VAR s : S; t : T; o : S := (x := mine); r : ARRAY[0..14] OF DINT; END_VAR
g := 9; gp.v := 8; ga[1] := 12; ga[2] := 5; mine := 78;
r[0] := s.x; r[1] := s.y; r[2] := s.z; r[3] := s.w; r[4] := s.p.v; r[5] := s.a[2]; r[6] := s.f.q; r[7] := s.m; r[8] := LEN(s.s); r[9] := s.k;
r[10] := t.ss[1].x; r[11] := o.x; r[12] := o.y; r[13] := qs.z; r[14] := qp^;
END_PROGRAM
`,
    expected: "9 9 12 9 8 5 13 8 3 5 9 78 9 12 9",
  },
  {
    name: "structure initializers in defaults that bind a REFERENCE TO",
    shared: `VAR_GLOBAL g : INT := 6; END_VAR
TYPE RI : REFERENCE TO INT; END_TYPE
TYPE S : STRUCT x : REFERENCE TO INT; y : RI; k : INT := 5; END_STRUCT END_TYPE
TYPE TS : S := (x := REF(g), k := 2); END_TYPE
TYPE TSA : ARRAY[0..1] OF S := [(x := g), (y := g)]; END_TYPE
TYPE T : STRUCT a : ARRAY[0..1] OF S := [(x := g, k := 1), (y := REF(g))]; b : TSA; c : TS; END_STRUCT END_TYPE
`,
    program: `TYPE U : STRUCT s : S := (x := g); END_STRUCT END_TYPE
PROGRAM Main
VAR st : TS; t : TSA; u : T; v : U; r : ARRAY[0..11] OF DINT; END_VAR
g := 9;
r[0] := st.x; r[1] := st.k; r[2] := t[0].x; r[3] := t[1].y; r[4] := t[1].k; r[5] := u.a[0].x; r[6] := u.a[1].y; r[7] := u.b[0].x; r[8] := u.a[0].k; r[9] := u.c.x; r[10] := v.s.x; r[11] := v.s.k;
END_PROGRAM
`,
    expected: "9 2 9 9 5 9 9 9 1 9 9 5",
  },
];

const TEST_FILE = `SETUP
VAR su : ARRAY[0..1] OF ARRAY[0..1] OF P := [[(w := 1)]]; END_VAR
END_SETUP
TEST 'arrays of arrays of STRUCTs'
VAR a : ARRAY[0..1] OF ARRAY[0..1] OF P := [[(w := 1)]]; b : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..1] OF P := [[[(w := 1)]]]; END_VAR
ASSERT_EQ(a[0][0].w, 1); ASSERT_EQ(a[0][0].f[1], 7); ASSERT_EQ(a[0][1].w, 3); ASSERT_EQ(a[1][1].w, 3);
ASSERT_EQ(su[0][0].f[1], 7); ASSERT_EQ(su[0][1].w, 3); ASSERT_EQ(b[0][0][0].f[1], 7);
END_TEST
TEST 'rows, and elements that are arrays'
VAR a : ARRAY[0..1,0..1] OF TA := [[[1]],[[2],[3]]]; b : ARRAY[0..1,0..1] OF TA := [[1],[2]]; c : ARRAY[0..1,0..1] OF P := [[(w := 1)],[(w := 2)]]; d : ARRAY[0..1] OF ARRAY[0..2] OF D := [[1],[2]]; END_VAR
ASSERT_EQ(a[0,0][1], 7); ASSERT_EQ(a[1,1][0], 3); ASSERT_EQ(b[0,1][0], 2); ASSERT_EQ(b[1,1][0], 7); ASSERT_EQ(c[1,0].w, 2); ASSERT_EQ(c[1,1].w, 3);
ASSERT_EQ(d[1][0], 2); ASSERT_EQ(d[1][1], 7);
END_TEST
TEST 'four dimensions'
VAR a : ${RANK_4} OF D := [1]; b : ${RANK_4} OF D := [[[[1]],[[2]]]]; c : ${RANK_4} OF INT := [[[[1]],[[2]]]]; d : ${RANK_4} OF D; END_VAR
ASSERT_EQ(a[0,0,0,1], 7); ASSERT_EQ(b[0,1,0,0], 2); ASSERT_EQ(b[0,1,0,1], 7); ASSERT_EQ(c[0,1,0,0], 2); ASSERT_EQ(d[1,1,1,1], 7);
END_TEST
TEST 'references and defaults that need the globals'
VAR i : INT := 4; a : R := (x := i); b : R; END_VAR
i := 9; g := 11;
ASSERT_EQ(a.x, 9); ASSERT_EQ(b.x, 11); ASSERT_EQ(b.n, 6);
END_TEST
`;

function library(source: string): StlibArchive {
  const built = compileStlib([{ fileName: "LA.st", source }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
    features: FEATURES,
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
}

function build(source: string, libraries: StlibArchive[] = []): CompileResult {
  return compile(source, {
    features: FEATURES,
    headerFileName: "generated.hpp",
    libraries,
  });
}

const errorsOf = (source: string): string[] =>
  build(source).errors.map((e) => e.message);

describe("Initial value lists that do not fit", () => {
  it("refuses too many values and unfinished nesting in four dimensions", () => {
    const errors = errorsOf(`${TYPES}PROGRAM Main
VAR a : ${RANK_4} OF D := [[[[1,2,3]]]]; b : ${RANK_4} OF D := [[1],[2]]; END_VAR
END_PROGRAM
`);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/'a' has 3 values but the array holds 2/);
    expect(errors[1]).toMatch(/'b' stops nesting at level 2/);
  });
});

describe("REFERENCE TO members in an initializer", () => {
  const TYPES_R = `TYPE RI : REFERENCE TO INT; END_TYPE
TYPE S : STRUCT x : REFERENCE TO INT; y : RI; END_STRUCT END_TYPE
`;
  const only = (member: string): string =>
    `Element '${member}' of S is a REFERENCE TO: an initializer binds it only to a variable: := x or := REF(x)`;

  it.each([
    ["the sources", TYPES_R, []],
    ["a library", "", [TYPES_R]],
  ] as const)(
    "refuses what cannot be bound, types from %s",
    (_w, own, libs) => {
      const of = (value: string): string[] =>
        build(
          `${own}PROGRAM Main
VAR d : DINT; v : S := (${value}); END_VAR
END_PROGRAM
`,
          libs.map(library),
        ).errors.map((e) => e.message);
      expect(of("x := 5")).toEqual([only("x")]);
      expect(of("y := 5")).toEqual([only("y")]);
      expect(of("y := 0")).toEqual([only("y")]);
      expect(of("x := d + 1")).toEqual([only("x")]);
      for (const value of ["x := d", "y := d"]) {
        expect(of(value)).toEqual([
          "REFERENCE TO INT cannot refer to a DINT variable",
        ]);
      }
    },
  );

  it("refuses a number in an ARRAY OF REFERENCE TO", () => {
    expect(
      errorsOf(`PROGRAM Main
VAR a : ARRAY[0..0] OF REFERENCE TO INT := [0]; END_VAR
END_PROGRAM
`),
    ).toEqual([
      "An element of an ARRAY OF REFERENCE TO is bound only to a variable: x or REF(x)",
    ]);
  });

  it("reports a global whose STRUCT's default reads it back", () => {
    expect(
      errorsOf(`TYPE TI : INT := lg; END_TYPE
TYPE H : STRUCT f : TI; END_STRUCT END_TYPE
VAR_GLOBAL gh : H; lg : INT := gh.f; END_VAR
PROGRAM Main
END_PROGRAM
`),
    ).toEqual([
      "The initial values of the globals 'gh' and 'lg' depend on each other (gh -> lg -> gh)",
    ]);
  });
});

describe("Calls and repeat counts in a list", () => {
  const COUNT =
    "'N' cannot be a repeat count: the count of an ARRAY initializer is written as an integer literal, such as 3(0)";
  const CONSTANT = "VAR CONSTANT N : INT := 3; END_VAR";
  const GLOBAL = "VAR_GLOBAL CONSTANT N : INT := 3; END_VAR";
  const LIST = "a : ARRAY[0..2] OF INT := [N(7)];";
  const main = (vars: string): string => `PROGRAM Main\n${vars}\nEND_PROGRAM\n`;

  it.each([
    ["a constant", main(`${CONSTANT} VAR ${LIST} END_VAR`)],
    ["a variable", main(`VAR N : INT := 3; ${LIST} END_VAR`)],
    ["a global", `${GLOBAL}\n${main(`VAR ${LIST} END_VAR`)}`],
    ["a global's list", `${GLOBAL}\nVAR_GLOBAL ${LIST} END_VAR\n${main("")}`],
    [
      "a member of a structure initializer",
      `TYPE S : STRUCT a : ARRAY[0..2] OF INT; END_STRUCT END_TYPE
${main(`${CONSTANT} VAR s : S := (a := [N(7)]); END_VAR`)}`,
    ],
    [
      "a FUNCTION",
      `FUNCTION F : INT
${CONSTANT} VAR ${LIST} END_VAR
F := a[0];
END_FUNCTION
${main("VAR x : INT := F(); END_VAR")}`,
    ],
    [
      "a METHOD",
      `FUNCTION_BLOCK K
METHOD PUBLIC M
${CONSTANT} VAR ${LIST} END_VAR
END_METHOD
END_FUNCTION_BLOCK
${main("VAR b : K; END_VAR\nb.M();")}`,
    ],
  ])("refuses a name as a repeat count, %s", (_where, source) => {
    expect(errorsOf(source)).toEqual([COUNT]);
    expect(
      compile(source, { dialect: "iec-3" }).errors.map((e) => e.message),
    ).toContain(COUNT);
  });

  it("refuses the name of a library constant as a repeat count", () => {
    const r = build(main(`VAR ${LIST} END_VAR`), [library(GLOBAL)]);
    expect(r.errors.map((e) => e.message)).toEqual([COUNT]);
  });

  it("checks the arguments of a call in a list", () => {
    const f = `FUNCTION F : INT
VAR_INPUT a : INT; END_VAR
F := a;
END_FUNCTION
`;
    const list = "a : ARRAY[0..1] OF INT := [F('a'), 1];";
    const wrong = ["Cannot assign STRING to INT"];
    expect(errorsOf(f + main(`VAR ${list} END_VAR`))).toEqual(wrong);
    expect(errorsOf(`${f}VAR_GLOBAL ${list} END_VAR\n${main("")}`)).toEqual(
      wrong,
    );
  });
});

describe.skipIf(!hasGpp)("Initial value lists (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-lists-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** What `r` of PROGRAM Main holds after a cycle. */
  const run = (r: CompileResult, testName: string): string => {
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (auto& v : p.R) std::cout << v.get() << " ";
}
`,
    }).trim();
  };

  it.each(
    CASES.flatMap((c, i) => [
      { ...c, id: `c${i}s`, where: "the sources" },
      { ...c, id: `c${i}l`, where: "a library" },
    ]),
  )(
    "$name, types from $where",
    ({ shared, program, expected, id, where }) => {
      const r =
        where === "a library"
          ? build(program, [library(shared)])
          : build(shared + program);
      expect(run(r, id)).toBe(expected);
    },
    180_000,
  );

  it("starts a program's variables at a default two libraries away", () => {
    const base = library(`FUNCTION KF : INT
KF := 4;
END_FUNCTION
TYPE TA : INT := KF(); END_TYPE
`);
    const built = compileStlib(
      [
        {
          fileName: "LB.st",
          source: `TYPE TB : TA; END_TYPE
TYPE TC : INT := KF() + 1; END_TYPE
`,
        },
      ],
      {
        name: "LB",
        version: "1.0.0",
        namespace: "lb",
        features: FEATURES,
        dependencies: [base],
      },
    );
    expect(built.errors).toEqual([]);
    expect(built.warnings ?? []).toEqual([]);
    const r = build(
      `PROGRAM Main
VAR a : TA; b : TB; c : TC; r : ARRAY[0..2] OF DINT; END_VAR
r[0] := a; r[1] := b; r[2] := c;
END_PROGRAM
`,
      [base, built.archive],
    );
    expect(run(r, "two")).toBe("4 4 5");
  }, 180_000);

  it("completes the lists of a test file", () => {
    const r = runE2ETestPipeline({
      sourceST: `${TYPES}VAR_GLOBAL g : INT := 6; END_VAR
TYPE TN : INT := g; END_TYPE
TYPE R : STRUCT x : REFERENCE TO INT := g; n : TN; END_STRUCT END_TYPE
PROGRAM Main
END_PROGRAM
`,
      testST: TEST_FILE,
      testFileName: "lists_test.st",
      tempDirPrefix: "strucpp-lists-test-",
      passSourceAst: true,
    });
    expect(r.stdout).toContain("4 passed, 0 failed");
    expect(r.exitCode).toBe(0);
  }, 180_000);
});
