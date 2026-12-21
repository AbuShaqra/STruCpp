// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a qualified-only global variable list is reached through its list name.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `{attribute 'qualified_only'}
VAR_GLOBAL
gap_Backup : INT := 3;
eDutType : INT := 4;
END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := GVL.gap_Backup + GVL.eDutType;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("qualified_only global variable list — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-qgvl-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("reads its globals through the list name", () => {
    const r = compile(SOURCE, {
      fileName: "GVL.st",
      headerFileName: "generated.hpp",
      features: ["+named_global_lists"],
    });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "qualified_only_gvl",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << static_cast<long>(p.X.get()) << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("7");
  });
});
