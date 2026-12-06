// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * E2E: a PROPERTY of a library FB reached through a member that a library
 * base declares, from a local block that EXTENDS the base and from a program.
 * Built with g++ and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIB = `FUNCTION_BLOCK LibFB
VAR _v : INT := 1; END_VAR
PROPERTY P : INT
GET
  P := _v;
END_GET
SET
  _v := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK LibBase
VAR pf : LibFB; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := pf.P;
END_FUNCTION_BLOCK`;

describe.skipIf(!hasGpp)(
  "S20 item 17: library property through a library base member",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-libpm-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("builds and runs", () => {
      const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
        name: "pm-lib",
        version: "1.0.0",
        namespace: "strucpp",
      });
      expect(lib.success).toBe(true);
      const result = compile(
        `FUNCTION_BLOCK D EXTENDS LibBase
METHOD Set : INT
VAR_INPUT v : INT; END_VAR
pf.P := v;
THIS.pf.P := pf.P + 1;
Set := pf.P;
END_METHOD
METHOD Get : INT
Get := pf.P + THIS.pf.P * 10;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; a : INT; c : INT; END_VAR
a := d.Get();
c := d.Set(3);
c := c * 100 + d.Get();
END_PROGRAM`,
        { headerFileName: "generated.hpp", libraries: [lib.archive!] },
      );
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_lib_property_member",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.A.get() << " " << p.C.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("11 444");
    });
  },
);
