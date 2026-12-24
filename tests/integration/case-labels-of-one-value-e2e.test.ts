// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * CASE labels that share a value without both being integer literals:
 * enumeration values, computed labels and characters. The first one runs.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TYPES =
  "TYPE EC : (c1, c2, c3); EA : (a1 := 1, a2 := 1, a3); EB : EC; END_TYPE\n";
const program = (variable: string, labels: string): string =>
  `PROGRAM Main VAR r : INT; ${variable} END_VAR CASE i OF ${labels} ELSE r := 9; END_CASE; END_PROGRAM\n`;
const overlap = (label: string): string =>
  `CASE label ${label} overlaps an earlier label; only the first that matches runs`;

/** Name, variable, labels, warned label, result. */
const CASES: Array<[string, string, string, string, string]> = [
  ["one value twice", "i : EC;", "EC.c1: r := 1; EC.c1: r := 2;", "C1", "1"],
  ["in one list", "i : EC;", "c1, EC.c1: r := 1;", "C1", "1"],
  ["through an alias", "i : EB;", "EB.c1: r := 1; EC.c1: r := 2;", "C1", "1"],
  ["two equal values", "i : EA;", "EA.a1: r := 1; EA.a2: r := 2;", "A2", "1"],
  [
    "a value after the shared ones",
    "i : EA := a3;",
    "EA.a1: r := 1; EA.a2: r := 2; EA.a3: r := 3;",
    "A2",
    "3",
  ],
  ["a computed label", "i : INT := 2;", "2: r := 1; 1 + 1: r := 2;", "2", "1"],
];
const CHARS: typeof CASES = [
  [
    "a character twice",
    "i : CHAR := CHAR#'a';",
    "'a': r := 1; 'a': r := 2;",
    "CHAR#'a'",
    "1",
  ],
  [
    "a character in a range",
    "i : CHAR := CHAR#'b';",
    "'a': r := 1; 'a'..'c': r := 2;",
    "CHAR#'a'..CHAR#'c'",
    "2",
  ],
];

describe("CASE labels of one value", () => {
  it("are an error under --strict", () => {
    const errors = (labels: string): string[] =>
      compile(program("i : INT;", labels), { strict: true }).errors.map(
        (e) => e.message,
      );
    expect(errors("2: r := 1; 1 + 1: r := 2;")).toEqual([
      "Duplicate CASE label 2",
    ]);
    expect(errors("2: r := 1; 1 + 2: r := 2;")).toEqual([]);
  });

  describe.skipIf(!hasGpp)("run the first", () => {
    let dir = "";
    let pch = "";
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-case-labels-"));
      pch = createPCH(dir);
    });
    afterAll(() => {
      if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
    });
    let count = 0;
    const run = (result: ReturnType<typeof compile>): string =>
      compileAndRunStandalone({
        tempDir: dir,
        pchPath: pch,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `case${count++}`,
        mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); }\n`,
      }).trim();

    it.each([...CASES, ...CHARS])(
      "%s",
      (_name, variable, labels, warned, r) => {
        const result = compile(TYPES + program(variable, labels), {
          headerFileName: "generated.hpp",
        });
        expect(result.errors).toEqual([]);
        expect(result.warnings.map((w) => w.message)).toEqual([
          overlap(warned),
        ]);
        expect(run(result)).toBe(r);
      },
    );

    it("of an enumeration of a library", () => {
      const { archive, errors } = compileStlib(
        [{ fileName: "l.st", source: TYPES }],
        { name: "LE", version: "1.0.0", namespace: "le" },
      );
      expect(errors).toEqual([]);
      const result = compile(
        program("i : EA;", "EA.a1: r := 1; EA.a2: r := 2;"),
        { headerFileName: "generated.hpp", libraries: [archive] },
      );
      expect(result.errors).toEqual([]);
      expect(run(result)).toBe("1");
    });
  });
});
