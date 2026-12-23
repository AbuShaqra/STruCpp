// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The index of S=, R= and chained assignments is computed once, and in/outs bound to one variable by copy share the copy.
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

const LIBRARY = `VAR_GLOBAL cnt : INT; trace : DINT; END_VAR
TYPE S1 : STRUCT f : BOOL; a : ARRAY[0..5] OF BOOL; END_STRUCT END_TYPE
FUNCTION Nx : INT
cnt := cnt + 1; Nx := cnt; trace := trace * 10 + 1;
END_FUNCTION
FUNCTION Vx : INT
VAR_INPUT v : INT; END_VAR
Vx := v; trace := trace * 10 + 2;
END_FUNCTION
FUNCTION Bx : BOOL
Bx := TRUE; trace := trace * 10 + 3;
END_FUNCTION
FUNCTION_BLOCK FB
VAR b : ARRAY[0..5] OF INT; f : ARRAY[0..5] OF BOOL; k : INT; END_VAR
METHOD N : INT
k := k + 1; N := k;
END_METHOD
METHOD Run : INT
VAR a : INT; END_VAR
a := b[N()] := 7; f[THIS^.N()] S= TRUE;
Run := a * 100 + b[1] * 10 + k; IF f[2] THEN Run := Run + 1000; END_IF
END_METHOD
END_FUNCTION_BLOCK
`;

const LIBRARY_2 = `TYPE LE : (A0, A1, A2, A3, A4, A5); END_TYPE
FUNCTION F2 : INT
VAR_IN_OUT x : INT; y : INT; END_VAR
x := x + 1; y := y + 1; F2 := x * 10 + y;
END_FUNCTION
FUNCTION F3 : INT
VAR_IN_OUT x : INT; END_VAR VAR_INPUT i : INT; END_VAR VAR_IN_OUT y : INT; END_VAR
x := x + 1; y := y + i; F3 := x;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD M : INT
VAR_IN_OUT x : INT; y : INT; END_VAR
x := x + 1; y := y + 1; M := x;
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
    name: "an index with a call runs once",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..10] OF DINT; b : ARRAY[0..5] OF BOOL; c : ARRAY[0..5] OF INT; d : ARRAY[0..5, 0..5] OF INT; a, a2 : INT; g : FB; s : ARRAY[0..5] OF S1; i : INT; u : ARRAY[0..5] OF BYTE; w : ARRAY[0..5] OF ARRAY[0..5] OF INT; l : LINT; END_VAR

b[Nx()] S= TRUE; IF b[1] AND cnt = 1 THEN r[0] := 1; END_IF
b[1] := TRUE; cnt := 0; b[Nx()] R= TRUE; IF NOT b[1] AND cnt = 1 THEN r[1] := 1; END_IF
cnt := 0; a := c[Nx()] := 5; r[2] := a * 100 + c[1] * 10 + cnt;
cnt := 0; a := d[Nx(), Nx()] := a2 := 6; r[3] := a * 1000 + d[1,2] * 100 + a2 * 10 + cnt;
r[4] := g.Run();
cnt := 1; s[Nx()].a[Nx()] S= Bx(); IF s[2].a[3] AND cnt = 3 THEN r[5] := 1; END_IF
cnt := 0; trace := 0; a := c[Nx()] := Vx(4); r[6] := trace; r[7] := a * 10 + c[1];
cnt := 0; FOR i := 0 TO 1 DO IF TRUE THEN a := c[Nx()] := c[i + 3] := i + 8; END_IF END_FOR r[8] := a * 1000 + c[1] * 100 + c[2] * 10 + c[4];
CASE i OF 2: cnt := 2; l := c[Nx()] := 3; r[9] := TO_DINT(l) * 10 + cnt; END_CASE
cnt := 0; a := c[Nx()] := c[Nx()] := 2; r[10] := a * 1000 + c[1] * 100 + c[2] * 10 + cnt;
END_PROGRAM
`,
    values: 11,
    expected: "1 1 551 6662 1772 1 21 44 9899 33 2222",
  },
  {
    name: "two in/outs of one variable see each other",
    library: LIBRARY_2,
    program: `PROGRAM Main
VAR r : ARRAY[0..9] OF DINT; e : LE; e2 : LE; a : ARRAY[0..2] OF LE; i : INT := 1; g : FB; v : INT; END_VAR

r[0] := F2(e, e); r[1] := e; r[2] := F2(e, e2); r[3] := e * 10 + e2;
F2(a[1], a[1]); r[4] := a[1]; F2(a[i], a[i]); r[5] := a[1]; F2(a[i], a[i + 1]); r[6] := a[1] * 10 + a[2];
r[7] := g.M(e2, e2) + F3(x := e2, i := 2, y := e2) * 10; r[8] := e2; IF F2(v, v) = 22 AND v = 2 THEN r[9] := 1; END_IF
END_PROGRAM
`,
    values: 10,
    expected: "22 2 31 31 2 4 51 63 6 1",
  },
];

describe.skipIf(!hasGpp)("targets and in/outs named twice (g++)", () => {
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
