// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch D, built with g++ and run: a METHOD with an inline ARRAY result,
 * called on an instance, through an interface, and its result viewed by a
 * VAR_INPUT ARRAY[*].
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S18 batch D e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s18d-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(source: string, name: string): string {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features: ["+inline_array_result"],
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT << std::endl;
    return 0;
}
`,
    });
  }

  it("returns an inline ARRAY from a METHOD, on an instance and an interface", () => {
    const out = run(
      `INTERFACE I
METHOD M : ARRAY[1..3] OF INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD M : ARRAY[1..3] OF INT
  M[1] := 4;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR fb : FB; itf : I; a : ARRAY[1..3] OF INT; out : INT; END_VAR
itf := fb;
a := itf.M();
out := a[1];
END_PROGRAM`,
      "s18d_itf",
    );
    expect(out).toBe("4");
  });

  it("is viewed by a VAR_INPUT ARRAY[*] while the call runs", () => {
    const out = run(
      `FUNCTION_BLOCK FB
METHOD M : ARRAY[1..3] OF INT
  M[1] := 7; M[2] := 8; M[3] := 9;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
F := a[2];
END_FUNCTION
PROGRAM MAIN
VAR fb : FB; out : INT; END_VAR
out := F(fb.M());
END_PROGRAM`,
      "s18d_view",
    );
    expect(out).toBe("8");
  });
});
