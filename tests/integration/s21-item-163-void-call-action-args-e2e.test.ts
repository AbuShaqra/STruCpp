// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 163: a value-less METHOD with a VAR_OUTPUT used in an
 * expression, and named inputs/outputs bound to an ACTION, with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE E : INT (A := 0, B := 1); END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
VAR_IN_OUT s : STRING(10); END_VAR
METHOD GetState
VAR_OUTPUT o : E; END_VAR
o := E#B;
END_METHOD
METHOD GetPair
VAR_OUTPUT a : INT; b : WORD; END_VAR
a := x * 2;
b := 7;
END_METHOD
METHOD UseAct : INT
Act(x := 3, y => y);
UseAct := y;
END_METHOD
ACTION Act
y := x + 1;
END_ACTION
ACTION Inc
io := io + 1;
END_ACTION
ACTION SetS
s := 'abc';
END_ACTION
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; ok : BOOL; e : E; i : INT; j : INT; k : INT; w : WORD; t : INT := 10; m : INT; s5 : STRING(5); END_VAR
fb(x := 5);
ok := fb.GetState() = E#B;
e := fb.GetState();
i := fb.GetPair();
j := fb.GetPair(a => k);
fb.GetPair(a => k, b => w);
fb.Act(x := 5, y => k);
fb.Inc(io := t);
fb.SetS(s := s5);
fb.Act(x := 9, y => k, EN := FALSE);
m := fb.UseAct();
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 163: value-less method results and ACTION arguments — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-163-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs method results, output captures and ACTION arguments", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "void_call_action_args",
        mainCode: `#include <iostream>
int main() {
    using namespace strucpp;
    strucpp::Program_MAIN p;
    p.run();
    std::cout << (p.OK.get() ? 1 : 0) << " " << TO_INT(p.E_)
              << " " << TO_INT(p.I) << " " << TO_INT(p.J)
              << " " << TO_INT(p.K) << " " << TO_INT(p.W)
              << " " << TO_INT(p.T) << " " << TO_INT(p.M)
              << " " << p.S5.get().c_str() << std::endl;
    return 0;
}
`,
      });
      // GetState = B (1); GetPair = 10; explicit a=>k returns k; Act sets k = 6,
      // t = 11 (in-out), s5 = abc (copy in-out), EN FALSE keeps k; UseAct = 4
      expect(stdout).toBe("1 1 10 10 6 7 11 4 abc");
    });
  },
);
