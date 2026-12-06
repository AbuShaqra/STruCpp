// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a METHOD without a result type, or an ACTION, called as a value
 * (`x := GR(k := 2)`) reached g++ ("no match for 'operator=' … and 'void'").
 * It is now refused: own, inherited, a library base's, through THIS or an
 * instance. Called as a statement, with EN, or a METHOD with a result, it
 * still builds and runs.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BASE = `FUNCTION_BLOCK B
VAR v : INT; END_VAR
METHOD GR
VAR_INPUT k : INT; END_VAR
v := v + k;
END_METHOD
METHOD Val : INT
Val := v;
END_METHOD
ACTION Act:
v := v + 1;
END_ACTION
END_FUNCTION_BLOCK`;

const USES = `FUNCTION_BLOCK D EXTENDS B
VAR x : INT; END_VAR
x := GR(k := 2);
x := THIS.GR(k := 3);
x := Act();
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; b : B; y : INT; END_VAR
d();
y := b.GR(k := 2);
y := b.Act() + 1;
END_PROGRAM`;

const library = (): StlibArchive => {
  const lib = compileStlib([{ source: BASE, fileName: "lib.st" }], {
    name: "bl",
    version: "1.0.0",
    namespace: "bl",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

const at = (errors: Array<{ line: number; column: number; message: string }>) =>
  errors.map((e) => `${e.line}:${e.column}: ${e.message}`).sort();

describe("S20 item 42: a value-less METHOD or ACTION used as a value", () => {
  it("is refused in one unit", () => {
    expect(at(compile(`${BASE}\n${USES}`).errors)).toEqual(
      [
        "16:6: METHOD 'GR' returns no value: call it as a statement",
        "17:6: METHOD 'GR' returns no value: call it as a statement",
        "18:6: ACTION 'Act' returns no value: call it as a statement",
        "23:6: METHOD 'GR' returns no value: call it as a statement",
        "24:6: ACTION 'Act' returns no value: call it as a statement",
      ].sort(),
    );
  });

  it("is refused through a library base, whose archive lists an ACTION as a METHOD", () => {
    expect(at(compile(USES, { libraries: [library()] }).errors)).toEqual(
      [
        "3:6: METHOD 'GR' returns no value: call it as a statement",
        "4:6: METHOD 'GR' returns no value: call it as a statement",
        "5:6: METHOD 'ACT' returns no value: call it as a statement",
        "10:6: METHOD 'GR' returns no value: call it as a statement",
        "11:6: METHOD 'ACT' returns no value: call it as a statement",
      ].sort(),
    );
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-noval-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("still runs such calls as statements and a METHOD with a result as a value", () => {
      const result = compile(
        `${BASE}
PROGRAM Main
VAR b : B; y : INT; z : INT; END_VAR
b.GR(k := 2);
b.Act();
b.GR(EN := TRUE, k := 3);
y := b.Val();
IF b.Val() > 1 THEN b.Act(); END_IF
z := b.Val();
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      );
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_valueless_call",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.Y.get() << " " << p.Z.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("6 7");
    });
  });
});
