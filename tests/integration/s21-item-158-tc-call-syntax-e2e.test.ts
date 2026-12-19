// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 158: omitted named values, trailing commas, empty init
 * parentheses and empty array literals build and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION Sum : INT
VAR_INPUT x : INT := 1; y : INT := 2; END_VAR
Sum := x * 10 + y;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT a : INT := 5; b : INT := 6; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := a * 10 + b;
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  fb : FB();
  empty : ARRAY[0..1] OF INT := [];
  spare : ARRAY[0..1] OF INT;
  x : INT;
END_VAR
fb(a := , b := 2,);
fb(o => , a := 1,);
spare := [];
x := fb.o + Sum(x := , y := 3,) + spare[0];
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 158: TwinCAT call and literal syntax — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-158-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs a program using the TwinCAT call and literal forms", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "tc_call_syntax",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.X.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("25");
    });
  },
);
