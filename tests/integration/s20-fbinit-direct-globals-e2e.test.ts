// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 3: a program the FB_init order check warns about for a direct
 * global store builds with g++ and reads the value the warning names.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const SOURCE = `VAR_GLOBAL arr : ARRAY[0..3] OF INT; END_VAR
FUNCTION_BLOCK FB_Rd
VAR_OUTPUT v : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := arr[0];
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Wr
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
arr[0] := 5;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL rd : FB_Rd; wr : FB_Wr; rd2 : FB_Rd; END_VAR
PROGRAM MAIN
VAR OUT : DINT; END_VAR
OUT := rd.v * 100 + rd2.v * 10 + arr[0];
END_PROGRAM`;

describeIfGpp("S20: FB_init order with a direct global store e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-fbinit-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("warns, and the earlier reader sees the initial value", () => {
    const result = compile(SOURCE, {
      headerFileName: "generated.hpp",
      features: ["+fb_init"],
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      "The FB_init of 'rd' reads 'arr' before the FB_init of 'wr', declared after it, stores into it: FB_init runs in declaration order",
    ]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "s20_fbinit_direct",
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
    // rd ran before wr (0), rd2 after it (5), arr[0] holds 5
    expect(out.trim()).toBe("55");
  });
});
