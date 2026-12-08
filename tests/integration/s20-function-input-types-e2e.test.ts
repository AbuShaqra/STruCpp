// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S20 item 74: the composite arguments still accepted (a STRUCT into
 * its STRUCT input, an FB instance into its FB input, a derived FB into a
 * base FB input, ARRAY elements and STRUCT members into elementary inputs)
 * build and run on a FUNCTION, an FB call and a METHOD. The refused forms
 * failed g++ before (`could not convert 'S' from 'ST' to 'IEC_LWORD'`).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE ST : STRUCT a : INT; END_STRUCT; END_TYPE
TYPE AI : ARRAY[1..3] OF INT; END_TYPE
FUNCTION_BLOCK FB2
VAR_OUTPUT q : INT; END_VAR
q := 2;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB3 EXTENDS FB2
q := 3;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_INPUT c : ST; f : FB2; END_VAR
VAR_OUTPUT sum : INT; END_VAR
METHOD M : INT
VAR_INPUT c : ST; f : FB2; END_VAR
M := c.a * 10 + f.q;
END_METHOD
sum := c.a + f.q;
END_FUNCTION_BLOCK
FUNCTION Fi : INT
VAR_INPUT x : INT; END_VAR
Fi := x;
END_FUNCTION
FUNCTION Fc : INT
VAR_INPUT x : ST; END_VAR
Fc := x.a;
END_FUNCTION
FUNCTION Ff : INT
VAR_INPUT x : FB2; END_VAR
Ff := x.q;
END_FUNCTION
PROGRAM Main
VAR s : ST; ai : AI; ia : ARRAY[1..3] OF INT; o : FB; o2 : FB2; o3 : FB3;
  r : ARRAY[1..7] OF INT; END_VAR
s.a := 7;
ai[1] := 11;
ia[2] := 12;
o2();
o3();
r[1] := Fc(x := s);
r[2] := Ff(x := o2);
r[3] := Ff(o3);
o(c := s, f := o3);
r[4] := o.sum;
r[5] := o.M(c := s, f := o2);
r[6] := Fi(x := ai[1]) + Fi(ia[2]);
r[7] := Fi(x := s.a);
END_PROGRAM`;

describe.skipIf(!hasGpp)("S20 item 74: composite function inputs", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-74-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  for (const [label, options] of [
    ["default", {}],
    ["strict", { strict: true }],
  ] as const) {
    it(`builds and runs the accepted forms (${label})`, () => {
      const result = compile(SOURCE, options);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode!,
        cppCode: result.cppCode!,
        testName: `s20_74_${label}`,
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN prog;
    prog.run();
    for (int i = 1; i <= 7; ++i) std::cout << static_cast<int>(prog.R[i]) << " ";
    return 0;
}
`,
      });
      expect(stdout).toBe("7 2 3 10 72 23 7");
    });
  }

  it("refuses the forms g++ cannot build", () => {
    for (const body of [
      "r[1] := Fi(x := s);",
      "r[1] := Fc(x := o2);",
      "r[1] := Ff(x := s);",
      "r[1] := Fi(x := ia);",
      "o(c := o2);",
      "r[1] := o.M(f := s);",
    ]) {
      const source = SOURCE.replace(
        /s\.a := 7;[\s\S]*END_PROGRAM/,
        `${body}\nEND_PROGRAM`,
      );
      expect(compile(source).errors).toHaveLength(1);
    }
  });
});
