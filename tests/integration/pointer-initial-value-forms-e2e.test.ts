// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Pointer initial values other than ADR(), aliases of several levels, addresses in integers and in METHOD input defaults, and enumeration values as numbers.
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

const LIBRARY = `TYPE S : STRUCT p : POINTER TO INT; k : INT := 4; END_STRUCT; END_TYPE
TYPE PI : POINTER TO INT; PPI : POINTER TO POINTER TO INT; PPA : PPI; RRI : REF_TO REF_TO INT; PARR : POINTER TO ARRAY[0..1] OF INT; END_TYPE
TYPE SPP : STRUCT pp : PPI; END_STRUCT END_TYPE
VAR_GLOBAL gi : INT := 21; gpv : POINTER TO INT := ADR(gi); END_VAR
FUNCTION GP : POINTER TO INT
VAR_INPUT p : POINTER TO INT; END_VAR
GP := p;
END_FUNCTION
FUNCTION GD : INT
VAR_INPUT p : POINTER TO INT; END_VAR
GD := p^;
END_FUNCTION
INTERFACE I_P
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FC
VAR_INPUT v : INT := 6; END_VAR
VAR_INPUT p : POINTER TO INT; END_VAR
METHOD GetC : INT
GetC := v + 1;
END_METHOD
METHOD MP : POINTER TO INT
MP := ADR(v);
END_METHOD
PROPERTY PR : POINTER TO INT
GET
PR := ADR(v);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FIt IMPLEMENTS I_P
VAR_INPUT v : INT := 6; END_VAR
VAR it : I_P := THIS^; c : FC := (p := ADR(v)); s : S := (p := ADR(v)); t : POINTER TO FIt := THIS; a : ARRAY[0..2] OF INT := [1, 2, 3]; q : POINTER TO INT := ADR(a) + 2; END_VAR
METHOD M : INT
M := v;
END_METHOD
METHOD X : INT
VAR_INPUT i : INT; END_VAR
CASE i OF 0: X := it.M(); 1: X := c.p^; 2: X := s.p^; 3: X := t^.v; 4: X := q^; END_CASE
END_METHOD
END_FUNCTION_BLOCK
`;

const LIBRARY_2 = `TYPE AU : ULINT; SF : STRUCT a : INT; END_STRUCT END_TYPE
VAR_GLOBAL ga : ARRAY[0..2] OF INT := [1, 2, 3]; gp : POINTER TO INT := ADR(ga); gu : ULINT := gp + 2; gv : LWORD := gp; END_VAR
FUNCTION_BLOCK FA
VAR a : ARRAY[0..2] OF INT := [1, 2, 3]; p : POINTER TO INT := ADR(a); u : AU := p + 2; v : ULINT := p; w : LWORD := 2 + p; d : LINT := (p + 4) - p; END_VAR
METHOD G : LINT
VAR q : POINTER TO INT; END_VAR
q := u; G := q^; q := w; G := G * 10 + q^; q := v; G := G * 10 + q^; G := G * 10 + d;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FF : LINT
VAR a : ARRAY[0..2] OF INT := [1, 2, 3]; p : POINTER TO INT := ADR(a); u : AU := p + 2; v : ULINT := p; q : POINTER TO INT; END_VAR
q := u; FF := q^; q := v; FF := FF * 10 + q^;
END_FUNCTION
`;

interface Case {
  name: string;
  library: string;
  program: string;
  values: number;
  expected: string;
}

const CASES: readonly Case[] = [
  {
    name: "a PROGRAM's pointers start at pointers and call results",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..11] OF DINT; i : INT := 5; p : POINTER TO INT := ADR(i); q : POINTER TO INT := p; f : FC := (p := ADR(i)); a : POINTER TO INT := GP(p); b : POINTER TO INT := f.p; c : POINTER TO INT := f.PR; d : POINTER TO INT := gpv; pf : POINTER TO FC := ADR(f); e : POINTER TO INT := pf^.p; pp : POINTER TO POINTER TO INT := ADR(p); g : POINTER TO INT := pp^; h : POINTER TO INT := SEL(TRUE, p, p); j : POINTER TO BYTE := p; l : POINTER TO INT := MUX(1, p, p); u : ULINT := p + 2; m : POINTER TO INT := f.MP(); END_VAR
r[0] := q^; r[1] := a^; r[2] := b^; r[3] := c^; r[4] := d^; r[5] := e^; r[6] := g^; r[7] := h^; r[8] := j^; r[9] := l^; IF u = p + 2 THEN r[10] := 1; END_IF r[11] := m^;
END_PROGRAM
`,
    values: 12,
    expected: "5 5 5 6 21 5 5 5 5 5 1 6",
  },
  {
    name: "aliases of several pointer levels",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; i : INT := 5; p : POINTER TO INT; x : PPI; y : PPA; s : SPP; ri : REF_TO INT; rr : RRI; END_VAR
p := ADR(i); x := ADR(p); y := ADR(p); s.pp := ADR(p); r[0] := x^^; r[1] := y^^; r[2] := s.pp^^; ri := REF(i); rr := REF(ri); r[3] := rr^^; x^^ := 8; r[4] := i;
END_PROGRAM
`,
    values: 5,
    expected: "5 5 5 5 8",
  },
  {
    name: "a METHOD input defaults to the address of a member",
    library:
      LIBRARY +
      `FUNCTION_BLOCK FK
VAR w : INT := 31; ar : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
METHOD K : INT
VAR_INPUT p : POINTER TO INT := ADR(w); q : POINTER TO INT := ADR(ar) + 2; s : REFERENCE TO INT := w; END_VAR
p^ := p^ + 1; K := p^ * 100 + q^ * 10 + s - 32;
END_METHOD
END_FUNCTION_BLOCK
`,
    program: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FK; END_VAR
r[0] := f.K(); r[1] := f.K();
END_PROGRAM
`,
    values: 2,
    expected: "3220 3321",
  },
  {
    name: "a member behind a returned reference is an in-out",
    library:
      LIBRARY +
      `FUNCTION FR : REFERENCE TO S
VAR_IN_OUT x : S; END_VAR
FR REF= x;
END_FUNCTION
FUNCTION FI : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; FI := x;
END_FUNCTION
`,
    program: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; s0 : S; END_VAR
r[0] := FI(FR(s0).k); r[1] := s0.k;
END_PROGRAM
`,
    values: 2,
    expected: "5 5",
  },
  {
    name: "enumeration values as numbers in TYPE defaults",
    library: `TYPE E9 : (V0, V7 := 7, V8); AI9 : INT; SR9 : INT(0..9); END_TYPE
TYPE T0 : DINT := (V7); T1 : DINT := SEL(TRUE, V0, V7); T2 : DINT := MAX(V7, V8); T3 : DINT := ABS(-V7); ST4 : STRING(4); T4 : STRING := KS; T5 : ARRAY[0..1] OF E9 := [E9.V7, V8]; END_TYPE
VAR_GLOBAL CONSTANT KS : ST4 := 'abc'; END_VAR
`,
    program: `PROGRAM Main
VAR r : ARRAY[0..8] OF DINT; a : T0; b : T1; c : T2; d : T3; s : T4; e : T5; f : AI9 := V7; g : SR9 := V8; END_VAR
r[0] := a; r[1] := b; r[2] := c; r[3] := d; r[4] := LEN(s); r[5] := e[0]; r[6] := f; r[7] := g; r[8] := e[1];
END_PROGRAM
`,
    values: 9,
    expected: "7 7 8 7 3 7 7 8 8",
  },
  {
    name: "pointer sums and aliases in lists",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; i : ARRAY[0..2] OF INT := [1, 2, 3]; f : FC; m : POINTER TO INT := f.MP(); p : POINTER TO INT := ADR(i[1]); s1 : S := (p := p + 2); a : ARRAY[0..1] OF POINTER TO INT := [p + 2, p - 2]; b : ARRAY[0..1] OF INT := [7, 8]; p0 : PARR := ADR(b); q : PARR := p0; q2 : POINTER TO ARRAY[0..1] OF INT := q; END_VAR
r[0] := m^; r[1] := s1.p^; r[2] := a[0]^; r[3] := a[1]^; r[4] := q^[1]; r[5] := q2^[0];
END_PROGRAM
`,
    values: 6,
    expected: "6 3 3 1 8 7",
  },
  {
    name: "addresses in 64-bit integers",
    library: LIBRARY_2,
    program: `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; f : FA; q : POINTER TO INT; p : POINTER TO INT := ADR(ga); u : ULINT := p + 4; END_VAR
r[0] := f.G(); r[1] := FF(); q := gu; r[2] := q^; q := gv; r[3] := q^; q := u; r[4] := q^;
END_PROGRAM
`,
    values: 5,
    expected: "2214 21 2 1 3",
  },
];

describe.skipIf(!hasGpp)(
  "forms of pointer and enumeration initial values (g++)",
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

    it.each(
      CASES.flatMap((c, i) => [
        { ...c, id: `c${i}s`, where: "the sources" },
        { ...c, id: `c${i}l`, where: "a library" },
      ]),
    )(
      "$name, from $where",
      ({ library, program, values, expected, id, where }) => {
        const libraries: StlibArchive[] = [];
        if (where === "a library") {
          const built = compileStlib([{ fileName: "LA.st", source: library }], {
            name: "LA",
            version: "1.0.0",
            namespace: "la",
            features: FEATURES,
          });
          expect(built.errors).toEqual([]);
          libraries.push(
            loadStlibArchive(
              JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
            ),
          );
        }
        const r = compile(libraries.length > 0 ? program : library + program, {
          features: FEATURES,
          headerFileName: "generated.hpp",
          libraries,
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
  for (int i = 0; i < ${values}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe(expected);
      },
      180_000,
    );
  },
);
