// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: operands item 62 left. A selection of addresses compared with an
 * address (`SEL(c, ADR(x), ADR(y)) = ADR(x)`, `MAX(ADR(x), xw) = ADR(x)`)
 * compared an integer with a pointer and failed g++; both sides now compare
 * as 64-bit integers. An FB instance given to an elementary input and an
 * ARRAY operand of a standard function, a selection or an operator reached
 * g++ unrefused; each is now refused.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `PROGRAM Main
VAR x : INT; y : INT; c : BOOL; xw : __XWORD; p : POINTER TO INT;
  r : ARRAY[1..12] OF BOOL; END_VAR
xw := ADR(x);
p := ADR(y);
r[1] := SEL(c, ADR(x), ADR(y)) = ADR(x);
r[2] := SEL(TRUE, ADR(x), ADR(y)) = ADR(x);
r[3] := MAX(ADR(x), xw) = ADR(x);
r[4] := ADR(x) = MIN(xw, ADR(x));
r[5] := SEL(TRUE, ADR(x), ADR(y)) = p;
r[6] := p = SEL(FALSE, ADR(x), ADR(y));
r[7] := MUX(1, ADR(y), ADR(x)) = ADR(x);
r[8] := MUX(0, ADR(y), ADR(x)) <> ADR(x);
r[9] := LIMIT(ADR(x), ADR(x), ADR(x)) = ADR(x);
r[10] := SEL(c, SEL(c, ADR(x), ADR(y)), ADR(y)) = ADR(x);
r[11] := SEL(TRUE, ADR(x), ADR(y)) = SEL(FALSE, ADR(y), ADR(x));
r[12] := SEL(TRUE, ADR(y), ADR(x)) = ADR(x);
END_PROGRAM`;

const errorsOf = (body: string): string[] =>
  compile(`FUNCTION_BLOCK Counter
END_FUNCTION_BLOCK
FUNCTION Fl : LWORD
VAR_INPUT x : LWORD; END_VAR
Fl := x;
END_FUNCTION
FUNCTION_BLOCK FB
VAR o : Counter; lw : LWORD; i : INT; c : BOOL; a1 : ARRAY[1..2] OF INT; END_VAR
${body}
END_FUNCTION_BLOCK`).errors.map((e) => `${e.line}:${e.column}: ${e.message}`);

describe("S20 item 71: address selections and instance operands", () => {
  it("compares a selection of addresses as 64-bit integers", () => {
    const result = compile(SOURCE, { strict: true });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).not.toMatch(/\) == &\(X\)/);
  });

  it.each([
    [
      "lw := Fl(x := o);",
      "9:15: 'o' is an instance of FUNCTION_BLOCK 'Counter', which the LWORD input 'x' cannot take; pass its address: ADR(o)",
    ],
    [
      "i := MAX(THIS.a1, 1);",
      "9:10: Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got an ARRAY",
    ],
    [
      "a1 := SEL(c, a1, i);",
      "9:7: 'SEL' mixes an ARRAY with a value; a selection of an ARRAY takes ARRAYs of its declared type only",
    ],
    [
      "i := a1 + 1;",
      "9:6: 'a1' is an ARRAY, which + cannot take; apply it to its elements",
    ],
  ])("refuses %s", (body, error) => {
    expect(errorsOf(body)).toEqual([error]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-adrinst-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("compares the selected address with the address", () => {
      const result = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_address_instance_operands",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    for (int i = 1; i <= 12; ++i) std::cout << m.R[i].get();
    std::cout << std::endl;
    return 0;
}
`,
      });
      console.log(`address selection comparisons r[1..12]: ${stdout}`);
      expect(stdout).toBe("101110111111");
    });
  });
});
