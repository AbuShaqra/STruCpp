// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 121: a STRUCT field default folding a global constant still
 * builds and runs with g++, beside the new refusals of global variables.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `VAR_GLOBAL CONSTANT K : INT := 4; END_VAR
TYPE S : STRUCT a : INT := K * 2; b : INT := K + 1; END_STRUCT END_TYPE
PROGRAM MAIN
VAR s : S; o : INT; END_VAR
o := s.a + s.b;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 121: STRUCT field defaults and globals",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-121-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("folds a global constant default and runs", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.O) << std::endl;
    return 0;
}
`;
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode!,
          cppCode: r.cppCode!,
          testName: "s21_121_struct_defaults",
          mainCode: main,
        }).trim(),
      ).toBe("13");
    });
  },
);
