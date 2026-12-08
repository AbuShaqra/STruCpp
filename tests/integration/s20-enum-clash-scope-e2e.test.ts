// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: S20 item 79. Item 25's rule for names beyond a POU's own variables. A
 * value of two enumerations in an initial value was emitted as the variable
 * (`I(E2)`), not the variable's enumeration's value; a base member named like
 * an enumerator was the enumerator in a derived FB's body; a CASE label naming
 * a variable (`E2:`) failed g++ and a range (`E0..E1:`) silently read the
 * variable. Now: the enumerator in an initial value (also of a CONFIGURATION
 * global or a library enumeration) and in a CASE label of an enumeration
 * selector; the variable, own or inherited (a library base's too), elsewhere.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE TE : (E0, E1, E2, E3); END_TYPE
TYPE TB : (E2, B1); END_TYPE
CONFIGURATION C
VAR_GLOBAL e3 : TE := TE#E0; x : TE := E3; END_VAR
RESOURCE R ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH t : Main;
END_RESOURCE
END_CONFIGURATION
FUNCTION_BLOCK Base
VAR e1 : INT := 5; e2 : TE := TE#E0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS Base
VAR v : TE := E2; m : INT := E1 + 1; END_VAR
VAR_OUTPUT b : BOOL; r : INT; c : INT; END_VAR
b := v = E2;
r := m;
CASE v OF
E0..E1: c := 1;
E2: c := 2;
ELSE c := 7;
END_CASE;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL e3 : TE; x : TE; END_VAR
VAR e2 : TE := TE#E1; i : TE := E2; d : D; same : BOOL; isE3 : BOOL;
  b : BOOL; r : INT; c : INT; sel : INT; END_VAR
d();
b := d.b;
r := d.r;
c := d.c;
same := i = E2;
isE3 := x = TE#E3;
CASE i OF
E1: sel := 1;
E2: sel := 2;
ELSE sel := 9;
END_CASE;
END_PROGRAM`;

const LIB = `TYPE LS : (S0, S1, LK); END_TYPE
FUNCTION_BLOCK LBase
VAR_OUTPUT q2 : INT := 7; END_VAR
END_FUNCTION_BLOCK`;

const USES_LIB = `TYPE TQ : (Q0, Q1, Q2); END_TYPE
FUNCTION_BLOCK D3 EXTENDS LBase
VAR_OUTPUT r : INT; END_VAR
r := Q2;
END_FUNCTION_BLOCK
PROGRAM Main
VAR lk : LS := LS#S0; i : LS := LK; d3 : D3; r : INT; same : BOOL; isLk : BOOL; END_VAR
d3();
r := d3.r;
same := i = LK;
isLk := i = LS#LK;
END_PROGRAM`;

const library = (): StlibArchive => {
  const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
    name: "s20-79-lib",
    version: "1.0.0",
    namespace: "strucpp",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

describe("S20 item 79: names that are a variable and an enumerator, beyond a POU's own", () => {
  it("names the enumerator in initial values and enumeration CASE labels, the variable elsewhere", () => {
    const result = compile(SOURCE);
    expect(result.errors).toEqual([]);
    // D: E2 in v's value, E1 in m's, E2 in the body, labels E1 and E2;
    // Main: E2 in i's value, the body and a label; C: E3 in x's value
    expect(result.warnings).toHaveLength(9);
    expect(result.cppCode).toContain("V(TE::E2)");
    expect(result.cppCode).toContain("I(TE::E2)");
    expect(result.cppCode).toContain("case TE::E2:");
    expect(result.cppCode).not.toMatch(/case E\d:/);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "strucpp-s20-enumscope-"),
      );
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("reads each name with its one meaning", () => {
      const result = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_enum_clash_scope",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Configuration_C c;
    c.INST.run();
    std::cout << c.INST.B.get() << " " << c.INST.R.get() << " "
              << c.INST.C.get() << " " << c.INST.SAME.get() << " "
              << c.INST.ISE3.get() << " " << c.INST.SEL.get() << std::endl;
    return 0;
}
`,
      });
      console.log(`enum clash scope b r c same isE3 sel: ${stdout}`);
      // D: v = E2 vs member e2 = E0: FALSE; m = member e1 + 1 = 6; v is E2,
      // not in E0..E1: 2. Main: i = TE#E2 vs e2 = E1: FALSE; x = E3: TRUE;
      // i is E2: 2.
      expect(stdout).toBe("0 6 2 0 1 2");
    });

    it("reads a library enumeration's value and a library base's member", () => {
      const result = compile(USES_LIB, {
        headerFileName: "generated.hpp",
        libraries: [library()],
      });
      expect(result.errors).toEqual([]);
      expect(result.warnings).toHaveLength(3);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_enum_clash_scope_lib",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R.get() << " " << p.SAME.get() << " " << p.ISLK.get()
              << std::endl;
    return 0;
}
`,
      });
      console.log(`enum clash scope library r same isLk: ${stdout}`);
      // r is the base's q2 = 7; i = LS#LK vs lk = S0: FALSE; i = LS#LK: TRUE
      expect(stdout).toBe("7 0 1");
    });
  });
});
