// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Pointer aliases, ARRAY pointees, references to ARRAYs and array literals
 * where a named or inline type was refused though its sibling form worked.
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

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

interface Case {
  name: string;
  /** Declarations before the PROGRAM; with `archived`, also run from a library. */
  library?: string;
  archived?: boolean;
  declarations: string;
  body: string;
  expected: string;
  /** Features on top of the default set, instead of the TwinCAT ones. */
  features?: string[];
}

const count = (c: Case): number => c.expected.split(" ").length;
const program = (c: Case): string => `TYPE A1 : ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..${count(c) - 1}] OF DINT; ${c.declarations} END_VAR
${c.body}
END_PROGRAM
`;

const FOR_POINTER_ALIAS: Case[] = [
  {
    name: "FOR over an alias of POINTER TO",
    archived: true,
    library: `TYPE PINT : POINTER TO INT; PP : PINT; RI : REFERENCE TO INT; END_TYPE
FUNCTION F : INT
VAR_INPUT s, e : PP; END_VAR
VAR q : PP; END_VAR
FOR q := s TO e BY SIZEOF(INT) DO F := F + q^; END_FOR
END_FUNCTION
FUNCTION_BLOCK B
VAR a : ARRAY[0..3] OF INT := [1, 2, 3, 4]; q : PINT; END_VAR
METHOD M : INT
FOR q := ADR(a[0]) TO ADR(a[3]) BY 2 DO M := M + q^; END_FOR
END_METHOD
END_FUNCTION_BLOCK
`,
    declarations:
      "a : ARRAY[0..3] OF INT := [1, 2, 3, 4]; b : B; q : PINT; ri : RI; i : INT;",
    body: `r[0] := F(ADR(a[0]), ADR(a[3])); r[1] := b.M();
FOR q := ADR(a[3]) TO ADR(a[0]) BY -2 DO r[2] := r[2] * 10 + q^; END_FOR
FOR q := ADR(a[0]) TO ADR(a[0]) + 6 BY 2 DO r[3] := r[3] * 10 + q^; END_FOR
ri REF= i; FOR ri := 0 TO 10 BY 2 DO r[4] := r[4] + 1; END_FOR`,
    expected: "10 10 4321 1234 6",
  },
];

const ADDRESS_SUMS: Case[] = [
  {
    name: "sums of addresses that balance as a whole",
    declarations:
      "y : INT := 6; z : INT := 7; xw : __XWORD; u : ULINT; p, p2 : POINTER TO INT; a : ARRAY[0..3] OF INT := [1, 2, 3, 4];",
    body: `xw := ADR(y) - 5; xw := ADR(y) - xw + ADR(y) - ADR(y); u := xw; r[0] := ULINT_TO_DINT(u);
u := ADR(y) + ADR(z) - ADR(y); IF u = ADR(z) THEN r[1] := 1; END_IF
u := 4 - ADR(y) + ADR(y); r[2] := ULINT_TO_DINT(u);
p := ADR(a[0]); p2 := ADR(a[2]); u := p2 - p + p2 - p; r[3] := ULINT_TO_DINT(u);
p2 := p + p2 - p; r[4] := p2^; p2 := (p + p2) - (p + 2); r[5] := p2^;
xw := ADR(y); p := ADR(y) + ADR(z) - xw; r[6] := p^; p := xw - ADR(y) + xw; r[7] := p^;
p := SEL(TRUE, ADR(y), ADR(y) + ADR(z) - ADR(y)); r[8] := p^;
IF p + ADR(y) - p = ADR(y) THEN r[9] := 1; END_IF`,
    expected: "5 1 4 8 3 2 7 6 7 1",
  },
  {
    name: "sums of addresses that balance as a whole, by default",
    features: [],
    declarations: "y : INT := 6; z : INT := 7; p, p2 : POINTER TO INT;",
    body: `p := ADR(y) + ADR(z) - ADR(y); r[0] := p^; p2 := ADR(y) - p + ADR(z); r[1] := p2^;`,
    expected: "7 6",
  },
];

const SAME_ARRAYS: Case[] = [
  {
    name: "references to ARRAY types of one shape",
    features: [],
    archived: true,
    library: `TYPE L1 : ARRAY[0..1] OF INT; L2 : ARRAY[0..1] OF INT; LR : REF_TO L2; END_TYPE
TYPE LS : STRUCT m : REF_TO L2; END_STRUCT END_TYPE
FUNCTION FI : INT
VAR_INPUT p : REF_TO L1; END_VAR
FI := p^[1];
END_FUNCTION
FUNCTION GR : REF_TO L2
VAR_INPUT p : REF_TO L2; END_VAR
GR := p;
END_FUNCTION
FUNCTION_BLOCK BR
VAR_INPUT i : REF_TO L1; END_VAR
VAR_OUTPUT o : REF_TO L1; END_VAR
o := i;
END_FUNCTION_BLOCK
`,
    declarations:
      "x : A1 := [1, 2]; y : L2 := [3, 4]; a : REF_TO A1; b : REF_TO L2; r2 : LR; s : LS; ar : ARRAY[0..1] OF REF_TO A1; f : BR; pa : REF_TO REF_TO A1; pb : REF_TO REF_TO L2;",
    body: `b := REF(y); a := b; r[0] := a^[1]; r2 := b; a := r2; r[1] := a^[0]; s.m := a; r[2] := s.m^[0]; ar[1] := s.m; r[3] := ar[1]^[1];
r[4] := FI(b); a := GR(REF(x)); r[5] := a^[1]; IF a <> b THEN r[6] := 1; END_IF
f(i := a, o => b); r[7] := b^[0]; pb := REF(b); pa := pb; r[8] := pa^^[1];`,
    expected: "4 3 3 4 4 2 1 1 2",
  },
  {
    name: "references to ARRAYs of STRUCTs, strings, enumerations and arrays, and inline ones",
    library: `TYPE S : STRUCT x : INT; END_STRUCT; E : (E0, E1); SA : INT(0..3); SB : INT(0..3); END_TYPE
TYPE B1 : ARRAY[0..1, 0..1] OF S; B2 : ARRAY[0..1, 0..1] OF S; C1 : ARRAY[0..1] OF B1; C2 : ARRAY[0..1] OF B2; END_TYPE
TYPE E1A : ARRAY[0..1] OF E; E2A : ARRAY[0..1] OF E; T1 : ARRAY[0..1] OF STRING(5); T2 : ARRAY[0..1] OF STRING(5); END_TYPE
TYPE U1 : ARRAY[0..1] OF SA; U2 : ARRAY[0..1] OF SB; END_TYPE
`,
    declarations:
      "c : C2; ca : REF_TO C1; cb : REF_TO C2; e : E2A := [E1, E1]; ea : REF_TO E1A; eb : REF_TO E2A; t : T2 := ['ab', 'cde']; ta : REF_TO T1; tb : REF_TO T2; u : U2; ua : REF_TO U1; ub : REF_TO U2; x : A1 := [8, 9]; xa : REF_TO A1; xi : REF_TO ARRAY[0..1] OF INT;",
    body: `cb := REF(c); ca := cb; ca^[1][0, 1].x := 7; r[0] := c[1][0, 1].x; eb := REF(e); ea := eb; r[1] := ea^[0]; tb := REF(t); ta := tb; r[2] := LEN(ta^[1]);
u[1] := 3; ub := REF(u); ua := ub; r[3] := ua^[1]; xa := REF(x); xi := xa; r[4] := xi^[0]; x[1] := 10; xa := xi; r[5] := xa^[1];`,
    expected: "7 1 3 3 8 10",
  },
];

const RETURNED = `TYPE N : STRUCT k : INT; a : ARRAY[0..1] OF INT; w : WORD; END_STRUCT END_TYPE
TYPE AN : ARRAY[0..1] OF INT; EN : (E0, E1); PN : POINTER TO N; T5 : STRING(5); END_TYPE
TYPE S : STRUCT ps : POINTER TO N; pn : PN; pi : POINTER TO INT; pa : POINTER TO AN; pp : POINTER TO POINTER TO INT; pe : POINTER TO EN; pst : POINTER TO STRING; ap : ARRAY[0..1] OF POINTER TO INT;
  txt : STRING := 'abc'; w : WSTRING := "xyz"; t : T5 := 'pq'; ts : ARRAY[0..1] OF STRING(4) := ['mn', 'op']; END_STRUCT END_TYPE
FUNCTION GS : POINTER TO S
VAR_INPUT p : POINTER TO S; END_VAR
GS := p;
END_FUNCTION
FUNCTION GI : POINTER TO INT
VAR_INPUT p : POINTER TO INT; END_VAR
GI := p;
END_FUNCTION
FUNCTION GP : POINTER TO POINTER TO INT
VAR_INPUT p : POINTER TO POINTER TO INT; END_VAR
GP := p;
END_FUNCTION
FUNCTION GA : POINTER TO ARRAY[0..1] OF INT
VAR_INPUT p : POINTER TO ARRAY[0..1] OF INT; END_VAR
GA := p;
END_FUNCTION
FUNCTION GT : POINTER TO STRING
VAR_INPUT p : POINTER TO STRING; END_VAR
GT := p;
END_FUNCTION
FUNCTION INC : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; INC := x;
END_FUNCTION
FUNCTION SUM : INT
VAR_INPUT x : ARRAY[0..1] OF INT; END_VAR
SUM := x[0] + x[1];
END_FUNCTION
FUNCTION_BLOCK B
VAR s : S; a : ARRAY[0..1] OF INT := [1, 2]; END_VAR
METHOD M : POINTER TO S
s.pi := ADR(a[0]); M := ADR(s);
END_METHOD
METHOD R : REFERENCE TO S
R REF= s;
END_METHOD
METHOD Me : POINTER TO B
Me := THIS;
END_METHOD
PROPERTY P : POINTER TO INT
GET
P := ADR(a[0]);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;

const RETURNED_POINTERS: Case[] = [
  {
    name: "a pointer member behind a returned pointer, indexed",
    archived: true,
    library: RETURNED,
    declarations:
      "s : S; n : ARRAY[0..1] OF N; i : ARRAY[0..1] OF INT := [3, 4]; aa : ARRAY[0..1] OF AN; pi : ARRAY[0..1] OF POINTER TO INT; e : ARRAY[0..1] OF EN; st : ARRAY[0..1] OF STRING := ['ab', 'cde']; k : INT := 1;",
    body: `n[1].k := 9; n[1].a[1] := 11; n[1].w := 8; aa[1][1] := 12; pi[1] := ADR(i[1]); e[1] := E1;
s.ps := ADR(n[0]); s.pn := ADR(n[0]); s.pi := ADR(i[0]); s.pa := ADR(aa[0]); s.pp := ADR(pi[0]); s.pe := ADR(e[0]); s.pst := ADR(st[0]); s.ap[1] := ADR(i[0]);
r[0] := GS(ADR(s))^.ps[1].k; r[1] := GS(ADR(s))^.pn[k].a[1]; r[2] := GS(ADR(s))^.pi[1]; IF GS(ADR(s))^.ps[1].w.3 THEN r[3] := 1; END_IF
r[4] := GS(ADR(s))^.pa[1][1]; r[5] := GS(ADR(s))^.pp[1]^; r[6] := GS(ADR(s))^.pe[1]; r[7] := LEN(GS(ADR(s))^.pst[1]); r[8] := GS(ADR(s))^.ap[1][1];
GS(ADR(s))^.pi[1] := 40; r[9] := i[1]; GS(ADR(s))^.ps[1].k := 41; r[10] := n[1].k; GS(ADR(s))^.pst[1] := 'wxyz'; r[11] := LEN(st[1]);
r[12] := INC(GS(ADR(s))^.pi[1]); r[13] := i[1];`,
    expected: "9 11 4 1 12 4 1 3 4 40 41 4 41 41",
  },
  {
    name: "pointers that METHODs, PROPERTYs and FUNCTIONs return, indexed",
    archived: true,
    library: RETURNED,
    declarations:
      "b : B; i : ARRAY[0..1] OF INT := [3, 4]; pi : ARRAY[0..1] OF POINTER TO INT; q : POINTER TO INT;",
    body: `pi[0] := ADR(i[0]); pi[1] := ADR(i[1]); r[0] := b.M()^.pi[1]; r[1] := b.R().pi[1]; r[2] := b.Me()^.P[1]; r[3] := b.Me()^.P^;
b.Me()^.P[1] := 17; r[4] := b.P[1]; r[5] := GI(ADR(i[0]))[1]; GI(ADR(i[0]))[1] := 5; r[6] := i[1];
r[7] := GP(ADR(pi[0]))^^; r[8] := GP(ADR(pi[0]))[1]^; r[9] := GP(ADR(pi[0]))^[1]; q := GP(ADR(pi[0]))[1]; r[10] := q^;`,
    expected: "2 2 2 1 17 4 5 3 5 5 5",
  },
  {
    name: "a byte of a string behind a returned pointer",
    archived: true,
    library: RETURNED,
    declarations:
      "s : S; b : B; x : STRING := 'hij'; k : INT := 1; pb : POINTER TO BYTE;",
    body: `s.pst := ADR(x); r[0] := GS(ADR(s))^.txt[1]; r[1] := GS(ADR(s))^.w[1]; r[2] := GS(ADR(s))^.t[1]; r[3] := GS(ADR(s))^.ts[1][1];
r[4] := GT(ADR(x))^[1]; r[5] := GS(ADR(s))^.pst^[2]; r[6] := b.R().txt[k]; r[7] := GS(ADR(s))^.pst[0][1];
GS(ADR(s))^.txt[1] := 65; r[8] := s.txt[1]; GT(ADR(x))^[0] := 66; r[9] := x[0]; pb := ADR(GS(ADR(s))^.txt[2]); r[10] := pb^;`,
    expected: "98 121 113 112 105 106 98 105 65 66 99",
  },
  {
    name: "a character of a string behind a returned pointer",
    features: ["+call_result_access"],
    library: `TYPE T5 : STRING(5); S : STRUCT txt : STRING := 'abc'; w : WSTRING := "xyz"; t : T5 := 'pq'; ts : ARRAY[0..1] OF STRING(4) := ['mn', 'op']; pst : POINTER TO STRING; END_STRUCT END_TYPE
FUNCTION GS : POINTER TO S
VAR_INPUT p : POINTER TO S; END_VAR
GS := p;
END_FUNCTION
FUNCTION GX : REF_TO STRING
VAR_INPUT p : REF_TO STRING; END_VAR
GX := p;
END_FUNCTION
FUNCTION GR : REFERENCE TO T5
VAR_INPUT p : REFERENCE TO T5; END_VAR
GR REF= p;
END_FUNCTION
`,
    declarations:
      "s : S; x : STRING := 'hij'; c : CHAR; t : T5 := 'uv'; rc : REFERENCE TO CHAR;",
    body: `s.pst := ADR(x); r[0] := CHAR_TO_INT(GS(ADR(s))^.txt[1]); r[1] := WCHAR_TO_INT(GS(ADR(s))^.w[1]); r[2] := CHAR_TO_INT(GS(ADR(s))^.t[1]); r[3] := CHAR_TO_INT(GS(ADR(s))^.ts[1][1]);
r[4] := CHAR_TO_INT(GS(ADR(s))^.pst^[2]); r[5] := CHAR_TO_INT(GS(ADR(s))^.pst[0][1]); c := GX(REF(x))^[3]; r[6] := CHAR_TO_INT(c); r[7] := CHAR_TO_INT(GR(t)[2]);
IF GS(ADR(s))^.txt[1] = 'a' THEN r[8] := 1; END_IF
GS(ADR(s))^.txt[1] := 'A'; r[9] := CHAR_TO_INT(s.txt[1]); GS(ADR(s))^.t[1] := 'C'; r[10] := CHAR_TO_INT(s.t[1]); rc REF= GS(ADR(s))^.txt[2]; r[11] := CHAR_TO_INT(rc);`,
    expected: "97 120 112 111 105 104 106 118 1 65 67 98",
  },
  {
    name: "a whole ARRAY behind a selected or returned pointer",
    archived: true,
    library: RETURNED,
    declarations:
      "ai : ARRAY[0..1] OF INT := [3, 4]; bi : ARRAY[0..1] OF INT := [5, 6]; arr : ARRAY[0..1] OF INT; na : AN; pai, pbi : POINTER TO ARRAY[0..1] OF INT; g : BOOL; m, m2 : ARRAY[0..1, 0..1] OF INT; pm : POINTER TO ARRAY[0..1, 0..1] OF INT;",
    body: `pai := ADR(ai); pbi := ADR(bi); arr := SEL(g, pai, ADR(bi))^; r[0] := arr[1]; arr := SEL(NOT g, pai, pbi)^; r[1] := arr[1]; na := MUX(1, ADR(ai), pbi)^; r[2] := na[0]; r[3] := SUM(SEL(g, pai, pbi)^);
SEL(g, pai, pbi)^ := arr; r[4] := ai[0]; pm := ADR(m); m[1, 1] := 8; m2 := SEL(g, pm, pm)^; r[5] := m2[1, 1];
bi[1] := 16; arr := GA(ADR(bi))^; r[6] := arr[1]; r[7] := SUM(GA(ADR(bi))^); GA(ADR(ai))^ := bi; r[8] := ai[1]; r[9] := GA(ADR(ai))^[1];`,
    expected: "4 6 5 7 5 8 16 21 16 16",
  },
];

const VIEWED_LISTS: Case[] = [
  {
    name: "a list given to an ARRAY[*] parameter",
    archived: true,
    library: `TYPE AR : ARRAY[0..1] OF INT; MI : INT; EN : (E0, E1); ST : STRUCT x : INT; END_STRUCT; END_TYPE
FUNCTION FA : DINT
VAR_INPUT a : ARRAY[*] OF INT; k : INT; END_VAR
VAR j : DINT; END_VAR
FOR j := LOWER_BOUND(a, 1) TO UPPER_BOUND(a, 1) DO FA := FA * 10 + a[j]; END_FOR
FA := FA + k * 1000;
END_FUNCTION
FUNCTION F2 : INT
VAR_INPUT a : ARRAY[*, *] OF INT; END_VAR
F2 := a[0, 0] + a[0, 1] * 10 + a[1, 0] * 100 + a[1, 1] * 1000;
END_FUNCTION
FUNCTION F3 : INT
VAR_INPUT a : ARRAY[*, *, *] OF INT; END_VAR
F3 := a[0, 1, 0] * 10 + a[1, 0, 0];
END_FUNCTION
FUNCTION FS : INT
VAR_INPUT a : ARRAY[*] OF STRING(5); END_VAR
FS := LEN(a[1]);
END_FUNCTION
FUNCTION FE : INT
VAR_INPUT a : ARRAY[*] OF EN; END_VAR
FE := a[1];
END_FUNCTION
FUNCTION FM : INT
VAR_INPUT a : ARRAY[*] OF MI; END_VAR
FM := a[1];
END_FUNCTION
FUNCTION FR : INT
VAR_INPUT a : ARRAY[*] OF AR; END_VAR
FR := a[1][0];
END_FUNCTION
FUNCTION FP : INT
VAR_INPUT a : ARRAY[*] OF POINTER TO INT; END_VAR
FP := a[1]^;
END_FUNCTION
FUNCTION FX : INT
VAR_INPUT a : ARRAY[*] OF ST; END_VAR
FX := a[1].x;
END_FUNCTION
FUNCTION NX : INT
VAR_IN_OUT c : INT; END_VAR
c := c + 1; NX := c;
END_FUNCTION
FUNCTION FO : INT
VAR_INPUT k : INT; a : ARRAY[*] OF INT; m : INT; END_VAR
FO := k * 1000 + a[0] * 100 + a[1] * 10 + m;
END_FUNCTION
FUNCTION_BLOCK BM
METHOD M : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
M := a[1];
END_METHOD
METHOD N : INT
N := M([1, 8]);
END_METHOD
END_FUNCTION_BLOCK
`,
    declarations: "i : INT := 3; k : INT; b : BM; s1, s2 : ST;",
    body: `r[0] := FA([1, i], 1); r[1] := FA(k := 2, a := [i + 1, 2, 5]); r[2] := F2([[1, 2], [3, 4]]); r[3] := F3([[[1], [2]], [[3], [4]]]); r[4] := FS(['a', 'bcd']);
r[5] := FE([E0, E1]); r[6] := FM([1, 6]); r[7] := FR([[1, 2], [3, 4]]); r[8] := FP([ADR(k), ADR(i)]); s2.x := 9; r[9] := FX([s1, s2]);
r[10] := FO(NX(k), [NX(k), NX(k)], NX(k)); r[11] := b.M([1, 7]); r[12] := b.N(); r[13] := b.M(a := [1, 9]); r[14] := FA([3(7)], 0);`,
    expected: "1013 2425 4321 23 3 1 6 3 3 9 1234 7 8 9 777",
  },
  {
    name: "a list of rows given to a VAR_IN_OUT CONSTANT ARRAY[*, *]",
    library: `FUNCTION FC : INT
VAR_IN_OUT CONSTANT a : ARRAY[*, *] OF INT; END_VAR
FC := a[0, 0] + a[1, 1] * 10;
END_FUNCTION
FUNCTION_BLOCK BC
VAR_IN_OUT CONSTANT a : ARRAY[*, *] OF INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := a[1, 0];
END_FUNCTION_BLOCK
`,
    declarations: "f : BC;",
    body: `r[0] := FC([[1, 2], [3, 4]]); f(a := [[1, 2], [3, 4]]); r[1] := f.o;`,
    expected: "41 3",
  },
];

/** One program for a VAR_IN_OUT of `type`, read and written through `caret`. */
const inOutLibrary = (
  type: string,
  caret: string,
): string => `TYPE AR : ARRAY[0..1] OF INT; END_TYPE
TYPE RA : REFERENCE TO ARRAY[0..1] OF INT; RN : REFERENCE TO AR; END_TYPE
FUNCTION F : INT
VAR_IN_OUT a : ${type}; END_VAR
a${caret}[1] := a${caret}[0] + 1; F := a${caret}[1];
END_FUNCTION
FUNCTION G : INT
VAR_IN_OUT a : ${type}; END_VAR
VAR_INPUT q : ${type}; END_VAR
${caret === "" ? "a REF= q;" : "a := q;"} G := a${caret}[1];
END_FUNCTION
FUNCTION H : INT
VAR_IN_OUT a : ${type}; END_VAR
H := F(a := a);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT a : ${type}; END_VAR
VAR_OUTPUT o : INT; END_VAR
a${caret}[0] := a${caret}[0] + 1; o := a${caret}[0];
END_FUNCTION_BLOCK
FUNCTION_BLOCK FM
METHOD M : INT
VAR_IN_OUT a : ${type}; END_VAR
a${caret}[0] := a${caret}[0] * 2; M := a${caret}[0];
END_METHOD
END_FUNCTION_BLOCK
`;

const REFERENCE_IN_OUTS: Case[] = [
  ...["REFERENCE TO ARRAY[0..1] OF INT", "REFERENCE TO AR", "RA", "RN"].map(
    (type) => ({
      name: `VAR_IN_OUT ${type}`,
      archived: true,
      library: inOutLibrary(type, ""),
      declarations: `x : ARRAY[0..1] OF INT := [4, 5]; y : AR := [6, 7]; z, w : ${type}; b : FB; m : FM; bs : ARRAY[0..1] OF FB; g : ARRAY[0..1] OF ARRAY[0..1] OF INT;`,
      body: `z REF= x; w REF= y; r[0] := F(a := z); r[1] := x[1]; r[2] := G(a := z, q := w); r[3] := z[0]; r[4] := x[0];
b(a := z); r[5] := b.o; r[6] := y[0]; r[7] := m.M(z); r[8] := H(z); r[9] := y[1];
r[10] := F(x); r[11] := F(y); b(a := x); r[12] := x[0]; r[13] := m.M(x); bs[1](a := x); r[14] := x[0]; r[15] := F(g[1]); r[16] := g[1][1];`,
      expected: "5 5 7 6 4 7 7 14 15 15 5 15 5 10 11 1 1",
    }),
  ),
  ...["REF_TO ARRAY[0..1] OF INT", "REF_TO AR"].map((type) => ({
    name: `VAR_IN_OUT ${type}`,
    archived: true,
    library: inOutLibrary(type, "^"),
    declarations: `x : AR := [4, 5]; y : AR := [6, 7]; z, w : ${type}; b : FB; m : FM;`,
    body: `z := REF(x); w := REF(y); r[0] := F(a := z); r[1] := x[1]; r[2] := G(a := z, q := w); r[3] := z^[0]; r[4] := x[0];
b(a := z); r[5] := b.o; r[6] := y[0]; r[7] := m.M(z); r[8] := H(z); r[9] := y[1];`,
    expected: "5 5 7 6 4 7 7 14 15 15",
  })),
  {
    name: "VAR_IN_OUT of an alias of REFERENCE TO INT or a STRUCT, and a CONSTANT one",
    archived: true,
    library: `TYPE S : STRUCT a : INT; END_STRUCT; RI : REFERENCE TO INT; RS : REFERENCE TO S; END_TYPE
FUNCTION FI : INT
VAR_IN_OUT a : RI; END_VAR
a := a + 1; FI := a;
END_FUNCTION
FUNCTION FS : INT
VAR_IN_OUT a : RS; END_VAR
a.a := a.a + 1; FS := a.a;
END_FUNCTION
FUNCTION FC : INT
VAR_IN_OUT CONSTANT a : REFERENCE TO ARRAY[0..1] OF INT; b : REFERENCE TO INT; END_VAR
FC := a[1] * 10 + b;
END_FUNCTION
FUNCTION_BLOCK BI
VAR_IN_OUT a : REFERENCE TO INT; END_VAR
a := a + 1;
END_FUNCTION_BLOCK
`,
    declarations:
      "x : INT := 3; z : RI; q : S; w : RS; a : ARRAY[0..1] OF INT := [1, 2]; ra : REFERENCE TO ARRAY[0..1] OF INT; b : BI;",
    body: `z REF= x; w REF= q; ra REF= a; r[0] := FI(z); r[1] := FI(x); r[2] := FS(q); r[3] := FS(w); r[4] := FC(a, x); r[5] := FC(ra, z); b(a := x); r[6] := x; b(a := z); r[7] := x;`,
    expected: "4 5 1 2 25 25 6 7",
  },
  {
    name: "a shared global, a member and a dereferenced array bound to a VAR_IN_OUT REFERENCE TO ARRAY",
    library: `TYPE S : STRUCT a : ARRAY[0..1] OF INT; r : REFERENCE TO ARRAY[0..1] OF INT; END_STRUCT END_TYPE
VAR_GLOBAL ga : ARRAY[0..1] OF INT := [10, 11]; gr : REFERENCE TO ARRAY[0..1] OF INT; END_VAR
FUNCTION F : INT
VAR_IN_OUT a : REFERENCE TO ARRAY[0..1] OF INT; END_VAR
a[1] := a[1] + 1; F := a[1];
END_FUNCTION
FUNCTION L : INT
VAR_IN_OUT a : REFERENCE TO ARRAY[0..1] OF INT; END_VAR
VAR b : ARRAY[0..1] OF INT := [5, 6]; i : INT; END_VAR
FOR i := 0 TO 1 DO L := L + a[i]; END_FOR
a := b;
END_FUNCTION
`,
    declarations:
      "s : S; x : ARRAY[0..1] OF INT := [1, 2]; p : POINTER TO ARRAY[0..1] OF INT;",
    body: `s.r REF= x; gr REF= ga; r[0] := F(s.a); r[1] := F(s.r); r[2] := x[1]; r[3] := F(ga); r[4] := F(gr); r[5] := ga[1]; r[6] := L(x); r[7] := x[1]; p := ADR(x); r[8] := F(p^); r[9] := x[1];`,
    expected: "1 3 3 12 13 13 4 6 7 7",
  },
];

const CASES: Case[] = [
  ...REFERENCE_IN_OUTS,
  ...VIEWED_LISTS,
  ...FOR_POINTER_ALIAS,
  ...ADDRESS_SUMS,
  ...SAME_ARRAYS,
  ...RETURNED_POINTERS,
];

const diagnostics = (source: string, features = TWINCAT): string[] => {
  const r = compile(source, { features });
  return [...r.errors, ...r.warnings].map((e) => e.message);
};

describe("arrays and pointers, in the checker", () => {
  it("treats a FOR over an alias as the type it names", () => {
    const messages =
      diagnostics(`TYPE PINT : POINTER TO INT; RT : REF_TO INT; RI : REFERENCE TO INT; END_TYPE
PROGRAM Main
VAR p : PINT; t : RT; f : RI; n : INT; END_VAR
FOR p := 0 TO 10 DO n := n + 1; END_FOR
FOR t := 0 TO 10 DO n := n + 1; END_FOR
FOR f := 0 TO 10 DO n := n + 1; END_FOR
END_PROGRAM
`);
    expect(messages).toEqual([
      "FOR control variable 't' must be an integer type, got REF_TO INT",
      "FOR control variable 'f' is a REFERENCE TO INT: it steps only with BY",
      "FOR control variable 'p' is a POINTER TO INT, not an integer, and its end value is not an address",
    ]);
  });

  it.each([
    ["u := ADR(y) + ADR(y);", "can only be offset by + or - an integer"],
    ["u := 4 - ADR(y);", "can only be offset by + or - an integer"],
    ["u := ADR(y) + p + 4;", "can only be offset by + or - an integer"],
    ["u := (ADR(y) * 2) + ADR(y);", "can only be offset by + or - an integer"],
    [
      "u := ADR(y) + ADR(y) + ADR(y) - ADR(y);",
      "can only be offset by + or - an integer",
    ],
    ["i := ADR(y) - xw + ADR(y) - ADR(y);", "which INT cannot hold"],
    ["i := p + p - p;", "which INT cannot hold"],
    ["p := ADR(y) + ADR(i) - ADR(y) - ADR(i);", "is a byte count"],
  ])("refuses the address sum %s", (statement, part) => {
    expect(
      diagnostics(`PROGRAM Main
VAR y, i : INT; xw : __XWORD; u : ULINT; p : POINTER TO INT; END_VAR
${statement}
END_PROGRAM
`).join("\n"),
    ).toContain(part);
  });

  it.each([
    "a := REF(raw);",
    "a := ADR(raw);",
    "a := REF(sub);",
    "a := raws;",
    "a := subs;",
    "a := shifted;",
    "a := wide;",
    "a := scalar;",
    "scalar := a;",
  ])("refuses a REF_TO of an ARRAY stored otherwise: %s", (statement) => {
    const messages =
      diagnostics(`TYPE MI : INT; SR : INT(0..3); A1 : ARRAY[0..1] OF INT; AM : ARRAY[0..1] OF MI; AU : ARRAY[0..1] OF SR; AH : ARRAY[1..2] OF INT; AD : ARRAY[0..1] OF DINT; END_TYPE
PROGRAM Main
VAR a : REF_TO A1; raw : AM; sub : AU; raws : REF_TO AM; subs : REF_TO AU; shifted : REF_TO AH; wide : REF_TO AD; scalar : REF_TO INT; END_VAR
${statement}
END_PROGRAM
`);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/^Cannot assign REF_TO \w+ to REF_TO \w+: /);
  });

  it.each([
    [
      "arr := SEL(g, pai, pai)^;",
      "Cannot store ARRAY[0..1] OF INT in a variable of type ARRAY[0..3] OF INT; the bounds differ",
    ],
    [
      "SEL(g, pai, pai)^ := arr;",
      "Cannot store ARRAY[0..3] OF INT in a variable of type ARRAY[0..1] OF INT; the bounds differ",
    ],
    ["i := FS(p)^.txt[9];", "The index 9 of a string is outside 0..5"],
    [
      "i := FS(p)^.rf[1];",
      "An array index on a call result needs an ARRAY, not a REF_TO; assign the result to a variable first",
    ],
    [
      "i := FV(p).txt[1];",
      "An array index on a call result needs an ARRAY, not STRING; assign the result to a variable first",
    ],
    ["i := FS(p)^.pi[1, 2];", "A POINTER TO takes one index, not 2"],
    [
      "i := p^.pi[1, 2];",
      "Cannot index 'p^.pi': a POINTER TO takes one index, not 2",
    ],
    ["i := FS(p)^.pi[1].x;", "A value of type 'INT' has no member 'x'"],
    [
      "i := FS(p)^.pi[1]^;",
      "A dereference of a call result needs a POINTER TO or REF_TO a named type, not INT; assign the result to a variable first",
    ],
  ])("refuses %s", (statement, message) => {
    expect(
      diagnostics(`TYPE S : STRUCT txt : STRING(5) := 'abc'; pi : POINTER TO INT; rf : REF_TO INT; END_STRUCT END_TYPE
FUNCTION FS : POINTER TO S
VAR_INPUT p : POINTER TO S; END_VAR
FS := p;
END_FUNCTION
FUNCTION FV : S
VAR_INPUT p : POINTER TO S; END_VAR
FV := p^;
END_FUNCTION
PROGRAM Main
VAR p : POINTER TO S; i : INT; arr : ARRAY[0..3] OF INT; pai : POINTER TO ARRAY[0..1] OF INT; g : BOOL; END_VAR
${statement}
END_PROGRAM
`),
    ).toEqual([message]);
  });

  it.each([
    [
      "i := F1([]);",
      "VAR_INPUT 'a' cannot take this array literal: an ARRAY[*] parameter has no fixed bounds; store the values in an array variable first",
    ],
    ["i := F1(['a', 1]);", "Cannot assign STRING to INT"],
    [
      "i := F1([[1], 2]);",
      "Cannot assign an ARRAY literal to a scalar element of VAR_INPUT 'a'",
    ],
    ...["[1, 2, 3, 4]", "[[1, 2], [3]]", "[[1, 2], 3]", "[[], []]"].map(
      (list) => [
        `i := F2(${list});`,
        "VAR_INPUT 'a' cannot take this array literal: 2 dimensions without fixed bounds need one list per row, all of one length",
      ],
    ),
    ["i := F2([[1, 2], [3, 'a']]);", "Cannot assign STRING to INT"],
  ])("refuses the list in %s", (statement, message) => {
    expect(
      diagnostics(`FUNCTION F1 : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
F1 := a[0];
END_FUNCTION
FUNCTION F2 : INT
VAR_INPUT a : ARRAY[*, *] OF INT; END_VAR
F2 := a[0, 0];
END_FUNCTION
PROGRAM Main
VAR i : INT; END_VAR
${statement}
END_PROGRAM
`),
    ).toEqual([message]);
  });

  it.each([
    ["i := F(x3);", "REFERENCE TO ARRAY[0..1] OF INT", "ARRAY[0..2] OF INT"],
    ["i := F(xd);", "REFERENCE TO ARRAY[0..1] OF INT", "ARRAY[0..1] OF DINT"],
    ["i := F(i);", "REFERENCE TO ARRAY[0..1] OF INT", "INT"],
    ["i := F(xm);", "REFERENCE TO ARRAY[0..1] OF INT", "ARRAY[0..1] OF MI"],
    [
      "i := F(r3);",
      "REFERENCE TO ARRAY[0..1] OF INT",
      "REFERENCE TO ARRAY[0..2] OF INT",
    ],
    [
      "i := F(p);",
      "REFERENCE TO ARRAY[0..1] OF INT",
      "POINTER TO ARRAY[0..1] OF INT",
    ],
    ["i := N(x3);", "REFERENCE TO AR", "ARRAY[0..2] OF INT"],
    [
      "i := R(x);",
      "REF_TO ARRAY[0..1] OF INT",
      "AR; pass a variable set with REF(...)",
    ],
    [
      "i := P(x);",
      "POINTER TO ARRAY[0..1] OF INT",
      "AR; pass a variable set with ADR(...)",
    ],
  ])("refuses the in-out argument in %s", (statement, parameter, argument) => {
    expect(
      diagnostics(`TYPE MI : INT; AR : ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : INT
VAR_IN_OUT a : REFERENCE TO ARRAY[0..1] OF INT; END_VAR
F := a[0];
END_FUNCTION
FUNCTION N : INT
VAR_IN_OUT a : REFERENCE TO AR; END_VAR
N := a[0];
END_FUNCTION
FUNCTION R : INT
VAR_IN_OUT a : REF_TO ARRAY[0..1] OF INT; END_VAR
R := a^[0];
END_FUNCTION
FUNCTION P : INT
VAR_IN_OUT a : POINTER TO ARRAY[0..1] OF INT; END_VAR
P := a^[0];
END_FUNCTION
PROGRAM Main
VAR i : INT; x : AR; x3 : ARRAY[0..2] OF INT; xd : ARRAY[0..1] OF DINT; xm : ARRAY[0..1] OF MI; r3 : REFERENCE TO ARRAY[0..2] OF INT; p : POINTER TO ARRAY[0..1] OF INT; END_VAR
${statement}
END_PROGRAM
`),
    ).toEqual([
      `VAR_IN_OUT 'a' of type ${parameter} cannot refer to a variable of type ${argument}`,
    ]);
  });

  it("refuses a returned character bound to a VAR_IN_OUT", () => {
    expect(
      diagnostics(
        `TYPE S : STRUCT txt : STRING; END_STRUCT END_TYPE
FUNCTION FS : POINTER TO S
VAR_INPUT p : POINTER TO S; END_VAR
FS := p;
END_FUNCTION
FUNCTION IO : INT
VAR_IN_OUT c : CHAR; END_VAR
c := 'Z';
END_FUNCTION
PROGRAM Main
VAR p : POINTER TO S; END_VAR
IO(FS(p)^.txt[1]);
END_PROGRAM
`,
        ["+call_result_access"],
      ),
    ).toEqual([
      "VAR_IN_OUT 'c' cannot be bound to a character of a string (FS(...)[...]); assign it to a CHAR or WCHAR variable first",
    ]);
  });
});

describe.skipIf(!hasGpp)("arrays and pointers (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  let built = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-arrays-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(
    CASES.flatMap((c) =>
      (c.archived === true ? [false, true] : [false]).map((fromLibrary) => ({
        ...c,
        fromLibrary,
      })),
    ),
  )("$name (from a library: $fromLibrary)", ({ fromLibrary, ...c }) => {
    const features = c.features ?? TWINCAT;
    const libraries: StlibArchive[] = [];
    if (fromLibrary) {
      const lib = compileStlib(
        [{ fileName: "LA.st", source: c.library ?? "" }],
        { name: "LA", version: "1.0.0", namespace: "la", features },
      );
      expect(lib.errors).toEqual([]);
      libraries.push(
        loadStlibArchive(
          JSON.parse(JSON.stringify(lib.archive)) as StlibArchive,
        ),
      );
    }
    const r = compile((fromLibrary ? "" : (c.library ?? "")) + program(c), {
      features,
      headerFileName: "generated.hpp",
      libraries,
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const output = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `arrays_${built++}`,
      mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  try {
    p.run();
    for (int i = 0; i < ${count(c)}; i++) std::cout << (i ? " " : "") << p.R[i].get();
  } catch (const std::exception& e) {
    std::cout << e.what();
  }
}
`,
    });
    expect(output.trim()).toBe(c.expected);
  });
});
