// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (test runner), S21 item 112: test-file declarations that failed g++:
 * member store through a REFERENCE TO STRUCT, STRUCT field named like its FB
 * type, POINTER TO FB, alias of REFERENCE TO FB, alias of INTERFACE.
 */
import { describe, it, expect } from "vitest";
import { hasGpp, runE2ETestPipeline } from "./test-helpers.js";

const SOURCE = `
FUNCTION_BLOCK FB
VAR_INPUT v : DINT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := v + 1;
END_FUNCTION_BLOCK
TYPE R_FB : REFERENCE TO FB; END_TYPE
TYPE R_FB_A : R_FB; END_TYPE
TYPE ST : STRUCT a : DINT; fb : FB; END_STRUCT END_TYPE
INTERFACE I
METHOD M : DINT
END_METHOD
END_INTERFACE
TYPE IA : I; END_TYPE
PROGRAM Main
VAR s : ST; r : INT; END_VAR
r := 1;
END_PROGRAM
`;

const TEST = `
TEST 'struct field named like its FB type'
  VAR s : ST; END_VAR
  s.fb(3);
  ASSERT_EQ(s.fb.o, 4);
END_TEST
TEST 'member store through reference to struct'
  VAR st : ST; r : REFERENCE TO ST; END_VAR
  r REF= st;
  r.a := 7;
  ASSERT_EQ(st.a, 7);
END_TEST
TEST 'pointer to FB'
  VAR f : FB; p : POINTER TO FB; END_VAR
  p := ADR(f);
  p^(4);
  ASSERT_EQ(f.o, 5);
END_TEST
TEST 'reference to FB alias chain'
  VAR f : FB; ra : R_FB_A; END_VAR
  ra REF= f;
  ra(3);
  ASSERT_EQ(f.o, 4);
END_TEST
TEST 'interface alias variable'
  VAR ia : IA; END_VAR
  ASSERT_TRUE(ia = 0);
END_TEST
`;

describe.skipIf(!hasGpp)(
  "S21 item 112: test-file declarations build and run",
  () => {
    it("runs every declaration form", () => {
      const { stdout, exitCode } = runE2ETestPipeline({
        sourceST: SOURCE,
        testST: TEST,
        testFileName: "test_decls.st",
        isTestBuild: true,
        tempDirPrefix: "strucpp-s21-112-",
      });
      expect(stdout).toContain("5 tests, 5 passed, 0 failed");
      expect(exitCode).toBe(0);
    });
  },
);
