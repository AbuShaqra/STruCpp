// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Feature unused_declarations: a syntax error in a declaration no PROGRAM
 * reaches is a warning, and the declaration is left out.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { analyze, compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = [
  "+unused_declarations",
  "+pointer_to",
  "+st_actions",
  "+named_global_lists",
  "+qualified_only_attribute",
];
const INIT =
  "Expected at least one entry while parsing a variable initializer; found `;`.";
const VALUE = "Unexpected `;` after `:=` while parsing an expression.";
const note = (text: string): string =>
  ` (a warning: no PROGRAM uses ${text}, so it is not compiled)`;
const UNUSED = `FUNCTION_BLOCK Unused
VAR x : INT := ; END_VAR
END_FUNCTION_BLOCK
`;
const main = (variables = "", body = ""): string => `PROGRAM Main
VAR n : INT; ${variables} END_VAR
n := 1; ${body}
END_PROGRAM
`;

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

describe("syntax errors in declarations no PROGRAM uses", () => {
  it.each<[string, string, string[]]>([
    ["a declaration", UNUSED, [INIT + note("FUNCTION_BLOCK 'Unused'")]],
    [
      "a METHOD",
      "FUNCTION_BLOCK FINAL U\nMETHOD M : INT\nM := ;\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
      [VALUE + note("FUNCTION_BLOCK 'U'")],
    ],
    [
      "an ACTION outside its block",
      "FUNCTION_BLOCK U\nVAR x : INT; END_VAR\nEND_FUNCTION_BLOCK\nACTION U.Act:\nx := ;\nEND_ACTION\n",
      [VALUE + note("FUNCTION_BLOCK 'U'")],
    ],
    [
      "a FUNCTION",
      "FUNCTION Fu : INT\nFu := ;\nEND_FUNCTION\n",
      [VALUE + note("FUNCTION 'Fu'")],
    ],
    [
      "a TYPE, beside a used one",
      "TYPE G : (Ga, Gb); END_TYPE\n{attribute 'qualified_only'}\nTYPE T : (Ta := ); END_TYPE\n",
      [
        "Unexpected `)` after `:=` while parsing an expression." +
          note("TYPE 'T'"),
      ],
    ],
    [
      "a block an unused one uses",
      `${UNUSED}FUNCTION_BLOCK K\nVAR u : Unused; END_VAR\nu();\nEND_FUNCTION_BLOCK\n`,
      [INIT + note("FUNCTION_BLOCK 'Unused'")],
    ],
    [
      "beside another error",
      `${UNUSED}FUNCTION FU : INT\nFU := nope;\nEND_FUNCTION\n`,
      [
        INIT + note("FUNCTION_BLOCK 'Unused'"),
        "Undeclared variable 'nope'" + note("FUNCTION 'FU'"),
      ],
    ],
  ])("are warnings in %s", (_name, source, warnings) => {
    for (const text of [source + main(), main() + source]) {
      const r = check(text);
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual(warnings);
      expect(r.code).toContain("class Program_MAIN");
      expect(r.code).not.toMatch(/class (UNUSED|U|K)\b/);
    }
  });

  it.each<[string, string, string]>([
    ["a used block", UNUSED + main("u : Unused;"), INIT],
    [
      "one used through another's POINTER TO",
      `${UNUSED}FUNCTION_BLOCK K\nVAR p : POINTER TO Unused; END_VAR\nEND_FUNCTION_BLOCK\n${main("k1 : K;")}`,
      INIT,
    ],
    [
      "one a global names",
      `${UNUSED}VAR_GLOBAL g : Unused; END_VAR\n${main()}`,
      INIT,
    ],
    [
      "a TYPE used by its value",
      `TYPE G : (Ga, Gb := ); END_TYPE\n${main("", "n := Ga;")}`,
      "Unexpected `)` after `:=` while parsing an expression.",
    ],
    ["the PROGRAM", main("", "n := ;"), VALUE],
    [
      "a block without its END",
      `FUNCTION_BLOCK Unused\nVAR x : INT; END_VAR\n${main()}`,
      "Expected `END_FUNCTION_BLOCK`, found `PROGRAM`.",
    ],
    ["a source without a PROGRAM", UNUSED, INIT],
  ])("stay errors in %s", (_name, source, message) => {
    const r = check(source);
    expect(r.errors).toContain(message);
    expect(r.warnings.filter((w) => w.includes("a warning:"))).toEqual([]);
  });

  it("stay errors without the feature", () => {
    for (const options of [
      { features: [] },
      { features: [], dialect: "iec-3" },
    ]) {
      expect(check(UNUSED + main(), options).errors).toContain(INIT);
    }
  });

  it("stay errors in used code, beside the warnings", () => {
    const r = check(UNUSED + main("", "n := ;"));
    expect(r.errors).toEqual([VALUE]);
    expect(r.warnings).toEqual([INIT + note("FUNCTION_BLOCK 'Unused'")]);
  });

  it("are found in their own file, at their place", () => {
    const r = compile(main(), {
      features: FEATURES,
      fileName: "Main.st",
      additionalSources: [{ fileName: "Unused.st", source: UNUSED }],
    });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toMatchObject([
      { file: "Unused.st", line: 2, column: 16, severity: "warning" },
    ]);
  });

  it("count the names a test build is given", () => {
    const options = { isTestBuild: true };
    expect(check(UNUSED + main(), options).errors).toContain(INIT);
    expect(
      check(UNUSED + main(), { ...options, usedNames: ["Unused"] }).errors,
    ).toContain(INIT);
    expect(
      check(UNUSED + main(), { ...options, usedNames: ["Main"] }).errors,
    ).toEqual([]);
  });

  it("are warnings in an editor, which keeps the declaration", () => {
    const r = analyze(UNUSED + main(), { features: FEATURES });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      INIT + note("FUNCTION_BLOCK 'Unused'"),
    ]);
    expect(r.ast?.functionBlocks.map((b) => b.name)).toEqual(["UNUSED"]);
  });
});

describe.skipIf(!hasGpp)("a program beside an unused syntax error", () => {
  let tempDir: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-unparsed-"));
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("builds and runs", () => {
    const r = compile(UNUSED + main("", "n := n + 4;"), {
      features: FEATURES,
      headerFileName: "generated.hpp",
    });
    expect(r.errors).toEqual([]);
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath: createPCH(tempDir),
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "unparsed",
        mainCode:
          "#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); std::cout << (int)p.N; }",
      }),
    ).toBe("5");
  });
});
