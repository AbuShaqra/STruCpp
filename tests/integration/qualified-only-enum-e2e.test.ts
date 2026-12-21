// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a qualified-only enumeration member and a same-named GVL constant
 * compile and evaluate independently.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `{attribute 'qualified_only'}
TYPE E_Mode : INT (A := 1, B := 2); END_TYPE
VAR_GLOBAL CONSTANT A : INT := 5; END_VAR
PROGRAM Main
VAR m : E_Mode; x : INT; END_VAR
m := E_Mode#A;
x := A + m;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("qualified_only enumeration — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-qonly-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("uses the qualified member and the global constant separately", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "qualified_only_enum",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << static_cast<long>(p.X.get()) << " "
              << static_cast<long>(p.M.get().get()) << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("6 1");
  });
});
