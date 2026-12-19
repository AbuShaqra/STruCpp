// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 119: a test file's own VAR CONSTANT is a constant: its block
 * keeps CONSTANT, and writes, REF=, ADR and VAR_IN_OUT binding on it are
 * refused.
 */
import { describe, it, expect } from "vitest";
import { compile, parseTestFile, analyzeTestFile } from "../../src/index.js";
import { uppercaseSource } from "../../src/frontend/lexer.js";

const SOURCE = `TYPE Point : STRUCT x : INT; y : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK H
VAR d : INT; rc : REFERENCE TO INT; END_VAR
d := d;
END_FUNCTION_BLOCK
FUNCTION_BLOCK KFB
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK REFIN
VAR_INPUT r : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT EXT : INT := 2; END_VAR
FUNCTION Inc : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; Inc := x;
END_FUNCTION
PROGRAM MAIN
VAR x : INT; END_VAR
END_PROGRAM
`;

const testAnalysis = (test: string) => {
  const result = compile(SOURCE, { headerFileName: "generated.hpp" });
  expect(result.errors).toEqual([]);
  const parsed = parseTestFile(uppercaseSource(test), "t.test.st", {});
  expect(parsed.errors).toEqual([]);
  return analyzeTestFile(parsed.testFile!, result.symbolTables!, result.ast);
};

const testErrors = (test: string): string[] =>
  testAnalysis(test).errors.map((e) => `${e.line}:${e.column} ${e.message}`);

const testWarnings = (test: string): string[] =>
  testAnalysis(test).warnings.map((e) => `${e.line}:${e.column} ${e.message}`);

describe("S21 item 119: a test file's VAR CONSTANT", () => {
  it("keeps CONSTANT on the test var block", () => {
    const parsed = parseTestFile(
      uppercaseSource(`TEST 'a'
VAR CONSTANT kn : INT := 1; END_VAR
END_TEST`),
      "t.test.st",
      {},
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.testFile!.testCases[0]!.varBlocks[0]!.isConstant).toBe(true);
  });

  it("refuses writes and references to a test-local VAR CONSTANT", () => {
    expect(
      testErrors(`TEST 'a'
VAR CONSTANT kn : INT := 1; END_VAR
kn := 3;
END_TEST`),
    ).toEqual(["3:1 Cannot assign to CONSTANT variable 'KN'"]);
    expect(
      testErrors(`TEST 'b'
VAR CONSTANT kh : H := (d := 1); END_VAR
VAR y : INT; END_VAR
kh.rc REF= y;
END_TEST`),
    ).toEqual([
      "4:1 REF= cannot rebind 'KH.rc': the reference is part of a constant",
    ]);
    expect(
      testErrors(`TEST 'c'
VAR CONSTANT kn : INT := 1; END_VAR
VAR p : POINTER TO INT; k : INT; END_VAR
p := ADR(kn);
k := Inc(kn);
END_TEST`),
    ).toEqual([
      "4:10 ADR() cannot take the constant 'KN': a write through the address would change it",
      "5:10 VAR_IN_OUT 'x' must be bound to a variable, not the constant 'KN'",
    ]);
    expect(
      testErrors(`TEST 'd'
VAR CONSTANT kf : KFB := (i := 0); END_VAR
kf(i := 1);
END_TEST`),
    ).toEqual([
      "3:1 Cannot call the CONSTANT function block instance 'KF': a call changes its inputs, outputs and state",
    ]);
    expect(
      testErrors(`SETUP
VAR CONSTANT ks : INT := 2; END_VAR
ks := 5;
END_SETUP
TEST 'e'
END_TEST`),
    ).toEqual(["3:1 Cannot assign to CONSTANT variable 'KS'"]);
  });

  it("warns on a test-local VAR CONSTANT without an initializer and allows reading it", () => {
    expect(
      testErrors(`TEST 'a'
VAR CONSTANT kn : INT; END_VAR
END_TEST`),
    ).toEqual([]);
    expect(
      testWarnings(`TEST 'a'
VAR CONSTANT kn : INT; END_VAR
END_TEST`),
    ).toEqual([
      "2:14 CONSTANT variable 'KN' has no initializer; it gets the default value of its type",
    ]);
    expect(
      testErrors(`TEST 'b'
VAR CONSTANT kn : INT := 1; END_VAR
VAR x : INT; END_VAR
x := kn + 1;
ASSERT_EQ(x, 2);
END_TEST`),
    ).toEqual([]);
  });

  it("checks reference inputs and members through a test-local constant", () => {
    expect(
      testErrors(`TEST 'refin'
VAR CONSTANT kn : INT := 1; END_VAR
VAR rf : REFIN; END_VAR
rf(r := kn);
END_TEST`),
    ).toEqual([
      "4:9 REFERENCE TO input 'r' needs a variable to refer to, not a constant",
    ]);
    expect(
      testErrors(`TEST 'external'
VAR_EXTERNAL CONSTANT EXT : INT; END_VAR
END_TEST`),
    ).toEqual([]);
    expect(
      testErrors(`TEST 'member struct'
VAR CONSTANT ks : Point := (x := 1, y := 2); END_VAR
VAR x : INT; END_VAR
x := ks.nosuch;
END_TEST`),
    ).toEqual(["4:6 STRUCT 'Point' has no member 'NOSUCH'"]);
    expect(
      testErrors(`TEST 'member program'
VAR CONSTANT p : MAIN := (x := 1); END_VAR
VAR y : INT; END_VAR
y := p.zz;
END_TEST`),
    ).toEqual(["4:6 PROGRAM MAIN has no variable 'ZZ'"]);
  });
});
