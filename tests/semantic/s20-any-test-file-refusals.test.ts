// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 95 review 4: a `--test` file's value for an ANY input (a call of a
 * FUNCTION, an FB local or reached through members, a METHOD, or a store) is
 * refused with one message; `__SYSTEM.TYPE_CLASS` / `__SYSTEM.AnyType` in a
 * test file whose sources use no ANY input name what is missing.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";

const SOURCE = `
FUNCTION FN : DINT
VAR_INPUT v : ANY; END_VAR
FN := v.diSize;
END_FUNCTION
INTERFACE I
METHOD M : DINT
VAR_INPUT a : ANY; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
VAR_INPUT v : ANY; n : INT; END_VAR
METHOD M : DINT
VAR_INPUT a : ANY; END_VAR
M := a.diSize;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
METHOD M : DINT
VAR_INPUT v : ANY; END_VAR
M := v.diSize;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : INT; f : FB; h : H; END_VAR
f(v := i);
END_PROGRAM
`;

const NO_ANY = `
PROGRAM Main
VAR i : INT; END_VAR
i := 1;
END_PROGRAM
`;

/** The errors of a test file over `source`, as `line:column message`. */
const errorsOf = (body: string, source = SOURCE): string[] => {
  const src = compile(source, { isTestBuild: true });
  expect(src.errors).toEqual([]);
  const parsed = parseTestFile(
    `TEST 't'\nVAR m : Main; f : FB; h : H; itf : I; i : INT; z : DINT; END_VAR\n${body}\nEND_TEST\n`,
    "t.st",
  );
  expect(parsed.errors).toEqual([]);
  return analyzeTestFile(
    parsed.testFile!,
    src.symbolTables!,
    src.ast,
  ).errors.map((e) => `${e.line}:${e.column} ${e.message}`);
};

const refused = (input: string): string =>
  `Passing a value to the generic (ANY) input '${input}' is not supported in a test file yet`;

describe("S20 item 95 review 4: ANY inputs in a test file", () => {
  it.each([
    ["a local FB, by name", "f(v := i);", "3:8", "v"],
    ["a local FB, by position", "f(i, 2);", "3:3", "v"],
    ["an FB reached through members", "m.f(v := m.i);", "3:10", "v"],
    ["a METHOD", "z := f.M(i);", "3:10", "a"],
    ["a METHOD of a variable named as its type", "z := h.M(i);", "3:10", "v"],
    ["a METHOD in an ASSERT", "ASSERT_EQ(h.M(i), 2);", "3:15", "v"],
    ["a METHOD reached through members", "z := m.f.M(a := i);", "3:17", "a"],
    ["a METHOD of an INTERFACE", "z := itf.M(i);", "3:12", "a"],
    ["a FUNCTION", "z := FN(i);", "3:9", "v"],
    ["a store into an FB's input", "f.v := i;", "3:1", "v"],
    ["a store reached through members", "m.f.v := i;", "3:1", "v"],
  ])("refuses a value for %s with one message", (_what, body, at, input) => {
    expect(errorsOf(body)).toEqual([`${at} ${refused(input)}`]);
  });

  it("leaves a call that gives the ANY input no value", () => {
    expect(errorsOf("f(n := 3);\nm();")).toEqual([]);
  });

  it.each([
    ["a TEST variable", "t : __SYSTEM.TYPE_CLASS;", "", "__SYSTEM.TYPE_CLASS"],
    ["a descriptor variable", "a : __SYSTEM.AnyType;", "", "__SYSTEM.AnyType"],
    [
      "a value",
      "",
      "i := __SYSTEM.TYPE_CLASS.TYPE_INT;",
      "__SYSTEM.TYPE_CLASS",
    ],
  ])(
    "names what is missing for %s when the sources use no ANY input",
    (_what, vars, body, name) => {
      const src = compile(NO_ANY, { isTestBuild: true });
      const parsed = parseTestFile(
        `TEST 't'\nVAR m : Main; i : INT; ${vars} END_VAR\n${body}\nEND_TEST\n`,
        "t.st",
      );
      const errors = analyzeTestFile(
        parsed.testFile!,
        src.symbolTables!,
        src.ast,
      ).errors.map((e) => e.message);
      expect(errors).toEqual([
        `'${name}' is available in a test file only when the sources use an ANY input`,
      ]);
    },
  );
});
