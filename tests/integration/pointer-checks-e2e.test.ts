// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * E2E of pointers and references: bindings through an alias, stores through an
 * output pointer, addresses in integers, NULL and initial values.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const DEFAULT: CompileOptions = {};
const IEC3: CompileOptions = { dialect: "iec-3" };
const STRICT: CompileOptions = { strict: true };
const TWINCAT: CompileOptions = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};

interface Case {
  name: string;
  options: CompileOptions[];
  /** The value of MAIN's variable R after one cycle. */
  result: string;
  source: string;
}

const CASES: Case[] = [
  {
    name: "binds REF= through an alias of POINTER TO",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
PROGRAM Main
VAR p : LP; x : INT := 11; f : REFERENCE TO INT; r : INT; END_VAR
p := ADR(x); f REF= p^; r := f; f := 12; IF x <> 12 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "takes REF() of an alias pointer target",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
PROGRAM Main
VAR p : LP; x : INT := 11; f : REF_TO INT; r : INT; END_VAR
p := ADR(x); f := REF(p^); r := f^;
END_PROGRAM
`,
  },
  {
    name: "binds an initial value through an alias pointer",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
PROGRAM Main
VAR x : INT := 11; p : LP := ADR(x); f : REFERENCE TO INT := p^; r : INT; END_VAR
r := f;
END_PROGRAM
`,
  },
  {
    name: "passes an alias pointer target to REFERENCE TO inputs",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
FUNCTION F : INT VAR_INPUT i : REFERENCE TO INT; END_VAR F := i; END_FUNCTION
FUNCTION_BLOCK B VAR_INPUT i : REFERENCE TO INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := i; END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 11; p : LP; b : B; r : INT; END_VAR
p := ADR(x); b(i := p^); r := F(p^); IF b.o <> 11 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds through alias pointers in elements, members and aliases of aliases",
    options: [DEFAULT, TWINCAT],
    result: "33",
    source: `
TYPE LP : POINTER TO INT; S : STRUCT p : LP; END_STRUCT; L2 : LP; END_TYPE
PROGRAM Main
VAR x : INT := 11; a : ARRAY[0..1] OF LP; q : POINTER TO ARRAY[0..1] OF LP; s : S; l : L2; f : REFERENCE TO INT; r : INT; END_VAR
a[1] := ADR(x); f REF= a[1]^; r := f; q := ADR(a); f REF= q^[1]^; s.p := ADR(x); f REF= s.p^; r := r + f; l := ADR(x); f REF= l^; r := r + f;
END_PROGRAM
`,
  },
  {
    name: "binds through alias pointers of a METHOD and a PROPERTY",
    options: [DEFAULT, TWINCAT],
    result: "22",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
FUNCTION_BLOCK B
VAR pp : LP; END_VAR
METHOD PUBLIC M : INT VAR_INPUT i : LP; END_VAR VAR_IN_OUT io : LP; END_VAR VAR f : REFERENCE TO INT; END_VAR f REF= i^; M := f; f REF= io^; M := M + f; pp := i; END_METHOD
PROPERTY PUBLIC P : LP GET P := pp; END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 11; p : LP; b : B; f : REFERENCE TO INT; r : INT; END_VAR
p := ADR(x); r := b.M(i := p, io := p); f REF= b.P^; IF f <> 11 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds through pointers to alias pointers",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; PP : POINTER TO LP; END_TYPE
PROGRAM Main
VAR x : INT := 11; p : LP; q : POINTER TO LP; q2 : PP; f : REFERENCE TO INT; r : INT; END_VAR
p := ADR(x); q := ADR(p); q2 := ADR(p); f REF= q^^; r := f; f REF= q2^^; IF f <> 11 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds enumerations, strings, subranges and STRUCTs through alias pointers",
    options: [DEFAULT, TWINCAT],
    result: "3",
    source: `
TYPE E : (A, B, C); LE : POINTER TO E; LS : POINTER TO STRING; SR : INT(0..9); LR : POINTER TO SR; T : STRUCT v : INT; END_STRUCT; LT : POINTER TO T; END_TYPE
PROGRAM Main
VAR e : E := C; pe : LE; fe : REFERENCE TO E; s : STRING := 'abc'; ps : LS; fs : REFERENCE TO STRING; sr : SR := 4; pr : LR; fr : REFERENCE TO SR; t : T := (v := 5); pt : LT; ft : REFERENCE TO T; r : INT; END_VAR
pe := ADR(e); fe REF= pe^; ps := ADR(s); fs REF= ps^; pr := ADR(sr); fr REF= pr^; pt := ADR(t); ft REF= pt^;
IF fe = C AND fs = 'abc' AND fr = 4 AND ft.v = 5 THEN r := 3; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds through an alias of REF_TO",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : REF_TO INT; END_TYPE
PROGRAM Main
VAR p : LP; x : INT := 11; f : REFERENCE TO INT; g : REF_TO INT; r : INT; END_VAR
p := REF(x); f REF= p^; g := REF(p^); r := g^; IF f <> 11 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds an alias of INT through alias pointers",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE I2 : INT; LP : POINTER TO I2; LI : POINTER TO INT; END_TYPE
PROGRAM Main
VAR p : LP; q : LI; x : I2 := 11; y : INT := 11; f : REFERENCE TO I2; g : REFERENCE TO INT; r : INT; END_VAR
p := ADR(x); f REF= p^; r := f; q := ADR(y); g REF= q^; IF g <> 11 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds a REFERENCE TO an alias pointer",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
PROGRAM Main
VAR p : LP; q : POINTER TO LP; x : INT := 11; f : REFERENCE TO LP; r : INT; END_VAR
p := ADR(x); q := ADR(p); f REF= q^; r := f^;
END_PROGRAM
`,
  },
  {
    name: "passes an alias pointer target to an in-out",
    options: [DEFAULT, TWINCAT],
    result: "4",
    source: `
TYPE LP : POINTER TO REAL; END_TYPE
FUNCTION F : INT VAR_IN_OUT i : REAL; END_VAR i := i + 1.0; F := REAL_TO_INT(i); END_FUNCTION
PROGRAM Main
VAR p : LP; x : REAL := 3.0; r : INT; END_VAR
p := ADR(x); r := F(p^);
END_PROGRAM
`,
  },
  {
    name: "types a comparison with NULL as BOOL in conditions and logic functions",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "1",
    source: `
PROGRAM Main
VAR p : REF_TO INT; r : INT; b : BOOL; END_VAR
IF AND(p = NULL, TRUE) THEN r := 1; END_IF;
IF XOR(p = NULL, FALSE) THEN r := r * 1; ELSE r := 0; END_IF;
b := NOT (p <> NULL);
IF NOT b THEN r := 0; END_IF;
WHILE NOT (p = NULL) DO r := 0; EXIT; END_WHILE;
REPEAT UNTIL NOT (p <> NULL) END_REPEAT;
IF OR(p <> NULL, p <> NULL) OR NOT (NULL = p) THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "types a comparison of a POINTER TO with NULL as BOOL",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
PROGRAM Main
VAR p : POINTER TO INT; r : INT; END_VAR
IF NOT (p <> NULL) AND AND(p = NULL, TRUE) AND NULL <= p AND NOT (p > NULL) THEN r := 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "types a comparison of an interface with NULL as BOOL",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "1",
    source: `
INTERFACE I
METHOD M END_METHOD
END_INTERFACE
FUNCTION_BLOCK B IMPLEMENTS I
METHOD PUBLIC M END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR p : I; r : INT; END_VAR
IF NOT (p <> NULL) AND AND(p = NULL, TRUE) THEN r := 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "passes a comparison with NULL where a BOOL is taken",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "5",
    source: `
FUNCTION F : INT VAR_INPUT b : BOOL; END_VAR F := SEL(b, 1, 5); END_FUNCTION
PROGRAM Main
VAR p : REF_TO INT; r : INT; b : BOOL; w : BYTE; s : STRING; END_VAR
b := p = NULL;
r := F(p = NULL);
w := BOOL_TO_BYTE(p = NULL);
s := BOOL_TO_STRING(p <> NULL);
r := r + BOOL_TO_INT(p <> NULL);
IF NOT ((p = NULL) = TRUE AND (p <> NULL) = FALSE) THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "takes comparisons, bits and variables together in AND, OR and XOR",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "1",
    source: `
FUNCTION F : BOOL F := TRUE; END_FUNCTION
PROGRAM Main
VAR r : INT; b : BOOL := TRUE; w : WORD := 1; END_VAR
IF AND(r = 0, TRUE) AND AND(b, r = 0) AND AND(r = 0, TRUE, r < 5)
  AND AND(b AND b, (r < 5), b) AND XOR(NOT b, r < 5) AND OR(FALSE, NOT (r = 7))
  AND AND(F(), r = 0) AND AND(w.0, b) AND AND(r = 0, w.0) THEN r := 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores behind a REF_TO output",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "6",
    source: `
FUNCTION_BLOCK FB
VAR x : INT := 5; END_VAR
VAR_OUTPUT p : REF_TO INT; END_VAR
p := REF(x);
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r : INT; END_VAR
a(); a.p^ := 6; r := a.p^;
END_PROGRAM
`,
  },
  {
    name: "stores behind address outputs of every form",
    options: [DEFAULT, TWINCAT],
    result: "22",
    source: `
TYPE T : STRUCT v : INT; w : ARRAY[0..1] OF INT; END_STRUCT; U : STRUCT p : POINTER TO INT; END_STRUCT; LP : POINTER TO INT; END_TYPE
FUNCTION_BLOCK Inner
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR t : T; x : ARRAY[0..2] OF INT; n : Inner; END_VAR
VAR_OUTPUT p : POINTER TO INT; rt : REF_TO T; pn : POINTER TO Inner; ps : ARRAY[0..1] OF POINTER TO INT; u : U; l : LP; END_VAR
p := ADR(x[0]); rt := REF(t); pn := ADR(n); ps[1] := ADR(x[2]); u.p := ADR(x[0]); l := ADR(x[0]);
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; b : ARRAY[0..1] OF FB; pa : POINTER TO FB; r : INT; w : INT; END_VAR
a(); b[1]();
a.p^ := 1; a.p[1] := 2; a.ps[1]^ := 3; a.rt^.v := 4; a.rt^.w[1] := 5; a.pn^.i := 6;
r := a.p^ + a.p[1] + a.p[2] + a.rt^.v + a.rt^.w[1];
a.u.p^ := 7; IF a.p^ <> 7 THEN r := 0; END_IF;
a.u.p[1] := 8; IF a.p[1] <> 8 THEN r := 0; END_IF;
a.ps[1][0] := 9; IF a.p[2] <> 9 THEN r := 0; END_IF;
a.l[1] := 10; a.l^ := 11; IF a.p[1] <> 10 OR a.p^ <> 11 THEN r := 0; END_IF;
b[1].p^ := 1; pa := ADR(a); pa^.p^ := 7; r := r + a.p^;
END_PROGRAM
`,
  },
  {
    name: "stores behind an output of a member block",
    options: [TWINCAT],
    result: "9",
    source: `
FUNCTION_BLOCK FB
VAR x : INT := 5; END_VAR
VAR_OUTPUT p : POINTER TO INT; END_VAR
p := ADR(x);
END_FUNCTION_BLOCK
FUNCTION_BLOCK O
VAR_OUTPUT f : FB; o : INT; END_VAR
VAR g : FB; END_VAR
f(); g(); g.p^ := 4; THIS^.g.p^ := 5; o := g.p^;
END_FUNCTION_BLOCK
FUNCTION G : INT VAR_OUTPUT q : INT; END_VAR q := 4; G := 0; END_FUNCTION
PROGRAM Main
VAR a : O; r : INT; END_VAR
a(); a.f.p^ := 9; r := a.f.p^; G(q => a.f.p^); IF a.f.p^ <> 4 OR a.o <> 5 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores behind an output of a returned block",
    options: [TWINCAT],
    result: "6",
    source: `
FUNCTION_BLOCK FB
VAR x : INT := 5; END_VAR
VAR_OUTPUT p : REF_TO INT; END_VAR
METHOD PUBLIC Me : REFERENCE TO FB Me REF= THIS^; END_METHOD
p := REF(x);
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r : INT; END_VAR
a(); a.Me().p^ := 6; r := a.p^;
END_PROGRAM
`,
  },
  {
    name: "stores behind an output of a global block",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "6",
    source: `
FUNCTION_BLOCK FB
VAR x : INT := 5; END_VAR
VAR_OUTPUT p : REF_TO INT; END_VAR
p := REF(x);
END_FUNCTION_BLOCK
VAR_GLOBAL g : FB; END_VAR
FUNCTION_BLOCK H METHOD PUBLIC M g(); g.p^ := 6; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR h : H; r : INT; END_VAR
h.M(); r := g.p^;
END_PROGRAM
`,
  },
  {
    name: "offsets an address by integers, bit strings, enumerations and differences",
    options: [DEFAULT, TWINCAT, STRICT],
    result: "3",
    source: `
TYPE E1 : (A1, B1); SR : INT(0..9); END_TYPE
PROGRAM Main
VAR a : ARRAY[0..9] OF INT := [0, 1, 2, 3, 4, 5]; p, q : POINTER TO INT; x : INT := 2; w : DWORD := 2; sr : SR := 2; d : LINT; rl : REAL := 2.0; l : LREAL; r : INT; END_VAR
q := ADR(a[0]);
p := q + x + w - sr;
p := p + REAL_TO_INT(rl) + (x * 2) - (p - p) - 4;
d := 2 + p - q;
l := (p - q) + 1.5;
IF d = 6 AND l > 5.4 AND l < 5.6 THEN r := p^ + 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "indexes arrays behind addresses",
    options: [DEFAULT, TWINCAT],
    result: "21",
    source: `
TYPE A2 : ARRAY[0..1, 0..1] OF INT; AA : ARRAY[0..1] OF ARRAY[0..2] OF INT; LP : POINTER TO A2; S : STRUCT p : LP; aa : AA; END_STRUCT; END_TYPE
PROGRAM Main
VAR a : A2 := [1,2,3,4]; aa : AA; p : LP; q : POINTER TO AA; s : S; ps : POINTER TO S; pi : POINTER TO INT; pe : POINTER TO POINTER TO INT; arr : ARRAY[0..1] OF POINTER TO A2; r : INT; END_VAR
p := ADR(a); q := ADR(aa); s.p := p; ps := ADR(s); pi := ADR(a); pe := ADR(pi); arr[1] := p;
q^[1][2] := 5; ps^.aa[1][2] := 6;
r := p^[1,1] + s.p^[1,0] + ps^.p^[0,1] + pi[1] + pe^[2] + arr[1]^[0,0] + ps^.aa[1][2];
END_PROGRAM
`,
  },
  {
    name: "indexes an ARRAY of two dimensions behind p[0]",
    options: [DEFAULT, TWINCAT],
    result: "9",
    source: `
TYPE A2 : ARRAY[0..1, 0..1] OF INT; LP : POINTER TO A2; S : STRUCT p : LP; q : POINTER TO A2; END_STRUCT; END_TYPE
PROGRAM Main
VAR a : A2 := [1,2,3,4]; p : LP; q : POINTER TO A2; s : S; e : ARRAY[0..1] OF LP; r : INT; END_VAR
p := ADR(a); q := p; s.p := p; s.q := p; e[1] := p; r := p[0][0,1] + q[0][0,1] + s.p[0][0,0] + s.q[0][0,0] + e[1][0][1,0];
END_PROGRAM
`,
  },
  {
    name: "indexes strings, in-outs and references beside addresses",
    options: [DEFAULT, TWINCAT],
    result: "5",
    source: `
FUNCTION F : INT VAR_IN_OUT a : ARRAY[*] OF INT; b : ARRAY[*, *] OF INT; END_VAR VAR p : REFERENCE TO INT; END_VAR F := a[1] + b[1,0]; END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..1] OF INT := [1,2]; b : ARRAY[0..1,0..1] OF INT := [1,2,3,4]; f : REFERENCE TO ARRAY[0..1,0..1] OF INT; ps : POINTER TO STRING; s : STRING := 'abc'; r : INT; END_VAR
f REF= b; r := F(a, f); ps := ADR(s); IF ps^[1] = 0 THEN r := 1; END_IF; IF f[1,1] <> 4 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "indexes an inline ARRAY of two dimensions behind p[0]",
    options: [DEFAULT, TWINCAT],
    result: "5",
    source: `
PROGRAM Main
VAR a : ARRAY[0..1, 0..1] OF INT := [1,2,3,4]; p : POINTER TO ARRAY[0..1, 0..1] OF INT; q : ARRAY[0..1] OF POINTER TO ARRAY[0..1, 0..1] OF INT; r : INT; END_VAR
p := ADR(a); q[1] := p; r := p[0][0,1] + q[1][0][1,0];
END_PROGRAM
`,
  },
  {
    name: "stores a pointer behind a POINTER TO LWORD",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
PROGRAM Main
VAR p : POINTER TO INT; q : POINTER TO LWORD; w : LWORD; x : INT; r : INT; END_VAR
p := ADR(x); q := ADR(w); q^ := p; IF w = p THEN r := 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores ADR behind a POINTER TO LWORD",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
PROGRAM Main
VAR p : POINTER TO INT; q : POINTER TO LWORD; w : LWORD; x : INT; r : INT; END_VAR
p := ADR(x); q := ADR(w); q^ := ADR(x); IF w = p THEN r := 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores a dereferenced pointer behind a POINTER TO LWORD",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
PROGRAM Main
VAR p : POINTER TO INT; pp : POINTER TO POINTER TO INT; q : POINTER TO LWORD; w : LWORD; x : INT; r : INT; END_VAR
p := ADR(x); pp := ADR(p); q := ADR(w); q^ := pp^; IF w = p THEN r := 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores a pointer behind a POINTER TO ULINT",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
PROGRAM Main
VAR p : POINTER TO INT; q : POINTER TO ULINT; w : ULINT; x : INT; r : INT; END_VAR
p := ADR(x); q := ADR(w); q^ := p; IF w = p THEN r := 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores a pointer behind a POINTER TO LINT",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
PROGRAM Main
VAR p : POINTER TO INT; q : POINTER TO LINT; w : LINT; x : INT; r : INT; END_VAR
p := ADR(x); q := ADR(w); q^ := p; IF w = p THEN r := 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores an address behind a POINTER TO __XWORD",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
PROGRAM Main
VAR p : POINTER TO INT; q : POINTER TO __XWORD; w : __XWORD; x : INT; r : INT; END_VAR
p := ADR(x); q := ADR(w); q^ := p; IF w = p THEN r := 1; END_IF; w := 0; q^ := ADR(x) + 0; IF w <> p THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores a moved and a selected pointer behind a POINTER TO LWORD",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
PROGRAM Main
VAR p : POINTER TO INT; q : POINTER TO LWORD; w : LWORD; x : INT; r : INT; END_VAR
p := ADR(x); q := ADR(w); q^ := p + 2; IF w = p + 2 THEN r := 1; END_IF; q^ := SEL(TRUE, p, p); IF w <> p THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores a REF_TO behind a POINTER TO LWORD",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
PROGRAM Main
VAR p : REF_TO INT; q : POINTER TO LWORD; w : LWORD; x : INT; r : INT; END_VAR
p := REF(x); q := ADR(w); q^ := p; IF w = p THEN r := 1; END_IF; q^ := REF(x);
END_PROGRAM
`,
  },
  {
    name: "stores a pointer behind aliases of 64-bit pointers",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
TYPE LW : LWORD; PL : POINTER TO LWORD; PLL : POINTER TO LW; END_TYPE
PROGRAM Main
VAR p : POINTER TO INT; q : PL; qq : PLL; w : LWORD; ww : LW; x : INT; r : INT; END_VAR
p := ADR(x); q := ADR(w); q^ := p; qq := ADR(ww); qq^ := p; IF w = p AND ww = p THEN r := 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores a pointer behind members and elements",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
TYPE S : STRUCT q : POINTER TO LWORD; END_STRUCT; END_TYPE
PROGRAM Main
VAR p : POINTER TO INT; s : S; a : ARRAY[0..1] OF POINTER TO LWORD; w,w2,w3 : LWORD; pq : POINTER TO POINTER TO LWORD; x : INT; r : INT; END_VAR
p := ADR(x); s.q := ADR(w); a[1] := ADR(w2); s.q^ := p; a[1]^ := p; pq := ADR(s.q); IF w = p AND w2 = p THEN r := 1; END_IF; w := 0; pq^^ := p; IF w <> p THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores a returned pointer behind a POINTER TO LWORD",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
FUNCTION F : POINTER TO INT VAR_IN_OUT x : INT; END_VAR F := ADR(x); END_FUNCTION
FUNCTION G : INT VAR_INPUT q : POINTER TO LWORD; p : POINTER TO INT; END_VAR q^ := p; END_FUNCTION
PROGRAM Main
VAR p : POINTER TO INT; q : POINTER TO LWORD; w : LWORD; x : INT; r : INT; END_VAR
p := ADR(x); q := ADR(w); q^ := F(x); IF w = p THEN r := 1; END_IF; w := 0; G(q, p); IF w <> p THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores THIS behind a POINTER TO LWORD",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
FUNCTION_BLOCK B VAR_INPUT q : POINTER TO LWORD; END_VAR q^ := THIS; END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; w : LWORD; r : INT; END_VAR
b(q := ADR(w)); IF w = ADR(b) THEN r := 1; END_IF;
END_PROGRAM
`,
  },
  {
    name: "stores a difference of addresses behind a POINTER TO LINT",
    options: [DEFAULT, TWINCAT],
    result: "4",
    source: `
PROGRAM Main
VAR p,p2 : POINTER TO INT; q : POINTER TO LINT; w : LINT; x : INT; r : INT; END_VAR
p := ADR(x); p2 := p + 4; q := ADR(w); q^ := p2 - p; r := LINT_TO_INT(w);
END_PROGRAM
`,
  },
  {
    name: "copies 64-bit integers behind a POINTER TO LWORD",
    options: [DEFAULT, TWINCAT],
    result: "4",
    source: `
PROGRAM Main
VAR q : POINTER TO LWORD; w : LWORD; x : LWORD := 4; r : INT; q2 : POINTER TO LWORD; END_VAR
q := ADR(w); q2 := ADR(x); q^ := q2^; r := LWORD_TO_INT(w); q^ := x; q^ := 4; q^ := q^ + 0; q^ := SIZEOF(x) * 0 + x;
END_PROGRAM
`,
  },
  {
    name: "stores the pointer of a METHOD and a PROPERTY behind a POINTER TO LWORD",
    options: [DEFAULT, TWINCAT],
    result: "1",
    source: `
FUNCTION_BLOCK B VAR x : INT; END_VAR
METHOD PUBLIC M : POINTER TO INT M := ADR(x); END_METHOD
PROPERTY PUBLIC P : POINTER TO INT GET P := ADR(x); END_GET END_PROPERTY
METHOD PUBLIC S VAR_INPUT q : POINTER TO LWORD; END_VAR q^ := M(); q^ := P; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; q : POINTER TO LWORD; w : LWORD; r : INT; END_VAR
q := ADR(w); q^ := b.M(); IF w = b.P THEN r := 1; END_IF; w := 0; q^ := b.P; IF w <> b.P THEN r := 0; END_IF; w := 0; b.S(q); IF w <> b.P THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "selects a REF_TO beside NULL",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "7",
    source: `
PROGRAM Main
VAR p,q : REF_TO INT; x : INT := 7; r : INT; g : BOOL; END_VAR
p := REF(x); q := SEL(g, p, NULL); r := q^; q := SEL(TRUE, p, NULL); IF q <> NULL THEN r := 0; END_IF;
q := SEL(g, NULL, p); IF q <> NULL THEN r := 0; END_IF; q := SEL(TRUE, NULL, p); IF q <> p THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "takes NULL among the inputs of MUX",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "7",
    source: `
PROGRAM Main
VAR p,q : REF_TO INT; x : INT := 7; r : INT; k : INT := 1; END_VAR
p := REF(x); q := MUX(k, NULL, p); r := q^; q := MUX(0, NULL, p); IF q <> NULL THEN r := 0; END_IF; q := MUX(2, p, p, NULL); IF q <> NULL THEN r := 0; END_IF; q := MUX(2, NULL, NULL, p); IF q <> p THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "selects by named inputs",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "7",
    source: `
PROGRAM Main
VAR p,q : REF_TO INT; x : INT := 7; r : INT; g : BOOL; END_VAR
p := REF(x); q := SEL(G := g, IN0 := p, IN1 := NULL); r := q^; q := SEL(G := NOT g, IN0 := NULL, IN1 := REF(x)); IF q <> p THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "nests selections with NULL",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "7",
    source: `
PROGRAM Main
VAR p,q : REF_TO INT; x : INT := 7; r : INT; g : BOOL; END_VAR
p := REF(x); q := SEL(g, SEL(g, p, NULL), NULL); r := q^; q := SEL(g, (NULL), SEL(g, NULL, p)); IF q <> NULL THEN r := 0; END_IF; IF SEL(g, p, NULL) = NULL THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "selects REF, a returned REF_TO and passes the selection",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "7",
    source: `
FUNCTION F : REF_TO INT VAR_IN_OUT x : INT; END_VAR F := REF(x); END_FUNCTION
FUNCTION G : INT VAR_INPUT p : REF_TO INT; END_VAR IF p = NULL THEN G := 0; ELSE G := p^; END_IF; END_FUNCTION
PROGRAM Main
VAR q : REF_TO INT; x : INT := 7; r : INT; g : BOOL; END_VAR
q := SEL(g, REF(x), NULL); r := q^; q := SEL(g, F(x), NULL); IF q^ <> 7 THEN r := 0; END_IF; IF G(SEL(g, q, NULL)) <> 7 THEN r := 0; END_IF; IF G(SEL(NOT g, q, NULL)) <> 0 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "selects references to every kind of type beside NULL",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "7",
    source: `
TYPE S : STRUCT a : INT; p : REF_TO INT; END_STRUCT; E : (A, B); A2 : ARRAY[0..1] OF INT; LP : REF_TO INT; SR : INT(0..9); END_TYPE
FUNCTION_BLOCK FB VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S; ps : REF_TO S; e : E; pe : REF_TO E; a : A2; pa : REF_TO A2; l : LP; f : FB; pf : REF_TO FB; st : STRING; pst : REF_TO STRING; sr : SR; psr : REF_TO SR; ae : ARRAY[0..1] OF REF_TO INT; pl : REF_TO LREAL; pp : REF_TO REF_TO INT; x : INT := 7; r : INT; g : BOOL; END_VAR
ps := SEL(g, REF(s), NULL); pe := SEL(g, REF(e), NULL); pe := SEL(g, pe, NULL); pa := SEL(g, REF(a), NULL); pa := SEL(g, pa, NULL); ps := SEL(g, ps, NULL);
l := SEL(g, REF(x), NULL); l := SEL(g, l, NULL); pf := SEL(g, REF(f), NULL); pf := SEL(g, pf, NULL); pst := SEL(g, REF(st), NULL); pst := SEL(g, pst, NULL); psr := SEL(g, REF(sr), NULL); psr := SEL(g, psr, NULL);
ae[1] := l; ae[0] := SEL(g, ae[1], NULL); s.p := SEL(g, ae[0], NULL); s.p := SEL(g, s.p, NULL); l := SEL(g, ps^.p, NULL); pp := SEL(g, REF(l), NULL); pp := SEL(g, pp, NULL); l := SEL(g, pp^, NULL);
r := l^;
END_PROGRAM
`,
  },
  {
    name: "binds a REF_TO in its declaration in a PROGRAM",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "7",
    source: `
PROGRAM Main
VAR x : INT := 7; p : REF_TO INT := REF(x); r : INT; END_VAR
r := p^; p^ := 8; IF x <> 8 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds a REF_TO in its declaration in a block, its arrays and copies",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "7",
    source: `
FUNCTION_BLOCK FB
VAR_INPUT a : INT; END_VAR
VAR x : INT := 7; p : REF_TO INT := REF(x); END_VAR
VAR_OUTPUT o : INT; END_VAR
x := x + a; o := p^;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; g : ARRAY[0..1] OF FB; h : FB; r : INT; END_VAR
f(a := 1); g[1](a := 2); h := f; h(a := 10); f(a := 0);
r := 7; IF f.o <> 8 OR g[1].o <> 9 OR h.o <> 18 THEN r := f.o * 100 + g[1].o * 10 + h.o; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds a REF_TO in its declaration in a FUNCTION and a METHOD",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "28",
    source: `
FUNCTION F : INT
VAR_INPUT i : INT; END_VAR
VAR x : INT := 7; p : REF_TO INT := REF(x); q : REF_TO INT := REF(i); n : REF_TO INT := NULL; END_VAR
F := p^ + q^; IF n <> NULL THEN F := 0; END_IF; p^ := 100;
END_FUNCTION
FUNCTION_BLOCK FB
VAR k : INT := 3; END_VAR
METHOD PUBLIC M : INT
VAR x : INT := 7; p : REF_TO INT := REF(x); q : REF_TO INT := REF(k); END_VAR
VAR_TEMP t : REF_TO INT := REF(k); END_VAR
M := p^ + q^ + t^; q^ := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f1 : FB; r : INT; END_VAR
r := F(1); r := F(1) + f1.M() + 7;
END_PROGRAM
`,
  },
  {
    name: "binds a REF_TO in its declaration to every kind of type",
    options: [DEFAULT, TWINCAT],
    result: "7",
    source: `
TYPE S : STRUCT a : INT := 2; b : ARRAY[0..1] OF INT := [3, 4]; END_STRUCT; E : (A, B); A2 : ARRAY[0..1] OF INT; LP : REF_TO INT; SR : INT(0..9); END_TYPE
FUNCTION_BLOCK N VAR_INPUT i : INT := 5; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S; ps : REF_TO S := REF(s); pm : REF_TO INT := REF(s.b[1]); e : E := B; pe : REF_TO E := REF(e); a : A2 := [1, 2]; pa : REF_TO A2 := REF(a); pel : REF_TO INT := REF(a[1]); l : LP := REF(s.a); n : N; pn : REF_TO N := REF(n); st : STRING := 'abc'; pst : REF_TO STRING := REF(st); sr : SR := 4; psr : REF_TO SR := REF(sr); pp : REF_TO REF_TO INT := REF(pel); rl : LREAL := 1.5; prl : REF_TO LREAL := REF(rl); r : INT; END_VAR
IF ps^.a = 2 AND pm^ = 4 AND pe^ = B AND pa^[1] = 2 AND pel^ = 2 AND l^ = 2 AND pn^.i = 5 AND pst^ = 'abc' AND psr^ = 4 AND pp^^ = 2 AND prl^ = 1.5 THEN r := 7; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds a REF_TO in its declaration to a global",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "9",
    source: `
VAR_GLOBAL g : INT := 9; END_VAR
FUNCTION_BLOCK FB VAR_EXTERNAL g : INT; END_VAR VAR p : REF_TO INT := REF(g); END_VAR VAR_OUTPUT o : REF_TO INT := REF(g); END_VAR VAR_INPUT i : REF_TO INT := REF(g); END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : INT; END_VAR
VAR p : REF_TO INT := REF(g); f : FB; r : INT; END_VAR
r := p^; IF f.o^ <> 9 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds several REF_TO in one declaration",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "3",
    source: `
PROGRAM Main
VAR x : INT := 3; p, q : REF_TO INT := REF(x); r : INT; END_VAR
IF p = q THEN r := q^; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds a REF_TO in its declaration to an inherited variable",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "3",
    source: `
FUNCTION_BLOCK B VAR x : INT := 3; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B VAR p : REF_TO INT := REF(x); END_VAR VAR_OUTPUT o : INT; END_VAR o := p^; END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; r : INT; END_VAR
d(); r := d.o;
END_PROGRAM
`,
  },
  {
    name: "binds a constant REF_TO",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "3",
    source: `
PROGRAM Main
VAR x : INT := 3; END_VAR
VAR CONSTANT p : REF_TO INT := REF(x); END_VAR
VAR r : INT; END_VAR
r := p^;
END_PROGRAM
`,
  },
  {
    name: "binds a VAR_TEMP REF_TO in its declaration",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "3",
    source: `
PROGRAM Main
VAR x : INT := 3; r : INT; END_VAR
VAR_TEMP p : REF_TO INT := REF(x); END_VAR
r := p^;
END_PROGRAM
`,
  },
  {
    name: "binds a VAR_STAT and a VAR_INST REF_TO in its declaration",
    options: [TWINCAT],
    result: "3",
    source: `
FUNCTION_BLOCK FB
VAR_STAT x : INT := 3; p : REF_TO INT := REF(x); END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT VAR_INST y : INT := 2; q : REF_TO INT := REF(y); END_VAR M := q^; END_METHOD
o := p^;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; r : INT; END_VAR
f(); r := f.o; IF f.M() <> 2 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds an ARRAY OF REF_TO in its declaration, also in a copy",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "4",
    source: `
FUNCTION_BLOCK FB
VAR a : ARRAY[0..1] OF INT := [3, 4]; p : ARRAY[0..1] OF REF_TO INT := [REF(a[0]), REF(a[1])]; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := p[1]^;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f, h : FB; r : INT; END_VAR
f(); h := f; h(); r := h.o;
END_PROGRAM
`,
  },
  {
    name: "binds a REF_TO in its declaration in a PROPERTY",
    options: [DEFAULT, TWINCAT],
    result: "5",
    source: `
FUNCTION_BLOCK FB
VAR x : INT := 5; END_VAR
PROPERTY PUBLIC P : INT
GET
VAR q : REF_TO INT := REF(x); END_VAR
P := q^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; r : INT; END_VAR
r := f.P;
END_PROGRAM
`,
  },
  {
    name: "binds a REF_TO in its declaration to a member block",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "5",
    source: `
FUNCTION_BLOCK N VAR_OUTPUT i : INT := 5; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR n : N; p : REF_TO N := REF(n); q : REF_TO INT := REF(n.i); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := p^.i + q^ - 5;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; r : INT; END_VAR
f(); r := f.o;
END_PROGRAM
`,
  },
  {
    name: "starts a REF_TO as NULL",
    options: [DEFAULT, IEC3, TWINCAT],
    result: "1",
    source: `
TYPE LP : REF_TO INT; END_TYPE
FUNCTION F : INT VAR q : REF_TO INT := NULL; l : LP := NULL; END_VAR IF q = NULL AND l = NULL THEN F := 1; END_IF; END_FUNCTION
PROGRAM Main
VAR p : REF_TO INT := NULL; l : LP := NULL; r : INT; END_VAR
IF p = NULL AND l = NULL THEN r := F(); END_IF;
END_PROGRAM
`,
  },
];

describe.skipIf(!hasGpp)("pointers and references", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-pointer-checks-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(CASES)("$name", ({ options, result, source }) => {
    const built = new Set<string>();
    for (const [i, option] of options.entries()) {
      const compiled = compile(source, option);
      expect(compiled.errors).toEqual([]);
      const code = compiled.headerCode! + compiled.cppCode!;
      if (built.has(code)) continue;
      built.add(code);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: compiled.headerCode!,
        cppCode: compiled.cppCode!,
        testName: `pointer_check_${CASES.findIndex((c) => c.source === source)}_${i}`,
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN prog;
    prog.run();
    std::cout << static_cast<int>(prog.R) << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe(result);
    }
  });

  it("stores behind an output's address and binds alias pointer targets in a test file", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `
TYPE LP : POINTER TO INT; U : STRUCT p : LP; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR x : ARRAY[0..1] OF INT; END_VAR
VAR_OUTPUT p : POINTER TO INT; u : U; ps : ARRAY[0..1] OF POINTER TO INT; END_VAR
p := ADR(x);
u.p := p;
ps[1] := p;
END_FUNCTION_BLOCK
`,
      testST: `
TEST 'outputs'
VAR b : FB; f : REFERENCE TO INT; END_VAR
b();
b.p^ := 7;
ASSERT_EQ(b.p[0], 7);
b.p[1] := 8;
b.u.p[1] := 9;
ASSERT_EQ(b.p[1], 9);
b.ps[1][1] := 4;
b.ps[1]^ := 5;
ASSERT_EQ(b.p^ + b.p[1], 9);
f REF= b.u.p^;
f := 3;
ASSERT_EQ(b.p^, 3);
END_TEST
`,
      passSourceAst: true,
    });
    expect(stdout).toContain("1 passed, 0 failed");
    expect(exitCode).toBe(0);
  });
});
