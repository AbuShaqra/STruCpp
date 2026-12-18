// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 147: property setters and getters through a reference to
 * an FB or an alias of it, built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK Base
VAR bn : DINT; END_VAR
PROPERTY BP : DINT
GET
BP := bn;
END_GET
SET
bn := BP;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBX EXTENDS Base
VAR n : DINT; END_VAR
PROPERTY P : DINT
GET
P := n;
END_GET
SET
n := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE FBXA : FBX; END_TYPE
TYPE RFB : REFERENCE TO FBXA; END_TYPE
PROGRAM Main
VAR f : FBX; r : REFERENCE TO FBX; ra : RFB; a, b, c, d : DINT; END_VAR
r REF= f;
ra REF= f;
r.P := 10;
a := r.P;
ra.P := 25;
b := ra.P;
ra.BP := 7;
c := r.BP;
d := r.P + ra.BP;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 147: alias reference property — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-147-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs property setters and getters through direct and aliased references", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "alias_ref_property",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.A.get() << " " << p.B.get() << " " << p.C.get() << " "
              << p.D.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("10 25 7 32");
    });
  },
);
