// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 119: a test file's SETUP and TEST VAR CONSTANT blocks
 * are read as constants and run.
 */
import { describe, it, expect } from "vitest";
import { runE2ETestPipeline, hasGpp } from "./test-helpers.js";

describe.skipIf(!hasGpp)("S21 item 119: a test file's VAR CONSTANT", () => {
  it("builds and runs with SETUP and TEST var constants", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `PROGRAM MAIN
VAR x : INT; END_VAR
x := 1;
END_PROGRAM
`,
      testST: `SETUP
VAR CONSTANT ks : INT := 2; END_VAR
END_SETUP
TEST 'reads test var constants'
VAR CONSTANT kt : INT := 3; END_VAR
VAR x : INT; END_VAR
x := ks + kt;
ASSERT_EQ(x, 5);
END_TEST
`,
      testFileName: "s21_119.test.st",
      tempDirPrefix: "strucpp-s21-119-",
    });
    expect(exitCode).toBe(0);
    expect(stdout).toContain("[PASS] reads test var constants");
  });

  it("runs a write through a test-local constant REFERENCE TO", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `PROGRAM MAIN
VAR x : INT; END_VAR
x := 1;
END_PROGRAM
`,
      testST: `TEST 'writes through a constant reference'
VAR y : INT := 0; END_VAR
VAR CONSTANT kr : REFERENCE TO INT := REF(y); END_VAR
kr := 5;
ASSERT_EQ(y, 5);
END_TEST
`,
      testFileName: "s21_119_ref.test.st",
      tempDirPrefix: "strucpp-s21-119-ref-",
    });
    expect(exitCode).toBe(0);
    expect(stdout).toContain("[PASS] writes through a constant reference");
  });
});
