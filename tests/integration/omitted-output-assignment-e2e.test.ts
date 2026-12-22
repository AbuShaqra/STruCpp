// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * E2E for omitted named output assignments (`Q :=`, `Q := ,`): the output is
 * unconnected, other arguments and captures still reach the callee.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)("omitted output assignment - g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-omitout-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs FUNCTION, FB and method calls with Q := and Q := ,", () => {
    const r = compile(
      `INTERFACE I
METHOD M : INT
VAR_INPUT x : INT := 5; END_VAR
VAR_OUTPUT Q : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION Fn : INT
VAR_INPUT x : INT := 5; y : INT := 6; END_VAR
VAR_OUTPUT Q : INT; R : INT; END_VAR
Q := x + 1; R := y + 2;
Fn := Q * 10 + R;
END_FUNCTION
FUNCTION_BLOCK Obj IMPLEMENTS I
VAR_INPUT x : INT := 5; y : INT := 6; END_VAR
VAR_OUTPUT Q : INT; R : INT; END_VAR
METHOD M : INT
VAR_INPUT x : INT := 5; END_VAR
VAR_OUTPUT Q : INT; END_VAR
Q := x + 1;
M := Q;
END_METHOD
Q := x + 1; R := y + 2;
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  a1, a2, a3, a4, a5 : INT; rr1, rr2 : INT;
  o : Obj; itf : I;
END_VAR
a1 := Fn(x := 1, y := 2, Q := , R => rr1);
a2 := Fn(Q := , x := 3, y := 4);
o(x := 1, y := 2, Q := , R => rr2);
o(x := 1, y := 2, Q := ,);
a3 := o.Q;
a4 := o.M(x := 2, Q := );
itf := o;
a5 := itf.M(x := 4, Q := ,);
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
      testName: "omitted_output_basic",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.A1) << " " << TO_DINT(m.RR1) << " "
              << TO_DINT(m.A2) << " " << TO_DINT(m.RR2) << " "
              << TO_DINT(m.A3) << " " << TO_DINT(m.A4) << " "
              << TO_DINT(m.A5) << std::endl;
    return 0;
}
`,
    });
    // Fn(1,2): Q=2,R=4 -> a1=24, rr1=4; Fn(3,4): Q=4,R=6 -> a2=46.
    // o(1,2): Q=2,R=4 captured -> rr2=4, o.Q=2; o.M(2)=3; itf.M(4)=5.
    expect(stdout).toBe("24 4 46 4 2 3 5");
  });
});
