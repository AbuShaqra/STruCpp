// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a pointer from a FUNCTION or METHOD call, a PROPERTY, THIS, pointer
 * arithmetic or SEL/MUX compared with a REAL, STRING or BOOL is refused (the
 * C++ build failed). The same operands compared with an integer or another
 * address still build and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const HEAD = `FUNCTION GetP : POINTER TO INT
VAR_INPUT a : POINTER TO INT; END_VAR
GetP := a;
END_FUNCTION
FUNCTION_BLOCK FB
VAR q : POINTER TO INT; END_VAR
METHOD GetP : POINTER TO INT
GetP := q;
END_METHOD
PROPERTY PP : POINTER TO INT
GET
PP := q;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;

const message = (name: string): string =>
  `A pointer or an address cannot be compared with ${name}; it compares only with another address or an integer`;

const errorsOf = (body: string): string[] =>
  compile(
    `${HEAD}PROGRAM Main
VAR x : INT; p : POINTER TO INT; b : BOOL; c : BOOL; r : REAL; f : FB; END_VAR
${body}
END_PROGRAM`,
  ).errors.map((e) => e.message);

describe("S20 item 47: a pointer from a call, property or expression compared with a value", () => {
  it.each([
    ["b := GetP(ADR(x)) = 1.5;", "REAL"],
    ["b := f.GetP() = 1.5;", "REAL"],
    ["b := f.PP = 1.5;", "REAL"],
    ["b := p - 1 = 1.5;", "REAL"],
    ["b := p + 1 = r;", "REAL"],
    ["b := SEL(c, p, p) = 1.5;", "REAL"],
    ["b := MUX(0, p, p) > r;", "REAL"],
    ["b := GetP(ADR(x)) = 'a';", "STRING"],
    ["b := f.GetP() = TRUE;", "BOOL"],
  ])("refuses %s", (body, name) => {
    expect(errorsOf(body)).toEqual([message(name)]);
  });

  it("refuses THIS compared with a REAL", () => {
    const r = compile(`FUNCTION_BLOCK FB
METHOD M : BOOL
M := THIS = 1.5;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; b : BOOL; END_VAR
b := f.M();
END_PROGRAM`);
    expect(r.errors.map((e) => e.message)).toEqual([message("REAL")]);
  });

  it("refuses a scaled pointer once, beside a REAL or an integer (item 76)", () => {
    for (const body of ["b := p * 2 = 1.5;", "b := p * 2 = 0;"]) {
      expect(errorsOf(body)).toEqual([
        "An address can only be offset by + or - an integer",
      ]);
    }
  });

  it("still accepts these operands beside an integer or another address", () => {
    for (const body of [
      "b := GetP(ADR(x)) = 0;",
      "b := f.GetP() <> 0;",
      "b := f.PP = p;",
      "b := p - 1 = 0;",
      "b := SEL(c, p, p) = p;",
    ]) {
      expect(errorsOf(body)).toEqual([]);
    }
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-ptrcall-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("compares call and property pointers with an integer and an address", () => {
      const source = `${HEAD}PROGRAM Main
VAR x : INT; p : POINTER TO INT; f : FB;
  b1 : BOOL; b2 : BOOL; b3 : BOOL; b4 : BOOL; END_VAR
p := ADR(x);
b1 := GetP(p) = p;
b2 := f.GetP() = 0;
b3 := f.PP <> 0;
b4 := GetP(ADR(x)) > 0;
END_PROGRAM`;
      const result = compile(source, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_pointer_compare_calls",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.B1.get() << p.B2.get() << p.B3.get() << p.B4.get()
              << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("1101");
    });
  });
});
