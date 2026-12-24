// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a FOR loop that counts in a global, a member or a REFERENCE TO is a
 * store: a call whose body holds one has the arguments before it read first.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `VAR_GLOBAL gf : INT; END_VAR
FUNCTION_BLOCK Obj
VAR_EXTERNAL gi : INT; END_VAR
VAR k : INT; END_VAR
METHOD PUBLIC A : DINT FOR gi := 1 TO 3 DO A := A + gi; END_FOR; END_METHOD
METHOD PUBLIC M : DINT FOR k := 1 TO 3 DO M := M + k; END_FOR; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Sub EXTENDS Obj
METHOD PUBLIC B : DINT FOR gi := 1 TO 3 DO B := B + gi; END_FOR; END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : DINT
FOR gf := 1 TO 3 DO F := F + gf; END_FOR;
END_FUNCTION
FUNCTION R : DINT
VAR rr : REFERENCE TO INT; END_VAR
rr REF= gf;
FOR rr := 1 TO 3 BY 1 DO R := R + rr; END_FOR;
END_FUNCTION
FUNCTION G : DINT VAR_INPUT a, b : DINT; END_VAR G := a * 100 + b; END_FUNCTION
PROGRAM Main
VAR_EXTERNAL gi : INT; END_VAR
VAR s : Sub; r1, r2, r3, r4, r5 : DINT; END_VAR
gi := 1; r1 := G(gi, s.A());
gi := 1; r2 := G(gi, s.B());
r3 := G(s.k, s.M());
gf := 1; r4 := G(gf, F());
gf := 1; r5 := G(gf, R());
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL gi : INT; END_VAR
RESOURCE Res ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

const MAIN = `#include <iostream>
#include "generated.hpp"
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  std::cout << p.R1 << " " << p.R2 << " " << p.R3 << " " << p.R4 << " "
            << p.R5 << std::endl;
}
`;

describe.skipIf(!hasGpp)("a FOR loop counting in shared storage", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-foreff-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("is a store the arguments before the call do not see", () => {
    const result = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode: MAIN,
      testName: "foreff",
    });
    expect(out).toBe("106 106 6 106 106");
  });
});
