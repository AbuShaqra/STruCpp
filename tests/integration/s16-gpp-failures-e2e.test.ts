// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: programs that passed the check and then failed g++ build and run with
 * their values: members named like a METHOD of their FB (own, inherited,
 * through a library), a VAR_EXTERNAL named like one, a property of a
 * VAR_GLOBAL CONSTANT FB, SUPER^() with arguments, `(r) = (q)` on references,
 * `p := THIS`, a property's value read further, FB calls through a TYPE
 * alias, ARRAY OF and aliases of library FBs, subranges bounded by constants,
 * libraries registered out of dependency order and a CONFIGURATION global of
 * a STRUCT holding a library STRUCT that holds an FB.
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

function library(
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    dependencies: [...BUNDLED, ...dependencies],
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

const CONFIG_MAIN = (print: string): string => `
#include <iostream>
int main() {
    static strucpp::Configuration_C cfg;
    cfg.INST.run();
    auto& p = cfg.INST;
    std::cout << ${print} << std::endl;
    return 0;
}
`;

const V4 = `p.V[0] << " " << p.V[1] << " " << p.V[2] << " " << p.V[3]`;

describe.skipIf(!hasGpp)("pass the check, then fail g++ — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16b-"));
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
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s16b_${++n}`,
      mainCode,
    });
  };

  it("a variable named like a METHOD of its own FB, read, given and called", () => {
    const out = build(
      `FUNCTION_BLOCK FB
VAR_INPUT Twice : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR Get : INT := 4; END_VAR
METHOD Get : INT
  Get := 10;
END_METHOD
METHOD Twice : INT
  Twice := 2;
END_METHOD
o := Get + THIS.Get() + Twice * 100 + THIS.Twice();
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; f : FB; END_VAR
f(Twice := 3);
V[0] := f.o; V[1] := f.Get(); V[2] := f.Twice();
END_PROGRAM`,
      PROGRAM_MAIN(V4),
    );
    expect(out).toBe("316 10 2 0");
  });

  it("a variable named like an inherited METHOD, and the base read from the derived body", () => {
    const out = build(
      `INTERFACE I
METHOD Peek : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK A IMPLEMENTS I
VAR_OUTPUT Peek : INT := 4; END_VAR
METHOD Get : INT
  Get := 10;
END_METHOD
METHOD Peek : INT
  Peek := 20;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
VAR_OUTPUT o : INT; END_VAR
VAR Get : INT := 5; END_VAR
o := Get + Peek + THIS.Get();
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; f : B; END_VAR
f();
V[0] := f.o; V[1] := f.Get(); V[2] := f.Peek; V[3] := f.Peek();
END_PROGRAM`,
      PROGRAM_MAIN(V4),
    );
    expect(out).toBe("19 10 4 20");
  });

  it("a VAR_EXTERNAL named like a METHOD reads the global", () => {
    const out = build(
      `VAR_GLOBAL Get : INT := 7; END_VAR
FUNCTION_BLOCK FB
VAR_EXTERNAL Get : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Get : INT
  Get := 10;
END_METHOD
o := Get + THIS.Get();
Get := Get + 1;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; f : FB; END_VAR
f(); f();
V[0] := f.o; V[1] := f.Get();
END_PROGRAM`,
      PROGRAM_MAIN(V4),
    );
    expect(out).toBe("18 10 0 0");
  });

  it("a library FB member named like its METHOD is reached by its ST name", () => {
    const lib = library(
      "s16b-renamed",
      `FUNCTION_BLOCK LG
VAR_INPUT Step : INT := 1; END_VAR
VAR_OUTPUT Get : INT; END_VAR
METHOD Step : INT
  Step := Get * 10;
END_METHOD
Get := Get + Step;
END_FUNCTION_BLOCK`,
    );
    const out = build(
      `PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; f : LG; END_VAR
f(Step := 2); f();
V[0] := f.Get; V[1] := f.Step();
END_PROGRAM`,
      PROGRAM_MAIN(V4),
      [lib],
    );
    expect(out).toBe("4 40 0 0");
  });

  it("a property of a VAR_GLOBAL CONSTANT FB", () => {
    const out = build(
      `FUNCTION_BLOCK CH
VAR k : INT := 3; END_VAR
PROPERTY PI : INT
GET
  PI := k * 2;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT GCH : CH; END_VAR
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; END_VAR
V[0] := GCH.PI;
END_PROGRAM`,
      PROGRAM_MAIN(V4),
    );
    expect(out).toBe("6 0 0 0");
  });

  it("SUPER^() with inputs and outputs, of a user, a library and a bundled base", () => {
    const lib = library(
      "s16b-base",
      `FUNCTION_BLOCK LB
VAR_INPUT IN : BOOL; PT : INT; END_VAR
VAR_OUTPUT ET : INT; END_VAR
IF IN THEN ET := ET + PT; END_IF
END_FUNCTION_BLOCK`,
    );
    const out = build(
      `FUNCTION_BLOCK UB
VAR_INPUT IN : BOOL; PT : INT; END_VAR
VAR_OUTPUT ET : INT; END_VAR
IF IN THEN ET := ET + PT; END_IF
END_FUNCTION_BLOCK
FUNCTION_BLOCK DU EXTENDS UB
VAR_INPUT X : INT; END_VAR
VAR_OUTPUT seen : INT; END_VAR
SUPER^(IN := IN, PT := PT + X, ET => seen);
END_FUNCTION_BLOCK
FUNCTION_BLOCK DL EXTENDS LB
VAR_INPUT X : INT; END_VAR
SUPER^(IN := TRUE, PT := X * 2);
END_FUNCTION_BLOCK
FUNCTION_BLOCK DT2 EXTENDS TON
SUPER^(IN := IN, PT := PT);
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; u : DU; l : DL; t : DT2; r : TON; END_VAR
u(IN := TRUE, PT := 2, X := 1); u(IN := TRUE, PT := 2, X := 1);
l(X := 3);
t(IN := TRUE, PT := T#1h); r(IN := TRUE, PT := T#1h);
V[0] := u.ET; V[1] := u.seen; V[2] := l.ET;
V[3] := BOOL_TO_DINT(t.Q = r.Q) + 10 * BOOL_TO_DINT(t.ET = r.ET);
END_PROGRAM`,
      PROGRAM_MAIN(V4),
      [lib],
    );
    expect(out).toBe("6 6 6 11");
  });

  it("(r) = (q) compares the references, p := THIS and RD(THIS) take the address", () => {
    const out = build(
      `TYPE S : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT o : INT; END_VAR
VAR p : POINTER TO FB; k : INT := 3; END_VAR
p := THIS;
o := p^.k + RD(THIS) * 10;
END_FUNCTION_BLOCK
FUNCTION RD : INT
VAR_INPUT p : POINTER TO FB; END_VAR
RD := p^.k + 1;
END_FUNCTION
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; s1 : S := (a := 1, b := 2); s2 : S := (a := 1, b := 2);
  r : REF_TO S; q : REF_TO S; f : FB; END_VAR
r := REF(s1); q := REF(s2);
V[0] := BOOL_TO_DINT((r) = (q)) + 10 * BOOL_TO_DINT((r^) = (q^));
q := r;
V[1] := BOOL_TO_DINT((r) = (q));
f(); V[2] := f.o;
END_PROGRAM`,
      PROGRAM_MAIN(V4),
    );
    expect(out).toBe("10 1 43 0");
  });

  it("a property's value read further, in its own FB, a derived FB and outside", () => {
    const out = build(
      `TYPE ST : STRUCT x : INT; y : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK PB
VAR_OUTPUT q : INT; END_VAR
VAR k : ST := (x := 4, y := 9); END_VAR
PROPERTY pp : ST
GET
  pp := k;
END_GET
END_PROPERTY
q := pp.x + THIS.pp.y * 10;
END_FUNCTION_BLOCK
FUNCTION_BLOCK PD EXTENDS PB
VAR_OUTPUT q2 : INT; END_VAR
q2 := pp.y * 2;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; f : PB; g : PD; END_VAR
f(); g();
V[0] := f.q; V[1] := g.q2; V[2] := g.pp.x; V[3] := f.pp.y;
END_PROGRAM`,
      PROGRAM_MAIN(V4),
    );
    expect(out).toBe("94 18 4 9");
  });

  it("FB calls through a TYPE alias, and ARRAY OF and aliases of library blocks", () => {
    const lib = library(
      "s16b-blocks",
      `FUNCTION_BLOCK LSF
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 100;
END_FUNCTION_BLOCK
TYPE LHS : STRUCT f : LSF; n : INT := 2; END_STRUCT END_TYPE`,
    );
    const out = build(
      `FUNCTION_BLOCK UF
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 200;
END_FUNCTION_BLOCK
TYPE AU : UF; END_TYPE
TYPE AL : LSF; END_TYPE
TYPE AA : ARRAY[0..1] OF LSF; END_TYPE
TYPE ALH : LHS; END_TYPE
TYPE US : STRUCT h : LHS; a : AA; END_STRUCT END_TYPE
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; u : AU; b : AL; a : AA; d : ALH; s : US; END_VAR
u(i := 1); b(i := 4); a[1](i := 3); d.f(i := 6); s.a[0](i := 7);
V[0] := u.o; V[1] := b.o + a[1].o * 1000;
V[2] := d.f.o + d.n; V[3] := s.a[0].o + s.h.n;
END_PROGRAM`,
      PROGRAM_MAIN(V4),
      [lib],
    );
    expect(out).toBe("201 103104 108 109");
  });

  it("subranges bounded by a user constant and by a library's own constant", () => {
    const lib = library(
      "s16b-range",
      `VAR_GLOBAL CONSTANT LNN : INT := 5; END_VAR
TYPE LSUB : INT(0..LNN); END_TYPE`,
    );
    const out = build(
      `VAR_GLOBAL CONSTANT N : INT := 6; END_VAR
TYPE SR : INT(-N..N); END_TYPE
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; s : SR := -3; t : INT(0..N + 1) := 7; l : LSUB := 5; END_VAR
V[0] := s; V[1] := t; V[2] := l; V[3] := LNN;
END_PROGRAM`,
      PROGRAM_MAIN(V4),
      [lib],
    );
    expect(out).toBe("-3 7 5 5");
  });

  it("a library registered before the library it builds on", () => {
    const lib0 = library(
      "s16b-lib0",
      `FUNCTION_BLOCK F0
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK`,
    );
    const lib1 = library(
      "s16b-lib1",
      `FUNCTION_BLOCK F1
VAR_OUTPUT o : INT; END_VAR
VAR f : F0; END_VAR
f(i := 6); o := f.o;
END_FUNCTION_BLOCK
TYPE S1 : STRUCT g : F0; END_STRUCT END_TYPE`,
      [lib0],
    );
    const out = build(
      `PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; a : F1; s : S1; END_VAR
a(); s.g(i := 2);
V[0] := a.o; V[1] := s.g.o;
END_PROGRAM`,
      PROGRAM_MAIN(V4),
      [lib1, lib0],
    );
    expect(out).toBe("7 3 0 0");
  });

  it("a CONFIGURATION global of a STRUCT holding a library STRUCT that holds an FB", () => {
    const lib = library(
      "s16b-holder",
      `FUNCTION_BLOCK LSF
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
TYPE LHS : STRUCT f : LSF; n : INT := 2; END_STRUCT END_TYPE`,
    );
    const out = build(
      `TYPE US : STRUCT h : LHS; k : INT := 7; END_STRUCT END_TYPE
FUNCTION_BLOCK UF
VAR_EXTERNAL g : US; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := g.k + g.h.n; g.k := g.k + 1;
END_FUNCTION_BLOCK
CONFIGURATION C
VAR_GLOBAL g : US; y : INT := 4; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; f : UF; END_VAR
VAR_EXTERNAL g : US; y : INT; END_VAR
f(); f();
V[0] := g.k; V[1] := g.h.n; V[2] := f.o; V[3] := y;
END_PROGRAM`,
      CONFIG_MAIN(V4),
      [lib],
    );
    expect(out).toBe("9 2 10 4");
  });

  it("a CONFIGURATION global whose initial value reads a list global holding an FB (pinned)", () => {
    const out = build(
      `FUNCTION_BLOCK FC
VAR_OUTPUT o : INT := 6; END_VAR
VAR k : INT := 5; END_VAR
METHOD M : INT
  M := k * 2;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gf : FC; END_VAR
FUNCTION FN : INT
FN := gf.M() + 3;
END_FUNCTION
CONFIGURATION C
VAR_GLOBAL x : INT := gf.M(); y : INT := FN(); z : INT := gf.o; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; END_VAR
VAR_EXTERNAL x : INT; y : INT; z : INT; END_VAR
V[0] := x; V[1] := y; V[2] := z;
END_PROGRAM`,
      CONFIG_MAIN(V4),
    );
    expect(out).toBe("10 13 6 0");
  });

  it("a test file reaches members named like a METHOD by their ST names", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `FUNCTION_BLOCK FB
VAR_INPUT Twice : INT; END_VAR
VAR_OUTPUT Get : INT; END_VAR
METHOD Get : INT
  Get := 10;
END_METHOD
METHOD Twice : INT
  Twice := 2;
END_METHOD
Get := Twice * 3;
END_FUNCTION_BLOCK
`,
      testST: `TEST 'renamed members'
  VAR f : FB; END_VAR
  f(Twice := 4);
  ASSERT_EQ(f.Get, 12);
  ASSERT_EQ(f.Get(), 10);
  ASSERT_EQ(f.Twice(), 2);
END_TEST
`,
      testFileName: "test_renamed.st",
      tempDirPrefix: "strucpp-s16b-test-",
    });
    expect(stdout).toContain("[PASS] renamed members");
    expect(exitCode).toBe(0);
  });

  it("a METHOD hiding an inherited variable, and renamed members, in the program and its debug table", () => {
    const source = `FUNCTION_BLOCK A
VAR_OUTPUT Get : INT := 4; END_VAR
VAR RETAIN k : INT := 1; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
VAR_OUTPUT o : INT; END_VAR
VAR RETAIN Peek : INT := 2; END_VAR
METHOD Get : INT
  Get := 10;
END_METHOD
METHOD Peek : INT
  Peek := 20;
END_METHOD
o := Get + SUPER.Get + THIS.Get() * 100 + Peek * 1000;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR V : ARRAY[0..3] OF DINT; f : B; END_VAR
f();
V[0] := f.o; V[1] := f.Get(); V[2] := f.Get; V[3] := f.Peek();
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION`;
    expect(build(source, CONFIG_MAIN(V4))).toBe("3008 10 4 20");
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: BUNDLED,
    });
    const paths = result.debugMap!.leaves.map((l) => l.path);
    expect(paths).toContain("INST.F.A::GET");
    expect(paths).toContain("INST.F.PEEK");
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
  });

  const LIB_INHERITED = `FUNCTION_BLOCK FB_L
VAR_INPUT Gi : INT; END_VAR
VAR_OUTPUT Res : INT; Mark : INT := 8; END_VAR
METHOD Go : INT
  Go := 40;
END_METHOD
METHOD Twice : INT
  Twice := Res * 2;
END_METHOD
  Res := Gi + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_L2 EXTENDS FB_L
VAR_OUTPUT Twice : INT; END_VAR
  SUPER^();
  Twice := Res * 3;
END_FUNCTION_BLOCK`;

  const USER_DERIVED = `FUNCTION_BLOCK FB_U EXTENDS FB_L2
VAR_OUTPUT Out2 : INT; END_VAR
  SUPER^();
  Out2 := Res + Twice;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_M EXTENDS FB_L
VAR_OUTPUT Out2 : INT; END_VAR
METHOD Mark : INT
  Mark := 900;
END_METHOD
  SUPER^();
  Out2 := Res + Mark();
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR u : FB_U; m : FB_M; l2 : FB_L2; V : ARRAY[0..7] OF INT; END_VAR
u(Gi := 7); m(Gi := 7); l2(Gi := 2);
V[0] := u.Out2; V[1] := u.Twice; V[2] := u.Twice();
V[3] := m.Out2; V[4] := m.Mark(); V[5] := m.Mark;
V[6] := l2.Twice(); V[7] := l2.Twice;
END_PROGRAM`;

  const V8 = `p.V[0] << " " << p.V[1] << " " << p.V[2] << " " << p.V[3] << " " << p.V[4] << " " << p.V[5] << " " << p.V[6] << " " << p.V[7]`;

  it("a library member named like an inherited METHOD keeps its name; derived user FBs reach both", () => {
    const lib = library("s16b-inherited", LIB_INHERITED);
    const l2 = lib.manifest.functionBlocks.find((f) => f.name === "FB_L2")!;
    // Not renamed: the base METHOD is called through FB_L
    expect(l2.outputs.find((v) => v.name === "Twice")?.cppName).toBeUndefined();
    expect(build(USER_DERIVED, PROGRAM_MAIN(V8), [lib])).toBe(
      "32 24 16 908 900 8 6 9",
    );
  });

  it("an archive without recorded C++ names (an older one) is read by the ST names", () => {
    const built = compileStlib(
      [{ source: LIB_INHERITED, fileName: "old.st" }],
      {
        name: "s16b-old",
        version: "1.0.0",
        namespace: "strucpp",
        dependencies: BUNDLED,
      },
    );
    expect(built.errors).toEqual([]);
    const json = JSON.parse(JSON.stringify(built.archive)) as {
      manifest: {
        functionBlocks: Array<Record<string, Array<{ cppName?: string }>>>;
      };
    };
    for (const fb of json.manifest.functionBlocks) {
      for (const key of ["inputs", "outputs", "inouts", "locals"]) {
        for (const v of fb[key] ?? []) delete v.cppName;
      }
    }
    const lib = loadStlibArchive(json as unknown as StlibArchive);
    expect(build(USER_DERIVED, PROGRAM_MAIN(V8), [lib])).toBe(
      "32 24 16 908 900 8 6 9",
    );
  });

  it("a derived user FB reads a library member renamed for its own METHOD", () => {
    const lib = library(
      "s16b-own",
      `FUNCTION_BLOCK FB_L
VAR_INPUT Go : INT; END_VAR
VAR_OUTPUT Res : INT; END_VAR
METHOD Go : INT
  Go := 40;
END_METHOD
  Res := Go + 1;
END_FUNCTION_BLOCK`,
    );
    const l = lib.manifest.functionBlocks.find((f) => f.name === "FB_L")!;
    expect(l.inputs.find((v) => v.name === "Go")?.cppName).toBe("GO_");
    expect(
      build(
        `FUNCTION_BLOCK FB_U EXTENDS FB_L
VAR_OUTPUT o : INT; END_VAR
  SUPER^();
  o := Go * 10 + Res + THIS.Go();
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR u : FB_U; V : ARRAY[0..3] OF DINT; END_VAR
u(Go := 3);
V[0] := u.o; V[1] := u.Go();
END_PROGRAM`,
        PROGRAM_MAIN(V4),
        [lib],
      ),
    ).toBe("74 40 0 0");
  });

  // FB_B's variable Twice hides FB_A's METHOD Twice; FB_C2 overrides it.
  const HIDDEN_BASE = `INTERFACE I_T
METHOD Twice : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_A IMPLEMENTS I_T
VAR_OUTPUT Res : INT := 5; END_VAR
METHOD Twice : INT
  Twice := Res * 2;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B EXTENDS FB_A
VAR_OUTPUT Twice : INT; END_VAR
  Twice := Res * 3;
END_FUNCTION_BLOCK`;

  const HIDDEN_USERS = `FUNCTION_BLOCK FB_B2 EXTENDS FB_B
VAR_OUTPUT got : INT; viaThis : INT; END_VAR
METHOD Probe : INT
  Probe := Twice();
END_METHOD
  SUPER^();
  got := Twice();
  viaThis := THIS.Twice();
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_C2 EXTENDS FB_B2
VAR_OUTPUT viaSuper : INT; viaSuperCaret : INT; END_VAR
METHOD Twice : INT
  Twice := 999;
END_METHOD
  SUPER^();
  viaSuper := SUPER.Twice();
  viaSuperCaret := SUPER^.Twice();
END_FUNCTION_BLOCK
FUNCTION F_IO : INT
VAR_IN_OUT x : FB_B; END_VAR
  F_IO := x.Twice();
END_FUNCTION
PROGRAM MAIN
VAR c : FB_C2; pb : POINTER TO FB_B; it : I_T; V : ARRAY[0..9] OF INT; END_VAR
c();
pb := ADR(c); it := c;
V[0] := c.got; V[1] := c.viaThis; V[2] := c.Probe(); V[3] := pb^.Twice();
V[4] := F_IO(c); V[5] := it.Twice(); V[6] := c.Twice();
V[7] := c.viaSuper; V[8] := c.viaSuperCaret; V[9] := pb^.Twice;
END_PROGRAM`;

  const V10 = `p.V[0] << " " << p.V[1] << " " << p.V[2] << " " << p.V[3] << " " << p.V[4] << " " << p.V[5] << " " << p.V[6] << " " << p.V[7] << " " << p.V[8] << " " << p.V[9]`;

  it("a METHOD hidden by an inherited variable stays virtual: an override wins on every call form", () => {
    // SUPER calls the base implementation non-virtually, through the class declaring it
    expect(build(`${HIDDEN_BASE}\n${HIDDEN_USERS}`, PROGRAM_MAIN(V10))).toBe(
      "999 999 999 999 999 999 999 10 10 15",
    );
  });

  it("the same with the hiding base and its base in one library, and in two", () => {
    // A library's INTERFACE is not visible to the consumer: called on the instance
    const users = HIDDEN_USERS.replace(" it : I_T;", "")
      .replace(" it := c;", "")
      .replace("V[5] := it.Twice();", "V[5] := c.Twice();");
    const lib = library("s16b-hidden", HIDDEN_BASE);
    expect(build(users, PROGRAM_MAIN(V10), [lib])).toBe(
      "999 999 999 999 999 999 999 10 10 15",
    );
    const [iface, rest] = HIDDEN_BASE.split("FUNCTION_BLOCK FB_B EXTENDS");
    const lib0 = library("s16b-hidden0", iface!);
    const lib1 = library(
      "s16b-hidden1",
      `FUNCTION_BLOCK FB_B EXTENDS${rest!}`,
      [lib0],
    );
    expect(build(users, PROGRAM_MAIN(V10), [lib0, lib1])).toBe(
      "999 999 999 999 999 999 999 10 10 15",
    );
  });

  it("date and time elements: a short form widened to the long one", () => {
    expect(
      build(
        `TYPE TA : LTIME := T#1s; END_TYPE
TYPE TB : LDT := DT#2020-01-02-00:00:00; END_TYPE
TYPE S : STRUCT f : LTIME := T#2s; g : LDATE := D#2020-01-02; END_STRUCT END_TYPE
PROGRAM MAIN
VAR V : ARRAY[0..3] OF LINT; x : TA; y : TB; s : S; END_VAR
V[0] := LTIME_TO_LINT(x); V[1] := LDT_TO_LINT(y) / 1000000000;
V[2] := LTIME_TO_LINT(s.f); V[3] := LDATE_TO_LINT(s.g) / 1000000000;
END_PROGRAM`,
        PROGRAM_MAIN(V4),
      ),
    ).toBe("1000000000 1577923200 2000000000 1577923200");
  });
});
