// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A constant position 0 of MID, DELETE and REPLACE names no character and
 * warns, wherever the call stands; INSERT takes 0 for the front.
 */
import { describe, expect, it } from "vitest";
import {
  analyzeTestFile,
  compile,
  type CompileOptions,
} from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";

type Options = Partial<CompileOptions>;
const warningsOf = (source: string, options: Options = {}): string[] => {
  const { errors, warnings } = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
  });
  expect(errors).toEqual([]);
  return warnings.map((w) => w.message);
};
const main = (
  body: string,
): string => `VAR_GLOBAL CONSTANT Z : INT := 0; N : INT := -2; END_VAR
PROGRAM Main
VAR s, t : STRING; w : WSTRING; v : INT; END_VAR
${body}
END_PROGRAM
`;
const EMPTY =
  "P of MID is 0, but the first character has the position 1: the result is empty";
const front = (name: string): string =>
  `P of ${name} is 0, but the first character has the position 1: ${name} starts at the first character, as with 1`;

describe("a constant position 0", () => {
  it.each([
    ["t := MID(s, 2, 0);", EMPTY],
    ["t := MID(IN := s, P := 0, L := 2);", EMPTY],
    ["t := MID(s, 2, INT#0);", EMPTY],
    ["t := MID(s, 2, 1 - 1);", EMPTY],
    ["t := MID(s, 2, Z);", EMPTY],
    ["w := MID(w, 2, 0);", EMPTY],
    ["v := LEN(MID(s, 2, 0));", EMPTY],
    ["t := DELETE(s, 1, 0);", front("DELETE")],
    ["t := REPLACE(s, 'x', 1, 0);", front("REPLACE")],
  ])("%s warns in every set", (body, message) => {
    for (const options of [{}, { dialect: "iec-3" }, { strict: true }]) {
      expect(warningsOf(main(body), options)).toEqual([message]);
    }
  });

  it.each([
    "t := INSERT(s, 'x', 0);",
    "t := LEFT(s, 0);",
    "t := MID(s, 0, 1);",
    "t := MID(s, 2, 1);",
    "t := MID(s, 2, v);",
  ])("%s does not warn", (body) => {
    expect(warningsOf(main(body))).toEqual([]);
  });

  it("a negative one keeps its message, a named constant too", () => {
    expect(warningsOf(main("t := MID(s, 2, -1); t := MID(s, 2, N);"))).toEqual([
      "P of MID is -1: a negative length or position counts as 0",
      "P of MID is -2: a negative length or position counts as 0",
    ]);
  });

  it("a FUNCTION of the sources keeps its own meaning", () => {
    const own =
      "FUNCTION MID : INT\nVAR_INPUT IN : STRING; L : INT; P : INT; END_VAR\nMID := P;\nEND_FUNCTION\n";
    expect(warningsOf(own + main("v := MID(s, 2, 0);"))).toEqual([]);
  });

  it("warns once in initial values, METHODs and IL", () => {
    expect(
      warningsOf(`VAR_GLOBAL g : STRING := MID('abc', 2, 0); END_VAR
FUNCTION_BLOCK B
VAR s : STRING := DELETE('abc', 1, 0); END_VAR
METHOD PUBLIC M : STRING
M := MID(s, 1, 0);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; END_VAR
b();
END_PROGRAM
`).sort(),
    ).toEqual([front("DELETE"), EMPTY, EMPTY]);
    expect(
      warningsOf(
        "PROGRAM Main\nVAR s : STRING; END_VAR\nLD s\nMID 2, 0\nST s\nEND_PROGRAM\n",
      ),
    ).toEqual([EMPTY]);
  });

  it("warns in a test file", () => {
    const result = compile(main("t := s;"), {
      headerFileName: "generated.hpp",
    });
    const { testFile, errors } = parseTestFile(
      "TEST 'mid'\nVAR s : STRING; END_VAR\ns := MID('ABC', 2, 0);\nEND_TEST\n",
      "a.test.st",
    );
    expect(errors).toEqual([]);
    const analysis = analyzeTestFile(
      testFile!,
      result.symbolTables!,
      result.ast,
    );
    expect(analysis.errors).toEqual([]);
    expect(analysis.warnings.map((w) => w.message)).toEqual([EMPTY]);
  });
});
