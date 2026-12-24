/**
 * E2E: values given to ARRAY[*] and STRUCT parameters, library blocks two
 * tasks run, the qualifiers of a file-level VAR_GLOBAL, forcing from a
 * source-level debugger, the retain table in flash, and the messages of a few
 * conversions.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

type Options = Parameters<typeof compile>[1];

const errorsOf = (source: string, options: Options = {}): string[] =>
  compile(source, options).errors.map((e) => e.message);
const warningsOf = (source: string, options: Options = {}): string[] =>
  compile(source, options).warnings.map((e) => e.message);

const ARRAY_PARAMETERS = `TYPE
  S1 : STRUCT m : INT; END_STRUCT;
  Open : ARRAY[*] OF INT;
END_TYPE
FUNCTION FV : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
FV := a[LOWER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FN : INT
VAR_INPUT a : Open; END_VAR
FN := a[UPPER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FF : INT
VAR_INPUT a : ARRAY[0..1] OF INT; END_VAR
FF := a[1];
END_FUNCTION
FUNCTION FIO : INT
VAR_IN_OUT a : ARRAY[*] OF INT; END_VAR
FIO := a[LOWER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FC : INT
VAR_IN_OUT CONSTANT a : ARRAY[*] OF INT; END_VAR
FC := a[LOWER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FCF : INT
VAR_IN_OUT CONSTANT a : ARRAY[0..1] OF INT; END_VAR
FCF := a[0];
END_FUNCTION
FUNCTION FST : INT
VAR_IN_OUT CONSTANT a : S1; END_VAR
FST := a.m;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD PUBLIC M : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
M := a[LOWER_BOUND(a, 1)];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  x : INT := 6; h : FB; fa : ARRAY[0..1] OF FB; s : S1 := (m := 9);
  ar : ARRAY[0..1] OF INT := [3, 4]; r : REF_TO INT; ra : REF_TO ARRAY[0..1] OF INT;
  o : ARRAY[0..9] OF INT;
END_VAR
`;

describe("a value that is no array given to an array parameter", () => {
  const refused: Array<[string, string]> = [
    [
      "FV(5)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FV(a := x + 1)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FV(-x)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FV('abc')",
      "Cannot pass a value of type STRING to input 'a', which takes an ARRAY",
    ],
    [
      "FV(x.0)",
      "Cannot pass a value of type BOOL to input 'a', which takes an ARRAY",
    ],
    ["FV(REF(x))", "Cannot pass an address to input 'a', which takes an ARRAY"],
    ["FV(NULL)", "Cannot pass NULL to input 'a', which takes an ARRAY"],
    [
      "FV(r^)",
      "VAR_INPUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type INT",
    ],
    [
      "FN(5)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    ["FF(NULL)", "Cannot pass NULL to input 'a', which takes an ARRAY"],
    [
      "h.M(5)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "fa[0].M(a := x + 1)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FIO(r^)",
      "VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type INT",
    ],
    [
      "FIO(s)",
      "VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type S1",
    ],
    [
      "FC(5)",
      "Cannot pass a value of type INT to VAR_IN_OUT 'a', which takes an ARRAY",
    ],
    [
      "FC(ABS(x))",
      "Cannot pass a value of type INT to VAR_IN_OUT 'a', which takes an ARRAY",
    ],
    [
      "FC(s)",
      "VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type S1",
    ],
    [
      "FCF(x + 1)",
      "Cannot pass a value of type INT to VAR_IN_OUT 'a', which takes an ARRAY",
    ],
    [
      "FST(x)",
      "VAR_IN_OUT 'a' of type S1 cannot be bound to a variable of type INT",
    ],
    [
      "FST(ar)",
      "VAR_IN_OUT 'a' of type S1 cannot be bound to a variable of type ARRAY[0..1] OF INT",
    ],
  ];
  it.each(refused)("refuses %s", (call, message) => {
    expect(errorsOf(`${ARRAY_PARAMETERS}x := ${call};\nEND_PROGRAM\n`)).toEqual(
      [message],
    );
  });

  it("refuses a pointer given to an ARRAY[*] in-out", () => {
    const errors = errorsOf(`${ARRAY_PARAMETERS}x := FIO(r);\nEND_PROGRAM\n`);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(
      "cannot be bound to a variable of type REF_TO INT",
    );
  });
});

describeIfGpp("array arguments at run time", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-arrayargs-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("passes arrays, lists and arrays behind a pointer", () => {
    const result = compile(
      `${ARRAY_PARAMETERS}ra := REF(ar);
o[0] := FV(ar); o[1] := FV([7, 8]); o[2] := FV(ra^); o[3] := FN((ar));
o[4] := FIO(ra^); o[5] := FC([5, 6]); o[6] := FCF(ar); o[7] := FST(s);
o[8] := fa[0].M(ar); o[9] := FC(ra^);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "array_arguments",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 10; ++i) std::cout << static_cast<int>(p.O[i]) << '|';
}
`,
    });
    expect(out.trim()).toBe("3|7|3|4|3|5|3|9|3|3|");
  });
});
