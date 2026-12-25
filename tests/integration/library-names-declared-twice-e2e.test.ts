// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * One name declared by two libraries, by a library and its dependency, or by
 * a library and the program; INTERNAL members between grouped libraries; a
 * library whose dependency is not loaded; FB_init arguments evaluated once.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileLibraries } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features
  // Its blocks and STRUCTs have no enable_dynamic_creation
  .filter((f) => f !== "dynamic_creation_attribute")
  .map((f) => `+${f.replace(/^\+/, "")}`);

const loaded = (archive: StlibArchive): StlibArchive =>
  loadStlibArchive(JSON.parse(JSON.stringify(archive)) as StlibArchive);

const lib = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const built = compileStlib([{ fileName: `${name}.st`, source }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    stNamespace: name,
    dependencies,
    features: FEATURES,
  });
  expect(built.errors).toEqual([]);
  return loaded(built.archive);
};

const compiledGroup = (
  libraries: Record<string, string>,
  dependencies: StlibArchive[] = [],
) =>
  compileLibraries(
    {
      libraries: Object.keys(libraries).map((name) => ({
        name,
        version: "1.0.0",
        namespace: name.toLowerCase(),
        stNamespace: name,
        files: [`${name}.st`],
      })),
    },
    Object.entries(libraries).map(([library, source]) => ({
      library,
      fileName: `${library}.st`,
      source,
    })),
    { features: FEATURES, dependencies },
  );

const group = (
  libraries: Record<string, string>,
  dependencies: StlibArchive[] = [],
): StlibArchive[] => {
  const { archives, errors } = compiledGroup(libraries, dependencies);
  expect(errors).toEqual([]);
  return archives.map(loaded);
};

const ST_1 = `TYPE MID : STRUCT a : INT; END_STRUCT END_TYPE FUNCTION FA : INT VAR_INPUT x : MID; END_VAR FA := x.a; END_FUNCTION FUNCTION GA : INT VAR m : MID; END_VAR m.a := 4; GA := FA(m); END_FUNCTION
`;
const ST_2 = `TYPE MID : STRUCT b : INT; END_STRUCT END_TYPE FUNCTION FB1 : INT VAR_INPUT x : MID; END_VAR FB1 := x.b; END_FUNCTION
`;
const ST_3 = `TYPE SH : STRUCT a : INT := 4; END_STRUCT END_TYPE
`;
const ST_4 = `TYPE SH : STRUCT b : INT := 6; END_STRUCT END_TYPE FUNCTION F2 : INT VAR s : LA.SH; t : SH; END_VAR F2 := s.a * 10 + t.b; END_FUNCTION
`;
const ST_5 = `TYPE SS : STRUCT a : INT := 4; END_STRUCT END_TYPE FUNCTION_BLOCK FQ VAR_OUTPUT q : INT := 7; END_VAR END_FUNCTION_BLOCK
`;
const ST_6 = `TYPE SS : STRUCT b : INT := 6; END_STRUCT END_TYPE FUNCTION_BLOCK FQ VAR_OUTPUT q : INT := 8; END_VAR END_FUNCTION_BLOCK
`;
const ST_7 = `FUNCTION F9 : INT F9 := 1; END_FUNCTION
`;
const ST_8 = `FUNCTION F3 : INT VAR s : LA.SS; END_VAR F3 := s.a; END_FUNCTION
`;
const ST_9 = `TYPE SG : STRUCT d : INT; END_STRUCT END_TYPE TYPE E5 : (x1 := 3, x2) END_TYPE VAR_GLOBAL ga : SG; END_VAR
`;
const ST_10 = `TYPE SG : STRUCT e : INT; a : ARRAY[0..1] OF INT; END_STRUCT END_TYPE TYPE E5 : (y1 := 8, y2) END_TYPE VAR_GLOBAL gd : SG; gp : ARRAY[0..1] OF SG; END_VAR FUNCTION FF : SG FF.e := 6; END_FUNCTION FUNCTION_BLOCK BB VAR_OUTPUT o : SG; END_VAR o.e := 5; END_FUNCTION_BLOCK
`;
const ST_11 = `TYPE MID : STRUCT b : INT; END_STRUCT END_TYPE FUNCTION FB1 : INT VAR_INPUT x : MID; END_VAR FB1 := x.b + LEN(MID('abcd', 2, 1)); END_FUNCTION FUNCTION GB : INT VAR m : MID; END_VAR m.b := 8; GB := FB1(m); END_FUNCTION FUNCTION_BLOCK BB VAR_INPUT i : MID; END_VAR VAR_OUTPUT o : MID; p : POINTER TO MID; END_VAR o := i; o.b := o.b + 1; p := ADR(o); END_FUNCTION_BLOCK
`;
const ST_12 = `FUNCTION FC : INT VAR m : LB.MID; END_VAR m.b := 1; FC := LB.FB1(m); END_FUNCTION FUNCTION_BLOCK XB VAR_OUTPUT m : LB.MID; END_VAR m.b := 12; END_FUNCTION_BLOCK
`;
const ST_13 = `TYPE SH : STRUCT a : INT := 4; END_STRUCT END_TYPE FUNCTION FA : INT VAR_INPUT x : SH; END_VAR FA := x.a; END_FUNCTION FUNCTION_BLOCK FQ VAR_OUTPUT q : INT := 7; END_VAR END_FUNCTION_BLOCK FUNCTION FN : INT FN := 1; END_FUNCTION TYPE EE : (e1 := 5, e2); END_TYPE
`;
const ST_14 = `TYPE MID : STRUCT a : INT := 2; END_STRUCT END_TYPE FUNCTION FM : INT VAR_INPUT x : MID; END_VAR FM := x.a; END_FUNCTION
`;
const ST_15 = `TYPE SH : STRUCT a : INT := 4; END_STRUCT END_TYPE FUNCTION FA : INT VAR_INPUT x : SH; END_VAR FA := x.a; END_FUNCTION FUNCTION_BLOCK FQ VAR_OUTPUT q : INT := 7; END_VAR END_FUNCTION_BLOCK FUNCTION FN : INT FN := 1; END_FUNCTION TYPE EE : (e1 := 5, e2); END_TYPE VAR_GLOBAL CONSTANT GG : INT := 3; END_VAR INTERFACE II METHOD M : INT END_METHOD END_INTERFACE
`;
const ST_16 = `TYPE SH : STRUCT b : INT := 6; END_STRUCT; EE : (f1 := 8, f2); T : STRUCT o : SH; l : LA.SH; ar : ARRAY[0..1] OF LA.SH; e : EE; f : LA.EE := LA.EE.e2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT GG : INT := 30; END_VAR
VAR_GLOBAL gs : SH; gl : LA.SH; END_VAR
FUNCTION FN : INT FN := 2 + LA.FN(); END_FUNCTION
FUNCTION F2 : INT VAR s : LA.SH; t : SH; END_VAR F2 := s.a * 10 + t.b; END_FUNCTION
FUNCTION F4 : SH VAR_INPUT i : LA.SH; END_VAR F4.b := i.a + GG + LA.GG; END_FUNCTION
FUNCTION_BLOCK FQ EXTENDS LA.FQ VAR_OUTPUT z : INT := 9; END_VAR METHOD M : LA.SH VAR_INPUT x : SH; END_VAR M.a := x.b + 1; END_METHOD END_FUNCTION_BLOCK
`;
const ST_17 = `FUNCTION F5 : INT VAR t : T; s : LB.SH; END_VAR s := t.o; F5 := s.b * 100 + t.l.a; END_FUNCTION
`;
const ST_18 = `FUNCTION_BLOCK FI METHOD INTERNAL MI : INT MI := 3; END_METHOD METHOD INTERNAL MJ : INT MJ := MI() + THIS^.MI(); END_METHOD PROPERTY INTERNAL Pr : INT GET Pr := 4; END_GET END_PROPERTY METHOD Q : INT Q := MI() + Pr; END_METHOD END_FUNCTION_BLOCK FUNCTION FF : INT VAR f : FI; END_VAR FF := f.MJ() + f.Pr; END_FUNCTION
`;
const ST_19 = `FUNCTION FG : INT VAR f : FI; END_VAR FG := f.Q() + FF(); END_FUNCTION
`;
const ST_20 = `FUNCTION FU2 : INT VAR f : FI; END_VAR FU2 := f.MI(); END_FUNCTION
`;
const ST_21 = `FUNCTION FU2 : INT VAR f : FI; END_VAR f.MI(); END_FUNCTION
`;
const ST_22 = `FUNCTION FU2 : INT VAR f : FI; END_VAR FU2 := f.Pr; END_FUNCTION
`;
const ST_23 = `FUNCTION FU2 : INT VAR f : FI; p : POINTER TO FI; END_VAR p := ADR(f); FU2 := p^.MI(); END_FUNCTION
`;
const ST_24 = `FUNCTION_BLOCK HF VAR f : FI; END_VAR VAR_OUTPUT o : INT; END_VAR o := THIS^.f.MI(); END_FUNCTION_BLOCK
`;
const ST_25 = `TYPE TS : STRUCT f : FI; END_STRUCT END_TYPE FUNCTION FU2 : INT VAR s : TS; END_VAR FU2 := s.f.MI(); END_FUNCTION
`;
const ST_26 = `FUNCTION_BLOCK HF EXTENDS FI VAR_OUTPUT o : INT; END_VAR o := MI(); END_FUNCTION_BLOCK
`;
const ST_27 = `FUNCTION_BLOCK HF EXTENDS FI VAR_OUTPUT o : INT; END_VAR o := SUPER^.MI(); END_FUNCTION_BLOCK
`;
const ST_28 = `TYPE SS : STRUCT a : INT := 4; END_STRUCT END_TYPE FUNCTION_BLOCK FQ VAR_OUTPUT q : INT := 7; END_VAR END_FUNCTION_BLOCK FUNCTION FN : INT FN := 1; END_FUNCTION
`;
const ST_29 = `TYPE SS : STRUCT b : INT := 6; END_STRUCT END_TYPE FUNCTION_BLOCK FQ VAR_OUTPUT q : INT := 9; END_VAR END_FUNCTION_BLOCK FUNCTION FN : INT FN := 2; END_FUNCTION FUNCTION FB : INT VAR s : SS; f : FQ; END_VAR FB := s.b * 100 + f.q * 10 + FN(); END_FUNCTION
`;
const ST_30 = `FUNCTION FC : INT VAR s : SS; f : FQ; END_VAR FC := s.a * 100 + f.q * 10 + FN(); END_FUNCTION FUNCTION FD : INT VAR s : LA.SS; f : LA.FQ; END_VAR FD := s.a * 100 + f.q * 10 + LA.FN(); END_FUNCTION
`;
const ST_31 = `TYPE SS : STRUCT b : INT := 6; END_STRUCT END_TYPE FUNCTION_BLOCK FQ VAR_OUTPUT q : INT := 9; END_VAR END_FUNCTION_BLOCK FUNCTION FN : INT FN := 2; END_FUNCTION FUNCTION FB2 : INT VAR s : SS; f : FQ; END_VAR FB2 := s.b * 100 + f.q * 10 + FN(); END_FUNCTION
`;
const ST_32 = `TYPE SS : STRUCT b : INT := 6; END_STRUCT END_TYPE FUNCTION_BLOCK FQ VAR_OUTPUT q : INT := 9; END_VAR END_FUNCTION_BLOCK FUNCTION FN : INT FN := 2; END_FUNCTION FUNCTION FB : INT VAR s : SS; f : FQ; END_VAR FB := s.b * 100 + f.q * 10 + FN(); END_FUNCTION FUNCTION FE : INT VAR s : LA.SS; f : LA.FQ; END_VAR FE := s.a * 100 + f.q * 10 + LA.FN(); END_FUNCTION
`;

/** Title, libraries, program, the first values of its `r`. */
const RUNS: Array<[string, () => StlibArchive[], string, string]> = [
  [
    "two libraries' TYPE of a runtime name",
    () => [lib("LA", ST_1), lib("LB", ST_2)],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; u : LA.MID; v : LB.MID; END_VAR
u.a := 3; v.b := 5; r[0] := LA.FA(x := u); r[1] := LB.FB1(x := v); r[2] := LA.GA();
END_PROGRAM
`,
    "3 5 4",
  ],
  [
    "the same in a group",
    () => [...group({ LA: ST_1, LB: ST_2 })],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; u : LA.MID; v : LB.MID; END_VAR
u.a := 3; v.b := 5; r[0] := LA.FA(x := u); r[1] := LB.FB1(x := v); r[2] := LA.GA();
END_PROGRAM
`,
    "3 5 4",
  ],
  [
    "a group member's own TYPE beside LA.SH",
    () => [...group({ LA: ST_3, LB: ST_4 })],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := F2();
END_PROGRAM
`,
    "46",
  ],
  [
    "a bare name is the first library's TYPE, in a group",
    () => [...group({ LA: ST_5, LB: ST_6 })],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s : SS; t : LA.SS; END_VAR
t.a := 9; s := t; r[0] := s.a;
END_PROGRAM
`,
    "9",
  ],
  [
    "grp one",
    () => [...group({ LA: ST_5, LB: ST_7 })],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s : SS; t : LA.SS; END_VAR
t.a := 9; s := t; r[0] := s.a;
END_PROGRAM
`,
    "9",
  ],
  [
    "-L",
    () => [lib("LA", ST_5), lib("LB", ST_6)],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s : SS; t : LA.SS; END_VAR
t.a := 9; s := t; r[0] := s.a;
END_PROGRAM
`,
    "9",
  ],
  [
    "fb 1",
    () => [...group({ LA: ST_5, LB: ST_6 })],
    `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; s : FQ; t : LB.FQ; p : POINTER TO FQ; END_VAR
p := ADR(s); r[0] := s.q; r[1] := t.q;
END_PROGRAM
`,
    "7 8",
  ],
  [
    "grp enum",
    () => [...group({ LA: ST_9, LB: ST_10 })],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; e : LB.E5; END_VAR
e := LB.E5.y2; r[0] := e;
END_PROGRAM
`,
    "9",
  ],
  [
    "grp enum bare",
    () => [...group({ LA: ST_9, LB: ST_10 })],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; e : LB.E5; END_VAR
e := y2; r[0] := e;
END_PROGRAM
`,
    "9",
  ],
  [
    "grp bound",
    () => [...group({ LA: ST_9, LB: ST_10 })],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..LB.E5.y1] OF INT; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    "18",
  ],
  [
    "twice",
    () => [],
    `VAR_GLOBAL cnt : INT; END_VAR FUNCTION Nx : INT cnt := cnt + 1; Nx := cnt; END_FUNCTION FUNCTION_BLOCK MM VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := k; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK HH VAR m : MM(k := h1); n : MM(k := h1); END_VAR VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; h1 : INT; END_VAR q := h1; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; h : HH(h1 := Nx()); END_VAR
r[0] := cnt; r[1] := h.q;
END_PROGRAM
`,
    "1 1",
  ],
  [
    "both q",
    () => [lib("LA", ST_1), lib("LB", ST_11)],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; u : LA.MID; v : LB.MID; END_VAR
u.a := 3; v.b := 5; r[0] := LA.FA(x := u); r[1] := LB.FB1(x := v); r[2] := LA.GA();
END_PROGRAM
`,
    "3 7 4",
  ],
  [
    "inner only",
    () => [lib("LA", ST_1), lib("LB", ST_11)],
    `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT;  END_VAR
r[0] := GA(); r[1] := GB();
END_PROGRAM
`,
    "4 10",
  ],
  [
    "fb 2",
    () => [lib("LA", ST_1), lib("LB", ST_11)],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; f : BB; v : LB.MID; a : ARRAY[0..1] OF LB.MID; END_VAR
v.b := 5; f(i := v, o => a[1]); r[0] := a[1].b; r[1] := f.p^.b; r[2] := LEN(MID('abcdef', 3, 1));
END_PROGRAM
`,
    "6 6 3",
  ],
  [
    "rev 1",
    () => [lib("LB", ST_11), lib("LA", ST_1)],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; u : LA.MID; v : LB.MID; END_VAR
u.a := 3; v.b := 5; r[0] := LA.FA(x := u); r[1] := LB.FB1(x := v); r[2] := LA.GA();
END_PROGRAM
`,
    "3 7 4",
  ],
  [
    "dep",
    () => [
      lib("LA", ST_1),
      lib("LB", ST_11),
      lib("LC", ST_12, [lib("LB", ST_11)]),
    ],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; x : XB; u : LA.MID; END_VAR
u.a := 1; x(); r[0] := FC(); r[1] := x.m.b; r[2] := FA(u);
END_PROGRAM
`,
    "3 12 1",
  ],
  [
    "pgm type",
    () => [lib("LA", ST_13)],
    `TYPE SH : STRUCT b : INT := 6; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; s : LA.SH; t : SH; END_VAR
r[0] := s.a; r[1] := t.b; r[2] := FA(s);
END_PROGRAM
`,
    "4 6 4",
  ],
  [
    "pgm type bare lib fn",
    () => [lib("LA", ST_13)],
    `TYPE SH : STRUCT b : INT := 6; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; t : SH; s : LA.SH; END_VAR
s.a := 3; r[0] := LA.FA(x := s); r[1] := t.b;
END_PROGRAM
`,
    "3 6",
  ],
  [
    "pgm fb",
    () => [lib("LA", ST_13)],
    `FUNCTION_BLOCK FQ VAR_OUTPUT q : INT := 9; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; s : LA.FQ; t : FQ; END_VAR
r[0] := s.q; r[1] := t.q;
END_PROGRAM
`,
    "7 9",
  ],
  [
    "pgm fb ext",
    () => [lib("LA", ST_13)],
    `FUNCTION_BLOCK FQ EXTENDS LA.FQ VAR_OUTPUT z : INT := 9; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; s : LA.FQ; t : FQ; END_VAR
r[0] := s.q; r[1] := t.z; r[2] := t.q;
END_PROGRAM
`,
    "7 9 7",
  ],
  [
    "pgm fn",
    () => [lib("LA", ST_13)],
    `FUNCTION FN : INT FN := 2 + LA.FN(); END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT;  END_VAR
r[0] := LA.FN(); r[1] := FN();
END_PROGRAM
`,
    "1 3",
  ],
  [
    "pgm enum",
    () => [lib("LA", ST_13)],
    `TYPE EE : (f1 := 8, f2); END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; e : LA.EE; f : EE; END_VAR
e := LA.EE.e2; f := EE.f2; r[0] := e; r[1] := f;
END_PROGRAM
`,
    "6 9",
  ],
  [
    "pgm own MID",
    () => [lib("LM", ST_14)],
    `TYPE MID : STRUCT b : INT := 3; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; a : MID; b : LM.MID; END_VAR
r[0] := a.b; r[1] := b.a; r[2] := FM(b); r[3] := LEN(MID('abc', 2, 1));
END_PROGRAM
`,
    "3 2 2 2",
  ],
  [
    "local name",
    () => [lib("LA", ST_13)],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; FQ : LA.FQ; SH : INT := 2; s : LA.SH; END_VAR
r[0] := FQ.q; r[1] := SH; r[2] := s.a;
END_PROGRAM
`,
    "7 2 4",
  ],
  [
    "local fn",
    () => [lib("LA", ST_13)],
    `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; FN : INT := 5; END_VAR
r[0] := FN; r[1] := LA.FN();
END_PROGRAM
`,
    "5 1",
  ],
  [
    "literal",
    () => [lib("LA", ST_13)],
    `TYPE EE : (f1 := 8, f2); END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : EE; END_VAR
f := f2; r[0] := f; r[1] := e2;
END_PROGRAM
`,
    "9 6",
  ],
  [
    "F2",
    () => [lib("LA", ST_15), lib("LB", ST_16, [lib("LA", ST_15)])],
    `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT;  END_VAR
r[0] := F2(); r[1] := LB.F2(); r[2] := LB.FN(); r[3] := FN();
END_PROGRAM
`,
    "46 46 3 1",
  ],
  [
    "struct",
    () => [lib("LA", ST_15), lib("LB", ST_16, [lib("LA", ST_15)])],
    `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; t : T; s : LB.SH; u : LA.SH; END_VAR
t.o.b := 2; t.l.a := 3; t.ar[1].a := 5; s := t.o; u := t.ar[1]; r[0] := s.b; r[1] := u.a; r[2] := t.e; r[3] := t.f;
END_PROGRAM
`,
    "2 5 8 6",
  ],
  [
    "fb 3",
    () => [lib("LA", ST_15), lib("LB", ST_16, [lib("LA", ST_15)])],
    `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; q : LB.FQ; p : LA.FQ; s : LB.SH; u : LA.SH; END_VAR
u := q.M(x := s); r[0] := u.a; r[1] := q.q; r[2] := q.z; r[3] := p.q;
END_PROGRAM
`,
    "7 7 9 7",
  ],
  [
    "globals",
    () => [lib("LA", ST_15), lib("LB", ST_16, [lib("LA", ST_15)])],
    `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT;  END_VAR
gs.b := 11; gl.a := 12; r[0] := gs.b; r[1] := gl.a; r[2] := LB.GG; r[3] := LA.GG;
END_PROGRAM
`,
    "11 12 30 3",
  ],
  [
    "rev 2",
    () => [lib("LB", ST_16, [lib("LA", ST_15)]), lib("LA", ST_15)],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; t : T; s : LB.SH; u : LA.SH; END_VAR
t.o.b := 2; t.l.a := 3; s := t.o; u := t.l; r[0] := s.b; r[1] := u.a; r[2] := F2();
END_PROGRAM
`,
    "2 3 46",
  ],
  [
    "own too",
    () => [lib("LA", ST_15), lib("LB", ST_16, [lib("LA", ST_15)])],
    `TYPE SH : STRUCT c : INT := 1; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; x : SH; t : T; s : LB.SH; u : LA.SH; END_VAR
t.o.b := 2; t.l.a := 3; s := t.o; u := t.l; r[0] := s.b; r[1] := u.a; r[2] := x.c;
END_PROGRAM
`,
    "2 3 1",
  ],
  [
    "chain",
    () => [
      lib("LA", ST_15),
      lib("LB", ST_16, [lib("LA", ST_15)]),
      lib("LC", ST_17, [
        lib("LA", ST_15),
        lib("LB", ST_16, [lib("LA", ST_15)]),
      ]),
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := F5();
END_PROGRAM
`,
    "604",
  ],
  [
    "own",
    () => [...group({ LA: ST_18, LB: ST_19 })],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := FG();
END_PROGRAM
`,
    "17",
  ],
  [
    "arr",
    () => [],
    `VAR_GLOBAL cnt : INT; END_VAR FUNCTION Nx : INT cnt := cnt + 1; Nx := cnt; END_FUNCTION FUNCTION_BLOCK MM VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := k; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK HH VAR m : MM(k := h1); n : MM(k := h1); END_VAR VAR_OUTPUT q : INT; mm : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; h1 : INT; END_VAR q := h1; mm := m.q; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK HD EXTENDS HH METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; h1 : INT; END_VAR END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; h : ARRAY[0..2] OF HH[(h1 := Nx()), (h1 := Nx()), (h1 := Nx())]; END_VAR
r[0] := cnt; r[1] := h[2].q; r[2] := h[0].mm;
END_PROGRAM
`,
    "3 3 1",
  ],
  [
    "two",
    () => [],
    `VAR_GLOBAL cnt : INT; END_VAR FUNCTION Nx : INT cnt := cnt + 1; Nx := cnt; END_FUNCTION FUNCTION_BLOCK MM VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := k; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK HH VAR m : MM(k := h1); n : MM(k := h1); END_VAR VAR_OUTPUT q : INT; mm : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; h1 : INT; END_VAR q := h1; mm := m.q; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK HD EXTENDS HH METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; h1 : INT; END_VAR END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; a, b : HH(h1 := Nx()); END_VAR
r[0] := cnt; r[1] := b.q; r[2] := b.mm;
END_PROGRAM
`,
    "2 2 2",
  ],
  [
    "derived init",
    () => [],
    `VAR_GLOBAL cnt : INT; END_VAR FUNCTION Nx : INT cnt := cnt + 1; Nx := cnt; END_FUNCTION FUNCTION_BLOCK MM VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := k; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK HH VAR m : MM(k := h1); n : MM(k := h1); END_VAR VAR_OUTPUT q : INT; mm : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; h1 : INT; END_VAR q := h1; mm := m.q; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK HD EXTENDS HH METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; h1 : INT; END_VAR END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; a : HD(h1 := Nx() + 4); END_VAR
r[0] := cnt; r[1] := a.q; r[2] := a.mm;
END_PROGRAM
`,
    "1 5 5",
  ],
  [
    "new",
    () => [],
    `VAR_GLOBAL cnt : INT; END_VAR FUNCTION Nx : INT cnt := cnt + 1; Nx := cnt; END_FUNCTION FUNCTION_BLOCK MM VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := k; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK HH VAR m : MM(k := h1); n : MM(k := h1); END_VAR VAR_OUTPUT q : INT; mm : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; h1 : INT; END_VAR q := h1; mm := m.q; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK HD EXTENDS HH METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; h1 : INT; END_VAR END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; p : POINTER TO HH; END_VAR
p := __NEW(HH(h1 := Nx())); r[0] := cnt; r[1] := p^.q; r[2] := p^.mm;
END_PROGRAM
`,
    "1 1 1",
  ],
  [
    "one sibling",
    () => [
      lib("LA", ST_28),
      ...group({ LB: ST_29, LC: ST_30 }, [lib("LA", ST_28)]),
    ],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT;  END_VAR
r[0] := FB(); r[1] := FC(); r[2] := FD();
END_PROGRAM
`,
    "692 471 471",
  ],
  [
    "two siblings",
    () => [
      lib("LA", ST_28),
      ...group({ LB: ST_29, LD: ST_31, LC: ST_30 }, [lib("LA", ST_28)]),
    ],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT;  END_VAR
r[0] := FB(); r[1] := FC(); r[2] := FD();
END_PROGRAM
`,
    "692 471 471",
  ],
  [
    "own q",
    () => [lib("LA", ST_28), ...group({ LB: ST_32 }, [lib("LA", ST_28)])],
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT;  END_VAR
r[0] := FB(); r[1] := FE();
END_PROGRAM
`,
    "692 471 0",
  ],
];

describe.skipIf(!hasGpp)("names declared twice (g++)", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-twice-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each(RUNS)("%s", (title, libraries, source, expected) => {
    const result = compile(source, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      libraries: libraries(),
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const count = expected.split(" ").length;
    const out = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: title.replace(/\W+/g, "_"),
      mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i].get();
  std::cout << std::endl;
}`,
    });
    expect(out.trim()).toBe(expected);
  });
});

describe("INTERNAL members of another library of the group", () => {
  const INTERNAL_USES: Array<[string, string]> = [
    ["call", ST_20],
    ["stmt", ST_21],
    ["prop", ST_22],
    ["ptr", ST_23],
    ["member", ST_24],
    ["chain", ST_25],
    ["derived", ST_26],
    ["super", ST_27],
  ];
  it.each(INTERNAL_USES)("warns of %s", (_title, source) => {
    const { errors, warnings } = compiledGroup({ LA: ST_18, LB: source });
    expect(errors).toEqual([]);
    const told = warnings.map((w) => w.message);
    expect(told.filter((m) => m.includes("INTERNAL"))).toEqual([
      expect.stringMatching(
        /^Cannot (call INTERNAL method 'MI'|access INTERNAL property 'Pr') of 'FI' from library 'LB': it is open to library 'LA' only\.$/i,
      ),
    ]);
  });
});

describe("refused names declared twice", () => {
  const LIBRARY =
    "TYPE SH : STRUCT a : INT := 4; END_STRUCT END_TYPE FUNCTION FA : INT VAR_INPUT x : SH; END_VAR FA := x.a; END_FUNCTION\n";
  const PROGRAM = (body: string): string =>
    `TYPE SH : STRUCT b : INT; END_STRUCT END_TYPE
PROGRAM Main VAR s : LA.SH; t : SH; END_VAR ${body} END_PROGRAM
`;
  const errorsOf = (
    source: string,
    libraries: StlibArchive[],
    options: { features?: string[]; dialect?: string } = {},
  ): string[] =>
    compile(source, { features: FEATURES, ...options, libraries }).errors.map(
      (e) => e.message,
    );

  it("tells the program's TYPE from the library's", () => {
    expect(errorsOf(PROGRAM("t := s;"), [lib("LA", LIBRARY)])).toEqual([
      "Cannot assign LA.SH to SH",
    ]);
  });

  it("needs library_namespaces", () => {
    const errors = errorsOf(PROGRAM(";"), [lib("LA", LIBRARY)], {
      features: [],
      dialect: "iec-3",
    });
    expect(errors[0]).toContain("needs the feature library_namespaces");
  });

  it("names a dependency that is not loaded", () => {
    const la = lib("LA", LIBRARY);
    const lb = lib(
      "LB",
      "FUNCTION FB3 : INT VAR s : LA.SH; END_VAR FB3 := s.a; END_FUNCTION\n",
      [la],
    );
    const source =
      "PROGRAM Main VAR r : INT; END_VAR r := FB3(); END_PROGRAM\n";
    expect(errorsOf(source, [lb])).toEqual([
      "Library 'LB', which this program uses, needs 'SH' of library 'LA', which is not loaded: load 'LA' too",
    ]);
    expect(errorsOf(source, [la, lb])).toEqual([]);
  });
});
