// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An address operand of MAX/MIN/LIMIT/SEL/MUX, the shifts and rotations, the
 * bitwise, arithmetic and comparison functions and the TO_* conversions is its
 * integer value: built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const PROGRAM = `PROGRAM MAIN
VAR
  x, y : INT; a, lw : LWORD; u : UDINT; xw : __XWORD;
  p : POINTER TO INT; r : REF_TO INT; out : DINT;
END_VAR
a := TO_LWORD(ADR(x));
p := ADR(x);
r := REF(x);
xw := ADR(x);
out := 0;
IF MAX(ADR(x), 0) = a THEN out := out + 1; END_IF;
IF MIN(ADR(x), 0) = 0 THEN out := out + 2; END_IF;
IF MAX(ADR(x) + 2, 0) = a + 2 THEN out := out + 4; END_IF;
IF LIMIT(0, ADR(x), a) = a THEN out := out + 8; END_IF;
lw := SHL(ADR(x), 1);
IF lw = SHL(a, 1) THEN out := out + 16; END_IF;
lw := ROR(ROL(ADR(x), 3), 3);
IF lw = a THEN out := out + 32; END_IF;
IF SEL(TRUE, 0, ADR(x)) = a AND MUX(1, 0, ADR(x)) = a THEN out := out + 64; END_IF;
u := TO_UDINT(ADR(x));
IF u = TO_UDINT(a) THEN out := out + 128; END_IF;
IF TO_LWORD(p) = a AND TO_LWORD(r) = a THEN out := out + 256; END_IF;
IF MAX(xw, 0) = a AND SHR(xw, 0) = a THEN out := out + 512; END_IF;
IF AND(ADR(x), 16#FF) = (a AND 16#FF) AND OR(ADR(x), 1) = (a OR 1) AND NOT(ADR(x)) = NOT a THEN out := out + 1024; END_IF;
IF ADD(ADR(x), 1) = a + 1 AND SUB(ADR(x), 1) = a - 1 AND GT(ADR(x), 0) AND EQ(ADR(x), a) THEN out := out + 2048; END_IF;
IF MAX(REF(x), 0) = a THEN out := out + 4096; END_IF;
p := SEL(TRUE, ADR(y), ADR(x));
IF p = ADR(x) THEN out := out + 8192; END_IF;
END_PROGRAM`;

describeIfGpp("S20: address operands of standard functions e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-addr-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("take the address's integer value", () => {
    const result = compile(PROGRAM, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "s20_address_operands",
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
    expect(out).toBe("16383");
  });
});
