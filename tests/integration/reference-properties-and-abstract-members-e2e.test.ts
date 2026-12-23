// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * ABSTRACT, FINAL and OVERRIDE PROPERTYs, PROPERTYs that return a reference,
 * GET calls of stored results, set and reset assignments, FB_init argument
 * lists and STRUCT defaults a library records.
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
    "ABSTRACT and OVERRIDE PROPERTYs",
    [],
    `FUNCTION_BLOCK ABSTRACT FA VAR PUBLIC z : INT; END_VAR PROPERTY PUBLIC ABSTRACT V : INT GET END_GET SET END_SET END_PROPERTY PROPERTY ABSTRACT PUBLIC W : INT GET END_GET END_PROPERTY PROPERTY PUBLIC FINAL X1 : INT GET X1 := V + 1; END_GET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FB2 EXTENDS FA PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := V * 2; END_SET END_PROPERTY PROPERTY PUBLIC W : INT GET W := 8; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; f1 : FB2; q : REFERENCE TO FA; END_VAR
q REF= f1; q.V := 3; r[0] := q.V; r[1] := f1.W; r[2] := f1.X1;
END_PROGRAM
`,
    "6 8 7",
  ],
  [
    "a PROPERTY named as its modifier",
    [],
    `FUNCTION_BLOCK FC PROPERTY FINAL : INT GET FINAL := 3; END_GET END_PROPERTY PROPERTY PUBLIC Override : INT GET Override := 4; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f1 : FC; END_VAR
r[0] := f1.FINAL + f1.Override;
END_PROGRAM
`,
    "7",
  ],
  [
    "a pointer, a reference and an in/out of an ABSTRACT block",
    [],
    `FUNCTION_BLOCK ABSTRACT FA METHOD PUBLIC ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FB3 EXTENDS FA METHOD PUBLIC M : INT M := 4; END_METHOD END_FUNCTION_BLOCK FUNCTION FIO : INT VAR_IN_OUT q : FA; END_VAR FIO := q.M(); END_FUNCTION FUNCTION FP : INT VAR_INPUT q : POINTER TO FA; END_VAR FP := q^.M(); END_FUNCTION FUNCTION FR : INT VAR_INPUT q : REFERENCE TO FA; END_VAR FR := q.M(); END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; f1 : FB3; pa : ARRAY[0..1] OF POINTER TO FA; ra : ARRAY[0..1] OF REFERENCE TO FA; END_VAR
r[0] := FIO(f1); r[1] := FP(ADR(f1)); r[2] := FR(f1); pa[1] := ADR(f1); r[3] := pa[1]^.M(); ra[1] REF= f1; r[4] := ra[1].M();
END_PROGRAM
`,
    "4 4 4 4 4",
  ],
  [
    "a block behind a PROPERTY of a REFERENCE TO",
    [],
    `FUNCTION_BLOCK FB1 VAR_INPUT i : INT; b : BOOL; END_VAR VAR_OUTPUT o : INT; END_VAR o := i; END_FUNCTION_BLOCK TYPE SR : STRUCT rf : REFERENCE TO FB1; a : ARRAY[0..1] OF REFERENCE TO FB1; END_STRUCT END_TYPE TYPE SO : STRUCT s : SR; END_STRUCT END_TYPE FUNCTION_BLOCK FP VAR PUBLIC z : SR; y : SO; n : INT; END_VAR PROPERTY PUBLIC S1 : SR GET n := n + 1; S1 := z; END_GET END_PROPERTY PROPERTY PUBLIC S2 : SO GET S2 := y; END_GET END_PROPERTY METHOD PUBLIC Me S1.rf(i := 9); END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; p1 : FP; f1 : FB1; f2 : FB1; k : INT; END_VAR
p1.z.rf REF= f1; p1.y.s.rf REF= f2; p1.z.a[1] REF= f2; p1.S1.rf(i := 2); r[0] := f1.o; r[1] := p1.n; p1.S2.s.rf(i := 3, o => k); r[2] := f2.o + k; p1.Me(); r[3] := f1.o; p1.S1.a[1](i := 7); r[4] := f2.o;
END_PROGRAM
`,
    "2 1 6 9 7",
  ],
  [
    "a library's PROPERTY of a REFERENCE TO a block",
    [
      [
        "LX",
        `FUNCTION_BLOCK FB1 VAR_INPUT i : INT; b : BOOL; END_VAR VAR_OUTPUT o : INT; END_VAR o := i; END_FUNCTION_BLOCK TYPE SR : STRUCT rf : REFERENCE TO FB1; a : ARRAY[0..1] OF REFERENCE TO FB1; END_STRUCT END_TYPE TYPE SO : STRUCT s : SR; END_STRUCT END_TYPE FUNCTION_BLOCK FP VAR PUBLIC z : SR; y : SO; n : INT; END_VAR PROPERTY PUBLIC S1 : SR GET n := n + 1; S1 := z; END_GET END_PROPERTY PROPERTY PUBLIC S2 : SO GET S2 := y; END_GET END_PROPERTY METHOD PUBLIC Me S1.rf(i := 9); END_METHOD END_FUNCTION_BLOCK
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; p1 : FP; f1 : FB1; END_VAR
p1.z.rf REF= f1; p1.S1.rf(i := 2); r[0] := f1.o;
END_PROGRAM
`,
    "2",
  ],
  [
    "one GET for each read",
    [],
    `FUNCTION_BLOCK FB1 VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := i; END_FUNCTION_BLOCK TYPE SC : STRUCT ca : ARRAY[0..1] OF FB1; pc : POINTER TO FB1; END_STRUCT END_TYPE FUNCTION_BLOCK FA VAR PUBLIC n : INT; z : SC; f : FB1; ar : ARRAY[0..1] OF FB1; END_VAR PROPERTY PUBLIC S : REFERENCE TO SC GET n := n + 1; S REF= z; END_GET END_PROPERTY PROPERTY PUBLIC PD : POINTER TO FB1 GET n := n + 1; PD := ADR(f); END_GET END_PROPERTY PROPERTY PUBLIC AD : REFERENCE TO ARRAY[0..1] OF FB1 GET n := n + 1; AD REF= ar; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; a : FA; k : INT; END_VAR
a.S.ca[1](i := 4, o => k); r[0] := k; r[1] := a.n; r[2] := a.z.ca[1].o; a.PD^(i := 5, o => k); r[3] := k; r[4] := a.n; a.AD[1](i := 6, o => k); r[5] := k; r[6] := a.n; r[7] := a.ar[1].o;
END_PROGRAM
`,
    "4 1 4 5 2 6 3 6",
  ],
  [
    "an optional M() without effect",
    [],
    `FUNCTION_BLOCK FT VAR_INPUT b : BOOL; i : INT; w : WORD; END_VAR VAR z : BOOL; END_VAR PROPERTY PUBLIC P : BOOL GET P := z; END_GET SET z := P; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FH VAR PUBLIC t : FT; n : INT; END_VAR METHOD PUBLIC M : REFERENCE TO FT VAR_INPUT k : INT; END_VAR n := n + 1; M REF= t; END_METHOD METHOD PUBLIC MB : REFERENCE TO BOOL n := n + 1; MB REF= t.b; END_METHOD METHOD PUBLIC Own THIS^.t.b S= TRUE; THIS^.M().i := 3; THIS^.M().b R= TRUE; THIS^.t.w.3 S= TRUE; THIS^.t.P S= TRUE; END_METHOD END_FUNCTION_BLOCK FUNCTION FF : BOOL VAR_IN_OUT q : INT; END_VAR q := q + 1; FF := TRUE; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; h : FH; x : BOOL; k : INT; b : BOOL; END_VAR
h.M().b S= x; r[0] := BOOL_TO_INT(h.t.b); r[1] := h.n;
END_PROGRAM
`,
    "0 1",
  ],
  [
    "a BOOL result in a condition",
    [],
    `FUNCTION_BLOCK FT VAR_INPUT b : BOOL; i : INT; w : WORD; END_VAR VAR z : BOOL; END_VAR PROPERTY PUBLIC P : BOOL GET P := z; END_GET SET z := P; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FH VAR PUBLIC t : FT; n : INT; END_VAR METHOD PUBLIC M : REFERENCE TO FT VAR_INPUT k : INT; END_VAR n := n + 1; M REF= t; END_METHOD METHOD PUBLIC MB : REFERENCE TO BOOL n := n + 1; MB REF= t.b; END_METHOD METHOD PUBLIC Own THIS^.t.b S= TRUE; THIS^.M().i := 3; THIS^.M().b R= TRUE; THIS^.t.w.3 S= TRUE; THIS^.t.P S= TRUE; END_METHOD END_FUNCTION_BLOCK FUNCTION FF : BOOL VAR_IN_OUT q : INT; END_VAR q := q + 1; FF := TRUE; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; h : FH; x : BOOL; k : INT; b : BOOL; END_VAR
h.MB() S= TRUE; r[0] := BOOL_TO_INT(h.t.b); r[1] := h.n;
END_PROGRAM
`,
    "1 1",
  ],
  [
    "a bit of a result",
    [],
    `FUNCTION_BLOCK FT VAR_INPUT b : BOOL; i : INT; w : WORD; END_VAR VAR z : BOOL; END_VAR PROPERTY PUBLIC P : BOOL GET P := z; END_GET SET z := P; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FH VAR PUBLIC t : FT; n : INT; END_VAR METHOD PUBLIC M : REFERENCE TO FT VAR_INPUT k : INT; END_VAR n := n + 1; M REF= t; END_METHOD METHOD PUBLIC MB : REFERENCE TO BOOL n := n + 1; MB REF= t.b; END_METHOD METHOD PUBLIC Own THIS^.t.b S= TRUE; THIS^.M().i := 3; THIS^.M().b R= TRUE; THIS^.t.w.3 S= TRUE; THIS^.t.P S= TRUE; END_METHOD END_FUNCTION_BLOCK FUNCTION FF : BOOL VAR_IN_OUT q : INT; END_VAR q := q + 1; FF := TRUE; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; h : FH; x : BOOL; k : INT; b : BOOL; END_VAR
h.M().w.2 S= TRUE; r[0] := h.t.w; r[1] := h.n;
END_PROGRAM
`,
    "4 1",
  ],
  [
    "an own METHOD",
    [],
    `FUNCTION_BLOCK FT VAR_INPUT b : BOOL; i : INT; w : WORD; END_VAR VAR z : BOOL; END_VAR PROPERTY PUBLIC P : BOOL GET P := z; END_GET SET z := P; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FH VAR PUBLIC t : FT; n : INT; END_VAR METHOD PUBLIC M : REFERENCE TO FT VAR_INPUT k : INT; END_VAR n := n + 1; M REF= t; END_METHOD METHOD PUBLIC MB : REFERENCE TO BOOL n := n + 1; MB REF= t.b; END_METHOD METHOD PUBLIC Own THIS^.t.b S= TRUE; THIS^.M().i := 3; THIS^.M().b R= TRUE; THIS^.t.w.3 S= TRUE; THIS^.t.P S= TRUE; END_METHOD END_FUNCTION_BLOCK FUNCTION FF : BOOL VAR_IN_OUT q : INT; END_VAR q := q + 1; FF := TRUE; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; h : FH; x : BOOL; k : INT; b : BOOL; END_VAR
h.Own(); r[0] := BOOL_TO_INT(h.t.b); r[1] := h.n; r[2] := h.t.i; r[3] := h.t.w; r[4] := BOOL_TO_INT(h.t.P);
END_PROGRAM
`,
    "0 2 3 8 1",
  ],
  [
    "ADR of a block's member",
    [],
    `TYPE E3 : (z0, z1, z2) INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..9] OF BYTE := [0,1,2,3,4,5,6,7,8,9]; q : POINTER TO BYTE; e : E3 := z2; x : __XWORD; pv : PVOID; k : INT := 1; END_VAR
q := ADR(a) + e; r[0] := q^;
END_PROGRAM
`,
    "2",
  ],
  [
    "differences of addresses",
    [],
    `TYPE E3 : (z0, z1, z2) INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..9] OF BYTE := [0,1,2,3,4,5,6,7,8,9]; q : POINTER TO BYTE; e : E3 := z2; x : __XWORD; pv : PVOID; k : INT := 1; END_VAR
q := ADR(a[8]) - e; r[0] := q^;
END_PROGRAM
`,
    "6",
  ],
  [
    "an address in a PVOID",
    [],
    `TYPE E3 : (z0, z1, z2) INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..9] OF BYTE := [0,1,2,3,4,5,6,7,8,9]; q : POINTER TO BYTE; e : E3 := z2; x : __XWORD; pv : PVOID; k : INT := 1; END_VAR
pv := ADR(a); pv := pv + e; q := pv; r[0] := q^;
END_PROGRAM
`,
    "2",
  ],
  [
    "an address in a product",
    [],
    `TYPE E3 : (z0, z1, z2) INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..9] OF BYTE := [0,1,2,3,4,5,6,7,8,9]; q : POINTER TO BYTE; e : E3 := z2; x : __XWORD; pv : PVOID; k : INT := 1; END_VAR
q := ADR(a) + e * 2; r[0] := q^;
END_PROGRAM
`,
    "4",
  ],
  [
    "a STRING output into a shorter variable",
    [],
    `FUNCTION FI : INT VAR_IN_OUT o : INT; END_VAR FI := o; o := o + 1; END_FUNCTION FUNCTION FO1 : INT VAR_OUTPUT ou : INT; END_VAR ou := 9; FO1 := 1; END_FUNCTION TYPE SW : STRUCT w : WORD; n : INT; END_STRUCT END_TYPE FUNCTION_BLOCK FO VAR_OUTPUT ou : INT := 9; b : BOOL := TRUE; s : INT(0..9) := 4; END_VAR METHOD PUBLIC M VAR_OUTPUT q : INT; END_VAR q := 8; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; i9 : INT; f1 : FO; k : INT := 1; m : ARRAY[0..4,0..4] OF INT; w : ARRAY[0..4,0..4] OF SW; z : ARRAY[0..4,0..4] OF INT(0..9); pm : POINTER TO ARRAY[0..4,0..4] OF INT; END_VAR
f1(ou => m[FI(k), FI(k)]); r[0] := m[1,2]; r[1] := m[2,1]; r[2] := k;
END_PROGRAM
`,
    "9 0 3",
  ],
  [
    "a METHOD's output",
    [],
    `FUNCTION FI : INT VAR_IN_OUT o : INT; END_VAR FI := o; o := o + 1; END_FUNCTION FUNCTION FO1 : INT VAR_OUTPUT ou : INT; END_VAR ou := 9; FO1 := 1; END_FUNCTION TYPE SW : STRUCT w : WORD; n : INT; END_STRUCT END_TYPE FUNCTION_BLOCK FO VAR_OUTPUT ou : INT := 9; b : BOOL := TRUE; s : INT(0..9) := 4; END_VAR METHOD PUBLIC M VAR_OUTPUT q : INT; END_VAR q := 8; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; i9 : INT; f1 : FO; k : INT := 1; m : ARRAY[0..4,0..4] OF INT; w : ARRAY[0..4,0..4] OF SW; z : ARRAY[0..4,0..4] OF INT(0..9); pm : POINTER TO ARRAY[0..4,0..4] OF INT; END_VAR
f1.M(q => m[FI(k), FI(k)]); r[0] := m[1,2]; r[1] := m[2,1]; r[2] := k;
END_PROGRAM
`,
    "8 0 3",
  ],
  [
    "an output into a bit",
    [],
    `FUNCTION FI : INT VAR_IN_OUT o : INT; END_VAR FI := o; o := o + 1; END_FUNCTION FUNCTION FO1 : INT VAR_OUTPUT ou : INT; END_VAR ou := 9; FO1 := 1; END_FUNCTION TYPE SW : STRUCT w : WORD; n : INT; END_STRUCT END_TYPE FUNCTION_BLOCK FO VAR_OUTPUT ou : INT := 9; b : BOOL := TRUE; s : INT(0..9) := 4; END_VAR METHOD PUBLIC M VAR_OUTPUT q : INT; END_VAR q := 8; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; i9 : INT; f1 : FO; k : INT := 1; m : ARRAY[0..4,0..4] OF INT; w : ARRAY[0..4,0..4] OF SW; z : ARRAY[0..4,0..4] OF INT(0..9); pm : POINTER TO ARRAY[0..4,0..4] OF INT; END_VAR
f1(b => w[FI(k), FI(k)].w.2); r[0] := w[1,2].w; r[1] := k;
END_PROGRAM
`,
    "4 3",
  ],
  [
    "an output into an enumeration",
    [],
    `FUNCTION FI : INT VAR_IN_OUT o : INT; END_VAR FI := o; o := o + 1; END_FUNCTION FUNCTION FO1 : INT VAR_OUTPUT ou : INT; END_VAR ou := 9; FO1 := 1; END_FUNCTION TYPE SW : STRUCT w : WORD; n : INT; END_STRUCT END_TYPE FUNCTION_BLOCK FO VAR_OUTPUT ou : INT := 9; b : BOOL := TRUE; s : INT(0..9) := 4; END_VAR METHOD PUBLIC M VAR_OUTPUT q : INT; END_VAR q := 8; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; i9 : INT; f1 : FO; k : INT := 1; m : ARRAY[0..4,0..4] OF INT; w : ARRAY[0..4,0..4] OF SW; z : ARRAY[0..4,0..4] OF INT(0..9); pm : POINTER TO ARRAY[0..4,0..4] OF INT; END_VAR
f1(EN := TRUE, ou => m[FI(k), FI(k)]); r[0] := m[1,2]; r[1] := k;
END_PROGRAM
`,
    "9 3",
  ],
  [
    "one init argument, in a library",
    [
      [
        "LX",
        `FUNCTION_BLOCK FF VAR z : INT; END_VAR VAR_INPUT i1 : INT := 3; END_VAR METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR z := 5; END_METHOD PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY PROPERTY PUBLIC W : INT GET W := z; END_GET SET z := z * 10 + W; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FE EXTENDS FF END_FUNCTION_BLOCK FUNCTION_BLOCK FA VAR z : INT; END_VAR METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR z := k; END_METHOD PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FN VAR z : INT := 1; END_VAR PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY END_FUNCTION_BLOCK
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f1 : FF := (V := 2); END_VAR
r[0] := f1.V;
END_PROGRAM
`,
    "52",
  ],
  [
    "a block that extends another",
    [],
    `FUNCTION_BLOCK FF VAR z : INT; END_VAR VAR_INPUT i1 : INT := 3; END_VAR METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR z := 5; END_METHOD PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY PROPERTY PUBLIC W : INT GET W := z; END_GET SET z := z * 10 + W; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FE EXTENDS FF END_FUNCTION_BLOCK FUNCTION_BLOCK FA VAR z : INT; END_VAR METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR z := k; END_METHOD PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FN VAR z : INT := 1; END_VAR PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f1 : FE := (V := 2); END_VAR
r[0] := f1.V;
END_PROGRAM
`,
    "52",
  ],
  [
    "init arguments of each element",
    [
      [
        "LX",
        `FUNCTION_BLOCK FF VAR z : INT; END_VAR VAR_INPUT i1 : INT := 3; END_VAR METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR z := 5; END_METHOD PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY PROPERTY PUBLIC W : INT GET W := z; END_GET SET z := z * 10 + W; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FE EXTENDS FF END_FUNCTION_BLOCK FUNCTION_BLOCK FA VAR z : INT; END_VAR METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR z := k; END_METHOD PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FN VAR z : INT := 1; END_VAR PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY END_FUNCTION_BLOCK
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a1 : ARRAY[0..1] OF FA[(k := 7), (k := 8)] := [(V := 2), (V := 3)]; END_VAR
r[0] := a1[0].V; r[1] := a1[1].V;
END_PROGRAM
`,
    "72 83",
  ],
  [
    "an element left out",
    [],
    `FUNCTION_BLOCK FF VAR z : INT; END_VAR VAR_INPUT i1 : INT := 3; END_VAR METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR z := 5; END_METHOD PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY PROPERTY PUBLIC W : INT GET W := z; END_GET SET z := z * 10 + W; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FE EXTENDS FF END_FUNCTION_BLOCK FUNCTION_BLOCK FA VAR z : INT; END_VAR METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR z := k; END_METHOD PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FN VAR z : INT := 1; END_VAR PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := z * 10 + V; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a1 : ARRAY[0..2] OF FF := [(V := 2)]; END_VAR
r[0] := a1[0].V; r[1] := a1[1].V;
END_PROGRAM
`,
    "52 5",
  ],
  [
    "a library enumeration as a default",
    [
      [
        "LX",
        `TYPE CHAR : (C1, C2); END_TYPE
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; c0 : CHAR := CHAR.C2; END_VAR
r[0] := c0;
END_PROGRAM
`,
    "1",
  ],
  [
    "a subrange without a default",
    [
      [
        "LX",
        `TYPE CHAR : INT(1..5); END_TYPE
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; c0 : CHAR; END_VAR
r[0] := c0; c0 := 4; r[1] := c0 + 1;
END_PROGRAM
`,
    "1 5",
  ],
  [
    "a member after a subrange",
    [
      [
        "LX",
        `TYPE CHAR : INT(1..5); END_TYPE
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; c0 : CHAR; n : INT; END_VAR
c0 := 4; n := c0; c0 := n; IF c0 = 4 THEN r[0] := c0; END_IF; FOR c0 := 1 TO 3 DO n := n + c0; END_FOR r[1] := n;
END_PROGRAM
`,
    "4 10",
  ],
  [
    "an enumeration's own default",
    [
      [
        "LX",
        `TYPE CHAR : (C1 := 5, C2); END_TYPE
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; c0 : CHAR; a : ARRAY[0..1] OF CHAR; END_VAR
r[0] := c0; r[1] := a[1];
END_PROGRAM
`,
    "5 5",
  ],
  [
    "a CHAR default in a library",
    [],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; c0 : CHAR := 'a'; END_VAR
IF c0 = 'a' THEN r[0] := 1; END_IF
END_PROGRAM
`,
    "1",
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

describe.skipIf(!hasGpp)(
  "reference properties and abstract members (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-referenc-"));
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
  },
);
