// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 123: default values lost in ARRAYs and test variables.
 * A partial list inside a STRUCT or FUNCTION_BLOCK initializer, a STRUCT field
 * of an ARRAY type with its own partial default, and `v : T1 := [6]` take the
 * element type's default for the rest; a test file's variable without an
 * initial value starts at its type's default. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";
import { compile } from "../../src/index.js";

const TYPE_DEFAULTS = `TYPE D : INT := 7; END_TYPE
TYPE H : STRUCT f : ARRAY[0..2] OF D; END_STRUCT END_TYPE
TYPE AD : ARRAY[0..2] OF D := [5]; END_TYPE
TYPE H2 : STRUCT g : AD; END_STRUCT END_TYPE
TYPE T1 : ARRAY[0..2] OF D := [1, 2, 3]; END_TYPE
PROGRAM Main
VAR
  h : H := (f := [4]);
  h2 : H2;
  v : T1 := [6];
  r : ARRAY[0..8] OF D;
END_VAR
r[0] := h.f[0]; r[1] := h.f[1]; r[2] := h.f[2];
r[3] := h2.g[0]; r[4] := h2.g[1]; r[5] := h2.g[2];
r[6] := v[0]; r[7] := v[1]; r[8] := v[2];
END_PROGRAM
`;

const FB_INITIALIZER = `TYPE D : INT := 7; END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT a : ARRAY[0..2] OF D; END_VAR
METHOD m : INT
m := a[0] * 100 + a[1] * 10 + a[2];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  fb : FB := (a := [4]);
  r : ARRAY[0..0] OF INT;
END_VAR
r[0] := fb.m();
END_PROGRAM
`;

const ARRAY_OF_STRUCTS = `TYPE D : INT := 7; END_TYPE
TYPE P : STRUCT x : ARRAY[0..1] OF D; END_STRUCT END_TYPE
TYPE PA : ARRAY[0..1] OF P := [(x := [3]), (x := [5])]; END_TYPE
PROGRAM Main
VAR
  b : ARRAY[0..1] OF P := [(x := [1]), (x := [2])];
  a : PA;
  r : ARRAY[0..7] OF D;
END_VAR
r[0] := b[0].x[0]; r[1] := b[0].x[1]; r[2] := b[1].x[0]; r[3] := b[1].x[1];
r[4] := a[0].x[0]; r[5] := a[0].x[1]; r[6] := a[1].x[0]; r[7] := a[1].x[1];
END_PROGRAM
`;

const STRUCT_GRID = `TYPE D : INT := 7; END_TYPE
TYPE P : STRUCT x : ARRAY[0..1] OF D; END_STRUCT END_TYPE
TYPE M2 : ARRAY[0..1, 0..1] OF P; END_TYPE
TYPE MA : ARRAY[0..1, 0..1] OF P := [[(x := [5]), (x := [6])], [(x := [7]), (x := [8])]]; END_TYPE
PROGRAM Main
VAR
  m : M2 := [[(x := [1]), (x := [2])], [(x := [3]), (x := [4])]];
  a : MA;
  r : ARRAY[0..15] OF D;
END_VAR
r[0] := m[0,0].x[0]; r[1] := m[0,0].x[1]; r[2] := m[0,1].x[0]; r[3] := m[0,1].x[1];
r[4] := m[1,0].x[0]; r[5] := m[1,0].x[1]; r[6] := m[1,1].x[0]; r[7] := m[1,1].x[1];
r[8] := a[0,0].x[0]; r[9] := a[0,0].x[1]; r[10] := a[0,1].x[0]; r[11] := a[0,1].x[1];
r[12] := a[1,0].x[0]; r[13] := a[1,0].x[1]; r[14] := a[1,1].x[0]; r[15] := a[1,1].x[1];
END_PROGRAM
`;

const TEST_ST = `TEST 'a typed variable starts at its type default'
  VAR d1 : D; END_VAR
  ASSERT_EQ(d1, 7);
END_TEST
TEST 'a struct initializer partial list in a test'
  VAR s : H := (f := [4]); END_VAR
  ASSERT_EQ(s.f[0], 4);
  ASSERT_EQ(s.f[1], 7);
  ASSERT_EQ(s.f[2], 7);
END_TEST
TEST 'an array variable takes its element defaults'
  VAR a : ARRAY[0..2] OF D; b : AD2; c : T2 := [6]; END_VAR
  ASSERT_EQ(a[0], 7);
  ASSERT_EQ(b[1], 7);
  ASSERT_EQ(c[0], 6);
  ASSERT_EQ(c[1], 7);
END_TEST
TEST 'renamed unit types keep their defaults'
  VAR fb : SEL := (x := [4]); s : EQ := (f := [4]); END_VAR
  ASSERT_EQ(fb.m(), 477);
  ASSERT_EQ(s.f[1], 7);
  ASSERT_EQ(s.f[2], 7);
END_TEST
TEST 'a partial 2-D list and a subrange variable'
  VAR dd : ARRAY[0..1, 0..1] OF D := [[1, 2], [3]]; sb : SB; END_VAR
  ASSERT_EQ(dd[1,1], 7);
  ASSERT_EQ(sb, 5);
END_TEST
TEST 'arrays and nested arrays of struct initializers'
  VAR a : ARRAY[0..1] OF EQ := [(f := [4]), (f := [5])]; p : PA := [(f := [1]), (f := [2])];
      b : ARRAY[0..1, 0..1] OF EQ := [[(f := [3]), (f := [4])], [(f := [5]), (f := [6])]]; END_VAR
  ASSERT_EQ(a[0].f[1], 7);
  ASSERT_EQ(a[1].f[2], 7);
  ASSERT_EQ(p[0].f[1], 7);
  ASSERT_EQ(b[0,0].f[1], 7);
  ASSERT_EQ(b[1,1].f[2], 7);
END_TEST
`;

const TEST_SOURCE = `TYPE D : INT := 7; END_TYPE
TYPE H : STRUCT f : ARRAY[0..2] OF D; END_STRUCT END_TYPE
TYPE AD2 : ARRAY[0..2] OF D; END_TYPE
TYPE T2 : ARRAY[0..2] OF D := [1, 2, 3]; END_TYPE
TYPE EQ : STRUCT f : ARRAY[0..2] OF D; END_STRUCT END_TYPE
TYPE PA : ARRAY[0..1] OF EQ; END_TYPE
TYPE SB : INT(5..10); END_TYPE
FUNCTION_BLOCK SEL
VAR_INPUT x : ARRAY[0..2] OF D; END_VAR
METHOD m : INT
m := x[0] * 100 + x[1] * 10 + x[2];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM P
VAR x : INT; END_VAR
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 123: defaults kept in arrays and test variables",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-123-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const run = (source: string, count: number, testName: string): string => {
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    for (int i = 0; i < ${count}; ++i) std::cout << (i ? " " : "") << +(p.R[i]);
    std::cout << std::endl;
    return 0;
}
`;
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName,
        mainCode: main,
      }).trim();
    };

    it("completes partial lists in struct fields and array types", () => {
      expect(run(TYPE_DEFAULTS, 9, "s21_123_arrays")).toBe("4 7 7 5 7 7 6 7 7");
    });

    it("completes an array of STRUCT initializers and its type default", () => {
      const r = compile(ARRAY_OF_STRUCTS, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    for (int i = 0; i < 8; ++i) std::cout << (i ? " " : "") << +(p.R[i]);
    std::cout << std::endl;
    return 0;
}
`;
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_123_struct_arrays",
        mainCode: main,
      }).trim();
      expect(out).toBe("1 7 2 7 3 7 5 7");
    });

    it("completes row-nested 2-D arrays of struct initializers", () => {
      const r = compile(STRUCT_GRID, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    for (int i = 0; i < 16; ++i) std::cout << (i ? " " : "") << +(p.R[i]);
    std::cout << std::endl;
    return 0;
}
`;
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_123_struct_grid",
        mainCode: main,
      }).trim();
      expect(out).toBe("1 7 2 7 3 7 4 7 5 7 6 7 7 7 8 7");
    });

    it("leaves a pointer array's untouched elements null", () => {
      const source = `TYPE D : INT := 7; END_TYPE
VAR_GLOBAL g : D := 3; END_VAR
PROGRAM Main
VAR
  p : ARRAY[0..1] OF POINTER TO D := [ADR(g)];
  q : ARRAY[0..1] OF POINTER TO D;
  r : ARRAY[0..1] OF INT;
END_VAR
q[0] := p[0];
IF p[1] = 0 THEN r[0] := 1; ELSE r[0] := 2; END_IF
IF q[0] = 0 THEN r[1] := 1; ELSE r[1] := 2; END_IF
END_PROGRAM
`;
      expect(run(source, 2, "s21_123_pointer_array")).toBe("1 2");
    });

    it("completes row-nested arrays of array-of-STRUCT elements", () => {
      const source = `TYPE D : INT := 7; END_TYPE
TYPE P : STRUCT x : ARRAY[0..1] OF D; END_STRUCT END_TYPE
TYPE AR : ARRAY[0..1] OF P; END_TYPE
PROGRAM Main
VAR
  b : ARRAY[0..1,0..1] OF AR := [[[(x := [1])],[(x := [2])]],[[(x := [3])],[(x := [4])]]];
  c : ARRAY[0..1] OF AR := [[(x := [5])],[(x := [6])]];
  r : ARRAY[0..5] OF D;
END_VAR
r[0] := b[0,0][0].x[1]; r[1] := b[0,1][0].x[1]; r[2] := b[1,0][0].x[1]; r[3] := b[1,1][0].x[1];
r[4] := c[0][0].x[1]; r[5] := c[1][0].x[1];
END_PROGRAM
`;
      expect(run(source, 6, "s21_123_array_of_array_struct")).toBe(
        "7 7 7 7 7 7",
      );
    });

    it("completes rank-3 row-nested arrays of struct initializers", () => {
      const source = `TYPE D : INT := 7; END_TYPE
TYPE P : STRUCT x : ARRAY[0..1] OF D; END_STRUCT END_TYPE
PROGRAM Main
VAR
  m : ARRAY[0..1, 0..1, 0..1] OF P :=
    [[[(x := [1]), (x := [2])], [(x := [3]), (x := [4])]],
     [[(x := [5]), (x := [6])], [(x := [7]), (x := [8])]]];
  r : ARRAY[0..7] OF D;
END_VAR
r[0] := m[0,0,0].x[1]; r[1] := m[0,0,1].x[1]; r[2] := m[0,1,0].x[1]; r[3] := m[0,1,1].x[1];
r[4] := m[1,0,0].x[1]; r[5] := m[1,0,1].x[1]; r[6] := m[1,1,0].x[1]; r[7] := m[1,1,1].x[1];
END_PROGRAM
`;
      expect(run(source, 8, "s21_123_rank3")).toBe("7 7 7 7 7 7 7 7");
    });

    it("completes a partial list in a FUNCTION_BLOCK initializer", () => {
      expect(run(FB_INITIALIZER, 1, "s21_123_fb")).toBe("477");
    });

    it("initialises a test variable at its type default", () => {
      const out = runE2ETestPipeline({
        sourceST: TEST_SOURCE,
        testST: TEST_ST,
        testFileName: "s21-123.st",
        isTestBuild: true,
      });
      expect(out.stdout).toContain("6 tests, 6 passed, 0 failed");
    });
  },
);
