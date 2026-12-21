// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * PROGRAM VAR_IN_OUT named arguments by reference end to end (g++): the
 * callee mutates the caller's STRUCT field, array element and scalars in place.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const SOURCE = `TYPE ST : STRUCT x : INT; END_STRUCT END_TYPE
PROGRAM P
VAR_IN_OUT state : ST; arr : ARRAY[0..1] OF INT; a, b : INT; END_VAR
VAR_OUTPUT done : BOOL; END_VAR
state.x := state.x + 5;
arr[1] := a + b;
a := a + 1;
done := state.x = 5;
END_PROGRAM
PROGRAM MAIN
VAR g : ST; arr : ARRAY[0..1] OF INT; a : INT := 2; b : INT := 3; ok : BOOL; END_VAR
P(state := g, arr := arr, a := a, b := b, done => ok);
END_PROGRAM
`;

describeIfGpp("PROGRAM VAR_IN_OUT by reference — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-prog-inout-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("mutates the caller's variables in place", () => {
    const r = compile(SOURCE, {
      headerFileName: "generated.hpp",
      features: ["+program_methods"],
    });
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("IEC_INOUT<ST> STATE;");
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "program_inout",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << (int)m.G.X << " " << (int)m.ARR.at(1) << " "
            << (int)m.A << " " << (bool)m.OK << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("5 5 3 1");
  });

  it("binds mixed named and positional arguments of a program-typed variable", () => {
    const src = `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
  io := io + x;
  o := io;
END_PROGRAM
PROGRAM MAIN
VAR p : P; g : INT := 1; seen : INT; END_VAR
p(x := 3, g, o => seen);
END_PROGRAM
`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "program_inout_instance",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << (int)m.G << " " << (int)m.SEEN << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("4 4");
  });

  it("runs a member and THIS program-typed call with bound in-out", () => {
    const src = `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
  io := io + x;
  o := io;
END_PROGRAM
FUNCTION_BLOCK FB
VAR PUBLIC p : P; END_VAR
VAR_OUTPUT seen : INT; END_VAR
METHOD M
VAR v : INT := 10; END_VAR
  THIS.p(x := 2, v, o => seen);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR h : FB; g : INT := 1; out : INT; END_VAR
h.p(x := 3, g, o => out);
h.M();
END_PROGRAM
`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "program_inout_member_this",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << (int)m.G << " " << (int)m.OUT << " " << (int)m.H.SEEN
            << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("4 4 12");
  });

  it("binds positional arguments after omitted named slots to the next input", () => {
    const variable = compile(
      `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT x : INT; y : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
  o := x * 10 + y;
END_PROGRAM
PROGRAM MAIN
VAR p : P; out : INT; END_VAR
p(io := , 5, y := 2, o => out);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(variable.errors).toEqual([]);
    const variableOut = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: variable.headerCode,
      cppCode: variable.cppCode,
      testName: "program_omitted_slot_variable",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << (int)m.OUT << std::endl;
  return 0;
}
`,
    });
    expect(variableOut).toBe("52");

    const bare = compile(
      `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT x : INT; y : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
  o := x * 10 + y;
END_PROGRAM
PROGRAM MAIN
VAR out : INT; END_VAR
P(io := , 5, y := 2, o => out);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+program_methods"] },
    );
    expect(bare.errors).toEqual([]);
    const bareOut = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: bare.headerCode,
      cppCode: bare.cppCode,
      testName: "program_omitted_slot_bare",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << (int)m.OUT << std::endl;
  return 0;
}
`,
    });
    expect(bareOut).toBe("52");
  });

  it("binds omitted named slots across programs, THIS/SUPER, FBs, functions and methods", () => {
    const src = `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT x : INT; END_VAR
VAR_INPUT y : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
  o := x * 10 + y;
END_PROGRAM
FUNCTION Fn : INT
VAR_INPUT a : INT := 1; b : INT := 2; END_VAR
Fn := a * 100 + b;
END_FUNCTION
FUNCTION_BLOCK Blk
VAR_INPUT a : INT := 1; b : INT := 2; END_VAR
VAR_OUTPUT res : INT; END_VAR
res := a * 100 + b;
END_FUNCTION_BLOCK
FUNCTION_BLOCK M
METHOD mm : INT
VAR_INPUT a : INT := 1; b : INT := 2; END_VAR
mm := a * 100 + b;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR PUBLIC q : P; END_VAR
VAR_OUTPUT qout, pout : INT; END_VAR
METHOD Run
VAR g : INT := 3; END_VAR
  THIS.q(io := , g, y := 7, o => qout);
  SUPER.p(io := , g, y := 8, o => pout);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f, x : INT; blk : Blk; m : M; h : FB; p : P; out : INT; END_VAR
f := Fn(a := , 7);
blk(a := , 7);
x := m.mm(a := , 7);
p(io := , 4, y := 5, o => out);
h.Run();
END_PROGRAM
`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "program_omitted_slots_all_paths",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << (int)m.F << " " << (int)m.BLK_.RES << " " << (int)m.X
            << " " << (int)m.OUT << " " << (int)m.H.QOUT << " "
            << (int)m.H.POUT << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("107 107 107 45 37 38");
  });
});
