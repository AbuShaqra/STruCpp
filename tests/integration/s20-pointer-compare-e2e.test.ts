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

  it("refuses a STRUCT or FB instance beside a pointer", () => {
    const head = `TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB END_FUNCTION_BLOCK
PROGRAM Main
VAR p : POINTER TO INT; st : S; f : FB; b : BOOL; END_VAR
`;
    const errors = (body: string): string[] =>
      compile(`${head}${body}\nEND_PROGRAM`).errors.map((e) => e.message);
    expect(errors("b := p = st;")).toEqual([
      "A pointer or an address cannot be compared with S; it compares only with another address or an integer",
    ]);
    expect(errors("b := p <> f;")).toEqual([
      "A pointer or an address cannot be compared with FB; it compares only with another address or an integer",
    ]);
  });

  it("warns on a POINTER TO variable beside a BOOL variable (an error under --strict)", () => {
    const source = `PROGRAM Main\n${VARS}\nb := p = b;\nEND_PROGRAM`;
    const message =
      "A pointer or an address cannot be compared with BOOL; it compares only with another address or an integer";
    const r = compile(source);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([message]);
    expect(
      compile(source, { strict: true }).errors.map((e) => e.message),
    ).toContain(message);
    expect(errorsOf("b := ADR(x) = b;")).toEqual([`3:6: ${message}`]);
  });

  it("keeps the pointer argument's refusal beside NULL", () => {
    expect(errorsOf("b := EQ(p, NULL);")).toEqual([
      "3:9: Argument 'IN1' of 'EQ' expects ANY_ELEMENTARY, got POINTER TO INT",
    ]);
  });

  it("leaves an own METHOD named EQ, MAX or MOVE alone", () => {
    const r = compile(`FUNCTION_BLOCK FB
VAR v : REAL := 1.5; END_VAR
METHOD EQ : BOOL
VAR_INPUT a : POINTER TO REAL; END_VAR
EQ := a = 0;
END_METHOD
METHOD MAX : BOOL
VAR_INPUT a : POINTER TO REAL; END_VAR
MAX := a = 0;
END_METHOD
METHOD MOVE : REAL
VAR_INPUT a : POINTER TO REAL; END_VAR
MOVE := a^;
END_METHOD
METHOD Chk : BOOL
Chk := EQ(NULL) AND MAX(NULL) AND MOVE(ADR(v)) = 1.5;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; b : BOOL; END_VAR
b := f.Chk();
END_PROGRAM`);
    expect(r.errors).toEqual([]);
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
