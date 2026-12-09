// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E, S20 item 96: a VAR_EXTERNAL of a VAR_GLOBAL CONSTANT is declared
 * VAR_EXTERNAL CONSTANT. A program reading constants that way, from a
 * FUNCTION_BLOCK, a FUNCTION and a PROGRAM, of a top-level VAR_GLOBAL
 * CONSTANT and of a CONFIGURATION's, builds with g++ and runs; so does one
 * taking the address of a variable beside them.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TOP_LEVEL = `
VAR_GLOBAL CONSTANT
  gc : INT := 5;
  garr : ARRAY[1..3] OF INT := [10, 20, 30];
END_VAR
VAR_GLOBAL gv : INT := 4; END_VAR
FUNCTION_BLOCK FB_K
VAR_EXTERNAL CONSTANT gc : INT; garr : ARRAY[1..3] OF INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := gc * 2 + garr[2];
END_FUNCTION_BLOCK
FUNCTION F_K : INT
VAR_EXTERNAL CONSTANT gc : INT; END_VAR
F_K := gc + 100;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL CONSTANT gc : INT; END_VAR
VAR_EXTERNAL gv : INT; END_VAR
VAR fb : FB_K; p : POINTER TO INT; o1, o2, o3, o4 : INT; END_VAR
fb();
o1 := fb.o;
o2 := F_K();
p := ADR(gv);
p^ := p^ + gc;
o3 := gv;
o4 := garr[3] - gc;
END_PROGRAM
`;

const TOP_LEVEL_MAIN = `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.O1.get() << " " << p.O2.get() << " " << p.O3.get() << " "
              << p.O4.get() << std::endl;
    return 0;
}
`;

const CONFIGURED = `
FUNCTION_BLOCK FB_C
VAR_EXTERNAL CONSTANT cc : DINT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := cc * 3;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL CONSTANT cc : DINT; rc : DINT; END_VAR
VAR fb : FB_C; o1, o2 : DINT; END_VAR
fb();
o1 := fb.o;
o2 := cc + rc;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL CONSTANT cc : DINT := 7; END_VAR
RESOURCE R ON PLC
VAR_GLOBAL CONSTANT rc : DINT := 1000; END_VAR
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

const CONFIGURED_MAIN = `
#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.INST.run();
    auto& p = cfg.INST;
    std::cout << p.O1.get() << " " << p.O2.get() << std::endl;
    return 0;
}
`;

describe.skipIf(!hasGpp)(
  "S20 item 96: VAR_EXTERNAL CONSTANT, built and run",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-const-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("reads top-level constants through VAR_EXTERNAL CONSTANT", () => {
      const result = compile(TOP_LEVEL, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_constant_writes_top_level",
        mainCode: TOP_LEVEL_MAIN,
      });
      expect(stdout).toBe("30 105 9 25");
    });

    it("reads CONFIGURATION and RESOURCE constants through VAR_EXTERNAL CONSTANT", () => {
      const result = compile(CONFIGURED, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_constant_writes_configured",
        mainCode: CONFIGURED_MAIN,
      });
      expect(stdout).toBe("21 1007");
    });
  },
);
