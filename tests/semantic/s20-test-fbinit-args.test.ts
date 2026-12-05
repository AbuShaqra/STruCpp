// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 5: init arguments in a test file's SETUP and TEST VARs are checked
 * as a POU's are, with the same messages at the test file's lines.
 */
import { describe, it, expect } from "vitest";
import { analyzeTestFile, compile, parseTestFile } from "../../src/index.js";

const SOURCE = `FUNCTION_BLOCK Counter
VAR_OUTPUT Count : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; start : INT; END_VAR
Count := start;
END_METHOD
END_FUNCTION_BLOCK
`;

function diagnostics(test: string, fbInit: boolean): string[] {
  const features = fbInit ? ["fb_init"] : [];
  const source = compile(SOURCE, { features });
  const parsed = parseTestFile(test, "t.test.st", { features });
  expect(parsed.errors).toEqual([]);
  return analyzeTestFile(
    parsed.testFile!,
    source.symbolTables!,
    source.ast,
  ).errors.map((e) => `${e.file}:${e.line}:${e.column} ${e.message}`);
}

const inBoth = (decl: string): string =>
  `SETUP\nVAR sc : ${decl}; END_VAR\nEND_SETUP\nTEST 't'\nVAR lc : ${decl}; END_VAR\nASSERT_TRUE(TRUE);\nEND_TEST\n`;

describe("init arguments in a test file (feature fb_init)", () => {
  it("accepts a named argument the FB_init declares", () => {
    expect(diagnostics(inBoth("Counter(start := 9)"), true)).toEqual([]);
  });

  it("refuses a positional argument", () => {
    expect(diagnostics(inBoth("Counter(9)"), true)).toEqual([
      "t.test.st:2:18 Init arguments must be named: write 'input := value'",
      "t.test.st:5:18 Init arguments must be named: write 'input := value'",
    ]);
  });

  it("refuses a name the FB_init does not declare", () => {
    expect(diagnostics(inBoth("Counter(strat := 9)"), true)).toEqual([
      "t.test.st:2:18 'Counter' has no FB_init input 'STRAT'",
      "t.test.st:5:18 'Counter' has no FB_init input 'STRAT'",
    ]);
  });

  it("refuses an undeclared variable in a value", () => {
    expect(diagnostics(inBoth("Counter(start := nope)"), true)).toEqual([
      "t.test.st:2:27 Undeclared variable 'nope'",
      "t.test.st:5:27 Undeclared variable 'nope'",
    ]);
  });

  it("accepts a SETUP variable in a TEST's init argument", () => {
    expect(
      diagnostics(
        "SETUP\nVAR n : INT := 4; END_VAR\nEND_SETUP\nTEST 't'\nVAR lc : Counter(start := n); END_VAR\nASSERT_TRUE(TRUE);\nEND_TEST\n",
        true,
      ),
    ).toEqual([]);
  });

  it("refuses init arguments on what is no FUNCTION_BLOCK", () => {
    expect(
      diagnostics(
        "TEST 't'\nVAR i : INT(start := 1); END_VAR\nASSERT_TRUE(TRUE);\nEND_TEST\n",
        true,
      ),
    ).toEqual([
      "t.test.st:2:12 Init arguments need a FUNCTION_BLOCK instance, but 'i' is of type 'INT'",
    ]);
  });
});

describe("init arguments in a test file without fb_init", () => {
  it("reports only the feature, not an undeclared value, as in a POU", () => {
    const errors = diagnostics(
      "TEST 't'\nVAR lc : Counter(start := nope); END_VAR\nASSERT_TRUE(TRUE);\nEND_TEST\n",
      false,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(
      /^t\.test\.st:2:17 The init argument list of 'lc' needs the feature fb_init/,
    );
  });

  it("refuses the argument list, as in a POU", () => {
    const errors = diagnostics(inBoth("Counter(start := 9)"), false);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(
      /^t\.test\.st:2:17 The init argument list of 'sc' needs the feature fb_init/,
    );
    expect(errors[1]).toMatch(
      /^t\.test\.st:5:17 The init argument list of 'lc' needs the feature fb_init/,
    );
  });
});
