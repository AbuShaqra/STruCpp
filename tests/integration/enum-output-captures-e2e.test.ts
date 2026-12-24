// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the output of a call captured into a variable of another type, one of
 * the two an enumeration, and an integer as the start address of a POINTER TO
 * and as a pointer input of FB_init.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = [
  "+enum_conversions",
  "+enum_integer_ops",
  "+integer_into_pointer",
  "+fb_init",
];

const TYPES = `TYPE E1 : (A, B); END_TYPE
TYPE E2 : (C, D); END_TYPE
TYPE EL : DINT (LA, LB, LC := 70000); END_TYPE
TYPE EA : E1; END_TYPE
`;
const POUS = `FUNCTION FO : INT
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT o : E1; l : EL; a : EA; END_VAR
o := E1.B; l := EL.LC; a := E1.B; FO := x;
END_FUNCTION
FUNCTION FI : INT
VAR_OUTPUT o : INT; w : WORD; END_VAR
o := 1; w := 1;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_OUTPUT q : E1 := E1.B; n : INT := 1; END_VAR
METHOD M : INT
VAR_OUTPUT o : E1; END_VAR
o := E1.B; M := 7;
END_METHOD
END_FUNCTION_BLOCK
`;

const CAPTURES = `PROGRAM Main
VAR
  r : ARRAY[0..12] OF DINT; i, j, k : INT; d : DINT; b : WORD;
  arr : ARRAY[0..2] OF INT; e1, e3 : E1; e2 : E2; ea : EA; f : FB; p : POINTER TO INT;
END_VAR
r[0] := FO(x := 4, o => i, l => d, a => j);
r[1] := i; r[2] := d; r[3] := j;
f(q => k); r[4] := k;
r[5] := f.M(o => arr[1]) + arr[1];
FO(1, o => e2, a => b); r[6] := e2 * 10 + b;
f(q => e2, n => e1); r[7] := e2 * 10 + e1;
FI(o => e3, w => ea); r[8] := e3 * 10 + ea;
p := ADR(arr[2]); FO(1, o => p^); r[9] := arr[2];
FO(1, o => gs, a => ga[1]); r[10] := gs * 10 + ga[1];
FO(1, o => x.V); r[11] := x.V;
END_PROGRAM
`;
const HOLDER = `FUNCTION_BLOCK FP
VAR n : INT; END_VAR
PROPERTY V : INT
GET
V := n;
END_GET
SET
n := V;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL ga : ARRAY[0..1] OF INT; gs : INT; x : FP; END_VAR
`;
const EXPECTED = "4 1 70000 1 1 8 11 11 11 1 11 1 0";

const ADDRESSES = `FUNCTION_BLOCK FB
VAR p : POINTER TO INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains, bInCopyCode : BOOL; q : POINTER TO INT; END_VAR
p := q;
END_METHOD
METHOD M : LWORD
VAR_INPUT i : POINTER TO INT := 11; END_VAR
VAR l : POINTER TO INT := 12; END_VAR
M := TO_LWORD(i) * 100 + TO_LWORD(l);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR_INPUT i : POINTER TO INT := 8; END_VAR
VAR p : POINTER TO INT := 9; END_VAR
END_FUNCTION_BLOCK
FUNCTION FN : LWORD
VAR_INPUT i : POINTER TO INT := 13; END_VAR
VAR l : POINTER TO INT := (14); END_VAR
FN := TO_LWORD(i) * 100 + TO_LWORD(l);
END_FUNCTION
TYPE PINT : POINTER TO INT; END_TYPE
TYPE ST : STRUCT p : POINTER TO INT := 16; q : PINT := 17; END_STRUCT END_TYPE
VAR_GLOBAL g : POINTER TO INT := 10; ga : PINT := 18; END_VAR
PROGRAM Main
VAR h : FH; st : ST; p : POINTER TO INT := 5; s : POINTER TO REAL := 16#1_0000_0002; f : FB(q := 7); r : ARRAY[0..8] OF LWORD; END_VAR
VAR_TEMP t : POINTER TO INT := 15; END_VAR
r[0] := TO_LWORD(p); r[1] := TO_LWORD(s); r[2] := TO_LWORD(f.p);
r[3] := TO_LWORD(h.i) * 100 + TO_LWORD(h.p); r[4] := TO_LWORD(g); r[5] := f.M(); r[6] := FN(); r[7] := TO_LWORD(t);
r[8] := (TO_LWORD(st.p) * 100 + TO_LWORD(st.q)) * 100 + TO_LWORD(ga);
END_PROGRAM
`;

describe("captures and addresses that stay refused", () => {
  const errors = (source: string, features: string[]): string[] =>
    compile(source, { features }).errors.map((e) => e.message);

  it("refuses an enumeration captured into another without enum_conversions", () => {
    const source = `${TYPES}${POUS}PROGRAM Main
VAR e2 : E2; f : FB; END_VAR
FO(1, o => e2); f(q => e2);
END_PROGRAM
`;
    expect(errors(source, ["-enum_conversions", "+fb_init"])).toEqual([
      "Cannot assign E1 to E2",
      "Cannot assign E1 to E2",
    ]);
  });

  it("refuses an integer start address without integer_into_pointer, and a DINT", () => {
    const source = (value: string): string =>
      `PROGRAM Main\nVAR i : DINT; p : POINTER TO INT := ${value}; END_VAR\nEND_PROGRAM\n`;
    const message =
      "POINTER TO initializers are not supported; assign 'p' in the body instead";
    expect(errors(source("5"), ["-integer_into_pointer"])).toEqual([message]);
    expect(errors(source("i"), FEATURES)).toEqual([
      "An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0",
    ]);
  });
});

describe.skipIf(!hasGpp)("captures of enumeration outputs (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enum-capture-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });
  const run = (
    testName: string,
    source: string,
    count: number,
    library?: string,
  ): string => {
    const libraries = [];
    if (library !== undefined) {
      const built = compileStlib([{ source: library, fileName: "l.st" }], {
        name: "l",
        version: "1.0.0",
        namespace: "l",
        features: FEATURES,
      });
      expect(built.errors).toEqual([]);
      libraries.push(
        loadStlibArchive(JSON.parse(JSON.stringify(built.archive))),
      );
    }
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features: FEATURES,
      libraries,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
    });
  };

  it("converts an output between an enumeration and an integer or another enumeration", () => {
    expect(run("own", TYPES + POUS + HOLDER + CAPTURES, 13)).toBe(EXPECTED);
  });

  it("does so for a library's calls", () => {
    expect(run("library", HOLDER + CAPTURES, 13, TYPES + POUS)).toBe(EXPECTED);
  });

  it("starts a pointer and a pointer input of FB_init at an integer", () => {
    expect(run("addresses", ADDRESSES, 9)).toBe(
      "5 4294967298 7 809 10 1112 1314 15 161718",
    );
  });
});
