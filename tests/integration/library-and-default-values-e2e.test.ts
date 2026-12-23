// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Defaults that take the address of a constant or of a base block's element, returned references read as values, and globals behind a leading dot in a library.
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

const LIBRARY = `TYPE SS : STRUCT a : INT; b : INT := 3; END_STRUCT END_TYPE
TYPE PA : POINTER TO ARRAY[0..2] OF INT; END_TYPE
FUNCTION_BLOCK FI
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION VI : INT
VAR_INPUT v : INT; END_VAR
VI := v + 1;
END_FUNCTION
FUNCTION_BLOCK FA
VAR CONSTANT K : INT := 5; END_VAR
VAR PUBLIC gv : INT := -8; gs : STRING := 'abcd'; ar : ARRAY[0..2] OF INT := [4,5,6]; END_VAR
METHOD M : DINT
VAR_INPUT p : POINTER TO INT := ADR(K); END_VAR
M := p^;
END_METHOD
METHOD GI : REFERENCE TO INT
GI REF= gv;
END_METHOD
METHOD GT : REFERENCE TO STRING
GT REF= gs;
END_METHOD
END_FUNCTION_BLOCK
`;

const LIBRARY_2 = `VAR_GLOBAL gx : INT := 21; END_VAR
FUNCTION FX : INT
VAR gx : INT := 1; END_VAR
FX := .gx + gx;
END_FUNCTION
FUNCTION_BLOCK FP
PROPERTY gx : INT
GET
gx := 3;
END_GET
END_PROPERTY
METHOD M : INT
M := .gx * 10 + THIS^.gx;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FQ
VAR PUBLIC gx : INT := .gx + 1; y : INT := .gx; END_VAR
END_FUNCTION_BLOCK
`;

const LIBRARY_3 = `TYPE SS : STRUCT k : INT := 4; t : ARRAY[0..1] OF INT := [7, 8]; END_STRUCT END_TYPE
FUNCTION_BLOCK FI
VAR_OUTPUT o : INT := 30; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK HB
VAR a : ARRAY[0..2] OF INT := [1, 2, 3]; i : INT := 1; s : SS; f : FI; sa : ARRAY[0..1] OF SS; pt : POINTER TO SS := ADR(s); END_VAR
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
    name: "a METHOD default with the address of a constant",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FA; END_VAR
r[0] := f.M();
END_PROGRAM
`,
    values: 1,
    expected: "5",
  },
  {
    name: "an own METHOD in initial values",
    library:
      LIBRARY +
      `FUNCTION_BLOCK FC
VAR PUBLIC f : FI := (a := Cnt()); s : SS := (a := THIS^.Cnt() + 1); q : POINTER TO INT := G(); n : INT := 77; END_VAR
METHOD Cnt : INT
Cnt := 12;
END_METHOD
METHOD G : POINTER TO INT
G := ADR(n);
END_METHOD
END_FUNCTION_BLOCK
`,
    program: `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; c : FC; END_VAR
r[0] := c.f.a; r[1] := c.s.a; r[2] := c.q^;
END_PROGRAM
`,
    values: 3,
    expected: "12 13 77",
  },
  {
    name: "a returned REFERENCE TO passed as a value",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; f : FA; s : STRING; END_VAR
r[0] := VI(f.GI()); r[1] := ABS(f.GI()); r[2] := LEN(f.GT()); s := CONCAT(f.GT(), 'x'); r[3] := LEN(s);
END_PROGRAM
`,
    values: 4,
    expected: "-7 8 4 5",
  },
  {
    name: "a pointer alias initialised from a pointer declared in full",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; q : POINTER TO ARRAY[0..2] OF INT := ADR(a); a : ARRAY[0..2] OF INT := [1,2,3]; q3 : PA := q; END_VAR
r[0] := q3^[1];
END_PROGRAM
`,
    values: 1,
    expected: "2",
  },
  {
    name: "a global behind a leading dot, hidden by a local or PROPERTY",
    library: LIBRARY_2,
    program: `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; p : FP; q : FQ; END_VAR
r[0] := FX(); r[1] := p.M(); r[2] := q.gx; r[3] := q.y;
END_PROGRAM
`,
    values: 4,
    expected: "22 213 22 21",
  },
  {
    name: "defaults reaching elements of a base block",
    library: LIBRARY_3,
    program: `FUNCTION_BLOCK HC EXTENDS HB
METHOD QA : INT
VAR_INPUT p : POINTER TO INT := ADR(a[i]); END_VAR
p^ := p^ + 10; QA := p^;
END_METHOD
METHOD QB : INT
VAR_INPUT p : POINTER TO INT := ADR(s.t[i]); q : INT := s.k; u : INT := f.o; w : INT := sa[i].t[0]; z : INT := pt^.k; END_VAR
QB := p^ + 10 * q + 100 * u + 1000 * w + z;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; h : HC; END_VAR
r[0] := h.QA(); r[1] := h.QA(); r[2] := h.QB();
END_PROGRAM
`,
    values: 3,
    expected: "12 22 10052",
  },
];

describe.skipIf(!hasGpp)("Values of defaults and libraries (g++)", () => {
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
});
