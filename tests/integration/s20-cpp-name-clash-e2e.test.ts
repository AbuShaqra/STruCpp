// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 16, built with g++ and run: a declaration named like a runtime
 * function is emitted as NAME_; when another declaration is already named
 * NAME_ (a FUNCTION `Div` beside `Div_`, an FB `Max` beside a TYPE `Max_`, a
 * global `Sqrt` beside `Sqrt_`), the renamed one takes another underscore,
 * and each call reaches its own declaration.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const SOURCE = `FUNCTION Div : INT
VAR_INPUT a, b : INT; END_VAR
Div := a / b;
END_FUNCTION
FUNCTION Div_ : INT
VAR_INPUT a, b : INT; END_VAR
Div_ := a - b;
END_FUNCTION
FUNCTION_BLOCK Max
VAR_OUTPUT o : INT; END_VAR
o := 7;
END_FUNCTION_BLOCK
TYPE Max_ : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION Abs_ : INT
VAR_INPUT a : INT; END_VAR
Abs_ := a + 100;
END_FUNCTION
FUNCTION Abs : INT
VAR_INPUT a : INT; END_VAR
Abs := a + 1;
END_FUNCTION
VAR_GLOBAL
  Sqrt : INT := 3; Sqrt_ : INT := 4;
END_VAR
PROGRAM MAIN
VAR m : Max; s : Max_; r1, r2, r3, r4, r5, r6 : INT; END_VAR
m(); s.a := 5;
r1 := Div(8, 2); r2 := Div_(8, 2);
r3 := Abs(1); r4 := Abs_(1);
r5 := m.o + s.a; r6 := Sqrt * 10 + Sqrt_;
END_PROGRAM`;

describe("S20 item 16: C++ names", () => {
  it("gives each declaration its own C++ name", () => {
    const result = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const declared = (re: RegExp): string[] =>
      [...result.headerCode.matchAll(re)].map((m) => m[1]!);
    expect(declared(/^IEC_INT (\w+)\(/gm).sort()).toEqual([
      "ABS_",
      "ABS__",
      "DIV_",
      "DIV__",
    ]);
    expect(declared(/^inline IEC_INT (SQRT\w*) =/gm).sort()).toEqual([
      "SQRT_",
      "SQRT__",
    ]);
  });
});

describeIfGpp("S20 item 16 e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-names-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("builds and calls each declaration", () => {
    const result = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "name_clash",
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R1 << " " << p.R2 << " " << p.R3 << " " << p.R4 << " "
              << p.R5 << " " << p.R6 << std::endl;
    return 0;
}
`,
    });
    expect(out.trim()).toBe("4 6 2 101 12 34");
  });
});
