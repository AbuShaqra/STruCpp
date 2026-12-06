// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the standard MOVE returns its argument, so `i := MOVE(a)` (an ARRAY
 * into a scalar) and `a := MOVE(i)` are refused as `i := a` is; before, they
 * compiled and the C++ build failed. MOVE of an array into an array, of a
 * scalar into a scalar, and a user FUNCTION named MOVE still build and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBS_DIR = path.resolve(__dirname, "../../libs");

const VARS =
  "VAR a : ARRAY[0..2] OF INT := [1, 2, 3]; b : ARRAY[0..2] OF INT; i : INT := 4; END_VAR";

const errorsOf = (body: string, withLibs: boolean): string[] =>
  compile(`PROGRAM Main\n${VARS}\n${body}\nEND_PROGRAM`, {
    libraries: withLibs ? discoverStlibs(LIBS_DIR) : [],
  }).errors.map((e) => `${e.line}: ${e.message}`);

describe("S20 item 45: MOVE between an ARRAY and a scalar", () => {
  for (const withLibs of [false, ...(fs.existsSync(LIBS_DIR) ? [true] : [])]) {
    it(`refuses it${withLibs ? " with the bundled libraries" : ""}`, () => {
      expect(
        errorsOf(
          "i := MOVE(a);\na := MOVE(i);\na := MOVE(5);\ni := MOVE(EN := TRUE, IN := a);",
          withLibs,
        ),
      ).toEqual([
        "3: Cannot assign an array to a single value",
        "4: Cannot assign a single value to an array",
        "5: Cannot assign a single value to an array",
        "6: Cannot assign an array to a single value",
      ]);
    });
  }

  it("leaves a user FUNCTION named MOVE alone", () => {
    const r = compile(`FUNCTION MOVE : ARRAY[0..2] OF INT
VAR_INPUT x : INT; END_VAR
MOVE[0] := x;
END_FUNCTION
PROGRAM Main
${VARS}
a := MOVE(i);
END_PROGRAM`);
    expect(r.errors).toEqual([]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-move-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("still moves an array into an array and a scalar into a scalar", () => {
      const result = compile(
        `PROGRAM Main\n${VARS}\nb := MOVE(a);\ni := MOVE(b[2]) + MOVE(i);\nEND_PROGRAM`,
        { headerFileName: "generated.hpp" },
      );
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_move_array",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.B[1].get() << " " << p.I.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("2 7");
    });
  });
});
