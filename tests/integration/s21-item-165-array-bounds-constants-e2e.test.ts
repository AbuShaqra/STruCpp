// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 165: array bounds sized by a later VAR CONSTANT with a
 * conversion call over a GVL-qualified constant, built and run with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const MAIN = `PROGRAM Main
VAR
    a : ARRAY[0..MAX_ROWS] OF INT;
END_VAR
VAR CONSTANT
    MAX_ROWS : UINT := USINT_TO_UINT(Recipe.CUSTOMERS) + 1;
END_VAR
a[0] := 11;
a[101] := 22;
END_PROGRAM
`;

const GVL = `VAR_GLOBAL CONSTANT
    CUSTOMERS : USINT := 100;
END_VAR
`;

describe.skipIf(!hasGpp)(
  "S21 item 165: array bounds from converted constants — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-165-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("compiles and runs an array sized by a converted GVL constant", () => {
      const r = compile(MAIN, {
        fileName: "Main.st",
        headerFileName: "generated.hpp",
        additionalSources: [
          { source: GVL, fileName: "Recipe.st", globalListName: "Recipe" },
        ],
        features: ["named_global_lists"],
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "array_bound_conversion",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.A.at(0).get() << " " << p.A.at(101).get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("11 22");
    });
  },
);
