// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * NULL as an integer, variables named like types, string references of other lengths, and init values that call FUNCTIONs.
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

interface Case {
  name: string;
  libraries: Record<string, string>;
  program: string;
  expected: string;
}

const CASES: Case[] = [
  {
    name: "stores NULL in an LWORD",
    libraries: {},
    program: `TYPE E_Q : (qa, qb); END_TYPE
TYPE ST_Q : STRUCT k : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : LWORD; END_VAR
x := NULL; r[0] := 1;
END_PROGRAM
`,
    expected: "1",
  },
  {
    name: "starts a REAL at NULL",
    libraries: {},
    program: `TYPE E_Q : (qa, qb); END_TYPE
TYPE ST_Q : STRUCT k : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : REAL := NULL; END_VAR
r[0] := 1;
END_PROGRAM
`,
    expected: "1",
  },
  {
    name: "compares an INT with NULL",
    libraries: {},
    program: `TYPE E_Q : (qa, qb); END_TYPE
TYPE ST_Q : STRUCT k : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : INT; END_VAR
IF x = NULL THEN r[0] := 1; END_IF
END_PROGRAM
`,
    expected: "1",
  },
  {
    name: "stores NULL in a PVOID",
    libraries: {},
    program: `TYPE E_Q : (qa, qb); END_TYPE
TYPE ST_Q : STRUCT k : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : PVOID; END_VAR
x := NULL; r[0] := 1;
END_PROGRAM
`,
    expected: "1",
  },
  {
    name: "passes the string a pointer points to",
    libraries: {},
    program: `FUNCTION FL : INT
VAR_INPUT q : REFERENCE TO STRING(80); END_VAR
FL := LEN(q);
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s5 : STRING(5) := 'abc'; p : POINTER TO STRING(5); END_VAR
p := ADR(s5); r[0] := FL(p^);
END_PROGRAM
`,
    expected: "3",
  },
  {
    name: "passes a string of the reference's length",
    libraries: {},
    program: `FUNCTION FL : INT
VAR_INPUT q : REFERENCE TO STRING(80); END_VAR
FL := LEN(q);
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s5 : STRING(5) := 'abc'; p : POINTER TO STRING(5); q : REFERENCE TO STRING(80); END_VAR
p := ADR(s5); q REF= p^; r[0] := LEN(q);
END_PROGRAM
`,
    expected: "3",
  },
  {
    name: "binds references to strings of other lengths",
    libraries: {},
    program: `FUNCTION FL : INT
VAR_INPUT q : REFERENCE TO STRING(80); END_VAR
FL := LEN(q);
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; s5 : STRING(5) := 'abc'; p : REFERENCE TO STRING(5); f : ARRAY[0..1] OF STRING(3) := ['a','bc']; END_VAR
p REF= s5; r[0] := FL(p); r[1] := FL(f[1]);
END_PROGRAM
`,
    expected: "3 2",
  },
  {
    name: "passes it to a block's input",
    libraries: {},
    program: `FUNCTION_BLOCK FS
VAR_INPUT q : REFERENCE TO STRING(80); END_VAR
VAR_OUTPUT n : INT; END_VAR
n := LEN(q);
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; s5 : STRING(5) := 'abc'; f : FS; p : POINTER TO STRING(5); END_VAR
p := ADR(s5); f(q := p^); r[0] := f.n;
END_PROGRAM
`,
    expected: "3",
  },
  {
    name: "refreshes the copy of a literal at every call",
    libraries: {},
    program: `FUNCTION_BLOCK FB
VAR_INPUT q : REFERENCE TO STRING; END_VAR
VAR k : INT; END_VAR
k := LEN(q);
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; a, b : FB; END_VAR
a(q := 'abc'); b(q := 'z'); a(); b(); r[0] := a.k; r[1] := b.k; IF a.q = 'abc' THEN r[2] := 1; END_IF a.q := 'zz'; r[3] := LEN(b.q);
END_PROGRAM
`,
    expected: "3 1 1 1",
  },
  {
    name: "writes into the copy of a literal",
    libraries: {},
    program: `FUNCTION G : INT
VAR_INPUT t : REFERENCE TO STRING; END_VAR
G := LEN(t);
t := CONCAT(t, 'x');
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; i : INT; END_VAR
FOR i := 0 TO 2 DO r[i] := G('abc'); END_FOR
END_PROGRAM
`,
    expected: "3 3 3",
  },
  {
    name: "stores an output in a PROPERTY inside an index",
    libraries: {},
    program: `VAR_GLOBAL gn : INT; END_VAR
FUNCTION NO : INT
VAR_OUTPUT o : INT; END_VAR
gn := gn + 1; o := 55; NO := gn;
END_FUNCTION
FUNCTION Nx : INT
gn := gn + 1; Nx := gn;
END_FUNCTION
FUNCTION_BLOCK PB
VAR v : INT; END_VAR
PROPERTY PV : INT
GET
PV := v;
END_GET
SET
v := PV;
END_SET
END_PROPERTY
METHOD MO : INT
VAR_OUTPUT o : INT; END_VAR
o := 55; MO := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; a : INT; c : ARRAY[0..5] OF BOOL; q : DINT; p : PB; END_VAR
c[NO(o => p.PV)] S= TRUE; r[0] := gn; r[1] := SEL(c[1],0,1); r[2] := p.PV;
END_PROGRAM
`,
    expected: "1 1 55",
  },
  {
    name: "converts a returned reference",
    libraries: {},
    program: `FUNCTION_BLOCK RF
VAR v : INT := 3; s : STRING(10) := 'abc'; END_VAR
METHOD GI : REFERENCE TO INT
GI REF= v;
END_METHOD
METHOD GS : REFERENCE TO STRING(10)
GS REF= s;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : RF; s : STRING; b : BOOL; d : LREAL; re : REFERENCE TO INT; END_VAR
s := INT_TO_STRING(f.GI()); r[0] := LEN(s);
END_PROGRAM
`,
    expected: "1",
  },
  {
    name: "runs FB_init lists with calls",
    libraries: {},
    program: `FUNCTION_BLOCK FA
VAR a : INT; b : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; ia : INT; ib : INT; END_VAR
a := ia; b := ib;
END_METHOD
METHOD S : INT
S := a * 10 + b;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION G : INT
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
G := i; o := 3;
END_FUNCTION
FUNCTION GI : INT
VAR_IN_OUT i : INT; END_VAR
i := i + 1; GI := i;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; k : INT := 1; v : ARRAY[0..2] OF FA[(G(1), G(2)), (G(G(3)), 4), (GI(k), k)]; END_VAR
r[0] := v[0].S(); r[1] := v[1].S(); r[2] := v[2].S();
END_PROGRAM
`,
    expected: "12 34 22",
  },
  {
    name: "reads keyword names in CASE labels",
    libraries: {},
    program: `TYPE E : (Aa, Type, Method, Bb) ; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; e1 : E := E.Type;  END_VAR
CASE e1 OF Aa, Type: r[0] := 5; Method: r[0] := 6; END_CASE CASE e1 OF Type, Method: r[1] := 5; END_CASE e1 := Method; IF e1 = Method AND Type <> e1 THEN r[2] := 1; END_IF
END_PROGRAM
`,
    expected: "5 5 1",
  },
  {
    name: "declares a variable Null",
    libraries: {},
    program: `FUNCTION_BLOCK F
VAR PUBLIC NON_RETAIN x : INT := 3; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f1 : F; END_VAR
r[0] := f1.x;
END_PROGRAM
`,
    expected: "3",
  },
  {
    name: "keeps a METHOD's variable Null to itself",
    libraries: {},
    program: `FUNCTION_BLOCK F
VAR p : REF_TO INT; x : INT; END_VAR
METHOD A : INT
VAR_INPUT Null : INT; END_VAR
A := Null; p := REF(x);
END_METHOD
METHOD B : INT
p := NULL;
IF p = NULL THEN B := 1; END_IF
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f1 : F; END_VAR
r[0] := f1.A(3); r[1] := f1.B();
END_PROGRAM
`,
    expected: "3 1",
  },
  {
    name: "starts a VAR_INST variable at a call's result",
    libraries: {},
    program: `FUNCTION FF : INT
VAR_INPUT a : INT; END_VAR
FF := a * 2;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD M : INT
VAR_INST c : INT := FF(4); END_VAR
c := c + 1; M := c;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FB; END_VAR
r[0] := f.M(); r[1] := f.M();
END_PROGRAM
`,
    expected: "9 10",
  },
  {
    name: "reads addresses from an ARRAY OF PVOID",
    libraries: {},
    program: `FUNCTION FP : INT
VAR_INPUT p : POINTER TO INT; END_VAR
FP := p^;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; a : ARRAY[0..1] OF PVOID; v : INT := 6; q : POINTER TO INT; w : PVOID; k : LWORD; END_VAR
a[1] := ADR(v); w := a[1]; r[0] := FP(w); r[1] := FP(a[1]); q := a[1]; r[2] := q^;
END_PROGRAM
`,
    expected: "6 6 6",
  },
  {
    name: "reads a STRUCT member of a variable named like an enumeration",
    libraries: {
      LA: `TYPE Mode : (Run := 5, Stop := 6); END_TYPE
TYPE ST_M : STRUCT Run : INT := 70; other : INT := 80; END_STRUCT END_TYPE
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; Mode : ST_M; i : INT; END_VAR
i := Mode.Run; r[0] := i;
END_PROGRAM
`,
    expected: "70",
  },
  {
    name: "takes NULL as a pointer result",
    libraries: {},
    program: `FUNCTION GP : POINTER TO INT
GP := NULL;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD MA : POINTER TO BOOL
MA := NULL;
IF MA <> NULL THEN MA := NULL; END_IF
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FB; END_VAR
IF GP() = 0 THEN r[0] := 1; END_IF IF f.MA() = 0 THEN r[1] := 1; END_IF
END_PROGRAM
`,
    expected: "1 1",
  },
  {
    name: "takes NULL as a library's enumeration value only where that is stored",
    libraries: {
      LA: `TYPE E_L : (Aa, Null, Bb); END_TYPE
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; p : POINTER TO INT; e : LA.E_L; END_VAR
p := NULL; IF p = 0 THEN r[0] := 1; END_IF e := NULL; r[1] := e; IF e = NULL THEN r[2] := 1; END_IF
END_PROGRAM
`,
    expected: "1 1 1",
  },
  {
    name: "keeps NULL in a block with a METHOD of that name",
    libraries: {},
    program: `FUNCTION_BLOCK FB
VAR p : POINTER TO INT; x : INT; END_VAR
METHOD Null : INT
Null := 3;
END_METHOD
METHOD M : INT
p := ADR(x); p := NULL; IF p = 0 THEN M := 5; END_IF
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FB; END_VAR
r[0] := f.M(); r[1] := f.Null();
END_PROGRAM
`,
    expected: "5 3",
  },
  {
    name: "stores an enumeration's number in a pointer, an argument and a result",
    libraries: {},
    program: `TYPE E_N : (Aa, Null, Bb); END_TYPE
FUNCTION F1 : DINT
VAR_INPUT p : POINTER TO INT; END_VAR
VAR l : ULINT; END_VAR
l := p; F1 := ULINT_TO_DINT(l);
END_FUNCTION
FUNCTION GP : POINTER TO INT
VAR_INPUT e : E_N; END_VAR
GP := e;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; p : POINTER TO INT; e : E_N := E_N.Bb; END_VAR
p := e; r[0] := F1(p); r[1] := F1(E_N.Bb); r[2] := F1(p := NULL); p := GP(e); r[3] := F1(p);
END_PROGRAM
`,
    expected: "2 2 1 2",
  },
];

describe.skipIf(!hasGpp)(
  "NULL, names and references of string variables",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-table-"));
      pchPath = createPCH(tempDir);
    }, 120_000);
    afterAll(() => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it.each(CASES.map((c, i) => ({ ...c, id: `c${i}` })))(
      "$name",
      ({ libraries, program, expected, id }) => {
        const archives: StlibArchive[] = [];
        for (const [name, source] of Object.entries(libraries)) {
          const built = compileStlib([{ fileName: `${name}.st`, source }], {
            name,
            version: "1.0.0",
            namespace: name.toLowerCase(),
            stNamespace: name,
            features: FEATURES,
            dependencies: [...archives],
          });
          expect(built.errors).toEqual([]);
          archives.push(
            loadStlibArchive(
              JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
            ),
          );
        }
        const r = compile(program, {
          features: FEATURES,
          headerFileName: "generated.hpp",
          libraries: archives,
        });
        expect(r.errors.map((e) => e.message)).toEqual([]);
        const out = compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode,
          cppCode: r.cppCode,
          testName: id,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${expected.split(" ").length}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe(expected);
      },
      180_000,
    );
  },
);
