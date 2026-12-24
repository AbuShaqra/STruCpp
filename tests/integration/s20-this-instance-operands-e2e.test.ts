// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: THIS and FB-instance operands item 58 left. `xw := THIS` and
 * `lw := THIS` (an `__XWORD`, LWORD or ULINT target) and THIS given to
 * MAX/MIN/LIMIT/SEL/MUX compiled THIS as `(*this)` and failed g++; THIS is
 * now the own instance's address there, as `ADR(THIS)` is. A comparison of an
 * FB instance or an ARRAY (`o = 0`, `o = o2`, `EQ(o, o2)`, `a1 = a2`), a
 * SEL/MUX of an instance beside a value, and under `iec-3` (no pointer_to,
 * THIS stays the instance) a compared or stored THIS reached g++ unrefused;
 * each is now refused.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK Counter
VAR_OUTPUT n : INT; END_VAR
n := n + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_INPUT other : POINTER TO FB; c : BOOL; END_VAR
VAR xw : __XWORD; lw : LWORD; ui : ULINT; xo : __XWORD; o : Counter; o2 : Counter; END_VAR
VAR_OUTPUT r : ARRAY[1..10] OF BOOL; END_VAR
xw := THIS;
lw := THIS;
ui := THIS;
xo := other;
r[1] := xw = ADR(THIS);
r[2] := lw = ADR(THIS);
r[3] := ui = ADR(THIS);
r[4] := MAX(THIS, xo) = MAX(xw, xo);
r[5] := MIN(THIS, xo) = MIN(xw, xo);
r[6] := LIMIT(xo, THIS, xo) = xo;
r[7] := SEL(c, THIS, xo) = xo;
r[8] := MUX(0, THIS, xo) = xw;
r[9] := SEL(c, THIS, THIS) = xw;
o2();
o := SEL(c, o, o2);
r[10] := ADR(o) <> ADR(o2) AND o.n = 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; g : FB; END_VAR
f(other := ADR(g), c := TRUE);
END_PROGRAM`;

const errorsOf = (body: string, dialect?: string): string[] =>
  compile(
    `FUNCTION_BLOCK Counter
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR b : BOOL; c : BOOL; xw : __XWORD; lw : LWORD; o : Counter; o2 : Counter;
  a1 : ARRAY[1..2] OF INT; a2 : ARRAY[1..2] OF INT; END_VAR
${body}
END_FUNCTION_BLOCK`,
    dialect === undefined ? {} : { dialect, features: ["+address_words"] },
  ).errors.map((e) => `${e.line}:${e.column}: ${e.message}`);

const INSTANCE = "is an instance of FUNCTION_BLOCK 'Counter', which";

describe("S20 item 62: THIS and FB-instance operands", () => {
  it("compiles THIS as the own instance's address", () => {
    const result = compile(SOURCE, { strict: true });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).not.toMatch(/= \(\*this\);/);
    expect(result.cppCode).not.toMatch(/\(\(\*this\), /);
  });

  it.each([
    [
      "b := o = 0;",
      `6:6: 'o' ${INSTANCE} = cannot compare; compare their addresses instead: ADR(o) = 0`,
    ],
    [
      "b := o = o2;",
      `6:6: 'o' ${INSTANCE} = cannot compare; compare their addresses instead: ADR(o) = ADR(o2)`,
    ],
    [
      "b := o <> o2;",
      `6:6: 'o' ${INSTANCE} <> cannot compare; compare their addresses instead: ADR(o) <> ADR(o2)`,
    ],
    [
      "b := EQ(o, o2);",
      `6:9: 'o' ${INSTANCE} EQ cannot compare; compare their addresses instead: EQ(ADR(o), ADR(o2))`,
    ],
    [
      "b := THIS.o = o2;",
      `6:6: 'THIS.o' ${INSTANCE} = cannot compare; compare their addresses instead: ADR(THIS.o) = ADR(o2)`,
    ],
    [
      "b := a1 = a2;",
      "6:6: 'a1' is an ARRAY, which = cannot compare; compare its elements",
    ],
    [
      "b := NE(a1, a2);",
      "6:9: 'a1' is an ARRAY, which NE cannot compare; compare its elements",
    ],
    [
      "xw := SEL(c, o, xw);",
      "6:7: 'SEL' mixes Counter and __XWORD; a selection of an instance takes instances of its FUNCTION_BLOCK only",
    ],
  ])("refuses %s", (body, error) => {
    expect(errorsOf(body)).toEqual([error]);
  });

  it.each([
    [
      "b := THIS = THIS;",
      "6:6: 'THIS' is an instance of FUNCTION_BLOCK 'FB', which = cannot compare",
    ],
    [
      "b := THIS <> 0;",
      "6:6: 'THIS' is an instance of FUNCTION_BLOCK 'FB', which <> cannot compare",
    ],
    [
      "b := EQ(THIS, THIS);",
      "6:9: 'THIS' is an instance of FUNCTION_BLOCK 'FB', which EQ cannot compare",
    ],
    ["b := o = o2;", `6:6: 'o' ${INSTANCE} = cannot compare`],
    [
      "lw := THIS;",
      "6:7: THIS is the instance of FUNCTION_BLOCK 'FB', which LWORD cannot hold; its address needs the feature pointer_to",
    ],
    [
      "xw := MAX(THIS, xw);",
      "6:11: Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got FB",
    ],
    [
      "xw := SEL(c, THIS, xw);",
      "6:7: 'SEL' mixes FB and __XWORD; a selection of an instance takes instances of its FUNCTION_BLOCK only",
    ],
  ])("refuses %s under iec-3, where THIS stays the instance", (body, error) => {
    expect(errorsOf(body, "iec-3")).toEqual([error]);
  });

  it("still compares STRUCTs (struct_compare) and selects instances of one block", () => {
    const result = compile(`TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK Counter
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR b : BOOL; c : BOOL; s1 : ST; s2 : ST; o : Counter; o2 : Counter; END_VAR
b := s1 = s2;
o := SEL(c, o, o2);
o := MUX(1, o, o2);
END_FUNCTION_BLOCK`);
    expect(result.errors).toEqual([]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-thisinst-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("gives THIS its address in a store and a selection", () => {
      const result = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_this_instance_operands",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    for (int i = 1; i <= 10; ++i) std::cout << m.F.R[i].get();
    std::cout << std::endl;
    return 0;
}
`,
      });
      console.log(`THIS and instance operands r[1..10]: ${stdout}`);
      expect(stdout).toBe("1111111111");
    });
  });
});
