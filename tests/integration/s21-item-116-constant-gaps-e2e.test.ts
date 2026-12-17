// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 116: a PROGRAM instance call with a non-constant input,
 * a non-constant instance's VAR_INPUT CONSTANT reference rebound with REF=,
 * and a method called through an interface, built and run with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `PROGRAM Sub
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
y := x + 1;
END_PROGRAM
FUNCTION_BLOCK WithRef
VAR_INPUT CONSTANT r : REFERENCE TO INT; END_VAR
VAR_OUTPUT got : INT; END_VAR
got := r;
END_FUNCTION_BLOCK
INTERFACE I
METHOD Get : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK Impl IMPLEMENTS I
VAR v : INT := 7; END_VAR
METHOD Get : INT
Get := v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : Sub; w : WithRef; target : INT := 41;
  itf : I; f : Impl; out : ARRAY[0..2] OF INT; END_VAR
s(x := 4);
w.r REF= target;
w();
itf := f;
out[0] := s.y;
out[1] := w.got;
out[2] := itf.Get();
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 116: constant gaps", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-116-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs the valid program call, reference rebind and interface call", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run(); auto& p = c;
    for (int i = 0; i < 3; ++i) std::cout << (i ? " " : "") << +(p.OUT[i]);
    std::cout << std::endl;
    return 0;
}
`;
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode!,
      cppCode: r.cppCode!,
      testName: "s21_116_constants",
      mainCode: main,
    }).trim();
    expect(out).toBe("5 41 7");
  });
});
