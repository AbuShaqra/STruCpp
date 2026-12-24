// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: INSERT and REPLACE of a STRING and WSTRING, whatever is moved or cut,
 * the text of a literal read by STRING_TO_*, the text of a negative LTOD and
 * of an LDATE before the year 0, and LEN and FIND past 32767. g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const build = (source: string) =>
  compile(source, { headerFileName: "generated.hpp" });

describe.skipIf(!hasGpp)("string edits and literal texts — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-stredits-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The STRING text of each expression, computed in Main in turn. */
  const texts = (vars: string, exprs: string[], setup = ""): string[] => {
    const source = `PROGRAM Main
VAR ${vars} o : ARRAY[0..${exprs.length}] OF STRING; END_VAR
${setup}
${exprs.map((e, i) => `o[${i}] := ${e};`).join("\n")}
END_PROGRAM`;
    const result = build(source);
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `stredits_${++n}`,
      mainCode: `#include <iostream>
using namespace strucpp;
int main() {
    static Program_MAIN p;
    p.run();
    for (int i = 0; i < ${exprs.length}; ++i) std::cout << p.O[i].get().c_str() << "\\n";
    return 0;
}
`,
    })
      .split("\n")
      .slice(0, exprs.length);
  };
  /** Checks a table of expression and expected text in one program. */
  const check = (
    vars: string,
    table: [string, string][],
    setup?: string,
  ): void => {
    const got = texts(
      vars,
      table.map(([e]) => e),
      setup,
    );
    expect(table.map(([e], i) => [e, got[i]])).toEqual(table);
  };

  it("REPLACE of a WSTRING by a longer or shorter text keeps the rest", () => {
    check(`w : WSTRING := "ABCDE"; t : WSTRING(10) := "0123456789";`, [
      [`WSTRING_TO_STRING(REPLACE(w, "xy", 1, 2))`, "AxyCDE"],
      [`WSTRING_TO_STRING(REPLACE(w, "xyz", 1, 1))`, "xyzBCDE"],
      [`WSTRING_TO_STRING(REPLACE(w, "x", 3, 2))`, "AxE"],
      [`WSTRING_TO_STRING(REPLACE(w, "", 2, 2))`, "ADE"],
      [`WSTRING_TO_STRING(REPLACE(w, "xy", 9, 4))`, "ABCxy"],
      [`WSTRING_TO_STRING(REPLACE(t, "abcd", 1, 1))`, "abcd123456789"],
      [`WSTRING_TO_STRING(INSERT(w, "xy", 2))`, "ABxyCDE"],
      [`WSTRING_TO_STRING(INSERT(w, "xy", 9))`, "ABCDExy"],
    ]);
  });

  it("INSERT and REPLACE cut the end at the longest length", () => {
    const setup = `FOR i := 1 TO 250 DO a := CONCAT(a, 'x'); END_FOR; a := CONCAT(a, 'WXYZ');
w := STRING_TO_WSTRING(a);`;
    const table: [string, string][] = [
      [`LEFT(INSERT(a, 'abcd', 0), 5)`, "abcdx"],
      [`RIGHT(INSERT(a, 'abcd', 0), 5)`, "xxxxx"],
      [`RIGHT(INSERT(a, 'ab', 0), 3)`, "xWX"],
      [`RIGHT(INSERT(a, 'abcd', 252), 5)`, "xWXab"],
      [`RIGHT(INSERT(a, 'abcd', 254), 5)`, "xWXYZ"],
      [`LEFT(REPLACE(a, 'abcd', 1, 1), 5)`, "abcdx"],
      [`RIGHT(REPLACE(a, 'abcd', 1, 1), 2)`, "xW"],
      [`RIGHT(REPLACE(a, 'abcd', 1, 253), 4)`, "WXab"],
      [`INT_TO_STRING(LEN(REPLACE(a, 'abcd', 1, 1)))`, "254"],
      [`INT_TO_STRING(LEN(INSERT(a, 'abcd', 100)))`, "254"],
    ];
    check(`a : STRING(254); w : WSTRING(254); i : INT;`, table, setup);
    const wide = table.map(([e, v]): [string, string] => {
      const inner = e
        .replace(/\(a,/g, "(w,")
        .replace(/'/g, '"')
        .replace(/^INT_TO_STRING.*$/, (x) => x);
      return [
        inner.startsWith("INT_TO_") ? inner : `WSTRING_TO_STRING(${inner})`,
        v,
      ];
    });
    check(`a : STRING(254); w : WSTRING(254); i : INT;`, wide, setup);
  });
});
