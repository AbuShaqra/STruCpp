// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a METHOD of a library base called by its bare name from a derived
 * block, where a global of the same name holds a FUNCTION_BLOCK reference:
 * the method is called, as with a base in the same unit. Built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIB = `FUNCTION_BLOCK LibBase
VAR _n : INT := 4; END_VAR
METHOD GR : INT
VAR_INPUT k : INT; END_VAR
GR := _n * 10 + k;
END_METHOD
END_FUNCTION_BLOCK`;

const MAIN = `FUNCTION_BLOCK FPt
VAR_OUTPUT q : INT; END_VAR
q := q + 1;
END_FUNCTION_BLOCK
VAR_GLOBAL
  f : FPt;
  gr : REFERENCE TO FPt;
END_VAR
FUNCTION_BLOCK D EXTENDS LibBase
VAR_OUTPUT v : INT; w : INT; END_VAR
v := gr(k := 2);
w := GR(3) + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; a : INT; b : INT; c : INT; END_VAR
gr REF= f;
gr();
d();
a := d.v;
b := d.w;
c := f.q;
END_PROGRAM`;

describe.skipIf(!hasGpp)(
  "S20 item 19: library base METHOD beside a global",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-libmg-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("builds and runs", () => {
      const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
        name: "mg-lib",
        version: "1.0.0",
        namespace: "strucpp",
      });
      expect(lib.success).toBe(true);
      const result = compile(MAIN, {
        headerFileName: "generated.hpp",
        libraries: [lib.archive!],
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_lib_method_vs_global",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.A.get() << " " << p.B.get() << " " << p.C.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("42 44 1");
    });

    it("refuses an unknown named argument of the library method", () => {
      const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
        name: "mg-lib",
        version: "1.0.0",
        namespace: "strucpp",
      });
      const result = compile(
        MAIN.replace("w := GR(3) + 1;", "w := GR(zz := 3);"),
        {
          headerFileName: "generated.hpp",
          libraries: [lib.archive!],
        },
      );
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]!.message).toMatch(
        /^Method 'gr' of 'D' has no parameter named 'ZZ'$/i,
      );
    });
  },
);
