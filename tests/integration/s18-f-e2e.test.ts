// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch F: the forms still accepted after the refusals build and run — a
 * BOOL beside a typed number, and SEL of POINTER TO values.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S18 batch F e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s18f-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(source: string, name: string): string {
    const result = compile(source, { headerFileName: "generated.hpp" });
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

  it("runs MUL of a BOOL beside a typed number", () => {
    const out = run(
      `PROGRAM MAIN
VAR b : BOOL := TRUE; i : INT := 3; out : INT; END_VAR
out := MUL(b, i);
END_PROGRAM`,
      "s18f_mul",
    );
    expect(out).toBe("3");
  });

  it("runs SEL of POINTER TO values", () => {
    const out = run(
      `PROGRAM MAIN
VAR k : INT; b : BOOL := TRUE; p1, p2, p3 : POINTER TO INT; out : BOOL; END_VAR
p1 := ADR(k);
p2 := ADR(k);
p3 := SEL(b, p1, p2);
out := p3 = p1;
END_PROGRAM`,
      "s18f_sel",
    );
    expect(out).toBe("1");
  });
});
