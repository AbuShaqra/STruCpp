// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What the declaration forms of the TwinCAT profile still refuse, and which of
 * them IEC 61131-3 Ed. 3 allows in every dialect.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile } from "../../src/index.js";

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

const errorsOf = (source: string, dialect?: "iec-3"): string[] =>
  compile(
    source,
    dialect === undefined ? { features: FEATURES } : { dialect },
  ).errors.map((e) => e.message);

/** Program and its errors. */
const REFUSED: Array<[string, string[]]> = [
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD PUBLIC ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FB2 EXTENDS FA END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f1 : FB2; END_VAR
r[0] := f1.M();
END_PROGRAM
`,
    [
      "FUNCTION_BLOCK 'FB2' does not provide the ABSTRACT method 'M' of 'FA'; declare 'FB2' ABSTRACT or give it one",
    ],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA VAR PUBLIC z : INT; END_VAR PROPERTY PUBLIC ABSTRACT V : INT GET END_GET SET END_SET END_PROPERTY PROPERTY ABSTRACT PUBLIC W : INT GET END_GET END_PROPERTY PROPERTY PUBLIC FINAL X1 : INT GET X1 := V + 1; END_GET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FB2 EXTENDS FA PROPERTY PUBLIC V : INT GET V := z; END_GET SET z := V * 2; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f1 : FB2; END_VAR
r[0] := f1.V;
END_PROGRAM
`,
    [
      "FUNCTION_BLOCK 'FB2' does not provide the ABSTRACT property 'W' of 'FA'; declare 'FB2' ABSTRACT or give it one",
    ],
  ],
  [
    `FUNCTION_BLOCK FC PROPERTY PUBLIC ABSTRACT V : INT GET END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f1 : FC; END_VAR

END_PROGRAM
`,
    [
      "Property 'V' is ABSTRACT but FUNCTION_BLOCK 'FC' is not ABSTRACT. ABSTRACT properties can only appear in ABSTRACT function blocks.",
    ],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD PUBLIC ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FB3 EXTENDS FA METHOD PUBLIC M : INT M := 4; END_METHOD END_FUNCTION_BLOCK FUNCTION FIO : INT VAR_IN_OUT q : FA; END_VAR FIO := q.M(); END_FUNCTION FUNCTION FP : INT VAR_INPUT q : POINTER TO FA; END_VAR FP := q^.M(); END_FUNCTION FUNCTION FR : INT VAR_INPUT q : REFERENCE TO FA; END_VAR FR := q.M(); END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; fa2 : ARRAY[0..1] OF FA; END_VAR

END_PROGRAM
`,
    ["Cannot instantiate ABSTRACT FUNCTION_BLOCK 'FA'."],
  ],
  [
    `FUNCTION_BLOCK FT VAR_INPUT b : BOOL; i : INT; w : WORD; END_VAR VAR z : BOOL; END_VAR PROPERTY PUBLIC P : BOOL GET P := z; END_GET SET z := P; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FH VAR PUBLIC t : FT; n : INT; END_VAR METHOD PUBLIC M : REFERENCE TO FT VAR_INPUT k : INT; END_VAR n := n + 1; M REF= t; END_METHOD METHOD PUBLIC MB : REFERENCE TO BOOL n := n + 1; MB REF= t.b; END_METHOD METHOD PUBLIC Own THIS^.t.b S= TRUE; THIS^.M().i := 3; THIS^.M().b R= TRUE; THIS^.t.w.3 S= TRUE; THIS^.t.P S= TRUE; END_METHOD END_FUNCTION_BLOCK FUNCTION FF : BOOL VAR_IN_OUT q : INT; END_VAR q := q + 1; FF := TRUE; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; h : FH; x : BOOL; k : INT; b : BOOL; END_VAR
h.M().i S= TRUE;
END_PROGRAM
`,
    ["S= takes a BOOL, got INT"],
  ],
  [
    `FUNCTION_BLOCK FT VAR_INPUT b : BOOL; i : INT; w : WORD; END_VAR VAR z : BOOL; END_VAR PROPERTY PUBLIC P : BOOL GET P := z; END_GET SET z := P; END_SET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FH VAR PUBLIC t : FT; n : INT; END_VAR METHOD PUBLIC M : REFERENCE TO FT VAR_INPUT k : INT; END_VAR n := n + 1; M REF= t; END_METHOD METHOD PUBLIC MB : REFERENCE TO BOOL n := n + 1; MB REF= t.b; END_METHOD METHOD PUBLIC Own THIS^.t.b S= TRUE; THIS^.M().i := 3; THIS^.M().b R= TRUE; THIS^.t.w.3 S= TRUE; THIS^.t.P S= TRUE; END_METHOD END_FUNCTION_BLOCK FUNCTION FF : BOOL VAR_IN_OUT q : INT; END_VAR q := q + 1; FF := TRUE; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; h : FH; x : BOOL; k : INT; b : BOOL; END_VAR
h.M(zz := 2).b S= TRUE;
END_PROGRAM
`,
    ["Method 'M' of 'FH' has no parameter named 'zz'"],
  ],
  [
    `TYPE UN : UNION a : INT; b : WORD; END_UNION END_TYPE TYPE SU : STRUCT u : UN; n : INT; END_STRUCT END_TYPE FUNCTION_BLOCK FC VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK TYPE SF : STRUCT f : FC; n : INT; END_STRUCT END_TYPE TYPE A1 : ARRAY[0..1] OF INT; END_TYPE TYPE A2 : A1; END_TYPE TYPE A3 : A2; END_TYPE TYPE SA : STRUCT a : A3; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : SF; y : SF; END_VAR
IF x = y THEN r[0] := 1; END_IF
END_PROGRAM
`,
    [
      "= cannot compare two values of SF, which holds an instance of FUNCTION_BLOCK 'FC' ('f'); compare its members",
    ],
  ],
  [
    `TYPE UN : UNION a : INT; b : WORD; END_UNION END_TYPE TYPE SU : STRUCT u : UN; n : INT; END_STRUCT END_TYPE FUNCTION_BLOCK FC VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK TYPE SF : STRUCT f : FC; n : INT; END_STRUCT END_TYPE TYPE A1 : ARRAY[0..1] OF INT; END_TYPE TYPE A2 : A1; END_TYPE TYPE A3 : A2; END_TYPE TYPE SA : STRUCT a : A3; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : A3; y : A3; END_VAR
IF x = y THEN r[0] := 1; END_IF
END_PROGRAM
`,
    ["'x' is an ARRAY, which = cannot compare; compare its elements"],
  ],
  [
    `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE TYPE RS : REFERENCE TO ST; END_TYPE TYPE AR : ARRAY[0..1] OF INT; END_TYPE TYPE RA : REFERENCE TO AR; END_TYPE TYPE RI : REFERENCE TO INT; END_TYPE TYPE RR : RS; END_TYPE TYPE S2 : STRUCT m : RS; END_STRUCT END_TYPE TYPE E2 EXTENDS ST : STRUCT b : INT; END_STRUCT END_TYPE
FUNCTION FS : ST FS.a := 9; END_FUNCTION
FUNCTION_BLOCK FB VAR_OUTPUT o : ST; END_VAR VAR s : ST := (a := 4); END_VAR PROPERTY PUBLIC V : ST GET V := s; END_GET SET s := V; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ST := (a := 3); y : ST; rs : RS; r2 : RS; rr : RR; s2 : S2; aa : AR := [1, 2]; ab : AR; ra : RA; f : FB; i : INT; END_VAR
rs REF= x; i := rs;
END_PROGRAM
`,
    ["Cannot assign ST to INT"],
  ],
  [
    `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE TYPE RS : REFERENCE TO ST; END_TYPE TYPE AR : ARRAY[0..1] OF INT; END_TYPE TYPE RA : REFERENCE TO AR; END_TYPE TYPE RI : REFERENCE TO INT; END_TYPE TYPE RR : RS; END_TYPE TYPE S2 : STRUCT m : RS; END_STRUCT END_TYPE TYPE E2 EXTENDS ST : STRUCT b : INT; END_STRUCT END_TYPE
FUNCTION FS : ST FS.a := 9; END_FUNCTION
FUNCTION_BLOCK FB VAR_OUTPUT o : ST; END_VAR VAR s : ST := (a := 4); END_VAR PROPERTY PUBLIC V : ST GET V := s; END_GET SET s := V; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : ST := (a := 3); y : ST; rs : RS; r2 : RS; rr : RR; s2 : S2; aa : AR := [1, 2]; ab : AR; ra : RA; f : FB; i : INT; END_VAR
rs REF= x; rs := i;
END_PROGRAM
`,
    ["Cannot assign INT to ST"],
  ],
  [
    `TYPE UN : UNION a : INT; b : WORD; END_UNION END_TYPE TYPE SU : STRUCT u : UN; n : INT; END_STRUCT END_TYPE FUNCTION_BLOCK FC VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK TYPE SF : STRUCT f : FC; n : INT; END_STRUCT END_TYPE TYPE SG : STRUCT f : SF; n : INT; END_STRUCT END_TYPE TYPE SH : STRUCT f : ARRAY[0..1] OF FC; n : INT; END_STRUCT END_TYPE TYPE SI : STRUCT p : POINTER TO FC; r : REFERENCE TO INT; END_STRUCT END_TYPE INTERFACE IK END_INTERFACE TYPE SK : STRUCT p : IK; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : UN; y : UN; END_VAR
IF x = y THEN r[0] := 1; END_IF
END_PROGRAM
`,
    [
      "= cannot compare two values of UN, which is a UNION; compare its members",
    ],
  ],
  [
    `TYPE UN : UNION a : INT; b : WORD; END_UNION END_TYPE TYPE SU : STRUCT u : UN; n : INT; END_STRUCT END_TYPE FUNCTION_BLOCK FC VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK TYPE SF : STRUCT f : FC; n : INT; END_STRUCT END_TYPE TYPE SG : STRUCT f : SF; n : INT; END_STRUCT END_TYPE TYPE SH : STRUCT f : ARRAY[0..1] OF FC; n : INT; END_STRUCT END_TYPE TYPE SI : STRUCT p : POINTER TO FC; r : REFERENCE TO INT; END_STRUCT END_TYPE INTERFACE IK END_INTERFACE TYPE SK : STRUCT p : IK; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : SU; y : SU; END_VAR
IF x = y THEN r[0] := 1; END_IF
END_PROGRAM
`,
    [
      "= cannot compare two values of SU, which holds a UNION ('u'); compare its members",
    ],
  ],
  [
    `TYPE UN : UNION a : INT; b : WORD; END_UNION END_TYPE TYPE SU : STRUCT u : UN; n : INT; END_STRUCT END_TYPE FUNCTION_BLOCK FC VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK TYPE SF : STRUCT f : FC; n : INT; END_STRUCT END_TYPE TYPE SG : STRUCT f : SF; n : INT; END_STRUCT END_TYPE TYPE SH : STRUCT f : ARRAY[0..1] OF FC; n : INT; END_STRUCT END_TYPE TYPE SI : STRUCT p : POINTER TO FC; r : REFERENCE TO INT; END_STRUCT END_TYPE INTERFACE IK END_INTERFACE TYPE SK : STRUCT p : IK; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : FC; y : FC; END_VAR
IF x = y THEN r[0] := 1; END_IF
END_PROGRAM
`,
    [
      "'x' is an instance of FUNCTION_BLOCK 'FC', which = cannot compare; compare their addresses instead: ADR(x) = ADR(y)",
    ],
  ],
  [
    `VAR_GLOBAL CONSTANT K : INT := 3; KR : REAL := 2.5; KD : DINT := 70000; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT(0.5..3); END_VAR
i := 1; r[0] := i;
END_PROGRAM
`,
    [
      "The bounds of a subrange must be integer constants: '0.5' is not a constant",
    ],
  ],
  [
    `VAR_GLOBAL CONSTANT K : INT := 3; KR : REAL := 2.5; KD : DINT := 70000; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT(TRUE..3); END_VAR
i := 1; r[0] := i;
END_PROGRAM
`,
    [
      "The bounds of a subrange must be integer constants: 'TRUE' is not a constant",
    ],
  ],
  [
    `VAR_GLOBAL CONSTANT K : INT := 3; KR : REAL := 2.5; KD : DINT := 70000; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT(1..KD); END_VAR
i := 1; r[0] := i;
END_PROGRAM
`,
    ["The bound 70000 of a subrange is outside INT"],
  ],
  [
    `VAR_GLOBAL CONSTANT K : INT := 3; KR : REAL := 2.5; KD : DINT := 70000; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT(1..FOO(3)); END_VAR
i := 1; r[0] := i;
END_PROGRAM
`,
    [
      "The bounds of a subrange must be integer constants: 'FOO(...)' is not a constant",
    ],
  ],
  [
    `VAR_GLOBAL CONSTANT K : INT := 3; KR : REAL := 2.5; KD : DINT := 70000; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..TRUE] OF INT; END_VAR
a[4] := 1; r[0] := a[4];
END_PROGRAM
`,
    [
      "The bounds of an ARRAY must be integer constants: 'TRUE' is not a constant",
    ],
  ],
  [
    `TYPE SV : STRUCT p : POINTER TO ARRAY[*] OF INT; n : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : SV; END_VAR
r[0] := 1;
END_PROGRAM
`,
    [
      "POINTER TO ARRAY[*] is not supported in STRUCT 'SV'; declare a VAR_IN_OUT ARRAY[*] instead",
    ],
  ],
  [
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; p : POINTER TO ARRAY[*] OF INT; END_VAR
r[0] := 1;
END_PROGRAM
`,
    [
      "POINTER TO ARRAY[*] is not supported in PROGRAM 'Main'; declare a VAR_IN_OUT ARRAY[*] instead",
    ],
  ],
  [
    `FUNCTION FV : INT VAR_INPUT p : POINTER TO ARRAY[*] OF INT; END_VAR FV := 1; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; p : POINTER TO ARRAY[0..1] OF INT; END_VAR
r[0] := FV(p);
END_PROGRAM
`,
    [
      "POINTER TO ARRAY[*] is not supported in FUNCTION 'FV'; declare a VAR_IN_OUT ARRAY[*] instead",
    ],
  ],
  [
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; p : ARRAY[0..1] OF POINTER TO ARRAY[*] OF INT; END_VAR
r[0] := 1;
END_PROGRAM
`,
    [
      "ARRAY[*] OF INT cannot be variable-length here: a POINTER TO an ARRAY as an element, a result or behind another pointer needs fixed bounds",
    ],
  ],
  [
    `TYPE TE : (a1, a2); END_TYPE TYPE AI : INT; END_TYPE
FUNCTION F : INT VAR_IN_OUT x : ARRAY[0..1] OF ARRAY[0..1] OF STRING(3); END_VAR F := 1; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF ARRAY[0..1] OF STRING(4); END_VAR
r[0] := F(a);
END_PROGRAM
`,
    [
      "VAR_IN_OUT 'x' of type ARRAY[0..1] OF ARRAY[0..1] OF STRING(3) cannot be bound to a variable of type ARRAY[0..1] OF ARRAY[0..1] OF STRING(4)",
    ],
  ],
  [
    `TYPE TE : (a1, a2); END_TYPE TYPE AI : INT; END_TYPE
FUNCTION F : INT VAR_INPUT x : ARRAY[0..1] OF TE; END_VAR F := 1; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF INT; END_VAR
r[0] := F(a);
END_PROGRAM
`,
    ["Cannot store ARRAY[0..1] OF INT in input 'x' of type ARRAY[0..1] OF TE"],
  ],
  [
    `TYPE TE : (a1, a2); END_TYPE TYPE AI : INT; END_TYPE
FUNCTION F : INT VAR_OUTPUT x : ARRAY[0..1] OF INT(0..3); END_VAR F := 1; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF INT(1..3); END_VAR
r[0] := F(x => a);
END_PROGRAM
`,
    [
      "VAR_OUTPUT 'x' of type ARRAY[0..1] OF INT(0..3) cannot be bound to a variable of type ARRAY[0..1] OF INT(1..3)",
    ],
  ],
  [
    `TYPE TE : (a1, a2); END_TYPE TYPE AI : INT; END_TYPE
TYPE ST : STRUCT a : INT; END_STRUCT; S2 : STRUCT a : INT; END_STRUCT; AS : ST; AE : TE; A3 : STRING(3); AJ : INT; END_TYPE
FUNCTION F : INT VAR_IN_OUT x : ARRAY[0..1] OF ST; END_VAR F := 1; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF S2; END_VAR
r[0] := F(a);
END_PROGRAM
`,
    [
      "VAR_IN_OUT 'x' of type ARRAY[0..1] OF ST cannot be bound to a variable of type ARRAY[0..1] OF S2",
    ],
  ],
  [
    `TYPE TE : (a1, a2); END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF TE; b : ARRAY[0..1] OF INT; END_VAR
a := b;
END_PROGRAM
`,
    ["Cannot store ARRAY[0..1] OF INT in a variable of type ARRAY[0..1] OF TE"],
  ],
  [
    `TYPE S1 : STRUCT a : INT; END_STRUCT; S2 : STRUCT a : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF S1; b : ARRAY[0..1] OF S2; END_VAR
a := b;
END_PROGRAM
`,
    ["Cannot store ARRAY[0..1] OF S2 in a variable of type ARRAY[0..1] OF S1"],
  ],
  [
    `TYPE FU : INT; END_TYPE FUNCTION FU : INT FU := 1; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FU; END_VAR
r[0] := FU();
END_PROGRAM
`,
    [
      "'FU' names two declarations: TYPE and FUNCTION",
      "Undefined type 'FU' in PROGRAM 'Main'",
    ],
  ],
  [
    `PROGRAM FU END_PROGRAM FUNCTION FU : INT FU := 2; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := FU();
END_PROGRAM
`,
    [
      "'FU' names two declarations: FUNCTION and PROGRAM",
      "PROGRAM FU has no result: call it as a statement",
    ],
  ],
  [
    `PROGRAM FU END_PROGRAM FUNCTION_BLOCK FU END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FU; END_VAR
f();
END_PROGRAM
`,
    ["'FU' names two declarations: FUNCTION_BLOCK and PROGRAM"],
  ],
  [
    `FUNCTION FU : INT FU := 1; END_FUNCTION FUNCTION_BLOCK FU END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := FU();
END_PROGRAM
`,
    ["'FU' names two declarations: FUNCTION_BLOCK and FUNCTION"],
  ],
  [
    `VAR_GLOBAL CONSTANT nL : INT := 6; END_VAR
TYPE SX : STRUCT a : STRING(nL + 1); b : ARRAY[0..1] OF STRING(nL - 1); END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : STRING(nL - 6); END_VAR

END_PROGRAM
`,
    ["The length of a STRING must be at least 1, not 0"],
  ],
  [
    `VAR_GLOBAL CONSTANT nL : INT := 6; END_VAR
TYPE SX : STRUCT a : STRING(nL + 1); b : ARRAY[0..1] OF STRING(nL - 1); END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : STRING(nZ + 1); END_VAR

END_PROGRAM
`,
    [
      "The length of a STRING must be an integer constant whose value is known here: 'nZ' is not a constant",
    ],
  ],
  [
    `VAR_GLOBAL CONSTANT nL : INT := 6; END_VAR
TYPE SX : STRUCT a : STRING(nL + 1); b : ARRAY[0..1] OF STRING(nL - 1); END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : STRING(x := 1); END_VAR

END_PROGRAM
`,
    [
      "Init arguments need a FUNCTION_BLOCK instance, but 'a' is of type 'STRING'",
    ],
  ],
  [
    `FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; p1 : POINTER TO FBI; END_VAR
p1 := __NEW(FBI(x1 := 1));
END_PROGRAM
`,
    ["'FBI' has no FB_init input 'x1'"],
  ],
  [
    `FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; p1 : POINTER TO FBI; END_VAR
p1 := __NEW(FBI(p := 'abc'));
END_PROGRAM
`,
    ["Cannot assign STRING to INT"],
  ],
  [
    `FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; p1 : POINTER TO FBI; END_VAR
p1 := __NEW(FBI(p := zz));
END_PROGRAM
`,
    ["Undeclared variable 'zz'"],
  ],
  [
    `FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; p1 : POINTER TO INT; END_VAR
p1 := __NEW(INT(3));
END_PROGRAM
`,
    [
      "Init arguments need a FUNCTION_BLOCK instance, but '__NEW' is of type 'INT'",
    ],
  ],
  [
    `TYPE Z : INT(0..3); Z2 : INT(0..3); Z3 : INT(1..2); END_TYPE
FUNCTION FI : INT VAR_IN_OUT p : ARRAY[0..1] OF ARRAY[0..1] OF Z; END_VAR FI := p[0][0]; p[1][1] := 3; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF ARRAY[0..1] OF Z3 := [[1,2],[1,2]]; END_VAR
r[0] := FI(a);
END_PROGRAM
`,
    [
      "VAR_IN_OUT 'p' of type ARRAY[0..1] OF ARRAY[0..1] OF Z cannot be bound to a variable of type ARRAY[0..1] OF ARRAY[0..1] OF Z3",
    ],
  ],
  [
    `TYPE Z : INT(0..3); Z2 : INT(0..3); Z3 : INT(1..2); END_TYPE
FUNCTION FI : INT VAR_IN_OUT p : ARRAY[0..1] OF Z; END_VAR FI := p[0]; p[1] := 3; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : ARRAY[0..1] OF Z3 := [1,2]; END_VAR
r[0] := FI(a); r[1] := a[1];
END_PROGRAM
`,
    [
      "VAR_IN_OUT 'p' of type ARRAY[0..1] OF Z cannot be bound to a variable of type ARRAY[0..1] OF Z3",
    ],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA PROPERTY ABSTRACT P : INT GET END_GET SET END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA PROPERTY P : INT GET P := 1; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.P;
END_PROGRAM
`,
    [
      "FUNCTION_BLOCK 'FD' provides the ABSTRACT property 'P' of 'FA' without its SET accessor",
    ],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA PROPERTY ABSTRACT P : INT GET END_GET SET END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA PROPERTY P : DINT GET P := 1; END_GET SET ; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.P;
END_PROGRAM
`,
    [
      "Property 'P' of FUNCTION_BLOCK 'FD' has another type than the ABSTRACT property 'P' of 'FA'",
    ],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA PROPERTY ABSTRACT P : INT GET END_GET SET END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA METHOD P : INT P := 1; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.P();
END_PROGRAM
`,
    [
      "FUNCTION_BLOCK 'FD' has method 'P' in place of the ABSTRACT property 'P' of 'FA'",
    ],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA PROPERTY ABSTRACT P : INT GET END_GET SET END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA PROPERTY P : INT GET P := SUPER^.P; END_GET SET ; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.P;
END_PROGRAM
`,
    ["SUPER^.P has nothing to run: 'P' is ABSTRACT in 'FA'"],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA PROPERTY ABSTRACT P : INT GET END_GET SET END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA PROPERTY P : INT GET P := 1; END_GET SET SUPER^.P := P; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
d.P := 2;
END_PROGRAM
`,
    ["SUPER^.P has nothing to run: 'P' is ABSTRACT in 'FA'"],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA METHOD M : INT M := SUPER^.M(); END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.M();
END_PROGRAM
`,
    ["SUPER^.M has nothing to run: 'M' is ABSTRACT in 'FA'"],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA METHOD M : INT SUPER^.M(); END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.M();
END_PROGRAM
`,
    ["SUPER^.M has nothing to run: 'M' is ABSTRACT in 'FA'"],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA
PROPERTY ABSTRACT P : INT GET END_GET SET END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FB1 EXTENDS FA
PROPERTY P : INT GET P := 7; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FB1
PROPERTY P : INT SET SUPER^.P := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FC; END_VAR
d.P := 1; r[0] := d.P;
END_PROGRAM
`,
    ["SUPER^.P has nothing to run: 'P' is ABSTRACT in 'FA'"],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA METHOD M : INT VAR_INPUT a : INT; END_VAR M := a; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.M(3);
END_PROGRAM
`,
    [
      "Method 'M' of FUNCTION_BLOCK 'FD' has another signature than the ABSTRACT method 'M' of 'FA'",
    ],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA METHOD M : DINT M := 1; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.M();
END_PROGRAM
`,
    [
      "Method 'M' of FUNCTION_BLOCK 'FD' has another signature than the ABSTRACT method 'M' of 'FA'",
    ],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA PROPERTY M : INT GET M := 1; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : FD; END_VAR
r[0] := d.M;
END_PROGRAM
`,
    [
      "FUNCTION_BLOCK 'FD' has property 'M' in place of the ABSTRACT method 'M' of 'FA'",
    ],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; p : POINTER TO FA; END_VAR
p := __NEW(FA);
END_PROGRAM
`,
    ["Cannot instantiate ABSTRACT FUNCTION_BLOCK 'FA'."],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
TYPE TA : FA; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : TA; END_VAR
r[0] := 1;
END_PROGRAM
`,
    ["Cannot instantiate ABSTRACT FUNCTION_BLOCK 'FA'."],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
TYPE TA : ARRAY[0..1] OF FA; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : TA; END_VAR
r[0] := 1;
END_PROGRAM
`,
    ["Cannot instantiate ABSTRACT FUNCTION_BLOCK 'FA'."],
  ],
  [
    `FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
FUNCTION G : FA END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := 1; G();
END_PROGRAM
`,
    ["Cannot instantiate ABSTRACT FUNCTION_BLOCK 'FA'."],
  ],
];

describe("refused declarations", () => {
  it.each(REFUSED)("%#: %s", (source, messages) => {
    expect(errorsOf(source)).toEqual(messages);
  });
});

describe("constant expressions in declarations", () => {
  const program = (declaration: string): string =>
    `PROGRAM Main VAR ${declaration} END_VAR ; END_PROGRAM`;

  // Ed. 3: the limits are constant expressions, and a function call is one
  it.each([
    "a : ARRAY[0..MAX(3, 4)] OF INT;",
    "a : ARRAY[0..MIN(9, 4) + ABS(-1)] OF INT;",
    "a : INT(0..LIMIT(0, 7, 3));",
    "a : ARRAY[SUB(1, 1)..DIV(MUL(2, 6), ADD(1, 2))] OF INT;",
  ])("%s is accepted in every dialect", (declaration) => {
    expect(errorsOf(program(declaration))).toEqual([]);
    expect(errorsOf(program(declaration), "iec-3")).toEqual([]);
  });

  it("refuses a division by zero, and a FUNCTION of the program with the name", () => {
    expect(errorsOf(program("a : ARRAY[0..DIV(1, 0)] OF INT;"))).toEqual([
      "The bounds of an ARRAY must be integer constants: 'DIV(...)' is not a constant",
    ]);
    const own =
      "FUNCTION MAX : INT VAR_INPUT a : INT; b : INT; END_VAR MAX := a + b; END_FUNCTION ";
    expect(errorsOf(own + program("a : ARRAY[0..MAX(1, 4)] OF INT;"))).toEqual([
      "The bounds of an ARRAY must be integer constants: 'MAX(...)' is not a constant",
    ]);
  });

  // Ed. 3: the length of a STRING is an unsigned integer
  it.each(["a : STRING(3 + 1);", "a : STRING[2 * 4];"])(
    "%s needs string_length_expressions",
    (declaration) => {
      expect(errorsOf(program(declaration))).toEqual([]);
      expect(errorsOf(program(declaration), "iec-3")).toEqual([
        expect.stringContaining(
          "a STRING length written as an expression needs the feature string_length_expressions",
        ),
      ]);
    },
  );
});

describe("the sign of a negated unsigned integer", () => {
  const source =
    "PROGRAM Main VAR ud : UDINT := 5; l : LINT; END_VAR l := -ud; END_PROGRAM";
  it("is a DINT with signed_negation, by value without it", () => {
    const cpp = (options: Parameters<typeof compile>[1]): string => {
      const r = compile(source, options);
      expect(r.errors).toEqual([]);
      return r.cppCode;
    };
    expect(cpp({ features: FEATURES })).toContain("iec_neg<DINT_t>(UD)");
    expect(cpp({ dialect: "iec-3" })).toContain("iec_neg<LINT_t>(UD)");
  });
});

describe("init arguments of __NEW", () => {
  const source = `FUNCTION_BLOCK FBI
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR p : POINTER TO FBI; i : POINTER TO INT; END_VAR
p := __NEW(FBI(p := 5)); i := __NEW(INT(5));
END_PROGRAM
`;

  it("need the feature fb_init", () => {
    const { errors } = compile(source, {
      features: [...FEATURES, "-fb_init"],
    });
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringContaining("The init argument list of __NEW(FBI) needs"),
      expect.stringContaining("The init argument list of __NEW(INT) needs"),
    ]);
  });

  it("warns where an in/out of alias elements is passed by copy", () => {
    const { errors, warnings } = compile(
      `TYPE AI : INT; TA : ARRAY[0..2] OF AI; END_TYPE
FUNCTION G : INT VAR_IN_OUT a : TA; END_VAR a[1] := 6; G := a[1]; END_FUNCTION
PROGRAM Main VAR a : ARRAY[0..2] OF INT; i : INT; END_VAR
i := G(a);
END_PROGRAM
`,
      { features: FEATURES },
    );
    expect(errors).toEqual([]);
    expect(warnings.map((w) => w.message)).toEqual([
      expect.stringContaining("passed by copy-in / copy-out, not by reference"),
    ]);
  });

  it("gives the default of a second enumeration its own value beside a list", () => {
    const { errors } = compile(
      `TYPE E_M : (ccc, ddd := 7) := ddd; END_TYPE
PROGRAM Main VAR a : E_M; END_VAR ; END_PROGRAM
`,
      {
        features: FEATURES,
        fileName: "main.st",
        additionalSources: [
          {
            fileName: "GVL_N.st",
            source: "VAR_GLOBAL ddd : INT := 5; END_VAR\n",
          },
          {
            fileName: "E_N.st",
            source: "TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE\n",
          },
        ],
      },
    );
    expect(errors).toEqual([]);
  });
});
