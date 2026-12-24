// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: `f(NOT q => x)` (IEC 61131-3 Ed. 3, Param_Assign): x takes the
 * complement of the BOOL output q, for every callee, every kind of target, ENO, IL and
 * a test file. An output that is no BOOL is refused.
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

const BLOCKS = `TYPE Rec : STRUCT q : BOOL; w : WORD; END_STRUCT; Flag : BOOL; END_TYPE
INTERFACE Meter METHOD M : INT VAR_INPUT x : INT; END_VAR VAR_OUTPUT q : BOOL; END_VAR END_METHOD END_INTERFACE
FUNCTION F : INT VAR_INPUT x : INT; END_VAR VAR_OUTPUT q : BOOL; n : INT; END_VAR q := x > 3; n := x; F := x; END_FUNCTION
FUNCTION Fa : INT VAR_INPUT x : INT; END_VAR VAR_OUTPUT q : Flag; END_VAR q := x > 3; Fa := x; END_FUNCTION
FUNCTION_BLOCK B IMPLEMENTS Meter
VAR_INPUT x : INT; END_VAR VAR_OUTPUT q : BOOL; n : INT; END_VAR VAR held : BOOL; END_VAR
METHOD PUBLIC M : INT VAR_INPUT x : INT; END_VAR VAR_OUTPUT q : BOOL; END_VAR q := x > 3; M := x; END_METHOD
PROPERTY PUBLIC P : BOOL GET P := held; END_GET SET held := P; END_SET END_PROPERTY
q := x > 3; n := x;
ACTION Act : q := x > 3; END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK E VAR_INPUT EN : BOOL; END_VAR VAR_OUTPUT ENO : BOOL; END_VAR ENO := FALSE; END_FUNCTION_BLOCK
FUNCTION Fe : INT VAR_INPUT EN : BOOL; END_VAR VAR_OUTPUT ENO : BOOL; END_VAR ENO := FALSE; Fe := 1; END_FUNCTION
FUNCTION_BLOCK C
VAR_IN_OUT z : BOOL; a : ARRAY[*] OF BOOL; END_VAR VAR i : INT; b : B; END_VAR
i := F(x := 1, NOT q => z); b(x := 1, NOT q => a[1]); i := b.M(1, NOT q => a[0]);
END_FUNCTION_BLOCK
`;

/** Each body stores its answer in `ok`. */
const TRUE_WHEN_NEGATED: ReadonlyArray<readonly [string, string]> = [
  [
    "a FUNCTION",
    "i := F(x := 1, NOT q => r); i := F(5, NOT q => r2, n => k); ok := r AND NOT r2 AND k = 5;",
  ],
  [
    "a call in a condition",
    "IF F(x := 1, NOT q => r) = 1 THEN ok := r; END_IF",
  ],
  [
    "a call in a loop's condition",
    "r := TRUE; WHILE F(x := i, NOT q => r) < 5 DO i := i + 1; END_WHILE ok := NOT r;",
  ],
  ["an output of an alias", "i := Fa(1, NOT q => r); ok := r;"],
  [
    "a block",
    "b(x := 1, NOT q => r); b(x := 5, NOT q => r2); ok := r AND NOT r2;",
  ],
  ["an element of an array of blocks", "bs[1](x := 1, NOT q => r); ok := r;"],
  [
    "a block through a pointer",
    "pb := ADR(b); pb^(x := 1, NOT q => r); ok := r;",
  ],
  [
    "a METHOD",
    "i := b.M(x := 1, NOT q => r); b.M(x := 5, NOT q => r2); ok := r AND NOT r2;",
  ],
  [
    "a METHOD of an interface",
    "m := b; i := m.M(x := 1, NOT q => r); ok := r;",
  ],
  ["an ACTION", "b.Act(x := 1, NOT q => r); ok := r;"],
  [
    "a library FUNCTION and block",
    "i := Lf(1, NOT q => r); lib(x := 1, NOT q => r2); ok := r AND r2;",
  ],
  ["a bit", "i := F(1, NOT q => w.3); b(x := 1, NOT q => w.1); ok := w = 10;"],
  [
    "a member and an element",
    "i := 1; i := F(1, NOT q => s.q); b(x := 1, NOT q => a[i]); ok := s.q AND a[1];",
  ],
  ["a dereference", "p := ADR(r); i := F(1, NOT q => p^); ok := r;"],
  [
    "a PROPERTY",
    "i := F(1, NOT q => b.P); b(x := 1, NOT q => bs[0].P); ok := b.P AND bs[0].P;",
  ],
  ["in/outs", "c(z := r, a := a); ok := r AND a[0] AND a[1];"],
  [
    "ENO of a FUNCTION",
    "i := F(EN := FALSE, x := 5, NOT ENO => r); i := F(x := 5, NOT ENO => r2); ok := r AND NOT r2;",
  ],
  ["ENO of a block", "b(EN := FALSE, x := 5, NOT ENO => r); ok := r;"],
  [
    "ENO of a block that runs",
    "b(EN := i = 0, x := 5, NOT ENO => r, q => r2); ok := r2 AND NOT r;",
  ],
  [
    "a declared ENO",
    "e(EN := FALSE, NOT ENO => r); e(EN := TRUE, NOT ENO => r2); i := Fe(EN := FALSE, NOT ENO => w.1); i := Fe(EN := TRUE, NOT ENO => w.2); ok := r AND r2 AND w = 6;",
  ],
];

describe.skipIf(!hasGpp)("negated outputs", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-negated-"));
    pchPath = createPCH(tempDir);
  }, 60000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Runs each program once and returns its `ok`. */
  function run(
    source: string,
    programs: readonly string[],
    options: Partial<CompileOptions>,
    testName: string,
  ): string[] {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
${programs.map((p) => `{ Program_${p} p; p.run(); std::cout << (p.OK.get() ? 1 : 0) << "\\n"; }`).join("\n")}
}`,
      testName,
    })
      .trim()
      .split(/\r?\n/);
  }

  it("stores the complement for every callee and target", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION Lf : INT VAR_INPUT x : INT; END_VAR VAR_OUTPUT q : BOOL; END_VAR q := x > 3; Lf := x; END_FUNCTION
FUNCTION_BLOCK Lb VAR_INPUT x : INT; END_VAR VAR_OUTPUT q : BOOL; END_VAR q := x > 3; END_FUNCTION_BLOCK`,
          fileName: "l.st",
        },
      ],
      { name: "negated", version: "1.0.0", namespace: "Negated" },
    );
    expect(lib.success).toBe(true);
    const programs = TRUE_WHEN_NEGATED.map(
      ([, body], i) => `PROGRAM T${i}
VAR b : B; bs : ARRAY[0..1] OF B; pb : POINTER TO B; m : Meter; c : C; e : E; lib : Lb; s : Rec; a : ARRAY[0..1] OF BOOL;
w : WORD; p : POINTER TO BOOL; i : INT; k : INT; r : BOOL; r2 : BOOL; ok : BOOL; END_VAR
${body}
END_PROGRAM`,
    );
    const output = run(
      `${BLOCKS}${programs.join("\n")}`,
      TRUE_WHEN_NEGATED.map((_, i) => `T${i}`),
      { libraries: [lib.archive] },
      "callees",
    );
    expect(TRUE_WHEN_NEGATED.map(([name], i) => [name, output[i]])).toEqual(
      TRUE_WHEN_NEGATED.map(([name]) => [name, "1"]),
    );
  }, 60000);

  it("is taken under iec-3 and in IL", () => {
    expect(
      run(
        `FUNCTION_BLOCK B VAR_INPUT x : INT; END_VAR VAR_OUTPUT q : BOOL; END_VAR
LD x
GT 3
ST q
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; r : BOOL; r2 : BOOL; ok : BOOL; END_VAR
CAL b(x := 1, NOT q => r)
CAL b(x := 5, NOT q => r2)
LD r
ANDN r2
ST ok
END_PROGRAM`,
        ["MAIN"],
        { dialect: "iec-3" },
        "il",
      ),
    ).toEqual(["1"]);
  }, 60000);

  it("is taken in a test file", () => {
    const { stdout } = runE2ETestPipeline({
      sourceST: BLOCKS,
      testST: `TEST 'negated'
VAR b : B; i : INT; r : BOOL; END_VAR
i := F(x := 1, NOT q => r); ASSERT_TRUE(r);
b(x := 5, NOT q => r); ASSERT_FALSE(r);
i := b.M(x := 1, NOT q => r); ASSERT_TRUE(r);
END_TEST`,
      testFileName: "negated_test.st",
      isTestBuild: true,
      tempDirPrefix: "strucpp-negated-test-",
    });
    expect(stdout).toContain("[PASS]");
    expect(stdout).not.toContain("[FAIL]");
  }, 60000);
});

describe("refused negations", () => {
  const errors = (body: string): string[] =>
    compile(
      `${BLOCKS}PROGRAM Main VAR b : B; i : INT; r : BOOL; END_VAR ${body} END_PROGRAM`,
    ).errors.map((e) => e.message);

  it.each(["b(x := 1, NOT n => i);", "i := F(1, NOT n => i);"])(
    "refuses an output that is no BOOL: %s",
    (body) => {
      expect(errors(body)).toEqual([
        "NOT before the output 'n': only a BOOL output is captured negated",
      ]);
    },
  );

  it("keeps NOT before an input and a doubled NOT errors, and a negated value a value", () => {
    expect(errors("b(NOT x := 5);")).not.toEqual([]);
    expect(errors("b(x := 1, NOT NOT q => r);")).not.toEqual([]);
    expect(errors("r := AND(NOT r, r);")).toEqual([]);
  });
});
