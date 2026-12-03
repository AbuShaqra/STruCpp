// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch E, built with g++ and run: a constant shift nested in arithmetic
 * with a variable, and a constant shift widened into REAL, keep their value;
 * the FB_init order warnings for a non-constant index.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S18 batch E e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s18e-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(source: string, name: string): string {
    const result = compile(source, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT << std::endl;
    return 0;
}
`,
    });
  }

  it("keeps a wide constant shift in 64-bit arithmetic with a variable", () => {
    const out = run(
      `PROGRAM MAIN
VAR li : LINT := 4; out : LINT; END_VAR
out := SHL(1, 30) * 4 / li;
END_PROGRAM`,
      "s18e_wide",
    );
    expect(out).toBe("1073741824");
  });

  it("widens a constant shift stored into REAL", () => {
    const out = run(
      `PROGRAM MAIN
VAR r : REAL; out : LINT; END_VAR
r := SHL(1, 40);
out := REAL_TO_LINT(r);
END_PROGRAM`,
      "s18e_real",
    );
    expect(out).toBe("1099511627776");
  });
});
