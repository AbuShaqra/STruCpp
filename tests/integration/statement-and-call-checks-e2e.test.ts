// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Checks of calls and statements: FUNCTIONs without a result, the direction,
 * number and mix of arguments, EN and ENO, FOR bounds, labels and CASE.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { analyze, compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const SETS: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", { features: TWINCAT }],
];

const errorsOf = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] => analyze(source, options).errors.map((e) => e.message);

const library = (
  source: string,
  options: Partial<CompileOptions> = {},
): StlibArchive => {
  const lib = compileStlib([{ source, fileName: "lib.st" }], {
    name: "calls",
    version: "1.0.0",
    namespace: "calls",
    ...options,
  });
  expect(lib.errors).toEqual([]);
  return JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
};

const program = (variables: string, body: string): string => `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; ${variables} END_VAR
${body}
END_PROGRAM
`;

const VALUELESS = `FUNCTION Add2
VAR_IN_OUT a : INT; END_VAR
VAR_INPUT b : INT := 5; c : INT := 7; END_VAR
VAR_OUTPUT o : INT; END_VAR
IF b = 9 THEN RETURN; END_IF
o := b + c;
a := a + o;
END_FUNCTION
FUNCTION Sum VAR_INPUT n : INT; END_VAR VAR_IN_OUT s : INT; END_VAR
IF n > 0 THEN s := s + n; Sum(n - 1, s); END_IF
END_FUNCTION
FUNCTION Empty END_FUNCTION
FUNCTION Bump : INT VAR_IN_OUT q : INT; END_VAR q := q + 1; Bump := q; END_FUNCTION
FUNCTION_BLOCK Fb
VAR_IN_OUT z : INT; END_VAR
Add2(z, 3);
END_FUNCTION_BLOCK
`;
const VALUELESS_VARIABLES =
  "x, y, i, o1, o2 : INT; e : BOOL := TRUE; k : Fb; a : ARRAY[0..3] OF INT;";
const VALUELESS_BODY = `Empty();
Add2(a := x); r[0] := x;
Add2(a := a[1], o => o1); r[1] := a[1] * 100 + o1;
Add2(x, Bump(i), Bump(i), o2); r[2] := x * 100 + o2;
Add2(EN := FALSE, a := x, ENO => e); Add2(x, 9); r[3] := x * 10 + BOOL_TO_INT(e);
Sum(4, y); r[4] := y;
k(z := y); r[5] := y;`;
const VALUELESS_VALUES = "12 1212 1503 150 10 20";

describe("a FUNCTION without a result", () => {
  it.each(SETS)("is refused as a value (%s)", (_name, options) => {
    const source = (body: string): string =>
      VALUELESS + program(VALUELESS_VARIABLES, body);
    const refused = "FUNCTION 'Empty' returns no value: call it as a statement";
    for (const body of [
      "x := Empty();",
      "x := 1 + Empty();",
      "x := ABS(Empty());",
      "IF Empty() THEN ; END_IF",
      "Sum(Empty(), y);",
    ]) {
      expect(errorsOf(source(body), options)).toEqual([refused]);
    }
    // The output is none either: only a METHOD has that rule
    expect(errorsOf(source("y := Add2(x);"), options)).toEqual([
      "FUNCTION 'Add2' returns no value: call it as a statement",
    ]);
  });

  it.each(SETS)("has no result variable (%s)", (_name, options) => {
    expect(errorsOf("FUNCTION Fv\nFv := 1;\nEND_FUNCTION\n", options)).toEqual([
      "FUNCTION 'Fv' has no result: its name is no variable in its body",
    ]);
    expect(
      errorsOf(
        `FUNCTION_BLOCK K
METHOD PUBLIC Mv VAR_IN_OUT a : INT; END_VAR a := Mv; END_METHOD
END_FUNCTION_BLOCK
`,
        options,
      ),
    ).toEqual([
      "METHOD 'Mv' has no result: its name is no variable in its body",
    ]);
  });

  it("still needs a type after a colon", () => {
    expect(errorsOf("FUNCTION Fv : END_FUNCTION\n")).not.toEqual([]);
  });

  it("is refused as a value from a library", () => {
    const libraries = [library(VALUELESS)];
    expect(
      errorsOf(program("x : INT;", "x := Empty(); x := calls.Empty();"), {
        libraries,
        features: TWINCAT,
      }),
    ).toEqual([
      "FUNCTION 'Empty' returns no value: call it as a statement",
      "FUNCTION 'Empty' returns no value: call it as a statement",
    ]);
  });
});

describe.skipIf(!hasGpp)("calls and statements, built and run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-calls-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  let built = 0;
  const run = (
    source: string,
    options: Partial<CompileOptions> = {},
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `calls_${built++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  for (int k = 0; k < 6; k++) std::cout << (long long)p.R[k] << " ";
}`,
    });
  };

  it.each(SETS)("a FUNCTION without a result (%s)", (_name, options) => {
    expect(
      run(VALUELESS + program(VALUELESS_VARIABLES, VALUELESS_BODY), options),
    ).toBe(VALUELESS_VALUES);
  });

  it("a FUNCTION without a result, from a library and in IL", () => {
    expect(
      run(program(VALUELESS_VARIABLES, VALUELESS_BODY), {
        libraries: [library(VALUELESS)],
      }),
    ).toBe(VALUELESS_VALUES);
    expect(
      run(
        `FUNCTION Inc
VAR_IN_OUT a : INT; END_VAR
LD a
ADD 1
ST a
RET
END_FUNCTION
${program("x : INT;", "Inc(x); Inc(a := x); r[0] := x;")}`,
      ),
    ).toBe("2 0 0 0 0 0");
  });

  it("a FUNCTION without a result in a test file", () => {
    const pipeline = (body: string): { stdout: string; exitCode: number } =>
      runE2ETestPipeline({
        sourceST: VALUELESS + program("", ";"),
        testST: `TEST 'no result'\nVAR x : INT; END_VAR\n${body}\nEND_TEST`,
        isTestBuild: true,
        tempDirPrefix: "strucpp-calls-t-",
        passSourceAst: true,
      });
    const { stdout, exitCode } = pipeline(
      "Add2(x); Add2(a := x, b := 1); ASSERT_EQ(x, 20);",
    );
    expect(stdout).toContain("1 test, 1 passed, 0 failed");
    expect(exitCode).toBe(0);
    expect(() => pipeline("MOCK_FUNCTION Add2 RETURNS 3; Add2(x);")).toThrow(
      "FUNCTION 'Add2' has no result: MOCK_FUNCTION has none to replace",
    );
  });
});
