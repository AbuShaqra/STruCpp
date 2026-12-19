// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 164: CHAR/integer comparisons in the default flavour.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `PROGRAM Main
VAR
    c : CHAR := CHAR#'A';
    i : INT := 65;
    j : INT := 66;
    high : CHAR := CHAR#16#C8;
    u : UDINT := 65;
    l : LINT := -1;
    p : POINTER TO CHAR;
    ok1 : BOOL;
    ok2 : BOOL;
    ok3 : BOOL;
    ok4 : BOOL;
    ok5 : BOOL;
    ok6 : BOOL;
    ok7 : BOOL;
    ok8 : BOOL;
    ok9 : BOOL;
    ok10 : BOOL;
    ok11 : BOOL;
    ok12 : BOOL;
    ok13 : BOOL;
    ok14 : BOOL;
    ok15 : BOOL;
    ok16 : BOOL;
    ok17 : BOOL;
    ok18 : BOOL;
END_VAR
p := ADR(c);
ok1 := c = 16#41;
ok2 := c = 65;
ok3 := c = i;
ok4 := 16#41 = c;
ok5 := c < j;
ok6 := c = 66;
ok7 := c <> 65;
ok8 := c >= i;
ok9 := 64 < c;
ok10 := 66 > c;
ok11 := 64 >= c;
ok12 := high = 200;
ok13 := 200 = high;
ok14 := high < 201;
ok15 := c = u;
ok16 := c = l;
ok17 := -1 < c;
ok18 := p^ = 65;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 164: CHAR/integer comparisons — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-164-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("compares a CHAR with integer literals and variables", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "char_integer_compare",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << (p.OK1.get() ? 1 : 0) << " " << (p.OK2.get() ? 1 : 0)
              << " " << (p.OK3.get() ? 1 : 0) << " " << (p.OK4.get() ? 1 : 0)
              << " " << (p.OK5.get() ? 1 : 0) << " " << (p.OK6.get() ? 1 : 0)
              << " " << (p.OK7.get() ? 1 : 0) << " " << (p.OK8.get() ? 1 : 0)
              << " " << (p.OK9.get() ? 1 : 0) << " " << (p.OK10.get() ? 1 : 0)
              << " " << (p.OK11.get() ? 1 : 0) << " " << (p.OK12.get() ? 1 : 0)
              << " " << (p.OK13.get() ? 1 : 0) << " " << (p.OK14.get() ? 1 : 0)
              << " " << (p.OK15.get() ? 1 : 0) << " " << (p.OK16.get() ? 1 : 0)
              << " " << (p.OK17.get() ? 1 : 0) << " " << (p.OK18.get() ? 1 : 0)
              << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("1 1 1 1 1 0 0 1 1 1 0 1 1 1 1 0 1 1");
    });
  },
);
