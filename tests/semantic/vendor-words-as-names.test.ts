// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * POINTER, VAR_STAT, VAR_INST and PERSISTENT, which IEC 61131-3 Ed. 3 does not
 * reserve, are names in every dialect and keywords in their own constructs.
 */
import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import { hasGpp, runE2ETestPipeline } from "../integration/test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const DIALECTS: Array<[string, Partial<CompileOptions>]> = [
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["the TwinCAT set", { features: TWINCAT }],
];
const WORDS = ["POINTER", "VAR_STAT", "VAR_INST", "PERSISTENT"];

const errorsOf = (source: string, options: Partial<CompileOptions>): string[] =>
  compile(source, options).errors.map((e) => e.message);

const forms = (w: string): Array<[string, string]> => [
  [
    "a variable",
    `PROGRAM Main
VAR ${w} : INT := 1; a, x_${w}, b : INT; END_VAR
VAR CONSTANT k : INT := 2; END_VAR
b := ${w} + 1; ${w} := b; a := k * ${w};
IF ${w} > 1 THEN a := 1; ELSIF ${w} = 0 THEN a := 2; END_IF;
FOR a := ${w} TO 9 BY 1 DO b := b + ${w}; END_FOR;
CASE ${w} OF 1: ${w} := 2; END_CASE;
END_PROGRAM
`,
  ],
  [
    "a name list and a located variable",
    `PROGRAM Main
VAR a, ${w}, b : INT; END_VAR
a := ${w};
END_PROGRAM
PROGRAM Other
VAR ${w} AT %MW4 : INT; END_VAR
${w} := 1;
END_PROGRAM
`,
  ],
  [
    "a field, an input and an array",
    `TYPE S : STRUCT ${w} : INT; END_STRUCT; END_TYPE
FUNCTION F : INT
VAR_INPUT ${w} : INT; END_VAR
F := ${w};
END_FUNCTION
FUNCTION_BLOCK B
VAR ${w} : ARRAY[0..1] OF INT; END_VAR
${w}[0] := ${w}[1];
END_FUNCTION_BLOCK
PROGRAM Main
VAR s1 : S := (${w} := 5); r : INT; x : B; END_VAR
s1.${w} := F(${w} := s1.${w}); r := F(s1.${w}); x();
END_PROGRAM
`,
  ],
  [
    "an enumeration value",
    `TYPE E : (Aa, ${w}); END_TYPE
PROGRAM Main
VAR x : E := ${w}; END_VAR
x := E#${w};
CASE x OF ${w}: x := Aa; END_CASE;
END_PROGRAM
`,
  ],
  [
    "a TYPE",
    `TYPE ${w} : INT; END_TYPE
FUNCTION F : ${w}
VAR_INPUT i : ${w}; END_VAR
F := i;
END_FUNCTION
PROGRAM Main
VAR a : ${w} := 4; b : ARRAY[0..1] OF ${w}; END_VAR
b[0] := F(a);
END_PROGRAM
`,
  ],
  [
    "a block and a FUNCTION",
    `FUNCTION_BLOCK ${w}
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : ${w}; r : INT; END_VAR
a(); r := a.o;
END_PROGRAM
`,
  ],
];

describe.each(DIALECTS)("vendor words as names in %s", (_dialect, options) => {
  for (const word of WORDS) {
    it.each(forms(word))(`${word} is %s`, (_form, source) => {
      expect(errorsOf(source, options)).toEqual([]);
    });
  }
});

const CONSTRUCTS = `FUNCTION_BLOCK B
VAR_STAT VAR_STAT : INT; POINTER : POINTER TO INT; END_VAR
VAR PERSISTENT PERSISTENT : INT; END_VAR
VAR_STAT CONSTANT K : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : POINTER TO INT
VAR_INST VAR_INST : INT; END_VAR
VAR_STAT END_VAR
VAR_INST := VAR_INST + 1; PERSISTENT := VAR_INST; M := ADR(PERSISTENT);
END_METHOD
VAR_STAT := VAR_STAT + K; POINTER := ADR(VAR_STAT); o := POINTER^;
END_FUNCTION_BLOCK
TYPE A : ARRAY[0..1] OF POINTER TO INT; Q : POINTER TO POINTER TO INT; END_TYPE
PROGRAM Main
VAR a : A; END_VAR
END_PROGRAM
`;

describe("the constructs of the words", () => {
  it("stay constructs beside variables of the names", () => {
    expect(errorsOf(CONSTRUCTS, { features: TWINCAT })).toEqual([]);
  });

  it("stay refused in iec-3", () => {
    const one = (declaration: string): string[] =>
      errorsOf(
        `FUNCTION_BLOCK B\n${declaration}\nEND_FUNCTION_BLOCK\nPROGRAM Main\nEND_PROGRAM\n`,
        { dialect: "iec-3" },
      );
    expect(one("VAR p : POINTER TO INT; END_VAR")).toEqual([
      "POINTER TO needs the feature pointer_to",
    ]);
    expect(one("VAR_STAT n : INT; END_VAR")).toEqual([
      "VAR_STAT needs the feature var_stat",
    ]);
  });

  it("name what is missing in an unfinished POINTER TO", () => {
    expect(
      errorsOf("PROGRAM Main\nVAR p : POINTER INT; END_VAR\nEND_PROGRAM\n", {}),
    ).toEqual(["Expected `TO`, found identifier `INT`."]);
  });

  it.skipIf(!hasGpp)("run beside the names, in a test file too", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: CONSTRUCTS,
      testST: `TEST 'names'
VAR b1, b2 : B; POINTER : POINTER TO INT; VAR_STAT, i : INT; END_VAR
b1(); b2(); ASSERT_EQ(b1.o, 3); ASSERT_EQ(b2.o, 6);
POINTER := b1.M(); POINTER := b1.M(); ASSERT_EQ(POINTER^, 2);
FOR i := POINTER^ TO 4 DO VAR_STAT := VAR_STAT + 1; END_FOR
ASSERT_EQ(VAR_STAT, 3);
END_TEST`,
      isTestBuild: true,
      tempDirPrefix: "strucpp-vendor-words-",
      compileOptions: { features: TWINCAT },
      passSourceAst: true,
      testFeatures: TWINCAT,
    });
    expect(stdout).toContain("1 test, 1 passed, 0 failed");
    expect(exitCode).toBe(0);
  });
});
