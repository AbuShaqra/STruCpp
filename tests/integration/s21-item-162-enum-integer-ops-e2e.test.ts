// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 162: TwinCAT enum arithmetic, comparisons and NOT with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE E_State : INT (Idle := 0, Run := 1, Error := 2); END_TYPE
TYPE E_Bits : BYTE (Zero := 0, One := 1); END_TYPE
PROGRAM Main
VAR e : E_State; i : INT; n : INT; ok : BOOL; eb : E_Bits; b : BYTE; END_VAR
e := E_State#Idle;
e := e + 1;
i := e + 1;
n := 2;
e := e + n;
IF e = 3 THEN ok := TRUE; END_IF;
IF e > 1 THEN i := i + 1; END_IF;
i := i + TO_INT(NOT E_State#Idle);
e := e * n;
e := e / n;
e := e MOD 2;
e := e ** 3;
e := -e;
e := e - 4;
i := i + TO_INT(e);
eb := E_Bits#Zero;
eb := eb + 20;
eb := eb ** 2;
b := NOT eb;
i := i + TO_INT(eb) + TO_INT(b);
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 162: enum integer operations — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-162-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs enum arithmetic, comparison and NOT", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "enum_integer_ops",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_INT(p.I) << " " << (p.OK.get() ? 1 : 0) << std::endl;
    return 0;
}
`,
      });
      // e: 0 ->1 ->3 ->6 ->3 ->1 ->1 ->-1 ->-5; i: 2 ->3 ->2 ->-3
      // eb (BYTE): 20 -> 400 wraps to 144; NOT 144 = 111; i = -3 + 144 + 111 = 252
      expect(stdout).toBe("252 1");
    });
  },
);
