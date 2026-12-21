// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * E2E for VAR_IN_OUT CONSTANT: read-only references reach the caller's
 * variable (ADR identity), literals and expressions use a temporary, and
 * library functions/FBs keep the read-only parameter.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)("VAR_IN_OUT CONSTANT - g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-vioc-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs read-only in-outs of functions, FBs, methods and programs", () => {
    const r = compile(
      `FUNCTION F_ADD : INT
VAR_IN_OUT CONSTANT x : INT; END_VAR
F_ADD := x + 10;
END_FUNCTION
FUNCTION F_ADDR : ULINT
VAR_IN_OUT CONSTANT x : INT; END_VAR
F_ADDR := ADR(x);
END_FUNCTION
FUNCTION F_LEN : INT
VAR_IN_OUT CONSTANT s : STRING(10); END_VAR
F_LEN := LEN(s);
END_FUNCTION
FUNCTION F_ARR : INT
VAR_IN_OUT CONSTANT a : ARRAY[0..1] OF INT; END_VAR
F_ARR := a[0] + a[1];
END_FUNCTION
FUNCTION F_VLA : INT
VAR_IN_OUT CONSTANT a : ARRAY[*] OF INT; END_VAR
F_VLA := a[0] + a[1];
END_FUNCTION
FUNCTION_BLOCK FB_SUM
VAR_IN_OUT CONSTANT x : INT; END_VAR
VAR_OUTPUT y : INT; z : ULINT; END_VAR
y := x + 100;
z := ADR(x);
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_METHOD
METHOD M : INT
VAR_IN_OUT CONSTANT v : INT; END_VAR
M := v * 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM P_RUN
VAR_IN_OUT CONSTANT x : INT; END_VAR
VAR y : INT; END_VAR
y := x + 1000;
END_PROGRAM
PROGRAM Main
VAR
  a : INT := 5;
  arr : ARRAY[0..1] OF INT := [4, 5];
  fb : FB_SUM;
  fm : FB_METHOD;
  p : P_RUN;
  r1, r2, r3, r4, r5, r6, r7, r8, r9, r10 : INT;
  pa, px, pl : ULINT;
  same, litDiff : BOOL;
END_VAR
r1 := F_ADD(a);
r2 := F_ADD(7);
fb(x := a);
r3 := fb.y;
r4 := fm.M(6);
fb(x := 3);
r5 := fb.y;
p(x := a);
r6 := p.y;
r7 := F_LEN('abc') * 10 + F_ARR(arr);
r8 := F_ADD(TRUE);
r9 := F_ADD(2.5);
r10 := F_VLA([4, 5]);
pa := ADR(a);
px := F_ADDR(a);
same := pa = px;
pl := fb.z;
litDiff := F_ADDR(5) <> pa;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      timeout: 15000,
      testName: "vioc_basic",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R1) << " " << TO_DINT(m.R2) << " "
              << TO_DINT(m.R3) << " " << TO_DINT(m.R4) << " "
              << TO_DINT(m.R5) << " " << TO_DINT(m.R6) << " "
              << TO_DINT(m.R7) << " " << TO_DINT(m.R8) << " "
              << TO_DINT(m.R9) << " " << TO_DINT(m.R10) << " "
              << TO_BOOL(m.SAME) << " " << TO_BOOL(m.LITDIFF) << std::endl;
    return 0;
}
`,
    });
    // r1=15, r2=17, r3=105, r4=12, r5=103, r6=1005, r7=39, r8=11, r9=12, r10=9, same=1, litDiff=1
    expect(stdout).toBe("15 17 105 12 103 1005 39 11 12 9 1 1");
  });

  it("runs library read-only in-outs", () => {
    const built = compileStlib(
      [
        {
          source: `FUNCTION LF : INT
VAR_IN_OUT CONSTANT x : INT; END_VAR
LF := x + 5;
END_FUNCTION
FUNCTION_BLOCK LFB
VAR_IN_OUT CONSTANT x : INT; END_VAR
VAR_OUTPUT y : INT; z : ULINT; END_VAR
y := x + 7;
z := ADR(x);
END_FUNCTION_BLOCK`,
          fileName: "L.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.errors).toEqual([]);
    const r = compile(
      `PROGRAM Main
VAR a : INT := 3; lfb : LFB; r1, r2, r3 : INT; pa, lbp : ULINT; same : BOOL; END_VAR
r1 := LF(a);
r2 := LF(10);
lfb(x := a);
r3 := lfb.y;
pa := ADR(a);
lbp := lfb.z;
same := pa = lbp;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [built.archive!] },
    );
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      timeout: 15000,
      testName: "vioc_library",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R1) << " " << TO_DINT(m.R2) << " "
              << TO_DINT(m.R3) << " " << TO_BOOL(m.SAME) << std::endl;
    return 0;
}
`,
    });
    // 8, 15, 10, same address 1
    expect(stdout).toBe("8 15 10 1");
  });
});
