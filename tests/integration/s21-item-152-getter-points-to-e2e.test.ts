// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 152: a constant instance's PROGETRY getter returning an
 * external pointer may be written and called; built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
METHOD inc
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
PROPERTY PK : POINTER TO Target
GET PK := gp; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target := (v := 10); END_VAR
VAR_GLOBAL gp : POINTER TO Target := ADR(gt); END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
VAR x : INT; END_VAR
kh.PK^.v := 5;
kh.PK^.inc();
x := kh.PK^.v;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 152: getter points-to — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-152-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("writes and calls through an external getter pointer", () => {
    const r = compile(SOURCE, {
      headerFileName: "generated.hpp",
      features: ["fb_property", "self_caret"],
    });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "getter_points_to",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.X.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("6");
  });
});
