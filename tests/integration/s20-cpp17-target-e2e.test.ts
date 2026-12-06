// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: generated code is C++17 (its globals, CONFIGURATION globals, shared
 * PROGRAM instances and FB_init segments are inline variables, its only C++17
 * feature). It builds with -pedantic at the standard the CLI uses, and runs.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execSync } from "child_process";
import { compile } from "../../src/index.js";
import { GENERATED_CXX_STD } from "../../src/backend/cxx-standard.js";
import {
  hasGpp,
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
    expect(GENERATED_CXX_STD).toBe("c++17");
    const result = compile(SOURCE, {
      headerFileName: "generated.hpp",
      features: ["+fb_init"],
    });
    expect(result.errors).toEqual([]);
    for (const decl of [
      /^inline IEC_INT G = 5;$/m,
      /^inline GlobalVar<IEC_INT> CG\{7\};$/m,
      /^inline FB_A F\{\};$/m,
      /^inline const bool __fb_init_segment\d+ = /m,
    ]) {
      expect(result.headerCode).toMatch(decl);
    }
    fs.writeFileSync(path.join(tempDir, "generated.hpp"), result.headerCode);
    fs.writeFileSync(path.join(tempDir, "generated.cpp"), result.cppCode);
    const gpp = (std: string): string => {
      try {
        return execSync(
          `g++ -std=${std} -pedantic -fsyntax-only -I"${RUNTIME_INCLUDE_PATH}" -I"${tempDir}" "${path.join(tempDir, "generated.cpp")}" 2>&1`,
          { encoding: "utf-8" },
        );
      } catch (e) {
        return String((e as { stdout?: unknown }).stdout ?? e);
      }
    };
    expect(gpp(GENERATED_CXX_STD)).toBe("");
    // At c++14 the only C++17 feature reported is the inline variable.
    const diagnostics = gpp("c++14")
      .split("\n")
      .filter((l) => /(warning|error):/.test(l));
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(
      diagnostics.filter(
        (l) => !l.includes("inline variables are only available with"),
      ),
    ).toEqual([]);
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
