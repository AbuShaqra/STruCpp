// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * E2E for interface variables initialized with an FB instance implementing
 * the interface: declaration, FB-member, local, global and library binding.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)("interface variable from FB - g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-itf-fb-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("binds PROGRAM, FB-member, FUNCTION and METHOD initializers to the same instance", () => {
    const r = compile(
      `INTERFACE I
METHOD Get : INT
END_METHOD
END_INTERFACE
INTERFACE I2 EXTENDS I
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
VAR PUBLIC x : INT := 5; END_VAR
METHOD Get : INT
Get := x;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2 EXTENDS FB
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB3 IMPLEMENTS I2
METHOD Get : INT
Get := 30;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC fb : FB; ip : I := fb; END_VAR
METHOD LocalGet : INT
VAR bf : FB; lip : I := bf; END_VAR
bf.x := 12;
LocalGet := lip.Get();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F_LOCAL : INT
VAR bf : FB; lip : I := bf; END_VAR
bf.x := 11;
F_LOCAL := lip.Get();
END_FUNCTION
PROGRAM Main
VAR
  fb : FB; fb2 : FB2; fb3 : FB3; h : Holder;
  ip1 : I := fb; ip2 : I := fb2; ip3 : I := fb3;
  ic : I2 := fb3; ia : I := ic; same : I;
  r1, r2, r3, r4, r5, r6, r7 : INT;
  b1, b2 : BOOL;
END_VAR
fb.x := 9;
r1 := ip1.Get();
same := fb;
b1 := ip1 = same;
h.fb.x := 7;
r2 := h.ip.Get();
same := h.fb;
b2 := h.ip = same;
fb2.x := 6;
r3 := ip2.Get();
r4 := ip3.Get();
r5 := F_LOCAL();
r6 := h.LocalGet();
r7 := ia.Get();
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
      testName: "itf_fb_local",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R1) << " " << TO_BOOL(m.B1) << " "
              << TO_DINT(m.R2) << " " << TO_BOOL(m.B2) << " "
              << TO_DINT(m.R3) << " " << TO_DINT(m.R4) << " "
              << TO_DINT(m.R5) << " " << TO_DINT(m.R6) << " "
              << TO_DINT(m.R7) << std::endl;
    return 0;
}
`,
    });
    // r1=9 b1=1 r2=7 b2=1 r3=6 r4=30 r5=11 r6=12 r7=30
    expect(stdout).toBe("9 1 7 1 6 30 11 12 30");
  });

  it("binds global and THIS initializers", () => {
    const r = compile(
      `INTERFACE I
METHOD Get : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
VAR PUBLIC x : INT := 5; END_VAR
METHOD Get : INT
Get := x;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Self IMPLEMENTS I
VAR PUBLIC ip : I := THIS; END_VAR
METHOD Get : INT
Get := 44;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  gip : I := gfb;
  gfb : FB;
END_VAR
PROGRAM Main
VAR s : Self; r1, r2 : INT; b : BOOL; same : I; END_VAR
gfb.x := 13;
r1 := gip.Get();
same := gfb;
b := gip = same;
r2 := s.ip.Get();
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
      testName: "itf_fb_global",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R1) << " " << TO_BOOL(m.B) << " "
              << TO_DINT(m.R2) << std::endl;
    return 0;
}
`,
    });
    // r1=13 b=1 r2=44
    expect(stdout).toBe("13 1 44");
  });

  it("initializes interface arrays and STRUCT fields from an FB instance", () => {
    const r = compile(
      `INTERFACE I
METHOD Get : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
VAR PUBLIC x : INT := 5; END_VAR
METHOD Get : INT
Get := x;
END_METHOD
END_FUNCTION_BLOCK
TYPE S : STRUCT ips : ARRAY[0..1] OF I; END_STRUCT END_TYPE
TYPE SD : STRUCT ips : ARRAY[0..1] OF I := [NULL, NULL]; END_STRUCT END_TYPE
PROGRAM Main
VAR fb : FB; ips : ARRAY[0..1] OF I := [fb, fb];
  s : S := (ips := [fb, fb]); sd : SD; r1, r2 : INT; b : BOOL; END_VAR
fb.x := 14;
r1 := ips[1].Get();
r2 := s.ips[0].Get();
b := sd.ips[0] = NULL;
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
      testName: "itf_fb_arrays",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R1) << " " << TO_DINT(m.R2) << " "
              << TO_BOOL(m.B) << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("14 14 1");
  });

  it("binds a CONFIGURATION VAR_GLOBAL interface initializer", () => {
    const r = compile(
      `INTERFACE I
METHOD Get : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
VAR PUBLIC x : INT := 5; END_VAR
METHOD Get : INT
Get := x;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gfb : FB; END_VAR
PROGRAM Main
VAR_EXTERNAL gip : I; END_VAR
VAR_OUTPUT r : INT; END_VAR
gfb.x := 21;
r := gip.Get();
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL gip : I := gfb; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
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
      testName: "itf_fb_config",
      mainCode: `#include <iostream>
int main() {
    using namespace strucpp;
    Configuration_CFG c;
    c.INST.run();
    std::cout << TO_DINT(c.INST.R) << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("21");
  });

  it("binds a library FB instance", () => {
    const built = compileStlib(
      [
        {
          fileName: "L.st",
          source: `INTERFACE LI
METHOD Get : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK LFB IMPLEMENTS LI
VAR PUBLIC x : INT := 5; END_VAR
METHOD Get : INT
Get := x;
END_METHOD
END_FUNCTION_BLOCK`,
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.errors).toEqual([]);
    const r = compile(
      `PROGRAM Main
VAR lfb : LFB; ip : LI := lfb; r : INT; END_VAR
lfb.x := 21;
r := ip.Get();
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [built.archive!] },
    );
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      timeout: 15000,
      testName: "itf_fb_library",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R) << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("21");
  });
});
