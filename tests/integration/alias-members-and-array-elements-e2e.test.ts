// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Aliases of references, members read through them, STRUCT comparison, bounds
 * from constant calls and libraries, arrays whose elements are aliases, and a
 * library's TYPE that another library's hides.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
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
).features.map((f) => `+${f.replace(/^\+/, "")}`);

/** Title, libraries (each may use the ones before it), program, printed `r`. */
const RUNS: Array<[string, Array<[string, string]>, string, string]> = [
  [
    "a reference to an ARRAY of a PROGRAM",
    [],
    `FUNCTION_BLOCK FB VAR PUBLIC z : INT := 3; END_VAR PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := V; END_SET END_PROPERTY METHOD PUBLIC Me : INT Me := z; END_METHOD END_FUNCTION_BLOCK
PROGRAM PO VAR fb1 : FB; rf : REFERENCE TO FB; arf : ARRAY[0..1] OF REFERENCE TO FB; ri : REFERENCE TO INT; i0 : INT; ari : ARRAY[0..1] OF REFERENCE TO INT; END_VAR rf REF= fb1; arf[1] REF= fb1; ri REF= i0; ari[1] REF= i0; END_PROGRAM
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT;  END_VAR
PO(); PO.arf[1].V := 5; r[0] := PO.fb1.z; r[1] := PO.arf[1].V;
END_PROGRAM
`,
    "5 5",
  ],
  [
    "a reference PROPERTY of a PROGRAM",
    [],
    `FUNCTION_BLOCK FB VAR PUBLIC z : INT := 3; END_VAR PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := V; END_SET END_PROPERTY METHOD PUBLIC Me : INT Me := z; END_METHOD END_FUNCTION_BLOCK
PROGRAM PO VAR fb1 : FB; rf : REFERENCE TO FB; arf : ARRAY[0..1] OF REFERENCE TO FB; ri : REFERENCE TO INT; i0 : INT; ari : ARRAY[0..1] OF REFERENCE TO INT; END_VAR rf REF= fb1; arf[1] REF= fb1; ri REF= i0; ari[1] REF= i0; END_PROGRAM
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
PO(); PO.rf.V := 6; r[0] := PO.rf.V;
END_PROGRAM
`,
    "6",
  ],
  [
    "a reference bound again",
    [],
    `FUNCTION_BLOCK FB VAR PUBLIC z : INT := 3; END_VAR PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := V; END_SET END_PROPERTY METHOD PUBLIC Me : INT Me := z; END_METHOD END_FUNCTION_BLOCK
PROGRAM PO VAR fb1 : FB; rf : REFERENCE TO FB; arf : ARRAY[0..1] OF REFERENCE TO FB; ri : REFERENCE TO INT; i0 : INT; ari : ARRAY[0..1] OF REFERENCE TO INT; END_VAR rf REF= fb1; arf[1] REF= fb1; ri REF= i0; ari[1] REF= i0; END_PROGRAM
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT;  END_VAR
PO(); PO.rf.z := 6; r[0] := PO.rf.z; PO.arf[1].z := 7; r[1] := PO.arf[1].z;
END_PROGRAM
`,
    "6 7",
  ],
  [
    "an alias of a reference as an argument",
    [],
    `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE TYPE RS : REFERENCE TO ST; END_TYPE
FUNCTION FF : INT VAR_INPUT v : ST; w : RS; END_VAR FF := v.a + w.a; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ST := (a := 3); rs : RS; END_VAR
rs REF= x; r[0] := FF(rs, x);
END_PROGRAM
`,
    "6",
  ],
  [
    "a value set through a PROPERTY of a reference",
    [],
    `FUNCTION IOI : INT VAR_IN_OUT o : INT; END_VAR o := o + 1; IOI := o; END_FUNCTION FUNCTION_BLOCK FP VAR p : POINTER TO INT; n : INT; END_VAR PROPERTY PUBLIC Q : POINTER TO INT GET Q := p;  END_GET SET p := Q; IOI(Q^); n := IOI(Q^); END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FP; i : INT := 4; q : POINTER TO INT; END_VAR
f.Q := ADR(i); r[0] := i;
END_PROGRAM
`,
    "6",
  ],
  [
    "a value read through one",
    [],
    `FUNCTION IOI : INT VAR_IN_OUT o : INT; END_VAR o := o + 1; IOI := o; END_FUNCTION FUNCTION_BLOCK FP VAR p : POINTER TO INT; n : INT; END_VAR PROPERTY PUBLIC Q : POINTER TO INT GET Q := p; n := IOI(Q^); END_GET SET p := Q;  END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FP; i : INT := 4; q : POINTER TO INT; END_VAR
f.Q := ADR(i); r[0] := i; q := f.Q; r[1] := i;
END_PROGRAM
`,
    "4 5",
  ],
  [
    "a STRUCT read through an alias of a reference",
    [],
    `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE TYPE RS : REFERENCE TO ST; END_TYPE TYPE AR : ARRAY[0..1] OF INT; END_TYPE TYPE RA : REFERENCE TO AR; END_TYPE TYPE RI : REFERENCE TO INT; END_TYPE TYPE RR : RS; END_TYPE TYPE S2 : STRUCT m : RS; END_STRUCT END_TYPE TYPE E2 EXTENDS ST : STRUCT b : INT; END_STRUCT END_TYPE
FUNCTION FS : ST FS.a := 9; END_FUNCTION
FUNCTION_BLOCK FB VAR_OUTPUT o : ST; END_VAR VAR s : ST := (a := 4); END_VAR PROPERTY PUBLIC V : ST GET V := s; END_GET SET s := V; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ST := (a := 3); y : ST; rs : RS; r2 : RS; rr : RR; s2 : S2; aa : AR := [1, 2]; ab : AR; ra : RA; f : FB; END_VAR
rs REF= x; y := rs; r[0] := y.a;
END_PROGRAM
`,
    "3",
  ],
  [
    "a STRUCT written through it",
    [],
    `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE TYPE RS : REFERENCE TO ST; END_TYPE TYPE AR : ARRAY[0..1] OF INT; END_TYPE TYPE RA : REFERENCE TO AR; END_TYPE TYPE RI : REFERENCE TO INT; END_TYPE TYPE RR : RS; END_TYPE TYPE S2 : STRUCT m : RS; END_STRUCT END_TYPE TYPE E2 EXTENDS ST : STRUCT b : INT; END_STRUCT END_TYPE
FUNCTION FS : ST FS.a := 9; END_FUNCTION
FUNCTION_BLOCK FB VAR_OUTPUT o : ST; END_VAR VAR s : ST := (a := 4); END_VAR PROPERTY PUBLIC V : ST GET V := s; END_GET SET s := V; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ST := (a := 3); y : ST; rs : RS; r2 : RS; rr : RR; s2 : S2; aa : AR := [1, 2]; ab : AR; ra : RA; f : FB; END_VAR
rs REF= x; y.a := 7; rs := y; r[0] := x.a;
END_PROGRAM
`,
    "7",
  ],
  [
    "an alias of the alias",
    [],
    `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE TYPE RS : REFERENCE TO ST; END_TYPE TYPE AR : ARRAY[0..1] OF INT; END_TYPE TYPE RA : REFERENCE TO AR; END_TYPE TYPE RI : REFERENCE TO INT; END_TYPE TYPE RR : RS; END_TYPE TYPE S2 : STRUCT m : RS; END_STRUCT END_TYPE TYPE E2 EXTENDS ST : STRUCT b : INT; END_STRUCT END_TYPE
FUNCTION FS : ST FS.a := 9; END_FUNCTION
FUNCTION_BLOCK FB VAR_OUTPUT o : ST; END_VAR VAR s : ST := (a := 4); END_VAR PROPERTY PUBLIC V : ST GET V := s; END_GET SET s := V; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : ST := (a := 3); y : ST; rs : RS; r2 : RS; rr : RR; s2 : S2; aa : AR := [1, 2]; ab : AR; ra : RA; f : FB; END_VAR
rr REF= x; y := rr; r[0] := y.a; y.a := 8; rr := y; r[1] := x.a;
END_PROGRAM
`,
    "3 8",
  ],
  [
    "an ARRAY of STRUCTs",
    [],
    `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE TYPE RS : REFERENCE TO ST; END_TYPE TYPE AR : ARRAY[0..1] OF INT; END_TYPE TYPE RA : REFERENCE TO AR; END_TYPE TYPE RI : REFERENCE TO INT; END_TYPE TYPE RR : RS; END_TYPE TYPE S2 : STRUCT m : RS; END_STRUCT END_TYPE TYPE E2 EXTENDS ST : STRUCT b : INT; END_STRUCT END_TYPE
FUNCTION FS : ST FS.a := 9; END_FUNCTION
FUNCTION_BLOCK FB VAR_OUTPUT o : ST; END_VAR VAR s : ST := (a := 4); END_VAR PROPERTY PUBLIC V : ST GET V := s; END_GET SET s := V; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : ST := (a := 3); y : ST; rs : RS; r2 : RS; rr : RR; s2 : S2; aa : AR := [1, 2]; ab : AR; ra : RA; f : FB; END_VAR
ra REF= aa; ab := ra; r[0] := ab[1]; ab[1] := 5; ra := ab; r[1] := aa[1];
END_PROGRAM
`,
    "2 5",
  ],
  [
    "a comparison through it",
    [],
    `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE TYPE RS : REFERENCE TO ST; END_TYPE TYPE AR : ARRAY[0..1] OF INT; END_TYPE TYPE RA : REFERENCE TO AR; END_TYPE TYPE RI : REFERENCE TO INT; END_TYPE TYPE RR : RS; END_TYPE TYPE S2 : STRUCT m : RS; END_STRUCT END_TYPE TYPE E2 EXTENDS ST : STRUCT b : INT; END_STRUCT END_TYPE
FUNCTION FS : ST FS.a := 9; END_FUNCTION
FUNCTION_BLOCK FB VAR_OUTPUT o : ST; END_VAR VAR s : ST := (a := 4); END_VAR PROPERTY PUBLIC V : ST GET V := s; END_GET SET s := V; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : ST := (a := 3); y : ST; rs : RS; r2 : RS; rr : RR; s2 : S2; aa : AR := [1, 2]; ab : AR; ra : RA; f : FB; END_VAR
rs REF= x; IF rs = x THEN r[0] := 1; END_IF; y := x; IF y = rs THEN r[1] := 1; END_IF
END_PROGRAM
`,
    "1 1",
  ],
  [
    "a STRUCT of comparable members",
    [],
    `TYPE UN : UNION a : INT; b : WORD; END_UNION END_TYPE TYPE SU : STRUCT u : UN; n : INT; END_STRUCT END_TYPE FUNCTION_BLOCK FC VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK TYPE SF : STRUCT f : FC; n : INT; END_STRUCT END_TYPE TYPE SG : STRUCT f : SF; n : INT; END_STRUCT END_TYPE TYPE SH : STRUCT f : ARRAY[0..1] OF FC; n : INT; END_STRUCT END_TYPE TYPE SI : STRUCT p : POINTER TO FC; r : REFERENCE TO INT; END_STRUCT END_TYPE INTERFACE IK END_INTERFACE TYPE SK : STRUCT p : IK; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : SK; y : SK; END_VAR
IF x = y THEN r[0] := 1; END_IF
END_PROGRAM
`,
    "1",
  ],
  [
    "MAX in the bounds of a subrange",
    [],
    `VAR_GLOBAL CONSTANT K : INT := 3; KR : REAL := 2.5; KD : DINT := 70000; END_VAR
TYPE TT : INT(1..MAX(3,4)); END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : TT; END_VAR
i := 1; r[0] := i;
END_PROGRAM
`,
    "1",
  ],
  [
    "a negated constant and ABS in the bounds",
    [],
    `VAR_GLOBAL CONSTANT K : INT := 3; KR : REAL := 2.5; KD : DINT := 70000; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT(-K..ABS(-4)); END_VAR
i := 1; r[0] := i;
END_PROGRAM
`,
    "1",
  ],
  [
    "a conversion in the bounds of an ARRAY",
    [],
    `VAR_GLOBAL CONSTANT K : INT := 3; KR : REAL := 2.5; KD : DINT := 70000; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..INT_TO_DINT(4)] OF INT; END_VAR
a[4] := 1; r[0] := a[4];
END_PROGRAM
`,
    "1",
  ],
  [
    "an ARRAY of an alias as an in/out",
    [],
    `TYPE TE : (a1, a2); END_TYPE TYPE AI : INT; END_TYPE
FUNCTION F : INT VAR_IN_OUT x : ARRAY[0..1] OF ARRAY[0..1] OF AI; END_VAR F := 1; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
r[0] := F(a);
END_PROGRAM
`,
    "1",
  ],
  [
    "an ARRAY of an alias as an output",
    [],
    `TYPE TE : (a1, a2); END_TYPE TYPE AI : INT; END_TYPE
FUNCTION F : INT VAR_OUTPUT x : ARRAY[0..1] OF AI; END_VAR F := 1; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF INT; END_VAR
r[0] := F(x => a);
END_PROGRAM
`,
    "1",
  ],
  [
    "an ARRAY of another subrange as an input",
    [],
    `TYPE TE : (a1, a2); END_TYPE TYPE AI : INT; END_TYPE
FUNCTION F : INT VAR_INPUT x : ARRAY[0..1] OF ARRAY[0..1] OF INT(0..3); END_VAR F := 1; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF ARRAY[0..1] OF INT(1..3); END_VAR
r[0] := F(a);
END_PROGRAM
`,
    "1",
  ],
  [
    "an ARRAY of an enumeration's alias in a block",
    [],
    `TYPE TE : (a1, a2); END_TYPE TYPE AI : INT; END_TYPE
TYPE ST : STRUCT a : INT; END_STRUCT; S2 : STRUCT a : INT; END_STRUCT; AS : ST; AE : TE; A3 : STRING(3); AJ : INT; END_TYPE
FUNCTION_BLOCK FBX VAR_IN_OUT x : ARRAY[0..1] OF ARRAY[0..1] OF AE; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF ARRAY[0..1] OF TE; f : FBX; END_VAR
f(x := a); r[0] := 1;
END_PROGRAM
`,
    "1",
  ],
  [
    "an ARRAY of a STRING's alias",
    [],
    `TYPE TE : (a1, a2); END_TYPE TYPE AI : INT; END_TYPE
TYPE ST : STRUCT a : INT; END_STRUCT; S2 : STRUCT a : INT; END_STRUCT; AS : ST; AE : TE; A3 : STRING(3); AJ : INT; END_TYPE
FUNCTION F : INT VAR_IN_OUT x : ARRAY[0..1] OF A3; END_VAR F := 1; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF STRING(3); END_VAR
r[0] := F(a);
END_PROGRAM
`,
    "1",
  ],
  [
    "values after a call by copy",
    [],
    `TYPE TE : (a1, a2); END_TYPE TYPE AI : INT; END_TYPE
FUNCTION FV : INT VAR_IN_OUT x : ARRAY[0..1] OF AI; END_VAR x[1] := x[0] + 1; FV := x[1]; END_FUNCTION FUNCTION FO : INT VAR_OUTPUT x : ARRAY[0..1] OF AI; END_VAR x[1] := 7; END_FUNCTION FUNCTION FN : INT VAR_IN_OUT x : ARRAY[0..1] OF ARRAY[0..1] OF AI; END_VAR x[1][0] := 6; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; a : ARRAY[0..1] OF INT := [4]; b : ARRAY[0..1] OF INT; c : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
FV(a); r[0] := a[1]; FO(x => b); r[1] := b[1]; FN(c); r[2] := c[1][0];
END_PROGRAM
`,
    "5 7 6",
  ],
  [
    "a TYPE two libraries declare, the other library first",
    [
      [
        "LB",
        `FUNCTION_BLOCK FBI VAR_OUTPUT q : INT := 2; END_VAR END_FUNCTION_BLOCK
`,
      ],
      [
        "LA",
        `FUNCTION_BLOCK FBI VAR_OUTPUT o : INT := 1; END_VAR END_FUNCTION_BLOCK TYPE S1 : STRUCT f : FBI; n : INT := 5; END_STRUCT END_TYPE TYPE E1 : (ea, eb); END_TYPE
`,
      ],
    ],
    `TYPE QA EXTENDS LA.S1 : STRUCT m : INT := 6; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; x : QA; y : LA.S1; END_VAR
r[0] := x.f.o; r[1] := x.n + x.m; x.f(); r[2] := y.f.o;
END_PROGRAM
`,
    "1 11 1",
  ],
  [
    "a TYPE two libraries declare, its own library first",
    [
      [
        "LA",
        `FUNCTION_BLOCK FBI VAR_OUTPUT o : INT := 1; END_VAR END_FUNCTION_BLOCK TYPE S1 : STRUCT f : FBI; n : INT := 5; END_STRUCT END_TYPE TYPE E1 : (ea, eb); END_TYPE
`,
      ],
      [
        "LB",
        `FUNCTION_BLOCK FBI VAR_OUTPUT q : INT := 2; END_VAR END_FUNCTION_BLOCK
`,
      ],
    ],
    `TYPE QA EXTENDS LA.S1 : STRUCT m : INT := 6; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; x : QA; y : LA.S1; END_VAR
r[0] := x.f.o; r[1] := x.n + x.m; x.f(); r[2] := y.f.o;
END_PROGRAM
`,
    "1 11 1",
  ],
  [
    "bare names of two libraries",
    [
      [
        "L1",
        `TYPE QQ : STRUCT z : INT := 8; END_STRUCT END_TYPE FUNCTION_BLOCK FBI VAR_INPUT i : INT := 2; END_VAR END_FUNCTION_BLOCK
`,
      ],
      [
        "L2",
        `TYPE QQ : STRUCT w : INT := 4; END_STRUCT END_TYPE FUNCTION_BLOCK FBI VAR_INPUT i2 : INT := 3; END_VAR END_FUNCTION_BLOCK FUNCTION_BLOCK FBU VAR PUBLIC f : FBI; END_VAR VAR_OUTPUT q : QQ; END_VAR END_FUNCTION_BLOCK FUNCTION FF : QQ END_FUNCTION TYPE AA : ARRAY[0..1] OF QQ; END_TYPE
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; u : FBU; v : FBI; q : QQ; a : AA; w : QQ; END_VAR
r[0] := u.q.w; r[1] := v.i; r[2] := q.z; r[3] := a[1].w; r[4] := FF().w; r[5] := u.f.i2;
END_PROGRAM
`,
    "4 2 8 4 4 3",
  ],
  [
    "a constant made from another library's",
    [
      [
        "LC",
        `VAR_GLOBAL CONSTANT N : INT := 3; KA : ARRAY[0..1] OF INT := [4, 5]; K : INT := 6; END_VAR TYPE Z : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
`,
      ],
      [
        "LD",
        `VAR_GLOBAL CONSTANT GM : INT := LC.N + 1; GA : INT := LC.KA[1]; END_VAR
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..LD.GM] OF INT; END_VAR
a[4] := 1; r[0] := a[4];
END_PROGRAM
`,
    "1",
  ],
  [
    "SIZEOF of a library's STRUCT",
    [
      [
        "LC",
        `VAR_GLOBAL CONSTANT N : INT := 3; KA : ARRAY[0..1] OF INT := [4, 5]; K : INT := 6; END_VAR TYPE Z : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
`,
      ],
      [
        "LD",
        `VAR_GLOBAL CONSTANT GM : INT := LC.N + 1; GA : INT := LC.KA[1]; END_VAR
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : UINT(0..SIZEOF(LC.Z)); END_VAR
a := 1; r[0] := a;
END_PROGRAM
`,
    "1",
  ],
  [
    "a STRING element's length from a library",
    [
      [
        "LC",
        `VAR_GLOBAL CONSTANT N : INT := 3; KA : ARRAY[0..1] OF INT := [4, 5]; K : INT := 6; END_VAR TYPE Z : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
`,
      ],
      [
        "LD",
        `VAR_GLOBAL CONSTANT GM : INT := LC.N + 1; GA : INT := LC.KA[1]; END_VAR
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF STRING(LC.K); END_VAR
a[1] := 'abcdefgh'; r[0] := LEN(a[1]) - 5;
END_PROGRAM
`,
    "1",
  ],
  [
    "a library TYPE with another library's constants",
    [
      [
        "LC",
        `VAR_GLOBAL CONSTANT N : INT := 3; KA : ARRAY[0..1] OF INT := [4, 5]; K : INT := 6; END_VAR TYPE Z : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
`,
      ],
      [
        "LT",
        `TYPE TT : INT(LC.K..9); END_TYPE TYPE TA : ARRAY[0..LC.N] OF INT; END_TYPE TYPE TS : STRUCT s : STRING(LC.K); a : ARRAY[0..LC.N] OF STRING(LC.K); q : INT(LC.K..9) := 7; END_STRUCT END_TYPE
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : LT.TT := 7; b : LT.TA; c : LT.TS; END_VAR
b[3] := 1; c.a[3] := 'abcdefgh'; r[0] := b[3] + LEN(c.a[3]) + a + c.q;
END_PROGRAM
`,
    "21",
  ],
  [
    "a STRING length written as a sum",
    [],
    `VAR_GLOBAL CONSTANT nL : INT := 6; END_VAR
TYPE SX : STRUCT a : STRING(nL + 1); b : ARRAY[0..1] OF STRING(nL - 1); END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : STRING(nL + 1); END_VAR
a := 'abcdefgh'; r[0] := LEN(a);
END_PROGRAM
`,
    "7",
  ],
  [
    "SIZEOF as a STRING length",
    [],
    `VAR_GLOBAL CONSTANT nL : INT := 6; END_VAR
TYPE SX : STRUCT a : STRING(nL + 1); b : ARRAY[0..1] OF STRING(nL - 1); END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : STRING(SIZEOF(DINT)); END_VAR
a := 'abcdefgh'; r[0] := LEN(a);
END_PROGRAM
`,
    "4",
  ],
  [
    "a length in brackets, with a default",
    [],
    `VAR_GLOBAL CONSTANT nL : INT := 6; END_VAR
TYPE SX : STRUCT a : STRING(nL + 1); b : ARRAY[0..1] OF STRING(nL - 1); END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : STRING[nL + 1] := 'abcdefghi'; END_VAR
r[0] := LEN(a);
END_PROGRAM
`,
    "7",
  ],
  [
    "a POINTER TO STRING(n + 1)",
    [],
    `VAR_GLOBAL CONSTANT nL : INT := 6; END_VAR
TYPE SX : STRUCT a : STRING(nL + 1); b : ARRAY[0..1] OF STRING(nL - 1); END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : STRING(nL + 1) := 'abcdefghij'; p : POINTER TO STRING(nL + 1); END_VAR
p := ADR(a); r[0] := LEN(p^);
END_PROGRAM
`,
    "7",
  ],
  [
    "lengths of results, inputs, locals and a TYPE",
    [],
    `VAR_GLOBAL CONSTANT nL : INT := 6; END_VAR FUNCTION FL : STRING(nL + 1) VAR_INPUT s : STRING(nL * 2); END_VAR VAR CONSTANT kk : INT := 2; END_VAR VAR t : STRING(kk + 1); END_VAR t := s; FL := CONCAT(t, s); END_FUNCTION TYPE AS : STRING(nL + 2); END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : AS; END_VAR
a := 'abcdefghijkl'; r[0] := LEN(a); r[1] := LEN(FL('abcdefghijklmnop'));
END_PROGRAM
`,
    "8 7",
  ],
];

const librariesOf = (sources: Array<[string, string]>): StlibArchive[] => {
  const archives: StlibArchive[] = [];
  for (const [name, source] of sources) {
    const built = compileStlib([{ fileName: `${name}.st`, source }], {
      name,
      version: "1.0.0",
      namespace: name.toLowerCase(),
      stNamespace: name,
      dependencies: [...archives],
      features: FEATURES,
    });
    expect(built.errors).toEqual([]);
    archives.push(
      loadStlibArchive(
        JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
      ),
    );
  }
  return archives;
};

describe.skipIf(!hasGpp)("alias members and array elements (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-alias-me-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(RUNS)("%s", (title, libraries, source, expected) => {
    const result = compile(source, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      libraries: librariesOf(libraries),
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const count = expected.split(" ").length;
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `t_${title.replace(/\W/g, "_")}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
    });
    expect(out.trim()).toBe(expected);
  });
});
