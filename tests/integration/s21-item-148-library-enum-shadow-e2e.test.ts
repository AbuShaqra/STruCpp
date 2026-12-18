// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 148: source globals shadowing a library enumeration's type
 * and value names build and run when the library enumeration is not used.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)(
  "S21 item 148: library enum shadow names — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-148-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs source globals named like a library enum type and value", () => {
      const library = compileStlib(
        [
          {
            source: `TYPE EA : (X1, LA, LB); END_TYPE
VAR_GLOBAL gv : EA; END_VAR`,
            fileName: "ea.st",
          },
        ],
        { name: "LEnum", version: "1.0.0", namespace: "lenum" },
      ).archive;
      const r = compile(
        `VAR_GLOBAL EA : INT := 7; LA : INT := 3; END_VAR
PROGRAM Main
VAR v : INT; END_VAR
v := EA + LA;
END_PROGRAM`,
        { headerFileName: "generated.hpp", libraries: [library] },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "library_enum_shadow",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.V.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("10");
    });
  },
);
