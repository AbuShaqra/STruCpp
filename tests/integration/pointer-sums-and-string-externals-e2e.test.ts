// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a selected or returned pointer plus a number is its full 64-bit
 * address in a ULINT and moves a POINTER TO; a VAR_EXTERNAL STRING and a
 * REFERENCE TO of the length a supplied constant gives keep every character;
 * a pointer a PROPERTY gives into a constant is still read right through its
 * reported copy. g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE S : STRUCT v : INT; END_STRUCT END_TYPE
VAR_GLOBAL s : STRING(LEN_D); END_VAR
FUNCTION_BLOCK K
VAR s : S; END_VAR
PROPERTY PT : POINTER TO S
GET
PT := ADR(s);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Arr
VAR a : ARRAY[0..2] OF INT := [11, 22, 33]; END_VAR
METHOD Mid : POINTER TO INT
Mid := ADR(a[1]);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Pass : POINTER TO INT
VAR_INPUT p : POINTER TO INT; END_VAR
Pass := p;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL s : STRING(20); END_VAR
VAR CONSTANT kh : K := (s := (v := 7)); END_VAR
VAR
  a : ARRAY[0..1] OF INT := [11, 22];
  q : POINTER TO INT; m : POINTER TO INT; gp : POINTER TO S;
  c : CHAR; pc : POINTER TO CHAR; r : REFERENCE TO STRING(LEN_D);
  base : ULINT; sum : ULINT;
  ok1 : BOOL; ok2 : BOOL; ok3 : BOOL; ok4 : BOOL; ok5 : BOOL; ok6 : BOOL; ok7 : BOOL; ok8 : BOOL; h : Arr;
END_VAR
q := ADR(a[0]);
base := q;
sum := SEL(TRUE, q, q) + 2;
ok1 := sum = base + 2;
sum := Pass(q) + 2;
ok2 := sum = base + 2;
m := MUX(0, q, q) + 2;
ok3 := m^ = 22;
s := '123456789012345';
r REF= s;
ok4 := LEN(s) = 15 AND LEN(r) = 15;
pc := ADR(c);
pc^ := 'A';
ok5 := c = 'A';
gp := kh.PT;
ok6 := gp^.v = 7;
m := h.Mid() + 2;
ok7 := m^ = 33;
m := h.Mid() - 2;
ok8 := m^ = 11;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("pointer sums and STRING externals — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ptr-sums-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("keeps the address, the characters and the constant", () => {
    const r = compile(SOURCE, {
      headerFileName: "generated.hpp",
      globalConstants: { LEN_D: 20 },
    });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "pointer_sums",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OK1.get() << p.OK2.get() << p.OK3.get() << p.OK4.get()
              << p.OK5.get() << p.OK6.get() << p.OK7.get() << p.OK8.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("11111111");
  });
});
