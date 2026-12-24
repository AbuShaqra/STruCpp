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

  it("STRING_TO_* reads the text of a literal, and only the part that is one", () => {
    const ints: [string, string, string][] = [
      ["INT", "1_000", "1000"],
      ["INT", "-1_000", "-1000"],
      ["INT", "+12", "12"],
      ["INT", " 12abc", "12"],
      ["INT", "1__000", "1"],
      ["INT", "1_", "1"],
      ["INT", "_1", "0"],
      ["INT", "- 1", "0"],
      ["INT", "abc", "0"],
      ["INT", "", "0"],
      ["INT", "16#FF", "255"],
      ["INT", "16#ff", "255"],
      ["INT", "-16#1_0", "-16"],
      ["INT", "16#FFFF", "-1"],
      ["INT", "16#", "16"],
      ["INT", "16#G", "16"],
      ["INT", "2#", "2"],
      ["INT", "2#102", "2"],
      ["INT", "8#7_7", "63"],
      ["INT", "8#8", "8"],
      ["INT", "10#5", "10"],
      ["INT", "0x10", "0"],
      ["SINT", "2#0111_1111", "127"],
      ["DINT", "16#7FFF_FFFF", "2147483647"],
      ["LINT", "-9223372036854775808", "-9223372036854775808"],
      ["LINT", "9223372036854775808", "9223372036854775807"],
      ["LINT", "-99999999999999999999", "-9223372036854775808"],
      ["USINT", "16#FF", "255"],
      ["UINT", "65_535", "65535"],
      ["UDINT", "-1", "4294967295"],
      ["ULINT", "18_446_744_073_709_551_615", "18446744073709551615"],
      ["ULINT", "99999999999999999999", "18446744073709551615"],
      ["BYTE", "2#1010", "10"],
      ["WORD", "16#FFFF", "65535"],
      ["DWORD", "16#FFFF_FFFF", "4294967295"],
      ["LWORD", "16#FFFF_FFFF_FFFF_FFFF", "18446744073709551615"],
    ];
    const reals: [string, string][] = [
      ["1_000.5", "1000.5"],
      ["-1_0.2_5e1_0", "-102500000000"],
      ["1.5E-3", "0.0015"],
      ["1e+300", "1e+300"],
      ["2.5e", "2.5"],
      ["2.5e+", "2.5"],
      ["7", "7"],
      [".5", "0.5"],
      ["0x1p3", "0"],
      ["inf", "0"],
      ["nan", "0"],
      ["abc", "0"],
      ["-.", "0"],
      ["", "0"],
    ];
    check(
      "",
      [
        ...ints.flatMap(([type, text, value]): [string, string][] => [
          [`${type}_TO_STRING(STRING_TO_${type}('${text}'))`, value],
          [`${type}_TO_STRING(WSTRING_TO_${type}("${text}"))`, value],
        ]),
        ...reals.flatMap(([text, value]): [string, string][] => [
          [`LREAL_TO_STRING(STRING_TO_LREAL('${text}'))`, value],
          [`LREAL_TO_STRING(WSTRING_TO_LREAL("${text}"))`, value],
        ]),
        [`REAL_TO_STRING(STRING_TO_REAL('1_000.5'))`, "1000.5"],
        [`TIME_TO_STRING(STRING_TO_TIME('T#1_000ms'))`, "T#1s"],
        [`TIME_TO_STRING(STRING_TO_TIME('T#1h_3_0m'))`, "T#1h30m"],
        [`LTIME_TO_STRING(STRING_TO_LTIME('T#1.5_0_1s'))`, "LTIME#1s501ms"],
        [`LTIME_TO_STRING(STRING_TO_LTIME('-1_000us'))`, "LTIME#-1ms"],
        [
          `LTOD_TO_STRING(STRING_TO_LTOD('LTOD#01:02:03.000_5'))`,
          "LTOD#01:02:03.0005",
        ],
      ],
      undefined,
      SANITIZE,
    );
  });

  it("LEN and FIND stay at 32767 past it", () => {
    check(
      "a : STRING(40000); w : WSTRING(33000); b : STRING(32767); i : DINT;",
      [
        [`INT_TO_STRING(LEN(a))`, "32767"],
        [`BOOL_TO_STRING(LEN(a) > 0)`, "TRUE"],
        [`INT_TO_STRING(FIND(a, 'z'))`, "32767"],
        [`INT_TO_STRING(FIND(a, 'y'))`, "0"],
        [`INT_TO_STRING(LEN(w))`, "32767"],
        [`INT_TO_STRING(FIND(w, "z"))`, "32767"],
        [`INT_TO_STRING(FIND(w, "y"))`, "0"],
        [`INT_TO_STRING(LEN(b))`, "32767"],
        [`RIGHT(a, 2)`, "xz"],
      ],
      `a := 'x'; FOR i := 1 TO 15 DO a := CONCAT(a, a); END_FOR; b := a; a := CONCAT(a, LEFT(a, 7231)); a := CONCAT(a, 'z');
w := "x"; FOR i := 1 TO 15 DO w := CONCAT(w, w); END_FOR; w := CONCAT(w, LEFT(w, 231)); w := CONCAT(w, "z");`,
    );
  });
});

describe("a STRING longer than an INT counts", () => {
  const PAST =
    /^A W?STRING of \d+ characters is longer than LEN and FIND can count/;
  const warnings = (
    source: string,
    options: Parameters<typeof compile>[1] = {},
  ): string[] => {
    const result = compile(source, options);
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return result.warnings
      .filter((w) => PAST.test(w.message))
      .sort((a, b) => a.line - b.line)
      .map((w) => `${w.line}: ${w.message.split(" is ")[0]}`);
  };

  it("warns once at each declaration, whatever declares it", () => {
    expect(
      warnings(`TYPE
A : STRING(40000);
S : STRUCT t : WSTRING[32768]; END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT N : DINT := 50000; END_VAR
VAR_GLOBAL g : STRING(N); END_VAR
FUNCTION F : STRING(40001)
VAR_INPUT i : STRING(40002); END_VAR
F := i;
END_FUNCTION
FUNCTION_BLOCK B
VAR p, q : ARRAY[0..1] OF STRING(40003); END_VAR
METHOD M : INT
VAR_IN_OUT x : STRING(40004); END_VAR
M := 0;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : A; s : S; f1 : B; ok : STRING(32767); w : WSTRING(32767); d : STRING; END_VAR
END_PROGRAM`),
    ).toEqual([
      "2: A STRING of 40000 characters",
      "3: A WSTRING of 32768 characters",
      "6: A STRING of 50000 characters",
      "7: A STRING of 40001 characters",
      "8: A STRING of 40002 characters",
      "12: A STRING of 40003 characters",
      "14: A STRING of 40004 characters",
    ]);
  });

  it("warns for a length a supplied constant gives", () => {
    const main = "PROGRAM Main\nVAR s : STRING(N); END_VAR\nEND_PROGRAM";
    expect(warnings(main, { globalConstants: { N: 40000 } })).toEqual([
      "2: A STRING of 40000 characters",
    ]);
    expect(warnings(main, { globalConstants: { N: 100 } })).toEqual([]);
  });
});
