// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Constant parts of CONCAT_DATE, CONCAT_DT, CONCAT_LDT, CONCAT_TOD and
 * CONCAT_LTOD that name no date or time of day warn; the value stays.
 */
import { describe, expect, it } from "vitest";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import { parseTestFile } from "../../src/testing/test-parser.js";

const libraries = discoverStlibs(path.resolve(__dirname, "../../libs")).filter(
  (a) => a.manifest.name !== "oscat-basic",
);
type Options = Partial<CompileOptions>;
const build = (source: string, options: Options = {}) => {
  const result = compile(source, {
    headerFileName: "generated.hpp",
    libraries,
    ...options,
  });
  expect(result.errors).toEqual([]);
  return result;
};
const warningsOf = (source: string, options: Options = {}): string[] =>
  build(source, options).warnings.map((w) => w.message);
const main = (
  body: string,
): string => `VAR_GLOBAL CONSTANT FEB : INT := 2; END_VAR
PROGRAM Main
VAR d : DATE; t : TOD; lt : LTOD; dt1 : DT; l : LDT; v : INT; END_VAR
${body}
END_PROGRAM
`;
const date = (what: string): string =>
  `${what}: there is no such date, but the value is calculated with it`;
const time = (what: string): string =>
  `${what}: there is no such time of day, but the value is calculated with it`;

describe("constant parts of a date that does not exist", () => {
  it.each([
    [
      "d := CONCAT_DATE(2023, 2, 29);",
      [date("DAY of CONCAT_DATE is 29, outside 1 to 28 for month 2 of 2023")],
    ],
    [
      "d := CONCAT_DATE(1900, FEB, 29);",
      [date("DAY of CONCAT_DATE is 29, outside 1 to 28 for month 2 of 1900")],
    ],
    [
      "d := CONCAT_DATE(2024, 4, 31);",
      [date("DAY of CONCAT_DATE is 31, outside 1 to 30 for month 4")],
    ],
    [
      "d := CONCAT_DATE(2024, 13, 40);",
      [date("MONTH of CONCAT_DATE is 13, outside 1 to 12")],
    ],
    [
      "d := CONCAT_DATE(2024, v, 0);",
      [date("DAY of CONCAT_DATE is 0, outside 1 to 31")],
    ],
    [
      "d := CONCAT_DATE(v, 2, 30);",
      [date("DAY of CONCAT_DATE is 30, outside 1 to 29 for month 2")],
    ],
    [
      "d := CONCAT_DATE(DAY := 31, MONTH := 6, YEAR := 2024);",
      [date("DAY of CONCAT_DATE is 31, outside 1 to 30 for month 6")],
    ],
    [
      "t := CONCAT_TOD(24, 60, -1, 1000);",
      [
        time("HOUR of CONCAT_TOD is 24, outside 0 to 23"),
        time("MINUTE of CONCAT_TOD is 60, outside 0 to 59"),
        time("SECOND of CONCAT_TOD is -1, outside 0 to 59"),
        time("MILLISECOND of CONCAT_TOD is 1000, outside 0 to 999"),
      ],
    ],
    [
      "lt := CONCAT_LTOD(0, 0, 60, 0);",
      [time("SECOND of CONCAT_LTOD is 60, outside 0 to 59")],
    ],
    [
      "dt1 := CONCAT_DT(2023, 2, 29, 24, 0, 0, 0);",
      [
        date("DAY of CONCAT_DT is 29, outside 1 to 28 for month 2 of 2023"),
        time("HOUR of CONCAT_DT is 24, outside 0 to 23"),
      ],
    ],
    [
      "l := CONCAT_LDT(2023, 0, 1, 0, 0, 0, 0);",
      [date("MONTH of CONCAT_LDT is 0, outside 1 to 12")],
    ],
  ])("%s warns in every set", (body, want) => {
    for (const options of [{}, { dialect: "iec-3" }, { strict: true }]) {
      expect(warningsOf(main(body), options).sort()).toEqual([...want].sort());
    }
  });

  it.each([
    "d := CONCAT_DATE(2024, 2, 29);",
    "d := CONCAT_DATE(2000, 2, 29);",
    "d := CONCAT_DATE(2023, 12, 31);",
    "d := CONCAT_DATE(2023, v, 31);",
    "t := CONCAT_TOD(23, 59, 59, 999);",
    "dt1 := CONCAT_DT(2023, 1, 1, 0, 0, 0, 0);",
  ])("%s does not warn", (body) => {
    expect(warningsOf(main(body))).toEqual([]);
  });

  it("a FUNCTION of the sources keeps its own meaning", () => {
    const own =
      "FUNCTION CONCAT_DATE : DATE\nVAR_INPUT DAY, MONTH, YEAR : INT; END_VAR\nCONCAT_DATE := D#2023-01-01;\nEND_FUNCTION\n";
    expect(warningsOf(own + main("d := CONCAT_DATE(31, 1, 2023);"))).toEqual(
      [],
    );
  });

  const APRIL = date("DAY of CONCAT_DATE is 31, outside 1 to 30 for month 4");

  it("warns once in initial values, METHODs and IL", () => {
    expect(
      warningsOf(`VAR_GLOBAL g : DATE := CONCAT_DATE(2024, 4, 31); END_VAR
FUNCTION_BLOCK B
VAR s : DATE := CONCAT_DATE(2024, 4, 31); END_VAR
METHOD PUBLIC M : DATE
M := CONCAT_DATE(2024, 4, 31);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; END_VAR
b();
END_PROGRAM
`),
    ).toEqual([APRIL, APRIL, APRIL]);
    expect(
      warningsOf(
        "PROGRAM Main\nVAR d : DATE; END_VAR\nLD 2024\nCONCAT_DATE 4, 31\nST d\nEND_PROGRAM\n",
      ),
    ).toEqual([APRIL]);
  });

  it("warns in a test file", () => {
    const result = build(main("v := 1;"));
    const { testFile, errors } = parseTestFile(
      "TEST 'date'\nVAR d : DATE; END_VAR\nd := CONCAT_DATE(2024, 4, 31);\nEND_TEST\n",
      "a.test.st",
    );
    expect(errors).toEqual([]);
    const analysis = analyzeTestFile(
      testFile!,
      result.symbolTables!,
      result.ast,
    );
    expect(analysis.errors).toEqual([]);
    expect(analysis.warnings.map((w) => w.message)).toEqual([APRIL]);
  });
});
