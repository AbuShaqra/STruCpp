// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 149: a named argument before a positional one in a method
 * call binds and runs as codegen places the positional argument, built with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK FB
METHOD M : DINT
VAR_INPUT a : INT; q : BOOL; END_VAR
M := a + BOOL_TO_DINT(q);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION GetF : FB
VAR f : FB; END_VAR
GetF := f;
END_FUNCTION
PROGRAM Main
VAR f : FB; n1, n2 : DINT; END_VAR
n1 := f.M(q := TRUE, 5);
n2 := GetF().M(q := FALSE, 7);
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 149: method argument binding — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-149-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("binds named and positional method arguments as codegen does", () => {
      const r = compile(SOURCE, {
        headerFileName: "generated.hpp",
        features: ["+call_result_access"],
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "method_arg_binding",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.N1.get() << " " << p.N2.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("6 7");
    });
  },
);
