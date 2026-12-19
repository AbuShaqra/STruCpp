// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 115: a derived FB reads a library FB's `VAR CONSTANT`,
 * and `THIS^.gs[1].kc(i := 3)` reaches the method with its named argument.
 * Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK CH
VAR_OUTPUT last : INT; END_VAR
METHOD kc
VAR_INPUT i : INT; END_VAR
last := i * 2;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS LB
VAR gs : ARRAY[0..1] OF CH; END_VAR
VAR_OUTPUT r : ARRAY[0..1] OF LINT; END_VAR
METHOD m
r[0] := lk * 10;
THIS^.gs[1].kc(i := 3);
r[1] := gs[1].last;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; r : ARRAY[0..1] OF LINT; END_VAR
f.m();
r[0] := f.r[0];
r[1] := f.r[1];
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 115: constant writes", () => {
  let tempDir: string;
  let pchPath: string;
  let library: StlibArchive;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-115-"));
    pchPath = createPCH(tempDir);
    library = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LB
VAR CONSTANT lk : INT := 5; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "lb.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("reads the library constant and passes the named argument through the index", () => {
    const r = compile(SOURCE, {
      headerFileName: "generated.hpp",
      libraries: [library],
      features: ["self_caret"],
    });
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run(); auto& p = c;
    for (int i = 0; i < 2; ++i) std::cout << (i ? " " : "") << +(p.R[i]);
    std::cout << std::endl;
    return 0;
}
`;
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode!,
      cppCode: r.cppCode!,
      testName: "s21_115_constants",
      mainCode: main,
    }).trim();
    expect(out).toBe("50 6");
  });

  it("refuses a write to the library constant inside the derived FB", () => {
    const r = compile(
      `FUNCTION_BLOCK FB EXTENDS LB
VAR x : INT; END_VAR
lk := 1;
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR
f();
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [library] },
    );
    expect(r.success).toBe(false);
    expect(r.errors?.map((e) => e.message)).toContain(
      "Cannot assign to CONSTANT variable 'lk'",
    );
  });
});
