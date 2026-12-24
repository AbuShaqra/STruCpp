// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Objects `__NEW` makes for a global, PROPERTYs an initial value sets inside a
 * STRUCT, subranges written in two ways, sizes of references in bounds, and
 * STRING lengths and types of libraries.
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
).features
  // Its blocks and STRUCTs have no enable_dynamic_creation
  .filter((f) => f !== "dynamic_creation_attribute")
  .map((f) => `+${f.replace(/^\+/, "")}`);

/** Title, libraries (each may use the ones before it), program, printed `r`. */
const RUNS: Array<[string, Array<[string, string]>, string, string]> = [
  [
    "a global's object with FB_init",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
VAR_GLOBAL gp : POINTER TO FBN := __NEW(FBN); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := gp^.q;
END_PROGRAM
`,
    "14",
  ],
  [
    "a global's object whose member has FB_init",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FH VAR_OUTPUT f : FBN; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL gp : POINTER TO FH := __NEW(FH); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := gp^.f.q;
END_PROGRAM
`,
    "14",
  ],
  [
    "a global's object with init arguments",
    [],
    `FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK
VAR_GLOBAL k : INT := 6; gp : POINTER TO FBI := __NEW(FBI(p := k + 1)); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := gp^.q;
END_PROGRAM
`,
    "7",
  ],
  [
    "a subrange TYPE beside the subrange written out",
    [],
    `TYPE Z : INT(0..3); Z2 : INT(0..3); Z3 : INT(1..2); END_TYPE
FUNCTION FI : INT VAR_IN_OUT p : ARRAY[0..1] OF ARRAY[0..1] OF Z; END_VAR FI := p[0][0]; p[1][1] := 3; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : ARRAY[0..1] OF ARRAY[0..1] OF INT(0..3) := [[1,2],[1,2]]; END_VAR
r[0] := FI(a); r[1] := a[1][1];
END_PROGRAM
`,
    "1 3",
  ],
  [
    "a subrange written out beside its TYPE",
    [],
    `TYPE Z : INT(0..3); Z2 : INT(0..3); Z3 : INT(1..2); END_TYPE
FUNCTION FI : INT VAR_IN_OUT p : ARRAY[0..1] OF ARRAY[0..1] OF INT(0..3); END_VAR FI := p[0][0]; p[1][1] := 3; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : ARRAY[0..1] OF ARRAY[0..1] OF Z := [[1,2],[1,2]]; END_VAR
r[0] := FI(a); r[1] := a[1][1];
END_PROGRAM
`,
    "1 3",
  ],
  [
    "two TYPEs of one subrange",
    [],
    `TYPE Z : INT(0..3); Z2 : INT(0..3); Z3 : INT(1..2); END_TYPE
FUNCTION FI : INT VAR_IN_OUT p : ARRAY[0..1] OF ARRAY[0..1] OF Z; END_VAR FI := p[0][0]; p[1][1] := 3; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : ARRAY[0..1] OF ARRAY[0..1] OF Z2 := [[1,2],[1,2]]; END_VAR
r[0] := FI(a); r[1] := a[1][1];
END_PROGRAM
`,
    "1 3",
  ],
  [
    "a flat ARRAY of a subrange TYPE",
    [],
    `TYPE Z : INT(0..3); Z2 : INT(0..3); Z3 : INT(1..2); END_TYPE
FUNCTION FI : INT VAR_IN_OUT p : ARRAY[0..1] OF Z; END_VAR FI := p[0]; p[1] := 3; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : ARRAY[0..1] OF INT(0..3) := [1,2]; END_VAR
r[0] := FI(a); r[1] := a[1];
END_PROGRAM
`,
    "1 3",
  ],
  [
    "flat ARRAYs of two TYPEs of one subrange",
    [],
    `TYPE Z : INT(0..3); Z2 : INT(0..3); Z3 : INT(1..2); END_TYPE
FUNCTION FI : INT VAR_IN_OUT p : ARRAY[0..1] OF Z; END_VAR FI := p[0]; p[1] := 3; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : ARRAY[0..1] OF Z2 := [1,2]; END_VAR
r[0] := FI(a); r[1] := a[1];
END_PROGRAM
`,
    "1 3",
  ],
  [
    "SIZEOF of a REFERENCE TO INT in a bound",
    [],
    `TYPE SS : STRUCT a : LREAL; b : INT; END_STRUCT; RI : REFERENCE TO INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; t : INT; v : REFERENCE TO INT REF= t; a : ARRAY[1..SIZEOF(v)] OF BYTE; END_VAR
r[0] := SIZEOF(a); r[1] := SIZEOF(v);
END_PROGRAM
`,
    "2 2",
  ],
  [
    "SIZEOF of a reference to an ARRAY",
    [],
    `TYPE SS : STRUCT a : LREAL; b : INT; END_STRUCT; RI : REFERENCE TO INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; t : ARRAY[0..4] OF INT; v : REFERENCE TO ARRAY[0..4] OF INT REF= t; a : ARRAY[1..SIZEOF(v)] OF BYTE; END_VAR
r[0] := SIZEOF(a); r[1] := SIZEOF(v);
END_PROGRAM
`,
    "10 10",
  ],
  [
    "SIZEOF of a reference to a STRUCT",
    [],
    `TYPE SS : STRUCT a : LREAL; b : INT; END_STRUCT; RI : REFERENCE TO INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; t : SS; v : REFERENCE TO SS REF= t; a : ARRAY[1..SIZEOF(v)] OF BYTE; END_VAR
r[0] := SIZEOF(a); r[1] := SIZEOF(v);
END_PROGRAM
`,
    "16 16",
  ],
  [
    "SIZEOF of an alias of a reference",
    [],
    `TYPE SS : STRUCT a : LREAL; b : INT; END_STRUCT; RI : REFERENCE TO INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; t : INT; v : RI REF= t; a : ARRAY[1..SIZEOF(v)] OF BYTE; END_VAR
r[0] := SIZEOF(a); r[1] := SIZEOF(v);
END_PROGRAM
`,
    "2 2",
  ],
  [
    "SIZEOF of a STRUCT with a reference",
    [],
    `TYPE SS : STRUCT a : LREAL; b : INT; END_STRUCT; RI : REFERENCE TO INT; END_TYPE
TYPE SR : STRUCT x : REFERENCE TO INT; y : BYTE; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; v : SR; a : ARRAY[1..SIZEOF(v)] OF BYTE; END_VAR
r[0] := SIZEOF(a); r[1] := SIZEOF(v);
END_PROGRAM
`,
    "16 16",
  ],
  [
    "an in/out ARRAY of alias elements",
    [],
    `VAR_GLOBAL ga : ARRAY[0..2] OF INT; END_VAR
TYPE AI : INT; TA : ARRAY[0..2] OF AI; END_TYPE
FUNCTION G : INT VAR_IN_OUT a : TA; END_VAR a[1] := 6; G := a[1]; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT;  END_VAR
ga[1] := 5; r[0] := G(ga); r[1] := ga[1];
END_PROGRAM
`,
    "6 6",
  ],
  [
    "an ABSTRACT PROPERTY given both accessors",
    [],
    `FUNCTION_BLOCK ABSTRACT FA PROPERTY ABSTRACT P : INT GET END_GET SET END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA PROPERTY P : INT GET P := 1; END_GET SET ; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.P;
END_PROGRAM
`,
    "1",
  ],
  [
    "its accessors given by two blocks",
    [],
    `FUNCTION_BLOCK ABSTRACT FA PROPERTY ABSTRACT P : INT GET END_GET SET END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FM EXTENDS FA PROPERTY P : INT SET ; END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FM PROPERTY P : INT GET P := 1; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.P;
END_PROGRAM
`,
    "1",
  ],
  [
    "a PROPERTY set in a STRUCT's initial value",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : FBN := (pr := 6); s : SI := (f := (pr := 6)); END_VAR
r[0] := a.q; r[1] := s.f.q;
END_PROGRAM
`,
    "6 6",
  ],
  [
    "in an ARRAY of a STRUCT",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
TYPE SI : STRUCT f : ARRAY[0..1] OF FBN; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; s : SI := (f := [(pr := 6), (pr := 7)]); END_VAR
r[0] := s.f[0].q; r[1] := s.f[1].q;
END_PROGRAM
`,
    "6 7",
  ],
  [
    "in an ARRAY of STRUCTs",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; s : ARRAY[0..1] OF SI := [(f := (pr := 6)), (f := (pr := 7))]; END_VAR
r[0] := s[0].f.q; r[1] := s[1].f.q;
END_PROGRAM
`,
    "6 7",
  ],
  [
    "in a block's member",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FH VAR_INPUT f : FBN; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; h : FH := (f := (pr := 6)); END_VAR
r[0] := h.f.q;
END_PROGRAM
`,
    "6",
  ],
  [
    "in a STRUCT of a STRUCT",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; END_STRUCT; SO : STRUCT i : SI; k : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; s : SO := (k := 3, i := (f := (pr := 6))); END_VAR
r[0] := s.i.f.q; r[1] := s.k;
END_PROGRAM
`,
    "6 3",
  ],
  [
    "in a field's default",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; END_STRUCT; SO : STRUCT i : SI := (f := (pr := 6)); END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s : SO; END_VAR
r[0] := s.i.f.q;
END_PROGRAM
`,
    "6",
  ],
  [
    "in a global STRUCT",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; END_STRUCT END_TYPE
VAR_GLOBAL s : SI := (f := (pr := 6)); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := s.f.q;
END_PROGRAM
`,
    "6",
  ],
  [
    "an index with a call in S= behind a call",
    [],
    `VAR_GLOBAL gn : INT; END_VAR
FUNCTION N : INT gn := gn + 1; N := gn; END_FUNCTION
TYPE SB : STRUCT a : ARRAY[0..5] OF BOOL; END_STRUCT END_TYPE
FUNCTION_BLOCK FB VAR s : SB; c : INT; END_VAR METHOD M : REFERENCE TO SB c := c + 1; M REF= s; END_METHOD METHOD C1 : INT C1 := c; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; f : FB; a : ARRAY[0..5] OF BOOL; END_VAR
f.M().a[N()] S= FALSE; r[0] := gn; a[N()] S= FALSE; r[1] := gn; r[2] := f.C1(); f.M().a[N()] S= TRUE; r[3] := gn; r[4] := f.C1();
END_PROGRAM
`,
    "1 2 1 3 2",
  ],
  [
    "a STRING length that begins with a parenthesis",
    [],
    `VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s : STRING(( K + 1) * 2); END_VAR
s := '1234567890'; r[0] := LEN(s);
END_PROGRAM
`,
    "8",
  ],
  [
    "a length in two pairs of parentheses",
    [],
    `VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s : STRING((K)); END_VAR
s := '1234567890'; r[0] := LEN(s);
END_PROGRAM
`,
    "3",
  ],
  [
    "a length in brackets that begins with one",
    [],
    `VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s : STRING[(K + 1) * 2]; END_VAR
s := '1234567890'; r[0] := LEN(s);
END_PROGRAM
`,
    "8",
  ],
  [
    "a library block's ARRAY of a hidden TYPE",
    [
      [
        "LA",
        `TYPE T1 : STRUCT a : INT := 1; END_STRUCT END_TYPE
`,
      ],
      [
        "LB",
        `TYPE T1 : STRUCT b : DINT := 2; END_STRUCT; SQ : STRUCT arr : ARRAY[0..1] OF T1; END_STRUCT END_TYPE
FUNCTION_BLOCK FB1 VAR_OUTPUT arr : ARRAY[0..1] OF T1; t : T1; p : ARRAY[0..1] OF POINTER TO T1; END_VAR p[0] := ADR(t); END_FUNCTION_BLOCK
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : LB.FB1; END_VAR
r[0] := f.arr[1].b;
END_PROGRAM
`,
    "2",
  ],
  [
    "a library STRUCT's ARRAY of a hidden TYPE",
    [
      [
        "LA",
        `TYPE T1 : STRUCT a : INT := 1; END_STRUCT END_TYPE
`,
      ],
      [
        "LB",
        `TYPE T1 : STRUCT b : DINT := 2; END_STRUCT; SQ : STRUCT arr : ARRAY[0..1] OF T1; END_STRUCT END_TYPE
FUNCTION_BLOCK FB1 VAR_OUTPUT arr : ARRAY[0..1] OF T1; t : T1; p : ARRAY[0..1] OF POINTER TO T1; END_VAR p[0] := ADR(t); END_FUNCTION_BLOCK
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : LB.SQ; END_VAR
r[0] := f.arr[1].b;
END_PROGRAM
`,
    "2",
  ],
  [
    "a library's ARRAY of pointers to a hidden TYPE",
    [
      [
        "LA",
        `TYPE T1 : STRUCT a : INT := 1; END_STRUCT END_TYPE
`,
      ],
      [
        "LB",
        `TYPE T1 : STRUCT b : DINT := 2; END_STRUCT; SQ : STRUCT arr : ARRAY[0..1] OF T1; END_STRUCT END_TYPE
FUNCTION_BLOCK FB1 VAR_OUTPUT arr : ARRAY[0..1] OF T1; t : T1; p : ARRAY[0..1] OF POINTER TO T1; END_VAR p[0] := ADR(t); END_FUNCTION_BLOCK
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : LB.FB1; END_VAR
f(); r[0] := f.p[0]^.b;
END_PROGRAM
`,
    "2",
  ],
  [
    "a STRUCT input's default with a PROPERTY",
    [],
    `FUNCTION_BLOCK FBN
VAR_INPUT q : INT := 1; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD
PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY
END_FUNCTION_BLOCK
TYPE S1 : STRUCT f : FBN; END_STRUCT END_TYPE
FUNCTION G : INT
VAR_INPUT s : S1 := (f := (pr := 2)); END_VAR
G := s.f.q;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := G();
END_PROGRAM
`,
    "2",
  ],
  [
    "the same of a METHOD",
    [],
    `FUNCTION_BLOCK FBN
VAR_INPUT q : INT := 1; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD
PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY
END_FUNCTION_BLOCK
TYPE S1 : STRUCT f : FBN; END_STRUCT END_TYPE
FUNCTION_BLOCK H
METHOD M : INT VAR_INPUT s : S1 := (f := (pr := 2)); END_VAR M := s.f.q; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; h : H; END_VAR
r[0] := h.M();
END_PROGRAM
`,
    "2",
  ],
  [
    "a block input's default with a PROPERTY",
    [],
    `FUNCTION_BLOCK FBN
VAR_INPUT q : INT := 1; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD
PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY
END_FUNCTION_BLOCK
TYPE S1 : STRUCT f : FBN; END_STRUCT END_TYPE
FUNCTION G : INT
VAR_INPUT s : FBN := (pr := 2); END_VAR
G := s.q;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := G();
END_PROGRAM
`,
    "2",
  ],
  [
    "inner lists that leave elements out",
    [],
    `FUNCTION_BLOCK FBN
VAR_INPUT q : INT := 1; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD
PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY
END_FUNCTION_BLOCK
TYPE S1 : STRUCT f : FBN; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; f : ARRAY[0..1] OF ARRAY[0..1] OF S1 := [[(f := (pr := 6))], [(f := (pr := 8))]]; END_VAR
r[0] := f[0][0].f.q; r[1] := f[0][1].f.q; r[2] := f[1][0].f.q; r[3] := f[1][1].f.q;
END_PROGRAM
`,
    "6 14 8 14",
  ],
  [
    "the same of blocks",
    [],
    `FUNCTION_BLOCK FBN
VAR_INPUT q : INT := 1; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD
PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY
END_FUNCTION_BLOCK
TYPE S1 : STRUCT f : FBN; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; f : ARRAY[0..1] OF ARRAY[0..1] OF FBN := [[(pr := 6)], [(pr := 8)]]; END_VAR
r[0] := f[0][0].q; r[1] := f[0][1].q; r[2] := f[1][0].q; r[3] := f[1][1].q;
END_PROGRAM
`,
    "6 14 8 14",
  ],
  [
    "SUPER^.P := past an ABSTRACT GET",
    [],
    `FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY P : INT GET P := v; END_GET SET v := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FB1 EXTENDS FA
PROPERTY ABSTRACT P : INT GET END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FB1
PROPERTY P : INT GET P := v * 2; END_GET SET SUPER^.P := P + 1; END_SET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FC; END_VAR
d.P := 3; r[0] := d.P;
END_PROGRAM
`,
    "8",
  ],
  [
    "an index before the last step of S= FALSE",
    [],
    `TYPE SB : STRUCT f : BOOL; END_STRUCT; SX : STRUCT b : ARRAY[0..1] OF SB; END_STRUCT; END_TYPE
VAR_GLOBAL n : INT; g : SX; END_VAR
FUNCTION N1 : INT n := n + 1; N1 := 1; END_FUNCTION
FUNCTION_BLOCK FQ
METHOD M : REFERENCE TO SX M REF= g; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FQ; END_VAR
f.M().b[N1()].f S= FALSE; r[0] := n;
f.M().b[N1()].f S= TRUE; r[1] := n;
END_PROGRAM
`,
    "1 2",
  ],
  [
    "a STRUCT member that is an ARRAY OF ARRAY",
    [],
    `FUNCTION_BLOCK FBN
VAR_INPUT q : INT := 1; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD
PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY
END_FUNCTION_BLOCK
TYPE S1 : STRUCT f : FBN; END_STRUCT END_TYPE
TYPE S3 : STRUCT b : ARRAY[0..1] OF ARRAY[0..1] OF FBN; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; s : S3 := (b := [[(pr := 4), (pr := 5)], [(pr := 6), (pr := 7)]]); END_VAR
r[0] := s.b[0][1].q; r[1] := s.b[1][0].q;
END_PROGRAM
`,
    "5 6",
  ],
  [
    "a two-dimensional ARRAY",
    [],
    `FUNCTION_BLOCK FBN VAR_INPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; f : ARRAY[0..1,0..1] OF FBN := [(pr := 1), (pr := 2), (pr := 3)]; END_VAR
r[0] := f[0,0].q; r[1] := f[0,1].q; r[2] := f[1,0].q; r[3] := f[1,1].q;
END_PROGRAM
`,
    "1 2 3 14",
  ],
  [
    "a repeated inner list",
    [],
    `FUNCTION_BLOCK FBN VAR_INPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; f : ARRAY[0..1] OF ARRAY[0..2] OF FBN := [2([(pr := 1), 2((pr := 2))])]; END_VAR
r[0] := f[0][0].q; r[1] := f[0][2].q; r[2] := f[1][0].q; r[3] := f[1][1].q;
END_PROGRAM
`,
    "1 2 1 2",
  ],
  [
    "ARRAYs inside STRUCTs inside ARRAYs",
    [],
    `FUNCTION_BLOCK FBN VAR_INPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := q * 10 + 4; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
TYPE S1 : STRUCT f : ARRAY[0..1] OF FBN; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; f : ARRAY[0..1] OF ARRAY[0..1] OF S1 := [[(f := [(pr := 1)])], [(f := [(pr := 3), (pr := 4)]), (f := [(q := 2), (pr := 5)])]]; END_VAR
r[0] := f[0][0].f[0].q; r[1] := f[1][0].f[1].q; r[2] := f[1][1].f[1].q; r[3] := f[1][1].f[0].q; r[4] := f[0][1].f[1].q;
END_PROGRAM
`,
    "1 4 5 24 14",
  ],
  [
    "calls binding a METHOD's outputs its base or INTERFACE names otherwise",
    [],
    `TYPE AI : INT; END_TYPE TYPE S5 : STRING(5); END_TYPE TYPE SB : STRUCT s : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT VAR_OUTPUT x : INT; y, z : INT; END_VAR END_METHOD METHOD ABSTRACT N : INT VAR_OUTPUT x : STRING(5); END_VAR END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA METHOD M : INT VAR_OUTPUT x : AI; y, z : AI; END_VAR M := 5; x := 1; y := 2; z := 3; END_METHOD METHOD N : INT VAR_OUTPUT x : S5; END_VAR x := 'ab'; END_METHOD METHOD K : INT VAR v : AI; w : INT; END_VAR M(x => v, y => w); K := v * 10 + w; END_METHOD END_FUNCTION_BLOCK
INTERFACE IA METHOD M : INT VAR_OUTPUT x : INT; END_VAR END_METHOD END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS IA METHOD M : INT VAR_OUTPUT x : AI; END_VAR M := 5; x := 1; END_METHOD END_FUNCTION_BLOCK
VAR_GLOBAL gi : INT; ga : AI; END_VAR
PROGRAM Main
VAR r : ARRAY[0..9] OF DINT; d : FD; p : POINTER TO FA; v : INT; a : AI; f : FI; i : IA; sb : SB; ar : ARRAY[0..1] OF INT; s5 : STRING(5); ss : S5; s : STRING; END_VAR
p := ADR(d); i := f; p^.M(x => v); r[0] := v; v := 0; p^.M(x => a, z => v); r[1] := a * 10 + v; d.M(x => v); r[2] := v; d.M(x => a, z => sb.s); r[3] := a + sb.s; f.M(x => v); r[4] := v; f.M(x => a); i.M(x => ar[1]); r[5] := a + ar[1]; IF d.M(x => gi) = 5 THEN r[6] := gi; END_IF d.M(x => ga); r[7] := ga; d.N(x => s5); d.N(x => ss); p^.N(x => s); IF s = 'ab' AND s5 = ss AND s5 = 'ab' THEN r[8] := 1; END_IF r[9] := d.K();
END_PROGRAM
`,
    "1 13 1 4 1 2 1 1 1 12",
  ],
  [
    "the same outputs bound by position",
    [],
    `TYPE AI : INT; END_TYPE TYPE S5 : STRING(5); END_TYPE TYPE SB : STRUCT s : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT VAR_OUTPUT x : INT; y, z : INT; END_VAR END_METHOD METHOD ABSTRACT N : INT VAR_OUTPUT x : STRING(5); END_VAR END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA METHOD M : INT VAR_OUTPUT x : AI; y, z : AI; END_VAR M := 5; x := 1; y := 2; z := 3; END_METHOD METHOD N : INT VAR_OUTPUT x : S5; END_VAR x := 'ab'; END_METHOD METHOD K : INT VAR v : AI; w : INT; END_VAR M(x => v, y => w); K := v * 10 + w; END_METHOD END_FUNCTION_BLOCK
INTERFACE IA METHOD M : INT VAR_OUTPUT x : INT; END_VAR END_METHOD END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS IA METHOD M : INT VAR_OUTPUT x : AI; END_VAR M := 5; x := 1; END_METHOD END_FUNCTION_BLOCK
VAR_GLOBAL gi : INT; ga : AI; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; v : INT; a : AI; w : INT; END_VAR
d.M(v, a, w); r[0] := v * 100 + a * 10 + w;
END_PROGRAM
`,
    "123",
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

describe.skipIf(!hasGpp)("initial values of new objects (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-initial--"));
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
