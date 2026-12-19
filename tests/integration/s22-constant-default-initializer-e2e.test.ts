// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S22: CONSTANT variables without an initializer compile and use the
 * default value of their type, built and run with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `VAR_GLOBAL CONSTANT g : INT; END_VAR
PROGRAM Main
VAR CONSTANT p : INT; END_VAR
VAR out : INT; END_VAR
out := g + p + 1;
END_PROGRAM`;

describe.skipIf(!hasGpp)("S22: CONSTANT without initializer — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s22-const-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("compiles and runs with default constant values", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message).sort()).toEqual([
      "CONSTANT variable 'g' has no initializer; it gets the default value of its type",
      "CONSTANT variable 'p' has no initializer; it gets the default value of its type",
    ]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "constant_default_init",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("1");
  });
});
