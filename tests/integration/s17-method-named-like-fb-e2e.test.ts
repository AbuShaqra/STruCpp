// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a METHOD a block declares under its own name is renamed in C++
 * (`FB_X_`) along its slot: its own block, a derived override and SUPER^
 * call, interfaces and their implementers, a test file, and a library block
 * consumed by name and through its namespace. A METHOD a block only inherits
 * under its name is called through its base; programs that built before keep
 * their values. An archive without the recorded C++ name behaves as before.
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
const FEATURES = ["+self_caret", "+library_namespaces"];

function library(
  name: string,
  source: string,
  stNamespace?: string,
): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    ...(stNamespace !== undefined ? { stNamespace } : {}),
    dependencies: [...BUNDLED],
    features: FEATURES,
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

const PROGRAM_MAIN = (print: string): string => `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${print} << std::endl;
    return 0;
}
`;

const V5 = `p.V[0] << " " << p.V[1] << " " << p.V[2] << " " << p.V[3] << " " << p.V[4]`;

const LIB = `INTERFACE I_L
METHOD FB_L : INT
VAR_INPUT k : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_L IMPLEMENTS I_L
VAR_OUTPUT o : INT; END_VAR
METHOD FB_L : INT
VAR_INPUT k : INT; END_VAR
  FB_L := 10 + k;
END_METHOD
o := FB_L(1);
END_FUNCTION_BLOCK
`;

// Forms that ran on development keep their values; the others build (review probes)
const KEPT: Array<{
  name: string;
  expected: string;
  libs: Array<[string, string]>;
  source: string;
}> = [
  {
    name: "p01_inh_unused",
    expected: "7",
    libs: [],
    source:
      "FUNCTION_BLOCK FB_Z\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; z : FB_Z; r : INT; END_VAR\nr := z.FB_Y();\nEND_PROGRAM\n",
  },
  {
    name: "p02_collide_var",
    expected: "706",
    libs: [],
    source:
      "FUNCTION_BLOCK FB_Z\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Q\nVAR FB_Y_ : INT := 5; END_VAR\nMETHOD FB_Y : INT\n  FB_Y := FB_Y_ + 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; z : FB_Z; q : FB_Q; r : INT; END_VAR\nr := z.FB_Y() * 100 + q.FB_Y();\nEND_PROGRAM\n",
  },
  {
    name: "p03_collide_method",
    expected: "703",
    libs: [],
    source:
      "FUNCTION_BLOCK FB_Z\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nMETHOD FB_Y_ : INT\n  FB_Y_ := 3;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; z : FB_Z; r : INT; END_VAR\nr := z.FB_Y() * 100 + z.FB_Y_();\nEND_PROGRAM\n",
  },
  {
    name: "p04_collide_type",
    expected: "704",
    libs: [],
    source:
      "TYPE FB_Y_ : STRUCT a : INT; END_STRUCT END_TYPE\nFUNCTION_BLOCK FB_Z\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nMETHOD Use : INT\nVAR s : FB_Y_; END_VAR\n  s.a := 4; Use := s.a;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; z : FB_Z; r : INT; END_VAR\nr := z.FB_Y() * 100 + z.Use();\nEND_PROGRAM\n",
  },
  {
    name: "p05_collide_func",
    expected: "703",
    libs: [],
    source:
      "FUNCTION FB_Y_ : INT\n  FB_Y_ := 3;\nEND_FUNCTION\nFUNCTION_BLOCK FB_Z\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nMETHOD Use : INT\n  Use := FB_Y_();\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; z : FB_Z; r : INT; END_VAR\nr := z.FB_Y() * 100 + z.Use();\nEND_PROGRAM\n",
  },
  {
    name: "p06_collide_fb",
    expected: "706",
    libs: [],
    source:
      "FUNCTION_BLOCK FB_Y_\nVAR_OUTPUT o : INT := 3; END_VAR\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Z\nVAR k : FB_Y_; END_VAR\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nMETHOD Use : INT\nVAR t : FB_Y_; END_VAR\n  t(); Use := t.o + k.o;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; z : FB_Z; r : INT; END_VAR\nr := z.FB_Y() * 100 + z.Use();\nEND_PROGRAM\n",
  },
  {
    name: "p07_collide_enum",
    expected: "703",
    libs: [],
    source:
      "TYPE E : (FB_Y_, Other) := FB_Y_; END_TYPE\nFUNCTION_BLOCK FB_Z\nVAR e : E := Other; END_VAR\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nMETHOD Use : INT\n  IF e = Other THEN Use := 2; END_IF\n  e := FB_Y_;\n  IF e = FB_Y_ THEN Use := Use + 1; END_IF\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; z : FB_Z; r : INT; END_VAR\nr := z.FB_Y() * 100 + z.Use();\nEND_PROGRAM\n",
  },
  {
    name: "p08_runtime_name",
    expected: "72",
    libs: [],
    source:
      "FUNCTION_BLOCK LIMIT\nMETHOD LIMIT : INT\n  LIMIT := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK B\nMETHOD LIMIT : INT\n  LIMIT := 2;\nEND_METHOD\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR l : LIMIT; b : B; r : INT; END_VAR\nr := l.LIMIT() * 10 + b.LIMIT();\nEND_PROGRAM\n",
  },
  {
    name: "p09_case",
    expected: "7",
    libs: [],
    source:
      "FUNCTION_BLOCK Fb_X\nMETHOD FB_X : INT\n  FB_X := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR f : Fb_X; r : INT; END_VAR\nr := f.fb_x();\nEND_PROGRAM\n",
  },
  {
    name: "p11_inh_called",
    expected: "7",
    libs: [],
    source:
      "FUNCTION_BLOCK FB_Z\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; r : INT; END_VAR\nr := y.FB_Y();\nEND_PROGRAM\n",
  },
  {
    name: "p12_inh_unused_itf",
    expected: "71",
    libs: [],
    source:
      "INTERFACE I_A\nMETHOD FB_Y : INT\nEND_METHOD\nEND_INTERFACE\nFUNCTION_BLOCK FB_Z IMPLEMENTS I_A\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nVAR_OUTPUT o : INT; END_VAR\no := 1;\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; z : FB_Z; i : I_A; r : INT; END_VAR\ni := y;\ny();\nr := i.FB_Y() * 10 + y.o;\nEND_PROGRAM\n",
  },
  {
    name: "p13_global_var",
    expected: "703",
    libs: [],
    source:
      "VAR_GLOBAL FB_Y_ : INT := 3; END_VAR\nFUNCTION_BLOCK FB_Z\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nMETHOD Use : INT\n  Use := FB_Y_;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; z : FB_Z; R : INT; END_VAR\nR := z.FB_Y() * 100 + z.Use();\nEND_PROGRAM\n",
  },
  {
    name: "p21_err2",
    expected: "75",
    libs: [
      [
        "FUNCTION_BLOCK FB_Z\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
        "L21",
      ],
    ],
    source:
      "FUNCTION_BLOCK FB_Y EXTENDS L21.FB_Z\nVAR_OUTPUT o : INT; END_VAR\no := 5;\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; z : L21.FB_Z; R : INT; END_VAR\ny();\nR := z.FB_Y() * 10 + y.o;\nEND_PROGRAM\n",
  },
  {
    name: "p22_err1",
    expected: "75",
    libs: [
      ["INTERFACE I_L\nMETHOD FB_Y : INT\nEND_METHOD\nEND_INTERFACE\n", "L22"],
    ],
    source:
      "FUNCTION_BLOCK FB_Z IMPLEMENTS L22.I_L\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nVAR_OUTPUT o : INT; END_VAR\no := 5;\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR y : FB_Y; i : L22.I_L; R : INT; END_VAR\ny(); i := y;\nR := i.FB_Y() * 10 + y.o;\nEND_PROGRAM\n",
  },
  {
    name: "p23_err3",
    expected: "71",
    libs: [
      ["INTERFACE I_L\nMETHOD FB_Y : INT\nEND_METHOD\nEND_INTERFACE\n", "L22"],
    ],
    source:
      "INTERFACE J\nMETHOD FB_Y : INT\nEND_METHOD\nEND_INTERFACE\nFUNCTION_BLOCK B\nMETHOD FB_Y : INT\n  FB_Y := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS B\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK C IMPLEMENTS J, L22.I_L\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR c : C; j : J; b : B; R : INT; END_VAR\nj := c;\nR := j.FB_Y() * 10 + b.FB_Y();\nEND_PROGRAM\n",
  },
  {
    name: "p41_twolib",
    expected: "52",
    libs: [
      [
        "FUNCTION_BLOCK FB_Z\nMETHOD FB_Y : INT\n  FB_Y := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Y EXTENDS FB_Z\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK C\nMETHOD FB_Y : INT\n  FB_Y := 2;\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
        "L40",
      ],
      ["INTERFACE I_B\nMETHOD FB_Y : INT\nEND_METHOD\nEND_INTERFACE\n", "L41"],
    ],
    source:
      "FUNCTION_BLOCK E EXTENDS L40.C IMPLEMENTS L41.I_B\nMETHOD FB_Y : INT\n  FB_Y := 5;\nEND_METHOD\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR e : E; i : L41.I_B; c : L40.C; R : INT; END_VAR\ni := e;\nR := i.FB_Y() * 10 + c.FB_Y();\nEND_PROGRAM\n",
  },
  {
    name: "p50_own_collide",
    expected: "73",
    libs: [],
    source:
      "FUNCTION FB_X_ : INT\n  FB_X_ := 3;\nEND_FUNCTION\nFUNCTION_BLOCK FB_X\nMETHOD FB_X : INT\n  FB_X := 7;\nEND_METHOD\nMETHOD Use : INT\n  Use := FB_X_();\nEND_METHOD\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR x : FB_X; R : INT; END_VAR\nR := x.FB_X() * 10 + x.Use();\nEND_PROGRAM\n",
  },
  {
    name: "n13_runtime_libslot",
    expected: "77",
    libs: [
      [
        "INTERFACE I_L\nMETHOD LIMIT : INT\nEND_METHOD\nEND_INTERFACE\nFUNCTION_BLOCK FB_P\nMETHOD LIMIT : INT\n  LIMIT := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
        "L13",
      ],
    ],
    source:
      "FUNCTION_BLOCK LIMIT IMPLEMENTS L13.I_L\nMETHOD LIMIT : INT\n  LIMIT := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR l : LIMIT; i : L13.I_L; R : INT; END_VAR\ni := l;\nR := i.LIMIT() * 10 + l.LIMIT();\nEND_PROGRAM\n",
  },
  {
    name: "n14_runtime_libext",
    expected: "17",
    libs: [
      [
        "INTERFACE I_L\nMETHOD LIMIT : INT\nEND_METHOD\nEND_INTERFACE\nFUNCTION_BLOCK FB_P\nMETHOD LIMIT : INT\n  LIMIT := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
        "L13",
      ],
    ],
    source:
      "FUNCTION_BLOCK LIMIT EXTENDS L13.FB_P\nMETHOD LIMIT : INT\n  LIMIT := 7;\nEND_METHOD\nEND_FUNCTION_BLOCK\nPROGRAM MAIN\nVAR l : LIMIT; p : L13.FB_P; R : INT; END_VAR\nR := p.LIMIT() * 10 + l.LIMIT();\nEND_PROGRAM\n",
  },
];

describe.skipIf(!hasGpp)("a METHOD named like its block — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s17m-"));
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
      testName: `s17m_${++n}`,
      mainCode,
    });
  };

  it.each(KEPT)("$name", ({ expected, libs, source }) => {
    const archives = libs.map(([text, ns]) =>
      library(ns.toLowerCase(), text, ns),
    );
    expect(build(source, PROGRAM_MAIN("p.R"), archives)).toBe(expected);
  });

  it("its own block: called unqualified, through THIS^, on an instance and recursively", () => {
    const out = build(
      `FUNCTION_BLOCK FB_X
VAR_OUTPUT o : INT; END_VAR
METHOD FB_X : INT
VAR_INPUT k : INT; END_VAR
  IF k > 3 THEN FB_X := FB_X(k := k - 1) + 1; ELSE FB_X := 10 + k; END_IF
END_METHOD
o := THIS^.FB_X(k := 1) + FB_X(2);
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..4] OF DINT; f : FB_X; END_VAR
f();
V[0] := f.o; V[1] := f.FB_X(k := 5); V[2] := f.FB_X(3);
END_PROGRAM`,
      PROGRAM_MAIN(V5),
    );
    expect(out).toBe("23 15 13 0 0");
  });

  it("a derived override with SUPER^, an interface and another implementer", () => {
    const out = build(
      `INTERFACE I_X
METHOD FB_X : INT
VAR_INPUT k : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_X IMPLEMENTS I_X
VAR_OUTPUT o : INT; END_VAR
METHOD FB_X : INT
VAR_INPUT k : INT; END_VAR
  FB_X := 10 + k;
END_METHOD
o := THIS^.FB_X(k := 1);
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Y EXTENDS FB_X
METHOD FB_X : INT
VAR_INPUT k : INT; END_VAR
  FB_X := SUPER^.FB_X(k := k) * 100;
END_METHOD
SUPER^();
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Z IMPLEMENTS I_X
METHOD FB_X : INT
VAR_INPUT k : INT; END_VAR
  FB_X := 7 * k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..4] OF DINT; x : FB_X; y : FB_Y; z : FB_Z; i : I_X; END_VAR
x(); y();
V[0] := x.o; V[1] := y.o;
i := y; V[2] := i.FB_X(k := 2);
i := z; V[3] := i.FB_X(3);
V[4] := y.FB_X(1) + x.FB_X(k := 0);
END_PROGRAM`,
      PROGRAM_MAIN(V5),
    );
    expect(out).toBe("11 1100 1200 21 1110");
  });

  it("an inherited METHOD named like the derived block, an interface named like its METHOD, a base providing an interface METHOD", () => {
    const out = build(
      `INTERFACE I_B
METHOD FB_X : INT END_METHOD
END_INTERFACE
INTERFACE I_X EXTENDS I_B
METHOD I_X : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_B
METHOD FB_X : INT
  FB_X := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_X EXTENDS FB_B IMPLEMENTS I_X
METHOD I_X : INT
  I_X := FB_X() + 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..4] OF DINT; x : FB_X; i : I_X; ib : I_B; END_VAR
i := x; ib := x;
V[0] := i.I_X(); V[1] := i.FB_X(); V[2] := ib.FB_X();
V[3] := x.FB_X() + x.I_X();
END_PROGRAM`,
      PROGRAM_MAIN(V5),
    );
    expect(out).toBe("6 5 5 11 0");
  });

  it("the C++ name only: the debug table names the METHOD's instance variable as written", () => {
    const source = `FUNCTION_BLOCK FB_X
VAR_OUTPUT o : INT; END_VAR
METHOD FB_X : INT
VAR_INST n : INT; END_VAR
  n := n + 1;
  FB_X := n;
END_METHOD
o := FB_X();
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..4] OF DINT; f : FB_X; END_VAR
f(); f();
V[0] := f.o; V[1] := f.FB_X();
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
    expect(result.headerCode).toContain("FB_X_(");
    const paths = result.debugMap!.leaves.map((l) => l.path);
    expect(paths.filter((p) => p.startsWith("INST.F."))).toEqual(
      expect.arrayContaining(["INST.F.O"]),
    );
    expect(paths.some((p) => p.includes("FB_X_"))).toBe(false);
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
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s17m_${++n}`,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Configuration_C cfg;
    cfg.INST.run();
    auto& p = cfg.INST;
    std::cout << ${V5} << std::endl;
    return 0;
}
`,
    });
    expect(out).toBe("2 3 0 0 0");
  });

  it("a test file calls the renamed METHOD", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `FUNCTION_BLOCK FB_X
METHOD FB_X : INT
VAR_INPUT k : INT; END_VAR
  FB_X := k * 2;
END_METHOD
END_FUNCTION_BLOCK
`,
      testST: `TEST 'renamed method'
  VAR f : FB_X; END_VAR
  ASSERT_EQ(f.FB_X(k := 4), 8);
END_TEST
`,
      tempDirPrefix: "strucpp-s17m-t-",
    });
    expect(stdout).toContain("[PASS] renamed method");
    expect(exitCode).toBe(0);
  });

  it("a library block's METHOD keeps its recorded C++ name in consumers, by name and through the namespace", () => {
    const lib = library("libm", LIB, "LA");
    const fb = lib.manifest.functionBlocks.find((f) => f.name === "FB_L");
    expect(fb?.methods?.[0]?.cppName).toBe("FB_L_");
    expect(lib.manifest.interfaces?.[0]?.methods[0]?.cppName).toBe("FB_L_");
    const out = build(
      `FUNCTION_BLOCK FB_Q EXTENDS LA.FB_L
METHOD FB_L : INT
VAR_INPUT k : INT; END_VAR
  FB_L := SUPER^.FB_L(k := k) * 100;
END_METHOD
SUPER^();
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_R IMPLEMENTS LA.I_L
METHOD FB_L : INT
VAR_INPUT k : INT; END_VAR
  FB_L := 3 * k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..4] OF DINT; l : LA.FB_L; l2 : FB_L; q : FB_Q; r : FB_R; i : LA.I_L; END_VAR
l(); q();
V[0] := l.o; V[1] := q.o; V[2] := l.FB_L(5) + l2.FB_L(k := 1);
i := q; V[3] := i.FB_L(1);
i := r; V[4] := i.FB_L(k := 4);
END_PROGRAM`,
      PROGRAM_MAIN(V5),
      [lib],
    );
    expect(out).toBe("11 1100 26 1100 12");
  });

  it("an archive without recorded METHOD names: its METHODs keep their names beside a renamed one", () => {
    const lib = library(
      "libold",
      `FUNCTION_BLOCK FB_P
METHOD FB_X : INT
  FB_X := 4;
END_METHOD
END_FUNCTION_BLOCK
`,
    );
    for (const fb of lib.manifest.functionBlocks) {
      for (const m of fb.methods ?? []) delete m.cppName;
    }
    const out = build(
      `FUNCTION_BLOCK FB_X
METHOD FB_X : INT
  FB_X := 6;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_S EXTENDS FB_P
METHOD FB_X : INT
  FB_X := SUPER^.FB_X() + 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..4] OF DINT; p : FB_P; x : FB_X; s : FB_S; END_VAR
V[0] := p.FB_X(); V[1] := x.FB_X(); V[2] := s.FB_X();
END_PROGRAM`,
      PROGRAM_MAIN(V5),
      [lib],
    );
    expect(out).toBe("4 6 5 0 0");
  });
});
