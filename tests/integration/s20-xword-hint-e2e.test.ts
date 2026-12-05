// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 13, built with g++ and run under --strict: the hinted
 * `TO_LWORD(ADR(x))` holds the address, and through it a POINTER TO reaches x.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S20 item 13 e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-xword-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("TO_LWORD(ADR(x)) keeps the address", () => {
    const result = compile(
      `PROGRAM MAIN
VAR x : INT := 41; l : LWORD; p : POINTER TO INT; same, low : BOOL; v : INT; u : UDINT; END_VAR
l := TO_LWORD(ADR(x));
p := ADR(x);
same := l = TO_LWORD(p);
p := l;
v := p^ + 1;
u := LWORD_TO_UDINT(TO_LWORD(ADR(x)));
low := UDINT_TO_LWORD(u) = (l AND 16#FFFFFFFF);
END_PROGRAM`,
      { headerFileName: "generated.hpp", strict: true },
    );
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "xword_hint",
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << (p.SAME ? "TRUE" : "FALSE") << " " << p.V << " " << (p.LOW ? "TRUE" : "FALSE") << std::endl;
    return 0;
}
`,
    });
    expect(out.trim()).toBe("TRUE 42 TRUE");
  });
});
