// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 57): test-mode gaps left by item 56.
 *
 * - A library archive records a property's visibility when it is not PUBLIC
 *   (an optional field, no format bump; absent reads as PUBLIC). A TEST reading
 *   a library block's PRIVATE or PROTECTED property is refused, as its methods
 *   are; production code is refused as for a block of the project.
 * - `p.g` of a `p : MAIN` VAR_EXTERNAL, an unknown member `a.zz` and
 *   `MAIN.fa.zz` were left to g++; they are refused at analysis.
 * - `arr[1].LPriv()` on a library block's PRIVATE method is refused as
 *   `x.LPriv()` is; the PUBLIC ones and the project's own run.
 * - A program instance only tests reach runs its members' FB_init after the
 *   globals' start-up FB_init, as the configuration's instance does.
 */

import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, runE2ETestPipeline } from "./test-helpers.js";

const LIBRARY = `FUNCTION_BLOCK LibFB
VAR _v : INT := 3; END_VAR
METHOD PRIVATE LPriv : INT
LPriv := 1;
END_METHOD
METHOD LPub : INT
LPub := 4;
END_METHOD
PROPERTY PRIVATE PPriv : INT
GET
PPriv := _v;
END_GET
END_PROPERTY
PROPERTY PROTECTED PProt : INT
GET
PProt := _v + 1;
END_GET
END_PROPERTY
PROPERTY PPub : INT
GET
PPub := _v + 2;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK`;

const SOURCE = `FUNCTION_BLOCK FB_A
VAR _x : INT := 5; END_VAR
METHOD PRIVATE Priv : INT
Priv := 6;
END_METHOD
PROPERTY PRIVATE Own : INT
GET
Own := _x;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_D EXTENDS LibFB
VAR_OUTPUT o : INT; END_VAR
o := PProt;
END_FUNCTION_BLOCK
VAR_GLOBAL g : INT := 2; END_VAR
PROGRAM MAIN
VAR_EXTERNAL g : INT; END_VAR
VAR m : INT := 8; fa : FB_A; END_VAR
m := m + g;
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION`;

/** The library archive, as a consumer loads it. */
function library(): StlibArchive {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "plib",
    version: "1.0.0",
    namespace: "plib",
  });
  expect(lib.errors).toEqual([]);
  return JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
}

/** The analysis error `run` throws, lower-cased (the test source is upper-cased). */
function refusal(run: () => unknown): string {
  try {
    run();
  } catch (e) {
    return (e as Error).message.toLowerCase();
  }
  return "";
}

/** Build and run `testST` against SOURCE; throws on an analysis or g++ failure. */
function runTest(
  testST: string,
  archive: StlibArchive = library(),
  sourceST = SOURCE,
  features?: string[],
): { stdout: string; exitCode: number } {
  return runE2ETestPipeline({
    sourceST,
    testST,
    testFileName: "test_mode_gaps.st",
    isTestBuild: true,
    passSourceAst: true,
    tempDirPrefix: "strucpp-s20-testgaps-",
    compileOptions: {
      libraries: [loadStlibArchive(archive)],
      ...(features !== undefined ? { features } : {}),
    },
    ...(features !== undefined ? { testFeatures: features } : {}),
  });
}

describe("S20 item 57: a library property's visibility in the archive", () => {
  it("is recorded only when not PUBLIC", () => {
    const fb = library().manifest.functionBlocks.find(
      (f) => f.name === "LIBFB",
    );
    expect(
      fb?.properties?.map((p) => [p.name, p.visibility ?? "PUBLIC"]),
    ).toEqual([
      ["PPRIV", "PRIVATE"],
      ["PPROT", "PROTECTED"],
      ["PPUB", "PUBLIC"],
    ]);
    expect(fb?.properties?.find((p) => p.name === "PPUB")).not.toHaveProperty(
      "visibility",
    );
  });

  it("refuses production code reading a PRIVATE or PROTECTED one", () => {
    const result = compile(
      `PROGRAM P
VAR l : LibFB; d : FB_D2; x : INT; END_VAR
x := l.PPriv;
x := l.PProt;
x := l.PPub;
END_PROGRAM
FUNCTION_BLOCK FB_D2 EXTENDS LibFB
VAR_OUTPUT a, b : INT; END_VAR
a := PProt;
b := PPriv;
END_FUNCTION_BLOCK`,
      { libraries: [loadStlibArchive(library())] },
    );
    expect(result.errors.map((e) => `${e.line}: ${e.message}`)).toEqual([
      "3: Cannot access PRIVATE property 'PPRIV' of 'LIBFB' from outside 'LIBFB'.",
      "4: Cannot access PROTECTED property 'PPROT' of 'LIBFB' from 'PROGRAM'.",
      "10: Cannot access PRIVATE property 'PPRIV' of 'LIBFB' from outside 'LIBFB'.",
    ]);
  });
});

describe.skipIf(!hasGpp)("S20 item 57: test-mode gaps, built and run", () => {
  it("refuses a library block's PRIVATE and PROTECTED properties in a test", () => {
    for (const [expr, visibility] of [
      ["l.PPriv", "PRIVATE"],
      ["l.PProt", "PROTECTED"],
      ["d.PPriv", "PRIVATE"],
      ["arr[1].PPriv", "PRIVATE"],
    ] as const) {
      expect(() =>
        runTest(`
TEST 'lib property'
  VAR l : LibFB; d : FB_D; arr : ARRAY[1..2] OF LibFB; END_VAR
  ASSERT_EQ(${expr}, 3);
END_TEST
`),
      ).toThrow(
        `Cannot access ${visibility} property '${expr.endsWith("PPriv") ? "PPRIV" : "PPROT"}' of library FUNCTION_BLOCK 'LIBFB' from a test; a test reaches only the PUBLIC properties of a library block`,
      );
    }
  });

  it("reads PUBLIC library properties and the project's own PRIVATE ones", () => {
    const { stdout, exitCode } = runTest(`
TEST 'readable'
  VAR l : LibFB; d : FB_D; a : FB_A; arr : ARRAY[1..2] OF LibFB; END_VAR
  ASSERT_EQ(l.PPub, 5);
  ASSERT_EQ(arr[2].PPub, 5);
  ASSERT_EQ(arr[1].LPub(), 4);
  ASSERT_EQ(a.Own, 5);
  d();
  ASSERT_EQ(d.o, 4);
END_TEST
`);
    expect(stdout).toContain("1 passed");
    expect(exitCode).toBe(0);
  });

  it("reads a PRIVATE property of an archive that does not record visibility", () => {
    const archive = library();
    for (const fb of archive.manifest.functionBlocks) {
      for (const p of fb.properties ?? []) delete p.visibility;
    }
    const { stdout, exitCode } = runTest(
      `
TEST 'older archive'
  VAR l : LibFB; END_VAR
  ASSERT_EQ(l.PPriv, 3);
END_TEST
`,
      archive,
    );
    expect(stdout).toContain("1 passed");
    expect(exitCode).toBe(0);
  });

  it("refuses p.g, an unknown member and MAIN.fa.zz before g++", () => {
    for (const [body, message] of [
      [
        "ASSERT_EQ(p.g, 2);",
        "'G' is a VAR_EXTERNAL of PROGRAM MAIN; a test names the global itself",
      ],
      ["ASSERT_EQ(p.zz, 2);", "PROGRAM MAIN has no variable 'ZZ'"],
      ["ASSERT_EQ(a.zz, 2);", "Function block 'FB_A' has no member 'ZZ'"],
      ["a.zz := 2;", "Function block 'FB_A' has no member 'ZZ'"],
      ["ASSERT_EQ(MAIN.fa.zz, 2);", "Function block 'FB_A' has no member 'ZZ'"],
      ["ASSERT_EQ(arr[1].zz, 2);", "Function block 'LIBFB' has no member 'ZZ'"],
    ] as const) {
      expect(
        refusal(() =>
          runTest(`
TEST 'unknown'
  VAR p : MAIN; a : FB_A; arr : ARRAY[1..2] OF LibFB; END_VAR
  ${body}
END_TEST
`),
        ),
      ).toBe(`test semantic analysis failed: ${message.toLowerCase()}`);
    }
  });

  it("reads a test program instance's own members and the global itself", () => {
    const { stdout, exitCode } = runTest(`
TEST 'program members'
  VAR p : MAIN; END_VAR
  ASSERT_EQ(p.m, 8);
  ASSERT_EQ(g, 2);
  p();
  ASSERT_EQ(p.m, 10);
  ASSERT_EQ(p.fa.Priv(), 6);
  ASSERT_EQ(MAIN.fa._x, 5);
END_TEST
`);
    expect(stdout).toContain("1 passed");
    expect(exitCode).toBe(0);
  });

  it("refuses a library PRIVATE method on an array element", () => {
    expect(() =>
      runTest(`
TEST 'element'
  VAR arr : ARRAY[1..2] OF LibFB; END_VAR
  ASSERT_EQ(arr[1].LPriv(), 1);
END_TEST
`),
    ).toThrow(
      "Cannot call PRIVATE method 'LPRIV' of library FUNCTION_BLOCK 'LIBFB' from a test; a test calls only the PUBLIC methods of a library block",
    );
  });

  it("starts a test-only program instance after the globals, as production does", () => {
    const source = `VAR_GLOBAL cnt : INT; gg : FB_G; END_VAR
FUNCTION_BLOCK FB_G
VAR_OUTPUT v : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := cnt;
cnt := cnt + 10;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_I
VAR_OUTPUT v : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR
v := k + cnt * 100;
cnt := cnt + 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR fa : FB_I(k := 7); END_VAR
END_PROGRAM`;
    const { stdout, exitCode } = runTest(
      `
TEST 'start-up'
  VAR p : MAIN; END_VAR
  ASSERT_EQ(gg.v, 0);
  ASSERT_EQ(MAIN.fa.v, 1007);
  ASSERT_EQ(p.fa.v, 1107);
  ASSERT_EQ(cnt, 12);
END_TEST
`,
      library(),
      source,
      ["+fb_init"],
    );
    expect(stdout).toContain("1 passed");
    expect(exitCode).toBe(0);
  });
});
