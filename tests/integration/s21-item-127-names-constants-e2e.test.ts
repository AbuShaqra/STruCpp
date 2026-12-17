// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 127: g++ builds and runs the forms the item fixed: a
 * subrange and a value from LINT's minimum literal, and CASE labels naming
 * constants.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)(
  "S21 item 127: names and constants that fail g++",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-127-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs a subrange from LINT's minimum literal and a value of it", () => {
      const r = compile(
        `TYPE R : LINT(-9223372036854775808..9223372036854775807); END_TYPE
PROGRAM MAIN
VAR r : R; v : LINT(-9223372036854775808..10); out : LINT; END_VAR
r := -9223372036854775808;
v := r;
out := v;
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      );
      expect(r.errors).toEqual([]);
      const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.OUT) << std::endl;
    return 0;
}
`;
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode!,
          cppCode: r.cppCode!,
          testName: "s21_127_lint_min",
          mainCode: main,
        }).trim(),
      ).toBe("-9223372036854775808");
    });

    it("runs CASE labels naming constants and an enum constant", () => {
      const r = compile(
        `TYPE E : (EA, EB); END_TYPE
VAR_GLOBAL CONSTANT G : INT := 2; END_VAR
VAR_GLOBAL CONSTANT CE : E := E.EB; END_VAR
PROGRAM MAIN
VAR CONSTANT L : INT := 3; END_VAR
VAR i, out : INT; ee : E; END_VAR
i := 2;
CASE i OF
  G: out := 10;
  ELSE out := 0;
END_CASE;
i := 5;
CASE i OF
  L + 2: out := out + 100;
  ELSE out := out + 1;
END_CASE;
ee := E.EB;
CASE ee OF
  CE: out := out + 1000;
  ELSE out := out + 1;
END_CASE;
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      );
      expect(r.errors).toEqual([]);
      const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.OUT) << std::endl;
    return 0;
}
`;
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode!,
          cppCode: r.cppCode!,
          testName: "s21_127_case_const",
          mainCode: main,
        }).trim(),
      ).toBe("1110");
    });
  },
);
