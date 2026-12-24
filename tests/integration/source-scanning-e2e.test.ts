// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Quotes, comment marks and line ends inside pragmas, comments and inline C++:
 * they change nothing in the source around them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { tokenize, uppercaseSource } from "../../src/frontend/lexer.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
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

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-scanning-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir !== "") fs.rmSync(tempDir, { recursive: true, force: true });
});

const program = (body: string): string =>
  `PROGRAM Main VAR r : ARRAY[0..3] OF DINT; s : STRING; w : WSTRING; x : INT; END_VAR\n${body}\nEND_PROGRAM\n`;

let runs = 0;
/** r[0] after one scan. */
const run = (source: string, options: Partial<CompileOptions> = {}): string => {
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
    mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  std::cout << static_cast<long long>(p.R[0].get()) << std::endl;
}
`,
    testName: `scan_${runs++}`,
  }).trim();
};

const BODIES: Array<[string, string, string]> = [
  ["a quote", "{don't} s := 'abc'; r[0] := FIND('ABC', s) + 1;", "1"],
  ["a double quote", '{5" pipe} w := "abc"; r[0] := FIND("ABC", w) + 1;', "1"],
  ["an address", "{ see http://x } if x = 0 then r[0] := 2; end_if", "2"],
  ["comment marks", "{ (* } r[0] := 3; {*) }", "3"],
  ["an open comment", "{ a (* b } r[0] := 4; { c /* d }", "4"],
  ["an escaped quote", "{ '$' } r[0] := 5;", "5"],
  ["external in a longer word", "{externally_visible} r[0] := 6;", "6"],
  ["external and a digit", "{external2 r} r[0] := 7;", "7"],
  ["a // comment ended by a lone CR", "// c\rr[0] := 8;", "8"],
  ["the same with a quote", "// don't\rs := 'abc'; r[0] := LEN(s);", "3"],
  [
    "a C++ comment ended by a lone CR",
    "{external int q = 5; // don't\r q = 9;\r r[0] = q; }",
    "9",
  ],
  ["a digit separator", "{external r[0] = 1'000 + 7; }", "1007"],
  [
    "a character after a number",
    "{external r[0] = 1 + (u8'}' == '}') + L'\\''; }",
    "41",
  ],
  [
    "a raw string",
    '{external r[0] = sizeof(R"(a"})") + sizeof(u8R"x()"})x"); }',
    "8",
  ],
];

describe.skipIf(!hasGpp)("text inside pragmas and comments", () => {
  for (const [name, body, value] of BODIES) {
    it(name, () => {
      const source = program(body.replace(/\br\[0\] =(?!=)/g, "R[0] ="));
      for (const [set, options] of SETS) {
        const result = compile(source, options);
        expect(
          result.errors.map((e) => e.message),
          set,
        ).toEqual([]);
      }
      expect(run(source)).toBe(value);
    });
  }

  it("a whole source with lone CR line ends", () => {
    const source = program(
      "// don't\nIF x = 0 THEN // c\nr[0] := 1; END_IF",
    ).replace(/\n/g, "\r");
    expect(run(source)).toBe("1");
  });
});

describe("the scanners", () => {
  it("keep the case of literals, comments and inline C++, and the length", () => {
    const text = "{don't} ab (* c *) 'd' {external e 1'0} ßı // f\rgh";
    expect(uppercaseSource(text)).toBe(
      "{DON'T} AB (* c *) 'd' {EXTERNAL e 1'0} ßı // f\rGH",
    );
  });

  it("report an open comment at its line whatever ends the lines", () => {
    for (const end of ["\n", "\r\n", "\r"]) {
      const { errors } = tokenize(["{don't}", "// it's", "  (* x"].join(end));
      expect(errors.map((e) => [e.line, e.column, e.message])).toEqual([
        [3, 3, "Unclosed block comment"],
      ]);
    }
  });

  it("report inline C++ without its end once", () => {
    expect(tokenize("{external f((*p));").errors.map((e) => e.message)).toEqual(
      ["Unterminated pragma: '{' has no closing '}'"],
    );
  });

  it("read a test file alike", () => {
    const { testFile, errors } = parseTestFile(
      "TEST 'T'\nVAR s : STRING; END_VAR\n{don't} s := 'abc';\nASSERT_EQ(s, 'abc');\nEND_TEST\n",
      "t.st",
    );
    expect(errors).toEqual([]);
    expect(JSON.stringify(testFile)).not.toContain("'ABC'");
  });

  it("find a declaration under its attribute with lone CR line ends", () => {
    const source =
      "{attribute 'qualified_only'}\r// don't\rTYPE E1 : (Aa, Bb); END_TYPE\rPROGRAM Main VAR e : E1; END_VAR\re := Aa;\rEND_PROGRAM\r";
    const result = compile(source);
    expect(result.warnings.map((w) => w.message)).toEqual([]);
    expect(result.errors.map((e) => e.line)).toEqual([5]);
  });
});
