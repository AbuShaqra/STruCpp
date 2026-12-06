// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a library's globals `Sqrt` and `Sqrt_` both were `SQRT_` in C++, so a
 * program built against the library failed g++. The library now names them
 * as a program does (`SQRT__` and `SQRT_`), its manifest records that name,
 * and the program reads each through it. Built and run. Such an archive is
 * format version 2, which an older compiler refuses instead of misreading.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBRARY = `VAR_GLOBAL
  Sqrt : INT := 4;
  Sqrt_ : INT := 9;
END_VAR
FUNCTION LibF : INT
VAR_INPUT a : INT; END_VAR
LibF := a + Sqrt * 10 + Sqrt_;
END_FUNCTION`;

const PROGRAM = `PROGRAM Main
VAR r : INT; s : INT; END_VAR
Sqrt_ := Sqrt_ + 1;
r := LibF(1);
s := Sqrt * 100 + Sqrt_;
END_PROGRAM`;

const library = (source = LIBRARY): StlibArchive => {
  const lib = compileStlib([{ source, fileName: "lib.st" }], {
    name: "sq",
    version: "1.0.0",
    namespace: "sq",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

describe("S20 item 36: library globals named like a runtime function", () => {
  it("records a distinct C++ name for each global", () => {
    expect(library().manifest.globals).toEqual([
      expect.objectContaining({ name: "SQRT", cppName: "SQRT__" }),
      expect.not.objectContaining({ cppName: expect.anything() }),
    ]);
  });

  it("marks only an archive with such a global as format version 2", () => {
    expect(library().formatVersion).toBe(2);
    expect(library("VAR_GLOBAL Sqrt : INT := 4; END_VAR").formatVersion).toBe(
      1,
    );
  });

  it("reaches each global through its own C++ name", () => {
    const result = compile(PROGRAM, {
      headerFileName: "generated.hpp",
      libraries: [library()],
    });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toMatch(/SQRT__, 100/);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-libglob-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("reads and writes each global", () => {
      const result = compile(PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: [library()],
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_lib_global_names",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R.get() << " " << p.S.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("51 410");
    });
  });
});
