// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 items 29–31, built with g++ and run. 30: function, method and FB
 * outputs of a REF_TO alias type captured into the alias or the REF_TO it
 * names, and stores between an FB REF_TO alias and its REF_TO. 31: a library
 * block METHOD's outputs captured into their own type, and value outputs
 * converted as an in-unit METHOD's are (they failed g++ before). 29: a
 * REFERENCE TO output still builds where nothing captures it; captures that
 * failed g++ are refused.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, RUNTIME_INCLUDE_PATH, CXX_STD } from "./test-helpers.js";

const MAIN_CPP = `#include "generated.hpp"
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT << std::endl;
    return 0;
}
`;

/** Each program is built in a directory of its own; prints MAIN's OUT. */
function build(
  root: string,
  name: string,
  source: string,
  libraries?: StlibArchive[],
): string {
  const r = compile(source, {
    headerFileName: "generated.hpp",
    ...(libraries ? { libraries } : {}),
  });
  expect(r.errors).toEqual([]);
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "generated.hpp"), r.headerCode);
  fs.writeFileSync(path.join(dir, "generated.cpp"), r.cppCode);
  fs.writeFileSync(path.join(dir, "main.cpp"), MAIN_CPP);
  const exe = path.join(dir, "prog");
  execSync(
    `g++ -std=${CXX_STD} -I"${RUNTIME_INCLUDE_PATH}" -I"${dir}" ` +
      `"${path.join(dir, "generated.cpp")}" "${path.join(dir, "main.cpp")}" -o "${exe}" 2>&1`,
    { encoding: "utf-8" },
  );
  return execSync(`"${exe}"`, { encoding: "utf-8", timeout: 10000 }).trim();
}

const LIBRARY = `FUNCTION_BLOCK LBase
VAR_OUTPUT v : DINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LDer EXTENDS LBase
VAR_INPUT k : DINT; END_VAR
v := k;
END_FUNCTION_BLOCK
TYPE LRI : REF_TO DINT; END_TYPE
FUNCTION_BLOCK LImpl
METHOD M : INT
VAR_INPUT p : REF_TO LDer; END_VAR
VAR_OUTPUT o : REF_TO LDer; END_VAR
o := p;
M := 1;
END_METHOD
METHOD MP : INT
VAR_INPUT p : POINTER TO DINT; END_VAR
VAR_OUTPUT o : POINTER TO DINT; END_VAR
o := p;
MP := 1;
END_METHOD
METHOD MA : INT
VAR_INPUT p : LRI; END_VAR
VAR_OUTPUT o : LRI; END_VAR
o := p;
MA := 1;
END_METHOD
METHOD MU : INT
VAR_OUTPUT o : USINT; w : DINT; t : LTIME; END_VAR
o := 7; w := 70000; t := LT#5MS;
MU := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK LAO
VAR_INPUT p : LRI; END_VAR
VAR_OUTPUT o : LRI; END_VAR
o := p;
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("S20 items 29–31: reference outputs", () => {
  let root: string;
  let library: StlibArchive;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-refouts-"));
    const built = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
      name: "refouts",
      version: "1.0.0",
      namespace: "refouts",
    });
    expect(built.errors).toEqual([]);
    library = loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it("reads through REF_TO alias outputs of a function, a method and an FB", () => {
    const source = `TYPE RI : REF_TO DINT; END_TYPE
FUNCTION F : INT
VAR_INPUT p : RI; END_VAR
VAR_OUTPUT o : RI; END_VAR
o := p;
F := 1;
END_FUNCTION
FUNCTION_BLOCK H
METHOD M : INT
VAR_INPUT p : RI; END_VAR
VAR_OUTPUT o : RI; END_VAR
o := p;
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBO
VAR_INPUT p : RI; END_VAR
VAR_OUTPUT o : RI; END_VAR
o := p;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR a : DINT := 5; b : DINT := 60; c : DINT := 700; e : DINT := 8000;
  ri, r2, r3 : RI; rx : REF_TO DINT; h : H; u : FBO; n : INT; OUT : DINT; END_VAR
n := F(p := REF(a), o => ri);
n := h.M(p := REF(b), o => r2);
u(p := REF(c), o => r3);
n := F(p := REF(e), o => rx);
OUT := ri^ + r2^ + r3^ + rx^;
END_PROGRAM`;
    expect(build(root, "alias-outputs", source)).toBe("8765");
  });

  it("stores between an FB REF_TO alias and the REF_TO it names, both ways", () => {
    const source = `FUNCTION_BLOCK FBase
VAR_OUTPUT v : DINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBase
VAR_INPUT k : DINT; END_VAR
v := k;
END_FUNCTION_BLOCK
TYPE RFD : REF_TO FDer; END_TYPE
TYPE RFB : REF_TO FBase; END_TYPE
FUNCTION_BLOCK Hold
VAR_INPUT r2 : RFD; q2 : REF_TO FDer; END_VAR
VAR_OUTPUT r : REF_TO FDer; q : RFD; b : REF_TO FBase; c : RFB; END_VAR
r := r2;
q := q2;
b := r2;
c := q2;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR a1, a2 : FDer; h : Hold; OUT : DINT; END_VAR
a1(k := 1); a2(k := 20);
h(r2 := REF(a1), q2 := REF(a2));
OUT := h.r^.v + h.q^.v + 100 * h.b^.v + 1000 * h.c^.v;
END_PROGRAM`;
    expect(build(root, "alias-stores", source)).toBe("20121");
  });

  it("captures a library METHOD's REF_TO, POINTER TO and alias outputs of their own type", () => {
    const source = `TYPE SH : STRUCT f : LImpl; END_STRUCT END_TYPE
PROGRAM MAIN
VAR a : LDer; f : LImpl; fa : ARRAY[1..2] OF LImpl; s : SH; u : LAO; rd, rd2 : REF_TO LDer;
  pd : POINTER TO DINT; ri, ri2 : LRI; rx : REF_TO DINT; x : DINT := 3; n : INT; OUT : DINT; END_VAR
a(k := 40);
n := f.M(p := REF(a), o => rd);
n := fa[2].M(p := REF(a), o => rd2);
n := s.f.MP(p := ADR(x), o => pd);
n := f.MA(p := REF(x), o => ri);
u(p := REF(x), o => ri2);
u(p := REF(x), o => rx);
OUT := rd^.v + rd2^.v + 100 * (pd^ + ri^ + ri2^ + rx^);
END_PROGRAM`;
    expect(build(root, "lib-refs", source, [library])).toBe("1280");
  });

  it("converts a library METHOD's value outputs as an in-unit METHOD's", () => {
    const source = `PROGRAM MAIN
VAR f : LImpl; i, j : INT; tt : TIME; n : INT; OUT : DINT; END_VAR
n := f.MU(o => i, w => j, t => tt);
OUT := i * 100000 + j + 10 * TIME_TO_DINT(tt);
END_PROGRAM`;
    // 70000 narrows to 4464 (INT); LT#5MS converts to T#5MS
    expect(build(root, "lib-values", source, [library])).toBe("704514");
  });

  it("builds a REFERENCE TO output nothing captures, and an FB's captured one", () => {
    const source = `FUNCTION FR : INT
VAR_IN_OUT x : DINT; END_VAR
VAR_OUTPUT o : REFERENCE TO DINT; END_VAR
o REF= x;
x := x + 1;
FR := 1;
END_FUNCTION
FUNCTION_BLOCK FBR
VAR_IN_OUT x : DINT; END_VAR
VAR_OUTPUT o : REFERENCE TO DINT; END_VAR
o REF= x;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR a : DINT := 5; d : DINT; f : FBR; n : INT; OUT : DINT; END_VAR
n := FR(x := a);
f(x := a, o => d);
OUT := a * 10 + d;
END_PROGRAM`;
    const r = compile(source);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "VAR_OUTPUT 'o' of 'FR' is a REFERENCE TO, which an output cannot be; declare it REF_TO or POINTER TO",
    ]);
    expect(build(root, "reference-outputs", source)).toBe("66");
  });

  it("refuses the captures that failed g++", () => {
    const errors = (source: string, libraries?: StlibArchive[]): string[] =>
      compile(source, libraries ? { libraries } : {}).errors.map(
        (e) => e.message,
      );
    expect(
      errors(`TYPE RI : REF_TO DINT; END_TYPE
FUNCTION FR : INT
VAR_IN_OUT x : DINT; END_VAR
VAR_OUTPUT o : REFERENCE TO DINT; END_VAR
o REF= x;
FR := 1;
END_FUNCTION
FUNCTION F : INT
VAR_OUTPUT o : RI; END_VAR
F := 1;
END_FUNCTION
PROGRAM MAIN
VAR a : DINT; r : REFERENCE TO DINT; lw : LWORD; n : INT; END_VAR
n := FR(x := a, o => r);
n := F(o => lw);
END_PROGRAM`),
    ).toEqual([
      "Cannot capture 'r' from a REFERENCE TO output: a function or method's REFERENCE TO output cannot be captured with =>; declare it REF_TO or POINTER TO",
      "Cannot assign RI to 'lw': a function or method's output of the REF_TO type RI can only be captured into a REF_TO of its target",
    ]);
    expect(
      errors(
        `PROGRAM MAIN
VAR a : LDer; f : LImpl; rb : REF_TO LBase; pl : POINTER TO LINT; rl : REF_TO LINT; x : DINT; n : INT; END_VAR
n := f.M(p := REF(a), o => rb);
n := f.MP(p := ADR(x), o => pl);
n := f.MA(p := REF(x), o => rl);
END_PROGRAM`,
        [library],
      ),
    ).toEqual([
      "Cannot assign REF_TO LDER to REF_TO LBASE: a function or method's REF_TO output can only be captured into a REF_TO of its declared type",
      "Cannot assign POINTER TO DINT to POINTER TO LINT: a function or method's POINTER TO output can only be captured into a POINTER TO of its declared type",
      "Cannot assign REF_TO DINT to REF_TO LINT: a function or method's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
  });
});
