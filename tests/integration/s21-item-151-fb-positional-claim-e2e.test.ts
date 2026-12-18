// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 151: mixed named/positional FB arguments bind their
 * unclaimed slots and run, including an ANY input and a VAR_IN_OUT, built
 * with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK B
VAR_INPUT a : INT; v : ANY; END_VAR
VAR_OUTPUT r : DINT; END_VAR
r := v.diSize + INT_TO_DINT(a);
END_FUNCTION_BLOCK
FUNCTION_BLOCK Acc
VAR_INPUT n : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
io := io + n;
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; acc : Acc; x : INT; g : INT; r1, r2 : DINT; END_VAR
x := 7;
g := 10;
b(a := 1, x);
r1 := b.r;
b(v := x, 9);
r2 := b.r;
acc(n := 5, g);
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 151: FB positional claim — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-151-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("binds, wraps and runs named/positional FB slots", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "fb_positional_claim",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R1.get() << " " << p.R2.get() << " "
              << p.G.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("3 11 15");
  });
});
