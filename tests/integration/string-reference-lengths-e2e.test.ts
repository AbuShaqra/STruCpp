// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A REFERENCE TO STRING(n) bound to a string of another length (feature string_reference_lengths), and string stores through an address, which end at the terminator.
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
    name: "as input of a FUNCTION",
    libraries: {},
    program: `FUNCTION F : INT
VAR_INPUT t : REFERENCE TO STRING(80); END_VAR
F := LEN(t); t := CONCAT(t, 'xy');
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; a : STRING(255) := 'abc'; b : STRING(20) := 'hello'; c : STRING(80) := 'z'; END_VAR
r[0] := F(a); r[1] := LEN(a); r[2] := F(b); r[3] := LEN(b); r[4] := F(c); r[5] := LEN(c);
END_PROGRAM
`,
    expected: "3 5 5 7 1 3",
  },
  {
    name: "as a variable, writing nothing past the string",
    libraries: {},
    program: `TYPE ST : STRUCT b : STRING(20) := 'hello'; g : ARRAY[0..80] OF BYTE; END_STRUCT END_TYPE
FUNCTION G80 : STRING(80)
G80 := 'four';
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..8] OF DINT; s : ST; c : STRING(80) := 'zz'; p : REFERENCE TO STRING(80); q : REFERENCE TO STRING(80); i : INT; n : INT; w : WSTRING(5) := "ab"; rw : REFERENCE TO WSTRING; m : STRING(3) := 'abc'; rs : REFERENCE TO STRING(20); END_VAR
FOR i := 0 TO 80 DO s.g[i] := 7; END_FOR p REF= s.b; q REF= c; p := q; p := c; r[0] := LEN(s.b); p := G80(); r[1] := LEN(s.b); FOR i := 0 TO 80 DO IF s.g[i] <> 7 THEN n := n + 1; END_IF END_FOR r[2] := n; c := p; r[3] := LEN(c); IF p = 'four' THEN r[4] := 1; END_IF rw REF= w; rw := CONCAT(rw, "cd"); r[5] := LEN(w); rs REF= s.b; p REF= rs; r[6] := LEN(p); r[7] := LEN(w); w := "a"; r[8] := LEN(rw);
END_PROGRAM
`,
    expected: "2 4 0 4 1 4 4 4 1",
  },
  {
    name: "as input of a block and a METHOD",
    libraries: {},
    program: `FUNCTION_BLOCK FR
VAR_INPUT t : REFERENCE TO STRING(80); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := LEN(t); t := 'long enough';
END_FUNCTION_BLOCK
FUNCTION_BLOCK FM
METHOD M : INT
VAR_INPUT t : REFERENCE TO STRING(80); END_VAR
M := LEN(t); t := 'xyz';
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gs : STRING(100) := 'glob'; END_VAR
PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; a : STRING := 'abc'; f : FR; m : FM; x : ARRAY[0..1] OF STRING(30); END_VAR
f(t := a); r[0] := f.o; r[1] := LEN(a); r[2] := m.M(a); r[3] := LEN(a); r[4] := m.M(gs); r[5] := LEN(gs); x[1] := 'q'; r[6] := m.M(t := x[1]); r[7] := LEN(x[1]);
END_PROGRAM
`,
    expected: "3 11 11 3 4 3 1 3",
  },
  {
    name: "stores through a POINTER TO a longer STRING",
    libraries: {},
    program: `FUNCTION_BLOCK FUNCB
VAR_OUTPUT o : STRING(80) := 'out'; END_VAR
END_FUNCTION_BLOCK
TYPE ST : STRUCT b : STRING(20) := 'hello'; g : ARRAY[0..80] OF BYTE; END_STRUCT END_TYPE
FUNCTION G80 : STRING(80)
G80 := 'four';
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; s : ST; c : STRING(80) := 'zz'; i : INT; n : INT; f : FUNCB; p, q : POINTER TO STRING(80); END_VAR
FOR i := 0 TO 80 DO s.g[i] := 7; END_FOR p := ADR(s.b); q := ADR(c); p^ := q^; r[0] := LEN(s.b); p^ := G80(); r[1] := LEN(s.b); p^ := f.o; r[2] := LEN(s.b); p^ := 'abcde'; r[3] := LEN(p^); p^ := CONCAT(p^, q^); r[4] := LEN(s.b); FOR i := 0 TO 80 DO IF s.g[i] <> 7 THEN n := n + 1; END_IF END_FOR r[5] := n;
END_PROGRAM
`,
    expected: "2 4 3 5 7 0",
  },
  {
    name: "stores through a REFERENCE TO a longer STRING",
    libraries: {},
    program: `FUNCTION_BLOCK FUNCB
VAR_OUTPUT o : STRING(80) := 'out'; END_VAR
END_FUNCTION_BLOCK
FUNCTION FO : BOOL
VAR_OUTPUT o : STRING(80) := 'q'; END_VAR
END_FUNCTION
TYPE ST : STRUCT b : STRING(20) := 'hello'; g : ARRAY[0..80] OF BYTE; END_STRUCT END_TYPE
FUNCTION G80 : STRING(80)
G80 := 'four';
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..8] OF DINT; s : ST; c : STRING(80) := 'zz'; i : INT; n : INT; f : FUNCB; p, q : REFERENCE TO STRING(80); END_VAR
FOR i := 0 TO 80 DO s.g[i] := 7; END_FOR p REF= s.b; q REF= c; p := q; r[0] := LEN(s.b); p := G80(); r[1] := LEN(s.b); p := f.o; r[2] := LEN(s.b); p := 'abcde'; r[3] := LEN(p); p := CONCAT(p, q); r[4] := LEN(s.b); FOR i := 0 TO 80 DO IF s.g[i] <> 7 THEN n := n + 1; END_IF END_FOR r[5] := n; p := c; FOR i := 0 TO 80 DO IF s.g[i] <> 7 THEN n := n + 1; END_IF END_FOR  r[6] := n; f(o => p); FO(o => p); p := f.o; r[7] := LEN(p); FOR i := 0 TO 80 DO IF s.g[i] <> 7 THEN n := n + 1; END_IF END_FOR  r[8] := n;
END_PROGRAM
`,
    expected: "2 4 3 5 7 0 0 3 0",
  },
  {
    name: "stores through a POINTER TO WSTRING",
    libraries: {},
    program: `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; w : WSTRING(5) := "ab"; p : POINTER TO WSTRING; q : WSTRING := "xyz"; x : INT := 5; END_VAR
p := ADR(w); p^ := q; r[0] := LEN(w); p^ := p^; r[1] := x; p^ := "a"; r[2] := LEN(w);
END_PROGRAM
`,
    expected: "3 5 1",
  },
];

describe.skipIf(!hasGpp)("REFERENCE TO STRING of another length (g++)", () => {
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
});
