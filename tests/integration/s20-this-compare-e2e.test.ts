// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: THIS compared as the own instance's address. `THIS <> 0`, `THIS = p`,
 * `p = THIS`, `THIS = ADR(fb)`, `THIS = THIS`, EQ/NE and the ordering
 * operators compiled THIS as `(*this)` and failed g++; THIS now compares as
 * `ADR(THIS)`, with the rules of any other address operand.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK Base
VAR_OUTPUT q : BOOL; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR_INPUT other : POINTER TO FB; END_VAR
VAR p : POINTER TO FB; pb : POINTER TO Base; pi : POINTER TO INT;
  xw : __XWORD; lw : LWORD; i : INT; END_VAR
VAR_OUTPUT r : ARRAY[1..16] OF BOOL; END_VAR
p := THIS;
pb := THIS;
pi := ADR(i);
xw := ADR(THIS);
lw := ADR(THIS);
r[1] := THIS <> 0;
r[2] := THIS = 0;
r[3] := THIS = p;
r[4] := p <> THIS;
r[5] := THIS = THIS;
r[6] := EQ(THIS, p);
r[7] := NE(THIS, 0);
r[8] := THIS = pb;
r[9] := THIS = other;
r[10] := THIS = pi;
r[11] := THIS = xw;
r[12] := THIS = lw;
r[13] := (THIS) < other OR THIS > other;
r[14] := THIS >= THIS;
r[15] := THIS = ADR(THIS);
r[16] := other = THIS;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; g : FB; END_VAR
f(other := ADR(g));
END_PROGRAM`;

const errorsOf = (body: string): string[] =>
  compile(`FUNCTION_BLOCK FB
VAR b : BOOL; x : REAL; s : STRING; END_VAR
${body}
END_FUNCTION_BLOCK`).errors.map((e) => `${e.line}:${e.column}: ${e.message}`);

describe("S20 item 58: THIS compared as an address", () => {
  it("compiles THIS as the own instance's address in a comparison", () => {
    const result = compile(SOURCE, { strict: true });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).not.toContain("(*this) ==");
    expect(result.cppCode).not.toContain("(*this) !=");
    expect(result.cppCode).toContain("&((*this)) != 0");
    expect(result.cppCode).toContain("(&((*this)) == P)");
  });

  it.each([
    ["b := THIS = x;", "3:6", "REAL"],
    ["b := s <> THIS;", "3:6", "STRING"],
    ["b := THIS > TRUE;", "3:6", "BOOL"],
  ])("still refuses %s", (body, at, name) => {
    expect(errorsOf(body)).toEqual([
      `${at}: A pointer or an address cannot be compared with ${name}; it compares only with another address or an integer`,
    ]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-thiscmp-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("gives each comparison of THIS its value", () => {
      const result = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_this_compare",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    for (int i = 1; i <= 16; ++i) std::cout << m.F.R[i].get();
    std::cout << std::endl;
    return 0;
}
`,
      });
      console.log(`THIS comparisons r[1..16]: ${stdout}`);
      // FALSE: r[2] (THIS = 0), and r[4], r[9], r[16] (other is g) and r[10] (an INT)
      expect(stdout).toBe("1010111100111110");
    });
  });
});
