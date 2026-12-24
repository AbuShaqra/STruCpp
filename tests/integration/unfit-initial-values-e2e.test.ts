// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An initial value of another form than its type (a number or a list for a
 * STRUCT, a number or a structure for an ARRAY) is refused, in a TYPE's
 * default too; a pointer in an integer's initial value converts as its
 * assignment does; STRUCTs with references to an INTERFACE compare. Test files
 * take a leading dot, and names a test variable hides in a TYPE's default.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const TYPES = `VAR_GLOBAL CONSTANT KS : INT := 4; END_VAR
TYPE S0 : STRUCT a : INT; END_STRUCT A0 : ARRAY[0..1] OF INT; END_TYPE
FUNCTION FI : INT FI := 3; END_FUNCTION
FUNCTION_BLOCK F0 VAR_INPUT a : INT; END_VAR END_FUNCTION_BLOCK
`;
const NO_ARRAY =
  "A list [...] initialises an ARRAY, not a S0: write (name := value, ...)";
const NO_STRUCT =
  "(name := value, ...) initialises a STRUCT or FUNCTION_BLOCK, not an ARRAY: write a list [...]";

const errorsOf = (source: string, features: string[] = FEATURES): string[] =>
  compile(source, { features }).errors.map((e) => e.message);

describe("an initial value of another form than its type", () => {
  it.each([
    ["S0", "5", "Cannot assign INT to S0"],
    ["S0", "FI()", "Cannot assign INT to S0"],
    ["S0", "KS", "Cannot assign INT to S0"],
    ["S0", "'x'", "Cannot assign STRING to S0"],
    ["S0", "[1]", NO_ARRAY],
    ["A0", "5", "Cannot assign a single value to an array"],
    ["A0", "FI()", "Cannot assign a single value to an array"],
    ["A0", "(a := 5)", NO_STRUCT],
    ["F0", "5", "Cannot assign INT to F0"],
  ])("%s := %s is refused", (type, value, message) => {
    expect(
      errorsOf(
        `${TYPES}PROGRAM Main VAR t : ${type} := ${value}; END_VAR END_PROGRAM`,
      ),
    ).toEqual([message]);
    expect(
      errorsOf(
        `${TYPES}TYPE TX : ${type} := ${value}; END_TYPE PROGRAM Main VAR t : TX; END_VAR END_PROGRAM`,
      ),
    ).toEqual([message]);
  });

  it("a fitting value is accepted", () => {
    const source = `${TYPES}VAR_GLOBAL CONSTANT K0 : S0 := (a := 4); KA : A0 := [1, 2]; END_VAR
TYPE TS : S0 := (a := 6); TA : A0 := [3, 4]; TF : F0 := (a := 1); END_TYPE
PROGRAM Main VAR s : TS; t : S0 := K0; a : TA; b : A0 := KA; f : TF; m : ARRAY[0..1] OF S0 := [(a := 1), (a := 2)]; END_VAR END_PROGRAM`;
    expect(errorsOf(source)).toEqual([]);
    expect(errorsOf(source, [])).toEqual([]);
  });

  it("a whole ARRAY of a UNION given to a REFERENCE TO input is refused", () => {
    expect(
      errorsOf(
        "TYPE UB : UNION w : WORD; b : ARRAY[0..1] OF BYTE; END_UNION END_TYPE FUNCTION FR : INT VAR_INPUT x : REFERENCE TO ARRAY[0..1] OF BYTE; END_VAR x[0] := 7; END_FUNCTION PROGRAM Main VAR u : UB; i : INT; END_VAR i := FR(u.b); END_PROGRAM",
      ),
    ).toEqual([
      "REFERENCE TO input 'x': a reference to a UNION member is not supported yet",
    ]);
  });
});

describe.skipIf(!hasGpp)("initial values and test files, run", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-unfit-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  it("pointers in integer lists, references in compared STRUCTs", () => {
    const result = compile(
      `INTERFACE IQ END_INTERFACE
TYPE RQ : REFERENCE TO IQ; SA : STRUCT a : INT; f : RQ; END_STRUCT END_TYPE
FUNCTION_BLOCK FA IMPLEMENTS IQ VAR k : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..4] OF INT; i : INT; p : POINTER TO INT := ADR(i);
  l : ARRAY[0..1] OF LWORD := [p, 2]; n : ARRAY[0..1] OF INT := [p, 3]; m : INT := p;
  x : SA; y : SA; q : IQ; q2 : IQ; a : FA;
END_VAR
IF l[0] = ADR(i) THEN r[0] := 1; END_IF
r[1] := n[1];
IF n[0] = m THEN r[2] := 1; END_IF
x.f REF= q; y.f REF= q2; IF x = y THEN r[3] := 1; END_IF
q := a; IF x <> y THEN r[4] := 1; END_IF
END_PROGRAM
`,
      { features: FEATURES, headerFileName: "generated.hpp" },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    expect(
      compileAndRunStandalone({
        tempDir: dir,
        pchPath: pch,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "values",
        mainCode:
          '#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < 5; i++) std::cout << (long long)p.R[i].get() << " "; }\n',
      }).trim(),
    ).toBe("1 3 1 1 1");
  });

  it("a test file takes a leading dot, ';;' and ELSE anywhere", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `VAR_GLOBAL gx : INT := 7; ga : ARRAY[0..1] OF INT := [4, 5]; gf : FBX; END_VAR
FUNCTION_BLOCK FBX VAR_INPUT k : INT := 2; END_VAR METHOD PUBLIC M : INT M := k; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR i : INT; END_VAR i := i; END_PROGRAM
`,
      testST: `SETUP
VAR gx : INT := 2; END_VAR
.gx := 11;
END_SETUP
TEST 'a'
VAR ga : INT := .ga[1]; gf : INT; END_VAR
ASSERT_EQ(gx, 2);
ASSERT_EQ(.gx, 11);
ASSERT_EQ(ga, 5);
.gf(k := 6);
ASSERT_EQ(.gf.M(), 6);
gf := 1;;
CASE gf OF ELSE gf := 5; 1: gf := 6; END_CASE
ASSERT_EQ(gf, 6);
END_TEST
`,
      testFileName: "dots.test.st",
      tempDirPrefix: "strucpp-dots-",
      passSourceAst: true,
      testFeatures: FEATURES,
      compileOptions: { features: FEATURES },
    });
    expect(stdout).toContain("1 test, 1 passed, 0 failed");
    expect(exitCode).toBe(0);
  });

  it("a TYPE's default names what a test variable hides", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `TYPE E1 : (A1, B1); TE : E1 := B1; TB : ARRAY[0..1] OF E1 := [B1, A1]; TI : INT := GVL.K; TA : ARRAY[0..1] OF INT := [GVL.K, 2]; END_TYPE
PROGRAM Main VAR i : INT; END_VAR i := i; END_PROGRAM
`,
      testST: `TEST 'a'
VAR B1 : INT := 3; e : TE; b : TB; i : TI; a : TA; END_VAR
ASSERT_EQ(e, E1.B1);
ASSERT_EQ(b[0], E1.B1);
ASSERT_EQ(b[1], E1.A1);
ASSERT_EQ(B1, 3);
ASSERT_EQ(i, 5);
ASSERT_EQ(a[0], 5);
END_TEST
`,
      testFileName: "defaults.test.st",
      tempDirPrefix: "strucpp-defaults-",
      passSourceAst: true,
      testFeatures: FEATURES,
      compileOptions: {
        features: FEATURES,
        additionalSources: [
          {
            source:
              "{attribute 'qualified_only'}\nVAR_GLOBAL CONSTANT K : INT := 5; END_VAR\n",
            fileName: "GVL.st",
          },
        ],
      },
    });
    expect(stdout).toContain("1 test, 1 passed, 0 failed");
    expect(exitCode).toBe(0);
  });
});
