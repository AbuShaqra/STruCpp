// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 117: valid code around constants — a write through a
 * constant pointer, a METHOD's PROPERTY named like a global constant, and a
 * VAR_EXTERNAL of a library global — built and run with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `VAR_GLOBAL gv : INT := 0; END_VAR
VAR_GLOBAL CONSTANT P : INT := 6; END_VAR
FUNCTION_BLOCK FB
VAR v : INT; END_VAR
PROPERTY P : INT
GET P := v; END_GET
SET v := P; END_SET
END_PROPERTY
METHOD Write : INT
P := 7;
Write := P;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR CONSTANT kp : POINTER TO INT := ADR(gv); END_VAR
VAR f : FB; out : ARRAY[0..2] OF INT; END_VAR
kp^ := 41;
out[0] := gv;
out[1] := f.Write();
out[2] := f.P;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 117: constant valid code", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-117-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs a constant-pointer write and a method property named like a global constant", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run(); auto& p = c;
    for (int i = 0; i < 3; ++i) std::cout << (i ? " " : "") << +(p.OUT[i]);
    std::cout << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_117_constants",
        mainCode: main,
      }).trim(),
    ).toBe("41 7 7");
  });

  it("runs a VAR_EXTERNAL of a library global", () => {
    const lib = compileStlib(
      [
        {
          source: `VAR_GLOBAL CONSTANT LK : INT := 7; END_VAR
VAR_GLOBAL LV : INT := 9; END_VAR`,
          fileName: "g.st",
        },
      ],
      { name: "constg", version: "1.0.0", namespace: "constg" },
    );
    expect(lib.errors).toEqual([]);
    const libraries: StlibArchive[] = [lib.archive];
    const r = compile(
      `FUNCTION_BLOCK FBX
VAR_EXTERNAL CONSTANT LK : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := LK;
END_FUNCTION_BLOCK
FUNCTION Fext : INT
VAR_EXTERNAL CONSTANT LK : INT; END_VAR
Fext := LK;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL CONSTANT LK : INT; END_VAR
VAR_EXTERNAL LV : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR f : FBX; END_VAR
f();
o := LK + LV + f.o + Fext();
LV := 2;
o := o + LV;
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries },
    );
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run(); auto& p = c;
    std::cout << (+p.O) << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_117_library_external",
        mainCode: main,
      }).trim(),
    ).toBe("32");
  });
});
