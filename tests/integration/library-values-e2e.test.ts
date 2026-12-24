// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a library declares has the same value and the same use in a program, a second library and one program with the same source.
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

type DialectSet = "default" | "twincat" | "iec-3";

interface Case {
  name: string;
  sets: DialectSet[];
  libraries: Record<string, string>;
  program: string;
  /** The variables of Main to compare, by name. */
  results: string[];
  expected: string;
}

/** The TYPE defaults of a library that name a constant of another library. */
const LIBRARY_CONSTANTS: Case[] = [
  {
    name: "a TYPE's default naming another library's constant",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "beside a STRING of the constant's name",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : STRING := 'a'; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "in an ARRAY default",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : ARRAY[0..1] OF INT := [K, 2];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b[0]*10+b[1];
END_PROGRAM
`,
    results: ["r"],
    expected: "62",
  },
  {
    name: "in a STRUCT alias's default",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE S : STRUCT a : INT; END_STRUCT; T : S := (a := K);
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : INT := 1; b : T; r : INT; END_VAR
r := b.a;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "in a subrange's default",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT(1..9) := K;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "in an expression",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K + 0;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "beside a variable of a library block",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K;
END_TYPE
FUNCTION_BLOCK F
VAR b : B; K : INT := 1; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := b;
END_FUNCTION_BLOCK
`,
    },
    program: `
PROGRAM Main
VAR f : F; r : INT; END_VAR
f(); r := f.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "beside a field of a library STRUCT",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K; S : STRUCT K : INT := 2; m : B; END_STRUCT;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.m;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "beside a field of the program's STRUCT",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K;
END_TYPE
`,
    },
    program: `
TYPE S : STRUCT K : INT := 2; m : B; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.m;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "an enumeration value of another library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : (P1, P2, P3);
END_TYPE
`,
      LB: `
TYPE A : ARRAY[0..1] OF E := [P3, P2];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR P3 : INT := 7; a : A; r : INT; END_VAR
r := TO_INT(a[0])*10+TO_INT(a[1]);
END_PROGRAM
`,
    results: ["r"],
    expected: "21",
  },
  {
    name: "REAL, TIME and STRING constants",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : REAL := 2.5; L : TIME := T#3ms; S : STRING := 'abc'; END_VAR
`,
      LB: `
TYPE B : REAL := K; C : TIME := L; D : STRING := S;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K, L, S : INT := 1; b : B; c : C; d : D; r : INT; END_VAR
r := REAL_TO_INT(b * 10.0) + LEN(d); IF c = T#3ms THEN r := r + 100; END_IF
END_PROGRAM
`,
    results: ["r"],
    expected: "128",
  },
  {
    name: "a constant of a third library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
VAR_GLOBAL CONSTANT K2 : INT := K + 1; END_VAR
`,
      LC: `
TYPE B : INT := K2;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K, K2 : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "7",
  },
  {
    name: "enumeration and STRUCT constants",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : (P1, P2, P3); S : STRUCT e : E; k : INT; END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT KE : E := P3; KS : S := (e := P2, k := 8); END_VAR
`,
      LB: `
TYPE T : S := (e := P3, k := 4); U : E := KE; V : S := KS; W : E := KS.e; X : ARRAY[0..1] OF S := [(e := P2), (e := KE, k := KS.k)];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR P1, P2, P3, KE, KS : INT := 7; t : T; u : U; v : V; w : W; x : X; r : DINT; END_VAR
r := TO_INT(t.e)*100000+TO_INT(u)*10000+v.k*1000+TO_INT(v.e)*100+TO_INT(w)*10+x[1].k+TO_INT(x[1].e);
END_PROGRAM
`,
    results: ["r"],
    expected: "228120",
  },
  {
    name: "constants of each kind of type",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE Al : INT := 3;
END_TYPE
VAR_GLOBAL CONSTANT A : ARRAY[0..2] OF REAL := [1.5, 2.5]; B : BOOL := TRUE; W : WORD := 16#FF; L : LINT := 9007199254740995; N : INT := -4; Q : Al := 5; TD : DATE := D#2020-01-02; U : USINT := 200; END_VAR
`,
      LB: `
TYPE TA : REAL := A[1]; TB : BOOL := B; TW : WORD := W; TL : LINT := L; TN : INT := N * 2; TQ : INT := Q; TT : DATE := TD; TU : INT := U + 100; TAA : ARRAY[0..2] OF REAL := A;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR A, B, W, L, N, Q, TD, U : STRING := 'x'; a1 : TA; b1 : TB; w1 : TW; l1 : TL; n1 : TN; q1 : TQ; d1 : TT; u1 : TU; aa : TAA; r : DINT; END_VAR
r := 0; IF a1 = 2.5 THEN r := r + 1; END_IF IF b1 THEN r := r + 2; END_IF IF w1 = 16#FF THEN r := r + 4; END_IF IF l1 = 9007199254740995 THEN r := r + 8; END_IF IF n1 = -8 THEN r := r + 16; END_IF IF q1 = 5 THEN r := r + 32; END_IF IF d1 = D#2020-01-02 THEN r := r + 64; END_IF IF u1 = 300 THEN r := r + 128; END_IF IF aa[1] = 2.5 AND aa[2] = 0.0 THEN r := r + 256; END_IF
END_PROGRAM
`,
    results: ["r"],
    expected: "511",
  },
  {
    name: "a STRUCT constant's member left out",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE S : STRUCT m : INT := 3; n : INT; END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT KS : S := (n := 5); END_VAR
`,
      LB: `
TYPE B : INT := KS.m; C : S := KS;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR KS : INT := 1; b : B; c : C; r : INT; END_VAR
r := b*100+c.m*10+c.n;
END_PROGRAM
`,
    results: ["r"],
    expected: "335",
  },
  {
    name: "through the library's namespace",
    sets: ["twincat"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := LA.K; C : ARRAY[0..1] OF INT := [LA.K, 2];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K, LA : INT := 1; b : B; c : C; r : INT; END_VAR
r := b*10+c[0];
END_PROGRAM
`,
    results: ["r"],
    expected: "66",
  },
  {
    name: "in a FUNCTION result and an inherited variable",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K;
END_TYPE
FUNCTION F : B
VAR_INPUT K : INT; END_VAR
END_FUNCTION
FUNCTION_BLOCK G
VAR_INPUT K : INT; b : B; END_VAR
END_FUNCTION_BLOCK
`,
    },
    program: `
FUNCTION_BLOCK H EXTENDS G
VAR c : B; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := c*10+b;
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : H; r : INT; END_VAR
h(); r := h.q*10+F(1);
END_PROGRAM
`,
    results: ["r"],
    expected: "666",
  },
  {
    name: "a STRING cut to its length, a WSTRING and an LTIME",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : STRING(3) := 'abcdef'; W : WSTRING := "xy"; T1 : LTIME := LTIME#5ms; END_VAR
`,
      LB: `
TYPE B : STRING := K; C : WSTRING := W; D : LTIME := T1;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR b : B; c : C; d : D; K, W : INT; r : INT; END_VAR
r := LEN(b)*10+LEN(c); IF d = LTIME#5ms THEN r := r + 100; END_IF
END_PROGRAM
`,
    results: ["r"],
    expected: "132",
  },
  {
    name: "constants computed by standard functions",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : REAL := SQRT(16.0) + 1.0; N : INT := MAX(3, 4) * 2; END_VAR
`,
      LB: `
TYPE B : REAL := K; C : INT := N; A : ARRAY[0..1] OF REAL := [K, 1.0];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR b : B; c : C; a : A; K, N : INT; r : INT; END_VAR
r := REAL_TO_INT(b)*100+c*10+REAL_TO_INT(a[0]);
END_PROGRAM
`,
    results: ["r"],
    expected: "585",
  },
  {
    name: "constants of an enumeration named like a runtime name",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE Len : (Ya, Yb, Yc);
END_TYPE
VAR_GLOBAL CONSTANT K : Len := Yc; KA : ARRAY[0..1] OF Len := [Yb, Yc]; END_VAR
`,
      LB: `
TYPE B : Len := K; C : Len := KA[0]; D : ARRAY[0..1] OF Len := KA;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K, KA, Yb : INT; b : B; c : C; d : D; r : INT; END_VAR
r := TO_INT(b)*100+TO_INT(c)*10+TO_INT(d[1]);
END_PROGRAM
`,
    results: ["r"],
    expected: "212",
  },
  {
    name: "constants of a subrange",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE R : INT(2..9) := 4;
END_TYPE
VAR_GLOBAL CONSTANT K : R := 7; KD : R; END_VAR
`,
      LB: `
TYPE B : INT := K; C : R := K;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K, KD : INT; b : B; c : C; r : INT; END_VAR
r := b*10+c;
END_PROGRAM
`,
    results: ["r"],
    expected: "77",
  },
];

/** TYPE defaults in a scope with a name of the constant's. */
const HIDDEN_CONSTANTS: Case[] = [
  {
    name: "a field of the constant's name",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; S : STRUCT K : INT := 1; b : B; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "such a STRUCT in a library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; S : STRUCT K : INT := 1; b : B; END_STRUCT;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "a STRUCT alias's default beside the field",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE S1 : STRUCT a : INT; END_STRUCT; T : S1 := (a := K); S : STRUCT K : INT := 1; t : T; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.t.a;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "that alias in a library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE S1 : STRUCT a : INT; END_STRUCT; T : S1 := (a := K); S : STRUCT K : INT := 1; t : T; END_STRUCT;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.t.a;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "an ARRAY type's default beside the field",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE A : ARRAY[0..1] OF INT := [K, 2]; S : STRUCT K : INT := 1; b : A; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b[0];
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "a field of the base STRUCT",
    sets: ["twincat"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE S0 : STRUCT K : INT := 1; END_STRUCT;
END_TYPE
TYPE B : INT := K; S EXTENDS S0 : STRUCT b : B; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "a field named as the enumeration value",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE E : (P1, P2, P3); B : E := P3; S : STRUCT P3 : INT := 1; b : B; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := TO_INT(s.b);
END_PROGRAM
`,
    results: ["r"],
    expected: "2",
  },
  {
    name: "a library's constant beside the program's variable",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
    },
    program: `
TYPE B : INT := K;
END_TYPE
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "a library's constant beside a field",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
    },
    program: `
TYPE B : INT := K; A : ARRAY[0..1] OF INT := [K, K + 1]; S : STRUCT K : INT := 1; b : B; a : A; c : ARRAY[0..1] OF B; d : ARRAY[0..2] OF B := [3]; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b*1000 + s.a[1]*100+s.c[1]*10+s.d[2];
END_PROGRAM
`,
    results: ["r"],
    expected: "6766",
  },
  {
    name: "elements an initializer leaves out",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; A : ARRAY[0..1] OF INT := [K, K + 1]; S : STRUCT K : INT := 1; b : B; a : A; c : ARRAY[0..1] OF B; d : ARRAY[0..2] OF B := [3]; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b*1000 + s.a[1]*100+s.c[1]*10+s.d[2];
END_PROGRAM
`,
    results: ["r"],
    expected: "6766",
  },
  {
    name: "REAL, STRING, TIME and BOOL beside fields",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : REAL := 2.5; L : STRING := 'abc'; T1 : TIME := T#3ms; E1 : BOOL := TRUE; END_VAR
TYPE B : REAL := K; C : STRING := L; D : TIME := T1; E : BOOL := E1; S : STRUCT K, L, T1, E1 : INT := 1; b : B; c : C; d : D; e : E; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := REAL_TO_INT(s.b*10.0)+LEN(s.c); IF s.d = T#3ms AND s.e THEN r := r + 100; END_IF
END_PROGRAM
`,
    results: ["r"],
    expected: "128",
  },
  {
    name: "a nested STRUCT in a block",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; I : STRUCT b : B; END_STRUCT; S : STRUCT K : INT := 1; i : I; j : ARRAY[0..1] OF I; END_STRUCT;
END_TYPE
FUNCTION_BLOCK F
VAR K : INT; s : S; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := s.i.b*10+s.j[1].b;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : F; r : INT; END_VAR
f(); r := f.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "66",
  },
  {
    name: "fields named as an enumeration and its value",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE E : (P1, P2, P3); B : E := P3; A : ARRAY[0..1] OF E := [P3, P2]; S : STRUCT P3, E : INT := 1; b : B; d : A; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := TO_INT(s.b)*10+TO_INT(s.d[0]);
END_PROGRAM
`,
    results: ["r"],
    expected: "22",
  },
  {
    name: "a library's enumeration value",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
TYPE E : (P1, P2, P3);
END_TYPE
`,
    },
    program: `
TYPE B : E := P3; A : ARRAY[0..1] OF E := [P3, P2]; S : STRUCT P3, E : INT := 1; b : B; d : A; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; P3 : INT; b : B; r : INT; END_VAR
r := TO_INT(s.b)*100+TO_INT(s.d[0])*10+TO_INT(b);
END_PROGRAM
`,
    results: ["r"],
    expected: "222",
  },
  {
    name: "a global that is no constant",
    sets: ["default", "twincat"],
    libraries: {},
    program: `
VAR_GLOBAL K : INT := 6; END_VAR
TYPE B : INT := K; S : STRUCT K : INT := 1; b : B; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "TYPEs of one library in a STRUCT of another",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; T : ARRAY[0..1] OF B;
END_TYPE
`,
      LB: `
TYPE S : STRUCT K : INT := 1; b : B; t : T; END_STRUCT;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b*10+s.t[1];
END_PROGRAM
`,
    results: ["r"],
    expected: "66",
  },
];

/** FUNCTIONs of a library named like the standard ones. */
const STANDARD_NAMES: Case[] = [
  {
    name: "standard names called from the program and the library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
FUNCTION Limit : INT
VAR_INPUT a, b, c : INT; END_VAR
Limit := 77;
END_FUNCTION
FUNCTION Inner : INT Inner := Limit(1, 2, 3);
END_FUNCTION
FUNCTION Move : INT
VAR_INPUT a : INT; b : INT := 5; END_VAR
Move := a + b;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR x : INT := 3; r, s, t : INT; END_VAR
r := Limit(1, 2, 3); s := Inner(); t := Move(x);
END_PROGRAM
`,
    results: ["r", "s", "t"],
    expected: "77 77 8",
  },
  {
    name: "literals as arguments",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
FUNCTION Max : INT
VAR_INPUT a, b : INT; END_VAR
Max := 77;
END_FUNCTION
FUNCTION Abs : INT
VAR_INPUT a : LREAL; END_VAR
Abs := 77;
END_FUNCTION
FUNCTION Sel : INT
VAR_INPUT g : BOOL; a, b : INT; END_VAR
Sel := 77;
END_FUNCTION
FUNCTION Trunc : INT
VAR_INPUT a : LREAL; END_VAR
Trunc := 77;
END_FUNCTION
FUNCTION Find : INT
VAR_INPUT a, b : STRING; END_VAR
Find := 77;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR s : STRING := 'abc'; r1, r2, r3, r4, r5 : INT; END_VAR
r1 := Max(1, 2); r2 := Abs(1.5); r3 := Sel(FALSE, 1, 2); r4 := Trunc(1.5); r5 := Find(s, 'b');
END_PROGRAM
`,
    results: ["r1", "r2", "r3", "r4", "r5"],
    expected: "77 77 77 77 77",
  },
  {
    name: "an ARRAY input and an input left out",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
TYPE A : ARRAY[0..1] OF INT;
END_TYPE
FUNCTION Move : INT
VAR_INPUT a : A; b : INT := 5; END_VAR
Move := a[0] + b;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR x : A := [3, 4]; r : INT; END_VAR
r := Move(x);
END_PROGRAM
`,
    results: ["r"],
    expected: "8",
  },
  {
    name: "called by a second library",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
FUNCTION Limit : INT
VAR_INPUT a, b, c : INT; END_VAR
Limit := 77;
END_FUNCTION
FUNCTION Inner : INT Inner := Limit(1, 2, 3);
END_FUNCTION
FUNCTION Move : INT
VAR_INPUT a : INT; b : INT := 5; END_VAR
Move := a + b;
END_FUNCTION
`,
      LB: `
FUNCTION Q : INT Q := Limit(1, 2, 3);
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR r : INT; END_VAR
r := Q();
END_PROGRAM
`,
    results: ["r"],
    expected: "77",
  },
  {
    name: "string functions",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
FUNCTION Trim : STRING
VAR_INPUT s : STRING; END_VAR
Trim := 'xyz';
END_FUNCTION
FUNCTION Len : INT
VAR_INPUT s : STRING; END_VAR
Len := 77;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR a : STRING := ' a '; b : STRING; r : INT; END_VAR
b := Trim(a); IF b = 'xyz' THEN r := Len(b); END_IF
END_PROGRAM
`,
    results: ["r"],
    expected: "77",
  },
  {
    name: "a FUNCTION of every other standard name",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
FUNCTION Min : INT
VAR_INPUT a, b : INT; END_VAR
Min := a * 10 + b;
END_FUNCTION
FUNCTION Mux : INT
VAR_INPUT a, b : INT; END_VAR
Mux := a * 10 + b;
END_FUNCTION
FUNCTION Concat : INT
VAR_INPUT a, b : INT; END_VAR
Concat := a * 10 + b;
END_FUNCTION
FUNCTION Shl : INT
VAR_INPUT a, b : INT; END_VAR
Shl := a * 10 + b;
END_FUNCTION
FUNCTION Rol : INT
VAR_INPUT a, b : INT; END_VAR
Rol := a * 10 + b;
END_FUNCTION
FUNCTION Add : INT
VAR_INPUT a, b : INT; END_VAR
Add := a * 10 + b;
END_FUNCTION
FUNCTION Eq : INT
VAR_INPUT a, b : INT; END_VAR
Eq := a * 10 + b;
END_FUNCTION
FUNCTION Gt : INT
VAR_INPUT a, b : INT; END_VAR
Gt := a * 10 + b;
END_FUNCTION
FUNCTION Sin : INT
VAR_INPUT a, b : INT; END_VAR
Sin := a * 10 + b;
END_FUNCTION
FUNCTION Sqrt : INT
VAR_INPUT a, b : INT; END_VAR
Sqrt := a * 10 + b;
END_FUNCTION
FUNCTION Expt : INT
VAR_INPUT a, b : INT; END_VAR
Expt := a * 10 + b;
END_FUNCTION
FUNCTION Insert : INT
VAR_INPUT a, b : INT; END_VAR
Insert := a * 10 + b;
END_FUNCTION
FUNCTION Left : INT
VAR_INPUT a, b : INT; END_VAR
Left := a * 10 + b;
END_FUNCTION
FUNCTION Mid : INT
VAR_INPUT a, b : INT; END_VAR
Mid := a * 10 + b;
END_FUNCTION
FUNCTION Replace : INT
VAR_INPUT a, b : INT; END_VAR
Replace := a * 10 + b;
END_FUNCTION
FUNCTION Delete : INT
VAR_INPUT a, b : INT; END_VAR
Delete := a * 10 + b;
END_FUNCTION
FUNCTION Upper_Case : INT
VAR_INPUT a, b : INT; END_VAR
Upper_Case := a * 10 + b;
END_FUNCTION
FUNCTION Code : INT
VAR_INPUT a, b : INT; END_VAR
Code := a * 10 + b;
END_FUNCTION
FUNCTION Uppercase : INT
VAR_INPUT a, b : INT; END_VAR
Uppercase := a * 10 + b;
END_FUNCTION
FUNCTION Lowercase : INT
VAR_INPUT a, b : INT; END_VAR
Lowercase := a * 10 + b;
END_FUNCTION
FUNCTION Trim : INT
VAR_INPUT a, b : INT; END_VAR
Trim := a * 10 + b;
END_FUNCTION
FUNCTION Atan2 : INT
VAR_INPUT a, b : INT; END_VAR
Atan2 := a * 10 + b;
END_FUNCTION
FUNCTION Round : INT
VAR_INPUT a, b : INT; END_VAR
Round := a * 10 + b;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR x : INT := 3; r : DINT; END_VAR
r := r + Min(1, 2) + Min(x, 4) + Min(b := x, a := 1); r := r + Mux(1, 2) + Mux(x, 4) + Mux(b := x, a := 1); r := r + Concat(1, 2) + Concat(x, 4) + Concat(b := x, a := 1); r := r + Shl(1, 2) + Shl(x, 4) + Shl(b := x, a := 1); r := r + Rol(1, 2) + Rol(x, 4) + Rol(b := x, a := 1); r := r + Add(1, 2) + Add(x, 4) + Add(b := x, a := 1); r := r + Eq(1, 2) + Eq(x, 4) + Eq(b := x, a := 1); r := r + Gt(1, 2) + Gt(x, 4) + Gt(b := x, a := 1); r := r + Sin(1, 2) + Sin(x, 4) + Sin(b := x, a := 1); r := r + Sqrt(1, 2) + Sqrt(x, 4) + Sqrt(b := x, a := 1); r := r + Expt(1, 2) + Expt(x, 4) + Expt(b := x, a := 1); r := r + Insert(1, 2) + Insert(x, 4) + Insert(b := x, a := 1); r := r + Left(1, 2) + Left(x, 4) + Left(b := x, a := 1); r := r + Mid(1, 2) + Mid(x, 4) + Mid(b := x, a := 1); r := r + Replace(1, 2) + Replace(x, 4) + Replace(b := x, a := 1); r := r + Delete(1, 2) + Delete(x, 4) + Delete(b := x, a := 1); r := r + Code(1, 2) + Code(x, 4) + Code(b := x, a := 1); r := r + Uppercase(1, 2) + Uppercase(x, 4) + Uppercase(b := x, a := 1); r := r + Lowercase(1, 2) + Lowercase(x, 4) + Lowercase(b := x, a := 1); r := r + Trim(1, 2) + Trim(x, 4) + Trim(b := x, a := 1); r := r + Atan2(1, 2) + Atan2(x, 4) + Atan2(b := x, a := 1); r := r + Round(1, 2) + Round(x, 4) + Round(b := x, a := 1);
END_PROGRAM
`,
    results: ["r"],
    expected: "1298",
  },
  {
    name: "a conversion's name",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
FUNCTION INT_TO_REAL : REAL
VAR_INPUT a : INT; END_VAR
INT_TO_REAL := 7.0;
END_FUNCTION
FUNCTION TO_DINT : DINT
VAR_INPUT a : INT; END_VAR
TO_DINT := 5;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR r : DINT; END_VAR
IF INT_TO_REAL(1) = 7.0 THEN r := 10; END_IF r := r + TO_DINT(1);
END_PROGRAM
`,
    results: ["r"],
    expected: "15",
  },
  {
    name: "arguments that fit the standard function only",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
FUNCTION Max : INT
VAR_INPUT a : INT; END_VAR
Max := 77;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR r, s : INT; END_VAR
r := Max(1, 2); s := Max(4);
END_PROGRAM
`,
    results: ["r", "s"],
    expected: "2 77",
  },
  {
    name: "through the library's namespace",
    sets: ["twincat"],
    libraries: {
      LA: `
FUNCTION Limit : INT
VAR_INPUT a, b, c : INT; END_VAR
Limit := 77;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR r, s : INT; END_VAR
r := LA.Limit(1, 2, 3); s := Limit(MN := 1, IN := 2, MX := 0);
END_PROGRAM
`,
    results: ["r", "s"],
    expected: "77 0",
  },
  {
    name: "called in initial values, blocks and METHODs",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
FUNCTION Max : INT
VAR_INPUT a, b : INT; END_VAR
Max := 77;
END_FUNCTION
FUNCTION_BLOCK F
VAR_OUTPUT q : INT; END_VAR
METHOD M : INT M := Max(1, 2);
END_METHOD
q := Max(a := 1, b := 2);
END_FUNCTION_BLOCK
`,
    },
    program: `
FUNCTION_BLOCK G EXTENDS F
VAR_OUTPUT p : INT; END_VAR
p := Max(3, 4) + M();
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : F; g : G; r, s : INT; END_VAR
f(); g(); r := f.q + f.M(); s := g.p; IF Max(1, 2) = 77 AND NOT (Max(1, 2) < 3) THEN s := s + 1; END_IF
END_PROGRAM
`,
    results: ["r", "s"],
    expected: "154 155",
  },
  {
    name: "a FUNCTION of the program over the library's",
    sets: ["twincat"],
    libraries: {
      LA: `
FUNCTION Max : INT
VAR_INPUT a, b : INT; END_VAR
Max := 77;
END_FUNCTION
FUNCTION L : INT L := Max(1, 2);
END_FUNCTION
`,
    },
    program: `
FUNCTION Max : INT
VAR_INPUT a, b : INT; END_VAR
Max := 55;
END_FUNCTION
PROGRAM Main
VAR r, s : INT; END_VAR
r := Max(1, 2); s := L();
END_PROGRAM
`,
    results: ["r", "s"],
    expected: "55 77",
  },
  {
    name: "inputs of another type, as in one program",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
FUNCTION Max : REAL
VAR_INPUT a, b : REAL; END_VAR
Max := 77.0;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR i, j, r : INT := 2; END_VAR
r := MAX(i, j);
END_PROGRAM
`,
    results: ["r"],
    expected: "77",
  },
  {
    name: "calls in each other's arguments",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
FUNCTION Concat : STRING
VAR_INPUT a, b : STRING; END_VAR
Concat := 'zz';
END_FUNCTION
FUNCTION Len : INT
VAR_INPUT s : STRING; END_VAR
Len := 9;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR s : STRING(10) := 'abc'; w : WSTRING := "ab"; r : INT; END_VAR
r := Len(Concat(s, 'x')); IF Concat('a', s) = 'zz' THEN r := r + 100; END_IF
END_PROGRAM
`,
    results: ["r"],
    expected: "109",
  },
];

/** TYPE defaults with lists, whose elements have a default of their own. */
const LISTS: Case[] = [
  {
    name: "nested lists of a type with a default",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : INT := 5; T : STRUCT a : ARRAY[0..1] OF E; END_STRUCT; TT : ARRAY[0..1] OF T := [(a := [1, 2]), (a := [3, 4])];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR a : TT; r : INT; END_VAR
r := a[0].a[0]*10+a[1].a[1];
END_PROGRAM
`,
    results: ["r"],
    expected: "14",
  },
  {
    name: "nested lists of an enumeration with a default",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : (P1, P2, P3) := P2; T : STRUCT a : ARRAY[0..1] OF E; END_STRUCT; TT : ARRAY[0..1] OF T := [(a := [P1, P3]), (a := [P3, P1])];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR a : TT; r : INT; END_VAR
r := TO_INT(a[0].a[0])*10+TO_INT(a[1].a[0]);
END_PROGRAM
`,
    results: ["r"],
    expected: "2",
  },
  {
    name: "an ARRAY of another library's enumeration",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : (P1, P2, P3);
END_TYPE
`,
      LB: `
TYPE A : ARRAY[0..1] OF E := [E#P3, E#P2];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR a : A; r : INT; END_VAR
r := TO_INT(a[0])*10+TO_INT(a[1]);
END_PROGRAM
`,
    results: ["r"],
    expected: "21",
  },
  {
    name: "an element and a member of another library's constants",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE S : STRUCT m : INT; END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [3, 4]; KS : S := (m := 5); END_VAR
`,
      LB: `
TYPE A : INT := KA[1]; B : INT := KS.m;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR a : A; b : B; r : INT; END_VAR
r := a*10+b;
END_PROGRAM
`,
    results: ["r"],
    expected: "45",
  },
  {
    name: "nested lists that leave out elements",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : INT := 5; T : STRUCT a : ARRAY[0..2] OF E; END_STRUCT; TT : ARRAY[0..1] OF T := [(a := [1, 2]), (a := [3])];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR a : TT; r : INT; END_VAR
r := a[0].a[2]*100+a[1].a[0]*10+a[1].a[2];
END_PROGRAM
`,
    results: ["r"],
    expected: "535",
  },
  {
    name: "nested lists with repeat counts",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : INT := 5; T : STRUCT a : ARRAY[0..2] OF E; END_STRUCT; TT : ARRAY[0..1] OF T := [2((a := [2(1), 2]))]; U : T := (a := [2(7)]);
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR a : TT; u : U; r : INT; END_VAR
r := a[1].a[1]*1000+a[1].a[2]*100+u.a[1]*10+u.a[2];
END_PROGRAM
`,
    results: ["r"],
    expected: "1275",
  },
  {
    name: "lists of structures in structures",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : INT := 5; I : STRUCT a : ARRAY[0..1] OF E; END_STRUCT; T : STRUCT i : I; j : ARRAY[0..1] OF I; END_STRUCT; U : T := (i := (a := [1]), j := [(a := [2, 3])]);
END_TYPE
`,
      LB: `
TYPE V : ARRAY[0..1] OF T := [(j := [(a := [7]), (a := [8, 9])])];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR u : U; v : V; r, s : INT; END_VAR
r := u.i.a[0]*1000 + u.i.a[1]*100 + u.j[0].a[1]*10 + u.j[1].a[1]; s := v[0].j[1].a[1]*1000 + v[0].j[0].a[1]*100 + v[0].i.a[0]*10 + v[1].j[0].a[0];
END_PROGRAM
`,
    results: ["r", "s"],
    expected: "1535 9555",
  },
  {
    name: "rows of an ARRAY of two dimensions",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : INT := 5; T : STRUCT a : ARRAY[0..1, 0..1] OF E; END_STRUCT; U : T := (a := [[1, 2], [3]]); W : ARRAY[0..1, 0..1] OF E := [[1, 2], [3]];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR u : U; w : W; r : INT; END_VAR
r := u.a[0,1]*1000+u.a[1,0]*100+u.a[1,1]*10+w[1,1];
END_PROGRAM
`,
    results: ["r"],
    expected: "2355",
  },
];

/** Types named like a runtime name in the signatures of a second library. */
const RENAMED_TYPES: Case[] = [
  {
    name: "an ARRAY in-out and a REF_TO input",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE Max : STRUCT k : INT := 4; END_STRUCT;
END_TYPE
`,
      LB: `
FUNCTION_BLOCK G
VAR_IN_OUT b : ARRAY[0..1] OF Max; END_VAR
VAR_INPUT c : REF_TO Max; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := b[1].k + c^.k;
END_FUNCTION_BLOCK
`,
    },
    program: `
PROGRAM Main
VAR x : Max; g : G; b : ARRAY[0..1] OF Max; r : INT; END_VAR
g(b := b, c := REF(x)); r := g.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "8",
  },
  {
    name: "in-outs of an alias and a subrange",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE Tan : INT := 4; Sub : INT(1..9); Len : INT(1..9) := 3;
END_TYPE
`,
      LB: `
FUNCTION_BLOCK G
VAR_IN_OUT a : Tan; b : Len; END_VAR
a := a + b;
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT a : Tan; b : Len; END_VAR
a := a + b; F := a;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR x : Tan; y : Len; g : G; r : INT; END_VAR
g(a := x, b := y); r := F(x, y);
END_PROGRAM
`,
    results: ["r"],
    expected: "10",
  },
  {
    name: "REFERENCE TO inputs, an ARRAY output and an ARRAY[*]",
    sets: ["twincat"],
    libraries: {
      LA: `
TYPE Max : STRUCT k : INT := 4; END_STRUCT;
END_TYPE
TYPE Len : (A1, A2);
END_TYPE
`,
      LB: `
FUNCTION_BLOCK G
VAR_INPUT c : REFERENCE TO Max; e : REFERENCE TO Len; END_VAR
VAR_OUTPUT q : INT; o : ARRAY[0..1] OF Max; END_VAR
q := c.k + TO_INT(e); o[1].k := 9;
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT b : ARRAY[*] OF Max; END_VAR
F := b[1].k;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR x : Max; y : Len := A2; g : G; b : ARRAY[0..1] OF Max; r : INT; END_VAR
g(c := x, e := y, o => b); r := g.q*10 + F(b);
END_PROGRAM
`,
    results: ["r"],
    expected: "59",
  },
  {
    name: "parameters of a FUNCTION",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE Max : STRUCT k : INT := 4; END_STRUCT;
END_TYPE
TYPE Len : (A1, A2);
END_TYPE
`,
      LB: `
FUNCTION F : INT
VAR_IN_OUT b : ARRAY[0..1] OF Max; e : Len; x : Max; END_VAR
VAR_INPUT c : REF_TO Max; END_VAR
VAR_OUTPUT o : ARRAY[0..1] OF Len; END_VAR
F := b[1].k + x.k + c^.k; o[1] := A2; e := A2;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR x : Max; b : ARRAY[0..1] OF Max; e : Len; o : ARRAY[0..1] OF Len; r : INT; END_VAR
r := F(b := b, e := e, x := x, c := REF(x), o => o); r := r*100 + TO_INT(e)*10+TO_INT(o[1]);
END_PROGRAM
`,
    results: ["r"],
    expected: "1211",
  },
  {
    name: "METHODs, PROPERTYs, interfaces, members and globals",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
TYPE Max : STRUCT k : INT := 4; END_STRUCT;
END_TYPE
TYPE Len : (A1, A2);
END_TYPE
`,
      LB: `
INTERFACE It
METHOD N : Max
VAR_IN_OUT b : ARRAY[0..1] OF Max; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK G IMPLEMENTS It
VAR_OUTPUT pp : POINTER TO Max; m : ARRAY[0..1] OF Max; END_VAR
VAR PUBLIC z : Max; END_VAR
METHOD N : Max
VAR_IN_OUT b : ARRAY[0..1] OF Max; END_VAR
N.k := b[0].k + 1;
END_METHOD
METHOD M : INT
VAR_IN_OUT b : ARRAY[0..1] OF Max; END_VAR
VAR_INPUT c : REF_TO Max; END_VAR
M := b[1].k + c^.k;
END_METHOD
PROPERTY P : Max GET P.k := 3; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gg : ARRAY[0..1] OF Max; gr : Max; END_VAR
TYPE W : STRUCT w : ARRAY[0..1] OF Max; r : REF_TO Max; END_STRUCT; Y : ARRAY[0..1] OF Max; Z : REF_TO Max; V : Max;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR x : Max; g : G; b : ARRAY[0..1] OF Max; y : Y; zr : Z; v : V; w : W; it : It; r : INT; END_VAR
r := g.M(b := b, c := REF(x)); b := gg; b := w.w; w.r := REF(x); zr := REF(x); x := v; x := g.P; r := r*100 + x.k*10; it := g; x := it.N(b); r := r + x.k; r := r + g.M(b := gg, c := zr);
END_PROGRAM
`,
    results: ["r"],
    expected: "844",
  },
  {
    name: "three libraries",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
TYPE Max : STRUCT k : INT := 4; END_STRUCT;
END_TYPE
`,
      LB: `
FUNCTION_BLOCK G
VAR_IN_OUT b : ARRAY[0..1] OF Max; END_VAR
VAR_INPUT c : REF_TO Max; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := b[1].k + c^.k;
END_FUNCTION_BLOCK
`,
      LC: `
FUNCTION H : INT
VAR x : Max; g : G; b : ARRAY[0..1] OF Max; END_VAR
g(b := b, c := REF(x)); H := g.q;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR r : INT; END_VAR
r := H();
END_PROGRAM
`,
    results: ["r"],
    expected: "8",
  },
  {
    name: "beside a TYPE of the program",
    sets: ["twincat"],
    libraries: {
      LA: `
TYPE Max : STRUCT k : INT := 4; END_STRUCT;
END_TYPE
`,
      LB: `
FUNCTION_BLOCK G
VAR_IN_OUT b : ARRAY[0..1] OF Max; END_VAR
VAR_INPUT c : REF_TO Max; d : Max; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := b[1].k + c^.k + d.k;
END_FUNCTION_BLOCK
`,
    },
    program: `
TYPE Max : STRUCT z : BOOL; k : INT := 9; END_STRUCT;
END_TYPE
PROGRAM Main
VAR x : LA.Max; g : G; b : ARRAY[0..1] OF LA.Max; m : Max; r : INT; END_VAR
g(b := b, c := REF(x), d := x); r := g.q*10 + m.k;
END_PROGRAM
`,
    results: ["r"],
    expected: "129",
  },
  {
    name: "beside a TYPE of a third library",
    sets: ["twincat"],
    libraries: {
      LA: `
TYPE Max : STRUCT k : INT := 4; END_STRUCT;
END_TYPE
`,
      LB: `
TYPE Max : STRUCT z : BOOL; k : INT := 7; END_STRUCT;
END_TYPE
`,
      LC: `
FUNCTION_BLOCK G
VAR_INPUT d : LA.Max; e : LB.Max; f : REF_TO LB.Max; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := d.k*10 + e.k;
END_FUNCTION_BLOCK
`,
    },
    program: `
PROGRAM Main
VAR x : LA.Max; y : LB.Max; g : G; r : INT; END_VAR
g(d := x, e := y); r := g.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "47",
  },
  {
    name: "blocks and interfaces named like runtime names",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
INTERFACE Abs
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK Sub IMPLEMENTS Abs
VAR_OUTPUT q : INT := 5; END_VAR
METHOD M : INT M := 6;
END_METHOD
END_FUNCTION_BLOCK
TYPE Lt : STRUCT f : Sub; END_STRUCT;
END_TYPE
`,
      LB: `
FUNCTION_BLOCK G EXTENDS Sub
VAR_IN_OUT s : Sub; END_VAR
VAR_INPUT i : Abs; p : REF_TO Sub; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR PUBLIC m : Sub; a : ARRAY[0..1] OF Sub; l : Lt; END_VAR
o := s.q*100 + i.M()*10 + p^.q;
END_FUNCTION_BLOCK
FUNCTION_BLOCK H IMPLEMENTS Abs
METHOD M : INT M := 3;
END_METHOD
END_FUNCTION_BLOCK
`,
    },
    program: `
PROGRAM Main
VAR x : Sub; g : G; h : H; i : Abs; r, t : INT; END_VAR
g(s := x, i := x, p := REF(x)); i := h; r := g.o + i.M(); i := g; t := i.M()*100 + g.m.q*10 + g.a[1].q + g.l.f.q;
END_PROGRAM
`,
    results: ["r", "t"],
    expected: "568 660",
  },
  {
    name: "a STRUCT extending one",
    sets: ["twincat"],
    libraries: {
      LA: `
TYPE Max : STRUCT k : INT := 4; END_STRUCT;
END_TYPE
TYPE Len : (A1, A2) := A2;
END_TYPE
`,
      LB: `
TYPE W EXTENDS Max : STRUCT a : ARRAY[0..1] OF Len; n : Len; b : REF_TO Len; END_STRUCT; X : Len; Y : Max := (k := 8);
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR w : W; x : X; y : Y; l : Len; z : Max; r : INT; END_VAR
w.b := REF(l); z := y; l := w.n; l := x; r := w.k*100+z.k*10+TO_INT(w.a[1])+TO_INT(w.b^);
END_PROGRAM
`,
    results: ["r"],
    expected: "482",
  },
];

/** What a FUNCTION, METHOD or PROPERTY of a renamed enumeration's alias starts at. */
const RESULTS: Case[] = [
  {
    name: "a FUNCTION result",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE Mid : (Q1, Q2, Q3); Trb : Mid := Q3;
END_TYPE
FUNCTION F : Trb
VAR_INPUT b : BOOL; END_VAR
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR r : INT; END_VAR
r := TO_INT(F(TRUE));
END_PROGRAM
`,
    results: ["r"],
    expected: "2",
  },
  {
    name: "METHOD and PROPERTY results and inputs left out",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
TYPE Mid : (Q1, Q2, Q3); Trb : Mid := Q3;
END_TYPE
TYPE Arr : ARRAY[0..1] OF Mid := [Q3, Q2];
END_TYPE
FUNCTION_BLOCK G
METHOD M : Trb
END_METHOD
PROPERTY P : Trb GET END_GET
END_PROPERTY
METHOD N : INT
VAR_INPUT e : Trb; END_VAR
N := TO_INT(e);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION I : INT
VAR_INPUT e : Trb; END_VAR
I := TO_INT(e);
END_FUNCTION
FUNCTION J : INT
VAR_INPUT e : Arr; END_VAR
J := TO_INT(e[0]);
END_FUNCTION
FUNCTION A2 : Arr
VAR_INPUT x : BOOL; END_VAR
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR g : G; a : Arr; r : INT; END_VAR
a := A2(TRUE); r := TO_INT(g.M())+TO_INT(g.P)*10+g.N()*100+I()*1000+J()*10000; r := r + TO_INT(a[1]);
END_PROGRAM
`,
    results: ["r"],
    expected: "22223",
  },
  {
    name: "the same in a second library",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
TYPE Mid : (Q1, Q2, Q3); Trb : Mid := Q3;
END_TYPE
TYPE Arr : ARRAY[0..1] OF Mid := [Q3, Q2];
END_TYPE
`,
      LB: `
FUNCTION F : Trb
VAR_INPUT b : BOOL; END_VAR
END_FUNCTION
FUNCTION_BLOCK G
METHOD M : Trb
END_METHOD
PROPERTY P : Trb GET END_GET
END_PROPERTY
METHOD N : INT
VAR_INPUT e : Trb; END_VAR
N := TO_INT(e);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION I : INT
VAR_INPUT e : Trb; END_VAR
I := TO_INT(e);
END_FUNCTION
FUNCTION J : INT
VAR_INPUT e : Arr; END_VAR
J := TO_INT(e[0]);
END_FUNCTION
FUNCTION AA : Arr
VAR_INPUT x : BOOL; END_VAR
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR g : G; a : Arr; r : INT; END_VAR
a := AA(TRUE); r := TO_INT(g.M())+TO_INT(g.P)*10+g.N()*100+I()*1000+J()*10000; r := r + TO_INT(a[1]) + TO_INT(F(TRUE));
END_PROGRAM
`,
    results: ["r"],
    expected: "22225",
  },
  {
    name: "the same in the program",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
TYPE Mid : (Q1, Q2, Q3); Trb : Mid := Q3;
END_TYPE
TYPE Arr : ARRAY[0..1] OF Mid := [Q3, Q2];
END_TYPE
`,
    },
    program: `
FUNCTION F : Trb
VAR_INPUT b : BOOL; END_VAR
END_FUNCTION
FUNCTION_BLOCK G
METHOD M : Trb
END_METHOD
PROPERTY P : Trb GET END_GET
END_PROPERTY
METHOD N : INT
VAR_INPUT e : Trb; END_VAR
N := TO_INT(e);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION I : INT
VAR_INPUT e : Trb; END_VAR
I := TO_INT(e);
END_FUNCTION
FUNCTION J : INT
VAR_INPUT e : Arr; END_VAR
J := TO_INT(e[0]);
END_FUNCTION
PROGRAM Main
VAR g : G; a : Arr; r : INT; END_VAR
r := TO_INT(g.M())+TO_INT(g.P)*10+g.N()*100+I()*1000+J()*10000; r := r + TO_INT(a[1]) + TO_INT(F(TRUE));
END_PROGRAM
`,
    results: ["r"],
    expected: "22225",
  },
];

/** Lists of structure initializers for STRUCT fields of a library's ARRAY types. */
const FIELD_LISTS: Case[] = [
  {
    name: "a list for a library's ARRAY type",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : (P1, P2); T : STRUCT e : E; END_STRUCT; TT : ARRAY[0..1] OF T;
END_TYPE
`,
    },
    program: `
TYPE X : STRUCT v : TT := [2((e := P2))]; END_STRUCT;
END_TYPE
PROGRAM Main
VAR x : X; r : INT; END_VAR
r := TO_INT(x.v[1].e);
END_PROGRAM
`,
    results: ["r"],
    expected: "1",
  },
  {
    name: "the same in a second library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : (P1, P2); T : STRUCT e : E; END_STRUCT; TT : ARRAY[0..1] OF T;
END_TYPE
`,
      LB: `
TYPE X : STRUCT v : TT := [2((e := P2))]; END_STRUCT;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR x : X; r : INT; END_VAR
r := TO_INT(x.v[1].e);
END_PROGRAM
`,
    results: ["r"],
    expected: "1",
  },
  {
    name: "through aliases and two dimensions",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : (P1, P2); T : STRUCT e : E; x : INT; END_STRUCT; TT : ARRAY[0..1] OF T; T2 : T; TA : TT; T3 : ARRAY[0..1, 0..1] OF T2;
END_TYPE
`,
    },
    program: `
TYPE U : TA; X : STRUCT v : U := [(e := P2, x := 4), (x := 5)]; w : T3 := [4((e := P2))]; END_STRUCT;
END_TYPE
PROGRAM Main
VAR x : X; r : INT; END_VAR
r := TO_INT(x.v[0].e)*100 + x.v[1].x*10 + TO_INT(x.w[1,1].e);
END_PROGRAM
`,
    results: ["r"],
    expected: "151",
  },
];

/** Lists of structure initializers beside a variable named like the STRUCT. */
const NAMED_AS_STRUCT: Case[] = [
  {
    name: "in a PROGRAM",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE T : STRUCT k : INT := 1; END_STRUCT;
END_TYPE
PROGRAM Main
VAR t : INT; v : ARRAY[0..1] OF T := [2((k := 3))]; r : INT; END_VAR
r := v[1].k;
END_PROGRAM
`,
    results: ["r"],
    expected: "3",
  },
  {
    name: "in a block, a STRUCT, a METHOD and a FUNCTION",
    sets: ["default", "twincat"],
    libraries: {},
    program: `
TYPE T : STRUCT k : INT := 1; END_STRUCT; TT : ARRAY[0..1] OF T; S : STRUCT t : INT; v : TT := [2((k := 3))]; w : ARRAY[0..1] OF T := [(k := 4), (k := 5)]; END_STRUCT;
END_TYPE
FUNCTION_BLOCK F
VAR t : INT; v : TT := [2((k := 3))]; s : S; END_VAR
VAR_OUTPUT q : INT; END_VAR
METHOD M : INT
VAR t : INT; v : ARRAY[0..1] OF T := [2((k := 3))]; END_VAR
M := v[1].k;
END_METHOD
q := v[1].k*1000 + s.v[1].k*100+s.w[1].k*10+M();
END_FUNCTION_BLOCK
FUNCTION H : INT
VAR_INPUT t : INT; END_VAR
VAR v : ARRAY[0..1] OF T := [2((k := 3))]; END_VAR
H := v[1].k;
END_FUNCTION
PROGRAM Main
VAR f : F; r : INT; END_VAR
f(); r := f.q + H(1);
END_PROGRAM
`,
    results: ["r"],
    expected: "3356",
  },
  {
    name: "in a library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE T : STRUCT k : INT := 1; END_STRUCT; TT : ARRAY[0..1] OF T;
END_TYPE
FUNCTION_BLOCK F
VAR t : INT; v : TT := [2((k := 3))]; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := v[1].k;
END_FUNCTION_BLOCK
`,
    },
    program: `
FUNCTION_BLOCK G
VAR t : INT; tt : INT; v : TT := [2((k := 3))]; w : ARRAY[0..1] OF T := [2((k := 4))]; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := v[1].k*10 + w[1].k;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : F; g : G; r : INT; END_VAR
f(); g(); r := f.q*100+g.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "334",
  },
  {
    name: "lists in structure initializers",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE T : STRUCT k : INT := 1; END_STRUCT; U : STRUCT x : ARRAY[0..1] OF T; END_STRUCT;
END_TYPE
PROGRAM Main
VAR t, u : INT; v : ARRAY[0..1] OF U := [2((x := [2((k := 3))]))]; z : U := (x := [(k := 5), (k := 6)]); r : INT; END_VAR
r := v[1].x[1].k*10+z.x[1].k;
END_PROGRAM
`,
    results: ["r"],
    expected: "36",
  },
  {
    name: "a global and a VAR_TEMP",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE T : STRUCT k : INT := 1; END_STRUCT;
END_TYPE
VAR_GLOBAL g : ARRAY[0..1] OF T := [2((k := 3))]; END_VAR
PROGRAM Main
VAR_EXTERNAL g : ARRAY[0..1] OF T; END_VAR
VAR_TEMP t : INT; v : ARRAY[0..1] OF T := [2((k := 4))]; END_VAR
VAR r : INT; END_VAR
r := g[1].k*10+v[1].k;
END_PROGRAM
`,
    results: ["r"],
    expected: "34",
  },
  {
    name: "a FUNCTION_BLOCK's instances and inherited names",
    sets: ["default", "twincat"],
    libraries: {},
    program: `
TYPE T : STRUCT k : INT := 1; END_STRUCT; TT : ARRAY[0..1] OF T; R : ARRAY[0..1] OF TT;
END_TYPE
FUNCTION_BLOCK A
VAR t, tt, r, a2 : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK A2
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
VAR v : TT := [2((k := 3))]; w : R := [[(k := 4)], [(k := 5), (k := 6)]]; x : ARRAY[0..1] OF A2 := [2((i := 7))]; y : ARRAY[0..1, 0..1] OF T := [(k := 8), (k := 9)]; END_VAR
VAR_OUTPUT q : DINT; END_VAR
q := v[1].k*10000 + w[1][1].k*1000 + x[1].i*100 + y[0,1].k*10 + w[0][1].k;
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; r : DINT; END_VAR
b(); r := b.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "36791",
  },
];

/** Variables named like an enumeration that is named like a runtime name. */
const NAMED_AS_ENUMERATION: Case[] = [
  {
    name: "a block variable",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE Max : (Za, Zb);
END_TYPE
FUNCTION_BLOCK F
VAR_OUTPUT q : INT := 4; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR Max : F; r : INT; END_VAR
r := Max.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "4",
  },
  {
    name: "beside a library's enumeration",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE Max : (Za, Zb);
END_TYPE
`,
    },
    program: `
FUNCTION_BLOCK F
VAR_OUTPUT q : INT := 4; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR Max : F; r : INT; END_VAR
r := Max.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "4",
  },
  {
    name: "a STRUCT variable, input and member",
    sets: ["default", "twincat"],
    libraries: {},
    program: `
TYPE Max : (Za, Zb); S : STRUCT q : INT := 4; END_STRUCT;
END_TYPE
FUNCTION H : INT
VAR_INPUT Max : S; END_VAR
H := Max.q;
END_FUNCTION
FUNCTION_BLOCK F
VAR Max : S; END_VAR
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR_INPUT x : INT; END_VAR
M := Max.q;
END_METHOD
Max.q := Max.q + 1; o := Max.q;
END_FUNCTION_BLOCK
PROGRAM Main
VAR Max : S; f : F; r : INT; END_VAR
Max.q := 6; f(); r := H(Max)*100+f.o*10+f.M(1);
END_PROGRAM
`,
    results: ["r"],
    expected: "655",
  },
  {
    name: "in a library's body",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE Max : (Za, Zb); S : STRUCT q : INT := 4; END_STRUCT;
END_TYPE
FUNCTION H : INT
VAR Max : S; END_VAR
H := Max.q;
END_FUNCTION
`,
    },
    program: `
PROGRAM Main
VAR r : INT; END_VAR
r := H();
END_PROGRAM
`,
    results: ["r"],
    expected: "4",
  },
  {
    name: "the enumeration itself",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE Max : (Za, Zb);
END_TYPE
PROGRAM Main
VAR m : Max; r : INT; END_VAR
m := Max#Zb; r := TO_INT(m);
END_PROGRAM
`,
    results: ["r"],
    expected: "1",
  },
  {
    name: "an inherited variable",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE Max : (Za, Zb); S : STRUCT q : INT := 4; END_STRUCT;
END_TYPE
FUNCTION_BLOCK B
VAR Max : S; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR_OUTPUT o : INT; END_VAR
o := Max.q; Max.q := 9; o := o + Max.q;
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; r : INT; END_VAR
d(); r := d.o;
END_PROGRAM
`,
    results: ["r"],
    expected: "13",
  },
  {
    name: "a member named as a value",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE Max : (Za, Zb); S : STRUCT Za : INT := 4; Zb : BOOL := TRUE; END_STRUCT;
END_TYPE
PROGRAM Main
VAR Max : S; r : INT; END_VAR
Max.Za := Max.Za + 1; r := Max.Za; IF Max.Zb THEN r := r + 100; END_IF
END_PROGRAM
`,
    results: ["r"],
    expected: "105",
  },
  {
    name: "a value written with a dot",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
TYPE Len : (Ya, Yb);
END_TYPE
`,
    },
    program: `
TYPE Max : (Za, Zb);
END_TYPE
PROGRAM Main
VAR m : Max := Max.Zb; l : Len := Len.Yb; a : ARRAY[0..1] OF Max := [Max.Zb, Max.Za]; r : INT; END_VAR
r := TO_INT(m)*100 + TO_INT(l)*10 + TO_INT(a[0]); IF m = Max.Zb THEN r := r + 1000; END_IF CASE m OF Max.Zb: r := r + 2000; END_CASE m := Max.Za; l := Len.Ya; r := r + TO_INT(Max.Zb) + TO_INT(m);
END_PROGRAM
`,
    results: ["r"],
    expected: "3112",
  },
  {
    name: "an ARRAY and nested members",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE Max : (Za, Zb); I : STRUCT q : INT := 4; END_STRUCT; S : STRUCT i : I; a : ARRAY[0..1] OF INT := [2(3)]; END_STRUCT;
END_TYPE
PROGRAM Main
VAR Max : S; r : INT; END_VAR
r := Max.i.q*10 + Max.a[1]; Max.a[0] := 5; r := r + Max.a[0]*100;
END_PROGRAM
`,
    results: ["r"],
    expected: "543",
  },
  {
    name: "a global of a STRUCT",
    sets: ["default", "twincat"],
    libraries: {},
    program: `
TYPE Max : (Za, Zb); S : STRUCT q : INT := 4; END_STRUCT;
END_TYPE
VAR_GLOBAL GG : S; END_VAR
FUNCTION_BLOCK F
VAR_IN_OUT Max : S; END_VAR
Max.q := Max.q + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : F; r : INT; END_VAR
f(Max := GG); r := GG.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "5",
  },
  {
    name: "a variable of a library's block and its base",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
TYPE Max : (Za, Zb); S : STRUCT q : INT := 4; END_STRUCT;
END_TYPE
FUNCTION_BLOCK B
VAR_OUTPUT Max : S; END_VAR
Max.q := Max.q + 1;
END_FUNCTION_BLOCK
`,
    },
    program: `
FUNCTION_BLOCK D EXTENDS B
VAR_OUTPUT o : INT; END_VAR
o := Max.q * 2;
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; d : D; r : INT; END_VAR
b(); d(); r := d.o*10 + b.Max.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "85",
  },
];

const GROUPS: Array<[string, Case[]]> = [
  ["A constant of another library in a TYPE's default", LIBRARY_CONSTANTS],
  ["A TYPE's default where its constant's name is hidden", HIDDEN_CONSTANTS],
  ["A library's FUNCTION named like a standard one", STANDARD_NAMES],
  ["A TYPE's default holding lists", LISTS],
  ["A TYPE named like a runtime name in a second library", RENAMED_TYPES],
  ["A result or input of a renamed enumeration's alias", RESULTS],
  ["A list of structures in a STRUCT field", FIELD_LISTS],
  ["A list of structures beside a variable of their name", NAMED_AS_STRUCT],
  ["A variable named like a renamed enumeration", NAMED_AS_ENUMERATION],
];

function optionsOf(set: DialectSet): {
  features?: string[];
  dialect?: string;
} {
  if (set === "twincat") return { features: TWINCAT };
  return set === "iec-3" ? { dialect: "iec-3" } : {};
}

/** The archives of `libraries`, each built with those before it. */
function build(
  libraries: Record<string, string>,
  set: DialectSet,
): StlibArchive[] {
  const archives: StlibArchive[] = [];
  for (const [name, source] of Object.entries(libraries)) {
    const built = compileStlib([{ fileName: `${name}.st`, source }], {
      name,
      version: "1.0.0",
      namespace: name.toLowerCase(),
      ...(set === "twincat" ? { stNamespace: name } : {}),
      ...optionsOf(set),
      dependencies: [...archives],
    });
    expect(built.errors).toEqual([]);
    archives.push(
      loadStlibArchive(
        JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
      ),
    );
  }
  return archives;
}

describe.skipIf(!hasGpp)("Values of a library's declarations (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-libvalues-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe.each(
    GROUPS.map(([title, cases], group) => ({ title, cases, group })),
  )("$title", ({ cases, group }) => {
    it.each(
      cases.flatMap((c, i) =>
        c.sets.map((set) => ({ ...c, set, id: `g${group}c${i}${set}` })),
      ),
    )(
      "$name ($set)",
      ({ libraries, program, results, expected, set, id }) => {
        const r = compile(program, {
          ...optionsOf(set),
          headerFileName: "generated.hpp",
          libraries: build(libraries, set),
        });
        expect(r.errors.map((e) => e.message)).toEqual([]);
        const shown = results.map((v) => `+p.${v.toUpperCase()}.get()`);
        const out = compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode,
          cppCode: r.cppCode,
          testName: id.replace("-", ""),
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${shown.join(' << " " << ')};
}
`,
        });
        expect(out.trim()).toBe(expected);
      },
      180_000,
    );
  });
});
