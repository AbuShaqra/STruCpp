// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: item 132 test-file declarations — ARRAY bounds naming a source or test
 * constant, an array of arrays, and library-namespace names (`LIB.X`), built
 * with g++ and run.
 */
import { describe, it, expect } from "vitest";
import { compileStlib } from "../../src/index.js";
import { hasGpp, runE2ETestPipeline } from "./test-helpers.js";

describe.skipIf(!hasGpp)(
  "S21 item 132: test-file declarations, built and run",
  () => {
    it("runs named array bounds and arrays of arrays in a test file", () => {
      const { stdout, exitCode } = runE2ETestPipeline({
        sourceST: `VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := 1;
END_PROGRAM
`,
        testST: `SETUP
VAR CONSTANT S : INT := 2; END_VAR
VAR sa : ARRAY[0..1] OF ARRAY[0..S] OF INT; END_VAR
END_SETUP
TEST 'named bounds and arrays of arrays'
VAR CONSTANT M : INT := 2; END_VAR
VAR
  a : ARRAY[0..N] OF INT;
  b : ARRAY[0..1] OF ARRAY[0..M-1] OF INT;
  c : ARRAY[0..1] OF ARRAY[0..N-1] OF INT := [[1, 2], [3, 4]];
END_VAR
a[2] := 7;
b[1][1] := 9;
sa[0][1] := 3;
ASSERT_TRUE(UPPER_BOUND(a, 1) = 3);
ASSERT_TRUE(UPPER_BOUND(b[0], 1) = 1);
ASSERT_TRUE(UPPER_BOUND(sa[0], 1) = 2);
ASSERT_EQ(a[2], 7);
ASSERT_EQ(b[1][1], 9);
ASSERT_EQ(sa[0][1], 3);
ASSERT_EQ(c[1][1], 4);
END_TEST
`,
        testFileName: "s21_132_arrays.test.st",
        isTestBuild: true,
        tempDirPrefix: "strucpp-s21-132-arrays-",
      });
      expect(exitCode, stdout).toBe(0);
      expect(stdout).toContain("[PASS] named bounds and arrays of arrays");
    });

    it("runs a test file that names a library through its namespace", () => {
      const lib = compileStlib(
        [
          {
            source: `FUNCTION LF : INT
LF := 9;
END_FUNCTION
FUNCTION_BLOCK LFB
VAR_INPUT v : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := v + 1;
END_FUNCTION_BLOCK
TYPE LT : INT; END_TYPE
VAR_GLOBAL lg : INT := 4; END_VAR`,
            fileName: "l.st",
          },
        ],
        { name: "mylib", version: "1.0.0", namespace: "mylib" },
      );
      expect(lib.errors).toEqual([]);
      const { stdout, exitCode } = runE2ETestPipeline({
        sourceST: `PROGRAM Main VAR x : INT; END_VAR x := 1; END_PROGRAM
`,
        testST: `TEST 'library namespaces'
VAR z : INT; t : mylib.LT; fb : mylib.LFB; END_VAR
z := mylib.LF();
fb(v := 2);
ASSERT_EQ(z, 9);
ASSERT_EQ(fb.o, 3);
ASSERT_EQ(mylib.lg, 4);
END_TEST
`,
        testFileName: "s21_132_lib.test.st",
        compileOptions: { libraries: [lib.archive] },
        testFeatures: ["+library_namespaces"],
        isTestBuild: true,
        tempDirPrefix: "strucpp-s21-132-lib-",
      });
      expect(exitCode, stdout).toBe(0);
      expect(stdout).toContain("[PASS] library namespaces");
    });
  },
);
