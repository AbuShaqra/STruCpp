// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * no_first_falling_edge: the first call of F_TRIG or of a block with an F_EDGE
 * input sees no falling edge with the feature, and one where the input is
 * FALSE without it, as IEC 61131-3 has it. g++ and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib, type CompileOptions } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const ROOT = path.resolve(__dirname, "../..");
const bundled = discoverStlibs(path.join(ROOT, "libs")).filter(
  (a) => a.manifest.name !== "oscat-basic",
);
const { features: TWINCAT } = JSON.parse(
  fs.readFileSync(path.join(ROOT, "dialects/twincat3.json"), "utf8"),
) as { features: string[] };
const FEATURE = "no_first_falling_edge";
type Options = Partial<CompileOptions>;
const IEC: Options = { dialect: "iec-3" };

const build = (source: string, options: Options, libraries = bundled) =>
  compile(source, { headerFileName: "generated.hpp", libraries, ...options });

const library = (name: string, source: string, options: Options) => {
  const { archive, errors } = compileStlib(
    [{ source, fileName: `${name}.st` }],
    {
      name,
      version: "1.0.0",
      namespace: name,
      dependencies: bundled,
      ...options,
    },
  );
  expect(errors).toEqual([]);
  return archive;
};

it("names the block F_TRIG in messages", () => {
  const source =
    "PROGRAM Main VAR f : F_TRIG; END_VAR f(FOO := 1); f := 3; END_PROGRAM";
  const messages = [IEC, {}].map((o) =>
    build(source, o).errors.map((e) => e.message),
  );
  expect(messages[0]).toHaveLength(2);
  expect(messages[0]).toEqual(messages[1]);
  expect(messages[0]!.join()).not.toContain("__");
});

describe.skipIf(!hasGpp)("no_first_falling_edge at run time", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-first-edge-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The elements of `w` of Main after one call, as digits. */
  const run = (
    source: string,
    n: number,
    options: Options,
    libraries: StlibArchive[] = bundled,
  ): string => {
    const result = build(source, options, libraries);
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `first_edge_${count++}`,
      mainCode: `#include <cstdio>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${n}; i++) std::printf("%d", static_cast<int>(strucpp::BOOL_t(p.W[i])));
}`,
    }).trim();
  };

  const SOURCE = `TYPE Mine : F_TRIG; ST_A : STRUCT f : F_TRIG; END_STRUCT; END_TYPE
FUNCTION_BLOCK Edge
VAR_INPUT x : BOOL F_EDGE; y : BOOL R_EDGE; END_VAR
VAR_OUTPUT fell : BOOL; rose : BOOL; END_VAR
fell := x; rose := y;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Der EXTENDS Edge
VAR_INPUT z : BOOL F_EDGE; END_VAR
VAR_OUTPUT zFell : BOOL; END_VAR
zFell := z;
END_FUNCTION_BLOCK
PROGRAM Main
VAR w : ARRAY[0..12] OF BOOL; f : F_TRIG; g : F_TRIG; r : R_TRIG; m : Mine; s : ST_A; a : ARRAY[0..1] OF F_TRIG;
  e : Edge; h : Edge; d : Der; END_VAR
f(CLK := FALSE, Q => w[0]); m(CLK := FALSE, Q => w[1]); s.f(CLK := FALSE, Q => w[2]); a[1](CLK := FALSE, Q => w[3]);
e(x := FALSE, y := FALSE, fell => w[4]); d(z := FALSE, zFell => w[5]);
f(CLK := FALSE, Q => w[6]); g(CLK := TRUE, Q => w[7]); r(CLK := FALSE, Q => w[8]); w[9] := e.rose;
g(CLK := FALSE, Q => w[10]); h(x := TRUE, fell => w[11]); h(x := FALSE, fell => w[12]);
END_PROGRAM`;

  it.each([
    ["iec-3", IEC],
    ["the default set without it", { features: [`-${FEATURE}`] }],
    [
      "the TwinCAT set without it",
      { dialect: "iec-3", features: TWINCAT.filter((f) => f !== FEATURE) },
    ],
  ] as Array<[string, Options]>)(
    "takes FALSE in the first call as an edge in %s",
    (_, options) => {
      expect(run(SOURCE, 13, options)).toBe("1111110000101");
    },
  );

  it.each([
    ["the default set", {}],
    ["the TwinCAT set", { dialect: "iec-3", features: TWINCAT }],
    ["iec-3 with it", { dialect: "iec-3", features: [FEATURE] }],
  ] as Array<[string, Options]>)(
    "sees no edge in the first call in %s",
    (_, options) => {
      expect(run(SOURCE, 13, options)).toBe("0000000000101");
    },
  );

  it("leaves an F_TRIG of the sources alone and reaches the bundled one by its namespace", () => {
    const source = `FUNCTION_BLOCK F_TRIG
VAR_INPUT CLK : BOOL; END_VAR VAR_OUTPUT Q : BOOL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main VAR w : ARRAY[0..1] OF BOOL; f : F_TRIG; g : iec_standard_fb.F_TRIG; END_VAR
f(CLK := FALSE, Q => w[0]); g(CLK := FALSE, Q => w[1]);
END_PROGRAM`;
    const features = ["library_namespaces"];
    expect(run(source, 2, { dialect: "iec-3", features })).toBe("01");
    expect(
      run(source, 2, { dialect: "iec-3", features: [...features, FEATURE] }),
    ).toBe("00");
  });

  it.each([
    ["iec-3", IEC, "101"],
    ["the default set", {}, "100"],
  ] as Array<[string, Options, string]>)(
    "keeps each library's form in a program of %s",
    (_, options, want) => {
      const box = (n: string): string => `FUNCTION_BLOCK Box${n}
VAR_INPUT CLK : BOOL; END_VAR VAR_OUTPUT q : BOOL; f : F_TRIG; END_VAR
f(CLK := CLK, Q => q);
END_FUNCTION_BLOCK`;
      const libs = [
        ...bundled,
        library("LibI", box("I"), IEC),
        library("LibT", box("T"), {}),
      ];
      const source = `PROGRAM Main VAR w : ARRAY[0..2] OF BOOL; i : BoxI; t : BoxT; f : F_TRIG; END_VAR
i(CLK := FALSE, q => w[0]); t(CLK := FALSE, q => w[1]); f(CLK := FALSE, Q => w[2]);
END_PROGRAM`;
      expect(run(source, 3, options, libs)).toBe(want);
    },
  );

  it.each([
    [[`-${FEATURE}`], "TRUE"],
    [[], "FALSE"],
  ])("holds in test files with %j", (features, first) => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST:
        "PROGRAM Main VAR f : F_TRIG; END_VAR f(CLK := FALSE); END_PROGRAM",
      testST: `TEST 'edge'
VAR m : Main; f : F_TRIG; END_VAR
m(); ASSERT_EQ(m.f.Q, ${first}); f(CLK := FALSE); ASSERT_EQ(f.Q, ${first});
f(CLK := FALSE); ASSERT_EQ(f.Q, FALSE);
END_TEST`,
      compileOptions: { features, libraries: bundled },
      isTestBuild: true,
      testFeatures: features,
      passSourceAst: true,
    });
    expect(stdout).toContain("PASS");
    expect(exitCode).toBe(0);
  });
});
