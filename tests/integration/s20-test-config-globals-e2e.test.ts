// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a TEST, SETUP or TEARDOWN naming a CONFIGURATION global (`VAR_GLOBAL`
 * inside CONFIGURATION or RESOURCE) was refused as "Undeclared variable". It
 * now reaches the one global the program reads, through the accessors a
 * VAR_EXTERNAL uses (`read`/`write`/`with_lock`, under the global's lock in a
 * STRUCPP_THREADED build): a scalar, a STRUCT, an array, a `REFERENCE TO` and
 * a RESOURCE global, its state carried from one test to the next. A test
 * variable of the name hides it; a CONSTANT one is not written.
 */

import { describe, it, expect } from "vitest";
import { compile, parseTestFile, analyzeTestFile } from "../../src/index.js";
import { hasGpp, runE2ETestPipeline } from "./test-helpers.js";

const SOURCE = `TYPE Pt : STRUCT x : INT; y : INT; END_STRUCT END_TYPE
PROGRAM P
VAR_EXTERNAL g : INT; s : Pt; a : ARRAY[1..3] OF INT; ri : REFERENCE TO INT; rg : INT; END_VAR
VAR n : INT; sx : INT; a2 : INT; r : INT; END_VAR
g := g + 1; sx := s.x; a2 := a[2]; n := g;
IF __ISVALIDREF(ri) THEN r := ri; END_IF
rg := rg + 10;
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL
  g : INT := 5;
  s : Pt := (x := 1, y := 2);
  a : ARRAY[1..3] OF INT := [1, 2, 3];
  ri : REFERENCE TO INT;
END_VAR
VAR_GLOBAL CONSTANT k : INT := 3; END_VAR
RESOURCE R ON PLC
VAR_GLOBAL rg : INT := 3; END_VAR
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM i WITH t : P;
END_RESOURCE
END_CONFIGURATION`;

const TESTS = `
SETUP
  VAR base : INT := g; END_VAR
  s.y := s.y + 1;
END_SETUP
TEARDOWN
  a[1] := a[1] + 100;
END_TEARDOWN
TEST 'first'
  VAR p : P; kk : INT := k; END_VAR
  ASSERT_EQ(base, 5);
  ASSERT_EQ(kk, 3);
  ASSERT_EQ(g, 5);
  g := 7;
  s.x := 40;
  a[2] := 20;
  ri REF= g;
  ASSERT_EQ(ri, 7);
  ri := 8;
  ASSERT_EQ(g, 8);
  p();
  ASSERT_EQ(p.n, 9);
  ASSERT_EQ(p.sx, 40);
  ASSERT_EQ(p.a2, 20);
  ASSERT_EQ(p.r, 9);
  ASSERT_EQ(rg, 13);
  ASSERT_EQ(s.y, 3);
END_TEST
TEST 'second'
  VAR g : INT := 1; END_VAR
  ASSERT_EQ(g, 1);
  ASSERT_EQ(a[1], 101);
  ASSERT_EQ(s.x, 40);
  ASSERT_EQ(s.y, 4);
  ASSERT_EQ(ri, 9);
  ASSERT_EQ(base, 9);
  rg := rg + 1;
  ASSERT_EQ(rg, 14);
END_TEST
`;

describe.skipIf(!hasGpp)(
  "S20 item 63: a CONFIGURATION global in a TEST",
  () => {
    for (const [mode, cxxFlags] of [
      ["", []],
      [" (STRUCPP_THREADED)", ["-DSTRUCPP_THREADED", "-pthread"]],
    ] as const) {
      it(`reads and writes the program's one instance${mode}`, () => {
        const { stdout, exitCode } = runE2ETestPipeline({
          sourceST: SOURCE,
          testST: TESTS,
          testFileName: "test_config_globals.st",
          isTestBuild: true,
          tempDirPrefix: "strucpp-s20-testcfgglob-",
          passSourceAst: true,
          cxxFlags: [...cxxFlags],
        });
        expect(stdout).toContain("2 passed");
        expect(exitCode).toBe(0);
      });
    }
  },
);

describe("S20 item 63: a CONFIGURATION global in a TEST (analysis)", () => {
  const analyzeTests = (testST: string): string[] => {
    const result = compile(SOURCE, { isTestBuild: true });
    expect(result.errors).toEqual([]);
    const parsed = parseTestFile(testST.toUpperCase(), "t.st");
    expect(parsed.errors).toEqual([]);
    return analyzeTestFile(
      parsed.testFile!,
      result.symbolTables!,
      result.ast,
    ).errors.map((e) => e.message);
  };

  it("refuses a write to a CONSTANT one", () => {
    expect(analyzeTests("TEST 'c'\n  k := 1;\nEND_TEST\n")).toEqual([
      "Cannot assign to CONSTANT variable 'k'",
    ]);
  });

  it("still refuses an undeclared name", () => {
    expect(analyzeTests("TEST 'u'\n  zz := 1;\nEND_TEST\n")).toEqual([
      "Undeclared variable 'ZZ'",
    ]);
  });
});
