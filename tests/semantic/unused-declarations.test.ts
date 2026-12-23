// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Feature unused_declarations: errors in what no PROGRAM reaches are warnings
 * and that code is left out. What counts as reached is as TwinCAT 4026 has it.
 */
import { describe, expect, it } from "vitest";
import { analyze, compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const FEATURES = [
  "+unused_declarations",
  "+pointer_to",
  "+reference_to",
  "+named_global_lists",
];
const BAD = "VAR i : INT; END_VAR\ni := nope;\n";
const A = `FUNCTION_BLOCK A\n${BAD}END_FUNCTION_BLOCK\n`;
const program = (variables = "", body = ""): string =>
  `PROGRAM Main\nVAR n : INT; ${variables} END_VAR\nn := 1; ${body}\nEND_PROGRAM\n`;
const note = (text: string): string =>
  ` (a warning: no PROGRAM uses ${text}, so it is not compiled)`;
const UNDECLARED = "Undeclared variable 'nope'";

const check = (
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[]; code: string } => {
  const r = compile(source, { features: FEATURES, ...options });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
    code: r.headerCode,
  };
};

describe("errors in declarations no PROGRAM uses", () => {
  it.each<[string, string, string[]]>([
    ["a body", A, [UNDECLARED + note("FUNCTION_BLOCK 'A'")]],
    [
      "a FUNCTION",
      `FUNCTION F : INT\n${BAD}END_FUNCTION\n`,
      [UNDECLARED + note("FUNCTION 'F'")],
    ],
    [
      "a STRUCT",
      "TYPE T : STRUCT x : Missing; END_STRUCT END_TYPE\n",
      ["Undefined type 'Missing' in STRUCT 'T'" + note("TYPE 'T'")],
    ],
    [
      "a block only an unused one uses",
      `${A}FUNCTION_BLOCK B\nVAR a1 : A; END_VAR\na1();\nEND_FUNCTION_BLOCK\n`,
      [UNDECLARED + note("FUNCTION_BLOCK 'A'")],
    ],
    [
      "errors of two stages",
      `FUNCTION_BLOCK B\nVAR x : Missing; END_VAR\nEND_FUNCTION_BLOCK\n${A}`,
      [
        "Undefined type 'Missing' in FUNCTION_BLOCK 'B'" +
          note("FUNCTION_BLOCK 'B'"),
        UNDECLARED + note("FUNCTION_BLOCK 'A'"),
      ],
    ],
  ])("are warnings: %s", (_, source, warnings) => {
    const r = check(source + program());
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual(warnings);
    expect(r.code).toContain("class Program_MAIN");
    expect(r.code).not.toMatch(/class (A|B)\b/);
    expect(
      compile(source + program(), { features: ["+pointer_to"] }).success,
    ).toBe(false);
  });

  it.each([
    ["an instance", "a1 : A;"],
    ["a POINTER TO", "p : POINTER TO A;"],
    ["a REFERENCE TO", "r : REFERENCE TO A;"],
    ["an ARRAY", "x : ARRAY[0..1] OF A;"],
  ])("stay errors where a PROGRAM has %s", (_, variables) => {
    expect(check(A + program(variables)).errors).toEqual([UNDECLARED]);
  });

  it.each([
    [
      "a base",
      `${A}FUNCTION_BLOCK B EXTENDS A\nEND_FUNCTION_BLOCK\n${program("b1 : B;")}`,
    ],
    [
      "a field",
      `${A}TYPE T : STRUCT f : A; END_STRUCT END_TYPE\n${program("t1 : T;")}`,
    ],
    [
      "a METHOD nobody calls",
      `FUNCTION_BLOCK A\nMETHOD M : INT\nM := nope;\nEND_METHOD\nEND_FUNCTION_BLOCK\n${program("a1 : A;")}`,
    ],
    [
      "a local of a METHOD nobody calls",
      `${A}FUNCTION_BLOCK B\nMETHOD M : INT\nVAR a1 : A; END_VAR\nEND_METHOD\nEND_FUNCTION_BLOCK\n${program("b1 : B;")}`,
    ],
  ])("stay errors through %s", (_, source) => {
    expect(check(source).errors).toEqual([UNDECLARED]);
  });

  it("follows global lists as a whole", () => {
    const sources = (main: string): string[] =>
      check(main, {
        fileName: "Main.st",
        additionalSources: [
          {
            fileName: "GVL.st",
            source: "VAR_GLOBAL g1 : INT; g2 : A; END_VAR",
          },
          { fileName: "A.st", source: A },
        ],
      }).errors;
    expect(sources(program())).toEqual([]);
    expect(sources(program("", "n := GVL.g1;"))).toEqual([UNDECLARED]);
    expect(sources(program("", "n := g1;"))).toEqual([UNDECLARED]);
  });

  it("keeps the errors of used code, beside the warnings", () => {
    const r = check(A + program("", "n := other;"));
    expect(r.errors).toEqual(["Undeclared variable 'other'"]);
    expect(r.warnings).toEqual([UNDECLARED + note("FUNCTION_BLOCK 'A'")]);
  });

  it("changes nothing without a PROGRAM, or for a syntax error", () => {
    expect(check(A).errors).toEqual([UNDECLARED]);
    expect(
      check(
        `FUNCTION_BLOCK A\nVAR i : INT; END_VAR\ni := ;\nEND_FUNCTION_BLOCK\n${program()}`,
      ).errors,
    ).not.toEqual([]);
  });

  it("takes no declaration for unused where a syntax error may hide its use", () => {
    const r = check(
      `${A}PROGRAM Main\nVAR x : ; f : A; END_VAR\nf();\nEND_PROGRAM\n`,
    );
    expect(r.errors).toContain(UNDECLARED);
    expect(r.warnings).toEqual([]);
  });

  it.each([
    ["a global list", "VAR_GLOBAL e : (RED, GREEN); z : NOTYPE; END_VAR\n"],
    [
      "a STRUCT",
      "TYPE S : STRUCT e : (RED, GREEN); z : NOTYPE; END_STRUCT END_TYPE\n",
    ],
  ])("counts a value of an inline enumeration in %s as a use", (_, source) => {
    const r = check(program("", "n := GREEN;"), {
      additionalSources: [{ fileName: "GVL.st", source }],
    });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/^Undefined type 'NOTYPE'/);
    expect(r.warnings).toEqual([]);
  });

  it("reports nothing twice", () => {
    const pragma = check(
      `FUNCTION_BLOCK A\n{foo bar}\n${BAD}END_FUNCTION_BLOCK\n${program()}`,
    );
    expect(pragma.warnings).toEqual([
      "Pragma ignored: {foo bar}",
      UNDECLARED + note("FUNCTION_BLOCK 'A'"),
    ]);
    const line = check(
      "FUNCTION F : INT F := nope; END_FUNCTION PROGRAM Main VAR n : INT; END_VAR n := nope2; END_PROGRAM\n",
    );
    expect(line.errors).toEqual(["Undeclared variable 'nope2'"]);
    expect(line.warnings).toEqual([UNDECLARED + note("FUNCTION 'F'")]);
  });

  it("counts the names a test build is given", () => {
    const run = (usedNames?: string[]): string[] =>
      check(A + program(), {
        isTestBuild: true,
        ...(usedNames !== undefined ? { usedNames } : {}),
      }).errors;
    expect(run()).toEqual([UNDECLARED]);
    expect(run(["a"])).toEqual([UNDECLARED]);
    expect(run(["Main"])).toEqual([]);
  });

  it("leaves the declarations in an analysis for editors", () => {
    const r = analyze(A + program(), { features: FEATURES });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(1);
    expect(r.ast?.functionBlocks.map((f) => f.name)).toEqual(["A"]);
  });
});
