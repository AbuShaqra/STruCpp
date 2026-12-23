// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Forms that library declarations use: subranges and pointers to arrays as
 * element and result types, SIZEOF in array bounds, BIT in a UNION, type
 * names through two namespaces, FB_init of instances a STRUCT holds. Compiled
 * from sources and through library archives, built with g++ and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileResult } from "../../src/index.js";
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
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

interface Case {
  name: string;
  source: string;
  libraries?: Array<{ name: string; source: string; uses?: string[] }>;
  options?: { features?: string[]; dialect?: string };
  /** The first values of `r` after one cycle. */
  expected?: string;
  errors?: string[];
  warnings?: string[];
}

const LIBRARY_1 = `TYPE T : STRUCT a : BYTE; END_STRUCT;
END_TYPE
`;

const LIBRARY_2 = `TYPE T : STRUCT a : LREAL; END_STRUCT;
Q : STRUCT m : T; END_STRUCT;
TAR : ARRAY[0..1] OF T; AL : T; SX EXTENDS T : STRUCT z : BYTE; END_STRUCT;
END_TYPE
`;

const LIBRARY_3 = `TYPE EN : (e0, e1 := 7); SX : STRUCT a : LREAL; END_STRUCT;
END_TYPE
VAR_GLOBAL gx : INT := 6; ga : ARRAY[0..2] OF INT := [4,5,6]; g0 : INT; END_VAR
VAR_GLOBAL CONSTANT N : INT := 5; END_VAR
FUNCTION HF : INT VAR_INPUT i : INT; END_VAR
HF := i * 2; END_FUNCTION
FUNCTION_BLOCK FBI VAR PUBLIC o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR
o := k; gx := gx + 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBP VAR PUBLIC o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : POINTER TO INT; END_VAR
o := p^; END_METHOD
END_FUNCTION_BLOCK
TYPE S1 : STRUCT a : FBI(k := gx); b1 : FBI(k := gx); c1 : FBI(k := gx * 10); END_STRUCT;
S2 : STRUCT a : FBP(p := ADR(gx)); b1 : FBI(k := SIZEOF(SX)); c1 : FBI(k := e1); d1 : FBI(k := EN.e1); e : FBI(k := N + EN.e1); f1 : FBI(k := ga[1]); g1 : FBI(k := HF(3)); h1 : FBI(k := g0); END_STRUCT;
S3 : STRUCT a : FBI(k := N); b1 : FBI(k := HF(1)); END_STRUCT;
S4 : STRUCT q : ARRAY[0..1] OF S3; END_STRUCT;
END_TYPE
`;

const LIBRARY_4 = `FUNCTION_BLOCK FBI VAR PUBLIC o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR
o := k * 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR PUBLIC o : INT; END_VAR  END_FUNCTION_BLOCK
TYPE S1 : STRUCT a : FBI(k := 2); b1 : FBN; END_STRUCT;
ZZLA : STRUCT s : S1; END_STRUCT;
SN : STRUCT n : FBN; END_STRUCT;
END_TYPE
`;

const LIBRARY_5 = `FUNCTION_BLOCK FBI VAR PUBLIC o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR
o := k * 3; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR PUBLIC o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
o := 3; END_METHOD
END_FUNCTION_BLOCK
TYPE S1 : STRUCT a : FBI(k := 4); b1 : FBN; END_STRUCT;
ZZLB : STRUCT s : S1; END_STRUCT;
SN : STRUCT n : FBN; END_STRUCT;
END_TYPE
`;

const LIBRARY_6 = `FUNCTION FS : INT VAR_IN_OUT a : ARRAY[0..1] OF INT(0..3); END_VAR
a[0] := 2; FS := a[1]; END_FUNCTION
FUNCTION FP : INT VAR_IN_OUT a : ARRAY[0..1] OF POINTER TO ARRAY[0..1] OF INT; END_VAR
FP := a[0]^[1]; END_FUNCTION
FUNCTION FO : INT VAR_OUTPUT p : POINTER TO POINTER TO ARRAY[0..1] OF INT; q : POINTER TO ARRAY[0..1] OF INT(0..3); s : ARRAY[0..1] OF INT(0..3); END_VAR
s[1] := 3; FO := 1; END_FUNCTION
FUNCTION_BLOCK FBS VAR_IN_OUT a : ARRAY[0..1] OF INT(0..3); END_VAR
VAR_OUTPUT s : ARRAY[0..1] OF INT(0..3); END_VAR
METHOD PUBLIC M : INT VAR_IN_OUT b1 : ARRAY[0..1] OF INT(0..3); END_VAR
VAR_OUTPUT o : ARRAY[0..1] OF INT(0..3); END_VAR
o[1] := b1[1]; M := 4; END_METHOD
s[0] := a[0]; END_FUNCTION_BLOCK
`;

const LIBRARY_7 = `TYPE T_H : INT; TS : STRUCT a : LREAL; END_STRUCT;
TE : (e1 := 4, e2); END_TYPE
FUNCTION_BLOCK FB1 VAR PUBLIC o : INT := 3; END_VAR
END_FUNCTION_BLOCK
INTERFACE IB METHOD M : INT END_METHOD
END_INTERFACE
FUNCTION FF : INT FF := 6; END_FUNCTION
VAR_GLOBAL CONSTANT KK : INT := 7; END_VAR
`;

const LIBRARY_8 = `FUNCTION FA : INT FA := FF(); END_FUNCTION
`;

const LIBRARY_9 = `TYPE Q : STRUCT a : LREAL; END_STRUCT;
END_TYPE
`;

const CASES: Case[] = [
  {
    name: "subrange: elem",
    source: `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; b : ARRAY[1..2] OF UINT(1..5); i : INT; END_VAR
r[2] := b[2]; b[1] := 3; r[0] := b[1]; i := 2; b[i] := b[1] + 1; r[1] := b[2];
END_PROGRAM
`,
    expected: "3 4 1",
  },
  {
    name: "subrange: named",
    source: `VAR_GLOBAL CONSTANT X : INT := 3; Y : UINT := 5; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; b : ARRAY[1..X] OF UINT(1..Y); c : ARRAY[1..X] OF UINT(1..Y); END_VAR
b[3] := 3; c := b; r[0] := c[3];
END_PROGRAM
`,
    expected: "3",
  },
  {
    name: "subrange: struct type",
    source: `TYPE S1 : STRUCT a : ARRAY[0..1] OF INT(-3..3) := [1,2]; END_STRUCT;
TA : ARRAY[0..1] OF INT(-3..3); END_TYPE
FUNCTION_BLOCK FB1 VAR CONSTANT K : INT := 4; END_VAR
VAR_INPUT q : ARRAY[0..1] OF INT(0..K); END_VAR
VAR_OUTPUT o : INT; END_VAR o := q[1]; END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; s1 : S1; t : TA; f : FB1; END_VAR
r[0] := s1.a[1]; t := s1.a; r[1] := t[0]; f.q[1] := 4; f(); r[2] := f.o;
END_PROGRAM
`,
    expected: "2 1 4",
  },
  {
    name: "subrange: nested",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; b : ARRAY[0..1] OF ARRAY[0..1] OF INT(0..9); END_VAR
b[1][0] := 7; r[0] := b[1][0];
END_PROGRAM
`,
    expected: "7",
  },
  {
    name: "subrange: fn",
    source: `VAR_GLOBAL CONSTANT X : INT := 3; END_VAR
FUNCTION F : UINT(0..3) F := 2; END_FUNCTION
FUNCTION G : UINT(0..X) VAR_INPUT a : UINT(0..3); END_VAR
G := a; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT;  END_VAR
r[0] := F(); r[1] := G(3) + F();
END_PROGRAM
`,
    expected: "2 5",
  },
  {
    name: "subrange: method prop",
    source: `INTERFACE I1 METHOD M : UINT(0..3) END_METHOD
PROPERTY V : INT(0..9) GET END_GET SET END_SET END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK A IMPLEMENTS I1 VAR x : INT; END_VAR
METHOD PUBLIC M : UINT(0..3) M := 3; END_METHOD
PROPERTY PUBLIC V : INT(0..9) GET V := x; END_GET SET x := V; END_SET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a1 : A; i : I1; END_VAR
i := a1; i.V := 5; r[0] := i.V; r[1] := i.M() + a1.V;
END_PROGRAM
`,
    expected: "5 8",
  },
  {
    name: "subrange: lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FBL; q : ARRAY[1..3] OF UINT(1..3); END_VAR
q[2] := 3; f(q := q); r[0] := f.o; r[1] := FL();
END_PROGRAM
`,
    libraries: [
      {
        name: "LibB",
        source: `TYPE T_H : DINT; END_TYPE
VAR_GLOBAL CONSTANT GX : INT := 3; END_VAR
FUNCTION_BLOCK FBL VAR_INPUT q : ARRAY[1..GX] OF UINT(1..GX) := [1,2,3]; END_VAR
VAR_OUTPUT o : INT; END_VAR o := q[2]; END_FUNCTION_BLOCK
FUNCTION FL : UINT(0..3) FL := 2; END_FUNCTION
`,
      },
    ],
    expected: "3 2",
  },
  {
    name: "subrange: off iec3",
    source: `FUNCTION F : UINT(0..3) F := 2; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; b : ARRAY[1..2] OF UINT(1..5); END_VAR
;
END_PROGRAM
`,
    options: { features: [], dialect: "iec-3" },
    errors: [
      "UINT(1..5) as the element of an ARRAY or as a result is not IEC 61131-3 Ed. 3: it is a type name; declare it as a TYPE",
      "UINT(0..3) as the element of an ARRAY or as a result is not IEC 61131-3 Ed. 3: it is a type name; declare it as a TYPE",
    ],
  },
  {
    name: "subrange: off default",
    source: `FUNCTION F : UINT(0..3) F := 2; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; b : ARRAY[1..2] OF UINT(1..5); END_VAR
;
END_PROGRAM
`,
    options: { features: [] },
    errors: [
      "UINT(1..5) as the element of an ARRAY or as a result needs the feature inline_subranges",
      "UINT(0..3) as the element of an ARRAY or as a result needs the feature inline_subranges",
    ],
  },
  {
    name: "three-part name: three",
    source: `FUNCTION FF : LibA.LibB.T_H FF := 6; END_FUNCTION
TYPE TT : LibA.LibB.T_H; SS : STRUCT m : LibA.LibB.T_H; END_STRUCT
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; h : LibA.LibB.T_H; a : ARRAY[0..1] OF LibA.LibB.T_H; p : POINTER TO LibA.LibB.T_H; f : LibA.LibB.FB1; t : TT; s1 : SS; END_VAR
h := 4; a[1] := h + 1; p := ADR(h); r[0] := p^; r[1] := a[1]; r[2] := FF(); r[3] := f.o; t := 1; s1.m := 2; r[4] := t + s1.m;
END_PROGRAM
`,
    libraries: [
      {
        name: "LibB",
        source: `TYPE T_H : DINT; END_TYPE
TYPE E1 : (ea, eb := 4); END_TYPE
FUNCTION_BLOCK FB1 VAR_OUTPUT o : INT := 5; END_VAR
END_FUNCTION_BLOCK
`,
      },
      {
        name: "LibX",
        source: `TYPE T_Z : DINT; END_TYPE
`,
      },
      {
        name: "LibA",
        source: `TYPE T_G : LibB.T_H; END_TYPE
`,
        uses: ["LibB"],
      },
    ],
    expected: "4 5 6 5 3",
  },
  {
    name: "three-part name: no dep",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; h : LibX.LibB.T_H; END_VAR
;
END_PROGRAM
`,
    libraries: [
      {
        name: "LibB",
        source: `TYPE T_H : DINT; END_TYPE
TYPE E1 : (ea, eb := 4); END_TYPE
FUNCTION_BLOCK FB1 VAR_OUTPUT o : INT := 5; END_VAR
END_FUNCTION_BLOCK
`,
      },
      {
        name: "LibX",
        source: `TYPE T_Z : DINT; END_TYPE
`,
      },
      {
        name: "LibA",
        source: `TYPE T_G : LibB.T_H; END_TYPE
`,
        uses: ["LibB"],
      },
    ],
    warnings: [
      "Library LibX (namespace 'LibX') references no library with the namespace 'LIBB'",
    ],
  },
  {
    name: "three-part name: no lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; h : LibQ.LibB.T_H; END_VAR
;
END_PROGRAM
`,
    libraries: [
      {
        name: "LibB",
        source: `TYPE T_H : DINT; END_TYPE
TYPE E1 : (ea, eb := 4); END_TYPE
FUNCTION_BLOCK FB1 VAR_OUTPUT o : INT := 5; END_VAR
END_FUNCTION_BLOCK
`,
      },
      {
        name: "LibX",
        source: `TYPE T_Z : DINT; END_TYPE
`,
      },
      {
        name: "LibA",
        source: `TYPE T_G : LibB.T_H; END_TYPE
`,
        uses: ["LibB"],
      },
    ],
    errors: ["No library has the namespace 'LIBQ'"],
  },
  {
    name: "three-part name: unknown",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; h : LibA.LibB.T_Q; END_VAR
;
END_PROGRAM
`,
    libraries: [
      {
        name: "LibB",
        source: `TYPE T_H : DINT; END_TYPE
TYPE E1 : (ea, eb := 4); END_TYPE
FUNCTION_BLOCK FB1 VAR_OUTPUT o : INT := 5; END_VAR
END_FUNCTION_BLOCK
`,
      },
      {
        name: "LibX",
        source: `TYPE T_Z : DINT; END_TYPE
`,
      },
      {
        name: "LibA",
        source: `TYPE T_G : LibB.T_H; END_TYPE
`,
        uses: ["LibB"],
      },
    ],
    errors: ["Library LibB (namespace 'LibB') declares no 'T_Q'"],
  },
  {
    name: "three-part name: in lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FBC; END_VAR
f(h := 3); r[0] := f.o;
END_PROGRAM
`,
    libraries: [
      {
        name: "LibB",
        source: `TYPE T_H : DINT; END_TYPE
TYPE E1 : (ea, eb := 4); END_TYPE
FUNCTION_BLOCK FB1 VAR_OUTPUT o : INT := 5; END_VAR
END_FUNCTION_BLOCK
`,
      },
      {
        name: "LibA",
        source: `TYPE T_G : LibB.T_H; END_TYPE
`,
        uses: ["LibB"],
      },
      {
        name: "LibC",
        source: `FUNCTION_BLOCK FBC VAR_INPUT h : LibA.LibB.T_H; END_VAR
VAR_OUTPUT o : DINT; END_VAR o := h; END_FUNCTION_BLOCK
`,
        uses: ["LibB", "LibA"],
      },
    ],
    expected: "3",
  },
  {
    name: "three-part name: off",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; h : LibA.LibB.T_H; END_VAR
;
END_PROGRAM
`,
    libraries: [
      {
        name: "LibB",
        source: `TYPE T_H : DINT; END_TYPE
TYPE E1 : (ea, eb := 4); END_TYPE
FUNCTION_BLOCK FB1 VAR_OUTPUT o : INT := 5; END_VAR
END_FUNCTION_BLOCK
`,
      },
      {
        name: "LibA",
        source: `TYPE T_G : LibB.T_H; END_TYPE
`,
        uses: ["LibB"],
      },
    ],
    options: { features: [] },
    errors: [
      "Qualifying 'T_H' by the namespace of library LibB needs the feature library_namespaces",
    ],
  },
  {
    name: "SIZEOF bound: sizes",
    source: `TYPE E1 : (ea, eb); E2 : (ec, ed) DWORD; SR : INT(0..5); AL : ST_A; ST_A : STRUCT a : BYTE; d : DINT; c1 : BYTE; END_STRUCT;
ST_B : STRUCT a : BIT; b1 : BIT; c1 : BYTE; w : WORD; z : BIT; END_STRUCT;
ST_C EXTENDS ST_A : STRUCT e : BYTE; f : LREAL; g : BYTE; END_STRUCT;
ST_D : STRUCT n1 : STRING; n2 : STRING(5); n3 : WSTRING(3); t0 : TIME; l0 : LTIME; e : E1; e2 : E2; s0 : SR; p : POINTER TO ST_A; END_STRUCT;
ST_E : STRUCT a : BYTE; m : ARRAY[0..2] OF ST_A; q : ARRAY[1..N, 0..1] OF INT; x, y : BYTE; u : U1; k : INT(0..9); END_STRUCT;
U1 : UNION a : ARRAY[0..4] OF BYTE; d : DINT; END_UNION;
AR : ARRAY[0..N] OF ST_B; ST_F EXTENDS ST_B : STRUCT h : BIT; i : BIT; END_STRUCT;
ST_G : STRUCT v : XINT; b2 : BOOL; dd : DATE; r1 : REAL; ch : ARRAY[0..1] OF POINTER TO INT; ss : ARRAY[0..1] OF STRING(N); END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT N : INT := 3; K : UDINT := SIZEOF(ST_A) + 1; END_VAR
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a0 : ARRAY[1..SIZEOF(DINT)] OF BYTE; a1 : ARRAY[1..SIZEOF(LREAL)] OF BYTE; a2 : ARRAY[1..SIZEOF(TIME)] OF BYTE; a3 : ARRAY[1..SIZEOF(LTIME)] OF BYTE; a4 : ARRAY[1..SIZEOF(BOOL)] OF BYTE; a5 : ARRAY[1..SIZEOF(E1)] OF BYTE; a6 : ARRAY[1..SIZEOF(E2)] OF BYTE; a7 : ARRAY[1..SIZEOF(SR)] OF BYTE; a8 : ARRAY[1..SIZEOF(AL)] OF BYTE; a9 : ARRAY[1..SIZEOF(ST_A)] OF BYTE; a10 : ARRAY[1..SIZEOF(ST_B)] OF BYTE; a11 : ARRAY[1..SIZEOF(ST_C)] OF BYTE; a12 : ARRAY[1..SIZEOF(ST_D)] OF BYTE; a13 : ARRAY[1..SIZEOF(ST_E)] OF BYTE; a14 : ARRAY[1..SIZEOF(ST_F)] OF BYTE; a15 : ARRAY[1..SIZEOF(ST_G)] OF BYTE; a16 : ARRAY[1..SIZEOF(U1)] OF BYTE; a17 : ARRAY[1..SIZEOF(AR)] OF BYTE; a18 : ARRAY[1..SIZEOF(STRING)] OF BYTE; a19 : ARRAY[1..SIZEOF(XINT)] OF BYTE; END_VAR
IF UPPER_BOUND(a0,1) <> SIZEOF(DINT) OR SIZEOF(a0) <> SIZEOF(DINT) THEN r[0] := r[0] * 100 + 0 + 1; END_IF r[1] := r[1] + SIZEOF(DINT);
IF UPPER_BOUND(a1,1) <> SIZEOF(LREAL) OR SIZEOF(a1) <> SIZEOF(LREAL) THEN r[0] := r[0] * 100 + 1 + 1; END_IF r[1] := r[1] + SIZEOF(LREAL);
IF UPPER_BOUND(a2,1) <> SIZEOF(TIME) OR SIZEOF(a2) <> SIZEOF(TIME) THEN r[0] := r[0] * 100 + 2 + 1; END_IF r[1] := r[1] + SIZEOF(TIME);
IF UPPER_BOUND(a3,1) <> SIZEOF(LTIME) OR SIZEOF(a3) <> SIZEOF(LTIME) THEN r[0] := r[0] * 100 + 3 + 1; END_IF r[1] := r[1] + SIZEOF(LTIME);
IF UPPER_BOUND(a4,1) <> SIZEOF(BOOL) OR SIZEOF(a4) <> SIZEOF(BOOL) THEN r[0] := r[0] * 100 + 4 + 1; END_IF r[1] := r[1] + SIZEOF(BOOL);
IF UPPER_BOUND(a5,1) <> SIZEOF(E1) OR SIZEOF(a5) <> SIZEOF(E1) THEN r[0] := r[0] * 100 + 5 + 1; END_IF r[1] := r[1] + SIZEOF(E1);
IF UPPER_BOUND(a6,1) <> SIZEOF(E2) OR SIZEOF(a6) <> SIZEOF(E2) THEN r[0] := r[0] * 100 + 6 + 1; END_IF r[1] := r[1] + SIZEOF(E2);
IF UPPER_BOUND(a7,1) <> SIZEOF(SR) OR SIZEOF(a7) <> SIZEOF(SR) THEN r[0] := r[0] * 100 + 7 + 1; END_IF r[1] := r[1] + SIZEOF(SR);
IF UPPER_BOUND(a8,1) <> SIZEOF(AL) OR SIZEOF(a8) <> SIZEOF(AL) THEN r[0] := r[0] * 100 + 8 + 1; END_IF r[1] := r[1] + SIZEOF(AL);
IF UPPER_BOUND(a9,1) <> SIZEOF(ST_A) OR SIZEOF(a9) <> SIZEOF(ST_A) THEN r[0] := r[0] * 100 + 9 + 1; END_IF r[1] := r[1] + SIZEOF(ST_A);
IF UPPER_BOUND(a10,1) <> SIZEOF(ST_B) OR SIZEOF(a10) <> SIZEOF(ST_B) THEN r[0] := r[0] * 100 + 10 + 1; END_IF r[1] := r[1] + SIZEOF(ST_B);
IF UPPER_BOUND(a11,1) <> SIZEOF(ST_C) OR SIZEOF(a11) <> SIZEOF(ST_C) THEN r[0] := r[0] * 100 + 11 + 1; END_IF r[1] := r[1] + SIZEOF(ST_C);
IF UPPER_BOUND(a12,1) <> SIZEOF(ST_D) OR SIZEOF(a12) <> SIZEOF(ST_D) THEN r[0] := r[0] * 100 + 12 + 1; END_IF r[1] := r[1] + SIZEOF(ST_D);
IF UPPER_BOUND(a13,1) <> SIZEOF(ST_E) OR SIZEOF(a13) <> SIZEOF(ST_E) THEN r[0] := r[0] * 100 + 13 + 1; END_IF r[1] := r[1] + SIZEOF(ST_E);
IF UPPER_BOUND(a14,1) <> SIZEOF(ST_F) OR SIZEOF(a14) <> SIZEOF(ST_F) THEN r[0] := r[0] * 100 + 14 + 1; END_IF r[1] := r[1] + SIZEOF(ST_F);
IF UPPER_BOUND(a15,1) <> SIZEOF(ST_G) OR SIZEOF(a15) <> SIZEOF(ST_G) THEN r[0] := r[0] * 100 + 15 + 1; END_IF r[1] := r[1] + SIZEOF(ST_G);
IF UPPER_BOUND(a16,1) <> SIZEOF(U1) OR SIZEOF(a16) <> SIZEOF(U1) THEN r[0] := r[0] * 100 + 16 + 1; END_IF r[1] := r[1] + SIZEOF(U1);
IF UPPER_BOUND(a17,1) <> SIZEOF(AR) OR SIZEOF(a17) <> SIZEOF(AR) THEN r[0] := r[0] * 100 + 17 + 1; END_IF r[1] := r[1] + SIZEOF(AR);
IF UPPER_BOUND(a18,1) <> SIZEOF(STRING) OR SIZEOF(a18) <> SIZEOF(STRING) THEN r[0] := r[0] * 100 + 18 + 1; END_IF r[1] := r[1] + SIZEOF(STRING);
IF UPPER_BOUND(a19,1) <> SIZEOF(XINT) OR SIZEOF(a19) <> SIZEOF(XINT) THEN r[0] := r[0] * 100 + 19 + 1; END_IF r[1] := r[1] + SIZEOF(XINT);
END_PROGRAM
`,
    expected: "0",
  },
  {
    name: "SIZEOF bound: uses",
    source: `TYPE E1 : (ea, eb); E2 : (ec, ed) DWORD; SR : INT(0..5); AL : ST_A; ST_A : STRUCT a : BYTE; d : DINT; c1 : BYTE; END_STRUCT;
ST_B : STRUCT a : BIT; b1 : BIT; c1 : BYTE; w : WORD; z : BIT; END_STRUCT;
ST_C EXTENDS ST_A : STRUCT e : BYTE; f : LREAL; g : BYTE; END_STRUCT;
ST_D : STRUCT n1 : STRING; n2 : STRING(5); n3 : WSTRING(3); t0 : TIME; l0 : LTIME; e : E1; e2 : E2; s0 : SR; p : POINTER TO ST_A; END_STRUCT;
ST_E : STRUCT a : BYTE; m : ARRAY[0..2] OF ST_A; q : ARRAY[1..N, 0..1] OF INT; x, y : BYTE; u : U1; k : INT(0..9); END_STRUCT;
U1 : UNION a : ARRAY[0..4] OF BYTE; d : DINT; END_UNION;
AR : ARRAY[0..N] OF ST_B; ST_F EXTENDS ST_B : STRUCT h : BIT; i : BIT; END_STRUCT;
ST_G : STRUCT v : XINT; b2 : BOOL; dd : DATE; r1 : REAL; ch : ARRAY[0..1] OF POINTER TO INT; ss : ARRAY[0..1] OF STRING(N); END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT N : INT := 3; K : UDINT := SIZEOF(ST_A) + 1; END_VAR
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; b : ARRAY[0..(4 * SIZEOF(ST_A))] OF BYTE; c : ARRAY[0..K] OF BYTE; d : UINT(0..SIZEOF(ST_A)); e : ARRAY[0..XSIZEOF(ST_B)] OF BYTE; END_VAR
r[0] := SIZEOF(b); r[1] := SIZEOF(c); d := 3; r[2] := SIZEOF(e);
END_PROGRAM
`,
    expected: "49 14 7",
  },
  {
    name: "SIZEOF bound: self",
    source: `TYPE S : STRUCT a : ARRAY[0..SIZEOF(S)] OF BYTE; END_STRUCT
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : S; END_VAR
;
END_PROGRAM
`,
    errors: [
      "The bounds of an ARRAY must be integer constants: the size of SIZEOF(S) is not known here",
    ],
  },
  {
    name: "SIZEOF bound: var",
    source: `TYPE E1 : (ea, eb); E2 : (ec, ed) DWORD; SR : INT(0..5); AL : ST_A; ST_A : STRUCT a : BYTE; d : DINT; c1 : BYTE; END_STRUCT;
ST_B : STRUCT a : BIT; b1 : BIT; c1 : BYTE; w : WORD; z : BIT; END_STRUCT;
ST_C EXTENDS ST_A : STRUCT e : BYTE; f : LREAL; g : BYTE; END_STRUCT;
ST_D : STRUCT n1 : STRING; n2 : STRING(5); n3 : WSTRING(3); t0 : TIME; l0 : LTIME; e : E1; e2 : E2; s0 : SR; p : POINTER TO ST_A; END_STRUCT;
ST_E : STRUCT a : BYTE; m : ARRAY[0..2] OF ST_A; q : ARRAY[1..N, 0..1] OF INT; x, y : BYTE; u : U1; k : INT(0..9); END_STRUCT;
U1 : UNION a : ARRAY[0..4] OF BYTE; d : DINT; END_UNION;
AR : ARRAY[0..N] OF ST_B; ST_F EXTENDS ST_B : STRUCT h : BIT; i : BIT; END_STRUCT;
ST_G : STRUCT v : XINT; b2 : BOOL; dd : DATE; r1 : REAL; ch : ARRAY[0..1] OF POINTER TO INT; ss : ARRAY[0..1] OF STRING(N); END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT N : INT := 3; K : UDINT := SIZEOF(ST_A) + 1; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ST_A; a : ARRAY[0..SIZEOF(x)] OF BYTE; END_VAR
;
END_PROGRAM
`,
    errors: [
      "The bounds of an ARRAY must be integer constants: the size of SIZEOF(X) is not known here",
    ],
  },
  {
    name: "SIZEOF bound: fb",
    source: `FUNCTION_BLOCK FBQ VAR a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..SIZEOF(FBQ)] OF BYTE; END_VAR
;
END_PROGRAM
`,
    errors: [
      "The bounds of an ARRAY must be integer constants: the size of SIZEOF(FBQ) is not known here",
    ],
  },
  {
    name: "SIZEOF bound: lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a0 : ARRAY[1..SIZEOF(ST_L)] OF BYTE; a1 : ARRAY[1..SIZEOF(ST_M)] OF BYTE; a2 : ARRAY[1..SIZEOF(LA.EL)] OF BYTE; a3 : ARRAY[1..SIZEOF(AA)] OF BYTE; a4 : ARRAY[1..SIZEOF(PA)] OF BYTE; a5 : ARRAY[1..SIZEOF(BL)] OF BYTE; END_VAR
IF SIZEOF(a0) <> SIZEOF(ST_L) THEN r[0] := r[0] * 100 + 0 + 1; END_IF
IF SIZEOF(a1) <> SIZEOF(ST_M) THEN r[0] := r[0] * 100 + 1 + 1; END_IF
IF SIZEOF(a2) <> SIZEOF(EL) THEN r[0] := r[0] * 100 + 2 + 1; END_IF
IF SIZEOF(a3) <> SIZEOF(AA) THEN r[0] := r[0] * 100 + 3 + 1; END_IF
IF SIZEOF(a4) <> SIZEOF(PA) THEN r[0] := r[0] * 100 + 4 + 1; END_IF
IF SIZEOF(a5) <> SIZEOF(BL) THEN r[0] := r[0] * 100 + 5 + 1; END_IF
END_PROGRAM
`,
    libraries: [
      {
        name: "LA",
        source: `TYPE ST_L : STRUCT a : BYTE; s0 : STRING; b1 : BIT; m : ARRAY[0..2] OF DINT; p : POINTER TO INT; END_STRUCT;
ST_M EXTENDS ST_L : STRUCT z : BYTE; END_STRUCT;
EL : (x1, x2) BYTE; AA : ARRAY[0..2] OF ST_L; PA : POINTER TO INT; BL : UNION q : BYTE; w : LREAL; END_UNION;
END_TYPE
`,
      },
    ],
    expected: "0",
  },
  {
    name: "SIZEOF bound: off iec3",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..SIZEOF(INT)] OF BYTE; END_VAR
;
END_PROGRAM
`,
    options: { features: [], dialect: "iec-3" },
    errors: [
      "The bounds of an ARRAY must be integer constants: SIZEOF(INT) in a constant expression needs the feature sizeof_bounds",
    ],
  },
  {
    name: "SIZEOF bound: off default",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..SIZEOF(INT)] OF BYTE; END_VAR
;
END_PROGRAM
`,
    options: { features: [] },
    errors: [
      "The bounds of an ARRAY must be integer constants: SIZEOF(INT) in a constant expression needs the feature sizeof_bounds",
    ],
  },
  {
    name: "UNION BIT: union bit",
    source: `TYPE U1 : UNION b : BIT; n : BYTE; END_UNION;
U2 : UNION b0, b1 : BIT; w : WORD; s0 : SB; END_UNION;
SB : STRUCT a : BIT; c : BIT; END_STRUCT;
SU : STRUCT u : U1; z : BIT; END_STRUCT;
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..6] OF DINT; u : U1; v : U2; x : SU; b : BOOL; a : ARRAY[0..SIZEOF(U2)] OF BYTE; END_VAR
u.n := 1; r[0] := BOOL_TO_INT(u.b); u.b := FALSE; r[1] := u.n; v.b1 := TRUE; r[2] := v.w; r[3] := BOOL_TO_INT(v.b0); x.u.b := TRUE; x.z := TRUE; r[4] := x.u.n; r[5] := SIZEOF(u) + SIZEOF(v) * 10 + SIZEOF(x) * 100; r[6] := BOOL_TO_INT(v.s0.a) + SIZEOF(a) * 10;
END_PROGRAM
`,
    expected: "1 0 1 1 1 221 31",
  },
  {
    name: "UNION BIT: lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; u : U1; v : U2; END_VAR
u.b := TRUE; r[0] := u.n; v.w := 1; r[1] := BOOL_TO_INT(v.b1);
END_PROGRAM
`,
    libraries: [
      {
        name: "LA",
        source: `TYPE U1 : UNION b : BIT; n : BYTE; END_UNION;
U2 : UNION b0, b1 : BIT; w : WORD; s0 : SB; END_UNION;
SB : STRUCT a : BIT; c : BIT; END_STRUCT;
SU : STRUCT u : U1; z : BIT; END_STRUCT;
END_TYPE
`,
      },
    ],
    expected: "1 1",
  },
  {
    name: "UNION BIT: off",
    source: `TYPE U1 : UNION b : BIT; n : BYTE; END_UNION;
U2 : UNION b0, b1 : BIT; w : WORD; s0 : SB; END_UNION;
SB : STRUCT a : BIT; c : BIT; END_STRUCT;
SU : STRUCT u : U1; z : BIT; END_STRUCT;
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; u : U1; END_VAR
;
END_PROGRAM
`,
    options: { features: ["union"] },
    errors: [
      "BIT as a UNION member needs the feature bit_type",
      "BIT as a STRUCT member needs the feature bit_type",
    ],
  },
  {
    name: "array result: pp",
    source: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; z : ARRAY[0..1] OF INT := [4,5]; q : POINTER TO ARRAY[0..1] OF INT; a : POINTER TO POINTER TO ARRAY[0..1] OF INT; END_VAR
q := ADR(z); a := ADR(q); r[0] := a^^[1]; a^^[0] := 9; r[1] := z[0];
END_PROGRAM
`,
    expected: "5 9",
  },
  {
    name: "array result: ppp local const",
    source: `FUNCTION_BLOCK F1 VAR CONSTANT K : INT := 1; END_VAR
VAR z : ARRAY[0..K] OF INT := [4,5]; q : POINTER TO ARRAY[0..K] OF INT; a : POINTER TO POINTER TO ARRAY[0..K] OF INT; END_VAR
VAR_OUTPUT o : INT; END_VAR q := ADR(z); a := ADR(q); o := a^^[1]; END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : F1; END_VAR
f(); r[0] := f.o;
END_PROGRAM
`,
    expected: "5",
  },
  {
    name: "array result: result ptr",
    source: `VAR_GLOBAL z : ARRAY[0..1] OF INT := [4,5]; END_VAR
FUNCTION F : POINTER TO ARRAY[0..1] OF INT F := ADR(z); END_FUNCTION
TYPE TA : ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; q : POINTER TO ARRAY[0..1] OF INT; t : POINTER TO TA; END_VAR
q := F(); r[0] := q^[1]; t := F(); r[1] := t^[0]; r[2] := F()^[1]; IF F() = q THEN r[3] := 1; END_IF
END_PROGRAM
`,
    expected: "5 4 5 1",
  },
  {
    name: "array result: result ref",
    source: `VAR_GLOBAL z : ARRAY[0..1] OF INT := [4,5]; END_VAR
FUNCTION F : REFERENCE TO ARRAY[0..1] OF INT F REF= z; END_FUNCTION
FUNCTION_BLOCK FB1 METHOD PUBLIC M : REFERENCE TO ARRAY[0..1] OF INT M REF= z; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; q : REFERENCE TO ARRAY[0..1] OF INT; c : ARRAY[0..1] OF INT; fi : FB1; END_VAR
q REF= F(); r[0] := q[1]; c := F(); r[1] := c[0]; q[0] := 7; r[2] := z[0]; q REF= fi.M(); r[3] := q[0]; r[4] := F()[1];
END_PROGRAM
`,
    expected: "5 4 7 7 5",
  },
  {
    name: "array result: prop arr",
    source: `VAR_GLOBAL CONSTANT N : INT := 1; END_VAR
INTERFACE I1 PROPERTY Q : ARRAY[0..1] OF INT GET END_GET SET END_SET END_PROPERTY
PROPERTY QN : ARRAY[0..N] OF INT GET END_GET END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB1 IMPLEMENTS I1 VAR z : ARRAY[0..1] OF INT := [4,5]; END_VAR
PROPERTY PUBLIC Q : ARRAY[0..1] OF INT GET Q := z; END_GET SET z := Q; END_SET END_PROPERTY
PROPERTY PUBLIC QN : ARRAY[0..N] OF INT GET QN := z; END_GET END_PROPERTY
PROPERTY PUBLIC PT : POINTER TO ARRAY[0..1] OF INT GET PT := ADR(z); END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; f : FB1; z : ARRAY[0..1] OF INT; i : I1; END_VAR
z := f.Q; z[0] := 9; f.Q := z; r[0] := f.Q[0]; i := f; z := i.Q; r[1] := z[1]; r[2] := f.PT^[1]; z[1] := 8; i.Q := z; z := i.QN; r[3] := z[1];
END_PROGRAM
`,
    expected: "9 5 5 8",
  },
  {
    name: "array result: elem ptr",
    source: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; z : ARRAY[0..1] OF INT := [4,5]; a : ARRAY[0..1] OF POINTER TO ARRAY[0..1] OF INT; b : ARRAY[0..1] OF ARRAY[0..1] OF POINTER TO ARRAY[0..1] OF INT; END_VAR
a[1] := ADR(z); r[0] := a[1]^[1]; b[1][0] := a[1]; r[1] := b[1][0]^[0];
END_PROGRAM
`,
    expected: "5 4",
  },
  {
    name: "array result: types",
    source: `TYPE S1 : STRUCT p : POINTER TO POINTER TO ARRAY[0..1] OF INT; END_STRUCT;
PP : POINTER TO POINTER TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; z : ARRAY[0..1] OF INT := [4,5]; q : POINTER TO ARRAY[0..1] OF INT; s1 : S1; p : PP; END_VAR
q := ADR(z); s1.p := ADR(q); p := s1.p; r[0] := s1.p^^[1]; r[1] := p^^[0];
END_PROGRAM
`,
    expected: "5 4",
  },
  {
    name: "array result: named sub iface",
    source: `VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
INTERFACE I1 METHOD M : UINT(0..N) END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB1 IMPLEMENTS I1 METHOD PUBLIC M : UINT(0..N) M := 2; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FB1; i : I1; END_VAR
i := f; r[0] := i.M();
END_PROGRAM
`,
    expected: "2",
  },
  {
    name: "array reference: a library's types",
    source: `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; e : REFERENCE TO ARRAY[0..1] OF INT; t : REFERENCE TO TA; w : REFERENCE TO ARRAY[0..1] OF STRING(5); END_VAR
e REF= FA(); r[0] := e[1]; e REF= zb; r[1] := e[1]; t REF= FR(); r[2] := t[1]; w REF= FS(); r[3] := LEN(w[1]);
END_PROGRAM
`,
    libraries: [
      {
        name: "LA",
        source: `TYPE TA : ARRAY[0..1] OF INT; END_TYPE
TYPE TB : TA; END_TYPE
VAR_GLOBAL z : ARRAY[0..1] OF INT := [4,5]; za : TA := [6,7]; zb : TB := [8,9]; s : ARRAY[0..1] OF STRING(5) := ['a','bc']; END_VAR
FUNCTION FA : REFERENCE TO TA FA REF= za; END_FUNCTION
FUNCTION FR : REFERENCE TO ARRAY[0..1] OF INT FR REF= z; END_FUNCTION
FUNCTION FS : REFERENCE TO ARRAY[0..1] OF STRING(5) FS REF= s; END_FUNCTION
`,
      },
    ],
    expected: "7 9 5 2",
  },
  {
    name: "array result: lib",
    source: `FUNCTION_BLOCK FB2 IMPLEMENTS IL PROPERTY PUBLIC Q : ARRAY[0..1] OF INT GET Q[1] := 6; END_GET END_PROPERTY
METHOD PUBLIC M : UINT(0..3) M := 2; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; q : POINTER TO ARRAY[0..1] OF INT; f : FBL; g : FB2; i : IL; c : ARRAY[0..1] OF INT; e : REFERENCE TO ARRAY[0..1] OF INT; END_VAR
q := FL(); r[0] := q^[1]; c := f.Q; r[1] := c[0]; i := g; c := i.Q; r[2] := c[1]; r[3] := i.M(); e REF= FR(); r[4] := e[0]; IF FP() = 0 THEN r[5] := 1; END_IF
END_PROGRAM
`,
    libraries: [
      {
        name: "LA",
        source: `INTERFACE IL PROPERTY Q : ARRAY[0..1] OF INT GET END_GET END_PROPERTY
METHOD M : UINT(0..3) END_METHOD
END_INTERFACE
VAR_GLOBAL z : ARRAY[0..1] OF INT := [4,5]; END_VAR
FUNCTION FL : POINTER TO ARRAY[0..1] OF INT FL := ADR(z); END_FUNCTION
FUNCTION FP : POINTER TO POINTER TO ARRAY[0..1] OF INT FP := 0; END_FUNCTION
FUNCTION FR : REFERENCE TO ARRAY[0..1] OF INT FR REF= z; END_FUNCTION
FUNCTION_BLOCK FBL PROPERTY PUBLIC Q : ARRAY[0..1] OF INT GET Q := z; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`,
      },
    ],
    expected: "5 4 6 2 4 1",
  },
  {
    name: "array result: off iec3",
    source: `FUNCTION_BLOCK FB1 PROPERTY PUBLIC Q : ARRAY[0..1] OF INT GET Q[0] := 1; END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : POINTER TO POINTER TO ARRAY[0..1] OF INT; END_VAR
;
END_PROGRAM
`,
    options: { features: [], dialect: "iec-3" },
    errors: [
      "POINTER TO needs the feature pointer_to",
      "PROPERTY 'Q' has an inline ARRAY result type, which IEC 61131-3 does not allow: declare an ARRAY type and return that",
      "PROPERTY in a FUNCTION_BLOCK needs the feature fb_property",
    ],
  },
  {
    name: "result levels: levels",
    source: `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; p : POINTER TO POINTER TO ST; q : POINTER TO ST; fx : FBX; END_VAR
p := F(); r[0] := p^^.a; q := p^; r[1] := q^.a; r[2] := F1()^.a; p := fx.M(); r[3] := p^^.a; p := fx.P1; r[4] := p^^.a;
END_PROGRAM
`,
    libraries: [
      {
        name: "LC",
        source: `TYPE ST : STRUCT a : INT; END_STRUCT
END_TYPE
VAR_GLOBAL g : ST := (a := 4); pg : POINTER TO ST; END_VAR
FUNCTION F : POINTER TO POINTER TO ST pg := ADR(g); F := ADR(pg); END_FUNCTION
FUNCTION F1 : POINTER TO ST F1 := ADR(g); END_FUNCTION
FUNCTION_BLOCK FBX VAR x : INT; END_VAR
METHOD PUBLIC M : POINTER TO POINTER TO ST M := F(); END_METHOD
PROPERTY PUBLIC P1 : POINTER TO POINTER TO ST GET P1 := F(); END_GET END_PROPERTY
END_FUNCTION_BLOCK
`,
      },
    ],
    expected: "4 4 4 4 4",
  },
  {
    name: "FB_init in a STRUCT: args struct",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
TYPE ST_H : STRUCT h : FBI(k := 4); END_STRUCT
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s1 : ST_H; END_VAR
s1.h(); r[0] := s1.h.o;
END_PROGRAM
`,
    expected: "4",
  },
  {
    name: "FB_init in a STRUCT: args fb",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBO VAR h : FBI(k := 4); END_VAR
VAR_OUTPUT o : INT; END_VAR h(); o := h.o; END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s1 : FBO; END_VAR
s1(); r[0] := s1.o;
END_PROGRAM
`,
    expected: "4",
  },
  {
    name: "FB_init in a STRUCT: arr struct",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
TYPE ST_H : STRUCT h : ARRAY[0..1] OF FBN; END_STRUCT
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s1 : ARRAY[0..1] OF ST_H; END_VAR
s1[1].h[1](); r[0] := s1[1].h[1].o;
END_PROGRAM
`,
    expected: "7",
  },
  {
    name: "FB_init in a STRUCT: args all",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT N : INT := 5; END_VAR
VAR_GLOBAL gs : ST_O; END_VAR
TYPE ST_O : STRUCT a : FBI(k := N); b : ARRAY[0..1] OF FBI[(k := 1), (k := N + 1)]; c : ARRAY[0..1] OF ST_I; END_STRUCT;
ST_I : STRUCT d : FBI(3); e : FBN; END_STRUCT;
END_TYPE
FUNCTION_BLOCK FBO VAR N9 : INT := 9; h : ST_O; g : ARRAY[0..1] OF ST_I; END_VAR
VAR_OUTPUT o : INT; END_VAR h.a(); h.b[1](); h.c[1].d(); g[1].e(); o := h.a.o * 1000 + h.b[1].o * 100 + h.c[1].d.o * 10 + g[1].e.o; END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; f1 : FBO; p1 : ST_O; END_VAR
f1(); r[0] := f1.o; gs.b[0](); gs.a(); r[1] := gs.b[0].o + gs.a.o; p1.c[0].e(); r[2] := p1.c[0].e.o;
END_PROGRAM
`,
    expected: "5637 6 7",
  },
  {
    name: "FB_init in a STRUCT: lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; p1 : ST_O; f1 : FBL; N : INT; END_VAR
p1.a(); r[0] := p1.a.o; p1.b[1](); r[1] := p1.b[1].o; p1.c[1].d(); r[2] := p1.c[1].d.o; f1(); r[3] := f1.o; gl.d(); r[4] := gl.d.o;
END_PROGRAM
`,
    libraries: [
      {
        name: "LA",
        source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT N : INT := 5; END_VAR
TYPE ST_I : STRUCT d : FBI(3); e : FBN; END_STRUCT;
ST_O : STRUCT a : FBI(k := N); b : ARRAY[0..1] OF FBI[(k := 1), (k := N + 1)]; c : ARRAY[0..1] OF ST_I; END_STRUCT;
END_TYPE
FUNCTION_BLOCK FBL VAR h : ST_O; END_VAR
VAR_OUTPUT o : INT; END_VAR h.a(); o := h.a.o; END_FUNCTION_BLOCK
VAR_GLOBAL gl : ST_I; END_VAR
`,
      },
    ],
    expected: "5 6 3 5 3",
  },
  {
    name: "FB_init in a STRUCT: bad arg",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
TYPE ST_H : STRUCT h : FBI(zz := 1); g : FBI(k := qq); END_STRUCT
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ST_H; END_VAR
;
END_PROGRAM
`,
    errors: ["'FBI' has no FB_init input 'ZZ'", "Undeclared variable 'qq'"],
  },
  {
    name: "FB_init in a STRUCT: off",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
TYPE ST_H : STRUCT h : FBI(k := 1); END_STRUCT
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ST_H; END_VAR
;
END_PROGRAM
`,
    options: { features: [], dialect: "iec-3" },
    errors: ["The init argument list of 'h' needs the feature fb_init"],
  },
  {
    name: "FB_init in a STRUCT: hidden",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT N : INT := 5; END_VAR
TYPE ST_O : STRUCT a : FBI(k := N); END_STRUCT;
END_TYPE
FUNCTION_BLOCK FBO VAR N : INT := 9; h : ST_O; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f1 : FBO; END_VAR
f1(); f1.h.a(); r[0] := f1.h.a.o;
END_PROGRAM
`,
    expected: "5",
  },
  {
    name: "FB_init in a STRUCT: hidden prog",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT N : INT := 5; END_VAR
TYPE ST_O : STRUCT a : FBI(k := N); END_STRUCT;
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; h : ST_O; N : INT; END_VAR
h.a(); r[0] := h.a.o;
END_PROGRAM
`,
    expected: "5",
  },
  {
    name: "FB_init in a STRUCT: undeclared",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
TYPE ST_H : STRUCT g : FBI(k := qq); END_STRUCT
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ST_H; END_VAR
;
END_PROGRAM
`,
    errors: ["Undeclared variable 'qq'"],
  },
  {
    name: "FB_init in a STRUCT: bad type",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
TYPE ST_H : STRUCT g : FBI(k := 'abc'); END_STRUCT
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ST_H; END_VAR
;
END_PROGRAM
`,
    errors: ["Cannot assign STRING to INT"],
  },
  {
    name: "FB_init in a STRUCT: order ok",
    source: `FUNCTION_BLOCK FBI VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR x := k; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN VAR x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR x := 7; END_METHOD o := x; END_FUNCTION_BLOCK
FUNCTION_BLOCK FG VAR_OUTPUT o2 : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR o2 := 8; END_METHOD
END_FUNCTION_BLOCK
TYPE ST_H : STRUCT g : FBI(k := gg.o2); END_STRUCT
END_TYPE
VAR_GLOBAL gg : FG; gh : ST_H; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
gh.g(); r[0] := gh.g.o;
END_PROGRAM
`,
    expected: "8",
  },
  {
    name: "SIZEOF: a type name of two libraries",
    source: `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; a : ARRAY[1..SIZEOF(LC.Q)] OF BYTE; b1 : ARRAY[1..SIZEOF(LC.TAR)] OF BYTE; c1 : ARRAY[1..SIZEOF(LC.AL)] OF BYTE; d1 : ARRAY[1..SIZEOF(LC.SX)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
r[1] := SIZEOF(b1);
r[2] := SIZEOF(c1);
r[3] := SIZEOF(d1);
END_PROGRAM
`,
    libraries: [
      { name: "LA", source: LIBRARY_1 },
      { name: "LC", source: LIBRARY_2 },
    ],
    expected: "8 16 8 16",
  },
  {
    name: "SIZEOF: of two libraries, the other order",
    source: `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; a : ARRAY[1..SIZEOF(LC.Q)] OF BYTE; b1 : ARRAY[1..SIZEOF(LC.TAR)] OF BYTE; c1 : ARRAY[1..SIZEOF(LC.AL)] OF BYTE; d1 : ARRAY[1..SIZEOF(LC.SX)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
r[1] := SIZEOF(b1);
r[2] := SIZEOF(c1);
r[3] := SIZEOF(d1);
END_PROGRAM
`,
    libraries: [
      { name: "LC", source: LIBRARY_2 },
      { name: "LA", source: LIBRARY_1 },
    ],
    expected: "8 16 8 16",
  },
  {
    name: "SIZEOF: a library's type beside the program's of its field",
    source: `TYPE T : STRUCT a : BYTE; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : ARRAY[1..SIZEOF(Q)] OF BYTE; b1 : ARRAY[1..SIZEOF(T)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
r[1] := SIZEOF(b1);
END_PROGRAM
`,
    libraries: [{ name: "LC", source: LIBRARY_2 }],
    expected: "8 1",
  },
  {
    name: "SIZEOF: a STRUCT that extends a library's",
    source: `TYPE QE EXTENDS Q : STRUCT a : BYTE; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : ARRAY[1..SIZEOF(QE)] OF BYTE; q : QE; END_VAR
r[0] := SIZEOF(a);
r[1] := SIZEOF(q);
END_PROGRAM
`,
    libraries: [{ name: "LC", source: LIBRARY_2 }],
    expected: "16 16",
  },
  {
    name: "signature: another result type",
    source: `INTERFACE I1 METHOD M : INT END_METHOD
PROPERTY Q : INT GET END_GET END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB1 IMPLEMENTS I1 METHOD PUBLIC M : DINT M := 2; END_METHOD
PROPERTY PUBLIC Q : INT GET Q := 3; END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FB1; END_VAR
r[0] := f.M();
END_PROGRAM
`,
    errors: [
      "Method 'M' of FUNCTION_BLOCK 'FB1' does not match interface 'I1': it returns DINT, the interface INT",
    ],
  },
  {
    name: "signature: equal types",
    source: `INTERFACE I1 METHOD M : INT END_METHOD
PROPERTY Q : INT GET END_GET END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB1 IMPLEMENTS I1 METHOD PUBLIC M : INT M := 2; END_METHOD
PROPERTY PUBLIC Q : INT GET Q := 3; END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FB1; END_VAR
r[0] := f.M() + f.Q;
END_PROGRAM
`,
    expected: "5",
  },
  {
    name: "FB_init: s1 lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; x : S1; END_VAR
r[0] := x.a.o;
r[1] := x.b1.o;
r[2] := x.c1.o;
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_3 }],
    expected: "6 7 80",
  },
  {
    name: "FB_init: s2 lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; x : S2; END_VAR
r[0] := x.a.o;
r[1] := x.b1.o;
r[2] := x.c1.o;
r[3] := x.d1.o;
r[4] := x.e.o;
r[5] := x.f1.o;
r[6] := x.g1.o;
r[7] := x.h1.o;
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_3 }],
    expected: "6 8 7 7 12 5 6 0",
  },
  {
    name: "FB_init: s4 lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : S4; END_VAR
r[0] := x.q[1].a.o;
r[1] := gx;
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_3 }],
    expected: "5 10",
  },
  {
    name: "FB_init: hidden lib",
    source: `FUNCTION_BLOCK FB0 PROPERTY PUBLIC N : INT GET N := 9; END_GET END_PROPERTY
METHOD PUBLIC HF : INT VAR_INPUT i : INT; END_VAR
HF := 9; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH EXTENDS FB0 VAR PUBLIC s1 : S3; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FT VAR PUBLIC N : INT := 9; s1 : S3; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; h : FH; t1 : FT; END_VAR
r[0] := h.s1.a.o;
r[1] := h.s1.b1.o;
r[2] := t1.s1.a.o;
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_3 }],
    expected: "5 2 5",
  },
  {
    name: "FB_init: global lib",
    source: `VAR_GLOBAL gs : S3; END_VAR
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT;  END_VAR
r[0] := gs.a.o;
r[1] := gs.b1.o;
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_3 }],
    expected: "5 2",
  },
  {
    name: "FB_init: dot",
    source: `TYPE EN : (e0, e1 := 7); SX : STRUCT a : LREAL; END_STRUCT;
END_TYPE
VAR_GLOBAL gx : INT := 6; ga : ARRAY[0..2] OF INT := [4,5,6]; g0 : INT; END_VAR
VAR_GLOBAL CONSTANT N : INT := 5; END_VAR
FUNCTION HF : INT VAR_INPUT i : INT; END_VAR
HF := i * 2; END_FUNCTION
FUNCTION_BLOCK FBI VAR PUBLIC o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR
o := k; gx := gx + 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBP VAR PUBLIC o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : POINTER TO INT; END_VAR
o := p^; END_METHOD
END_FUNCTION_BLOCK
TYPE S1 : STRUCT a : FBI(k := gx); b1 : FBI(k := gx); c1 : FBI(k := gx * 10); END_STRUCT;
S2 : STRUCT a : FBP(p := ADR(gx)); b1 : FBI(k := SIZEOF(SX)); c1 : FBI(k := e1); d1 : FBI(k := EN.e1); e : FBI(k := N + EN.e1); f1 : FBI(k := ga[1]); g1 : FBI(k := HF(3)); h1 : FBI(k := g0); END_STRUCT;
S3 : STRUCT a : FBI(k := .N); b1 : FBI(k := HF(1)); END_STRUCT;
S4 : STRUCT q : ARRAY[0..1] OF S3; END_STRUCT;
END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; h : S3; END_VAR
r[0] := h.a.o;
END_PROGRAM
`,
    expected: "5",
  },
  {
    name: "FB_init: clash ab",
    source: `PROGRAM Main
VAR r : ARRAY[0..8] OF DINT; x : LA.S1; y : LB.S1; z : ZZLB; w : ZZLA; n1 : LB.SN; n2 : LA.SN; END_VAR
r[0] := x.a.o;
r[1] := y.a.o;
r[2] := z.s.a.o;
r[3] := w.s.a.o;
r[4] := x.b1.o;
r[5] := y.b1.o;
r[6] := z.s.b1.o;
r[7] := n1.n.o;
r[8] := n2.n.o;
END_PROGRAM
`,
    libraries: [
      { name: "LA", source: LIBRARY_4 },
      { name: "LB", source: LIBRARY_5 },
    ],
    expected: "2 12 12 2 0 3 3 3 0",
  },
  {
    name: "FB_init: clash ba",
    source: `PROGRAM Main
VAR r : ARRAY[0..8] OF DINT; x : LA.S1; y : LB.S1; z : ZZLB; w : ZZLA; n1 : LB.SN; n2 : LA.SN; END_VAR
r[0] := x.a.o;
r[1] := y.a.o;
r[2] := z.s.a.o;
r[3] := w.s.a.o;
r[4] := x.b1.o;
r[5] := y.b1.o;
r[6] := z.s.b1.o;
r[7] := n1.n.o;
r[8] := n2.n.o;
END_PROGRAM
`,
    libraries: [
      { name: "LB", source: LIBRARY_5 },
      { name: "LA", source: LIBRARY_4 },
    ],
    expected: "2 12 12 2 0 3 3 3 0",
  },
  {
    name: "FB_init: lib of lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : SC; END_VAR
r[0] := x.s.a.o;
r[1] := x.c1.o;
END_PROGRAM
`,
    libraries: [
      { name: "LA", source: LIBRARY_4 },
      {
        name: "LC",
        source: `TYPE SC : STRUCT s : S1; c1 : FBI(k := 5); END_STRUCT;
END_TYPE
`,
        uses: ["LA"],
      },
    ],
    expected: "2 5",
  },
  {
    name: "FB_init: unit holds lib",
    source: `TYPE SU EXTENDS S1 : STRUCT s : ARRAY[0..1] OF S1; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : SU; END_VAR
r[0] := x.a.o;
r[1] := x.s[1].a.o;
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_4 }],
    expected: "2 2",
  },
  {
    name: "FB_init: a CONSTANT STRUCT",
    source: `VAR_GLOBAL CONSTANT c1 : S1; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := c1.a.o;
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_4 }],
    errors: ["FB_init of 'c1' is not supported yet: it is CONSTANT"],
  },
  {
    name: "FB_init: extends lib",
    source: `TYPE SV EXTENDS S1 : STRUCT z : INT; q : FBI(k := 9); END_STRUCT SW EXTENDS SV : STRUCT q2 : FBI(k := 8); END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; x : SW; END_VAR
r[0] := x.a.o;
r[1] := x.q.o;
r[2] := x.q2.o;
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_4 }],
    expected: "2 9 8",
  },
  {
    name: "FB_init: lib extends lib",
    source: `TYPE SV EXTENDS SD : STRUCT z : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; x : SD; v : SV; END_VAR
r[0] := x.a.o;
r[1] := x.f[2].o;
r[2] := v.a.o;
r[3] := v.f[1].o;
END_PROGRAM
`,
    libraries: [
      { name: "LA", source: LIBRARY_4 },
      {
        name: "LD",
        source: `TYPE SD EXTENDS S1 : STRUCT f : ARRAY[1..2] OF FBI(k := 4); y : BIT; END_STRUCT;
END_TYPE
`,
        uses: ["LA"],
      },
    ],
    expected: "2 4 2 4",
  },
  {
    name: "FB_init: once",
    source: `TYPE SV EXTENDS S3 : STRUCT z : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : SV; END_VAR
r[0] := x.a.o;
r[1] := gx;
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_3 }],
    expected: "5 8",
  },
  {
    name: "inline types: fs lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : ARRAY[0..1] OF INT(0..3) := [1,3]; END_VAR
r[0] := FS(x);
r[1] := x[0];
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_6 }],
    expected: "3 2",
  },
  {
    name: "inline types: fp lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ARRAY[0..1] OF POINTER TO ARRAY[0..1] OF INT; y : ARRAY[0..1] OF INT := [4,5]; END_VAR
x[0] := ADR(y);
r[0] := FP(x);
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_6 }],
    expected: "5",
  },
  {
    name: "inline types: fo lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; p : POINTER TO POINTER TO ARRAY[0..1] OF INT; q : POINTER TO ARRAY[0..1] OF INT(0..3); s2 : ARRAY[0..1] OF INT(0..3); END_VAR
r[0] := FO(p => p, q => q, s => s2);
r[1] := s2[1];
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_6 }],
    expected: "1 3",
  },
  {
    name: "inline types: fbs lib",
    source: `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; f : FBS; x, z : ARRAY[0..1] OF INT(0..3) := [1,3]; END_VAR
f(a := x, s => z);
r[0] := z[0];
r[1] := f.M(b1 := x, o => z);
r[2] := z[1];
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_6 }],
    expected: "1 4 3",
  },
  {
    name: "inline types: itf lib",
    source: `FUNCTION_BLOCK FU IMPLEMENTS IA METHOD PUBLIC M : INT(0..3) VAR_INPUT a : ARRAY[0..1] OF INT(0..3); END_VAR
M := a[1]; END_METHOD
METHOD PUBLIC N1 : ARRAY[0..1] OF INT(0..3) N1[1] := 2; END_METHOD
METHOD PUBLIC O1 : INT VAR_INPUT a : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
O1 := a[1][1]; END_METHOD
PROPERTY PUBLIC Q : INT(0..3) GET Q := 1; END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; f : FU; i1 : IA; x : ARRAY[0..1] OF INT(0..3) := [1,3]; y : ARRAY[0..1] OF INT(0..3); z : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
i1 := f; z[1][1] := 8;
r[0] := i1.M(x); y := i1.N1();
r[1] := y[1];
r[2] := i1.O1(z);
r[3] := i1.Q;
END_PROGRAM
`,
    libraries: [
      {
        name: "LA",
        source: `INTERFACE IA METHOD M : INT(0..3) VAR_INPUT a : ARRAY[0..1] OF INT(0..3); END_VAR
END_METHOD
METHOD N1 : ARRAY[0..1] OF INT(0..3) END_METHOD
METHOD O1 : INT VAR_INPUT a : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
END_METHOD
PROPERTY Q : INT(0..3) GET END_GET END_PROPERTY
END_INTERFACE
`,
      },
    ],
    expected: "3 2 8 1",
  },
  {
    name: "inline types: override lib",
    source: `FUNCTION_BLOCK FD EXTENDS FA METHOD PUBLIC M : INT(0..3) VAR_INPUT a : ARRAY[0..1] OF INT(0..3); END_VAR
M := 2; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FD; END_VAR
r[0] := f.C();
END_PROGRAM
`,
    libraries: [
      {
        name: "LA",
        source: `FUNCTION_BLOCK FA METHOD PUBLIC M : INT(0..3) VAR_INPUT a : ARRAY[0..1] OF INT(0..3); END_VAR
M := 1; END_METHOD
METHOD PUBLIC C : INT VAR x : ARRAY[0..1] OF INT(0..3); END_VAR
C := M(x); END_METHOD
END_FUNCTION_BLOCK
`,
      },
    ],
    expected: "2",
  },
  {
    name: "SIZEOF: constants, source",
    source: `TYPE L2 : STRUCT a : LREAL; END_STRUCT;
END_TYPE
INTERFACE IK END_INTERFACE
TYPE SI : STRUCT i1 : IK; a : BYTE; END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT GS : UDINT := SIZEOF(INT); G2 : UDINT := SIZEOF(L2) + 1; END_VAR
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; a : ARRAY[1..GS] OF BYTE; s1 : STRING(GS); b1 : INT(0..GS); c1 : ARRAY[1..G2] OF BYTE; d1 : ARRAY[1..SIZEOF(SI)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
r[1] := SIZEOF(s1);
r[2] := SIZEOF(c1);
r[3] := SIZEOF(d1);
r[4] := SIZEOF(SI);
END_PROGRAM
`,
    expected: "2 3 9 16 16",
  },
  {
    name: "SIZEOF: constants of a library",
    source: `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; a : ARRAY[1..GS] OF BYTE; s1 : STRING(GS); b1 : INT(0..GS); c1 : ARRAY[1..G2] OF BYTE; d1 : ARRAY[1..SIZEOF(SI)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
r[1] := SIZEOF(s1);
r[2] := SIZEOF(c1);
r[3] := SIZEOF(d1);
r[4] := SIZEOF(SI);
END_PROGRAM
`,
    libraries: [
      {
        name: "LA",
        source: `TYPE L2 : STRUCT a : LREAL; END_STRUCT;
END_TYPE
INTERFACE IK END_INTERFACE
TYPE SI : STRUCT i1 : IK; a : BYTE; END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT GS : UDINT := SIZEOF(INT); G2 : UDINT := SIZEOF(L2) + 1; END_VAR
`,
      },
    ],
    expected: "2 3 9 16 16",
  },
  {
    name: "namespaces: subranges of a type through two",
    source: `FUNCTION F1 : LA.LB.T_H(0..3) F1 := 2; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; x : LA.LB.T_H(0..3); y : LB.T_H(0..3); END_VAR
r[0] := F1(); x := 1; y := 3;
r[1] := x;
r[2] := y;
END_PROGRAM
`,
    libraries: [
      { name: "LB", source: LIBRARY_7 },
      { name: "LA", source: LIBRARY_8, uses: ["LB"] },
    ],
    expected: "2 1 3",
  },
  {
    name: "namespaces: EXTENDS and IMPLEMENTS through two",
    source: `FUNCTION_BLOCK F2 EXTENDS LA.LB.FB1 IMPLEMENTS LA.LB.IB METHOD PUBLIC M : INT M := o; END_METHOD
END_FUNCTION_BLOCK
TYPE S2 EXTENDS LA.LB.TS : STRUCT b1 : BYTE; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : F2; s1 : S2; END_VAR
r[0] := f.M();
r[1] := SIZEOF(s1);
END_PROGRAM
`,
    libraries: [
      { name: "LB", source: LIBRARY_7 },
      { name: "LA", source: LIBRARY_8, uses: ["LB"] },
    ],
    expected: "3 16",
  },
  {
    name: "namespaces: values and calls through two",
    source: `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; a : ARRAY[1..SIZEOF(LA.LB.TS)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
r[1] := SIZEOF(LA.LB.TS);
r[2] := LA.LB.KK;
r[3] := LA.LB.TE.e1;
r[4] := LA.LB.FF();
END_PROGRAM
`,
    libraries: [
      { name: "LB", source: LIBRARY_7 },
      { name: "LA", source: LIBRARY_8, uses: ["LB"] },
    ],
    expected: "8 8 7 4 6",
  },
  {
    name: "SIZEOF: a variable named like a library's type",
    source: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; q : BYTE; END_VAR
r[0] := SIZEOF(q);
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_9 }],
    expected: "1",
  },
  {
    name: "subrange base: string el",
    source: `TYPE TE : (e0, e1); S9 : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ARRAY[0..1] OF STRING(1..3); END_VAR
r[0] := 1;
END_PROGRAM
`,
    errors: ["A subrange needs an integer type, not STRING"],
  },
  {
    name: "subrange base: time el",
    source: `TYPE TE : (e0, e1); S9 : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ARRAY[0..1] OF TIME(0..3); END_VAR
r[0] := 1;
END_PROGRAM
`,
    errors: ["A subrange needs an integer type, not TIME"],
  },
  {
    name: "subrange base: real el",
    source: `TYPE TE : (e0, e1); S9 : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ARRAY[0..1] OF REAL(0..3); END_VAR
r[0] := 1;
END_PROGRAM
`,
    errors: ["A subrange needs an integer type, not REAL"],
  },
  {
    name: "subrange base: bool el",
    source: `TYPE TE : (e0, e1); S9 : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ARRAY[0..1] OF BOOL(0..1); END_VAR
r[0] := 1;
END_PROGRAM
`,
    errors: ["A subrange needs an integer type, not BOOL"],
  },
  {
    name: "subrange base: sint el",
    source: `TYPE TE : (e0, e1); S9 : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ARRAY[0..1] OF SINT(0..300); END_VAR
r[0] := 1;
END_PROGRAM
`,
    errors: ["The bound 300 of a subrange is outside SINT"],
  },
  {
    name: "subrange base: uint el",
    source: `TYPE TE : (e0, e1); S9 : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ARRAY[0..1] OF UINT(-1..3); END_VAR
r[0] := 1;
END_PROGRAM
`,
    errors: ["The bound -1 of a subrange is outside UINT"],
  },
  {
    name: "subrange base: enum el",
    source: `TYPE TE : (e0, e1); S9 : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ARRAY[0..1] OF TE(e0..e1); END_VAR
r[0] := 1;
END_PROGRAM
`,
    errors: ["A subrange needs an integer type, not TE"],
  },
  {
    name: "subrange base: struct el",
    source: `TYPE TE : (e0, e1); S9 : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ARRAY[0..1] OF S9(0..1); END_VAR
r[0] := 1;
END_PROGRAM
`,
    errors: ["A subrange needs an integer type, not S9"],
  },
  {
    name: "SIZEOF: locals named like a library's type",
    source: `FUNCTION FF : UDINT VAR_INPUT q : BYTE; END_VAR
FF := SIZEOF(q); END_FUNCTION
FUNCTION_BLOCK FB VAR q : INT; END_VAR
METHOD PUBLIC M : UDINT M := SIZEOF(q); END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; q : BYTE; f : FB; END_VAR
r[0] := SIZEOF(q);
r[1] := FF(1);
r[2] := f.M();
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_9 }],
    expected: "1 1 2",
  },
  {
    name: "SIZEOF: that type itself",
    source: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : Q; END_VAR
r[0] := SIZEOF(Q);
r[1] := SIZEOF(x);
END_PROGRAM
`,
    libraries: [{ name: "LA", source: LIBRARY_9 }],
    expected: "8 8",
  },
  {
    name: "namespaces: LibA.LibB beside a variable named LibB",
    source: `TYPE X : STRUCT gb : INT := 21; TS : LREAL; END_STRUCT; END_TYPE
FUNCTION_BLOCK Q
METHOD PUBLIC FF : INT FF := 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK F1 VAR LibB : Q; END_VAR VAR_OUTPUT o : INT; END_VAR
o := LibA.LibB.FF();
END_FUNCTION_BLOCK
PROGRAM Main VAR LibB : X; f : F1; r : ARRAY[0..5] OF DINT; END_VAR
r[0] := LibA.LibB.gb;
LibA.LibB.gb := 5;
r[1] := LibB.gb;
r[2] := LibA.LibB.gb;
r[3] := SIZEOF(LibA.LibB.TS);
f();
r[4] := f.o;
r[5] := LibA.LibB.FF();
END_PROGRAM
`,
    libraries: [
      {
        name: "LibB",
        source: `TYPE TS : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION FF : INT FF := 8; END_FUNCTION
VAR_GLOBAL gb : INT := 9; END_VAR
`,
      },
      {
        name: "LibA",
        source: `VAR_GLOBAL ga : INT := 2; END_VAR
`,
        uses: ["LibB"],
      },
    ],
    expected: "9 21 5 2 8 8",
  },
  ...["ARRAY[0..1] OF DINT", "ARRAY[0..2] OF INT", "INT"].map((type) => ({
    name: `refuses a returned array for a REFERENCE TO ${type}`,
    source: `FUNCTION F : REFERENCE TO ARRAY[0..1] OF INT
END_FUNCTION
PROGRAM Main VAR x : REFERENCE TO ${type}; END_VAR
x REF= F();
END_PROGRAM
`,
    errors: [
      `REFERENCE TO ${type} cannot refer to an ARRAY[0..1] OF INT result`,
    ],
  })),
  {
    name: "refuses an array variable for a REFERENCE TO INT",
    source: `PROGRAM Main VAR a : ARRAY[0..1] OF INT; x : REFERENCE TO INT; END_VAR
x REF= a;
END_PROGRAM
`,
    errors: ["REFERENCE TO INT cannot refer to an ARRAY[0..1] OF INT variable"],
  },
  ...[
    ["INT(0..3)", "INT"],
    ["INT", "INT(0..3)"],
  ].map(([from, to]) => ({
    name: `refuses a pointer output to an ARRAY OF ${from} for one OF ${to}`,
    source: `FUNCTION FO : INT VAR_OUTPUT q : POINTER TO ARRAY[0..1] OF ${from}; END_VAR FO := 1; END_FUNCTION
PROGRAM Main VAR p : POINTER TO ARRAY[0..1] OF ${to}; i : INT; END_VAR
i := FO(q => p);
END_PROGRAM
`,
    errors: [
      `Cannot assign POINTER TO ARRAY[0..1] OF ${from} to POINTER TO ARRAY[0..1] OF ${to}: a function or method's POINTER TO output can only be captured into a POINTER TO of its declared type`,
    ],
  })),
];

/** The case's libraries, each written to JSON and read again. */
function archivesOf(c: Case): StlibArchive[] {
  const known = new Map<string, StlibArchive>();
  for (const { name, source, uses } of c.libraries ?? []) {
    const result = compileStlib([{ fileName: `${name}.st`, source }], {
      name,
      version: "1.0.0",
      namespace: name.toLowerCase(),
      stNamespace: name,
      dependencies: (uses ?? []).map((u) => known.get(u)!),
      features: FEATURES,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    known.set(
      name,
      loadStlibArchive(JSON.parse(JSON.stringify(result.archive))),
    );
  }
  return [...known.values()];
}

function compiled(c: Case): CompileResult {
  return compile(c.source, {
    headerFileName: "generated.hpp",
    features: FEATURES,
    libraries: archivesOf(c),
    ...c.options,
  });
}

describe("forms of library declarations", () => {
  it.each(CASES.filter((c) => c.errors !== undefined))("refuses $name", (c) => {
    const messages = compiled(c).errors.map((e) => e.message);
    expect([...new Set(messages)]).toEqual(c.errors);
  });

  it.each(CASES.filter((c) => c.warnings !== undefined))(
    "warns of $name",
    (c) => {
      const result = compiled(c);
      expect(result.errors.map((e) => e.message)).toEqual([]);
      expect(result.warnings.map((e) => e.message)).toEqual(c.warnings);
    },
  );

  it("records the pointer levels of a library's results", () => {
    const [archive] = archivesOf({
      name: "levels",
      source: "",
      libraries: [
        {
          name: "LC",
          source: `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION F2 : POINTER TO POINTER TO ST F2 := 0; END_FUNCTION
FUNCTION F1 : POINTER TO ST F1 := 0; END_FUNCTION
FUNCTION F0 : ST END_FUNCTION
`,
        },
      ],
    });
    expect(
      archive!.manifest.functions.map((f) => [
        f.returnType,
        f.returnReferenceKind,
        f.returnReferenceChain,
      ]),
    ).toEqual([
      ["ST", "pointer_to", ["pointer_to", "pointer_to"]],
      ["ST", "pointer_to", undefined],
      ["ST", undefined, undefined],
    ]);
  });
});

it.skipIf(!hasGpp)("measures types and starts instances in a test file", () => {
  const source = `TYPE T : STRUCT a : LREAL; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT N : INT := 5; END_VAR
FUNCTION_BLOCK FBI VAR PUBLIC o : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR o := k; END_METHOD
END_FUNCTION_BLOCK
TYPE S1 : STRUCT a : FBI(k := N); END_STRUCT END_TYPE
PROGRAM Main VAR x : INT; END_VAR x := 1; END_PROGRAM
`;
  const test = `TEST 'b'
VAR z : ARRAY[1..SIZEOF(T)] OF BYTE; w : INT(0..SIZEOF(T)); N : INT := 9; s1 : S1; END_VAR
ASSERT_EQ(SIZEOF(z), 8); ASSERT_EQ(s1.a.o, 5);
END_TEST
`;
  const { stdout } = runE2ETestPipeline({
    sourceST: source,
    testST: test,
    isTestBuild: true,
    tempDirPrefix: "strucpp-stubforms-t-",
    compileOptions: { features: FEATURES },
    passSourceAst: true,
    testFeatures: FEATURES,
  });
  expect(stdout).toContain("1 test, 1 passed, 0 failed");
});

describe.skipIf(!hasGpp)("forms of library declarations — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-stubforms-"));
    pchPath = createPCH(tempDir);
  });

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(CASES.filter((c) => c.expected !== undefined))("runs $name", (c) => {
    const result = compiled(c);
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const count = c.expected!.split(" ").length;
    const output = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: c.name.replace(/\W/g, "_").slice(0, 40),
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN program;
  program.run();
  for (int i = 0; i < ${count}; ++i)
    std::cout << (i ? " " : "") << static_cast<int32_t>(program.R[i]);
  return 0;
}
`,
    });
    expect(output.trim()).toBe(c.expected);
  });
});
