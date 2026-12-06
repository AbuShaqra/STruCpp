// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: library x declares `Sqrt` and `Sqrt_` (x's `Sqrt` is `SQRT__` in C++),
 * library y declares `Sqrt__`. A program needing both globals failed g++
 * ("redefinition of 'SQRT__'") with no diagnostic; it is now refused, naming
 * both. A program needing only one library's builds and runs.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const library = (name: string, source: string): StlibArchive => {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

const X = `VAR_GLOBAL Sqrt : INT := 4; Sqrt_ : INT := 9; END_VAR
FUNCTION XF : INT
XF := Sqrt + Sqrt_;
END_FUNCTION`;

const Y = `VAR_GLOBAL Sqrt__ : INT := 7; END_VAR
FUNCTION YF : INT
YF := Sqrt__;
END_FUNCTION`;

const program = (body: string): string =>
  `PROGRAM Main\nVAR r : INT; END_VAR\n${body}\nEND_PROGRAM`;

describe("S20 item 49: two libraries' globals sharing one C++ name", () => {
  it("refuses a program that needs both", () => {
    const result = compile(program("r := XF() + YF();"), {
      libraries: [library("x", X), library("y", Y)],
    });
    expect(result.errors.map((e) => e.message)).toEqual([
      "'SQRT' of library 'x' and 'SQRT__' of library 'y' are both 'SQRT__' in C++, and this program needs each: they cannot share one C++ name",
    ]);
  });

  it("accepts a program that needs one library's", () => {
    for (const body of ["r := XF();", "r := YF();"]) {
      const result = compile(program(body), {
        libraries: [library("x", X), library("y", Y)],
      });
      expect(result.errors).toEqual([]);
    }
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-libclash-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it.each([
      ["r := XF();", "13"],
      ["r := YF();", "7"],
    ])("%s", (body, expected) => {
      const result = compile(program(body), {
        headerFileName: "generated.hpp",
        libraries: [library("x", X), library("y", Y)],
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `s20_lib_clash_${expected}`,
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe(expected);
    });
  });
});
