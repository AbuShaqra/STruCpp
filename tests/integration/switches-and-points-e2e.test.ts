// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Characters behind pointers and for library functions, references to pointers
 * as in-outs, names of private members, and MOVE of 0 into a pointer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib, type CompileOptions } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

type Options = Partial<CompileOptions>;
const IEC: Options = { dialect: "iec-3" };
const SETS: Array<[string, Options]> = [
  ["the default set", {}],
  ["the TwinCAT set", TWINCAT_PROFILE],
];

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-points-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

const build = (
  source: string,
  options: Options = {},
  libraries: StlibArchive[] = [],
) =>
  compile(source, { headerFileName: "generated.hpp", libraries, ...options });
const errorsOf = (source: string, options: Options = {}): string[] =>
  build(source, options).errors.map((e) => e.message);

/** The elements of `w : ARRAY[1..n] OF ...` of Main after one call. */
const run = (
  source: string,
  n: number,
  options: Options = {},
  libraries: StlibArchive[] = [],
): string => {
  const result = build(source, options, libraries);
  expect(result.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `points_${count++}`,
    mainCode: `#include <cstdio>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 1; i <= ${n}; i++) std::printf("%lld ", static_cast<long long>(p.W[i]));
}`,
  }).trim();
};
const library = (name: string, source: string, options: Options = {}) => {
  const { archive, errors } = compileStlib(
    [{ source, fileName: `${name}.st` }],
    { name, version: "1.0.0", namespace: name, ...options },
  );
  expect(errors).toEqual([]);
  return archive;
};

describe("characters behind pointers", () => {
  const DECLARATIONS = `FUNCTION F : INT
VAR p, p2 : REF_TO CHAR; q : REF_TO WCHAR; pi : REF_TO INT; i : INT; b : BOOL; aa : REF_TO ARRAY[0..1] OF WCHAR; END_VAR
`;
  const messages = (statement: string, options: Options) =>
    errorsOf(`${DECLARATIONS}${statement}\nEND_FUNCTION`, options);

  it.each([
    [
      "b := p^ < q^;",
      "Cannot compare CHAR with WCHAR; a CHAR compares only with a CHAR",
    ],
    [
      "b := q^ = p^;",
      "Cannot compare WCHAR with CHAR; a WCHAR compares only with a WCHAR",
    ],
    [
      "b := (p^) <> (aa^[0]);",
      "Cannot compare CHAR with WCHAR; a CHAR compares only with a CHAR",
    ],
    ["i := p^ + p2^;", "Operator '+' does not apply to CHAR"],
    [
      "b := LT(p^, q^);",
      "Argument of 'LT' is WCHAR where the others are CHAR; CHAR does not convert implicitly",
    ],
    [
      "b := GT(p^, p2^, q^);",
      "Argument of 'GT' is WCHAR where the others are CHAR; CHAR does not convert implicitly",
    ],
    [
      "b := SEL(b, p^, q^) = 'a';",
      "Argument of 'SEL' is WCHAR where the others are CHAR; CHAR does not convert implicitly",
    ],
  ])("refuses %s in every set", (statement, message) => {
    for (const options of [{}, IEC, TWINCAT_PROFILE] as Options[]) {
      expect(messages(statement, options)).toContain(message);
    }
  });

  it("goes by char_integer_compare for an integer beside one", () => {
    expect(messages("b := pi^ < p^;", {})).toEqual([]);
    expect(messages("b := pi^ < p^;", IEC)).toEqual([
      "Cannot compare INT with CHAR; a CHAR compares only with a CHAR",
    ]);
  });

  it.skipIf(!hasGpp).each(SETS)(
    "compares two of one type in %s",
    (_, options) => {
      expect(
        run(
          `PROGRAM Main
VAR w : ARRAY[1..6] OF BOOL; p, p2 : POINTER TO CHAR; q, q2 : POINTER TO WCHAR; pi : POINTER TO INT;
  a : CHAR := 'a'; h : CHAR := '$F0'; x : WCHAR := "x"; y : WCHAR := "y"; i : INT := 97; END_VAR
p := ADR(a); p2 := ADR(h); q := ADR(x); q2 := ADR(y); pi := ADR(i);
w[1] := p^ < p2^; w[2] := q^ < q2^; w[3] := pi^ = p^; w[4] := pi^ < p2^; w[5] := p2^ > pi^; w[6] := LT(p^, p2^);
END_PROGRAM`,
          6,
          options,
        ),
      ).toBe("1 1 1 1 1 1");
    },
  );

  it.skipIf(!hasGpp)(
    "a character literal is one for a library FUNCTION",
    () => {
      const lib = library(
        "lc",
        `FUNCTION LCMP : INT VAR_INPUT b : CHAR; END_VAR LCMP := BOOL_TO_INT(b = 'a'); END_FUNCTION
FUNCTION WCMP : INT VAR_INPUT b : WCHAR; END_VAR WCMP := BOOL_TO_INT(b = "a"); END_FUNCTION`,
      );
      expect(
        run(
          `PROGRAM Main VAR w : ARRAY[1..4] OF INT; END_VAR
w[1] := LCMP('a'); w[2] := LCMP(b := 'b'); w[3] := WCMP("a"); w[4] := LCMP(SEL(TRUE, 'b', 'a')); END_PROGRAM`,
          4,
          {},
          [lib],
        ),
      ).toBe("1 0 1 1");
    },
  );
});
