// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: outputs bound to what the call reads, a library's structured defaults,
 * and strings and pointers stored through alias types.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const LIBRARY = {
  name: "LA",
  version: "1.0.0",
  namespace: "LA",
};
const FEATURES = ["+library_namespaces"];
type Archive = ReturnType<typeof compileStlib>["archive"];

function library(source: string, name = "LA", dependencies: Archive[] = []) {
  const result = compileStlib([{ fileName: `${name}.st`, source }], {
    ...LIBRARY,
    name,
    namespace: name,
    dependencies,
    features: FEATURES,
  });
  expect(result.errors).toEqual([]);
  return result.archive;
}

describe.skipIf(!hasGpp)("outputs and library defaults — g++ e2e", () => {
  let dir: string;
  let pchPath: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-outputs-"));
    pchPath = createPCH(dir);
  }, 120_000);
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  function run(source: string, count: number, archives: Archive[] = []) {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: archives,
      features: FEATURES,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `outputs_${Math.random().toString(36).slice(2, 8)}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  Program_MAIN prog;
  prog.run();
  for (int i = 0; i < ${count}; i++) std::cout << (int)prog.R[i].get() << " ";
}
`,
    }).trim();
  }

  it("copies an output to its variable when the call returns", () => {
    expect(
      run(
        `VAR_GLOBAL g, h : INT := 5; END_VAR
TYPE SS : STRUCT a : INT := 5; b : INT := 9; END_STRUCT END_TYPE
FUNCTION F1 : INT
VAR_OUTPUT o : INT; END_VAR
o := g + 1; F1 := g;
END_FUNCTION
FUNCTION Swap : INT
VAR_IN_OUT x : SS; END_VAR
VAR_OUTPUT y : SS; END_VAR
y.a := x.b; y.b := x.a;
END_FUNCTION
FUNCTION Early : INT
VAR_OUTPUT o : INT; END_VAR
o := h + 2;
RETURN;
END_FUNCTION
FUNCTION Init : INT
VAR t : INT := o + 1; END_VAR
VAR_OUTPUT o : INT := 3; END_VAR
Init := t;
END_FUNCTION
FUNCTION_BLOCK FC
VAR_OUTPUT c : INT := 5; END_VAR
METHOD Nxt : BOOL
VAR_OUTPUT n : INT; END_VAR
n := c + 1;
END_METHOD
Nxt(n => c);
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..9] OF INT; s : SS; f : FC; q : INT := 100; END_VAR
r[0] := F1(o => g); r[1] := g;
Swap(x := s, y => s); r[2] := s.a; r[3] := s.b;
Early(o => h); r[4] := h;
r[5] := Init(o => q); r[6] := q;
f(); r[7] := f.c;
END_PROGRAM
`,
        8,
      ),
    ).toBe("5 6 9 5 7 4 3 6");
  }, 120_000);

  it("runs a global's initial value whose call leaves an output out", () => {
    expect(
      run(
        `FUNCTION LF : INT
VAR_INPUT x : INT; y : INT := 2; END_VAR
VAR_OUTPUT o : INT := 4; END_VAR
o := 9; LF := x + y;
END_FUNCTION
VAR_GLOBAL v : INT := LF(1); a : ARRAY[0..1] OF INT := [LF(1), LF(2)]; END_VAR
PROGRAM Main
VAR r : ARRAY[0..2] OF INT; END_VAR
r[0] := v; r[1] := a[0]; r[2] := a[1];
END_PROGRAM
`,
        3,
      ),
    ).toBe("3 3 4");
  }, 120_000);

  it("keeps a library default of constants, structures and enumerations", () => {
    const la =
      library(`VAR_GLOBAL CONSTANT K : INT := 1 + 2; KN : INT := -5; KK : INT := K + 1; KE : EN := EN.E1; KI : IN1 := (b := 8); END_VAR
TYPE EN : (E0, E1, E2); END_TYPE
TYPE IN1 : STRUCT b : INT := 2; c : INT := 3; END_STRUCT END_TYPE
TYPE ST : STRUCT a : INT := 1; b : INT := 1; c : INT := 1; e : EN; i : IN1; END_STRUCT END_TYPE
TYPE S1 : ST := (a := K * 2, b := 10 - K, c := -KN); END_TYPE
TYPE S2 : ST := (a := LA.KK, e := KE, i := KI); END_TYPE
TYPE X1 : INT := K * 2; END_TYPE
TYPE X2 : ARRAY[0..1] OF INT := [K * 2, 10 - K]; END_TYPE
`);
    const lb = library(
      `TYPE S5 : LA.ST := (a := 7, e := EN.E2); END_TYPE
TYPE S6 : LA.ST := (a := 7, e := LA.EN.E1); END_TYPE
`,
      "LB",
      [la],
    );
    expect(
      run(
        `PROGRAM Main
VAR r : ARRAY[0..12] OF INT; s1 : LA.S1; s2 : LA.S2; x1 : LA.X1; x2 : LA.X2; s5 : LB.S5; s6 : LB.S6; END_VAR
r[0] := s1.a; r[1] := s1.b; r[2] := s1.c;
r[3] := s2.a; r[4] := TO_INT(s2.e); r[5] := s2.i.b; r[6] := s2.i.c;
r[7] := x1; r[8] := x2[0]; r[9] := x2[1];
r[10] := s5.a; r[11] := TO_INT(s5.e); r[12] := TO_INT(s6.e);
END_PROGRAM
`,
        13,
        [la, lb],
      ),
    ).toBe("6 7 5 4 1 8 3 6 6 7 7 2 1");
  }, 120_000);

  it("takes strings of other lengths and pointers through alias types", () => {
    expect(
      run(
        `TYPE W5 : WSTRING(5); END_TYPE
TYPE S5 : STRING(5); END_TYPE
TYPE LW : LWORD; END_TYPE
TYPE PI : POINTER TO INT; END_TYPE
FUNCTION FW : INT
VAR_INPUT s : W5; END_VAR
FW := LEN(s);
END_FUNCTION
FUNCTION FS : INT
VAR_INPUT s : S5; END_VAR
FS := LEN(s);
END_FUNCTION
FUNCTION FA : LW
VAR_INPUT a : LW; END_VAR
FA := a;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..6] OF INT; w : WSTRING(8) := "abcdefgh"; s : STRING(8) := 'abcdefgh'; w5 : W5; i : INT; p : PI; l : LW; END_VAR
r[0] := FW(w); r[1] := FS(s); w5 := w; r[2] := LEN(w5); w := w5; r[3] := LEN(w);
p := ADR(i); l := p; r[4] := BOOL_TO_INT(l = ADR(i));
l := p + 2; r[5] := BOOL_TO_INT(l = ADR(i) + 2);
r[6] := BOOL_TO_INT(FA(p) = ADR(i));
END_PROGRAM
`,
        7,
      ),
    ).toBe("5 5 5 5 1 1 1");
  }, 120_000);

  it("builds an older archive that calls the runtime's WSTRING functions", () => {
    const la = library(`FUNCTION WW : INT
VAR_INPUT s : WSTRING; END_VAR
WW := UINT_TO_INT(LEN(s));
END_FUNCTION
FUNCTION_BLOCK FB
VAR_OUTPUT s : WSTRING := "abc"; l : INT := UINT_TO_INT(LEN(s)); END_VAR
END_FUNCTION_BLOCK
`);
    const older = {
      ...la,
      chunks: la.chunks!.map((c) => ({
        ...c,
        cpp: c.cpp.replace(/\bLEN\(/g, "WLEN("),
      })),
    };
    expect(JSON.stringify(older)).toContain("WLEN(");
    expect(
      run(
        `PROGRAM Main
VAR r : ARRAY[0..1] OF INT; f : LA.FB; END_VAR
r[0] := LA.WW("abc"); r[1] := f.l;
END_PROGRAM
`,
        2,
        [older],
      ),
    ).toBe("3 3");
  }, 120_000);

  it("starts an output at the value of another output or a local", () => {
    expect(
      run(
        `FUNCTION F1 : INT
VAR c : INT := 3; END_VAR
VAR_OUTPUT a : INT := c; b : INT := a; END_VAR
VAR t : INT := b + 1; END_VAR
F1 := t;
END_FUNCTION
FUNCTION F2 : INT
VAR_OUTPUT a : INT := t; END_VAR
VAR t : INT := u * 2; u : INT := 4; END_VAR
F2 := a;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..4] OF INT; i, j, k : INT := 99; END_VAR
r[0] := F1(a => i, b => j); r[1] := i; r[2] := j; r[3] := F2(a => k); r[4] := k;
END_PROGRAM
`,
        5,
      ),
    ).toBe("4 3 3 8 8");
  }, 120_000);

  it("leaves a library's own WLEN and the text of its strings alone", () => {
    const archive = library(`FUNCTION G1 : STRING
G1 := 'WLEN(1)';
END_FUNCTION
FUNCTION_BLOCK FB
METHOD WLEN : INT
VAR_INPUT x : INT; END_VAR
WLEN := x + 1;
END_METHOD
METHOD N : INT
N := WLEN(5);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD
VAR WMID : FB; END_VAR
WMID();
END_FUNCTION_BLOCK
`);
    expect(
      run(
        `PROGRAM Main
VAR r : ARRAY[0..2] OF INT; f : LA.FB; d : LA.FD; END_VAR
r[0] := LEN(LA.G1()); r[1] := f.N(); r[2] := f.WLEN(1); d();
END_PROGRAM
`,
        3,
        [archive],
      ),
    ).toBe("7 6 2");
  }, 120_000);

  it("refuses a pointer stored in an enumeration", () => {
    const { errors } = compile(`TYPE EN : (E0, E1); END_TYPE
PROGRAM Main
VAR e : EN; p : POINTER TO INT; END_VAR
e := p;
END_PROGRAM
`);
    expect(errors.map((e) => e.message)).toEqual([
      "A POINTER TO value cannot be stored in the enumeration EN",
    ]);
  });
});
