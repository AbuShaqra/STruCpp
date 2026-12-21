// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A REFERENCE TO input bound to 0 or NULL is unbound end to end (g++):
 * __ISVALIDREF is false, the callee's guard does not dereference it, and a
 * variable argument still binds by reference.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const SOURCE = `TYPE ST_R : STRUCT x : INT; END_STRUCT END_TYPE
TYPE MyInt : INT; END_TYPE
FUNCTION_BLOCK FB_Obj
END_FUNCTION_BLOCK
FUNCTION IsRef : BOOL
VAR_INPUT r : REFERENCE TO INT; END_VAR
  IF __ISVALIDREF(r) THEN
    r := r + 1;
    IsRef := TRUE;
  ELSE
    IsRef := FALSE;
  END_IF;
END_FUNCTION
FUNCTION IsRefSt : BOOL
VAR_INPUT r : REFERENCE TO ST_R; END_VAR
  IsRefSt := __ISVALIDREF(r);
END_FUNCTION
FUNCTION IsRefArr : BOOL
VAR_INPUT r : REFERENCE TO ARRAY[0..1] OF INT; END_VAR
  IsRefArr := __ISVALIDREF(r);
END_FUNCTION
FUNCTION IsRefAlias : BOOL
VAR_INPUT r : REFERENCE TO MyInt; END_VAR
  IsRefAlias := __ISVALIDREF(r);
END_FUNCTION
FUNCTION IsRefFb : BOOL
VAR_INPUT r : REFERENCE TO FB_Obj; END_VAR
  IsRefFb := __ISVALIDREF(r);
END_FUNCTION
FUNCTION_BLOCK FB_R
VAR_INPUT r : REFERENCE TO INT; k : INT; END_VAR
VAR_OUTPUT ok : BOOL; END_VAR
  ok := __ISVALIDREF(r);
  IF ok THEN r := r + k; END_IF;
END_FUNCTION_BLOCK
PROGRAM Main
VAR b0, b1, b2, fb0, fb1 : BOOL; x : INT := 5; n : INT := 2; fb : FB_R;
  bs0, bs1, ba0, ba1, bal0, bf0, bf1 : BOOL; END_VAR
b0 := IsRef(0);
b1 := IsRef(NULL);
b2 := IsRef(x);
fb(r := 0, k := n);
fb0 := fb.ok;
fb(r := x, k := n);
fb1 := fb.ok;
bs0 := IsRefSt(0);
bs1 := IsRefSt(NULL);
ba0 := IsRefArr(0);
ba1 := IsRefArr(NULL);
bal0 := IsRefAlias(0);
bf0 := IsRefFb(0);
bf1 := IsRefFb(NULL);
END_PROGRAM
`;

describeIfGpp("REFERENCE TO input bound to 0 or NULL — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ref-null-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("reports unbound references without faulting and binds variables", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "reference_null_input",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << (bool)p.B0 << (bool)p.B1 << (bool)p.B2 << (bool)p.FB0
            << (bool)p.FB1 << " " << (int)p.X << " " << (bool)p.BS0
            << (bool)p.BS1 << (bool)p.BA0 << (bool)p.BA1 << (bool)p.BAL0
            << (bool)p.BF0 << (bool)p.BF1 << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("00101 8 0000000");
  });
});
