// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: with a user `FUNCTION GR(z)` and a library base block's `METHOD
 * GR(k)`, a bare `GR(...)` in the derived block calls the method, as the
 * generated C++ does, so its arguments are checked against the method, not
 * the FUNCTION ("missing required input: Z"). An in-unit base did so before.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BASE = `FUNCTION_BLOCK B
VAR_OUTPUT o : INT; END_VAR
METHOD GR : INT
VAR_INPUT k : INT; END_VAR
o := o + k;
GR := k * 10;
END_METHOD
END_FUNCTION_BLOCK`;

const USES = `FUNCTION GR : INT
VAR_INPUT z : INT; END_VAR
GR := z + 1000;
END_FUNCTION
FUNCTION_BLOCK D EXTENDS B
VAR_OUTPUT r1 : INT; r2 : INT; END_VAR
r1 := GR(k := 5);
r2 := GR(7);
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; y : INT; r1 : INT; r2 : INT; o : INT; END_VAR
d();
y := GR(z := 3);
r1 := d.r1;
r2 := d.r2;
o := d.o;
END_PROGRAM`;

const library = (): StlibArchive => {
  const lib = compileStlib([{ source: BASE, fileName: "lib.st" }], {
    name: "bl",
    version: "1.0.0",
    namespace: "bl",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

describe("S20 item 44: a FUNCTION and a library base METHOD of one name", () => {
  it("checks the method's arguments in the derived block", () => {
    expect(compile(USES, { libraries: [library()] }).errors).toEqual([]);
  });

  it("refuses the FUNCTION's input name on the method", () => {
    const errors = compile(
      USES.replace("r1 := GR(k := 5);", "r1 := GR(z := 5);"),
      { libraries: [library()] },
    ).errors.map((e) => `${e.line}: ${e.message}`);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((e) => e.startsWith("7: "))).toBe(true);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-fnvm-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("calls the method in the block and the FUNCTION outside it", () => {
      for (const [name, result] of [
        [
          "s20_fnvm_unit",
          compile(`${BASE}\n${USES}`, { headerFileName: "generated.hpp" }),
        ],
        [
          "s20_fnvm_lib",
          compile(USES, {
            headerFileName: "generated.hpp",
            libraries: [library()],
          }),
        ],
      ] as const) {
        expect(result.errors).toEqual([]);
        const stdout = compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: name,
          mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.Y.get() << " " << p.R1.get() << " " << p.R2.get() << " " << p.O.get() << std::endl;
    return 0;
}
`,
        });
        expect(stdout).toBe("1003 50 70 12");
      }
    });
  });
});
