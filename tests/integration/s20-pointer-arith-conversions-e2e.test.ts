// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 26): `ADR(x) + n` beside a pointer in SEL/MUX selects the
 * offset address, and `pi := pp^` (a dereferenced POINTER TO DINT into a
 * POINTER TO INT) builds with the warning `pi := pd` has. Arithmetic on a
 * REF_TO, which g++ cannot build, is refused. Built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const MAIN = `PROGRAM Main
VAR a : ARRAY[1..3] OF DINT := [11, 22, 33]; x : DINT := 7; n : DINT := 4;
  c : BOOL; p, p1, p2, p3, p4, p5, p6 : POINTER TO DINT; pd : POINTER TO DINT;
  pp : POINTER TO POINTER TO DINT; pi : POINTER TO INT;
  v1, v2, v3, v4, v5, v6 : DINT; w : INT; e1, e2 : BOOL; END_VAR
p := ADR(a[1]);
p1 := SEL(c, p, ADR(a[1]) + 4);
p2 := SEL(c, ADR(a[1]) + 8, p);
p3 := SEL(NOT c, p, ADR(a[1]) + n);
p4 := MUX(2, p, ADR(a[3]) - 4, ADR(a[1]) + 8);
p5 := SEL(c, ADR(a[3]), 4 + ADR(a[1]));
p6 := SEL(c, ADR(a[1]) + 4, ADR(a[1]) + 4 + 4);
v1 := p1^; v2 := p2^; v3 := p3^; v4 := p4^; v5 := p5^; v6 := p6^;
e1 := SEL(c, p, ADR(a[1]) + 4) = ADR(a[2]);
e2 := p = ADR(a[1]) + 0;
pd := ADR(x);
pp := ADR(pd);
pi := pp^;
w := pi^;
END_PROGRAM`;

const NO_ARITHMETIC =
  "There is no arithmetic on a REF_TO; use a POINTER TO and ADR(...) for address arithmetic";

describe("S20 item 26: pointer arithmetic and conversions", () => {
  it("accepts the ADR offsets and warns on pi := pp^ as on pi := pd", () => {
    const r = compile(MAIN);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => `${w.line}: ${w.message}`)).toEqual([
      "18: Implicit narrowing conversion from DINT to INT",
    ]);
    expect(
      compile(MAIN, { strict: true }).errors.map(
        (e) => `${e.line}: ${e.message}`,
      ),
    ).toEqual([
      "18: Implicit conversion from DINT to INT is not allowed; use DINT_TO_INT",
    ]);
  });

  it("refuses arithmetic on a REF_TO", () => {
    const source = `PROGRAM Main
VAR x : DINT := 7; r : REF_TO DINT; po : POINTER TO DINT; lw : LINT; END_VAR
r := REF(x);
po := r + 0;
lw := r - REF(x);
END_PROGRAM`;
    expect(
      compile(source).errors.map((e) => `${e.line}: ${e.message}`),
    ).toEqual([`4: ${NO_ARITHMETIC}`, `5: ${NO_ARITHMETIC}`]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-i26-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("selects the offset addresses", () => {
      const result = compile(MAIN, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_pointer_arith_conversions",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.V1.get() << " " << p.V2.get() << " " << p.V3.get() << " "
              << p.V4.get() << " " << p.V5.get() << " " << p.V6.get() << " "
              << p.E1.get() << " " << p.E2.get() << " " << p.W.get() << std::endl;
    p.C = true;
    p.run();
    std::cout << p.V1.get() << " " << p.V2.get() << " " << p.V3.get() << " "
              << p.V4.get() << " " << p.V5.get() << " " << p.V6.get() << " "
              << p.E1.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("11 33 22 33 33 22 0 1 7\n22 11 11 33 22 33 1");
    });
  });
});
