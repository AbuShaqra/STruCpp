// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the fault an unbound REFERENCE TO of a named global list raises names
 * it as written (`GVL_A.gr`), not by its C++ name. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const GVL_A = `VAR_GLOBAL
  gr : REFERENCE TO FPt;
  ri : REFERENCE TO INT;
END_VAR
`;

const GVL_B = `VAR_GLOBAL
  ri : REFERENCE TO INT;
END_VAR
`;

const MAIN = `FUNCTION_BLOCK FPt
VAR_OUTPUT q : INT; END_VAR
METHOD M : INT
M := q;
END_METHOD
q := q + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_INPUT step : INT; END_VAR
VAR a : INT; END_VAR
CASE step OF
  1: a := GVL_A.gr.q;
  2: GVL_A.gr();
  3: a := GVL_A.ri + 1;
  4: GVL_A.ri := 2;
  5: a := GVL_B.ri;
  6: a := GVL_A.gr.M();
END_CASE
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S20 item 20: unbound reference faults name the global as written",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-reffault-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("names GVL_A.gr, GVL_A.ri and GVL_B.ri", () => {
      const result = compile(MAIN, {
        fileName: "main.st",
        additionalSources: [
          { source: GVL_A, fileName: "GVL_A.st" },
          { source: GVL_B, fileName: "GVL_B.st" },
        ],
        features: ["+named_global_lists"],
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode!,
        cppCode: result.cppCode!,
        testName: "s20_ref_fault_name",
        mainCode: `
#include <iostream>
#include <exception>
int main() {
    for (int step = 1; step <= 6; ++step) {
        strucpp::Program_MAIN p;
        p.STEP = step;
        try { p.run(); std::cout << "no fault" << std::endl; }
        catch (const std::exception& e) { std::cout << e.what() << std::endl; }
    }
    return 0;
}
`,
      });
      expect(stdout).toBe(
        [
          "Unbound REFERENCE TO GVL_A.gr in MAIN, line 12",
          "Unbound REFERENCE TO GVL_A.gr in MAIN, line 13",
          "Unbound REFERENCE TO GVL_A.ri in MAIN, line 14",
          "Unbound REFERENCE TO GVL_A.ri in MAIN, line 15",
          "Unbound REFERENCE TO GVL_B.ri in MAIN, line 16",
          "Unbound REFERENCE TO GVL_A.gr in MAIN, line 17",
        ].join("\n"),
      );
    });
  },
);
