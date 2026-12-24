// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the range check of a whole ARRAY OF a subrange (a VAR_INPUT, a store)
 * passes over arrays in range and names the first value outside, wherever it
 * stands and whatever the element's width, sign, rank or nesting.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

/** One PROGRAM: `y` of the base type given to an input of the subrange's ARRAY. */
const CASES: Array<{
  base: string;
  range: string;
  dims: string;
  stores: string;
  expected: string;
}> = [
  { base: "INT", range: "1..10", dims: "[0..99]", stores: "", expected: "ok" },
  {
    base: "INT",
    range: "1..10",
    dims: "[0..99]",
    stores: "y[0] := 0;",
    expected: "Value 0 outside 1..10",
  },
  {
    base: "INT",
    range: "1..10",
    dims: "[0..99]",
    stores: "y[99] := 11;",
    expected: "Value 11 outside 1..10",
  },
  // The first one is named
  {
    base: "INT",
    range: "1..10",
    dims: "[0..99]",
    stores: "y[50] := -7; y[70] := 12;",
    expected: "Value -7 outside 1..10",
  },
  {
    base: "SINT",
    range: "-5..5",
    dims: "[1..40]",
    stores: "y[33] := -128;",
    expected: "Value -128 outside -5..5",
  },
  {
    base: "UDINT",
    range: "0..4000000000",
    dims: "[0..9]",
    stores: "y[9] := 4294967295;",
    expected: "Value 4294967295 outside 0..4000000000",
  },
  {
    base: "ULINT",
    range: "1..18446744073709551614",
    dims: "[0..9]",
    stores: "y[3] := 18446744073709551615;",
    expected: "Value 18446744073709551615 outside 1..18446744073709551614",
  },
  {
    base: "LINT",
    range: "-9000000000..9000000000",
    dims: "[0..9]",
    stores: "y[3] := -9000000001;",
    expected: "Value -9000000001 outside -9000000000..9000000000",
  },
  {
    base: "INT",
    range: "1..10",
    dims: "[0..4, 0..4]",
    stores: "y[4, 4] := 11;",
    expected: "Value 11 outside 1..10",
  },
  {
    base: "INT",
    range: "1..10",
    dims: "[0..4, 0..4]",
    stores: "",
    expected: "ok",
  },
];

const source = CASES.map(({ base, range, dims, stores }, n) => {
  const at = dims.includes(",") ? "i, j" : "i";
  const lower = dims.startsWith("[1") ? 1 : 0;
  const upper = /\.\.(\d+)/.exec(dims)![1]!;
  const fill = dims.includes(",")
    ? `FOR i := ${lower} TO ${upper} DO FOR j := ${lower} TO ${upper} DO y[${at}] := 5; END_FOR; END_FOR;`
    : `FOR i := ${lower} TO ${upper} DO y[${at}] := 5; END_FOR;`;
  return `TYPE S${n} : ${base} (${range}); A${n} : ARRAY${dims} OF S${n}; END_TYPE
FUNCTION F${n} : INT VAR_INPUT a : A${n}; END_VAR
F${n} := 1;
END_FUNCTION
PROGRAM P${n}
VAR y : ARRAY${dims} OF ${base}; i, j, r : INT; END_VAR
${fill}
${stores}
r := F${n}(y);
END_PROGRAM`;
}).join("\n");

describe.skipIf(!hasGpp)("the range check of a whole ARRAY", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-subscan-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("faults at the first value outside, for each shape", () => {
    const result = compile(source, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode: `#include <iostream>
#include "generated.hpp"
template <typename P> static void run() {
  static P p;
  try { p.run(); std::cout << "ok\\n"; }
  catch (const std::exception& e) { std::cout << e.what() << "\\n"; }
}
int main() { ${CASES.map((_, n) => `run<strucpp::Program_P${n}>();`).join(" ")} }
`,
      testName: "subscan",
    });
    const lines = out.split("\n");
    expect(lines).toHaveLength(CASES.length);
    CASES.forEach(({ expected }, n) => {
      expect(lines[n]).toEqual(
        expected === "ok"
          ? "ok"
          : expect.stringContaining(`${expected} stored in A in F${n}`),
      );
    });
  });
});
