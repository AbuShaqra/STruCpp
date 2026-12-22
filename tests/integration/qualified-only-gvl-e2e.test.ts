// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a qualified-only global variable list is reached through its list name.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `{attribute 'qualified_only'}
VAR_GLOBAL
gap_Backup : INT := 3;
eDutType : INT := 4;
END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := GVL.gap_Backup + GVL.eDutType;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("qualified_only global variable list — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-qgvl-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("reads its globals through the list name", () => {
    const r = compile(SOURCE, {
      fileName: "GVL.st",
      headerFileName: "generated.hpp",
      features: ["+named_global_lists"],
    });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "qualified_only_gvl",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << static_cast<long>(p.X.get()) << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("7");
  });

  it("runs methods on the instances of the list", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_Counter
VAR_INPUT start : INT; END_VAR
VAR_OUTPUT total : INT; END_VAR
METHOD PUBLIC Cyclic
total := total + 1;
END_METHOD
METHOD PUBLIC Add : INT
VAR_INPUT a : INT; b : INT; END_VAR
total := total + a * b;
Add := total;
END_METHOD
total := start;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Derived EXTENDS FB_Counter
END_FUNCTION_BLOCK
TYPE ST_Cell : STRUCT fb : FB_Counter; END_STRUCT END_TYPE
{attribute 'qualified_only'}
VAR_GLOBAL
fbStation : FB_Counter;
fbDerived : FB_Derived;
cell : ST_Cell;
END_VAR
PROGRAM Main
VAR
  fbStation : FB_Counter;
  station : INT; derived : INT; nested : INT; own : INT; ret : INT;
END_VAR
GVL.fbStation.Cyclic();
ret := GVL.fbStation.Add(b := 3, a := 2);
GVL.fbDerived.Cyclic();
GVL.cell.fb(start := 40);
GVL.cell.fb.Cyclic();
fbStation.Add(10, 10);
station := GVL.fbStation.total;
derived := GVL.fbDerived.total;
nested := GVL.cell.fb.total;
own := fbStation.total;
END_PROGRAM
`,
      {
        fileName: "GVL.st",
        headerFileName: "generated.hpp",
        features: ["+named_global_lists"],
      },
    );
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "qualified_only_gvl_methods",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    p.run();
    std::cout << p.STATION.get() << " " << p.RET.get() << " "
              << p.DERIVED.get() << " " << p.NESTED.get() << " "
              << p.OWN.get() << std::endl;
    return 0;
}
`,
    });
    // Two scans: station 2 * (1 + 6), derived 2 * 1, nested set to 40 then + 1.
    expect(stdout).toBe("14 14 2 41 200");
  });
});
