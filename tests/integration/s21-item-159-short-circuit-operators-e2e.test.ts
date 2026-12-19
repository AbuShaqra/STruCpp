// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 159: AND_THEN and OR_ELSE short-circuit side effects and
 * precedence in generated C++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION Inc : BOOL
VAR_IN_OUT n : DINT; END_VAR
n := n + 1;
Inc := TRUE;
END_FUNCTION
PROGRAM Main
VAR
  n : DINT;
  r1, r2, r3, r4, r5 : BOOL;
END_VAR
r1 := FALSE AND_THEN Inc(n);
r2 := TRUE OR_ELSE Inc(n);
r3 := TRUE AND_THEN Inc(n);
r4 := FALSE OR_ELSE Inc(n);
r5 := FALSE AND_THEN TRUE OR_ELSE TRUE;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 159: short-circuit operators — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-159-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("short-circuits side effects and keeps operator precedence", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "short_circuit_operators",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.N.get() << " " << p.R1.get() << " " << p.R2.get() << " "
              << p.R3.get() << " " << p.R4.get() << " " << p.R5.get()
              << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("2 0 1 1 1 1");
    });
  },
);
