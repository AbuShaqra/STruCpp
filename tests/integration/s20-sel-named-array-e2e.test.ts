// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: SEL/MUX of a named ARRAY type beside an inline ARRAY, another named
 * ARRAY type or an alias of one, all of one shape, builds and selects the
 * right ARRAY (item 75 refuses only the shapes that differ).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE A3 : ARRAY[0..2] OF INT; END_TYPE
TYPE A3b : ARRAY[0..2] OF INT; END_TYPE
TYPE AL : A3; END_TYPE
TYPE A2D : ARRAY[0..1, 0..2] OF INT; END_TYPE
TYPE AM : ARRAY[-1..1] OF INT; END_TYPE
PROGRAM Main
VAR k : INT := 2; a3 : A3 := [1, 2, 3]; a3b : A3b := [4, 5, 6]; al : AL := [7, 8, 9];
  i3 : ARRAY[0..2] OF INT := [10, 11, 12];
  a2d : A2D := [1, 2, 3, 4, 5, 6]; i2d : ARRAY[0..1, 0..2] OF INT := [7, 8, 9, 10, 11, 12];
  am : AM := [1, 2, 3]; im : ARRAY[-1..1] OF INT := [4, 5, 6];
  r : ARRAY[1..8] OF INT; t3 : A3; t2 : A2D; tm : AM; ti : ARRAY[0..2] OF INT;
END_VAR
t3 := SEL(TRUE, a3, i3); r[1] := t3[0];
ti := SEL(FALSE, i3, a3); r[2] := ti[1];
t3 := SEL(TRUE, a3, a3b); r[3] := t3[2];
t3 := SEL(FALSE, al, i3); r[4] := t3[0];
t3 := MUX(k, a3, i3, al); r[5] := t3[1];
t2 := SEL(TRUE, a2d, i2d); r[6] := t2[1, 2];
tm := SEL(TRUE, am, im); r[7] := tm[-1];
t3 := SEL(TRUE, al, a3); r[8] := t3[2];
END_PROGRAM`;

describe("S20 item 75: SEL/MUX of named ARRAY types", () => {
  it.each([false, true])(
    "accepts the matching shapes (strict %s)",
    (strict) => {
      expect(compile(SOURCE, { strict }).errors).toEqual([]);
    },
  );

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-selarr-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it.each([false, true])("selects the right ARRAY (strict %s)", (strict) => {
      const result = compile(SOURCE, {
        headerFileName: "generated.hpp",
        strict,
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `s20_sel_named_array_${strict ? "strict" : "default"}`,
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    for (int i = 1; i <= 8; ++i) std::cout << m.R[i].get() << " ";
    std::cout << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("10 11 6 7 8 12 4 3");
    });
  });
});
