// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a store target's index read before a call that binds its root by
 * reference, and a TYPE alias in-out bound by reference to a variable of its
 * base type.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");

/** `(long long)p.A << " " << ...` for the program members named. */
const members = (...names: string[]): string =>
  names.map((n) => `(long long)p.${n}`).join(` << " " << `);

describe.skipIf(!hasGpp)("values bound by reference — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s17ab-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const build = (
    source: string,
    print: string,
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...libraries],
      features: ["+property", "+fb_property"],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s17ab_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${print} << std::endl;
    return 0;
}
`,
    });
  };

  it("reads a store target's index before a call binding it by reference, an output or ARRAY[*] too", () => {
    const src = `FUNCTION FR : INT
VAR_IN_OUT io : INT; END_VAR
io := io + 1;
FR := 50;
END_FUNCTION
FUNCTION FO : INT
VAR_OUTPUT o : INT; END_VAR
o := 3;
FO := 40;
END_FUNCTION
FUNCTION FA : INT
VAR_IN_OUT q : ARRAY[*] OF INT; END_VAR
q[0] := 3;
FA := 5;
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..3] OF INT; b : ARRAY[0..3] OF INT; c : ARRAY[0..3] OF INT;
  i : INT := 1; k : INT := 1; m : INT := 1; R1, R2, R3, R4 : INT; END_VAR
a[i] := FR(io := i);
R1 := a[1] * 10 + a[2];
b[k] := FO(o => k);
R2 := b[1] * 10 + b[3];
c[c[0]] := FA(q := c);
R3 := c[0] * 10 + c[3];
CASE m OF
1: a[i] := FR(io := i);
2: R4 := 9;
END_CASE;
R4 := a[2] * 10 + i;
END_PROGRAM
`;
    expect(build(src, members("R1", "R2", "R3", "R4"))).toBe("500 400 50 503");
  });

  it("binds a TYPE alias in-out to a variable of its base type: function, FB, method, STRING, loop condition", () => {
    const src = `TYPE AI : INT; END_TYPE
TYPE AI2 : AI; END_TYPE
TYPE AS : STRING(10); END_TYPE
TYPE ATM : TIME; END_TYPE
VAR_GLOBAL g : INT := 1; gs : STRING(10) := 'ab'; gt : TIME := T#1s; END_VAR
FUNCTION F : INT
VAR_IN_OUT io : AI; END_VAR
io := 5;
F := g;
END_FUNCTION
FUNCTION F2 : INT
VAR_IN_OUT io : AI2; END_VAR
io := io + 1;
F2 := g;
END_FUNCTION
FUNCTION FS : INT
VAR_IN_OUT io : AS; END_VAR
io := 'xyz';
FS := LEN(gs);
END_FUNCTION
FUNCTION FT : INT
VAR_IN_OUT io : ATM; END_VAR
io := io + T#2s;
FT := TIME_TO_INT(gt);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT io : AI; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR_IN_OUT q : AI; END_VAR
q := q + 1;
M := g;
END_METHOD
io := 7;
o := g;
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; a : ARRAY[0..1] OF INT; R1, R2, R3, R4, R5, R6, R7, R8 : INT; END_VAR
R1 := F(io := g);
R2 := FS(io := gs);
g := 1;
fb(io := g, o => R3);
R4 := fb.M(q := g);
g := 1;
WHILE F(io := g) = 1 DO R5 := 99; END_WHILE;
R6 := F2(io := g);
R7 := FT(io := gt);
R8 := F(io := a[1]) * 10 + a[1];
END_PROGRAM
`;
    expect(
      build(src, members("R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8")),
    ).toBe("5 3 7 8 0 6 3000 65");
  });

  it("binds a library alias in-out (FUNCTION and FB) to its base type", () => {
    const lib = compileStlib(
      [
        {
          source: `TYPE LA : INT; END_TYPE
TYPE LS : STRING(20); END_TYPE
VAR_GLOBAL lg : INT := 1; END_VAR
FUNCTION LF : INT
VAR_IN_OUT io : LA; END_VAR
io := 4;
LF := lg;
END_FUNCTION
FUNCTION LFS : INT
VAR_IN_OUT io : LS; END_VAR
io := 'abcd';
LFS := 1;
END_FUNCTION
FUNCTION_BLOCK LFB
VAR_IN_OUT io : LA; END_VAR
io := io + 2;
END_FUNCTION_BLOCK
`,
          fileName: "la.st",
        },
      ],
      {
        name: "la",
        version: "1.0.0",
        namespace: "strucpp",
        dependencies: BUNDLED,
      },
    );
    expect(lib.errors.map((e) => e.message)).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const src = `PROGRAM Main
VAR x : INT := 1; s : STRING(20); f : LFB; R1, R2, R3 : INT; END_VAR
R1 := LF(io := lg);
R2 := LFS(io := s) + LEN(s);
f(io := x);
R3 := x;
END_PROGRAM
`;
    expect(build(src, members("R1", "R2", "R3"), [archive])).toBe("4 5 3");
  });

  it("compares an L form with a number by its raw value (a warning), and a POINTER TO an ARRAY type with a default", () => {
    const src = `TYPE LA : ARRAY[0..1] OF INT := [1, 2]; END_TYPE
TYPE LI : INT := 7; END_TYPE
TYPE PA : POINTER TO LA; END_TYPE
TYPE PI : POINTER TO LI; END_TYPE
PROGRAM Main
VAR lt : LTIME := LTIME#5ns; x : INT := 3; a : LA; i : LI; pa : PA; pi : PI;
  R1, R2, R3 : INT; END_VAR
IF lt > x THEN R1 := 1; END_IF;
pa := ADR(a); pi := ADR(i);
R2 := pa^[1];
R3 := pi^;
END_PROGRAM
`;
    expect(build(src, members("R1", "R2", "R3"))).toBe("1 2 7");
  });

  it("binds an alias in-out to a pointer's target, and compares a 32-bit date or time with another L kind", () => {
    const src = `TYPE AI : INT; END_TYPE
TYPE AS : STRING(10); END_TYPE
FUNCTION F : INT
VAR_IN_OUT io : AI; END_VAR
io := io + 1; F := io;
END_FUNCTION
FUNCTION FS : INT
VAR_IN_OUT io : AS; END_VAR
io := 'xy'; FS := LEN(io);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT io : AI; END_VAR
io := io + 10;
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 4; s : STRING(10); p : POINTER TO INT; ps : POINTER TO STRING(10);
  a : ARRAY[0..1] OF INT; pa : POINTER TO ARRAY[0..1] OF INT; fb : FB;
  t : TIME := T#1s; ld : LDATE; R1, R2, R3, R4, R5 : INT; END_VAR
p := ADR(x); ps := ADR(s); pa := ADR(a);
R1 := F(io := p^);
R2 := FS(io := ps^) * 10 + LEN(s);
fb(io := p^);
R3 := x;
R4 := F(io := pa^[1]) + a[1];
IF t > ld THEN R5 := 1; END_IF;
END_PROGRAM
`;
    expect(build(src, members("R1", "R2", "R3", "R4", "R5"))).toBe(
      "5 22 15 2 1",
    );
  });
});
