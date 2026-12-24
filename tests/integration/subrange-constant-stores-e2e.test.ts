// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: an integer constant stored into a subrange is checked at compile time
 * when the bounds or the constant are expressions of literals, in this unit
 * and against a library's header; any other store keeps its run-time check.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBRARY = `TYPE LX : INT (1 + 1..2 * 5); END_TYPE
TYPE LH : INT (16#2..16#A); END_TYPE`;

const library = (): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "sub",
    version: "1.0.0",
    namespace: "sub",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(lib.archive)) as StlibArchive,
  );
};

const TYPES = `TYPE E1 : INT (1 + 1..2 * 5); L1 : INT (2..10); P2 : INT (2..2 ** 4);
  BIG : LINT (0..5000000000 * 2); AL : E1; ST : STRUCT f : E1; END_STRUCT;
END_TYPE
`;

/** PROGRAM Main holding `body`, compiled. */
const main = (body: string): ReturnType<typeof compile> =>
  compile(
    `${TYPES}FUNCTION FE : E1 VAR_INPUT v : INT; END_VAR FE := 1 + 2; END_FUNCTION
PROGRAM Main
VAR x : E1; y : L1; p : P2; b : BIG; zal : AL; s : ST; v : INT := 3;
  q : INT (1 + 1..10); a : ARRAY[0..1] OF E1; zlx : LX; zlh : LH; END_VAR
${body}
END_PROGRAM`,
    { libraries: [library()] },
  );

const bodyOf = (body: string): string => {
  const result = main(body);
  expect(result.errors).toEqual([]);
  return result.cppCode;
};

describe("a constant stored into a subrange (codegen)", () => {
  it.each([
    ["x := 3;", "X = 3;"],
    ["x := 1 + 3;", "X = "],
    ["y := 2 * 4 - 1;", "Y = "],
    ["p := 16;", "P = 16;"],
    ["b := 5000000000 + 1;", "B = 5000000001;"],
    ["zal := 10;", "ZAL = 10;"],
    ["s.f := 2;", "S.F = 2;"],
    ["q := 10;", "Q = 10;"],
    ["a[1] := 4;", " = 4;"],
    ["zlx := 1 + 4;", "ZLX = "],
    ["zlx := 10;", "ZLX = 10;"],
  ])("needs no run-time check in range: %s", (body, store) => {
    const cpp = bodyOf(body);
    expect(cpp).toContain(store);
    expect(cpp).not.toContain("iec_subrange_store(");
  });

  it.each(["p := 17;", "x := v;", "x := v + 1;", "zlx := v;", "zlh := 5;"])(
    "keeps the run-time check: %s",
    (body) => {
      expect(bodyOf(body)).toContain("iec_subrange_store(");
    },
  );

  it.each([
    ["x := 11;", "The value 11 is outside the subrange 2..10 of 'x'"],
    ["x := 1 + 0;", "The value 1 is outside the subrange 2..10 of 'x'"],
    ["y := 2 - 4;", "The value -2 is outside the subrange 2..10 of 'y'"],
    ["zlx := 5 * 4;", "The value 20 is outside the subrange 2..10 of 'zlx'"],
  ])("is refused out of range: %s", (body, message) => {
    expect(main(body).errors.map((e) => e.message)).toEqual([message]);
  });
});

const PROGRAM = `${TYPES}PROGRAM Main
VAR x : E1; b : BIG; l : LX; p : L1; v : INT := 11; END_VAR
x := 1 + 3; b := 5000000000 + 1; l := 2 * 5; p := 2 ** 3;
END_PROGRAM
PROGRAM Bad1 VAR x : E1; v : INT := 12; END_VAR x := v; END_PROGRAM
PROGRAM Bad2 VAR l : LX; v : INT := 11; END_VAR l := v; END_PROGRAM`;

const MAIN = `#include <iostream>
#include "generated.hpp"
template <typename P> static void bad() {
  P p;
  try { p.run(); std::cout << "none|"; }
  catch (const std::exception& e) { std::cout << e.what() << "|"; }
}
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << (int)m.X << " " << (long long)m.B << " "
            << (int)m.L << " " << (int)m.P << "|";
  bad<strucpp::Program_BAD1>();
  bad<strucpp::Program_BAD2>();
}
`;

describe.skipIf(!hasGpp)("a constant stored into a subrange (run)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-subconst-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("stores the value in range and faults outside", () => {
    const result = compile(PROGRAM, { libraries: [library()] });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode: MAIN,
      testName: "subconst",
    });
    expect(out).toContain("4 5000000001 10 8|");
    expect(out).toContain("Value 12 outside 2..10 stored in X");
    expect(out).toContain("Value 11 outside 2..10 stored in L");
  });
});
