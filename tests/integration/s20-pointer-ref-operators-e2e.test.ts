// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 76): the operator forms still accepted beside a POINTER TO
 * or REF_TO (offsets, a difference, POINTER TO ordering, REF_TO equality and
 * its address compared with an integer, operators on the pointee) build and
 * run. `p * 2`, `-r` and `r > r2`, which g++ cannot build, are refused.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const MAIN = `PROGRAM Main
VAR a : ARRAY[1..3] OF DINT := [11, 22, 33]; x : DINT := 7;
  p, p2, p3 : POINTER TO DINT; r, r2 : REF_TO DINT;
  diff : LINT; lt, ge, eq, ne, nz : BOOL; neg, prod, rneg, rmod : DINT; END_VAR
p := ADR(a[1]);
p2 := p + 8;
p3 := p2 - 4;
diff := p2 - p;
lt := p < p2;
ge := p3 >= p2;
r := REF(x);
r2 := REF(x);
eq := r = r2;
ne := r <> REF(a[1]);
nz := r > 0;
neg := -p2^;
prod := p3^ * 2;
rneg := -r^;
rmod := r^ MOD 4;
END_PROGRAM`;

describe("S20 item 76: operators beside a POINTER TO or REF_TO", () => {
  it("accepts the forms that build", () => {
    const r = compile(MAIN);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("refuses the forms g++ cannot build", () => {
    const source = `PROGRAM Main
VAR x : DINT; p : POINTER TO DINT; r, r2 : REF_TO DINT; lw : LINT; d : DINT; b : BOOL; END_VAR
lw := p * 2;
d := -r;
b := r > r2;
END_PROGRAM`;
    expect(compile(source).errors.map((e) => e.line)).toEqual([3, 4, 5]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-i76-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("computes the accepted forms", () => {
      const result = compile(MAIN, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_pointer_ref_operators",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.DIFF.get() << " " << p.LT.get() << " " << p.GE.get() << " "
              << p.EQ.get() << " " << p.NE.get() << " " << p.NZ.get() << " "
              << p.NEG.get() << " " << p.PROD.get() << " " << p.RNEG.get() << " "
              << p.RMOD.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("8 1 0 1 1 1 -33 44 -7 3");
    });
  });
});
