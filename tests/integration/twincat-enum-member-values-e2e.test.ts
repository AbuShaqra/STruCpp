// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: enumeration members that use earlier members compile and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE Drives : UINT (Drives := 0, Drives_Servo := Drives + 010000) END_TYPE
TYPE E_Step : INT (Base := 1, Next := Base + 1, Third := Next * 2) END_TYPE
PROGRAM Main
VAR d : Drives; s : E_Step; END_VAR
d := Drives#Drives_Servo;
s := E_Step#Third;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("enumeration member values — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enum-member-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs with earlier-member values folded", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "enum_member_values",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << static_cast<unsigned long>(p.D.get().get()) << " "
              << static_cast<long>(p.S.get().get()) << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("10000 4");
  });
});
