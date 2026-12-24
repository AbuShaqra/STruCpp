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

const SANITIZE = ["-fsanitize=undefined", "-fno-sanitize-recover=all"];
/** A LINT constant; the minimum has no literal of its own. */
const lint = (v: bigint): string =>
  v === -9223372036854775808n ? "-9223372036854775807 - 1" : String(v);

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
  const texts = (
    vars: string,
    exprs: string[],
    setup = "",
    extraFlags: string[] = [],
  ): string[] => {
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
      extraFlags,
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
    extraFlags?: string[],
  ): void => {
    const got = texts(
      vars,
      table.map(([e]) => e),
      setup,
      extraFlags,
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

  it("STRING_TO_DATE of a text without a number is 0, and no year overflows", () => {
    const zero = "D#1970-01-01";
    check(
      `s : STRING := 'abc'; e : STRING; w : WSTRING := "abc";`,
      [
        [`DATE_TO_STRING(STRING_TO_DATE(s))`, zero],
        [`DATE_TO_STRING(STRING_TO_DATE(e))`, zero],
        [`DATE_TO_STRING(STRING_TO_DATE('D#'))`, zero],
        [`DATE_TO_STRING(WSTRING_TO_DATE(w))`, zero],
        [`LDATE_TO_STRING(STRING_TO_LDATE(s))`, "LDATE#1970-01-01"],
        [`LDATE_TO_STRING(WSTRING_TO_LDATE(w))`, "LDATE#1970-01-01"],
        [`DT_TO_STRING(STRING_TO_DT(s))`, "DT#1970-01-01-00:00:00"],
        [`DATE_TO_STRING(STRING_TO_DATE(' 2024-02-29'))`, "D#2024-02-29"],
        [
          `DT_TO_STRING(STRING_TO_DT(' 2024-02-29-12:30:05'))`,
          "DT#2024-02-29-12:30:05",
        ],
        [`DATE_TO_STRING(STRING_TO_DATE('2024'))`, "D#2024-01-01"],
        // Out of range: any date, with no undefined behaviour
        [
          `INT_TO_STRING(LEN(DATE_TO_STRING(STRING_TO_DATE('9999999999999999999-01-01'))))`,
          "12",
        ],
        [
          `INT_TO_STRING(LEN(DATE_TO_STRING(STRING_TO_DATE('-9999999999999999999-99999999999-99999999999'))))`,
          "12",
        ],
      ],
      undefined,
      SANITIZE,
    );
  });

  it("the text of a negative LTOD and of an LDATE before the year 0 reads back", () => {
    check(
      `t : LTOD; d : LDATE := LDATE#0001-01-01;`,
      [
        [`LTOD_TO_STRING(t - LTIME#1ns)`, "LTOD#-00:00:00.000000001"],
        [`LTOD_TO_STRING(t - LTIME#90m)`, "LTOD#-01:30:00"],
        [
          `WSTRING_TO_STRING(LTOD_TO_WSTRING(t - LTIME#1h500ms))`,
          "LTOD#-01:00:00.5",
        ],
        [`LTOD_TO_STRING(LINT_TO_LTOD(-1))`, "LTOD#-00:00:00.000000001"],
        [
          `LTOD_TO_STRING(LINT_TO_LTOD(-9223372036854775807 - 1))`,
          "LTOD#-2562047:47:16.854775808",
        ],
        [`LDATE_TO_STRING(d - LTIME#366d)`, "LDATE#0000-01-01"],
        [`LDATE_TO_STRING(d - LTIME#400d)`, "LDATE#-0001-11-28"],
        ...[-1n, -5400000000001n, -9223372036854775808n].map(
          (v): [string, string] => [
            `LINT_TO_STRING(LTOD_TO_LINT(STRING_TO_LTOD(LTOD_TO_STRING(LINT_TO_LTOD(${lint(v)})))))`,
            String(v),
          ],
        ),
        ...[
          "LDATE#0000-01-01",
          "LDATE#-0001-12-31",
          "LDATE#-0400-02-29",
          "LDATE#-12345-06-07",
          "LDATE#20000000000000000-05-06",
          "LDATE#-20000000000000000-05-06",
        ].map((v): [string, string] => [
          `LDATE_TO_STRING(STRING_TO_LDATE('${v}'))`,
          v,
        ]),
        ...[0, 366, 367, 400, 106000].map((v): [string, string] => [
          `BOOL_TO_STRING(STRING_TO_LDATE(LDATE_TO_STRING(d - LTIME#${v}d)) = d - LTIME#${v}d)`,
          "TRUE",
        ]),
      ],
      undefined,
      SANITIZE,
    );
  });
});
