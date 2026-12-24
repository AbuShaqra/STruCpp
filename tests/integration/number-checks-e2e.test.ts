// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Checks of numbers: bit operators on a REAL, LTIME arguments, subrange bounds
 * in parentheses, untyped constants of functions, and literals of dates,
 * durations and REALs that do not exist or do not fit.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const SETS: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", { features: TWINCAT }],
];

const program = (vars: string, body = "", units = ""): string =>
  `${units}\nPROGRAM Main VAR ${vars} END_VAR ${body} END_PROGRAM\n`;

const messages = (
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } => {
  const result = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
  });
  return {
    errors: result.errors.map((e) => e.message),
    warnings: result.warnings.map((e) => e.message),
  };
};

/** The only error of `source` in every set matches `text`. */
const refusedEverywhere = (source: string, text: RegExp): void => {
  for (const [name, options] of SETS) {
    const { errors } = messages(source, options);
    expect(errors, `${name}: ${source}`).toHaveLength(1);
    expect(errors[0], `${name}: ${source}`).toMatch(text);
  }
};

/** `source` gives neither an error nor a warning in any set. */
const cleanEverywhere = (source: string): void => {
  for (const [name, options] of SETS) {
    expect(messages(source, options), `${name}: ${source}`).toEqual({
      errors: [],
      warnings: [],
    });
  }
};

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-number-checks-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir !== "") fs.rmSync(tempDir, { recursive: true, force: true });
});

let runs = 0;
/** The elements of `r`, an ARRAY[0..count-1] OF LINT or ULINT, after one scan. */
const values = (
  source: string,
  count: number,
  options: Partial<CompileOptions> = {},
): string[] => {
  const result = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
  });
  expect(result.errors.map((e) => e.message)).toEqual([]);
  const prints = Array.from(
    { length: count },
    (_, i) => `std::cout << p.R[${i}].get() << "\\n";`,
  ).join(" ");
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); ${prints} }`,
    testName: `number_checks_${runs++}`,
  }).split("\n");
};

describe("subrange bounds with parentheses", () => {
  it.runIf(hasGpp)("takes them in every declaration", () => {
    const units = `
VAR_GLOBAL CONSTANT K : ARRAY[0..1] OF INT := [6, 7]; END_VAR
TYPE S1 : INT(MAX(1, 2)..5); S2 : INT(-(1 + 1)..5); S3 : INT((1 + 1)..(2 + 3)) := 4; END_TYPE
TYPE T : STRUCT f : INT((3 + 4)..9); END_STRUCT END_TYPE
FUNCTION F : INT VAR_INPUT x : INT((1 + 1)..5); END_VAR F := x; END_FUNCTION`;
    expect(
      values(
        program(
          `r : ARRAY[0..7] OF LINT; a : S1; b : S2; c : S3; d : T; e : INT((1 + 1)..5);
           f1 : ARRAY[0..1] OF INT(MIN(8, 9)..(10)); g : INT(((3))..4) := 4; h : INT(-(1)..(1));`,
          `r[0] := a; r[1] := b; r[2] := c; r[3] := d.f; r[4] := e; r[5] := f1[1]; r[6] := g; r[7] := h + F(3);`,
          units,
        ),
        8,
        { features: ["+inline_subranges"] },
      ),
    ).toEqual(["2", "-2", "4", "7", "2", "8", "4", "2"]);
  });

  it("still tells a typed enumeration from a subrange", () => {
    cleanEverywhere(
      program(
        "e : E;",
        "e := E#k2;",
        "TYPE E : (k1 := (1 + 1), k2 := 5); END_TYPE",
      ),
    );
  });
});
