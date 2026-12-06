// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a pointer or an address compared with a REAL, STRING, CHAR, BOOL or
 * TIME operand is refused (the C++ build failed, or `p > 'abc'` gave FALSE),
 * as is NULL passed to EQ, MAX or LIMIT. Comparisons with an integer, NULL or
 * another address still build and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const VARS =
  "VAR x : INT; p : POINTER TO INT; b : BOOL; r : REAL; s : STRING; c : CHAR; pr : POINTER TO REAL; END_VAR";

const errorsOf = (body: string): string[] =>
  compile(`PROGRAM Main\n${VARS}\n${body}\nEND_PROGRAM`).errors.map(
    (e) => `${e.line}:${e.column}: ${e.message}`,
  );

describe("S20 item 35: pointer and address comparisons", () => {
  it.each([
    ["b := p = 1.5;", "REAL"],
    ["b := p > 'abc';", "STRING"],
    ["b := ADR(x) > 1.5;", "REAL"],
    ["b := p < r;", "REAL"],
    ["b := s = p;", "STRING"],
    ["b := p = TRUE;", "BOOL"],
    ["b := p = T#1s;", "TIME"],
    ["b := ADR(x) = 'a';", "STRING"],
    ["b := p = c;", "CHAR"],
    ["b := REF(x) <> 1.5;", "REAL"],
  ])("refuses %s", (body, name) => {
    expect(errorsOf(body)).toEqual([
      `3:6: A pointer or an address cannot be compared with ${name}; it compares only with another address or an integer`,
    ]);
  });

  it.each([
    ["b := EQ(NULL, 0);", "3:9", "EQ"],
    ["b := EQ(0, NULL);", "3:12", "EQ"],
    ["b := MAX(NULL, 0) = 0;", "3:10", "MAX"],
    ["b := LIMIT(0, NULL, 5) = 0;", "3:15", "LIMIT"],
  ])("refuses NULL in %s", (body, at, name) => {
    expect(errorsOf(body)).toEqual([
      `${at}: NULL is not an argument of '${name}'; compare a pointer with NULL by = or <>`,
    ]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-ptrcmp-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("still compares with an integer, NULL and another address", () => {
      const source = `PROGRAM Main
VAR x : INT; y : REAL := 2.5; p : POINTER TO INT; pr : POINTER TO REAL;
  b1 : BOOL; b2 : BOOL; b3 : BOOL; b4 : BOOL; b5 : BOOL; b6 : BOOL; END_VAR
b1 := p = 0;
p := ADR(x);
pr := ADR(y);
b2 := p <> NULL;
b3 := p = ADR(x);
b4 := ADR(x) > 100;
b5 := pr^ > 1.5;
b6 := EQ(p, 0);
END_PROGRAM`;
      const result = compile(source, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_pointer_compare",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.B1.get() << p.B2.get() << p.B3.get() << p.B4.get()
              << p.B5.get() << p.B6.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("111110");
    });
  });
});
