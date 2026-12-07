// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a REFERENCE TO a subrange type binds the variable itself, so reads and
 * writes through it reach the variable: REF=, := REF(x), a declaration bound
 * by REF=, a VAR_INPUT of a FUNCTION, METHOD and FUNCTION_BLOCK, an ARRAY
 * element, a STRUCT member, a global and a STRUCT field holding the
 * reference. A store through it is checked against the range as a direct
 * store is. Built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const MAIN = `TYPE SRT : INT (0..100); END_TYPE
TYPE ST : STRUCT f : SRT; END_STRUCT END_TYPE
TYPE HS : STRUCT r : REFERENCE TO SRT; END_STRUCT END_TYPE
VAR_GLOBAL gsr : SRT := 7; gr : REFERENCE TO SRT REF= gsr; END_VAR
FUNCTION F : INT
VAR_INPUT ri : REFERENCE TO SRT; END_VAR
F := ri; ri := ri + 1;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT ri : REFERENCE TO SRT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR_INPUT r : REFERENCE TO SRT; END_VAR
M := r; r := 60;
END_METHOD
o := ri + 1; ri := 50;
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  sr : SRT := 5; rsr : REFERENCE TO SRT; r2 : REFERENCE TO SRT := REF(sr);
  arr : ARRAY[0..2] OF SRT; s : ST; h : HS; fb : FB; ra : REFERENCE TO SRT; rs : REFERENCE TO SRT;
  y : INT; y2 : INT; f1 : INT; m1 : INT; o1 : INT; v : INT := 200;
END_VAR
rsr REF= sr; y := rsr + 1; rsr := 9; y2 := r2;
f1 := F(ri := sr);
fb(ri := sr); o1 := fb.o;
m1 := fb.M(r := sr);
ra REF= arr[1]; ra := 3; rs REF= s.f; rs := 4;
h.r REF= s.f; h.r := h.r + 10;
gr := gr + 1;
rsr := v;
END_PROGRAM`;

describe("S20 item 54: REFERENCE TO a subrange type", () => {
  it("refuses a REFERENCE TO the base type bound to a subrange variable", () => {
    expect(
      compile(`TYPE SRT : INT (0..100); END_TYPE
PROGRAM Main
VAR sr : SRT; ri : REFERENCE TO INT; END_VAR
ri REF= sr;
END_PROGRAM
`).errors.map((e) => `${e.line}:${e.column}: ${e.message}`),
    ).toEqual([
      "4:9: REFERENCE TO INT cannot refer to a SRT variable: writes through the reference would not be checked against the subrange",
    ]);
  });

  it("declares the reference over IEC_RAW and checks a store through it", () => {
    const result = compile(MAIN, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("IEC_REFERENCE_TO<IEC_RAW<SRT>> RSR;");
    expect(result.cppCode).toContain(
      'strucpp::iec_ref(RSR, "rsr", strucpp::iec_site{"MAIN", 31}) = strucpp::iec_subrange_store(V, ::strucpp::SRT_MIN, ::strucpp::SRT_MAX,',
    );
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-srref-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("reads and writes the subrange variable through the reference", () => {
      const result = compile(MAIN, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_subrange_ref",
        mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    try { p.run(); } catch (const std::exception& e) { std::cout << e.what() << "|"; }
    std::cout << p.Y.get() << " " << p.Y2.get() << " " << p.F1.get() << " " << p.O1.get()
              << " " << p.M1.get() << " " << p.SR << " " << p.ARR[1] << " " << p.S.F
              << " " << strucpp::GSR << std::endl;
    return 0;
}
`,
      });
      // y = 5 + 1; rsr := 9 is read back through r2; F reads 9 and writes 10;
      // FB reads 10 and writes 50; M reads 50 and writes 60; 200 faults.
      expect(stdout).toBe(
        "Value 200 outside 0..100 stored in RSR in MAIN, line 31|6 9 9 11 50 60 3 14 8",
      );
    });
  });
});
