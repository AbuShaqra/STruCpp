// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `r REF= 0` (feature reference_zero): a REFERENCE TO set to refer to nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const compiled = (
  source: string,
  features = FEATURES,
): ReturnType<typeof compile> =>
  compile(source, { headerFileName: "generated.hpp", features });

const main = (variables: string, body: string): string => `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; ${variables} END_VAR
${body}
END_PROGRAM
`;

const HOLDER = `TYPE T : STRUCT q : REFERENCE TO INT; END_STRUCT END_TYPE
`;

const BLOCKS = `FUNCTION_BLOCK FC VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK GS
VAR_OUTPUT p : REFERENCE TO INT; s : INT; END_VAR
PROPERTY PUBLIC Cfg : REFERENCE TO INT
GET Cfg REF= p; END_GET
SET s := s + 1; p REF= Cfg; END_SET
END_PROPERTY
METHOD PUBLIC Own
THIS^.p REF= 0;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS GS
METHOD PUBLIC Base
SUPER^.p REF= 0;
END_METHOD
END_FUNCTION_BLOCK
`;

const RUN: Array<[string, string, string]> = [
  [
    "each constant zero, and the variable keeps its value",
    main(
      "q : REFERENCE TO INT; k : INT := 3;",
      ["0", "-0", "INT#5 - 5", "(LWORD#16#0)"]
        .map(
          (zero, i) =>
            `q REF= k; q := q + 1; q REF= ${zero}; IF NOT __ISVALIDREF(q) THEN r[${i}] := k; END_IF`,
        )
        .join("\n"),
    ),
    "4 5 6 7",
  ],
  [
    "a block, an ARRAY, a member and an element",
    BLOCKS +
      HOLDER +
      main(
        "b : REFERENCE TO FC; c : FC; a : REFERENCE TO ARRAY[0..1] OF INT; v : ARRAY[0..1] OF INT; s : T; e : ARRAY[0..1] OF T; k : INT;",
        `b REF= c; b REF= 0; IF NOT __ISVALIDREF(b) THEN r[0] := 1; END_IF
a REF= v; a REF= 0; IF NOT __ISVALIDREF(a) THEN r[1] := 1; END_IF
s.q REF= k; s.q REF= 0; IF NOT __ISVALIDREF(s.q) THEN r[2] := 1; END_IF
e[1].q REF= k; e[1].q REF= 0; IF NOT __ISVALIDREF(e[1].q) THEN r[3] := 1; END_IF`,
      ),
    "1 1 1 1",
  ],
  [
    "a PROPERTY, THIS^ and SUPER^",
    BLOCKS +
      main(
        "f : D; k : INT;",
        `f.Cfg REF= k; f.Cfg REF= 0; IF NOT __ISVALIDREF(f.p) THEN r[0] := 1; END_IF
r[1] := f.s;
f.Cfg REF= k; f.Own(); IF NOT __ISVALIDREF(f.p) THEN r[2] := 1; END_IF
f.Cfg REF= k; f.Base(); IF NOT __ISVALIDREF(f.p) THEN r[3] := 1; END_IF`,
      ),
    "1 2 1 1",
  ],
  [
    "a global and a member of one",
    `${HOLDER}VAR_GLOBAL q : REFERENCE TO INT; s : T; g : INT; END_VAR
` +
      main(
        "",
        `q REF= g; q REF= 0; IF NOT __ISVALIDREF(q) THEN r[0] := 1; END_IF
s.q REF= g; s.q REF= 0; IF NOT __ISVALIDREF(s.q) THEN r[1] := 1; END_IF`,
      ),
    "1 1 0 0",
  ],
];

const messages = (source: string, features?: string[]): string[] =>
  compiled(source, features).errors.map((e) => e.message);

describe("REF= and a constant", () => {
  const NOT_A_VARIABLE =
    "REF= takes a variable, not a constant or an expression";

  it("takes a variable in parentheses, not a constant", () => {
    const store = (source: string): string[] =>
      messages(
        main(
          "q : REFERENCE TO INT; k : INT; END_VAR VAR CONSTANT Z : INT := 0;",
          `q REF= ${source};`,
        ),
      );
    expect(store("(k)")).toEqual([]);
    expect(store("(Z)")).toEqual(["REF= cannot be bound to the constant 'Z'"]);
  });

  it.each(["1", "INT#1", "(0 + 1)", "BOOL#0"])("refuses REF= %s", (source) => {
    expect(
      messages(
        main(
          "q : REFERENCE TO INT; k : INT; END_VAR VAR CONSTANT Z : INT := 0;",
          `q REF= ${source};`,
        ),
      ),
    ).toEqual([NOT_A_VARIABLE]);
  });

  it("refuses it for a REF_TO", () => {
    expect(messages(main("q : REF_TO INT;", "q REF= 0;"))).toEqual([
      NOT_A_VARIABLE,
    ]);
  });

  it("needs the feature reference_zero", () => {
    const source = main("q : REFERENCE TO INT;", "q REF= 0;");
    expect(
      messages(
        source,
        FEATURES.filter((f) => f !== "+reference_zero"),
      ),
    ).toEqual([
      "REF= takes a variable; the constant 0 needs the feature reference_zero",
    ]);
    expect(
      compile(source, {
        dialect: "iec-3",
        features: ["+reference_to", "+ref_assign"],
      }).errors.map((e) => e.message),
    ).toEqual([
      "REF= takes a variable; the constant 0 needs the feature reference_zero",
    ]);
  });
});

describe.skipIf(!hasGpp)("REF= 0", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-refzero-"));
    pchPath = createPCH(tempDir);
  });

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(RUN)("unbinds %s", (name, source, expected) => {
    const result = compiled(source);
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const output = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name.replace(/\W/g, "_"),
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN program;
  program.run();
  for (int i = 0; i < 4; ++i)
    std::cout << (i ? " " : "") << static_cast<int32_t>(program.R[i]);
  return 0;
}
`,
    });
    expect(output.trim()).toBe(expected);
  });
});
