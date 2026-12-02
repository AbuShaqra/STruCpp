// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a STRUCT extending a library STRUCT starts at the library's defaults;
 * a FUNCTION's ARRAY result is viewed by a VAR_INPUT ARRAY[*]; a long-date
 * TYPE default reaches ARRAY elements and STRUCT fields converted;
 * `FUNCTION F : ARRAY[..] OF T` builds, in a library too; a member written as
 * another member's renamed C++ name keeps its own value.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execSync } from "child_process";
import { compile, compileStlib } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");
const FEATURES = ["+self_caret", "+library_namespaces", "+struct_extends"];

function library(name: string, source: string): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: name.toUpperCase(),
    dependencies: [...BUNDLED],
    features: FEATURES,
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

/** `main` printing the PROGRAM's members `names`, separated by spaces. */
const members = (...names: string[]): string => `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${names.map((n) => `(long long)p.${n}`).join(' << " " << ')} << std::endl;
    return 0;
}
`;

describe.skipIf(!hasGpp)("S17 unsupported forms — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s17d-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const build = (
    source: string,
    mainCode: string,
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...libraries],
      features: FEATURES,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s17d_${++n}`,
      mainCode,
    });
  };

  it("a STRUCT extending a library STRUCT (itself derived) starts at the library's defaults", () => {
    const lib = library(
      "lsx",
      `TYPE LIN : STRUCT v : INT := 9; END_STRUCT; END_TYPE
TYPE LB : STRUCT z : DINT := 11; END_STRUCT; END_TYPE
TYPE LS EXTENDS LB : STRUCT a : INT := 3; arr : ARRAY[0..2] OF INT := [4, 5, 6]; s : STRING(10) := 'hi'; n : LIN; END_STRUCT; END_TYPE`,
    );
    const out = build(
      `TYPE MS EXTENDS LSX.LS : STRUCT c : INT := 7; END_STRUCT; END_TYPE
TYPE MS2 EXTENDS MS : STRUCT d : INT := 8; END_STRUCT; END_TYPE
PROGRAM MAIN
VAR s : MS := (a := 5, c := 1); t : MS2; u : ARRAY[0..1] OF MS2;
 R1 : DINT; R2 : DINT; R3 : DINT; R4 : DINT; R5 : DINT; END_VAR
R1 := s.a * 100 + s.c * 10 + s.arr[2];
R2 := LEN(s.s) * 1000 + s.n.v;
R3 := t.z + t.d * 100;
R4 := u[1].arr[0] + u[1].c * 10;
t.n.v := 2; R5 := t.n.v;
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5"),
      [lib],
    );
    expect(out).toBe("516 2009 811 74 2");
  });

  it("a FUNCTION's ARRAY result viewed by a VAR_INPUT ARRAY[*]: named, positional, parenthesized, 2D", () => {
    const out = build(
      `TYPE AT3 : ARRAY[0..2] OF INT; END_TYPE
FUNCTION G : AT3
VAR_INPUT k : INT; END_VAR
G[0] := k; G[1] := 2 * k; G[2] := 3 * k;
END_FUNCTION
FUNCTION H : ARRAY[1..2, 1..2] OF INT
H[1, 1] := 1; H[2, 2] := 7;
END_FUNCTION
FUNCTION F : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
VAR i : DINT; END_VAR
F := 0;
FOR i := LOWER_BOUND(a, 1) TO UPPER_BOUND(a, 1) DO F := F + a[i]; END_FOR;
END_FUNCTION
FUNCTION F2 : INT
VAR_INPUT a : ARRAY[*, *] OF INT; END_VAR
F2 := a[UPPER_BOUND(a, 1), UPPER_BOUND(a, 2)] * 10 + a[1, 1];
END_FUNCTION
PROGRAM MAIN
VAR R1 : INT; R2 : INT; R3 : INT; R4 : INT; END_VAR
R1 := F(a := G(k := 2));
R2 := F(G(1)) + F(a := G(10));
R3 := F2(a := H());
R4 := F(a := (G(k := 3)));
END_PROGRAM`,
      members("R1", "R2", "R3", "R4"),
    );
    expect(out).toBe("12 66 71 18");
  });

  it("a library FUNCTION's ARRAY result, and a library FUNCTION's or METHOD's ARRAY[*] input", () => {
    const lib = library(
      "lvw",
      `FUNCTION LG : ARRAY[0..2] OF INT
LG[0] := 5; LG[1] := 6; LG[2] := 7;
END_FUNCTION
FUNCTION LF : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
VAR i : DINT; END_VAR
LF := 0;
FOR i := LOWER_BOUND(a, 1) TO UPPER_BOUND(a, 1) DO LF := LF + a[i]; END_FOR;
END_FUNCTION`,
    );
    const out = build(
      `TYPE AT3 : ARRAY[0..2] OF INT; END_TYPE
FUNCTION G : AT3
G[0] := 1; G[1] := 2; G[2] := 3;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD M : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
M := a[UPPER_BOUND(a, 1)];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR R1 : INT; R2 : INT; R3 : INT; R4 : INT; fb : FB; x : ARRAY[0..2] OF INT; END_VAR
R1 := LF(a := G()); R2 := LF(a := LG()); R3 := fb.M(a := LG()) * 10 + fb.M(G());
x := LG(); R4 := x[0] + x[2];
END_PROGRAM`,
      members("R1", "R2", "R3", "R4"),
      [lib],
    );
    expect(out).toBe("6 18 73 12");
  });

  it("a long-date TYPE default reaches ARRAY elements and STRUCT fields converted", () => {
    const out = build(
      `TYPE TD : DATE := LDATE#2020-01-01; END_TYPE
TYPE TT : TOD := LTOD#10:00:00.5; END_TYPE
TYPE TDT : DT := LDT#2020-01-01-00:00:00; END_TYPE
TYPE TD2 : TD; END_TYPE
TYPE ST : STRUCT d : TD; t : TT; x : TDT; END_STRUCT; END_TYPE
PROGRAM MAIN
VAR a : ARRAY[0..2] OF TD; b : ARRAY[0..1] OF TT; c : ARRAY[0..1] OF TDT; s : ST; e : ARRAY[1..2] OF TD2;
 f : ARRAY[0..1] OF ST;
 R1 : UDINT; R2 : UDINT; R3 : UDINT; R4 : UDINT; R5 : UDINT; R6 : UDINT; R7 : UDINT; R8 : UDINT; END_VAR
R1 := DATE_TO_UDINT(a[2]); R2 := TOD_TO_UDINT(b[1]); R3 := DT_TO_UDINT(c[0]);
R4 := DATE_TO_UDINT(s.d); R5 := TOD_TO_UDINT(s.t); R6 := DT_TO_UDINT(s.x);
R7 := DATE_TO_UDINT(e[2]); R8 := TOD_TO_UDINT(f[1].t);
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"),
    );
    expect(out).toBe(
      "1577836800 36000500 1577836800 1577836800 36000500 1577836800 1577836800 36000500",
    );
  });

  it("FUNCTION F : ARRAY[..] OF T: STRING and STRUCT elements, constant bounds, an ARRAY[*] input", () => {
    const out = build(
      `VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
TYPE P : STRUCT x : INT := 5; y : REAL; END_STRUCT; END_TYPE
FUNCTION FS : ARRAY[1..N] OF STRING(10)
VAR_INPUT k : INT; END_VAR
FS[1] := 'ab'; FS[k] := 'xyz';
END_FUNCTION
FUNCTION FP : ARRAY[0..1, 0..1] OF P
FP[1, 1].x := 9;
END_FUNCTION
FUNCTION FV : ARRAY[0..3] OF INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
VAR i : DINT; END_VAR
FOR i := LOWER_BOUND(a, 1) TO UPPER_BOUND(a, 1) DO FV[i] := a[i] * 2; END_FOR;
END_FUNCTION
PROGRAM MAIN
VAR s : ARRAY[1..3] OF STRING(10); q : ARRAY[0..1, 0..1] OF P; v : ARRAY[0..3] OF INT := [1, 2, 3, 4]; w : ARRAY[0..3] OF INT;
 R1 : INT; R2 : INT; R3 : INT; END_VAR
s := FS(k := 3); q := FP(); w := FV(a := v);
R1 := LEN(s[1]) * 10 + LEN(s[3]); R2 := q[1, 1].x * 10 + q[0, 0].x; R3 := w[3];
END_PROGRAM`,
      members("R1", "R2", "R3"),
    );
    expect(out).toBe("23 95 8");
  });

  it("a member written as another member's renamed C++ name keeps its own value", () => {
    const lib = library(
      "lmc",
      `FUNCTION_BLOCK LFB
VAR_INPUT start : INT := 1; END_VAR
VAR_OUTPUT q : INT; END_VAR
METHOD start : INT
start := 40; q := q + 1;
END_METHOD
METHOD LFB : INT
LFB := 50;
END_METHOD
END_FUNCTION_BLOCK`,
    );
    const out = build(
      `FUNCTION_BLOCK D EXTENDS LFB
VAR start_ : INT := 100; lfb_ : INT := 100; END_VAR
METHOD Get : INT
Get := start + start_ + lfb_ * 10 + THIS^.LFB();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK UB
VAR_INPUT start : INT := 1; END_VAR
VAR_OUTPUT q : INT; END_VAR
METHOD start : INT
start := 40; q := q + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK UD EXTENDS UB
VAR start_ : INT := 100; start__ : INT := 1000; END_VAR
METHOD Get : INT
Get := start + start_ + start__;
END_METHOD
END_FUNCTION_BLOCK
TYPE LS2 : STRUCT v : INT := 9; END_STRUCT; END_TYPE
TYPE S : STRUCT ls2 : LS2; ls2_ : INT := 4; END_STRUCT; END_TYPE
PROGRAM MAIN
VAR d : D; u : UD; s : S; R1 : INT; R2 : INT; R3 : INT; R4 : INT; R5 : INT; END_VAR
d(start := 7); R1 := d.Get(); R2 := d.start() + d.q;
u(start := 7); R3 := u.Get(); R4 := u.start() + u.q;
R5 := s.ls2.v * 10 + s.ls2_;
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5"),
      [lib],
    );
    expect(out).toBe("1157 41 1107 41 94");
  });

  it("the renamed member in the debug table and a test file", () => {
    const source = `FUNCTION_BLOCK FB
VAR_INPUT start : INT := 1; END_VAR
VAR_OUTPUT start_ : INT := 100; END_VAR
METHOD start : INT
start := 40;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; R : INT; END_VAR
f(start := 7); R := f.start_;
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION`;
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: BUNDLED,
    });
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("START__");
    const paths = result.debugMap!.leaves.map((l) => l.path);
    expect(paths).toEqual(
      expect.arrayContaining(["INST.F.START", "INST.F.START_"]),
    );
    const dir = fs.mkdtempSync(path.join(tempDir, "dbg-"));
    fs.writeFileSync(path.join(dir, "generated.hpp"), result.headerCode);
    fs.writeFileSync(
      path.join(dir, "generated_debug.cpp"),
      result.debugTableCpp!,
    );
    const runtime = path.resolve(__dirname, "../../src/runtime/include");
    execSync(
      `g++ -std=c++14 -fsyntax-only -I"${runtime}" -I"${dir}" "${path.join(dir, "generated_debug.cpp")}"`,
      { encoding: "utf-8" },
    );
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: source.slice(0, source.indexOf("PROGRAM MAIN")),
      testST: `TEST 'renamed member'
  VAR f : FB; END_VAR
  f(start := 7);
  ASSERT_EQ(f.start_, 100);
  ASSERT_EQ(f.start(), 40);
END_TEST
`,
      tempDirPrefix: "strucpp-s17d-t-",
    });
    expect(stdout).toContain("[PASS] renamed member");
    expect(exitCode).toBe(0);
  });
});
