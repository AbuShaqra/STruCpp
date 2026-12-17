// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 126: the fixed ARRAY forms build and run with g++: a STRUCT
 * field default from a constant ARRAY, mixed-literal 2-D REAL rows, a TIME row
 * with an LTIME value, and a four-dimensional ARRAY initial value and access.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `VAR_GLOBAL CONSTANT CA : ARRAY[0..1] OF INT := [1, 2]; END_VAR
TYPE S : STRUCT a : ARRAY[0..1] OF INT := CA; END_STRUCT END_TYPE
TYPE A4 : ARRAY[0..1, 0..1, 0..1, 0..1] OF INT; END_TYPE
PROGRAM MAIN
VAR
  s : S;
  r : ARRAY[0..1, 0..1] OF REAL := [[1, 2.5], [3, 4]];
  t : ARRAY[0..1, 0..1] OF TIME := [[T#1s, T#2s], [T#3s, LTIME#4s]];
  a4 : A4 := [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  out : INT;
END_VAR
out := s.a[0] + s.a[1];
IF r[0, 1] = 2.5 THEN out := out + 10; END_IF
IF t[1, 1] = T#4s THEN out := out + 100; END_IF
out := out + a4[0, 1, 0, 1];
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 126: ARRAY forms", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-126-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs the fixed array initializers and four-dimensional access", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.OUT) << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_126_array_forms",
        mainCode: main,
      }).trim(),
    ).toBe("119");
  });
});
