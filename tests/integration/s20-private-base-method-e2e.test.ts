// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a derived FB calling its base's PRIVATE METHOD (`Pm()`, `THIS.Pm()`,
 * `SUPER.Pm()`) reached g++ ("is private within this context"), and so did a
 * library block's PRIVATE or PROTECTED METHOD called on an instance. Both are
 * refused now, as an in-unit instance call was. Own PRIVATE, inherited
 * PROTECTED and PUBLIC calls still build and run.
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
METHOD PRIVATE Pm : INT
Pm := 1;
END_METHOD
METHOD PROTECTED Qm : INT
Qm := 20;
END_METHOD
METHOD Own : INT
Own := Pm() + Qm() + 300;
END_METHOD
END_FUNCTION_BLOCK`;

const USES = `FUNCTION_BLOCK D EXTENDS B
VAR x : INT; END_VAR
x := Pm();
x := THIS.Pm();
x := SUPER.Pm();
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; b : B; y : INT; END_VAR
d();
y := b.Pm();
y := b.Qm();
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

const at = (errors: Array<{ line: number; message: string }>): string[] =>
  errors.map((e) => `${e.line}: ${e.message}`).sort();

describe("S20 item 43: a base's PRIVATE METHOD called from a derived FB", () => {
  it("is refused in one unit", () => {
    const own = (n: number): string =>
      `${n}: Cannot call PRIVATE method 'Pm' of 'B' from outside 'B'.`;
    expect(at(compile(`${BASE}\n${USES}`).errors)).toEqual(
      [
        own(14),
        own(15),
        own(16),
        own(21),
        "22: Cannot call PROTECTED method 'Qm' of 'B' from 'PROGRAM'.",
      ].sort(),
    );
  });

  it("is refused through a library base, as its archive records the visibility", () => {
    const lib = (n: number): string =>
      `${n}: Cannot call PRIVATE method 'PM' of 'B' from outside 'B'.`;
    expect(at(compile(USES, { libraries: [library()] }).errors)).toEqual(
      [
        lib(3),
        lib(4),
        lib(5),
        lib(10),
        "11: Cannot call PROTECTED method 'QM' of 'B' from 'PROGRAM'.",
      ].sort(),
    );
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-privm-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("still runs own PRIVATE, inherited PROTECTED and PUBLIC calls", () => {
      const source = `FUNCTION_BLOCK D EXTENDS B
VAR_OUTPUT x : INT; END_VAR
x := Qm() + THIS.Qm() + SUPER.Qm() + Own();
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; b : B; y : INT; z : INT; END_VAR
d();
y := d.x;
z := b.Own();
END_PROGRAM`;
      for (const [name, result] of [
        [
          "s20_privm_unit",
          compile(`${BASE}\n${source}`, { headerFileName: "generated.hpp" }),
        ],
        [
          "s20_privm_lib",
          compile(source, {
            headerFileName: "generated.hpp",
            libraries: [library()],
          }),
        ],
      ] as const) {
        expect(result.errors).toEqual([]);
        const stdout = compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: name,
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
        expect(stdout).toBe("381 321");
      }
    });
  });
});
