// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy
/**
 * E2E: CASE ELSE runs as the default branch covering unmatched values, after
 * labels, with one or more labels, with no labels, and in a nested CASE.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE E : (A, B, C); END_TYPE
PROGRAM Main
VAR
  x : INT := 2;
  e : E := E#C;
  r1, r2, r3, r4, r5, r6 : INT;
END_VAR
CASE x OF
  1: r1 := 10;
  2, 3: r1 := 20;
  ELSE r1 := 99;
END_CASE;
CASE x OF
  1: r2 := 1;
  ELSE r2 := 2;
END_CASE;
CASE x OF
  ELSE r3 := 3;
END_CASE;
CASE x OF
  2: ;
  ELSE r4 := 4;
END_CASE;
CASE x OF
  2:
    CASE r1 OF
      20: r5 := 5;
      ELSE r5 := 6;
    END_CASE;
  ELSE r5 := 7;
END_CASE;
CASE e OF
  E#A: r6 := 1;
  E#B: r6 := 2;
  ELSE r6 := 6;
END_CASE;
END_PROGRAM
`;

const MAIN = `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R1.get() << " " << p.R2.get() << " " << p.R3.get()
              << " " << p.R4.get() << " " << p.R5.get() << " "
              << p.R6.get() << std::endl;
    return 0;
}
`;

describe.skipIf(!hasGpp)("CASE ELSE - g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-caseelse-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  for (const [label, options] of [
    ["default", {}],
    ["strict", { strict: true }],
  ] as const) {
    it(`runs the default branch in ${label}`, () => {
      const result = compile(SOURCE, {
        ...options,
        headerFileName: "generated.hpp",
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `case_else_${label}`,
        mainCode: MAIN,
      });
      expect(stdout).toBe("20 2 3 0 5 6");
    });
  }
});
