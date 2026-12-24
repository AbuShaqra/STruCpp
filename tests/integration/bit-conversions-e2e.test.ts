// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * bit_conversions_by_value: REAL_TO_DWORD, DWORD_TO_REAL, LREAL_TO_LWORD and
 * LWORD_TO_LREAL convert the value with the feature and copy the bits, as
 * IEC 61131-3 Table 24 has it, without. g++ and run.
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
const FEATURE = "bit_conversions_by_value";
type Options = Partial<CompileOptions>;
const IEC: Options = { dialect: "iec-3" };
const BITS: Array<[string, Options]> = [
  ["iec-3", IEC],
  ["the default set without it", { features: [`-${FEATURE}`] }],
  [
    "the TwinCAT set without it",
    { dialect: "iec-3", features: TWINCAT.filter((f) => f !== FEATURE) },
  ],
];
const VALUE: Array<[string, Options]> = [
  ["the default set", {}],
  ["the TwinCAT set", { dialect: "iec-3", features: TWINCAT }],
  ["iec-3 with it", { dialect: "iec-3", features: [FEATURE] }],
];

const boundsOf = (source: string, options: Options): string[] => {
  const result = compile(source, {
    headerFileName: "generated.hpp",
    libraries: bundled,
    ...options,
  });
  expect(result.errors).toEqual([]);
  return [...result.headerCode.matchAll(/Array1D<IEC_INT, 0, (\d+)>/g)].map(
    (m) => m[1]!,
  );
};

describe("bit_conversions_by_value in constants", () => {
  // The bits of these are 1, 2, 3 and 4
  const source = `VAR_GLOBAL CONSTANT
  N1 : DWORD := REAL_TO_DWORD(1.4E-45); L1 : LWORD := TO_LWORD(9.9E-324);
  KD : DWORD := 16#40400000; KR : REAL := 5.6E-45;
END_VAR
PROGRAM Main
VAR
  a : ARRAY[0..N1] OF INT; b : ARRAY[0..TO_DINT(L1)] OF INT;
  c : ARRAY[0..REAL_TO_INT(DWORD_TO_REAL(KD))] OF INT; d : ARRAY[0..TO_DWORD(KR)] OF INT;
END_VAR
END_PROGRAM`;

  it.each(BITS)("copies the bits in %s", (_, options) => {
    expect(boundsOf(source, options)).toEqual(["1", "2", "3", "4"]);
  });

  it.each(VALUE)("converts the value in %s", (_, options) => {
    const values = source
      .replace("1.4E-45", "1.4")
      .replace("9.9E-324", "2.1")
      .replace("16#40400000", "3")
      .replace("5.6E-45", "4.0")
      .replace("DWORD_TO_REAL(KD)", "3.0");
    expect(boundsOf(values, options)).toEqual(["1", "2", "3", "4"]);
  });

  it("takes an overloaded conversion in a bound beside the bundled libraries", () => {
    expect(
      boundsOf(
        "PROGRAM Main VAR a : ARRAY[0..TO_DINT(5)] OF INT; b : ARRAY[0..TRUNC(6.5)] OF INT; END_VAR END_PROGRAM",
        {},
      ),
    ).toEqual(["5", "6"]);
  });
});

describe.skipIf(!hasGpp)("bit_conversions_by_value at run time", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-bit-conv-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** w[0..n-1] of Main after one call, in hexadecimal. */
  const run = (
    source: string,
    n: number,
    options: Options,
    libraries: StlibArchive[] = bundled,
    fileName = "main.st",
  ): string[] => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      fileName,
      libraries,
      ...options,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `bit_conversions_${count++}`,
      mainCode: `#include <cstdio>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${n}; i++) std::printf("%llx ", static_cast<unsigned long long>(strucpp::LWORD_t(p.W[i])));
}`,
    })
      .trim()
      .split(/\s+/);
  };

  const ONE = "3f800000";
  const LONG_ONE = "3ff0000000000000";

  const CALLS = `TYPE
  MyReal : REAL; MyWord : DWORD;
  ST_A : STRUCT d : DWORD := REAL_TO_DWORD(1.0); r : REAL := DWORD_TO_REAL(16#3F800000); END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT K : DWORD := REAL_TO_DWORD(1.0); KR : REAL := 1.0; KK : DWORD := TO_DWORD(KR); END_VAR
FUNCTION F : DWORD
VAR_INPUT x : DWORD := REAL_TO_DWORD(1.0); END_VAR
F := x;
END_FUNCTION
FUNCTION_BLOCK FB_A
VAR_INPUT r : REAL; END_VAR
VAR_OUTPUT d : DWORD := TO_DWORD(1.0); END_VAR
METHOD PUBLIC M : DWORD
M := TO_DWORD(r);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  w : ARRAY[0..23] OF LWORD; r : REAL := 1.0; l : LREAL := 1.0; m : MyReal := 1.0;
  d : DWORD := 16#3F800000; md : MyWord := 16#3F800000; q : LWORD := 16#3FF0000000000000;
  s : ST_A; fb : FB_A; a : ARRAY[0..1] OF REAL := [2(1.0)]; i : INT := 1; b : BOOL;
END_VAR
w[0] := REAL_TO_DWORD(r); w[1] := TO_DWORD(r); w[2] := TO_DWORD(m); w[3] := REAL_TO_DWORD(1.0);
w[4] := LREAL_TO_LWORD(l); w[5] := TO_LWORD(l); w[6] := TO_LWORD(1.0);
w[7] := REAL_TO_DWORD(EN := TRUE, IN := r); w[8] := REAL_TO_DWORD(r + r - 1.0); w[9] := TO_DWORD(a[i]);
w[10] := K; w[11] := KK; w[12] := s.d; w[13] := F(); w[14] := fb.d; fb.r := 1.0; w[15] := fb.M();
w[16] := REAL_TO_DINT(DWORD_TO_REAL(d)); w[17] := REAL_TO_DINT(TO_REAL(md)); w[18] := LREAL_TO_LINT(LWORD_TO_LREAL(q));
w[19] := LREAL_TO_LINT(TO_LREAL(q)); w[20] := REAL_TO_DINT(s.r);
CASE d OF REAL_TO_DWORD(1.0): w[21] := 1; END_CASE;
w[22] := TO_DWORD(l); w[23] := REAL_TO_WORD(r);
END_PROGRAM`;

  it.each(BITS)("copies the bits in %s", (_, options) => {
    expect(run(CALLS, 24, options)).toEqual([
      ...[ONE, ONE, ONE, ONE, LONG_ONE, LONG_ONE, LONG_ONE],
      ...Array<string>(9).fill(ONE),
      ...["1", "1", "1", "1", "1", "1"],
      // An LREAL to a DWORD and a REAL to a WORD are not in the table
      ...["1", "1"],
    ]);
  });

  it.each(VALUE)("converts the value in %s", (_, options) => {
    const big = "3ff0000000000000";
    expect(run(CALLS, 24, options)).toEqual([
      ...Array<string>(16).fill("1"),
      ...[ONE, ONE, big, big, ONE, "0", "1", "1"],
    ]);
  });

  it("leaves a FUNCTION of the sources alone", () => {
    const source = `FUNCTION REAL_TO_DWORD : DWORD
VAR_INPUT x : REAL; END_VAR
REAL_TO_DWORD := 7;
END_FUNCTION
PROGRAM Main VAR w : ARRAY[0..0] OF LWORD; END_VAR
w[0] := REAL_TO_DWORD(1.0);
END_PROGRAM`;
    expect(run(source, 1, IEC)).toEqual(["7"]);
  });

  const IL = `PROGRAM Main
VAR w : ARRAY[0..2] OF LWORD; r : REAL := 1.0; l : LREAL := 1.0; END_VAR
LD r
REAL_TO_DWORD
ST w[0]
LD l
LREAL_TO_LWORD
ST w[1]
LD r
TO_DWORD
ST w[2]
END_PROGRAM`;

  it("holds in IL", () => {
    expect(run(IL, 3, IEC)).toEqual([ONE, LONG_ONE, ONE]);
    expect(run(IL, 3, {})).toEqual(["1", "1", "1"]);
  });

  const library = (name: string, options: Options): StlibArchive => {
    const { archive, errors } = compileStlib(
      [
        {
          fileName: `${name}.st`,
          source: `TYPE ST_${name} : STRUCT d : DWORD := REAL_TO_DWORD(1.0); END_STRUCT; T_${name} : DWORD := TO_DWORD(1.0); END_TYPE
VAR_GLOBAL CONSTANT K${name} : DWORD := REAL_TO_DWORD(3.0E-45 + 0.0); END_VAR
FUNCTION F${name} : DWORD VAR_INPUT x : DWORD := REAL_TO_DWORD(1.0); END_VAR F${name} := x; END_FUNCTION
FUNCTION_BLOCK FB${name}
METHOD PUBLIC M : DWORD VAR_INPUT x : DWORD := TO_DWORD(1.0); END_VAR M := x; END_METHOD
END_FUNCTION_BLOCK`,
        },
      ],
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

  it.each([
    ["iec-3", IEC],
    ["the default set", {}],
  ] as Array<[string, Options]>)(
    "keeps each library's conversions in a program of %s",
    (_, options) => {
      const libs = [...bundled, library("LB", IEC), library("LV", {})];
      const source = `PROGRAM Main
VAR w : ARRAY[0..9] OF LWORD; sb : ST_LB; sv : ST_LV; tb : T_LB; tv : T_LV; fb : FBLB; fv : FBLV; END_VAR
w[0] := sb.d; w[1] := tb; w[2] := FLB(); w[3] := fb.M(); w[4] := KLB;
w[5] := sv.d; w[6] := tv; w[7] := FLV(); w[8] := fv.M(); w[9] := KLV;
END_PROGRAM`;
      expect(run(source, 10, options, libs)).toEqual([
        ...[ONE, ONE, ONE, ONE, "2"],
        ...["1", "1", "1", "1", "0"],
      ]);
    },
  );

  it.each([
    ["bits", [`-${FEATURE}`], "16#3F800000"],
    ["value", [], "1"],
  ])("holds in test files, by %s", (_, features, one) => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST:
        "PROGRAM Main VAR d : DWORD; END_VAR d := REAL_TO_DWORD(1.0); END_PROGRAM",
      testST: `TEST 'bits'
VAR m : Main; r : REAL := 1.0; d : DWORD := REAL_TO_DWORD(1.0); END_VAR
m(); ASSERT_EQ(m.d, DWORD#${one}); ASSERT_EQ(d, DWORD#${one});
ASSERT_EQ(REAL_TO_DWORD(r), DWORD#${one}); ASSERT_EQ(TO_DWORD(r), DWORD#${one});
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
