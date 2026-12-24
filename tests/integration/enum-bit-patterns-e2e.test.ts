// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * enum_bit_patterns: an enumeration value past its base type is stored by its
 * low bits in the TwinCAT set and refused in the others. g++ and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib, type CompileOptions } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const { features: TWINCAT } = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../dialects/twincat3.json"),
    "utf8",
  ),
) as { features: string[] };
type Options = Partial<CompileOptions>;
const TC: Options = TWINCAT_PROFILE;
const REFUSING: Array<[string, Options]> = [
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
  [
    "the TwinCAT set without it",
    { ...TWINCAT_PROFILE, features: ["-enum_bit_patterns"] },
  ],
];

const using = (type: string): string =>
  `TYPE E : ${type}; END_TYPE\nPROGRAM Main VAR e1 : E; END_VAR END_PROGRAM\n`;
const messages = (source: string, options: Options) => {
  const r = compile(source, options);
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
    notes: r.errors.map((e) => e.suggestion),
  };
};

describe("an enumeration value past its base type", () => {
  it.each([
    ["INT (A := 16#FFFF)", 65535, "INT"],
    ["INT (A := 16#8000)", 32768, "INT"],
    ["SINT (A := 16#FF)", 255, "SINT"],
    ["SINT (A := 200)", 200, "SINT"],
    ["DINT (A := 16#FFFFFFFF)", 4294967295, "DINT"],
    ["UINT (A := -1)", -1, "UINT"],
  ])("%s is refused without the feature", (type, value, base) => {
    for (const [, options] of REFUSING) {
      const { errors, notes } = messages(using(type), options);
      expect(errors).toEqual([
        `The value ${value} of 'A' in enumeration 'E' is outside ${base}`,
      ]);
      expect(notes).toEqual(["accepted with the feature enum_bit_patterns"]);
    }
  });

  it("warns of a negative value of an unsigned base only", () => {
    expect(messages(using("UINT (A := -1)"), TC)).toMatchObject({
      errors: [],
      warnings: [
        "The value -1 of 'A' in enumeration 'E' is negative: UINT stores 65535",
      ],
    });
    expect(messages(using("INT (A := 16#FFFF)"), TC)).toMatchObject({
      errors: [],
      warnings: [],
    });
  });

  it.each([
    ["INT (A := 16#10000)", 65536, "A", "INT"],
    ["INT (A := -32769)", -32769, "A", "INT"],
    ["UINT (A := -40000)", -40000, "A", "UINT"],
    ["INT (A := 32767, B)", 32768, "B", "INT"],
    ["UINT (A := 65535, B)", 65536, "B", "UINT"],
    ["CHAR (A := 256)", 256, "A", "CHAR"],
    ["CHAR (A := -1)", -1, "A", "CHAR"],
    ["(A := 16#FFFFFFFF)", 4294967295, "A", "DINT"],
  ])("%s is refused in every set", (type, value, member, base) => {
    for (const [, options] of [["TwinCAT", TC] as const, ...REFUSING]) {
      const { errors, notes } = messages(using(type), options);
      expect(errors).toContain(
        `The value ${value} of '${member}' in enumeration 'E' is outside ${base}`,
      );
      if (options === TC) expect(notes).toEqual([undefined]);
    }
  });
});

describe.skipIf(!hasGpp)("enum_bit_patterns at run time", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enum-bits-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    n: number,
    libraries: StlibArchive[] = [],
  ): string[] => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries,
      ...TC,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `enum_bits_${count++}`,
      mainCode: `#include <cstdio>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${n}; i++) std::printf("%lld ", static_cast<long long>(p.W[i]));
}`,
    })
      .trim()
      .split(" ");
  };

  const TYPES = `TYPE
T_I : INT;
E1 : (A1 := 16#FFFF, B1, C1 := 65535, D1 := 16#8000) INT;
E2 : (A2 := 16#FF, B2 := A2 + 5) SINT;
E3 : (A3 := 16#FFFFFFFF) DINT;
E4 : (A4 := -1) UINT;
E5 : (A5 := 40000, B5);
E6 : (A6 := UINT#65535, B6 := K) T_I;
E7 : (A7 := 16#FFFFFFFFFFFFFFFF) LINT;
E8 : (A8 := -1) WORD;
END_TYPE
VAR_GLOBAL CONSTANT K : UDINT := 65534; END_VAR
`;

  it("stores the low bits, for constants, bounds and labels too", () => {
    expect(
      run(
        `${TYPES}PROGRAM Main
VAR w : ARRAY[0..14] OF LINT; e : E1 := D1; a : ARRAY[E1.A1..2] OF INT; END_VAR
w[0] := A1; w[1] := B1; w[2] := C1; w[3] := D1; w[4] := A2; w[5] := B2; w[6] := A3;
w[7] := A4; w[8] := A5; w[9] := B5; w[10] := A6; w[11] := B6; w[12] := A7; w[13] := A8;
CASE e OF E1.D1: w[14] := LOWER_BOUND(a, 1); END_CASE
END_PROGRAM`,
        15,
      ),
    ).toEqual(
      "-1 0 -1 -32768 -1 4 -1 65535 40000 40001 -1 -2 -1 65535 -1".split(" "),
    );
  });

  it("keeps the stored values in a library", () => {
    const { archive, errors } = compileStlib(
      [
        {
          source: `TYPE LE : (LA := 16#FFFF, LB, LC := 16#8000) INT; END_TYPE`,
          fileName: "l.st",
        },
      ],
      { name: "l", version: "1.0.0", namespace: "l", ...TC },
    );
    expect(errors).toEqual([]);
    expect(
      run(
        `TYPE E : (A := LE.LC, B) INT; END_TYPE
PROGRAM Main VAR w : ARRAY[0..4] OF LINT; e : LE; END_VAR
w[0] := LA; w[1] := LB; w[2] := LC; w[3] := B; w[4] := e;
END_PROGRAM`,
        5,
        [archive],
      ),
    ).toEqual(["-1", "0", "-32768", "-32767", "-1"]);
  });

  it("holds for the declarations of a test file", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `${TYPES}FUNCTION F : INT F := A1; END_FUNCTION`,
      testST: `TEST 'bits'
VAR e : (X1 := 1, X2); a : ARRAY[E1.A1..E1.B1] OF INT; i : INT; END_VAR
i := A1; ASSERT_EQ(i, -1);
i := F(); ASSERT_EQ(i, -1);
i := B1; ASSERT_EQ(i, 0);
END_TEST`,
      compileOptions: { features: TWINCAT },
      testFeatures: TWINCAT.map((f) => `+${f}`),
      passSourceAst: true,
    });
    expect(stdout).toContain("1 passed");
    expect(exitCode).toBe(0);
  });
});
