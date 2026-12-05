// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 8, built with g++ and run: a function block's REF_TO output of a
 * derived FB captured into a base REF_TO reads the instance it points to, and
 * function and method outputs captured into a REF_TO of their type do too.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S20 item 8 e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-refout-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("reads through REF_TOs captured from function, method and FB outputs", () => {
    const result = compile(
      `FUNCTION_BLOCK FBase
VAR_OUTPUT v : DINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBase
VAR_INPUT k : DINT; END_VAR
v := k;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FHold
METHOD M : INT
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
o := p;
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FO : INT
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
o := p;
FO := 1;
END_FUNCTION
FUNCTION_BLOCK FBO
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
o := p;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR a, b, c : FDer; h : FHold; u : FBO; r1, r2 : REF_TO FDer; r3 : REF_TO FBase; n : INT; OUT : DINT; END_VAR
a(k := 1); b(k := 20); c(k := 300);
n := FO(p := REF(a), o => r1);
n := h.M(p := REF(b), o => r2);
u(p := REF(c), o => r3);
OUT := r1^.v + r2^.v + r3^.v;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "refout",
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
    expect(out.trim()).toBe("321");
  });

  it("reads through interface, POINTER TO and array pointer outputs of their own type", () => {
    const result = compile(
      `FUNCTION_BLOCK FDer
VAR_INPUT k : DINT; END_VAR
VAR_OUTPUT v : DINT; END_VAR
v := k;
END_FUNCTION_BLOCK
INTERFACE IHold
METHOD M : INT
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK H IMPLEMENTS IHold
METHOD M : INT
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
o := p;
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FP : INT
VAR_INPUT p : POINTER TO FDer; END_VAR
VAR_OUTPUT o : POINTER TO FDer; END_VAR
o := p;
FP := 1;
END_FUNCTION
TYPE ARR3 : ARRAY[0..2] OF DINT; END_TYPE
FUNCTION FA : INT
VAR_INPUT p : POINTER TO ARR3; END_VAR
VAR_OUTPUT o : POINTER TO ARR3; END_VAR
o := p;
FA := 1;
END_FUNCTION
PROGRAM MAIN
VAR a, b : FDer; h : H; i : IHold; r : REF_TO FDer; pd : POINTER TO FDer; n : INT; OUT : DINT;
  arr : ARRAY[0..2] OF DINT := [100, 200, 300]; pa : POINTER TO ARRAY[0..2] OF DINT; END_VAR
a(k := 40); b(k := 2); i := h;
n := i.M(p := REF(a), o => r);
n := FP(p := ADR(b), o => pd);
n := FA(p := ADR(arr), o => pa);
OUT := r^.v + pd^.v + pa^[2];
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "refout_itf",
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
    expect(out.trim()).toBe("342");
  });
});
