// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (test runner), S21 item 111: a test file invokes an FB held in a
 * STRUCT (positional, nested, through a REFERENCE TO), an FB array element
 * of `MAIN`, and an FB instance whose variable is named like its type apart
 * from case; builds with g++ and runs.
 */
import { describe, it, expect } from "vitest";
import { hasGpp, runE2ETestPipeline } from "./test-helpers.js";

const SOURCE = `
FUNCTION_BLOCK P
VAR_INPUT v : DINT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := v + 1;
END_FUNCTION_BLOCK
TYPE ST : STRUCT p : P; END_STRUCT END_TYPE
TYPE NS : STRUCT inner : ST; END_STRUCT END_TYPE
FUNCTION_BLOCK G
VAR_INPUT v : DINT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := v + 2;
END_FUNCTION_BLOCK
PROGRAM Main
VAR fbs : ARRAY[0..1] OF P; END_VAR
fbs[1](4);
END_PROGRAM
`;

const TEST = `
TEST 'fb in struct array positional'
  VAR sa : ARRAY[0..1] OF ST; r : DINT; END_VAR
  sa[1].p(4);
  r := sa[1].p.o;
  ASSERT_EQ(r, 5);
END_TEST
TEST 'fb nested'
  VAR ns : NS; END_VAR
  ns.inner.p(7);
  ASSERT_EQ(ns.inner.p.o, 8);
END_TEST
TEST 'fb through reference to struct'
  VAR st : ST; rp : REFERENCE TO ST; END_VAR
  rp REF= st;
  rp.p(3);
  ASSERT_EQ(st.p.o, 4);
END_TEST
TEST 'fb array element of Main'
  VAR m : Main; END_VAR
  m.fbs[1](5);
  ASSERT_EQ(m.fbs[1].o, 6);
END_TEST
TEST 'main fb array element by name'
  MAIN.FBS[1](5);
  ASSERT_EQ(MAIN.FBS[1].O, 6);
END_TEST
TEST 'variable named like fb type apart from case'
  VAR g : G; h : G; END_VAR
  g(3);
  h(4);
  ASSERT_EQ(g.o, 5);
  ASSERT_EQ(h.o, 6);
END_TEST
TEST 'array and ref of fb named like type'
  VAR g : G; a : ARRAY[0..1] OF G; r : REFERENCE TO G; END_VAR
  g(3);
  a[1](4);
  r REF= g;
  r(5);
  ASSERT_EQ(g.o, 7);
END_TEST
`;

describe.skipIf(!hasGpp)(
  "S21 item 111: test-file FB calls build and run",
  () => {
    it("runs every call form", () => {
      const { stdout, exitCode } = runE2ETestPipeline({
        sourceST: SOURCE,
        testST: TEST,
        testFileName: "test_calls.st",
        isTestBuild: true,
        tempDirPrefix: "strucpp-s21-111-",
      });
      expect(stdout).toContain("7 tests, 7 passed, 0 failed");
      expect(exitCode).toBe(0);
    });
  },
);
