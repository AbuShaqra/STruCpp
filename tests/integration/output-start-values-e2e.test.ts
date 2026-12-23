// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a VAR_OUTPUT of a FUNCTION or METHOD starts each call at its initial
 * value or its type's default, not at what the caller's variable holds.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const LIBRARY = `FUNCTION LF : INT
VAR_OUTPUT o : INT := 5; q : STRING(4) := 'ab'; END_VAR
LF := o;
END_FUNCTION
`;
const SOURCE = `TYPE EN : (E1 := 1, E2 := 2); END_TYPE
TYPE SB : INT(3..9); END_TYPE
TYPE AL : INT := 6; END_TYPE
TYPE ST : STRUCT a : INT := 4; b : INT; s : STRING(5) := 'xy'; END_STRUCT END_TYPE
FUNCTION_BLOCK CNT
VAR_OUTPUT n : INT; END_VAR
n := n + 1;
END_FUNCTION_BLOCK
FUNCTION Fo : INT
VAR_INPUT set : BOOL; END_VAR
VAR_OUTPUT o : INT := 5; p : INT; s : STRING := 'abc'; END_VAR
IF set THEN o := 9; END_IF
Fo := o;
END_FUNCTION
FUNCTION Ft : INT
VAR_OUTPUT e : EN; s : SB; a : AL; t : ST; v : ARRAY[0..2] OF INT := [1, 8]; END_VAR
t.b := 1;
END_FUNCTION
FUNCTION Fp : INT
VAR_OUTPUT p : POINTER TO INT; f : ARRAY[0..1] OF CNT; g : CNT; END_VAR
END_FUNCTION
FUNCTION Fs : INT
VAR_INPUT x : STRING; t : ST; END_VAR
VAR_OUTPUT y : STRING := 'q'; u : ST; END_VAR
Fs := LEN(x) * 10 + t.a;
END_FUNCTION
FUNCTION_BLOCK FM
METHOD M : INT
VAR_OUTPUT o : INT := 5; END_VAR
M := o;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  r : ARRAY[0..19] OF INT;
  a, b, k : INT := 7; s : STRING := 'zzzzz'; m : FM; p : POINTER TO INT;
  e : EN := EN.E2; sb1 : SB := 5; al1 : AL := 1; t : ST := (a := 7, b := 9, s := 'abcde');
  v : ARRAY[0..2] OF INT := [2, 3, 4]; f : ARRAY[0..1] OF CNT; g : CNT;
END_VAR
r[0] := Fo(set := FALSE, o => a, p => b, s => s);
r[1] := a; r[2] := b; r[3] := LEN(s);
r[4] := Fo(set := TRUE, o => a); r[5] := a;
r[6] := Fo(set := FALSE);
r[7] := m.M(o => a); r[8] := a; r[9] := m.M();
Ft(e => e, s => sb1, a => al1, t => t, v => v);
r[10] := TO_INT(e) * 100 + sb1 * 10 + al1;
r[11] := t.a * 100 + t.b * 10 + LEN(t.s);
r[12] := v[1] * 10 + v[2];
p := ADR(k); f[1](); g();
Fp(p => p, f => f, g => g);
r[13] := SEL(p = 0, 0, 1); r[14] := f[1].n * 10 + g.n;
s := 'abc'; t.a := 6;
r[15] := Fs(x := s, t := t, y => s, u => t); r[16] := LEN(s) * 10 + t.a;
a := 1; r[17] := LF(o => a); r[18] := a;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("the start value of a VAR_OUTPUT", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-output-start-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("is its initial value or default, in every call", () => {
    const lib = compileStlib([{ source: LIBRARY, fileName: "LA.st" }], {
      name: "LA",
      version: "1.0.0",
      namespace: "la",
    });
    expect(lib.errors).toEqual([]);
    const r = compile(SOURCE, {
      headerFileName: "generated.hpp",
      libraries: [loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)))],
    });
    expect(r.errors.map((x) => x.message)).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "output_start",
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 19; i++) std::cout << p.R[i].get() << " ";
  return 0;
}
`,
    });
    expect(stdout.trim()).toBe("5 5 0 3 9 9 5 5 5 5 136 412 80 1 11 36 14 5 5");
  });
});
