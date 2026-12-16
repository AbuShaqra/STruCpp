// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 108: a bare library enum value in a program that never
 * names the enum's type builds with g++ and runs.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)("S21 item 108: bare library enum values", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-108-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("builds and compares a library enumeration's bare values", () => {
    const library = compileStlib(
      [
        {
          source: `TYPE EA : (X1, LA, LB); END_TYPE
VAR_GLOBAL gv : EA; END_VAR`,
          fileName: "ea.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    const r = compile(
      `PROGRAM Main
VAR b1, b2 : BOOL; END_VAR
b1 := X1 = X1;
b2 := LA = LB;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library] },
    );
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN p; p.run(); auto& q = p;
    std::cout << (+q.B1) << " " << (+q.B2) << std::endl;
    return 0;
}
`;
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode!,
      cppCode: r.cppCode!,
      testName: "s21_108_bare_enum",
      mainCode: main,
    }).trim();
    expect(out).toBe("1 0");
  });

  it("builds a library function whose body uses bare enum values", () => {
    const library = compileStlib(
      [
        {
          source: `TYPE EA : (X1, LA, LB); END_TYPE
FUNCTION FBARE : BOOL
FBARE := LA < LB;
END_FUNCTION`,
          fileName: "ea.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    const r = compile(
      `PROGRAM Main
VAR b : BOOL; END_VAR
b := FBARE();
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library] },
    );
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN p; p.run(); auto& q = p;
    std::cout << (+q.B) << std::endl;
    return 0;
}
`;
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode!,
      cppCode: r.cppCode!,
      testName: "s21_108_lib_body_enum",
      mainCode: main,
    }).trim();
    expect(out).toBe("1");
  });
});
