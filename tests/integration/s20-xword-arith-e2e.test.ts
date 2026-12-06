// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: `xw - ADR(y)` (`xw : __XWORD`) is a difference of two addresses, as
 * `ADR(x) - ADR(y)` is; `xw * 2`, `xw / 4`, `xw MOD 7` and `10 - xw` are a
 * ULINT, not an INT: a narrower target warns (an error under --strict) and a
 * ULINT one takes them. Values are unchanged. Built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const MAIN = `PROGRAM Main
VAR xw : __XWORD; y : INT; z : INT; l : LINT; l2 : LINT; d : DINT; d2 : DINT; d3 : DINT; i : INT; u : ULINT; END_VAR
xw := ADR(z);
l := xw - ADR(y);
l2 := ADR(z) - ADR(y);
xw := 100000;
d2 := xw * 2;
d := 10 - xw;
i := xw * 2;
d3 := xw / 4 + xw MOD 7;
u := xw MOD 4;
END_PROGRAM`;

describe("S20 items 33 and 34: __XWORD arithmetic", () => {
  it("types xw * n, xw / n, xw MOD n and n - xw as ULINT", () => {
    const narrowing = [
      "7:7: Implicit narrowing conversion from ULINT to DINT",
      "8:6: Implicit narrowing conversion from ULINT to DINT",
      "9:6: Implicit narrowing conversion from ULINT to INT",
      "10:7: Implicit narrowing conversion from ULINT to DINT",
    ];
    const r = compile(MAIN);
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.map((w) => `${w.line}:${w.column}: ${w.message}`),
    ).toEqual(narrowing);
    expect(
      compile(MAIN, { strict: true }).errors.map(
        (e) => `${e.line}:${e.column}: ${e.message}`,
      ),
    ).toEqual([
      "7:7: Implicit conversion from ULINT to DINT is not allowed; use ULINT_TO_DINT",
      "8:6: Implicit conversion from ULINT to DINT is not allowed; use ULINT_TO_DINT",
      "9:6: Implicit conversion from ULINT to INT is not allowed; use ULINT_TO_INT",
      "10:7: Implicit conversion from ULINT to DINT is not allowed; use ULINT_TO_DINT",
    ]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-xword-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("computes the same values", () => {
      const result = compile(MAIN, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_xword_arith",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << (p.L.get() == p.L2.get()) << " " << p.D2.get() << " " << p.D.get()
              << " " << p.I.get() << " " << p.D3.get() << " " << p.U.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("1 200000 -99990 3392 25005 0");
    });

    it("balances xw * n in MIN, MAX, LIMIT and MUX as before", () => {
      const source = `PROGRAM Main
VAR xw : __XWORD; l : LINT := -5; d : DINT := -4; r1 : LINT; r2 : LINT; r3 : LINT; r4 : LINT; END_VAR
xw := 7;
r1 := MAX(xw * 2, l);
r2 := MIN(xw MOD 4, d);
r3 := LIMIT(l, xw * 2, 100);
r4 := MUX(1, xw * 2, l);
END_PROGRAM`;
      const result = compile(source, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_xword_balance",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R1.get() << " " << p.R2.get() << " " << p.R3.get() << " " << p.R4.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("14 -4 14 -5");
    });
  });
});
