// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 items 120 and 134: a program using a mixed-case library runs
 * with g++, and diagnostics use the declared spelling and report once.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBRARY = `TYPE LibPoint : STRUCT xCoord : INT; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT libBase : INT := 4; END_VAR
FUNCTION_BLOCK LibFb
VAR PUBLIC CONSTANT cVal : INT := 3; END_VAR
END_FUNCTION_BLOCK`;

const SOURCE = `PROGRAM Main
VAR p : LibPoint; fb : LibFb; total : INT; END_VAR
p.xCoord := libBase;
total := p.xCoord + fb.cVal;
END_PROGRAM`;

describe.skipIf(!hasGpp)(
  "S21 items 120 and 134: diagnostic wording — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-120-134-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs a library-using program and spells diagnostics as declared", () => {
      const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
        name: "L",
        version: "1.0.0",
        namespace: "L",
      });
      expect(lib.errors).toEqual([]);
      const libraries = [lib.archive];
      const r = compile(SOURCE, {
        headerFileName: "generated.hpp",
        libraries,
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "diagnostic_wording",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.TOTAL.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("7");
      const bad = compile(
        `PROGRAM Main
VAR p : LibPoint; fb : LibFb; total : INT; END_VAR
p.xCoord := p;
fb.cVal := 1;
total := 1;
END_PROGRAM`,
        { headerFileName: "generated.hpp", libraries },
      );
      expect(bad.errors.map((e) => e.message)).toEqual([
        "Cannot assign LibPoint to INT",
        "Cannot assign to CONSTANT variable 'fb.cVal'",
      ]);
      const warning = compile(
        `TYPE D : INT := DINT#1; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF ARRAY[0..1] OF D := [[DINT#1]]; END_VAR
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      );
      expect(
        warning.warnings.filter(
          (w) =>
            w.line === 1 &&
            w.message.includes(
              "Implicit narrowing conversion from DINT to INT",
            ),
        ),
      ).toHaveLength(1);
    });
  },
);
