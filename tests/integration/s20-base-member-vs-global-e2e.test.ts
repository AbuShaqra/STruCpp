// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: in `D EXTENDS Base`, a member `pf` that the base declares hides a
 * global `pf`, as the generated C++ always had it. The checker resolved the
 * global, so `pf.P := 3` (`pf : LibFB` in the base, `pf : INT` global) was
 * refused ("A value of type 'INT' has no member 'P'"). In-unit or library
 * base alike.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BASES = `FUNCTION_BLOCK LibFB
VAR v : INT; END_VAR
PROPERTY P : INT
GET P := v; END_GET
SET v := P; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base0
VAR pf : LibFB; n : REAL := 1.5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LibBase EXTENDS Base0
END_FUNCTION_BLOCK`;

const DERIVED = `VAR_GLOBAL pf : INT := 40; n : INT := 2; END_VAR
FUNCTION_BLOCK D EXTENDS LibBase
VAR_OUTPUT o : INT; q : REAL; END_VAR
METHOD M : INT
M := pf.P * 2;
END_METHOD
METHOD Own : INT
VAR pf : INT := 9; END_VAR
Own := pf;
END_METHOD
pf.P := 3;
n := n * 2.0;
o := pf.P + M() + Own();
q := n;
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; r : INT; s : REAL; END_VAR
d();
r := d.o * 1000 + pf * 10 + n;
s := d.q;
END_PROGRAM`;

const MAIN = `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R.get() << " " << p.S.get() << std::endl;
    return 0;
}
`;

const library = (): StlibArchive => {
  const lib = compileStlib([{ source: BASES, fileName: "lib.st" }], {
    name: "lb",
    version: "1.0.0",
    namespace: "lb",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

describe("S20 item 38: a base member hides a global of its name", () => {
  it("checks pf.P against the base member", () => {
    expect(compile(`${BASES}\n${DERIVED}`).errors).toEqual([]);
    expect(compile(DERIVED, { libraries: [library()] }).errors).toEqual([]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-basemem-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const run = (
      source: string,
      name: string,
      libraries: StlibArchive[] = [],
    ): string => {
      const result = compile(source, {
        headerFileName: "generated.hpp",
        libraries,
      });
      expect(result.errors).toEqual([]);
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: name,
        mainCode: MAIN,
      });
    };

    it("with the bases in the unit", () => {
      expect(run(`${BASES}\n${DERIVED}`, "s20_basemem_unit")).toBe("18402 3");
    });

    it("with the bases in a library", () => {
      expect(run(DERIVED, "s20_basemem_lib", [library()])).toBe("18402 3");
    });
  });
});
