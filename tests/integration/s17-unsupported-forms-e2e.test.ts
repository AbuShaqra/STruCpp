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
      `g++ -std=c++17 -fsyntax-only -I"${runtime}" -I"${dir}" "${path.join(dir, "generated_debug.cpp")}"`,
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

  const LX = `FUNCTION_BLOCK X
VAR_INPUT start_ : INT := 3; END_VAR
VAR_OUTPUT o : INT; start__ : INT; END_VAR
o := start_ * 2; start__ := start_ + 1;
END_FUNCTION_BLOCK
TYPE LS : STRUCT start_ : INT := 8; start : INT := 9; END_STRUCT; END_TYPE`;
  const LY = `FUNCTION_BLOCK X
VAR_INPUT s3 : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := s3 * 2;
END_FUNCTION_BLOCK`;
  it.each([
    {
      name: "g2: a global and another scope's start_ keep their names",
      lib: undefined,
      vars: ["R1", "R2"],
      expected: "12 350",
      source: `VAR_GLOBAL start__ : INT := 50; END_VAR
FUNCTION_BLOCK B
VAR start : INT := 1; END_VAR
VAR_OUTPUT ob : INT; END_VAR
METHOD Start : INT
Start := 4;
END_METHOD
ob := start;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR start_ : INT := 2; END_VAR
VAR_OUTPUT od : INT; END_VAR
SUPER^();
od := start_;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR R1, R2 : DINT; d : D; start_ : INT := 3; END_VAR
VAR_EXTERNAL start__ : INT; END_VAR
d(); R1 := d.ob * 10 + d.od;
R2 := start_ * 100 + start__;
END_PROGRAM`,
    },
    {
      name: "m3: a FUNCTION local beside a renamed one",
      lib: undefined,
      vars: ["R1"],
      expected: "123",
      source: `TYPE S3 : STRUCT v : INT := 1; END_STRUCT; END_TYPE
FUNCTION F : DINT
VAR a : S3; s3 : INT := 2; s3_ : INT := 3; END_VAR
F := a.v * 100 + s3 * 10 + s3_;
END_FUNCTION
PROGRAM MAIN
VAR R1 : DINT; END_VAR
R1 := F();
END_PROGRAM`,
    },
    {
      name: "m4: a METHOD local beside a renamed member, unaffected by another block",
      lib: undefined,
      vars: ["R1", "R2", "R3"],
      expected: "15 12 1",
      source: `FUNCTION_BLOCK C
VAR run : INT := 1; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Run : INT
Run := 9;
END_METHOD
METHOD M : INT
VAR run_ : INT := 5; END_VAR
M := run * 10 + run_;
END_METHOD
o := run;
END_FUNCTION_BLOCK
FUNCTION_BLOCK C2
VAR run : INT := 1; run_ : INT := 2; END_VAR
METHOD Run : INT
Run := 9;
END_METHOD
METHOD M : INT
M := run * 10 + run_;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR R1, R2, R3 : DINT; c : C; c2 : C2; END_VAR
R1 := c.M();
R2 := c2.M();
c(); R3 := c.o;
END_PROGRAM`,
    },
    {
      name: "m5: a METHOD local beside a renamed member",
      lib: undefined,
      vars: ["R1", "R2", "R3"],
      expected: "15 0 1",
      source: `FUNCTION_BLOCK C
VAR run : INT := 1; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Run : INT
Run := 9;
END_METHOD
METHOD M : INT
VAR run_ : INT := 5; END_VAR
M := run * 10 + run_;
END_METHOD
o := run;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR R1, R2, R3 : DINT; c : C; END_VAR
R1 := c.M();

c(); R3 := c.o;
END_PROGRAM`,
    },
    {
      name: "m7: a library FB input start_, a library STRUCT field start_, a derived STRUCT",
      lib: LX,
      vars: ["R1", "R2", "R3", "R4", "R5"],
      expected: "1408 89 12 891 3",
      source: `FUNCTION_BLOCK FB
VAR start : INT := 1; start_ : INT := 2; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Start : INT
Start := 4;
END_METHOD
o := start * 10 + start_;
END_FUNCTION_BLOCK
TYPE MS EXTENDS LX.LS : STRUCT c : INT := 1; END_STRUCT; END_TYPE
PROGRAM MAIN
VAR R1, R2, R3, R4, R5 : DINT; x : LX.X; s : LX.LS; f : FB; m : MS; END_VAR
x(start_ := 7); R1 := x.o * 100 + x.start__;
R2 := s.start_ * 10 + s.start;
f(); R3 := f.o;
R4 := m.start_ * 100 + m.start * 10 + m.c;
m.start_ := 3; R5 := m.start_;
END_PROGRAM`,
    },
    {
      name: "m8: a library FB input start_ beside an output start__",
      lib: LX,
      vars: ["R1", "R2", "R3"],
      expected: "1408 12 0",
      source: `FUNCTION_BLOCK B
VAR start : INT := 1; END_VAR
VAR_OUTPUT ob : INT; END_VAR
METHOD Start : INT
Start := 4;
END_METHOD
ob := start;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR start_ : INT := 2; END_VAR
VAR_OUTPUT od : INT; END_VAR
SUPER^();
od := start_;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR R1, R2, R3 : DINT; x : LX.X; d : D; END_VAR
x(start_ := 7); R1 := x.o * 100 + x.start__;
d(); R2 := d.ob * 10 + d.od;
END_PROGRAM`,
    },
    {
      name: "m9: a library FB input named like a type a consumer scope shadows",
      lib: LY,
      vars: ["R1", "R2"],
      expected: "14 12",
      source: `TYPE S3 : STRUCT v : INT := 1; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR a : S3; s3 : INT := 2; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := a.v * 10 + s3;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR R1, R2 : DINT; x : LY.X; f : FB; END_VAR
x(s3 := 7); R1 := x.o;
f(); R2 := f.o;
END_PROGRAM`,
    },
  ])(
    "renamed only in the scope of the collision: $name",
    ({ lib, vars, expected, source }) => {
      const libs =
        lib === undefined ? [] : [library(lib === LX ? "lx" : "ly", lib)];
      expect(build(source, members(...vars), libs)).toBe(expected);
    },
  );

  it("a library STRUCT base holding TIME, LTIME, DATE, an enumeration, arrays, STRINGs, a TON: each field at the library's default", () => {
    const lib = library(
      "lqa",
      `TYPE LE : (RED, GREEN := 5, BLUE); END_TYPE
TYPE LB : STRUCT z : DINT := 11; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT LN : INT := 3; END_VAR
TYPE LS : STRUCT
  a : INT := 3; t : TIME := T#2s; lt : LTIME := LTIME#3ms; r : LREAL := 1.5; d : DATE := D#1970-01-03;
  e : LE := GREEN; arr : ARRAY[0..1] OF LB; s : STRING := 'ab'; s3 : STRING(LN) := 'abcd';
  ar2 : ARRAY[0..LN] OF INT := [1, 2, 3, 4]; tn : TON; x : BYTE := 16#7F; w : WSTRING := "w";
END_STRUCT; END_TYPE`,
    );
    const out = build(
      `TYPE MS EXTENDS LS : STRUCT c : INT := 7; END_STRUCT; END_TYPE
VAR_GLOBAL gm : MS; END_VAR
FUNCTION_BLOCK FB
VAR_OUTPUT o : DINT; END_VAR
VAR m : MS; END_VAR
o := TIME_TO_DINT(m.t) + m.c;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR R1, R2, R3, R4, R5, R6, R7 : DINT; m : MS; l : LS; f : FB; END_VAR
VAR_EXTERNAL gm : MS; END_VAR
R1 := TIME_TO_DINT(m.t) + m.a;
R2 := LTIME_TO_DINT(m.lt) - LTIME_TO_DINT(l.lt) + LREAL_TO_DINT(m.r * 2.0);
R3 := DATE_TO_DINT(m.d) + SEL(m.e = GREEN, 0, 50);
R4 := m.arr[1].z * 100 + LEN(m.s) * 10 + LEN(m.s3);
R5 := m.ar2[3] * 1000 + BYTE_TO_DINT(m.x) + LEN(m.w) * 10000;
m.tn(IN := TRUE, PT := T#1h); l.tn(IN := TRUE, PT := T#1h); R6 := SEL(m.tn.Q = l.tn.Q, 0, 1);
f(); R7 := f.o + gm.a * 100000;
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5", "R6", "R7"),
      [lib],
    );
    expect(out).toBe("2003 3 172850 1123 14127 1 302007");
  });

  it("a viewed result is evaluated in ST order with the other arguments", () => {
    const out = build(
      `TYPE AT3 : ARRAY[0..2] OF INT; END_TYPE
VAR_GLOBAL gv : INT := 1; END_VAR
FUNCTION G : AT3
VAR_INPUT k : INT; END_VAR
VAR_EXTERNAL gv : INT; END_VAR
gv := gv * 10; G[0] := k; G[1] := gv; G[2] := 0;
END_FUNCTION
FUNCTION S3 : INT
VAR_INPUT a : ARRAY[*] OF INT; k : INT; END_VAR
S3 := a[0] * 1000 + a[1] * 10 + k;
END_FUNCTION
FUNCTION S3B : INT
VAR_INPUT k : INT; a : ARRAY[*] OF INT; END_VAR
S3B := a[0] * 1000 + a[1] * 10 + k;
END_FUNCTION
PROGRAM MAIN
VAR R1, R2, R3, R4 : INT; END_VAR
VAR_EXTERNAL gv : INT; END_VAR
R1 := S3(G(1), gv);
gv := 1; R2 := S3B(gv, G(1));
gv := 1; R3 := S3(k := gv, a := G(2));
gv := 1; R4 := S3(a := (G(3)), k := gv + 1);
END_PROGRAM`,
      members("R1", "R2", "R3", "R4"),
    );
    expect(out).toBe("1110 1101 2101 3111");
  });

  it("ARRAY results of enumerations, STRUCTs and an alias viewed by an ARRAY[*] of that element", () => {
    const out = build(
      `TYPE MI : INT; END_TYPE
TYPE PT : STRUCT x : INT; y : INT; END_STRUCT; END_TYPE
TYPE E : (A1, B1, C1); END_TYPE
TYPE AMI : ARRAY[0..1] OF MI; END_TYPE
TYPE APT : ARRAY[0..1] OF PT; END_TYPE
TYPE AE : ARRAY[0..1] OF E; END_TYPE
FUNCTION GA : AMI
GA[0] := 4; GA[1] := 5;
END_FUNCTION
FUNCTION GP : APT
GP[0].x := 1; GP[1].y := 2;
END_FUNCTION
FUNCTION GE : AE
GE[0] := B1; GE[1] := C1;
END_FUNCTION
FUNCTION SP : DINT
VAR_INPUT a : ARRAY[*] OF PT; END_VAR
SP := a[0].x * 10 + a[1].y;
END_FUNCTION
FUNCTION SE : DINT
VAR_INPUT a : ARRAY[*] OF E; END_VAR
SE := SEL(a[1] = C1, 0, 1);
END_FUNCTION
FUNCTION SM : DINT
VAR_INPUT a : ARRAY[*] OF MI; END_VAR
SM := a[0];
END_FUNCTION
PROGRAM MAIN
VAR R1, R2, R3 : DINT; END_VAR
R1 := SE(GE());
R2 := SP(GP());
R3 := SM(GA());
END_PROGRAM`,
      members("R1", "R2", "R3"),
    );
    expect(out).toBe("1 12 4");
  });

  it("a METHOD or FUNCTION parameter written as a renamed member's or local's name: named, positional, through an interface and a derived block", () => {
    const out = build(
      `TYPE S3 : STRUCT v : INT := 1; END_STRUCT; END_TYPE
INTERFACE I
METHOD MA : INT
VAR_INPUT start__ : INT; k : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK A IMPLEMENTS I
VAR start : INT := 1; start_ : INT := 2; END_VAR
METHOD Start : INT
Start := 4;
END_METHOD
METHOD MA : INT
VAR_INPUT start__ : INT; k : INT; END_VAR
MA := start_ * 100 + start__ + k * 1000;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
END_FUNCTION_BLOCK
FUNCTION_BLOCK P
VAR start : INT := 1; END_VAR
METHOD Start : INT
Start := 4;
END_METHOD
METHOD MP : INT
VAR_INPUT start_ : INT; END_VAR
MP := start * 100 + start_;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : DINT
VAR_INPUT s3_ : INT; END_VAR
VAR a : S3; s3 : INT := 2; END_VAR
F := a.v * 100 + s3 * 10 + s3_;
END_FUNCTION
PROGRAM MAIN
VAR R1, R2, R3, R4, R5, R6, R7 : DINT; a : A; b : B; i : I; p : P; END_VAR
R1 := a.MA(start__ := 7, k := 0);
R2 := a.MA(8, 1);
i := a; R3 := i.MA(k := 2, start__ := 9);
R4 := i.MA(3, 0);
R5 := F(s3_ := 5) * 10 + F(6);
i := b; R6 := i.MA(start__ := 1, k := 0) + b.MA(2, 0);
R7 := p.MP(start_ := 7);
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5", "R6", "R7"),
    );
    expect(out).toBe("207 1208 2209 203 1376 403 107");
  });
});
