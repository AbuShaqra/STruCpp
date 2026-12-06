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

  it("refuses REF= on a STRUCT field that is no REFERENCE TO, also as a feature", () => {
    const src = `TYPE S : STRUCT i : INT REF= 7; END_STRUCT END_TYPE
PROGRAM Main VAR s : S; END_VAR END_PROGRAM
`;
    expect(errors(src)).toEqual([
      "1:30: REF= binds only a REFERENCE TO; 'i' is not one",
    ]);
    expect(
      compile(src, { dialect: "iec-3" }).errors.map((e) => e.message),
    ).toContain("REF= needs the feature ref_assign");
  });

  it("refuses an enumeration value as what a reference is bound to", () => {
    expect(
      errors(`TYPE E : (Red, Green) := Red; END_TYPE
PROGRAM Main
VAR r1 : REFERENCE TO E := Green; r2 : REFERENCE TO E REF= E.Green; END_VAR
END_PROGRAM
`),
    ).toEqual([
      "3:28: REFERENCE TO 'r1' cannot be bound to the enumeration value 'Green'",
      "3:60: REFERENCE TO 'r2' cannot be bound to the enumeration value 'E.Green'",
    ]);
  });

  it("checks a CONFIGURATION global's binding in its own scope", () => {
    expect(
      errors(`CONFIGURATION C
VAR_GLOBAL cx : INT := 3; cr : REFERENCE TO DINT := cx; cw : REFERENCE TO INT REF= nosuch; END_VAR
RESOURCE R ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM pm WITH t : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main VAR a : INT; END_VAR a := 1; END_PROGRAM
`),
    ).toEqual([
      "2:53: REFERENCE TO DINT cannot refer to an INT variable",
      "2:84: Undeclared variable 'nosuch'",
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
