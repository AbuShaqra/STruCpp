// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Elements and members of constants, SEL, MUX, shifts and rounded REALs where
 * a constant is needed; FB_init of local instances; METHODs and S= behind a
 * PROPERTY; ABSTRACT members of a library's block.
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

const errorsOf = (
  source: string,
  options: Parameters<typeof compile>[1] = { features: FEATURES },
): string[] => compile(source, options).errors.map((e) => e.message);

/** Title, program, the first values of its `r`. */
const RUNS: Array<[string, string, string]> = [
  [
    "constant elements and functions as ARRAY bounds",
    `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..28] OF DINT; 
  a0 : ARRAY[0..KA[1]] OF INT;
  a1 : ARRAY[0..KA[KA[0] - 1]] OF INT;
  a2 : ARRAY[0..KS.m] OF INT;
  a3 : ARRAY[0..KS.n] OF INT;
  a4 : ARRAY[0..KS.a[1]] OF INT;
  a5 : ARRAY[0..KB[1,0]] OF INT;
  a6 : ARRAY[0..KR[2]] OF INT;
  a7 : ARRAY[0..KR[3]] OF INT;
  a8 : ARRAY[0..KN[1][1]] OF INT;
  a9 : ARRAY[0..KT[1].n] OF INT;
  a10 : ARRAY[0..KT[1].m] OF INT;
  a11 : ARRAY[0..K1] OF INT;
  a12 : ARRAY[0..K2] OF INT;
  a13 : ARRAY[0..K3] OF INT;
  a14 : ARRAY[0..SEL(TRUE, 2, 3)] OF INT;
  a15 : ARRAY[0..SEL(FALSE, K1, 6)] OF INT;
  a16 : ARRAY[0..MUX(1, 2, 3)] OF INT;
  a17 : ARRAY[0..SHL(1, 2)] OF INT;
  a18 : ARRAY[0..SHR(16, 2)] OF INT;
  a19 : ARRAY[0..ROL(BYTE#1, 2)] OF INT;
  a20 : ARRAY[0..ROR(BYTE#16, 2)] OF INT;
  a21 : ARRAY[0..(7 AND 5)] OF INT;
  a22 : ARRAY[0..(4 OR 1)] OF INT;
  a23 : ARRAY[0..(7 XOR 2)] OF INT;
  a24 : ARRAY[0..TO_INT(4.0)] OF INT;
  a25 : ARRAY[0..DINT_TO_INT(4)] OF INT;
  a26 : ARRAY[0..TO_DINT(KA[1])] OF INT;
  a27 : ARRAY[0..ABS(-4)] OF INT;
  a28 : ARRAY[0..(7 MOD 4)] OF INT; END_VAR
r[0] := UPPER_BOUND(a0, 1);
r[1] := UPPER_BOUND(a1, 1);
r[2] := UPPER_BOUND(a2, 1);
r[3] := UPPER_BOUND(a3, 1);
r[4] := UPPER_BOUND(a4, 1);
r[5] := UPPER_BOUND(a5, 1);
r[6] := UPPER_BOUND(a6, 1);
r[7] := UPPER_BOUND(a7, 1);
r[8] := UPPER_BOUND(a8, 1);
r[9] := UPPER_BOUND(a9, 1);
r[10] := UPPER_BOUND(a10, 1);
r[11] := UPPER_BOUND(a11, 1);
r[12] := UPPER_BOUND(a12, 1);
r[13] := UPPER_BOUND(a13, 1);
r[14] := UPPER_BOUND(a14, 1);
r[15] := UPPER_BOUND(a15, 1);
r[16] := UPPER_BOUND(a16, 1);
r[17] := UPPER_BOUND(a17, 1);
r[18] := UPPER_BOUND(a18, 1);
r[19] := UPPER_BOUND(a19, 1);
r[20] := UPPER_BOUND(a20, 1);
r[21] := UPPER_BOUND(a21, 1);
r[22] := UPPER_BOUND(a22, 1);
r[23] := UPPER_BOUND(a23, 1);
r[24] := UPPER_BOUND(a24, 1);
r[25] := UPPER_BOUND(a25, 1);
r[26] := UPPER_BOUND(a26, 1);
r[27] := UPPER_BOUND(a27, 1);
r[28] := UPPER_BOUND(a28, 1);
END_PROGRAM
`,
    "3 3 4 3 7 3 5 8 9 5 2 3 4 3 3 3 3 4 4 4 4 5 5 5 4 4 3 4 3",
  ],
  [
    "a range of constant elements as a CASE label",
    `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT := 3; END_VAR
CASE i OF KA[0]..KA[1]: r[0] := 7; END_CASE
END_PROGRAM
`,
    "7",
  ],
  [
    "a constant's member as a CASE label",
    `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT := 4; END_VAR
CASE i OF KS.m, 9: r[0] := 7; END_CASE
END_PROGRAM
`,
    "7",
  ],
  [
    "an element of a block's own constant as a CASE label",
    `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT := 5; END_VAR VAR CONSTANT LA : ARRAY[1..2] OF INT := [4, 5]; END_VAR
CASE i OF LA[2]: r[0] := 7; END_CASE
END_PROGRAM
`,
    "7",
  ],
  [
    "calls among CASE labels",
    `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT := 9; END_VAR
CASE i OF 1, MAX(K, 9), 12: r[0] := 7; 20..MAX(22, 23): r[0] := 1; END_CASE
END_PROGRAM
`,
    "7",
  ],
  [
    "block calls beside CASE labels",
    `FUNCTION_BLOCK FB VAR_INPUT x : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := x; END_FUNCTION_BLOCK
TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT := 9; f : FB; END_VAR
CASE i OF 1: f(x := 3); 2: r[0] := 1; 9: f(x := (3)); f(x := 4, o => r[0]); 3: ; END_CASE
END_PROGRAM
`,
    "4",
  ],
  [
    "a CASE label in parentheses",
    `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT := 4; END_VAR
CASE i OF (K + 1): r[0] := 7; END_CASE
END_PROGRAM
`,
    "7",
  ],
  [
    "a shift as a CASE label",
    `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : WORD := 8; END_VAR
CASE i OF SHL(WORD#1, 3): r[0] := 7; END_CASE
END_PROGRAM
`,
    "7",
  ],
  [
    "a rounded REAL as a CASE label",
    `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT := 4; END_VAR
CASE i OF TO_INT(4.0): r[0] := 7; END_CASE
END_PROGRAM
`,
    "7",
  ],
  [
    "a CASE label in a PROPERTY",
    `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
FUNCTION_BLOCK FP VAR i : INT := 9; END_VAR PROPERTY p : INT GET VAR CONSTANT KA : ARRAY[0..1] OF INT := [8, 9]; END_VAR CASE i OF KA[1]: p := 5; END_CASE END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FP; END_VAR
r[0] := f.p;
END_PROGRAM
`,
    "5",
  ],
  [
    "a BYTE element as a CASE label",
    `VAR_GLOBAL CONSTANT KB : ARRAY[0..1] OF BYTE := [16#10, 16#FF]; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : BYTE := 16#FF; j : USINT := 255; END_VAR
CASE i OF KB[1]: r[0] := 7; END_CASE
END_PROGRAM
`,
    "7",
  ],
  [
    "constant elements in TYPE bounds",
    `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
TYPE TA : ARRAY[0..KA[1]] OF INT; TS : INT(0..KS.m); END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : TA; s : TS; END_VAR
r[0] := UPPER_BOUND(a, 1); s := 4; r[1] := s;
END_PROGRAM
`,
    "3 4",
  ],
  [
    "a block's own constants as bounds",
    `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE FUNCTION_BLOCK FB VAR CONSTANT LA : ARRAY[0..1] OF INT := [4, 6]; LS : SK; END_VAR VAR a : ARRAY[0..LA[1]] OF INT; b : ARRAY[0..LS.m] OF INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := UPPER_BOUND(a, 1) * 10 + UPPER_BOUND(b, 1); END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FB; END_VAR
f(); r[0] := f.o;
END_PROGRAM
`,
    "62",
  ],
  [
    "a constant element as a STRING length",
    `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s : STRING(KA[1]); END_VAR
s := 'abcdef'; r[0] := LEN(s);
END_PROGRAM
`,
    "3",
  ],
  [
    "SHL as an enumeration value",
    `TYPE E : (a := SHL(1, 3), b); END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : E := E.b; i : INT; END_VAR
i := x; r[0] := i; x := E.a; i := x; r[1] := i;
END_PROGRAM
`,
    "9 8",
  ],
  [
    "constant elements and functions as enumeration values",
    `VAR_GLOBAL CONSTANT K : WORD := ROL(WORD#1, 4); KA : ARRAY[0..1] OF INT := [5, 6]; END_VAR TYPE E : (a := KA[1], b, c := K, d := SEL(TRUE, 1, 30), e := TO_INT(7.0)); END_TYPE
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; i : INT; END_VAR
i := E.b; r[0] := i; i := E.c; r[1] := i; i := E.d; r[2] := i; i := E.e; r[3] := i;
END_PROGRAM
`,
    "7 16 30 7",
  ],
  [
    "SHL as a value of an inline enumeration",
    `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : (a := SHL(1, 3), b) := b; i : INT; END_VAR
i := x; r[0] := i; CASE x OF a: r[1] := 1; b: r[1] := 2; END_CASE
END_PROGRAM
`,
    "9 2",
  ],
  [
    "a METHOD behind the PROPERTY of a result",
    `FUNCTION_BLOCK FC VAR v : INT; END_VAR VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR METHOD Cfg : INT VAR_INPUT x : INT; END_VAR v := v + x; Cfg := v; END_METHOD PROPERTY me : REFERENCE TO FC GET me REF= THIS^; END_GET END_PROPERTY PROPERTY val : INT GET val := v; END_GET END_PROPERTY o := o + i; END_FUNCTION_BLOCK
INTERFACE IC PROPERTY pc : REFERENCE TO FC GET END_GET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS IC VAR c : FC; END_VAR PROPERTY pc : REFERENCE TO FC GET pc REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK VAR_GLOBAL ga : FA; n : INT; END_VAR FUNCTION_BLOCK FM METHOD M : REFERENCE TO FA n := n + 1; M REF= ga; END_METHOD METHOD I : IC n := n + 1; I := ga; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; f : FM; END_VAR
f.M().pc.Cfg(3); r[0] := f.M().pc.Cfg(4); r[1] := n; r[2] := f.M().pc.me.Cfg(1); r[3] := f.M().pc.val; r[4] := f.M().pc.me.val;
END_PROGRAM
`,
    "7 2 8 8 8",
  ],
  [
    "the same through an INTERFACE",
    `FUNCTION_BLOCK FC VAR v : INT; END_VAR VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR METHOD Cfg : INT VAR_INPUT x : INT; END_VAR v := v + x; Cfg := v; END_METHOD PROPERTY me : REFERENCE TO FC GET me REF= THIS^; END_GET END_PROPERTY PROPERTY val : INT GET val := v; END_GET END_PROPERTY o := o + i; END_FUNCTION_BLOCK
INTERFACE IC PROPERTY pc : REFERENCE TO FC GET END_GET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS IC VAR c : FC; END_VAR PROPERTY pc : REFERENCE TO FC GET pc REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK VAR_GLOBAL ga : FA; n : INT; END_VAR FUNCTION_BLOCK FM METHOD M : REFERENCE TO FA n := n + 1; M REF= ga; END_METHOD METHOD I : IC n := n + 1; I := ga; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FM; END_VAR
f.I().pc.Cfg(3); r[0] := f.I().pc.Cfg(4); r[1] := f.I().pc.val;
END_PROGRAM
`,
    "7 7",
  ],
  [
    "such a call as the argument of another",
    `FUNCTION_BLOCK FC VAR v : INT; END_VAR VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR METHOD Cfg : INT VAR_INPUT x : INT; END_VAR v := v + x; Cfg := v; END_METHOD PROPERTY me : REFERENCE TO FC GET me REF= THIS^; END_GET END_PROPERTY PROPERTY val : INT GET val := v; END_GET END_PROPERTY o := o + i; END_FUNCTION_BLOCK
INTERFACE IC PROPERTY pc : REFERENCE TO FC GET END_GET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS IC VAR c : FC; END_VAR PROPERTY pc : REFERENCE TO FC GET pc REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK VAR_GLOBAL ga : FA; n : INT; END_VAR FUNCTION_BLOCK FM METHOD M : REFERENCE TO FA n := n + 1; M REF= ga; END_METHOD METHOD I : IC n := n + 1; I := ga; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FM; END_VAR
r[0] := f.M().pc.Cfg(x := f.M().pc.Cfg(4)); r[1] := n;
END_PROGRAM
`,
    "8 2",
  ],
  [
    "S= and R= of a REFERENCE TO property run GET once",
    `TYPE SB : STRUCT b, c : BOOL; w : WORD; a : ARRAY[0..1] OF BOOL; END_STRUCT END_TYPE VAR_GLOBAL n : INT; gb : BOOL; gs : SB; END_VAR FUNCTION_BLOCK FA PROPERTY p : REFERENCE TO BOOL GET n := n + 1; p REF= gb; END_GET END_PROPERTY PROPERTY s : REFERENCE TO SB GET n := n + 1; s REF= gs; END_GET END_PROPERTY METHOD M : REFERENCE TO SB n := n + 1; M REF= gs; END_METHOD METHOD Own p S= TRUE; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; f : FA; t : BOOL := TRUE; u : BOOL; END_VAR
f.p S= t; IF gb THEN r[0] := n; END_IF f.p R= u; IF gb THEN r[1] := n; END_IF f.p R= t; IF NOT gb THEN r[2] := n; END_IF
END_PROGRAM
`,
    "1 1 2",
  ],
  [
    "S= of the block's own property",
    `TYPE SB : STRUCT b, c : BOOL; w : WORD; a : ARRAY[0..1] OF BOOL; END_STRUCT END_TYPE VAR_GLOBAL n : INT; gb : BOOL; gs : SB; END_VAR FUNCTION_BLOCK FA PROPERTY p : REFERENCE TO BOOL GET n := n + 1; p REF= gb; END_GET END_PROPERTY PROPERTY s : REFERENCE TO SB GET n := n + 1; s REF= gs; END_GET END_PROPERTY METHOD M : REFERENCE TO SB n := n + 1; M REF= gs; END_METHOD METHOD Own p S= TRUE; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FA; t : BOOL := TRUE; END_VAR
f.Own(); r[0] := n; IF gb THEN r[1] := 1; END_IF
END_PROGRAM
`,
    "1 1",
  ],
  [
    "S= of an element behind a property",
    `TYPE SB : STRUCT b, c : BOOL; w : WORD; a : ARRAY[0..1] OF BOOL; END_STRUCT END_TYPE VAR_GLOBAL n : INT; gb : BOOL; gs : SB; END_VAR FUNCTION_BLOCK FA PROPERTY p : REFERENCE TO BOOL GET n := n + 1; p REF= gb; END_GET END_PROPERTY PROPERTY s : REFERENCE TO SB GET n := n + 1; s REF= gs; END_GET END_PROPERTY METHOD M : REFERENCE TO SB n := n + 1; M REF= gs; END_METHOD METHOD Own p S= TRUE; END_METHOD END_FUNCTION_BLOCK
FUNCTION FX : BOOL n := n + 10; FX := TRUE; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FA; i : INT := 1; END_VAR
f.s.a[i] S= FX(); r[0] := n; IF gs.a[1] THEN r[1] := 1; END_IF
END_PROGRAM
`,
    "11 1",
  ],
  [
    "S= of a member of a result",
    `TYPE SB : STRUCT b, c : BOOL; w : WORD; a : ARRAY[0..1] OF BOOL; END_STRUCT END_TYPE VAR_GLOBAL n : INT; gb : BOOL; gs : SB; END_VAR FUNCTION_BLOCK FA PROPERTY p : REFERENCE TO BOOL GET n := n + 1; p REF= gb; END_GET END_PROPERTY PROPERTY s : REFERENCE TO SB GET n := n + 1; s REF= gs; END_GET END_PROPERTY METHOD M : REFERENCE TO SB n := n + 1; M REF= gs; END_METHOD METHOD Own p S= TRUE; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FA; t : BOOL := TRUE; END_VAR
f.M().b S= t; f.M().c S= FALSE; r[0] := n; IF gs.b THEN r[1] := 1; END_IF
END_PROGRAM
`,
    "2 1",
  ],
  [
    "FB_init of an instance of a FUNCTION",
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := q * 10 + k; END_METHOD METHOD G : INT G := q; END_METHOD END_FUNCTION_BLOCK
FUNCTION G : INT VAR l : FBN(k := 3); END_VAR G := l.q; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT;  END_VAR
r[0] := G(); r[1] := G();
END_PROGRAM
`,
    "13 13",
  ],
  [
    "FB_init with the METHOD's input",
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := q * 10 + k; END_METHOD METHOD G : INT G := q; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FM METHOD M : INT VAR_INPUT i : INT; END_VAR VAR l : FBN(k := i); a : ARRAY[0..1] OF FBN[(k := 5), (k := 6)]; END_VAR M := l.G() * 100 + a[1].q; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FM; END_VAR
r[0] := f.M(2); r[1] := f.M(3);
END_PROGRAM
`,
    "1216 1316",
  ],
  [
    "FB_init in VAR_TEMP",
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := q * 10 + k; END_METHOD METHOD G : INT G := q; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FM VAR_OUTPUT o : INT; END_VAR VAR_TEMP l : FBN(k := 3); END_VAR o := l.q; END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FM; END_VAR
f(); r[0] := f.o;
END_PROGRAM
`,
    "13",
  ],
  [
    "FB_init without inputs in a FUNCTION",
    `FUNCTION_BLOCK FBP VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 7; END_METHOD END_FUNCTION_BLOCK FUNCTION G : INT VAR l : FBP; END_VAR G := l.q; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := G();
END_PROGRAM
`,
    "7",
  ],
  [
    "FB_init in VAR_STAT of a FUNCTION runs once",
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := q * 10 + k; END_METHOD METHOD G : INT q := q + 1; G := q; END_METHOD END_FUNCTION_BLOCK
FUNCTION G : INT VAR_STAT l : FBN(k := 3); END_VAR G := l.G(); END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT;  END_VAR
r[0] := G(); r[1] := G();
END_PROGRAM
`,
    "14 15",
  ],
  [
    "FB_init in VAR_STAT of a METHOD",
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := q * 10 + k; END_METHOD METHOD G : INT q := q + 1; G := q; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FM METHOD M : INT VAR_STAT l : FBN(k := 3); END_VAR M := l.G(); END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f, g : FM; END_VAR
r[0] := f.M(); r[1] := g.M();
END_PROGRAM
`,
    "14 15",
  ],
  [
    "FB_init in VAR_STAT of a block",
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := q * 10 + k; END_METHOD METHOD G : INT q := q + 1; G := q; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FM VAR_STAT l : FBN(k := 3); a : ARRAY[0..1] OF FBN[(1), (2)]; END_VAR VAR_OUTPUT o, p : INT; END_VAR o := l.G(); p := a[1].G(); END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; f, g : FM; END_VAR
f(); g(); r[0] := f.o; r[1] := g.o; r[2] := g.p;
END_PROGRAM
`,
    "14 15 14",
  ],
  [
    "FB_init in VAR_STAT of a global block",
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := q * 10 + k; END_METHOD METHOD G : INT q := q + 1; G := q; END_METHOD END_FUNCTION_BLOCK
VAR_GLOBAL f, g : FM; END_VAR FUNCTION_BLOCK FM VAR_STAT l : FBN(k := 3); END_VAR VAR_OUTPUT o : INT; END_VAR o := l.G(); END_FUNCTION_BLOCK FUNCTION_BLOCK FD EXTENDS FM END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; h : FD; END_VAR
f(); g(); h(); r[0] := f.o; r[1] := g.o; r[2] := h.o;
END_PROGRAM
`,
    "14 15 0",
  ],
  [
    "FB_init in VAR_STAT of a block made by __NEW",
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT := 1; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := q * 10 + k; END_METHOD METHOD G : INT q := q + 1; G := q; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FM VAR_STAT l : FBN(k := 3); END_VAR VAR_OUTPUT o : INT; END_VAR o := l.G(); END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; p : POINTER TO FM; i : INT; END_VAR
FOR i := 0 TO 1 DO p := __NEW(FM); p^(); r[i] := p^.o; __DELETE(p); END_FOR
END_PROGRAM
`,
    "14 15",
  ],
];

describe.skipIf(!hasGpp)("constant elements and local instances (g++)", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-elements-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (
    title: string,
    source: string,
    count: number,
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      libraries,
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

  it("a block that implements a library's ABSTRACT members", () => {
    expect(
      run(
        "abstract",
        `FUNCTION_BLOCK FD EXTENDS AB METHOD M : INT M := 3; END_METHOD PROPERTY p : INT GET p := v; END_GET SET v := p; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; a : FD; q : POINTER TO AB; END_VAR
q := ADR(a); q^.p := 5; r[0] := q^.N(); r[1] := a.p;
END_PROGRAM
`,
        2,
        [abstractLibrary()],
      ),
    ).toBe("3 5");
  });
});

const abstractLibrary = (): StlibArchive => {
  const built = compileStlib(
    [
      {
        fileName: "LA.st",
        source: `FUNCTION_BLOCK ABSTRACT AB VAR_OUTPUT v : INT; END_VAR METHOD ABSTRACT M : INT END_METHOD PROPERTY ABSTRACT p : INT GET END_GET SET END_SET END_PROPERTY METHOD N : INT N := M(); END_METHOD END_FUNCTION_BLOCK
`,
      },
    ],
    {
      name: "LA",
      version: "1.0.0",
      namespace: "la",
      stNamespace: "LA",
      features: FEATURES,
    },
  );
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
};

describe("a library's ABSTRACT block", () => {
  const REFUSED: Array<[string, string, string]> = [
    [
      "an instance",
      `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : AB; END_VAR
;
END_PROGRAM
`,
      "Cannot instantiate ABSTRACT FUNCTION_BLOCK 'AB'.",
    ],
    [
      "__NEW",
      `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : POINTER TO AB; END_VAR
a := __NEW(AB);
END_PROGRAM
`,
      "Cannot instantiate ABSTRACT FUNCTION_BLOCK 'AB'.",
    ],
    [
      "a block without its METHOD",
      `FUNCTION_BLOCK FD EXTENDS AB END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : FD; END_VAR
;
END_PROGRAM
`,
      "FUNCTION_BLOCK 'FD' does not provide the ABSTRACT method 'M' of 'AB'; declare 'FD' ABSTRACT or give it one",
    ],
    [
      "a block without its SET",
      `FUNCTION_BLOCK FD EXTENDS AB METHOD M : INT M := 3; END_METHOD PROPERTY p : INT GET p := 1; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : FD; END_VAR
;
END_PROGRAM
`,
      "FUNCTION_BLOCK 'FD' provides the ABSTRACT property 'p' of 'AB' without its SET accessor",
    ],
    [
      "a call of its METHOD",
      `FUNCTION_BLOCK FD EXTENDS AB METHOD M : INT M := SUPER^.M(); END_METHOD PROPERTY p : INT GET p := 1; END_GET SET ; END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : FD; END_VAR
;
END_PROGRAM
`,
      "SUPER^.M has nothing to run: 'M' is ABSTRACT in 'AB'",
    ],
  ];
  it.each(REFUSED)("refuses %s", (_title, source, message) => {
    expect(
      errorsOf(source, { features: FEATURES, libraries: [abstractLibrary()] }),
    ).toContain(message);
  });
});

describe("constant expressions that stay refused", () => {
  const REFUSED: Array<[string, string, string]> = [
    [
      "an index past the constant ARRAY",
      `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..KA[2]] OF INT; END_VAR
;
END_PROGRAM
`,
      "The bounds of an ARRAY must be integer constants: 'KA' is not a constant",
    ],
    [
      "a member the constant lacks",
      `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..KS.x] OF INT; END_VAR
;
END_PROGRAM
`,
      "The bounds of an ARRAY must be integer constants: 'KS.x' is not a constant",
    ],
    [
      "a user FUNCTION as a CASE label",
      `FUNCTION MyF : INT VAR_INPUT x : INT; END_VAR MyF := x; END_FUNCTION
TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT := 9; END_VAR
CASE i OF MyF(9): r[0] := 7; END_CASE
END_PROGRAM
`,
      "CASE label is not a constant expression: the value of 'MYF(...)' is not known to the compiler",
    ],
    [
      "a variable in a CASE label's call",
      `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT := 9; v : INT; END_VAR
CASE i OF MAX(v, 9): r[0] := 7; END_CASE
END_PROGRAM
`,
      "CASE label is not a constant expression: 'v' is a variable",
    ],
    [
      "ROL without a type",
      `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..ROL(1, 2)] OF INT; END_VAR
;
END_PROGRAM
`,
      "The bounds of an ARRAY must be integer constants: 'ROL(...)' is not a constant",
    ],
    [
      "a number REAL and LREAL round to different integers",
      `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..TO_INT(2.4999999999)] OF INT; END_VAR
;
END_PROGRAM
`,
      "The bounds of an ARRAY must be integer constants: '2.4999999999' is not a constant",
    ],
  ];
  it.each(REFUSED)("%s", (_title, source, message) => {
    expect(errorsOf(source)).toEqual([message]);
  });

  it("the elements of a library's constant whose values an older archive does not record", () => {
    const { archive } = compileStlib(
      [
        {
          fileName: "LA.st",
          source:
            "VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; END_VAR\n",
        },
      ],
      { name: "LA", version: "1.0.0", namespace: "la" },
    );
    for (const g of archive.manifest.globals ?? []) delete g.constantValue;
    expect(
      errorsOf(
        "PROGRAM Main VAR a : ARRAY[0..KA[1]] OF INT; END_VAR END_PROGRAM\n",
        { libraries: [archive] },
      ),
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 'KA' is a library constant, which carries no value here",
    ]);
  });
});

it("constant elements and calls need no feature: Ed. 3 takes any constant expression", () => {
  const PROGRAMS = [
    `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..KA[1]] OF INT; END_VAR
r[0] := UPPER_BOUND(a, 1);
END_PROGRAM
`,
    `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..SEL(TRUE, 2, 3)] OF INT; END_VAR
r[0] := UPPER_BOUND(a, 1);
END_PROGRAM
`,
    `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..SHL(BYTE#1, 2)] OF INT; END_VAR
r[0] := UPPER_BOUND(a, 1);
END_PROGRAM
`,
    `TYPE TR : ARRAY[0..1] OF INT; END_TYPE TYPE TN : ARRAY[0..1] OF TR; END_TYPE
TYPE SK : STRUCT m : INT := 2; n : INT := 3; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KB : ARRAY[0..1,0..1] OF INT := [1, 2, 3, 4]; KR : ARRAY[1..4] OF INT := [2(5), 2(8)]; KN : TN := [[1, 2], [3, 9]]; KT : ARRAY[0..1] OF SK := [(m := 1), (n := 5)]; K1 : INT := KA[1]; K2 : INT := KS.m; K3 : INT := SEL(TRUE, 2, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..KS.m] OF INT; END_VAR
r[0] := UPPER_BOUND(a, 1);
END_PROGRAM
`,
    `TYPE SK : STRUCT m : INT := 2; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..1] OF INT := [2, 3]; KS : SK := (m := 4); KQ : INT := SEL(TRUE, 7, 8); KW : WORD := SHL(WORD#1, 3); END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; i : INT := 8; END_VAR
CASE i OF SEL(TRUE, 7, 8), KA[1]: r[0] := 7; END_CASE;
END_PROGRAM
`,
  ];
  for (const source of PROGRAMS) {
    expect(errorsOf(source, { dialect: "iec-3" })).toEqual([]);
  }
});
