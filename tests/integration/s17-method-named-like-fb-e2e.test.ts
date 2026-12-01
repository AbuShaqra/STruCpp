// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a METHOD named like a block or interface that has it is renamed in
 * C++ (`FB_X_`) along its chain: its own block, a derived override and
 * SUPER^ call, interfaces and their implementers, a test file, and a library
 * block consumed by name and through its namespace. An archive without the
 * recorded C++ name behaves as before.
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
