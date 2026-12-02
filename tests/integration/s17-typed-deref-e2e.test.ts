// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: `p^` typed by its pointee gives the values of the same expression on a
 * variable (a REAL or LINT pointee in REAL arithmetic), keeps what it gave
 * where it ran (an alias pointee, the warned forms), and the date and time
 * comparison functions that warn still run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)("p^ typed by its pointee — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s17deref-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const build = (source: string, names: string[]): string => {
    const result = compile(source, { headerFileName: "generated.hpp" });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s17deref_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${names.map((v) => `(double)p.${v}`).join(` << " " << `)} << std::endl;
    return 0;
}
`,
    });
  };

  it("computes p^ arithmetic as on a variable, and keeps the forms that ran", () => {
    const src = `TYPE AI : INT; END_TYPE
PROGRAM Main
VAR x : INT := 3; ya : AI := 4; li : LINT := 6; lt : LTIME := LTIME#2ms; t : TIME := T#7ms; r : REAL := 2.5;
  pi : POINTER TO INT; pli : POINTER TO LINT; pa : POINTER TO AI; pr : POINTER TO REAL;
  plt : POINTER TO LTIME; rfr : REF_TO REAL;
  R1, R2, R3, R4 : LREAL; K1, K2 : LINT; B1, B2 : BOOL; y : INT := 9; END_VAR
pi := ADR(y); pli := ADR(li); pa := ADR(ya); pr := ADR(r); plt := ADR(lt); rfr := REF(r);
R1 := pr^ + li;
R2 := pli^ * 2.5;
R3 := pa^ * 2.5;
R4 := rfr^ + li;
pi^ := lt;
K1 := y;
B1 := GT(li, lt);
B2 := NOT pi^;
x := plt^;
K2 := x;
END_PROGRAM
`;
    expect(build(src, ["R1", "R2", "R3", "R4", "K1", "B1", "B2", "K2"])).toBe(
      "8.5 15 10 8.5 -31616 0 1 -31616",
    );
  });

  it("stores an address offset beside a 64-bit pointee as before (warned)", () => {
    const src = `PROGRAM Main
VAR x : INT := 3; lt : LTIME := LTIME#2ms; plt : POINTER TO LTIME; k : INT := 5; END_VAR
plt := ADR(lt);
k := ADR(x) - ADR(x) + 0 * plt^;
END_PROGRAM
`;
    expect(build(src, ["K"])).toBe("0");
  });
});
