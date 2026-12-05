// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 9, built with g++ and run: a REAL assigned to a DINT without a
 * conversion truncates toward zero whether it is a variable, a member, a
 * dereferenced member or an expression; REAL_TO_DINT rounds. See the open
 * question in docs/IEC_COMPLIANCE.md.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S20 item 9 e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-real-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("truncates every implicit form alike and rounds REAL_TO_DINT", () => {
    const result = compile(
      `TYPE S : STRUCT di : DINT; r : REAL; END_STRUCT END_TYPE
PROGRAM MAIN
VAR s : S; ps : POINTER TO S; rv : REAL := 4.6; nv : REAL := -4.6;
  a, b, c, d, e, f, g : DINT; END_VAR
s.di := 3; s.r := 4.6; ps := ADR(s);
a := ps^.di + ps^.r;
b := rv;
c := s.di + s.r;
d := 3 + rv;
e := s.r;
f := nv;
g := REAL_TO_DINT(s.r);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "implicit_real",
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.A << " " << p.B << " " << p.C << " " << p.D << " "
              << p.E << " " << p.F << " " << p.G << std::endl;
    return 0;
}
`,
    });
    expect(out.trim()).toBe("7 4 7 7 4 -4 5");
  });
});
