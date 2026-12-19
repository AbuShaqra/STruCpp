// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 161: statement labels and permissive FOR with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `PROGRAM Main
VAR i : INT; j : INT; sum : INT; END_VAR
sum := 0;
FOR i := 1 TO j := 3 DO
  sum := sum + i;
END_FOR;
start:
IF j = 3 THEN
  done:
  sum := sum + j;
END_IF;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 161: statement labels and permissive FOR — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-161-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs a labeled program with a permissive FOR", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "statement_labels_permissive_for",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.SUM.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("9");
    });
  },
);
