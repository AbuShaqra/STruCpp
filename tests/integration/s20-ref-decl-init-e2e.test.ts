// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a REFERENCE TO declaration bound by its initial value, written
 * `REF= x` or `:= x`, as `:= REF(x)` binds it: globals, FB members, program
 * locals and a TYPE alias of a REFERENCE TO. Built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const MAIN = `FUNCTION_BLOCK Counter
VAR_OUTPUT n : INT; END_VAR
n := n + 1;
END_FUNCTION_BLOCK
TYPE T_R : REFERENCE TO INT; END_TYPE
VAR_GLOBAL
  gc : Counter;
  gx : INT := 5;
  pc : REFERENCE TO Counter := gc;
  rx : REFERENCE TO INT REF= gx;
  ra : T_R := gx;
END_VAR
FUNCTION_BLOCK Holder
VAR y : INT := 3; ry : REFERENCE TO INT REF= y; rz : REFERENCE TO INT := y; END_VAR
VAR_OUTPUT o : INT; END_VAR
ry := ry + 10; rz := rz + 1;
o := y;
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : Holder; lx : INT := 2; lr : T_R REF= lx; a : INT; b : INT; c : INT; d : INT; END_VAR
pc(); pc();
rx := rx + 1;
ra := ra * 2;
h();
lr := 9;
a := gc.n; b := gx; c := h.o; d := lx;
END_PROGRAM`;

function errors(source: string): string[] {
  return compile(source).errors.map(
    (e) => `${e.line}:${e.column}: ${e.message}`,
  );
}

describe("S20 item 21: REFERENCE TO bound by its declaration", () => {
  it("refuses REF= on what is no REFERENCE TO, and values that are no variable", () => {
    expect(
      errors(`VAR_GLOBAL
  x : INT := 5;
  i : INT REF= x;
  r1 : REFERENCE TO INT := 5;
  r2 : REFERENCE TO INT REF= x + 1;
END_VAR
PROGRAM Main
VAR p : POINTER TO INT REF= x; END_VAR
END_PROGRAM
`),
    ).toEqual([
      "3:16: REF= binds only a REFERENCE TO; 'i' is not one",
      "4:28: REFERENCE TO 'r1' is bound by its initial value only to a variable: REF= x, := x or := REF(x)",
      "5:30: REFERENCE TO 'r2' must be bound to a variable, not an expression",
      "8:29: REF= binds only a REFERENCE TO; 'p' is not one",
    ]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-refdecl-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("binds REF= x and := x as := REF(x)", () => {
      const result = compile(MAIN, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_ref_decl_init",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.A.get() << " " << p.B.get() << " " << p.C.get() << " " << p.D.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("2 12 14 9");
    });
  });
});
