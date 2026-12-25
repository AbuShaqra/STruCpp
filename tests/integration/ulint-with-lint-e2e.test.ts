// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** ULINT and LINT add and subtract as LINT in either order; an input left out of a call has its default (g++). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

describe.skipIf(!hasGpp)("values", () => {
  let dir: string;
  let pchPath: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ulint-lint-"));
    pchPath = createPCH(dir);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (name: string, source: string, options = {}): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  std::cout << (double)p.A.get() << ' ' << (double)p.B.get() << ' ' << (double)p.C.get() << ' ' << (double)p.D.get();
}`,
    }).trim();
  };

  const sums = `PROGRAM Main VAR ul : ULINT := 1; l : LINT := 2; m : LINT := -2; A, B, C, D : LREAL; END_VAR
A := ul - l; B := l - ul; C := ul + m; D := m + ul; END_PROGRAM`;

  it("adds and subtracts as LINT into an LREAL", () => {
    expect(run("ulint_default", sums)).toBe("-1 1 -1 -1");
    expect(run("ulint_twincat", sums, TWINCAT_PROFILE)).toBe("-1 1 -1 -1");
  });

  it("gives an input left out its default", () => {
    expect(
      run(
        "inputs_left_out",
        `TYPE T : STRUCT m : INT := 5; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT K : CHAR := 'x'; END_VAR
TYPE E : CHAR (E1 := K); END_TYPE
FUNCTION F : INT VAR_INPUT i : INT; s : STRING; t1 : T; ar : ARRAY[0..1] OF INT; j : INT := 7; END_VAR
F := i + LEN(s) + t1.m + ar[1] + j; END_FUNCTION
PROGRAM Main VAR A, B, C, D : INT; z : ARRAY[0..1] OF INT; e2 : E; END_VAR
A := F(i := 1); B := F(s := 'ab', j := 1); C := F(ar := z); e2 := E1; IF e2 = E1 THEN D := 1; END_IF; END_PROGRAM`,
        { features: ["-required_function_inputs"] },
      ),
    ).toBe("13 8 12 1");
  });
});
