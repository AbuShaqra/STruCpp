// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 146: ANY descriptors for alias REFERENCE TO variables and
 * alias reference struct members, built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE RD : STRUCT x : DINT; END_STRUCT END_TYPE
TYPE RR : REFERENCE TO RD; END_TYPE
TYPE RR2 : RR; END_TYPE
TYPE SR : STRUCT r : RR2; END_STRUCT END_TYPE
TYPE R : REFERENCE TO DINT; END_TYPE
FUNCTION TC : DINT
VAR_INPUT v : ANY; END_VAR
TC := DINT_TO_DINT(TO_DINT(v.typeclass)) * 1000 + v.diSize;
END_FUNCTION
PROGRAM Main
VAR rd : RD; d : DINT; s : SR; r : R; a, b, c : DINT; END_VAR
s.r REF= rd;
r REF= d;
a := TC(r);
b := TC(s.r.x);
c := TC(s.r);
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 146: alias reference ANY — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-146-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("builds and measures alias references in ANY descriptors", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "alias_ref_any",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.A.get() << " " << p.B.get() << " " << p.C.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("23004 8004 23008");
  });
});
