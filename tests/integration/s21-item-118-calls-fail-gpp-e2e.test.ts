// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 118: calls that failed g++ — THIS^.c(...) and
 * THIS^.cs[0](...) in a METHOD, calls on pointer/SUPER member chains, and a
 * test file's call into an FB's internal FB — built and run with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const C = `FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
o := o + 1;
M := o;
END_METHOD
o := i;
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("S21 item 118: calls that failed g++", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-118-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs THIS^.c and THIS^.cs[0] calls in a METHOD", () => {
    const r = compile(
      `${C}FUNCTION_BLOCK FB
VAR c : C; cs : ARRAY[0..1] OF C; END_VAR
VAR_OUTPUT o : ARRAY[0..1] OF INT; END_VAR
METHOD M
THIS^.c(i := 2);
THIS^.cs[0](i := 3);
o[0] := c.o;
o[1] := cs[0].o;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; END_VAR
f.M();
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+self_caret"] },
    );
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run(); auto& p = c;
    std::cout << +(p.F.O[0]) << " " << +(p.F.O[1]) << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_118_this_calls",
        mainCode: main,
      }).trim(),
    ).toBe("2 3");
  });

  it("runs pointer and SUPER member-chain calls", () => {
    const r = compile(
      `${C}TYPE S : STRUCT fa : ARRAY[0..1] OF C; END_STRUCT END_TYPE
FUNCTION_BLOCK H
VAR PUBLIC pc : POINTER TO C; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK B
VAR c : C; cb : ARRAY[0..1] OF C; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR_OUTPUT res : INT; END_VAR
METHOD Run : INT
SUPER^.cb[1].M();
SUPER^.c(i := 6);
Run := SUPER^.cb[1].o + SUPER^.c.o;
END_METHOD
res := Run();
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR kps : POINTER TO S; s : S; kh : H; cinst : C; d : D; o : ARRAY[0..2] OF INT; END_VAR
kps := ADR(s);
kh.pc := ADR(cinst);
kps^.fa[1](i := 3);
kh.pc^(i := 4);
d();
o[0] := s.fa[1].o;
o[1] := cinst.o;
o[2] := d.res;
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+self_caret"] },
    );
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run(); auto& p = c;
    for (int i = 0; i < 3; ++i) std::cout << (i ? " " : "") << +(p.O[i]);
    std::cout << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_118_chain_calls",
        mainCode: main,
      }).trim(),
    ).toBe("3 4 7");
  });

  it("runs a call through a REFERENCE TO FB member on THIS", () => {
    const r = compile(
      `${C}FUNCTION_BLOCK FB
VAR PUBLIC r : REFERENCE TO C; END_VAR
METHOD M
THIS^.r(i := 5);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; t : C; o : INT; END_VAR
f.r REF= t;
f.M();
o := t.o;
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+self_caret"] },
    );
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.O) << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_118_ref_member",
        mainCode: main,
      }).trim(),
    ).toBe("5");
  });

  it("runs a test file call into an FB's internal FB", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `${C}FUNCTION_BLOCK FB
VAR c : C; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN END_PROGRAM
`,
      testST: `TEST 'internal call'
VAR f : FB; END_VAR
f.c(i := 2);
ASSERT_EQ(f.c.o, 2);
END_TEST
`,
      testFileName: "s21_118.test.st",
      tempDirPrefix: "strucpp-s21-118-test-",
    });
    expect(exitCode).toBe(0);
    expect(stdout).toContain("[PASS] internal call");
  });
});
