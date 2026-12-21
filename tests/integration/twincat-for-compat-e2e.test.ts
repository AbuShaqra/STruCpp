// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * TwinCAT FOR compatibility end to end (g++): a WORD counter and enum start/end
 * bounds generate compilable C++ and loop the expected number of times.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const SOURCE = `TYPE E_Max : INT (START := 1, LIMIT := 4); END_TYPE
PROGRAM Main
VAR w : WORD; n : INT := 4; i, j : INT; sumW, sumE : INT; END_VAR
FOR w := 1 TO n DO sumW := sumW + 1; END_FOR;
FOR i := E_Max#START TO E_Max#LIMIT DO sumE := sumE + i; END_FOR;
FOR j := 1 TO E_Max#LIMIT DO sumE := sumE + j; END_FOR;
END_PROGRAM
`;

describeIfGpp("TwinCAT FOR compatibility — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-for-compat-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs with a WORD control variable and enum bounds", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "for_compat",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.SUMW << " " << (int)p.SUME << " " << (int)p.W
            << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("4 20 5");
  });
});
