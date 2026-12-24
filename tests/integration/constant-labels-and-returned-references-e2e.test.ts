// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * CASE labels and bounds computed from constants, what hides a constant, FB_init
 * of local and VAR_STAT instances, METHODs on returned references.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

/** Title, program, the first values of its `r`. */
const RUNS: Array<[string, string, string]> = [
  [
    "a STRUCT's default beside a constant of the POU",
    `VAR_GLOBAL CONSTANT K : INT := 3; END_VAR TYPE ST : STRUCT m : INT := K; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; END_VAR VAR CONSTANT K : INT := 9; KS : ST; END_VAR VAR a : ARRAY[0..KS.m] OF INT; x : INT := 3; END_VAR
r[0] := UPPER_BOUND(a,1); r[1] := KS.m; CASE x OF KS.m: r[2] := 1; END_CASE
END_PROGRAM
`,
    "3 3 1",
  ],
  [
    "shifts of mixed widths",
    `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; END_VAR VAR CONSTANT K : BYTE := 16#81; W : WORD := 16#81; END_VAR VAR a : ARRAY[0..SHL(MAX(K,W),1)] OF INT; b : ARRAY[0..SHL(K OR W,1)] OF INT; x : WORD := 16#102; END_VAR
r[0] := UPPER_BOUND(a,1); r[1] := SHL(MAX(K,W),1); r[2] := UPPER_BOUND(b,1); CASE x OF SHL(K OR W,1): r[3] := 1; END_CASE
END_PROGRAM
`,
    "258 258 258 1",
  ],
  [
    "64-bit elements as labels",
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; END_VAR VAR CONSTANT KB : ARRAY[0..1] OF LINT := [9007199254740993, 1]; KL : ARRAY[0..1] OF LWORD := [16#FFFFFFFFFFFFFFFF, 1]; END_VAR VAR l : LINT := 9007199254740992; m : LINT := 9007199254740993; w : LWORD := 16#FFFFFFFFFFFFFFFF; END_VAR
CASE l OF KB[0]: r[0] := 1; ELSE r[0] := 2; END_CASE CASE m OF KB[0]: r[1] := 1; ELSE r[1] := 2; END_CASE CASE w OF KL[0]: r[2] := 1; END_CASE
END_PROGRAM
`,
    "2 1 1",
  ],
  [
    "local instances whose arguments name each other",
    `FUNCTION_BLOCK FB_R VAR q : POINTER TO FB_R; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : POINTER TO FB_R; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK
FUNCTION F : INT VAR a : FB_R(ADR(a)); END_VAR IF a.q = ADR(a) THEN F := 1; END_IF END_FUNCTION FUNCTION G : INT VAR a : FB_R(ADR(b)); b : FB_R(ADR(a)); END_VAR VAR_STAT s : FB_R(ADR(s)); END_VAR IF a.q = ADR(b) AND b.q = ADR(a) AND s.q = ADR(s) THEN G := 1; END_IF END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT;  END_VAR
r[0] := F(); r[1] := G(); r[2] := G();
END_PROGRAM
`,
    "1 1 1",
  ],
  [
    "labels computed from elements",
    `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; END_VAR VAR CONSTANT KB : ARRAY[0..1] OF INT := [4,1]; KU : ARRAY[0..1] OF UINT := [65535,2]; KT : ARRAY[0..1] OF BOOL := [TRUE,FALSE]; K : INT := 3; D : DINT := 100000; END_VAR VAR l : DINT := 100004; m : DINT := 65537; b : BOOL := TRUE; n : DINT := 100000; END_VAR
CASE l OF KB[0]+100000: r[0] := 1; END_CASE CASE m OF KU[0]+KU[1]: r[1] := 1; END_CASE CASE b OF KT[0]: r[2] := 1; END_CASE CASE n OF MAX(K, 100000): r[3] := 1; END_CASE CASE n OF MAX(K, D): r[4] := 1; END_CASE
END_PROGRAM
`,
    "1 1 1 1 1",
  ],
  [
    "an element through VAR_EXTERNAL CONSTANT",
    `VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [4,8]; END_VAR
PROGRAM Q VAR_EXTERNAL CONSTANT KA : ARRAY[0..1] OF INT; END_VAR VAR x : INT := 8; o : INT; a : ARRAY[0..KA[1]] OF INT; END_VAR CASE x OF KA[1]: o := 1; END_CASE END_PROGRAM
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := 1;
END_PROGRAM
`,
    "1",
  ],
  [
    "labels in an ACTION",
    `FUNCTION_BLOCK FB_A VAR CONSTANT KA : ARRAY[0..1] OF INT := [7,8]; END_VAR VAR_INPUT x : INT; END_VAR VAR_OUTPUT q : INT; END_VAR ACTION Act : CASE x OF KA[1]: q := 1; MAX(3,9): q := 3; ELSE q := 2; END_CASE END_ACTION Act(); END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FB_A; END_VAR
f(x := 8, q => r[0]); f(x := 9, q => r[1]);
END_PROGRAM
`,
    "1 3",
  ],
  [
    "a VAR_STAT of the block's own type",
    `FUNCTION_BLOCK FB_S VAR_STAT i : FB_S; END_VAR VAR m : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR m := 4; END_METHOD METHOD G : INT G := i.m; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FB_S; END_VAR
r[0] := f.G();
END_PROGRAM
`,
    "4",
  ],
  [
    "an omitted input behind the PROPERTY of a result",
    `FUNCTION_BLOCK FB_C VAR v : INT := 5; END_VAR METHOD Inc : INT VAR_INPUT d : INT := 1; END_VAR v := v + d; Inc := v; END_METHOD METHOD Self : REFERENCE TO FB_C Self REF= THIS^; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FB_O VAR c : FB_C; END_VAR METHOD Me : REFERENCE TO FB_O Me REF= THIS^; END_METHOD PROPERTY C1 : REFERENCE TO FB_C GET C1 REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; o : FB_O; END_VAR
r[0] := o.Me().C1.Inc(); r[1] := o.Me().C1.Inc(3);
END_PROGRAM
`,
    "6 9",
  ],
  [
    "AND and MOD in a label",
    `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; END_VAR VAR CONSTANT KA : ARRAY[0..1] OF WORD := [16#1F,9]; K : WORD := 16#1F; END_VAR VAR v : WORD := 16#F; u : WORD := 2; END_VAR
CASE v OF KA[0] AND 16#F: r[0] := 1; END_CASE CASE u OF KA[1] MOD 7: r[1] := 1; END_CASE CASE v OF K AND 16#F: r[2] := 1; END_CASE CASE v OF (K) AND 16#F: r[3] := 1; END_CASE
END_PROGRAM
`,
    "1 1 1 1",
  ],
  [
    "shifts of a signed constant",
    `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; END_VAR VAR CONSTANT K : INT := 1; END_VAR VAR a : ARRAY[0..SHL(K,2)] OF INT; b : ARRAY[0..SHR(INT#9,1)] OF INT; x : INT := 4; END_VAR
r[0] := UPPER_BOUND(a,1); r[1] := UPPER_BOUND(b,1); CASE x OF SHL(K,2): r[2] := 1; END_CASE
END_PROGRAM
`,
    "4 4 1",
  ],
  [
    "a constant computed by a shift as a label",
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; END_VAR VAR CONSTANT KC : WORD := SHL(WORD#1,3); END_VAR VAR w : WORD := 8; END_VAR
CASE w OF KC: r[0] := 1; END_CASE
END_PROGRAM
`,
    "1",
  ],
  [
    "rounded REAL constants",
    `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; END_VAR VAR CONSTANT KR : REAL := 4.0; END_VAR VAR a : ARRAY[0..REAL_TO_INT(2.6)] OF INT; b : ARRAY[0..TO_INT(KR)] OF INT; END_VAR
r[0] := UPPER_BOUND(a,1); r[1] := UPPER_BOUND(b,1);
END_PROGRAM
`,
    "3 4",
  ],
  [
    "a METHOD on a returned reference behind a PROPERTY",
    `FUNCTION_BLOCK FB_C VAR v : INT := 5; END_VAR METHOD Inc : INT VAR_INPUT d : INT := 1; END_VAR v := v + d; Inc := v; END_METHOD METHOD Self : REFERENCE TO FB_C Self REF= THIS^; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FB_O VAR c : FB_C; END_VAR METHOD Me : REFERENCE TO FB_O Me REF= THIS^; END_METHOD PROPERTY C1 : REFERENCE TO FB_C GET C1 REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; o : FB_O; END_VAR
r[0] := o.C1.Self().Inc(1); r[1] := o.Me().C1.Self().Inc();
END_PROGRAM
`,
    "6 7",
  ],
  [
    "a PROPERTY behind the PROPERTY of a result",
    `FUNCTION_BLOCK FB_C VAR v : BOOL; END_VAR PROPERTY B : BOOL GET B := v; END_GET SET v := B; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FB_O VAR c : FB_C; END_VAR METHOD Me : REFERENCE TO FB_O Me REF= THIS^; END_METHOD PROPERTY C1 : REFERENCE TO FB_C GET C1 REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; o : FB_O; END_VAR
o.Me().C1.B := TRUE; IF o.C1.B THEN r[0] := 1; END_IF
END_PROGRAM
`,
    "1",
  ],
  [
    "METHODs on returned references in a row",
    `FUNCTION_BLOCK FB_C VAR v : INT := 5; END_VAR METHOD Inc : INT VAR_INPUT d : INT := 1; END_VAR v := v + d; Inc := v; END_METHOD METHOD Self : REFERENCE TO FB_C Self REF= THIS^; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FB_O VAR c : FB_C; END_VAR METHOD Me : REFERENCE TO FB_O Me REF= THIS^; END_METHOD PROPERTY C1 : REFERENCE TO FB_C GET C1 REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; c : FB_C; END_VAR
r[0] := c.Self().Self().Inc(1);
END_PROGRAM
`,
    "6",
  ],
  [
    "a METHOD on the reference an element returns",
    `FUNCTION_BLOCK FB_C VAR v : INT := 5; END_VAR METHOD Inc : INT VAR_INPUT d : INT := 1; END_VAR v := v + d; Inc := v; END_METHOD METHOD Self : REFERENCE TO FB_C Self REF= THIS^; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FB_O VAR c : FB_C; END_VAR METHOD Me : REFERENCE TO FB_O Me REF= THIS^; END_METHOD PROPERTY C1 : REFERENCE TO FB_C GET C1 REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF FB_C; END_VAR
r[0] := a[1].Self().Inc(1);
END_PROGRAM
`,
    "6",
  ],
  [
    "a METHOD on the reference a FUNCTION returns",
    `FUNCTION_BLOCK FB_C VAR v : INT := 5; END_VAR METHOD Inc : INT VAR_INPUT d : INT := 1; END_VAR v := v + d; Inc := v; END_METHOD METHOD Self : REFERENCE TO FB_C Self REF= THIS^; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FB_O VAR c : FB_C; END_VAR METHOD Me : REFERENCE TO FB_O Me REF= THIS^; END_METHOD PROPERTY C1 : REFERENCE TO FB_C GET C1 REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION RF : REFERENCE TO FB_C VAR_INPUT p : POINTER TO FB_C; END_VAR RF REF= p^; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; c : FB_C; END_VAR
r[0] := RF(ADR(c)).Inc(1); RF(ADR(c)).Inc(); r[1] := c.v;
END_PROGRAM
`,
    "6 7",
  ],
  [
    "VAR_INST instances with FB_init, of METHODs, a PROPERTY and an inherited METHOD",
    `FUNCTION_BLOCK FB_I VAR v : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR v := k; END_METHOD METHOD G : INT v := v + 1; G := v; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_S VAR c : INT := 20; END_VAR METHOD M : INT VAR_INST i : FB_I(k := c); j : ARRAY[0..1] OF FB_I[(k := 3), (k := 5)]; END_VAR M := i.G() * 100 + j[0].G() * 10 + j[1].G(); END_METHOD PROPERTY Q : INT GET VAR_INST i : FB_I(k := 1); END_VAR Q := i.G(); END_GET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_K EXTENDS FB_S METHOD N : INT VAR_INST i : FB_I(k := 7); END_VAR N := i.G(); END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..6] OF DINT; a, b : FB_K; END_VAR METHOD PM : INT VAR_INST i : FB_I(k := 40); END_VAR PM := i.G(); END_METHOD
r[0] := a.M(); r[1] := a.M(); r[2] := b.M(); r[3] := a.Q; r[4] := a.Q; r[5] := a.N(); PM(); r[6] := PM();
END_PROGRAM
`,
    "2146 2257 2146 2 3 8 42",
  ],
  [
    "TYPE defaults naming a global constant that a variable of the POU hides",
    `VAR_GLOBAL CONSTANT K : INT := 3; KR : REAL := 5; END_VAR TYPE TA : ARRAY[0..1] OF INT := [K, K + 1]; TI : INT := K; TR : REAL := KR / 2; END_TYPE
FUNCTION F : INT VAR_INPUT K : INT; KR : INT; END_VAR VAR a : TA; i : TI; x : TR; END_VAR F := a[1] * 100 + i * 10 + TO_INT(x * 2); END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; END_VAR VAR CONSTANT K : INT := 9; END_VAR VAR a : TA; END_VAR
r[0] := F(12, 13); r[1] := a[0];
END_PROGRAM
`,
    "435 3",
  ],
  [
    "a bit store behind a PROPERTY: one GET",
    `TYPE SB : STRUCT w : WORD; END_STRUCT END_TYPE VAR_GLOBAL cnt : INT; END_VAR
FUNCTION_BLOCK FP VAR t : SB; END_VAR PROPERTY Q : REFERENCE TO SB GET cnt := cnt + 1; Q REF= t; END_GET END_PROPERTY PROPERTY W : REFERENCE TO WORD GET cnt := cnt + 1; W REF= t.w; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; o : FP; END_VAR
o.Q.w.3 := TRUE; r[0] := cnt; o.W.4 := TRUE; r[1] := cnt; r[2] := o.Q.w;
END_PROGRAM
`,
    "1 2 24",
  ],
  [
    "NOT of a bit string and TRUNC in a bound",
    `PROGRAM Main
VAR CONSTANT KB : BYTE := 16#F0; KR : REAL := 3.9; END_VAR
VAR r : ARRAY[0..3] OF DINT; b : ARRAY[0..NOT KB] OF INT; c : ARRAY[0..MAX(3, NOT KB)] OF INT; d : ARRAY[0..TRUNC(3.9)] OF INT; e : ARRAY[-3..TRUNC(-KR) + 3] OF INT; END_VAR
r[0] := UPPER_BOUND(b, 1); r[1] := UPPER_BOUND(c, 1); r[2] := UPPER_BOUND(d, 1); r[3] := UPPER_BOUND(e, 1);
END_PROGRAM
`,
    "15 15 3 0",
  ],
  [
    "a label of another sign than the selector",
    `PROGRAM Main
VAR CONSTANT K1 : INT := 1; KN : INT := -3; END_VAR
VAR r : ARRAY[0..2] OF DINT; x : UDINT := 4; l : ULINT := 4; END_VAR
CASE x OF K1..KN: r[0] := 1; ELSE r[0] := 2; END_CASE
CASE l OF K1..KN: r[1] := 1; ELSE r[1] := 2; END_CASE
CASE x OF 1..K1 + 4: r[2] := 1; END_CASE
END_PROGRAM
`,
    "2 2 1",
  ],
  [
    "typed literals calculated in labels",
    `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; i : INT := 4; w : WORD := 1; END_VAR
CASE i OF (INT#4): r[0] := 1; END_CASE i := 9;
CASE i OF INT#4 + 5: r[1] := 1; END_CASE i := 8;
CASE i OF 2 ** 3: r[2] := 1; END_CASE i := -4;
CASE i OF -(INT#4): r[3] := 1; END_CASE
CASE w OF NOT WORD#16#FFFE: r[4] := 1; END_CASE
END_PROGRAM
`,
    "1 1 1 1 1",
  ],
  [
    "a METHOD on the reference an own METHOD returns",
    `FUNCTION_BLOCK FB_C VAR v : INT; END_VAR METHOD Inc : INT VAR_INPUT d : INT := 1; END_VAR v := v + d; Inc := v; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_E VAR c : FB_C; END_VAR VAR_OUTPUT q : INT; END_VAR METHOD Ref : REFERENCE TO FB_C Ref REF= c; END_METHOD q := Ref().Inc(3); Ref().Inc(1); END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; e : FB_E; END_VAR
e(); r[0] := e.q; r[1] := e.Ref().Inc();
END_PROGRAM
`,
    "3 5",
  ],
];

/** Title, program, its one error. */
const REFUSED: Array<[string, string, string]> = [
  [
    "a VAR_INST reading a constant of its METHOD",
    `FUNCTION_BLOCK FB_I VAR v : INT := 3; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR v := k; END_METHOD METHOD G : INT v := v + 1; G := v; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_S METHOD M : INT VAR CONSTANT z : INT := 7; END_VAR VAR_INST i : FB_I(k := z); END_VAR M := i.G(); END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : FB_S; END_VAR
r[0] := a.M();
END_PROGRAM
`,
    "The initial value of VAR_INST variable 'i' reads 'z', a local variable of METHOD 'M': it is set when the instance starts, not at a call",
  ],
  [
    "a VAR_INST reading a variable of its PROPERTY",
    `FUNCTION_BLOCK FB_S PROPERTY M : INT GET VAR z : INT := 7; END_VAR VAR_INST i : INT := z; END_VAR M := i; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : FB_S; END_VAR
r[0] := a.M;
END_PROGRAM
`,
    "The initial value of VAR_INST variable 'i' reads 'z', a local variable of the PROPERTY: it is set when the instance starts, not at a call",
  ],
  [
    "an input hiding the global constant in a label's call",
    `VAR_GLOBAL CONSTANT KA : INT := 5; KR : ARRAY[0..1] OF INT := [5,6]; END_VAR
FUNCTION F : INT VAR_INPUT KA : INT; x : INT; END_VAR CASE x OF 1..MAX(KA,1): F := 1; ELSE F := 2; END_CASE END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := F(9,7);
END_PROGRAM
`,
    "CASE label is not a constant expression: 'KA' is a variable",
  ],
  [
    "an inherited variable hiding it",
    `VAR_GLOBAL CONSTANT KA : INT := 5; KR : ARRAY[0..1] OF INT := [5,6]; END_VAR
FUNCTION_BLOCK B VAR KA : INT; END_VAR END_FUNCTION_BLOCK FUNCTION_BLOCK D EXTENDS B VAR x : INT; END_VAR CASE x OF MAX(KA,1): x := 1; END_CASE END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d1 : D; END_VAR
d1();
END_PROGRAM
`,
    "CASE label is not a constant expression: 'KA' is a variable",
  ],
  [
    "a PROPERTY hiding it",
    `VAR_GLOBAL CONSTANT KA : INT := 5; KR : ARRAY[0..1] OF INT := [5,6]; END_VAR
FUNCTION_BLOCK B VAR x : INT; END_VAR PROPERTY KR : ARRAY[0..1] OF INT GET KR[0] := 1; END_GET END_PROPERTY CASE x OF KR[1]: x := 1; END_CASE END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d1 : B; END_VAR
d1();
END_PROGRAM
`,
    "CASE label is not a constant expression: 'KR' is a variable",
  ],
  [
    "a VAR_STAT whose type stores the block",
    `FUNCTION_BLOCK FB_S VAR_INPUT q : INT; END_VAR VAR_STAT a : FB_K2; END_VAR VAR m : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR m := 4; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FB_K2 VAR_INPUT s : FB_S; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FB_S; END_VAR
r[0] := 1;
END_PROGRAM
`,
    "FB_init of 'a' is not supported yet: 'FB_K2' stores an instance of 'FB_S'",
  ],
  [
    "a BOOL element as a bound",
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; END_VAR VAR CONSTANT KA : ARRAY[0..1] OF BOOL := [1,0]; END_VAR VAR a : ARRAY[0..KA[0]] OF INT; END_VAR
r[0] := 1;
END_PROGRAM
`,
    "The bounds of an ARRAY must be integer constants: 'KA' is not a constant",
  ],
  [
    "a variable's element as a label",
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; ka : ARRAY[0..1] OF INT; x : INT; END_VAR
CASE x OF ka[1]: r[0] := 1; END_CASE
END_PROGRAM
`,
    "CASE label is not a constant expression: 'ka' is a variable",
  ],
  [
    "a variable in a label's call",
    `{attribute 'qualified_only'}
VAR_GLOBAL v : ARRAY[0..1] OF INT; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : INT; END_VAR
CASE x OF MAX(1, x): r[0] := 1; END_CASE
END_PROGRAM
`,
    "CASE label is not a constant expression: 'x' is a variable",
  ],
  [
    "a shift of a sum past its operand's type",
    `PROGRAM Main
VAR CONSTANT K : USINT := 200; U : UINT := 40000; END_VAR
VAR b : ARRAY[0..SHL(K + 1, 1)] OF INT; END_VAR
b[0] := 1;
END_PROGRAM
`,
    "The bounds of an ARRAY must be integer constants: 'SHL(...)' is not a constant",
  ],
  [
    "a shift beside a number its type does not hold",
    `PROGRAM Main
VAR CONSTANT K : USINT := 200; U : UINT := 40000; END_VAR
VAR b : ARRAY[0..SHL(MIN(100000, U), 3)] OF INT; END_VAR
b[0] := 1;
END_PROGRAM
`,
    "The bounds of an ARRAY must be integer constants: 'SHL(...)' is not a constant",
  ],
  [
    "a REAL outside the conversion's type",
    `PROGRAM Main
VAR CONSTANT K : USINT := 200; U : UINT := 40000; END_VAR
VAR b : ARRAY[0..TO_USINT(300.0)] OF INT; END_VAR
b[0] := 1;
END_PROGRAM
`,
    "The bounds of an ARRAY must be integer constants: '300.0' is not a constant",
  ],
  [
    "a variable bound of a range label",
    `PROGRAM Main
VAR a : ARRAY[0..3] OF INT; d : INT := 1; x : DINT; END_VAR
CASE x OF d..5: a[0] := 1; END_CASE
END_PROGRAM
`,
    "CASE label is not a constant expression: 'd' is a variable",
  ],
  [
    "a variable dimension in a label",
    `PROGRAM Main
VAR a : ARRAY[0..3] OF INT; d : INT := 1; x : DINT; END_VAR
CASE x OF UPPER_BOUND(a, d): a[0] := 1; END_CASE
END_PROGRAM
`,
    "CASE label is not a constant expression: 'd' is a variable",
  ],
];

const LIBRARY = `VAR_GLOBAL CONSTANT KB : BYTE := 16#81; KW : WORD := 16#FFFF; KA : ARRAY[0..1] OF INT := [4,8]; BT : BOOL := TRUE; END_VAR
`;

const BESIDE_LIBRARY = `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; b : ARRAY[0..SHL(KB,1)] OF INT; c : ARRAY[0..SHR(SHL(KW,8),8)] OF INT; w : BYTE := 2; k : WORD := 200; i : INT := 8; END_VAR
r[0] := UPPER_BOUND(b,1); r[1] := SHL(KB,1); r[2] := UPPER_BOUND(c,1); CASE w OF SHL(KB,1): r[3] := 1; END_CASE CASE k OF 3..SHL(KB,1): r[4] := 1; END_CASE CASE i OF KA[1]: r[5] := 1; END_CASE
END_PROGRAM
`;

describe("constants where none is known", () => {
  it.each(REFUSED)("%s", (_title, source, message) => {
    expect(
      compile(source, { features: FEATURES }).errors.map((e) => e.message),
    ).toEqual([message]);
  });
});

describe.skipIf(!hasGpp)(
  "constant labels and returned references (g++)",
  () => {
    let dir = "";
    let pch = "";
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-labels-"));
      pch = createPCH(dir);
    });
    afterAll(() => {
      if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
    });

    const run = (
      title: string,
      source: string,
      count: number,
      options: Parameters<typeof compile>[1] = {},
    ): string => {
      const result = compile(source, {
        features: FEATURES,
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(result.errors.map((e) => e.message)).toEqual([]);
      return compileAndRunStandalone({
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
      }).trim();
    };

    it.each(RUNS)("%s", (title, source, expected) => {
      expect(run(title, source, expected.split(" ").length)).toBe(expected);
    });

    it("checks a METHOD call on a returned reference to a library's block", () => {
      const { archive } = compileStlib(
        [
          {
            fileName: "LC.st",
            source: `FUNCTION_BLOCK FB_C VAR v : INT; END_VAR METHOD Inc : INT VAR_INPUT d : INT := 1; END_VAR v := v + d; Inc := v; END_METHOD END_FUNCTION_BLOCK VAR_GLOBAL gc : FB_C; END_VAR FUNCTION FR : REFERENCE TO FB_C FR REF= gc; END_FUNCTION`,
          },
        ],
        { name: "LC", version: "1.0.0", namespace: "LC" },
      );
      const errors = (call: string): string[] =>
        compile(`PROGRAM Main VAR i : INT; END_VAR i := ${call}; END_PROGRAM`, {
          features: FEATURES,
          libraries: [archive],
        }).errors.map((e) => e.message);
      expect(errors("FR().Inc(d := 2)")).toEqual([]);
      expect(errors("FR().Inc(zz := 2)")).toEqual([
        "Method 'Inc' of 'FB_C' has no parameter named 'ZZ'",
      ]);
      expect(errors("FR().Nope(1)")).toEqual([
        "Function block 'FB_C' has no method 'NOPE'",
      ]);
      expect(errors("FR().Inc(1, 2)")).toEqual([
        "Method 'Inc' of 'FB_C' takes 1 argument, got 2",
      ]);
    });

    it("a library's constants in shifts and labels", () => {
      const { archive } = compileStlib(
        [{ fileName: "LB.st", source: LIBRARY }],
        { name: "LB", version: "1.0.0", namespace: "LB" },
      );
      expect(run("library", BESIDE_LIBRARY, 6, { libraries: [archive] })).toBe(
        "2 2 255 1 0 1",
      );
    });
  },
);
