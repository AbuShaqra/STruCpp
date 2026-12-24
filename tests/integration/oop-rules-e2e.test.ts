// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: programs the rules for members of a FUNCTION_BLOCK accept, built with
 * g++ and run: SUPER() on exclusive branches, a METHOD with the name of a
 * base's PRIVATE PROPERTY, and PROTECTED METHODs under iec-3.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

describe.skipIf(!hasGpp)("rules for the members of a block", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-oop-rules-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The values of r[0..3] after one run of PROGRAM Main. */
  const run = (source: string, options: Options = {}): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 4; ++i) std::cout << static_cast<int>(p.R.at(i)) << " ";
}`,
      testName: `rules_${n++}`,
    }).trim();
  };
  const main = (vars: string, body: string): string =>
    `PROGRAM Main\nVAR r : ARRAY[0..3] OF INT; ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

  it.each([[{}], [{ dialect: "iec-3" }]])(
    "runs the base's body once by SUPER() (%o)",
    (options) => {
      expect(
        run(
          `FUNCTION_BLOCK FA
VAR_OUTPUT o : INT; END_VAR
o := o + 5;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
VAR_INPUT k : INT; END_VAR
IF k = 0 THEN SUPER(); RETURN; END_IF;
CASE k OF
  1: SUPER(); o := o + 1;
ELSE
  o := o + 100; SUPER();
END_CASE;
END_FUNCTION_BLOCK
${main("x : FB;", "x(0); r[0] := x.o; x(1); r[1] := x.o; x(k := 2, o => r[2]);")}`,
          options,
        ),
      ).toBe("5 11 116 0");
    },
  );

  it("runs a METHOD with the name of a base's PRIVATE PROPERTY or variable", () => {
    expect(
      run(`FUNCTION_BLOCK FA
VAR Y : INT := 7; END_VAR
PROPERTY PRIVATE X : INT
GET
X := 2;
END_GET
END_PROPERTY
METHOD PUBLIC Base : INT
Base := X * 10 + Y;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC X : INT
X := 3;
END_METHOD
METHOD PUBLIC Y : INT
Y := 4;
END_METHOD
END_FUNCTION_BLOCK
${main("b : FB;", "r[0] := b.X(); r[1] := b.Base(); r[2] := b.Y();")}`),
    ).toBe("3 27 4 0");
  });

  const CHAIN = `METHOD M : INT
VAR_INPUT a : INT; END_VAR
M := a + 1;
END_METHOD
METHOD PUBLIC Twice : INT
VAR_INPUT a : INT; END_VAR
Twice := M(a) * 2;
END_METHOD
`;
  const USE = `FUNCTION_BLOCK FB EXTENDS FA
METHOD OVERRIDE M : INT
VAR_INPUT a : INT; END_VAR
M := SUPER.M(a) + 100;
END_METHOD
END_FUNCTION_BLOCK
${main("a : FA; b : FB;", "r[0] := a.Twice(1); r[1] := b.Twice(1);")}`;

  it.each([[{}], [{ dialect: "iec-3" }]])(
    "overrides a METHOD without an access specifier (%o)",
    (options) => {
      expect(
        run(`FUNCTION_BLOCK FA\n${CHAIN}END_FUNCTION_BLOCK\n${USE}`, options),
      ).toBe("4 204 0 0");
    },
  );

  it("overrides one of a library compiled under iec-3", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK FA\n${CHAIN}END_FUNCTION_BLOCK\n`,
          fileName: "lib.st",
        },
      ],
      { name: "rules", version: "1.0.0", namespace: "rules", dialect: "iec-3" },
    );
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(
      JSON.parse(JSON.stringify(lib.archive)) as StlibArchive,
    );
    expect(run(USE, { dialect: "iec-3", libraries: [archive] })).toBe(
      "4 204 0 0",
    );
  });
});
