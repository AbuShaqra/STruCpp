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
FUNCTION_BLOCK Child EXTENDS FBXA
END_FUNCTION_BLOCK
TYPE RCH : REFERENCE TO Child; END_TYPE
TYPE Wrap : STRUCT r : RFB; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF RCH; END_TYPE
FUNCTION_BLOCK Holder
VAR target : FBX; w : Wrap; out : DINT; END_VAR
METHOD M : DINT
w.r REF= target;
w.r.P := 5;
out := THIS.w.r.P;
M := out;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FBX; r : REFERENCE TO FBX; ra : RFB; w : Wrap; arr : ARR;
  child : Child; rc : RCH; h : Holder; a, b, c, d, e, f2, g, hout : DINT; END_VAR
r REF= f;
ra REF= f;
r.P := 10;
a := r.P;
ra.P := 25;
b := ra.P;
ra.BP := 7;
c := r.BP;
d := r.P + ra.BP;
w.r REF= f;
w.r.P := 15;
e := w.r.P;
arr[0] REF= child;
arr[0].BP := 4;
rc REF= child;
rc.BP := 7;
f2 := arr[0].BP;
g := rc.BP + child.BP;
h();
hout := h.M();
END_PROGRAM
`;

const ARRAY_SOURCE = `FUNCTION_BLOCK FBX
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
TYPE FBXX : FBX; END_TYPE
TYPE RFB : REFERENCE TO FBXX; END_TYPE
TYPE ARRF : ARRAY[0..1] OF RFB; END_TYPE
FUNCTION_BLOCK Base
VAR arr : ARRF; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder EXTENDS Base
VAR target : FBX; out : DINT; END_VAR
METHOD M : DINT
arr[0] REF= target;
THIS.arr[0].P := 6;
SUPER.arr[0].P := 7;
out := THIS.arr[0].P + SUPER.arr[0].P;
M := out;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : Holder; n : DINT; END_VAR
h();
n := h.M();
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
              << p.D.get() << " " << p.E.get() << " " << p.F2.get() << " "
              << p.G.get() << " " << p.HOUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("10 25 7 32 15 7 14 5");
    });

    it("runs THIS and SUPER array element reference properties", () => {
      const r = compile(ARRAY_SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "alias_ref_property_array",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.N.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("14");
    });
  },
);
