// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: generated code is C++17 (its globals, CONFIGURATION globals, shared
 * PROGRAM instances and FB_init segments are inline variables). It builds
 * with -pedantic-errors at the standard the CLI uses, and runs.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execSync } from "child_process";
import { compile } from "../../src/index.js";
import {
  hasGpp,
  CXX_STD,
  RUNTIME_INCLUDE_PATH,
  createPCH,
  compileAndRunStandalone,
} from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK FB_A
VAR_INPUT p : INT; END_VAR
VAR_OUTPUT n : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR
n := p;
END_METHOD
n := n + 1;
END_FUNCTION_BLOCK
VAR_GLOBAL g : INT := 5; f : FB_A(p := 10); END_VAR
CONFIGURATION C
VAR_GLOBAL cg : INT := 7; END_VAR
RESOURCE R ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM pm WITH t : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL cg : INT; END_VAR
VAR a : INT; END_VAR
f();
a := g + cg + f.n;
END_PROGRAM`;

describe.skipIf(!hasGpp)("S20 item 22: generated code targets C++17", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-cpp17-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("builds with -pedantic-errors at c++17 and runs", () => {
    expect(CXX_STD).toBe("c++17");
    const cli = fs.readFileSync(
      path.resolve(__dirname, "../../src/node/cli.ts"),
      "utf-8",
    );
    expect(cli.match(/"-std=c\+\+\d+"/g)).toEqual([
      '"-std=c++17"',
      '"-std=c++17"',
    ]);
    const result = compile(SOURCE, {
      headerFileName: "generated.hpp",
      features: ["+fb_init"],
    });
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toMatch(/^inline .*__fb_init_segment/m);
    fs.writeFileSync(path.join(tempDir, "generated.hpp"), result.headerCode);
    fs.writeFileSync(path.join(tempDir, "generated.cpp"), result.cppCode);
    execSync(
      `g++ -std=${CXX_STD} -pedantic-errors -fsyntax-only -I"${RUNTIME_INCLUDE_PATH}" -I"${tempDir}" "${path.join(tempDir, "generated.cpp")}" 2>&1`,
      { encoding: "utf-8" },
    );
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "s20_cpp17_target",
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Configuration_C cfg;
    cfg.PM.run();
    std::cout << cfg.PM.A.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("23");
  });
});
