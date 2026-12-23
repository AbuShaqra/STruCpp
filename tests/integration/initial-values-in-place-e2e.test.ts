// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Initial values that read a later variable, directly, through a pointer, a reference, an instance or a METHOD, are built in the variable itself.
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

interface Case {
  name: string;
  library: string;
  program: string;
  values: number;
  expected: string;
}

const CASES: readonly Case[] = [
  {
    name: "an instance and an interface keep pointers into themselves",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; f : FIt := (v := k); k : INT := 9; i : INT; END_VAR
FOR i := 0 TO 4 DO r[i] := f.X(i); END_FOR
END_PROGRAM
`,
    values: 5,
    expected: "9 9 9 9 2",
  },
  {
    name: "a constant reads a later constant",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; END_VAR
VAR CONSTANT ca : INT := cb; cs : STRING := ct; cr : INT := cb + 1; cv : INT := pv; cb : INT := 5; ct : STRING := 'abc'; ar : ARRAY[0..1] OF INT := [cb, cz]; cz : INT := 3; END_VAR
VAR pv : INT := 12; END_VAR
r[0] := ca; r[1] := LEN(cs); r[2] := cr; r[3] := cv; r[4] := ar[0]; r[5] := ar[1];
END_PROGRAM
`,
    values: 6,
    expected: "5 3 6 12 5 3",
  },
  {
    name: "a PROGRAM's value reads through calls and pointers",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; x : INT := f.GetC(); fa1 : INT := fa[1].GetC(); f : FC; fa : ARRAY[0..1] OF FC; p : POINTER TO INT := ADR(y); x2 : INT := p^; z : INT := GD(ADR(y)); pf : POINTER TO FC := ADR(f2); x3 : INT := pf^.GetC(); f2 : FC := (v := 8); y : INT := 5; END_VAR
r[0] := x; r[1] := fa1; r[2] := x2; r[3] := z; r[4] := x3;
END_PROGRAM
`,
    values: 5,
    expected: "7 7 5 5 9",
  },
  {
    name: "a FUNCTION_BLOCK's value reads through its METHODs and references",
    library:
      LIBRARY +
      `FUNCTION_BLOCK FQ
VAR x : INT := f.GetC(); fa1 : INT := fa[1].GetC(); f : FC; fa : ARRAY[0..1] OF FC; p : POINTER TO INT := ADR(y); x2 : INT := p^; z : INT := GD(ADR(y)); pf : POINTER TO FC := ADR(f2); x3 : INT := pf^.GetC(); f2 : FC := (v := 8); y : INT := 5; rr : REFERENCE TO INT REF= y2; x4 : INT := rr; x5 : INT := M(); x6 : INT := Pq; y2 : INT := 15; END_VAR
METHOD M : INT
M := N() + 1;
END_METHOD
METHOD N : INT
N := y2;
END_METHOD
PROPERTY Pq : INT
GET
Pq := y2;
END_GET
END_PROPERTY
METHOD G : INT
VAR_INPUT i : INT; END_VAR
CASE i OF 0: G := x; 1: G := fa1; 2: G := x2; 3: G := z; 4: G := x3; 5: G := x4; 6: G := x5; 7: G := x6; END_CASE
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FG : INT
VAR x : INT := f.GetC(); f : FC; END_VAR
FG := x;
END_FUNCTION
`,
    program: `PROGRAM Main
VAR r : ARRAY[0..8] OF DINT; f : FQ; i : INT; END_VAR
FOR i := 0 TO 7 DO r[i] := f.G(i); END_FOR r[8] := FG();
END_PROGRAM
`,
    values: 9,
    expected: "7 7 5 5 9 15 16 15 7",
  },
  {
    name: "variables of a cycle start at their TYPE's default",
    library: `TYPE AL : ARRAY[0..2] OF INT := [1, 2, 3]; AI : INT := 6; S2 : STRUCT a : INT := 2; END_STRUCT SD : S2 := (a := 7); END_TYPE
FUNCTION FL : INT
VAR d1 : AL := d2; d2 : AL := d1; e1 : AI := e2; e2 : AI := e1; s1 : SD := s2; s2 : SD := s1; END_VAR
FL := d1[2] * 100 + e1 * 10 + s1.a;
END_FUNCTION
`,
    program: `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; d1 : AL := d2; d2 : AL := d1; e1 : AI := e2; e2 : AI := e1; s1 : SD := s2; s2 : SD := s1; END_VAR
r[0] := d1[2]; r[1] := e1; r[2] := s1.a; r[3] := d2[1]; r[4] := FL();
END_PROGRAM
`,
    values: 5,
    expected: "3 6 7 2 367",
  },
  {
    name: "a member hides an enumeration value and a global",
    library: `TYPE E : (Idle, Run); SE : STRUCT n : INT; END_STRUCT END_TYPE
VAR_GLOBAL gx : INT := 99; END_VAR
FUNCTION_BLOCK FN
VAR Run : INT := 7; x : SE := (n := Run); gx : INT := 8; y : SE := (n := gx); END_VAR
METHOD G : INT
G := x.n * 10 + y.n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FM : INT
VAR Run : INT := 7; x : SE := (n := Run); gx : INT := 8; y : SE := (n := gx); END_VAR
FM := x.n * 10 + y.n;
END_FUNCTION
`,
    program: `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; f : FN; Run : INT := 5; z : SE := (n := Run); END_VAR
r[0] := f.G(); r[1] := FM(); r[2] := z.n;
END_PROGRAM
`,
    values: 3,
    expected: "78 78 5",
  },
];

describe.skipIf(!hasGpp)(
  "initial values stored after the ones they read (g++)",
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
