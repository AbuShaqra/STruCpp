// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * ADR(constant) passed to MEMCMP end to end (g++): a VAR CONSTANT buffer is
 * compared without writing it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const SOURCE = `PROGRAM Main
VAR CONSTANT k : ARRAY[0..3] OF BYTE := [1, 2, 3, 4]; END_VAR
VAR a : ARRAY[0..3] OF BYTE := [1, 2, 3, 4];
  b : ARRAY[0..3] OF BYTE := [1, 2, 3, 5];
  dst : ARRAY[0..3] OF BYTE;
  same, diff : DINT; ok : BOOL; END_VAR
same := MEMCMP(ADR(k), ADR(a), SIZEOF(k));
diff := MEMCMP(pBuf1 := ADR(k), pBuf2 := ADR(b), n := SIZEOF(k));
MEMCPY(ADR(dst), ADR(k), SIZEOF(k));
ok := same = 0 AND diff = -1 AND dst[3] = 4 AND k[3] = 4;
END_PROGRAM
`;

describeIfGpp("ADR of a constant in MEMCMP — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-adr-const-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("compares constant bytes without modifying the constant", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "adr_const_readonly",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.SAME << " " << (int)p.DIFF << " " << (bool)p.OK
            << " " << (int)p.K.at(3) << " " << (int)p.DST.at(3) << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("0 -1 1 4 4");
  });
});
