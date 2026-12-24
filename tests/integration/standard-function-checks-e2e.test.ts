// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: calls of the standard functions, built with g++ and run: BOOL
 * expressions and subranges as arguments, dates as ANY_ELEMENTARY, the chained
 * power, negated outputs and function forms in constants. What the compiler
 * refuses of them is in tests/semantic/standard-function-arguments.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

/** An expression, its type, and the value (as C++ prints it) it has to give. */
type Row = readonly [type: string, expression: string, value: string];

let tempDir = "";
let pchPath = "";
let runs = 0;

/** Stores each row's expression in a variable of Main and returns their values. */
function values(
  declarations: string,
  rows: readonly Row[],
  pous = "",
  options: Partial<CompileOptions> = {},
): string[] {
  const vars = rows.map(([type], i) => `res${i} : ${type};`).join("\n");
  const body = rows.map(([, e], i) => `res${i} := ${e};`).join("\n");
  const result = compile(
    `${pous}\nPROGRAM Main\nVAR ${declarations}\n${vars}\nEND_VAR\n${body}\nEND_PROGRAM\n`,
    { headerFileName: "generated.hpp", ...options },
  );
  expect(result.errors.map((e) => e.message)).toEqual([]);
  const prints = rows
    .map((_, i) => `std::cout << +iec_unwrap(p.RES${i}) << "\\n";`)
    .join("\n");
  const output = compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() { Program_MAIN p; p.run();
${prints}
}`,
    testName: `functions${runs++}`,
  });
  return output.trim().split(/\r?\n/);
}

const expected = (rows: readonly Row[]): string[] => rows.map((r) => r[2]);

describe.skipIf(!hasGpp)("standard function calls", () => {
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-std-checks-"));
    pchPath = createPCH(tempDir);
  }, 60000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("takes BOOL expressions beside BOOL variables in AND, OR and XOR", () => {
    const rows: Row[] = [
      ["BOOL", "AND(b, i > 3)", "1"],
      ["BOOL", "AND(i > 9, b)", "0"],
      ["BOOL", "OR(f, w.2)", "1"],
      ["BOOL", "XOR(b, NOT b)", "1"],
      ["BOOL", "AND(b, f OR b, w.2)", "1"],
      ["BOOL", "AND(IN1 := b, IN2 := i > 3)", "1"],
      ["BOOL", "AND(i > 3, Yes())", "1"],
      ["BOOL", "OR(ali, i = 9)", "1"],
      ["BOOL", "AND(EN := TRUE, IN1 := b, IN2 := i > 9)", "0"],
      ["BOOL", "field.q", "1"],
      ["BOOL", "field.p", "1"],
      ["BOOL", "typed", "0"],
      ["BOOL", "elements[1]", "1"],
      ["BOOL", "block.x", "1"],
      ["BOOL", "block.Both(i > 3)", "1"],
    ];
    expect(
      values(
        `b : BOOL := TRUE; f : BOOL; i : INT := 5; w : WORD := 4; ali : Flag := TRUE; field : Fields; typed : Typed;
         elements : ARRAY[0..1] OF BOOL := [AND(TRUE, 3 > 4), XOR(TRUE, 1 = 2)]; block : Block := (x := AND(TRUE, 3 > 2));`,
        rows,
        `TYPE Flag : BOOL; Typed : BOOL := AND(TRUE, 3 > 4);
Fields : STRUCT q : BOOL := AND(TRUE, 3 > 2); p : BOOL := OR(NOT TRUE, 3 > 2, NOT(TRUE)); END_STRUCT; END_TYPE
FUNCTION Yes : BOOL Yes := TRUE; END_FUNCTION
FUNCTION_BLOCK Block
VAR_INPUT x : BOOL; END_VAR
METHOD PUBLIC Both : BOOL VAR_INPUT c : BOOL; END_VAR Both := AND(c, x = TRUE); END_METHOD
END_FUNCTION_BLOCK`,
      ),
    ).toEqual(expected(rows));
  }, 60000);

  it("takes BOOL expressions in AND in a test file", () => {
    const { stdout } = runE2ETestPipeline({
      sourceST: "PROGRAM Dummy END_PROGRAM",
      testST: `TEST 'and'
VAR b : BOOL := TRUE; i : INT := 5; END_VAR
ASSERT_TRUE(AND(b, i > 3));
ASSERT_FALSE(OR(NOT b, i > 9));
END_TEST`,
      testFileName: "and_test.st",
      isTestBuild: true,
      tempDirPrefix: "strucpp-and-",
    });
    expect(stdout).toContain("[PASS]");
    expect(stdout).not.toContain("[FAIL]");
  }, 60000);

  it("takes a subrange beside another type in the arithmetic functions", () => {
    const rows: Row[] = [
      ["INT", "ADD(s, i)", "9"],
      ["INT", "SUB(s, i)", "1"],
      ["INT", "MUL(i, s)", "20"],
      ["INT", "DIV(s, i)", "1"],
      ["INT", "MOD(s, i)", "1"],
      ["INT", "ADD(s, 1, 1)", "7"],
      ["DINT", "ADD(s, 70000)", "70005"],
      ["REAL", "ADD(s, re)", "6.5"],
      ["DINT", "ADD(u, d)", "100009"],
      ["INT", "ADD(s, s)", "10"],
      ["INT", "MOD(ali, i)", "2"],
      ["INT", "ADD(elements[1], i)", "8"],
      ["INT", "ADD(EN := TRUE, IN1 := s, IN2 := i)", "9"],
      ["INT", "MAX(s, i, i)", "5"],
      ["INT", "MIN(s, i, 7)", "4"],
    ];
    expect(
      values(
        `s : Sr := 5; u : Ur := 9; ali : Ar := 6; elements : ARRAY[0..1] OF Sr := [3, 4]; i : INT := 4; re : REAL := 1.5; d : DINT := 100000;`,
        rows,
        "TYPE Sr : INT(0..100); Ur : UDINT(0..100); Ar : Sr; END_TYPE",
      ),
    ).toEqual(expected(rows));
  }, 60000);

  it("compares and selects among TOD and DT values", () => {
    const rows: Row[] = [
      ["BOOL", "GT(b, a)", "1"],
      ["BOOL", "LE(b, a)", "0"],
      ["BOOL", "LT(a, b, TOD#02:00:00)", "1"],
      ["BOOL", "EQ(b, TOD#01:00:00)", "1"],
      ["BOOL", "NE(x, y)", "1"],
      ["TOD", "MAX(a, b)", "3600000"],
      ["TOD", "MIN(ali, b, tl)", "3600000"],
      ["TOD", "LIMIT(a, ali, b)", "3600000"],
      ["LTOD", "MAX(b, LTOD#03:00:00)", "10800000000000"],
      ["DT", "MAX(x, y)", "1609459200"],
      ["DT", "LIMIT(x, DT#2019-01-01-00:00:00, y)", "1577836800"],
    ];
    expect(
      values(
        `a : TOD; b : TOD := TOD#01:00:00; ali : Clock := TOD#06:00:00; tl : TIME_OF_DAY := TOD#07:00:00;
         x : DT := DT#2020-01-01-00:00:00; y : DATE_AND_TIME := DT#2021-01-01-00:00:00;`,
        rows,
        "TYPE Clock : TOD; END_TYPE",
      ),
    ).toEqual(expected(rows));
  }, 60000);

  it("evaluates a chained power from the left", () => {
    const rows: Row[] = [
      ["REAL", "a ** 3.0 ** 2.0", "64"],
      ["REAL", "a ** (3.0 ** 2.0)", "512"],
      ["DINT", "i ** 2 ** 2 ** 2", "256"],
      ["REAL", "3.0 * a ** 2.0 ** -1.0 + 1.0", "1.75"],
      ["DINT", "fixed", "64"],
      ["REAL", "field.x", "64"],
      ["REAL", "Lp(2.0)", "80"],
    ];
    const lib = compileStlib(
      [
        {
          source: `FUNCTION Lp : REAL
VAR_INPUT x : REAL; y : REAL := 2.0 ** 3.0 ** 2.0; END_VAR
Lp := x ** 2.0 ** 2.0 + y;
END_FUNCTION`,
          fileName: "lp.st",
        },
      ],
      { name: "powers", version: "1.0.0", namespace: "Powers" },
    );
    expect(lib.success).toBe(true);
    expect(
      values(
        "a : REAL := 2.0; i : INT := 2; fixed : DINT := 2 ** 3 ** 2; field : Fields;",
        rows,
        "TYPE Fields : STRUCT x : REAL := 2.0 ** 3.0 ** 2.0; END_STRUCT; END_TYPE",
        { libraries: [lib.archive] },
      ),
    ).toEqual(expected(rows));
  }, 60000);

  it("folds the function forms of the operators in constants and CASE labels", () => {
    const rows: Row[] = [
      ["DINT", "UPPER_BOUND(m, 1)", "3"],
      ["DINT", "UPPER_BOUND(n, 1)", "7"],
      ["DINT", "UPPER_BOUND(o, 1)", "15"],
      ["DINT", "UPPER_BOUND(q, 1)", "5"],
      ["DINT", "UPPER_BOUND(z, 1)", "0"],
      ["DINT", "LOWER_BOUND(low, 1)", "-3"],
      ["INT", "Pick(3)", "1"],
      ["INT", "Pick(5)", "2"],
      ["INT", "Pick(9)", "2"],
      ["INT", "Pick(4)", "3"],
      ["INT", "Pick(20)", "4"],
    ];
    expect(
      values(
        `m : ARRAY[0..MOD(7, 4)] OF INT; n : ARRAY[0..OR(MOVE(4), XOR(1, 2), 1)] OF INT; o : ARRAY[0..NOT(BYTE#16#F0)] OF INT;
         q : ARRAY[0..SEL(AND(TRUE, 3 > 2), 1, 5)] OF INT; z : ARRAY[0..MOD(7, 0)] OF INT; low : ARRAY[MOD(-7, 4)..0] OF INT;`,
        rows,
        `FUNCTION Pick : INT VAR_INPUT i : INT; END_VAR
CASE i OF
  MOD(7, 4): Pick := 1;
  AND(7, 5), OR(8, 1): Pick := MOD(6, 4);
  6 AND MOD(12, 8): Pick := 3;
ELSE Pick := 4;
END_CASE
END_FUNCTION`,
      ),
    ).toEqual(expected(rows));
  }, 60000);
});
