// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Syntax errors that reach past an unused declaration (it stands inside another
 * one, or leaves a comment, pragma or literal open), and quotes never closed.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyze, compile, type CompileOptions } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";

const TWINCAT = (
  JSON.parse(
    readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f}`);
const SETS: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", { features: TWINCAT }],
];
const TC: Partial<CompileOptions> = { features: TWINCAT };

const G = "FUNCTION G : INT\nG := 1;\nEND_FUNCTION\n";
const VARS = "VAR n : INT; s : STRING; END_VAR\n";
const main = (body: string): string =>
  `PROGRAM Main\n${VARS}${body}\nEND_PROGRAM\n`;

const errors = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] =>
  compile(source, options).errors.map(
    (e) => `${e.line}:${e.column} ${e.message}`,
  );

describe("a declaration in the middle of another", () => {
  it.each<[string, string, string]>([
    [
      "a PROGRAM's body",
      main(`n := 1;\n${G}n := 2;`),
      "4:1 Expected `END_PROGRAM`, found `FUNCTION`.",
    ],
    [
      "an IF",
      main(`IF n = 0 THEN\n${G}n := 2; END_IF`),
      "4:1 Expected `END_IF`, found `FUNCTION`.",
    ],
    [
      "an expression",
      main(`n := 1 +\n${G}2;`),
      "4:1 Unexpected `FUNCTION` after `+` while parsing an expression.",
    ],
    [
      "a VAR block",
      `PROGRAM Main\nVAR n : INT;\n${G}m : INT; END_VAR\nn := 1;\nEND_PROGRAM\n`,
      "3:1 Expected `END_VAR`, found `FUNCTION`.",
    ],
    [
      "a STRUCT",
      `TYPE S : STRUCT a : INT;\n${G}b : INT; END_STRUCT END_TYPE\n${main("n := 1;")}`,
      "2:1 Expected `END_STRUCT`, found `FUNCTION`.",
    ],
    [
      "a VAR_GLOBAL",
      `VAR_GLOBAL g1 : INT;\n${G}g2 : INT; END_VAR\n${main("n := 1;")}`,
      "2:1 Expected `END_VAR`, found `FUNCTION`.",
    ],
    [
      "a used FUNCTION",
      `FUNCTION F : INT\nF := 1;\n${G}F := 2;\nEND_FUNCTION\n${main("n := F();")}`,
      "3:1 Expected `END_FUNCTION`, found `FUNCTION`.",
    ],
    [
      "a TYPE in a PROGRAM",
      main("n := 1;\nTYPE A : INT; END_TYPE\nn := 2;"),
      "4:1 Expected `END_PROGRAM`, found `TYPE`.",
    ],
    [
      "an INTERFACE in a PROGRAM",
      main("n := 1;\nINTERFACE I\nEND_INTERFACE\nn := 2;"),
      "4:1 Expected `END_PROGRAM`, found `INTERFACE`.",
    ],
    [
      "a FUNCTION with an error of its own",
      main("n := 1;\nFUNCTION G : INT\nG := ;\nEND_FUNCTION\nn := 2;"),
      "4:1 Expected `END_PROGRAM`, found `FUNCTION`.",
    ],
    [
      "a PROGRAM without its END",
      `PROGRAM Main\n${VARS}n := 1;\n${G}`,
      "4:1 Expected `END_PROGRAM`, found `FUNCTION`.",
    ],
  ])("is an error in every set: %s", (_name, source, first) => {
    for (const [name, options] of SETS) {
      expect(errors(source, options)[0], name).toBe(first);
    }
    expect(analyze(source, TC).errors[0]?.message).toBe(
      first.replace(/^\S+ /, ""),
    );
  });

  it("is one of its own at the opening keyword between declarations", () => {
    const result = compile(`TYPE : INT; END_TYPE\n${G}${main("n := 1;")}`, TC);
    expect(result.errors).toEqual([]);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

describe("an open comment, pragma or literal in an unused declaration", () => {
  it.each<[string, string, string]>([
    ["comment", "(* open", "Unclosed block comment"],
    ["C comment", "/* open", "Unclosed block comment"],
    ["pragma", "{ open", "Unterminated pragma: '{' has no closing '}'"],
    [
      "literal",
      "G := LEN('open);",
      "No ' closes the literal that starts here ($' is a quote inside a literal; write $$ for a dollar sign)",
    ],
  ])("stays an error: %s", (_name, text, message) => {
    const source = `FUNCTION G : INT\nG := 1; ${text}\nEND_FUNCTION\n${main("n := 1;")}`;
    for (const [name, options] of SETS) {
      expect(
        compile(source, options).errors.map((e) => e.message),
        name,
      ).toContain(message);
    }
  });

  it("stays an error where a later literal closes it", () => {
    const source = `FUNCTION G : INT\nG := LEN('open);\nEND_FUNCTION\n${main("s := 'x';")}`;
    expect(errors(source, TC)[0]).toMatch(/^2:10 The literal that starts here/);
  });
});

describe("a quote never closed", () => {
  const message = (line: number, quote = "'"): string =>
    `The literal that starts here runs on to line ${line}, where the source goes wrong: its closing ${quote} seems to be missing ($${quote} is a quote inside a literal; write $$ for a dollar sign)`;

  it("is reported where it stands, not at the next literal", () => {
    for (const [name, options] of SETS) {
      const found = errors(main("s := 'abc;\n\n\ns := 'x';"), options);
      expect(found[0], name).toBe(`3:6 ${message(6)}`);
      expect(found.join(), name).not.toContain("\n");
      expect(errors(main("s := 'abc;\n\ns := '';"), options)[0], name).toBe(
        `3:6 ${message(5)}`,
      );
    }
    expect(errors(main('s := "abc;\n\ns := "x";'))[0]).toBe(
      `3:6 ${message(5, '"')}`,
    );
  });

  it("is reported so in a test file", () => {
    const found = parseTestFile(
      "TEST 'T'\nVAR s : STRING; END_VAR\ns := 'abc;\ns := 'x';\nEND_TEST\n",
      "t.st",
    ).errors;
    expect(found[0]).toMatchObject({ line: 3, column: 6, message: message(4) });
  });

  it("is not suspected of an error elsewhere", () => {
    expect(errors(main("s := 'a\nb';\nn := ;"))).toEqual([
      "5:6 Unexpected `;` after `:=` while parsing an expression.",
    ]);
  });
});
