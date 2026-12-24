// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * TEST, SETUP and TEARDOWN bodies checked and compiled as the body of a PROGRAM.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compileStlib } from "../../src/library/library-compiler.js";
import { hasGpp, runE2ETestPipeline } from "./test-helpers.js";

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

const SOURCE_1 = `TYPE E32 : (ea, eb := 5) DINT; ST : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FBC VAR_INPUT i : INT; END_VAR VAR_OUTPUT n : INT; END_VAR METHOD Me : REFERENCE TO FBC Me REF= THIS^; END_METHOD n := i * 2; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBH VAR PUBLIC c : FBC; gets : INT; vv : INT; bb : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FBC GET gets := gets + 1; Cfg REF= c; END_GET END_PROPERTY
PROPERTY V : INT GET V := vv; END_GET SET vv := V; END_SET END_PROPERTY
PROPERTY B : BOOL GET B := bb; END_GET SET bb := B; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION F1 : INT VAR_INPUT x : INT; END_VAR F1 := x + 1; END_FUNCTION
PROGRAM Main VAR h : FBH; c2 : FBC; k : INT; END_VAR k := h.Cfg.n; c2(); k := F1(k); END_PROGRAM
`;
const SOURCE_2 = `TYPE ST : STRUCT a : INT; b : BIT; c : BIT; END_STRUCT; SI : STRUCT f : FBI(p := 1); END_STRUCT; AI : INT; TA : ARRAY[0..2] OF AI; Z : INT(0..3); END_TYPE
FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := q * 10 + p; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
INTERFACE I_A METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FD EXTENDS FA IMPLEMENTS I_A METHOD M : INT M := 7; END_METHOD END_FUNCTION_BLOCK
FUNCTION FT : ST VAR_INPUT i : INT; END_VAR FT.a := i; FT.b := i > 2; END_FUNCTION
FUNCTION G : INT VAR_IN_OUT a : TA; END_VAR a[1] := 6; G := a[1]; END_FUNCTION
FUNCTION FAny : UDINT VAR_INPUT v : ANY; END_VAR FAny := TO_UDINT(v.diSize); END_FUNCTION
FUNCTION FOut : INT VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : DINT; e : BOOL; END_VAR o := i * 2; e := TRUE; FOut := i; END_FUNCTION
PROGRAM Main VAR k : INT; f : FBI(p := 2); d : FD; END_VAR k := f.q; END_PROGRAM
`;

const SOURCE_3 = `FUNCTION Add : INT VAR_INPUT a : INT; b : INT; END_VAR Add := a + b; END_FUNCTION
FUNCTION Limit : INT VAR_INPUT v : INT; END_VAR VAR_OUTPUT hit : BOOL; END_VAR hit := v > 5; Limit := v; END_FUNCTION
INTERFACE Find METHOD Go : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FBF IMPLEMENTS Find METHOD Go : INT Go := 8; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK Log VAR_INPUT a : INT; END_VAR VAR PUBLIC y : INT; END_VAR y := a; END_FUNCTION_BLOCK
TYPE AliasRef : REFERENCE TO Log; END_TYPE
TYPE Mid : STRUCT a : INT; END_STRUCT END_TYPE
TYPE Z : INT(0..3); END_TYPE
TYPE ST : STRUCT a : INT := 1; b : REAL; END_STRUCT END_TYPE
INTERFACE I_X METHOD Q : INT END_METHOD END_INTERFACE
FUNCTION FI : INT VAR_IN_OUT p : ARRAY[0..1] OF Z; END_VAR FI := p[0]; END_FUNCTION
FUNCTION Dbl : INT VAR_INPUT x : INT; END_VAR Dbl := x * 2; END_FUNCTION
VAR_GLOBAL gn : INT; END_VAR
FUNCTION Nxt : INT gn := gn + 1; Nxt := gn; END_FUNCTION
FUNCTION IOF : INT VAR_IN_OUT v : INT; END_VAR v := v + 1; IOF := v; END_FUNCTION
FUNCTION FP : INT VAR_INPUT p : POINTER TO INT; END_VAR FP := p^; END_FUNCTION
FUNCTION_BLOCK FC1 METHOD M : INT gn := gn + 1; M := gn; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FK VAR CONSTANT kc : INT := 4; END_VAR VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FH0 VAR PUBLIC v : INT; END_VAR VAR_INPUT i : INT; END_VAR v := i; END_FUNCTION_BLOCK
FUNCTION_BLOCK FH VAR PUBLIC c : FH0; END_VAR PROPERTY Cfg : REFERENCE TO FH0 GET Cfg REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main VAR h : FH; END_VAR h(); END_PROGRAM
`;
const SOURCE_4 = `TYPE ST : STRUCT a : INT := 1; b : REAL; END_STRUCT END_TYPE
TYPE UN : UNION x : INT; y : WORD; END_UNION END_TYPE
TYPE E_A : (idle, run); END_TYPE
FUNCTION FT : ST VAR_INPUT i : INT; END_VAR FT.a := i; END_FUNCTION
FUNCTION Dbl : INT VAR_INPUT x : INT; END_VAR Dbl := x * 2; END_FUNCTION
FUNCTION Mk : ST VAR_INPUT x : INT; END_VAR Mk.a := x; END_FUNCTION
FUNCTION Tx : STRING VAR_INPUT x : INT; END_VAR Tx := 'q'; END_FUNCTION
PROGRAM Main VAR i : INT; END_VAR i := i; END_PROGRAM
`;

const SOURCE_5 = `INTERFACE I_X METHOD Q : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FBX IMPLEMENTS I_X VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR METHOD Q : INT Q := 3; END_METHOD o := i; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBY EXTENDS FBX END_FUNCTION_BLOCK
TYPE SR : INT(0..9); Mid : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION F_SR : SR F_SR := 4; END_FUNCTION
FUNCTION Add : INT VAR_INPUT a : INT; b : INT; END_VAR Add := a + b; END_FUNCTION
FUNCTION Nxt : INT Nxt := 1; END_FUNCTION
FUNCTION_BLOCK Sub VAR_INPUT i : INT; END_VAR VAR_OUTPUT q : INT; END_VAR q := i; END_FUNCTION_BLOCK
VAR_GLOBAL gs : Sub; gx : FBX; gam : ARRAY[0..1] OF Mid; gal : ARRAY[0..1] OF Sub; END_VAR
PROGRAM Main VAR k : INT; END_VAR k := Add(1, 2) + Nxt() + F_SR(); END_PROGRAM
`;

const LIBRARY = `INTERFACE I_A METHOD M : INT END_METHOD END_INTERFACE
TYPE ST : STRUCT a : INT; x : BIT; y : BIT; END_STRUCT; E5 : (y1 := 3, y2 := 9); END_TYPE
FUNCTION_BLOCK FBA IMPLEMENTS I_A VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD M : INT M := 7; END_METHOD o := i + 1; END_FUNCTION_BLOCK
FUNCTION FT : ST VAR_INPUT i : INT; END_VAR FT.a := i; FT.y := i > 2; END_FUNCTION
VAR_GLOBAL gl : INT := 4; END_VAR
`;
const LIBRARY_TEST = `TEST 'ns'
VAR i : LA.I_A; f : LA.FBA; s : LA.ST; e : LA.E5; a : ARRAY[0..1] OF LA.ST; p : POINTER TO LA.FBA; END_VAR
i := f; ASSERT_EQ(i.M(), 7); f(i := 2); ASSERT_EQ(f.o, 3); s := LA.FT(3); ASSERT_TRUE(s.y); e := LA.E5.y2; ASSERT_EQ(e, 9); a[1].a := 3; ASSERT_EQ(a[1].a, 3); p := ADR(f); ASSERT_EQ(p^.o, 3); ASSERT_EQ(LA.gl, 4);
END_TEST
TEST 'bit'
ASSERT_TRUE(LA.FT(3).y); ASSERT_FALSE(FT(1).y); ASSERT_FALSE(FT(3).x); ASSERT_EQ(FT(3).a, 3);
END_TEST
`;

/** Name, sources, test file and how many TESTs it holds. */
const PASSING: Array<[string, string, string, number]> = [
  [
    "the bodies of SOURCE_1",
    SOURCE_1,
    `TEST 'mixed less'
VAR d : DINT := -1; ud : UDINT := 1; END_VAR
ASSERT_TRUE(d < ud);
END_TEST
TEST 'mixed if'
VAR d : DINT := -1; ud : UDINT := 1; b : BOOL; END_VAR
IF d < ud THEN b := TRUE; END_IF ASSERT_TRUE(b);
END_TEST
TEST 'mixed assign'
VAR d : DINT := -1; ud : UDINT := 1; b : BOOL; END_VAR
b := d < ud; ASSERT_TRUE(b);
END_TEST
TEST 'mixed assert_lt'
VAR d : DINT := -1; ud : UDINT := 1; END_VAR
ASSERT_LT(d, ud);
END_TEST
TEST 'neg'
VAR ud : UDINT := 5; l : LINT; END_VAR
l := -ud; ASSERT_EQ(l, -5);
END_TEST
TEST 'neg assert'
VAR ud : UDINT := 5; END_VAR
ASSERT_EQ(-ud, -5);
END_TEST
TEST 'wide'
VAR i : INT := 30000; d : DINT; END_VAR
d := i + i; ASSERT_EQ(d, 60000);
END_TEST
TEST 'cfg call'
VAR f : FBH; END_VAR
f.Cfg(i := 3); ASSERT_EQ(f.c.n, 6); ASSERT_EQ(f.gets, 1);
END_TEST
TEST 'cfg call out'
VAR f : FBH; o : INT; END_VAR
f.Cfg(i := 3, n => o); ASSERT_EQ(o, 6);
END_TEST
TEST 'cfg member'
VAR f : FBH; END_VAR
f.Cfg.i := 3; ASSERT_EQ(f.c.i, 3);
END_TEST
TEST 'me call'
VAR c : FBC; END_VAR
c.Me().i := 3; ASSERT_EQ(c.i, 3);
END_TEST
TEST 'null d'
VAR d : DINT; END_VAR
ASSERT_TRUE(d = NULL);
END_TEST
TEST 'null p'
VAR p : POINTER TO INT; END_VAR
ASSERT_TRUE(p = NULL); ASSERT_EQ(p, 0);
END_TEST
TEST 'enum ptr val'
VAR p : POINTER TO INT; END_VAR
p := E32.eb; ASSERT_TRUE(p = 5);
END_TEST
TEST 'case'
VAR e : E32 := E32.eb; i : INT; END_VAR
CASE e OF E32.ea: i := 1; E32.eb: i := 2; END_CASE ASSERT_EQ(i, 2);
END_TEST
TEST 'for'
VAR i, n : INT; END_VAR
FOR i := 3 TO 1 BY -1 DO n := n + i; END_FOR ASSERT_EQ(n, 6);
END_TEST
TEST 'for u'
VAR u : UINT; n : INT; END_VAR
FOR u := 3 TO 1 BY -1 DO n := n + 1; END_FOR ASSERT_EQ(n, 3);
END_TEST
TEST 'prop'
VAR f : FBH; END_VAR
f.V := 4; ASSERT_EQ(f.V, 4); f.B S= TRUE; ASSERT_TRUE(f.B); f.B R= TRUE; ASSERT_FALSE(f.B);
END_TEST
TEST 'call'
VAR i : INT; END_VAR
i := F1(x := 4); ASSERT_EQ(i, 5);
END_TEST
TEST 'struct'
VAR s, u : ST; END_VAR VAR q : POINTER TO ST; END_VAR
s.a := 4; u := s; q := ADR(u); ASSERT_EQ(q^.a, 4); ASSERT_TRUE(s = u);
END_TEST
TEST 'str'
VAR s : STRING(3); u : STRING := 'abcdef'; END_VAR
s := u; ASSERT_EQ(s, 'abc');
END_TEST
TEST 'time'
VAR a : TIME := T#2s; d : DT := DT#2020-01-01-00:00:00; END_VAR
ASSERT_EQ(a * 2, T#4s); ASSERT_EQ(d + T#1s, DT#2020-01-01-00:00:01);
END_TEST
TEST 'real'
VAR r : REAL := 0.1; l : LREAL; END_VAR
l := r; ASSERT_NEAR(l, 0.1, 0.001); ASSERT_GT(r, 0);
END_TEST
TEST 'iec new'
VAR d : DINT := -1; i : INT; END_VAR
i := DINT_TO_INT(d); ASSERT_EQ(i, -1);
END_TEST
TEST '64 lt'
VAR d : LINT := -1; ud : ULINT := 1; END_VAR
ASSERT_LT(d, ud); ASSERT_NEQ(d, ud); ASSERT_GT(ud, d);
END_TEST
TEST 'small lt'
VAR d : SINT := -1; ud : USINT := 1; END_VAR
ASSERT_LT(d, ud);
END_TEST
TEST 'ptr eq'
VAR i : INT; p, q : POINTER TO INT := ADR(i); END_VAR
ASSERT_EQ(p, q); ASSERT_EQ(p, ADR(i));
END_TEST
TEST 'cfg in if'
VAR f : FBH; END_VAR
IF f.gets = 0 THEN f.Cfg(i := 3); END_IF ASSERT_EQ(f.c.n, 6);
END_TEST
TEST 'side effect'
VAR h : FBH; END_VAR
ASSERT_EQ(h.Cfg.i, 0); ASSERT_EQ(h.gets, 1);
END_TEST
`,
    29,
  ],
  [
    "cfg setup",
    SOURCE_1,
    `SETUP VAR f : FBH; END_VAR f.Cfg(i := 2); END_SETUP
TEARDOWN f.Cfg(i := 1); END_TEARDOWN
TEST 'x' f.Cfg(i := f.c.n); ASSERT_EQ(f.c.n, 8); END_TEST
`,
    1,
  ],
  [
    "the bodies of SOURCE_2",
    SOURCE_2,
    `TEST 'init prop'
VAR f : FBI(p := 7) := (pr := 8); END_VAR
ASSERT_EQ(f.q, 8);
END_TEST
TEST 'init prop none'
VAR f : FBI(p := 7); END_VAR
ASSERT_EQ(f.q, 7);
END_TEST
TEST 'init struct'
VAR s : SI := (f := (pr := 6)); END_VAR
ASSERT_EQ(s.f.q, 6);
END_TEST
TEST 'init arr'
VAR f : ARRAY[0..1] OF FBI[(p := 1), (p := 2)]; END_VAR
ASSERT_EQ(f[1].q, 2);
END_TEST
TEST 'new args'
VAR p : POINTER TO FBI; END_VAR
p := __NEW(FBI(p := 5)); ASSERT_EQ(p^.q, 5); __DELETE(p);
END_TEST
TEST 'abs ptr'
VAR d : FD; p : POINTER TO FA; END_VAR
p := ADR(d); ASSERT_EQ(p^.M(), 7);
END_TEST
TEST 'ft bit'
VAR  END_VAR
ASSERT_TRUE(FT(3).b); ASSERT_FALSE(FT(1).b); ASSERT_EQ(FT(3).a, 3);
END_TEST
TEST 'ft bit store'
VAR b : BOOL; END_VAR
b := FT(3).b; ASSERT_TRUE(b); ASSERT_EQ(FT(3).b, TRUE);
END_TEST
TEST 'inout alias'
VAR a : ARRAY[0..2] OF INT; END_VAR
ASSERT_EQ(G(a), 6); ASSERT_EQ(a[1], 6);
END_TEST
TEST 'any'
VAR i : INT; l : LREAL; END_VAR
ASSERT_EQ(FAny(i), 2); ASSERT_EQ(FAny(l), 8);
END_TEST
TEST 'out copy'
VAR i : INT; l : LINT; b : BOOL; END_VAR
i := FOut(i := 3, o => l, e => b); ASSERT_EQ(l, 6); ASSERT_TRUE(b); ASSERT_EQ(FOut(3, o => l), 3);
END_TEST
TEST 'subr ok'
VAR z : Z; i : INT := 2; END_VAR
z := i; ASSERT_EQ(z, 2);
END_TEST
TEST 'itf'
VAR d : FD; i : I_A; END_VAR
i := d; ASSERT_EQ(i.M(), 7); ASSERT_TRUE(i <> 0);
END_TEST
TEST 'queryi'
VAR d : FD; i : I_A; p : POINTER TO FD; END_VAR
i := d; ASSERT_TRUE(__QUERYPOINTER(i, p));
END_TEST
TEST 'sel'
VAR i : INT; END_VAR
i := SEL(TRUE, 1, 2); ASSERT_EQ(MAX(i, 5), 5); ASSERT_EQ(MUX(1, 3, 4), 4);
END_TEST
TEST 'nested if warn'
VAR u : UDINT; i : INT; END_VAR
IF u > 0 THEN IF i > 0 THEN ASSERT_TRUE(FALSE); END_IF ELSE i := 2; END_IF WHILE i > 0 DO i := i - 1; END_WHILE ASSERT_EQ(i, 0);
END_TEST
TEST 'sr'
VAR b, c : BOOL := TRUE; END_VAR
b S= c; ASSERT_TRUE(b); b R= c; ASSERT_FALSE(b);
END_TEST
TEST 'multi'
VAR a, b : INT; END_VAR
a := b := 4; ASSERT_EQ(a + b, 8);
END_TEST
TEST 'str cmp'
VAR s : STRING := 'ab'; END_VAR
ASSERT_TRUE(s = 'ab'); ASSERT_LT(s, 'ac'); ASSERT_EQ(LEN(s), 2);
END_TEST
TEST 'byte'
VAR b : BYTE; w : WORD := 16#1234; END_VAR
b := WORD_TO_BYTE(w); ASSERT_EQ(b, 16#34); ASSERT_TRUE(w.2); w.0 := TRUE; ASSERT_EQ(w, 16#1235);
END_TEST
TEST 'program var'
VAR  END_VAR
Main(); ASSERT_EQ(Main.k, 2); Main.f.pr := 4; Main(); ASSERT_EQ(Main.k, 4);
END_TEST
TEST 'empty stmt'
VAR  END_VAR
 ; ;; ASSERT_TRUE(TRUE);
END_TEST
TEST 'init temp'
VAR i : INT := FOut(4); END_VAR
ASSERT_EQ(i, 4); ASSERT_LT(FOut(3), 4); ASSERT_TRUE(FOut(3) = 3);
END_TEST
TEST 'assert in if'
VAR i : INT; l : LINT; END_VAR
IF i = 0 THEN ASSERT_EQ(FOut(3, o => l), 3); END_IF ASSERT_EQ(l, 6);
END_TEST
TEST 'wstr lt'
VAR s : WSTRING := "ab"; END_VAR
ASSERT_LT(s, "ac"); ASSERT_GE("ab", s);
END_TEST
`,
    25,
  ],
  [
    "init setup",
    SOURCE_2,
    `SETUP VAR f : FBI(p := 7) := (pr := 8); END_VAR END_SETUP
TEST 'x' ASSERT_EQ(f.q, 8); END_TEST
`,
    1,
  ],
  [
    "init temp setup",
    SOURCE_2,
    `SETUP VAR i : INT := FOut(4); END_VAR END_SETUP
TEST 'x' ASSERT_EQ(i, 4); END_TEST
`,
    1,
  ],
  [
    "declarations named like standard functions",
    SOURCE_3,
    `TEST 't1'
ASSERT_EQ(Add(a := 1, b := 2), 3);
END_TEST
TEST 't2'
VAR h : BOOL;
END_VAR ASSERT_EQ(Limit(v := 8, hit => h), 8); ASSERT_TRUE(h);
END_TEST
TEST 't3'
VAR f : Find; b : FBF;
END_VAR f := b; ASSERT_EQ(f.Go(), 8);
END_TEST
TEST 't4'
VAR s : Log; r : AliasRef;
END_VAR r REF= s; r(a := 1); ASSERT_EQ(s.y, 1);
END_TEST
TEST 't5'
VAR m : Mid;
END_VAR m.a := 3; ASSERT_EQ(m.a, 3);
END_TEST
`,
    5,
  ],
  [
    "assertions computed as the operator, operands in order",
    SOURCE_3,
    `TEST 't6'
VAR a : ARRAY[0..1] OF INT(0..3) := [1,2];
END_VAR ASSERT_EQ(FI(a), 1);
END_TEST
TEST 't7'
VAR b : BOOL;
END_VAR ASSERT_FALSE(SEL(b, FALSE, TRUE)); ASSERT_TRUE(MUX(1, FALSE, TRUE));
END_TEST
TEST 't8'
VAR x : ARRAY[0..3] OF INT; p : POINTER TO INT; lw : LWORD; n : INT;
END_VAR
lw := ADR(x[1]); FOR p := ADR(x) TO lw DO n := n + 1; END_FOR ASSERT_EQ(n, 2);
END_TEST
TEST 't9'
  gn := 0; ASSERT_LT(Nxt(), Nxt());
END_TEST
TEST 't10'
  gn := 0; ASSERT_TRUE(Nxt() < Nxt());
END_TEST
TEST 't11'
gn := 0; ASSERT_NEAR(Nxt(), Nxt() - 1, 0);
END_TEST
TEST 't12'
 
VAR v : INT;
END_VAR ASSERT_EQ(v, IOF(v) - 1);
END_TEST
TEST 't13'

VAR v : INT; u : UDINT := 1;
END_VAR ASSERT_EQ(IOF(v), v + u - 1);
END_TEST
TEST 't14'
VAR c : FC1;
END_VAR ASSERT_LT(c.M(), c.M());
END_TEST
TEST 't15'
VAR c : CHAR := '\$E9';
END_VAR ASSERT_TRUE(c > 'a'); ASSERT_GT(c, 'a');
END_TEST
TEST 't16'
VAR c : CHAR := '\$E9'; i : INT := 16#E9;
END_VAR ASSERT_TRUE(c = i); ASSERT_EQ(c, i); ASSERT_EQ(c, '\$E9');
END_TEST
TEST 't17'
VAR s : ST; p, q : POINTER TO ST;
END_VAR p := ADR(s); q := p; ASSERT_EQ(p, q); ASSERT_EQ(p, ADR(s)); ASSERT_EQ(p^, s);
END_TEST
TEST 't18'
VAR t : TIME := T#1s; l : LTIME;
END_VAR l := t; ASSERT_EQ(l, t); ASSERT_EQ(l, T#1s); ASSERT_LE(t, l);
END_TEST
TEST 't19'
VAR p : POINTER TO INT; i : INT;
END_VAR ASSERT_EQ(0, p); ASSERT_NEQ(ADR(i), NULL); ASSERT_NEQ(ADR(i), 0); ASSERT_EQ(NULL, p);
END_TEST
TEST 't20'
VAR i : I_X;
END_VAR ASSERT_EQ(i, 0);
END_TEST
TEST 't21'
VAR i : INT := 3; s : STRING := 'b'; w : WSTRING := "b";
END_VAR ASSERT_LT('a', s); ASSERT_GT("c", w); ASSERT_EQ(('b'), s); ASSERT_LE('a', 'b'); ASSERT_NEAR(-3, i, 6); ASSERT_NEAR(1.5, 1, 1); ASSERT_NEAR(i, 3, i);
END_TEST
`,
    16,
  ],
  [
    "property calls, PVOID elements and mocked results",
    SOURCE_3,
    `TEST 't22'
VAR i : INT := 7;
END_VAR MOCK_FUNCTION Dbl RETURNS i; ASSERT_EQ(Dbl(1), 7);
END_TEST
TEST 't23'
VAR n : ARRAY[0..1] OF ARRAY[0..1] OF FH;
END_VAR n[1][0].Cfg(i := 3); ASSERT_EQ(n[1][0].c.v, 3);
END_TEST
TEST 't24'
VAR m : Main;
END_VAR m.h.Cfg(i := 4); ASSERT_EQ(m.h.c.v, 4);
END_TEST
TEST 't25'
VAR a : ARRAY[0..1] OF PVOID; v : INT := 6;
END_VAR a[1] := ADR(v); ASSERT_EQ(FP(a[1]), 6);
END_TEST
`,
    4,
  ],
  [
    "mocked results of every type",
    SOURCE_4,
    `TEST 't26'
MOCK_FUNCTION Mk RETURNS FT(5); ASSERT_EQ(Mk(1).a, 5);
END_TEST
TEST 't27'
ASSERT_EQ(Mk(1).a, 1);
END_TEST
TEST 't28'
VAR s : ST; i : INT := 3;
END_VAR s.a := 8; MOCK_FUNCTION Mk RETURNS s; MOCK_FUNCTION Tx RETURNS 'abc'; ASSERT_EQ(Mk(1).a, 8); ASSERT_EQ(Tx(1), 'abc'); MOCK_FUNCTION Dbl RETURNS i; i := 9; ASSERT_EQ(Dbl(1), 3);
END_TEST
`,
    3,
  ],
  [
    "interfaces, subranges, instances and globals named like functions",
    SOURCE_5,
    `TEST 't1'
VAR f : FBX; g : FBY; i : I_X; r : REFERENCE TO FBX; p : POINTER TO FBX; END_VAR
i := f; r REF= f; p := ADR(f); ASSERT_EQ(i, f); ASSERT_EQ(f, i); ASSERT_EQ(i, r); ASSERT_EQ(i, p^); ASSERT_NEQ(i, g); ASSERT_NEQ(i, gx); i := g; ASSERT_EQ(i, g); i := gx; ASSERT_EQ(gx, i); END_TEST
TEST 't2'
VAR s : SR := 2; t : INT(0..5) := 3; a : ARRAY[0..1] OF SR := [1, 7]; c : FBX; END_VAR
ASSERT_NEAR(s, 2, 0); ASSERT_NEAR(t, 3, 0); ASSERT_NEAR(a[1], 7, 0); ASSERT_NEAR(F_SR() + 1, 5, 0); MOCK c; c(); c(); MOCK_VERIFY_CALL_COUNT(c, s); END_TEST
TEST 't3'
VAR add : FBX; END_VAR add(i := 3); add(); ASSERT_EQ(add.o, 3); END_TEST
TEST 't4'
ASSERT_EQ(Add(1, 2), 3); END_TEST
TEST 't5'
VAR add : INT; END_VAR add := Add(1, 2); ASSERT_EQ(add, 3); END_TEST
TEST 't6'
VAR f : Sub; m : Mid; END_VAR gs(i := 3); f := gs; ASSERT_EQ(f.q, 3); f.i := 9; gs := f; ASSERT_EQ(gs.i, 9); gal[1] := f; f := gal[0]; gam[1].a := 3; m := gam[1]; ASSERT_EQ(m.a, 3); END_TEST
TEST 't7'
VAR b : BOOL := TRUE; k : INT := 1; n, j : INT; END_VAR CASE SEL(b, 1, 2) OF 2: n := 1; END_CASE CASE MUX(k, 5, 6) OF 6: n := n + 1; END_CASE FOR j := SEL(b, 1, 2) TO SEL(b, 2, 4) DO n := n + 1; END_FOR ASSERT_EQ(n, 5); END_TEST
`,
    7,
  ],
  [
    "an instance of SETUP and a function only SETUP mocks",
    SOURCE_5,
    `SETUP
VAR add : FBX; END_VAR
MOCK_FUNCTION Nxt RETURNS 8;
END_SETUP
TEST 'a'
add(i := 3);
ASSERT_EQ(add.o, 3);
ASSERT_EQ(Nxt(), 8);
END_TEST
`,
    1,
  ],
];

const run = (sourceST: string, testST: string) =>
  runE2ETestPipeline({
    sourceST,
    testST,
    isTestBuild: true,
    tempDirPrefix: "strucpp-bodies-",
    compileOptions: { features: FEATURES },
    passSourceAst: true,
    testFeatures: FEATURES,
  });

describe.skipIf(!hasGpp)("test bodies as those of a PROGRAM", () => {
  it.each(PASSING)("%s", (_name, source, test, count) => {
    const { stdout, exitCode } = run(source, test);
    expect(stdout).not.toContain("[FAIL]");
    expect(stdout).toContain(`, ${count} passed, 0 failed`);
    expect(exitCode).toBe(0);
  });

  it("compares a signed and an unsigned integer of 32 bits as the operator does", () => {
    const { stdout } = run(
      SOURCE_1,
      `TEST 'mixed'
VAR d : DINT := -1; u : UDINT := 1; w : UDINT := 16#FFFFFFFF; END_VAR
ASSERT_EQ(d, w); ASSERT_GT(d, u);
END_TEST
`,
    );
    expect(stdout).toContain("ASSERT_GT failed: D expected > 1, got -1");
  });

  it("reaches a library's INTERFACE and a BIT of its FUNCTION's result", () => {
    const { archive, errors } = compileStlib(
      [{ fileName: "la.st", source: LIBRARY }],
      {
        name: "LA",
        version: "1.0.0",
        namespace: "la",
        stNamespace: "LA",
        features: FEATURES,
      },
    );
    expect(errors).toEqual([]);
    const { stdout } = runE2ETestPipeline({
      sourceST: "PROGRAM Main VAR k : INT; END_VAR k := 1; END_PROGRAM\n",
      testST: LIBRARY_TEST,
      isTestBuild: true,
      tempDirPrefix: "strucpp-bodies-",
      compileOptions: { features: FEATURES, libraries: [archive] },
      passSourceAst: true,
      testFeatures: FEATURES,
    });
    expect(stdout).toContain("2 tests, 2 passed, 0 failed");
  });

  it("shows the address a pointer holds in a failure", () => {
    const { stdout } = run(
      SOURCE_1,
      `TEST 'pointer'
VAR i : INT; p : POINTER TO INT := ADR(i); END_VAR
ASSERT_EQ(p, NULL);
END_TEST
`,
    );
    expect(stdout).toMatch(
      /ASSERT_EQ failed: P expected NULL, got 16#[0-9A-F]+/,
    );
  });
});
