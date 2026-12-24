// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: programs an older compiler ran keep their values next to libraries
 * whose declarations are named like runtime functions. OSCAT's TRIM,
 * UPPERCASE, LOWERCASE and ATAN2 keep their names, and a call of the first
 * three is the library's for a STRING of any length; user declarations named
 * like a C++ name a library declaration takes (ROUND_, TRIM_, LT_, LT__L,
 * LN_) build beside it. Also: a user block
 * extending a library block and implementing its interface, and a library
 * block member named like its renamed type, and the variables a REFERENCE
 * TO ARRAY input binds. g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");

function library(name: string, source: string): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    dependencies: BUNDLED,
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

describe.skipIf(!hasGpp)("library names and older programs — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-libcompat-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    names: string[],
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...libraries],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `libcompat_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    std::cout.precision(17);
    p.run();
    std::cout << ${names.map((m) => `+(p.${m})`).join(` << " " << `)} << std::endl;
    return 0;
}
`,
    });
  };

  it("TRIM, UPPERCASE and LOWERCASE on STRING, STRING(10) and STRING(80) are the library's", () => {
    const out = run(
      `PROGRAM Main
VAR s : STRING := ' a b '; s10 : STRING(10) := ' a b '; s80 : STRING(80) := ' a b ';
  c : STRING := 'aBc'; c10 : STRING(10) := 'aBc'; c80 : STRING(80) := 'aBc';
  l1, l2, l3, l4 : INT; u1, u2, u3, d1, d2, d3 : BOOL; END_VAR
l1 := LEN(TRIM(s)); l2 := LEN(TRIM(s10)); l3 := LEN(TRIM(s80)); l4 := LEN(TRIM(' a b '));
u1 := UPPERCASE(c) = 'ABC'; u2 := UPPERCASE(c10) = 'ABC'; u3 := UPPERCASE(c80) = 'ABC';
d1 := LOWERCASE(c) = 'abc'; d2 := LOWERCASE(c10) = 'abc'; d3 := LOWERCASE(c80) = 'abc';
END_PROGRAM
`,
      ["L1", "L2", "L3", "L4", "U1", "U2", "U3", "D1", "D2", "D3"],
    );
    // OSCAT's TRIM removes every blank, whatever the length of its argument
    expect(out).toBe("2 2 2 2 1 1 1 1 1 1");
  });

  it("ATAN2 on INT, REAL and LREAL, positional and named, gives the values it gave", () => {
    const out = run(
      `PROGRAM Main
VAR y : REAL := 1.0; x : REAL := -3.0; ly : LREAL := 1.0; lx : LREAL := -3.0; a : INT := 1; b : INT := -3;
  r1, r2, r3, r4, r5, r6 : LREAL; i, j : INT; differ : INT; END_VAR
r1 := ATAN2(y, x); r2 := ATAN2(Y := y, X := x); r3 := ATAN2(ly, lx); r4 := ATAN2(Y := ly, X := lx);
r5 := ATAN2(a, b); r6 := ATAN2(Y := a, X := b);
FOR i := -4 TO 4 DO
  FOR j := -4 TO 4 DO
    y := INT_TO_REAL(i) * 0.7; x := INT_TO_REAL(j) * 1.3;
    IF ATAN2(y, x) <> ATAN2(Y := y, X := x) THEN differ := differ + 1; END_IF;
  END_FOR;
END_FOR;
END_PROGRAM
`,
      ["R1", "R2", "R3", "R4", "R5", "R6", "DIFFER"],
    );
    expect(out).toBe(
      "2.8198421001434326 2.8198421001434326 2.819842099193151 2.819842099193151 2.8198421001434326 2.8198421001434326 0",
    );
  });

  it("builds user declarations named ROUND_, TRIM_, LOWERCASE_ and LT_ beside the libraries", () => {
    const out = run(
      `FUNCTION ROUND_ : INT VAR_INPUT x : INT; END_VAR ROUND_ := x * 3; END_FUNCTION
VAR_GLOBAL TRIM_ : INT := 5; LOWERCASE_ : INT := 6; END_VAR
TYPE LT_ : STRUCT z : INT := 7; END_STRUCT END_TYPE
PROGRAM Main
VAR r : INT; x : REAL; s : STRING := ' a b '; l : INT; q : LT_; END_VAR
r := ROUND_(2); x := ROUND(2.718, 1); l := LEN(TRIM(s)) + TRIM_ + LOWERCASE_ + q.z;
END_PROGRAM
`,
      ["R", "X", "L"],
    );
    expect(out).toBe("6 2.7000000476837158 20");
  });

  it("gives a user declaration the C++ name of a library declaration another one", () => {
    const lib = library(
      "lc",
      `TYPE LT : STRUCT a : INT := 3; END_STRUCT END_TYPE
VAR_GLOBAL LN : INT := 9; END_VAR`,
    );
    const out = run(
      `TYPE LT__L : STRUCT z : INT := 7; END_STRUCT END_TYPE
VAR_GLOBAL LN_ : INT := 4; END_VAR
FUNCTION LN__ : INT VAR_INPUT x : INT; END_VAR LN__ := x * 2; END_FUNCTION
PROGRAM Main
VAR p : LT; q : LT__L; r : INT; s : INT; END_VAR
r := p.a + q.z; s := LN + LN_ + LN__(5);
END_PROGRAM
`,
      ["R", "S"],
      [lib],
    );
    expect(out).toBe("10 23");
  });

  it("a user block extending a library block implements the interface the library block does", () => {
    const lib = library(
      "li",
      `INTERFACE I_Base
METHOD Get : INT
END_METHOD
END_INTERFACE
INTERFACE I_T EXTENDS I_Base
METHOD M : INT
VAR_INPUT k : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK LT1 IMPLEMENTS I_T
VAR v : INT := 10; END_VAR
METHOD Get : INT Get := v; END_METHOD
METHOD M : INT
VAR_INPUT k : INT; END_VAR
v := v + k; M := v;
END_METHOD
END_FUNCTION_BLOCK`,
    );
    const out = run(
      `FUNCTION_BLOCK UX EXTENDS LT1 IMPLEMENTS I_T
END_FUNCTION_BLOCK
FUNCTION_BLOCK UY EXTENDS LT1 IMPLEMENTS I_T
METHOD Get : INT Get := 500; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : UX; w : UY; i : I_T; b : I_Base; r, r2, r3 : INT; END_VAR
i := u; r := i.M(1);
i := w; b := w; r2 := i.Get(); r3 := b.Get() + i.M(2);
END_PROGRAM
`,
      ["R", "R2", "R3"],
      [lib],
    );
    expect(out).toBe("11 500 512");
  });

  it("binds a variable, a dereference and a parenthesized variable to a REFERENCE TO ARRAY input", () => {
    const out = run(
      `TYPE AR : ARRAY[0..2] OF INT; END_TYPE
FUNCTION Inl : INT VAR_INPUT r : REFERENCE TO ARRAY[0..2] OF INT; END_VAR Inl := r[0] + r[1] + r[2]; END_FUNCTION
PROGRAM Main
VAR a : AR := [1, 2, 3]; p : REF_TO AR; s, s2, s3 : INT; END_VAR
p := REF(a); s := Inl(a); s2 := Inl(p^); s3 := Inl((a));
END_PROGRAM
`,
      ["S", "S2", "S3"],
    );
    expect(out).toBe("6 6 6");
  });

  it("names a library block's member like its type renamed in C++", () => {
    const lib = library(
      "lm",
      `TYPE LT : STRUCT a : INT := 3; END_STRUCT END_TYPE
FUNCTION_BLOCK HOLDER VAR_OUTPUT LT : LT; GT : INT := 8; END_VAR LT.a := 4; END_FUNCTION_BLOCK`,
    );
    const out = run(
      `PROGRAM Main
VAR h : HOLDER; r, r2 : INT; END_VAR
h(); r := h.LT.a; r2 := h.GT;
END_PROGRAM
`,
      ["R", "R2"],
      [lib],
    );
    expect(out).toBe("4 8");
  });
});
