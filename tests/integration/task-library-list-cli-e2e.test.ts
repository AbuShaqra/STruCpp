// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Global variable lists and variables of one name in the libraries of a
 * group, SINGLE tasks, the spelling of library members in messages, and what
 * the command line refuses.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileLibraries } from "../../src/index.js";
import type { CompileResult } from "../../src/types.js";
import type { CompileLibrariesResult } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = [
  "+named_global_lists",
  "+library_namespaces",
  "+qualified_only_attribute",
  "+string_length_expressions",
];

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-lists-cli-"));
  if (hasGpp) pchPath = createPCH(tempDir);
});
afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("Lists and variables two libraries of a group both have", () => {
  /** A group of the libraries LibX, LibY and so on, by their files. */
  const group = (
    libraries: Record<string, Record<string, string>>,
    features = FEATURES,
  ): CompileLibrariesResult =>
    compileLibraries(
      {
        libraries: Object.entries(libraries).map(([name, files]) => ({
          name,
          files: Object.keys(files).map((file) => `${name}/${file}`),
        })),
      },
      Object.entries(libraries).flatMap(([library, files]) =>
        Object.entries(files).map(([file, source]) => ({
          library,
          fileName: `${library}/${file}`,
          source,
        })),
      ),
      { features },
    );
  const texts = (list: ReadonlyArray<{ message: string }> = []): string[] =>
    list.map((e) => e.message);
  /** `r[0]`, `r[1]`, ... after one cycle of `body` with the group's archives. */
  const run = (
    built: CompileLibrariesResult,
    name: string,
    count: number,
    body: string,
  ): string => {
    expect(texts(built.errors)).toEqual([]);
    const result: CompileResult = compile(
      `PROGRAM Main VAR r : ARRAY[0..${count - 1}] OF INT; END_VAR ${body} END_PROGRAM`,
      {
        libraries: built.archives,
        features: FEATURES,
        headerFileName: "generated.hpp",
      },
    );
    expect(texts(result.errors)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (int)p.R[i];
}`,
    }).trim();
  };

  it.runIf(hasGpp).each([
    ["plain", ""],
    ["qualified_only", "{attribute 'qualified_only'} "],
  ])(
    "keep each library's own, %s",
    (what, mark) => {
      const files = (n: number): Record<string, string> => ({
        "GVL.st": `${mark}VAR_GLOBAL both : INT := ${n}0; a : ARRAY[0..3] OF INT := [${n}, 2, 3, 4]; b : FB_${n}; i${n} : INT := 1; END_VAR\n`,
        "GC.st": `${mark}VAR_GLOBAL CONSTANT N : INT := ${n}; END_VAR\n`,
        "pous.st": `FUNCTION_BLOCK FB_${n} VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT M := ${n}00; END_METHOD
o := i + ${n};
END_FUNCTION_BLOCK
FUNCTION Bounds${n} : INT VAR x : ARRAY[0..GC.N] OF INT; s : STRING(GC.N); END_VAR s := CONCAT('abc', 'def');
Bounds${n} := TO_INT(UPPER_BOUND(x, 1)) * 10 + TO_INT(LEN(s));
END_FUNCTION
FUNCTION Read${n} : INT VAR both : INT := 1000; END_VAR Read${n} := GVL.both + both + GVL.a[GVL.i${n} - 1]; END_FUNCTION
FUNCTION Call${n} : INT GVL.b(i := 5); Call${n} := GVL.b.o + GVL.b.M(); END_FUNCTION
FUNCTION Local${n} : INT VAR GVL : FB_${n}; END_VAR GVL(i := 7); Local${n} := GVL.o; END_FUNCTION
`,
      });
      const built = group({
        LibX: files(1),
        LibY: files(2),
        LibZ: {
          "z.st":
            "FUNCTION Fz : INT Fz := LibX.GVL.both * 100 + LibY.GVL.both; END_FUNCTION\n",
        },
      });
      expect(texts(built.warnings)).toEqual([]);
      const output = run(
        built,
        `lists-${what}`,
        9,
        `r[0] := Bounds1(); r[1] := Bounds2(); r[2] := Read1(); r[3] := Read2();
r[4] := Call1(); r[5] := Call2(); r[6] := Local1(); r[7] := Local2(); r[8] := Fz();`,
      );
      expect(output).toBe("11 22 1011 1022 106 207 8 9 1020");
    },
    120000,
  );

  it.runIf(hasGpp)(
    "are reached bare: an instance, its METHOD and a FOR variable",
    () => {
      const files = (n: number): Record<string, string> => ({
        [`L${n}.st`]: `FUNCTION_BLOCK FBi${n} VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT M := ${n}0; END_METHOD
o := ${n};
END_FUNCTION_BLOCK
VAR_GLOBAL inst : FBi${n}; N : INT; END_VAR
FUNCTION Fi${n} : INT inst(); Fi${n} := inst.o + inst.M(); FOR N := 1 TO 3 DO ; END_FOR; Fi${n} := Fi${n} + N * 100; END_FUNCTION
`,
      });
      const built = group({ LibX: files(1), LibY: files(2) });
      expect(run(built, "bare", 2, "r[0] := Fi1(); r[1] := Fi2();")).toBe(
        "411 422",
      );
    },
    120000,
  );

  const lists = {
    LibX: { "GVL.st": "VAR_GLOBAL xv : INT := 1; END_VAR\n" },
    LibY: { "GVL.st": "VAR_GLOBAL yv : INT := 2; END_VAR\n" },
  };
  const third = (value: string) =>
    group({
      ...lists,
      LibZ: { "z.st": `FUNCTION Fz : INT Fz := ${value}; END_FUNCTION\n` },
    });

  it("warns where a third library names one bare", () => {
    const built = third("GVL.xv");
    expect(texts(built.errors)).toEqual([]);
    expect(texts(built.warnings)).toEqual([
      "'GVL' is ambiguous: the libraries 'LibX' and 'LibY' declare it, and the bare name takes the declaration of 'LibX', the first loaded. Write LibX.GVL or LibY.GVL to choose one",
    ]);
  });

  it("names the list as declared where it lacks a variable", () => {
    expect(texts(third("LibY.GVL.xv").errors)).toEqual([
      "'xv' is not a variable of global variable list 'GVL'",
    ]);
  });

  it("still refuses one list name in two files of one library", () => {
    const built = group({
      LibX: {
        "GVL.st": "VAR_GLOBAL xv : INT := 1; END_VAR\n",
        "sub/GVL.st": "VAR_GLOBAL yv : INT := 2; END_VAR\n",
      },
    });
    expect(texts(built.errors)).toEqual([
      expect.stringMatching(/^Global variable list 'GVL' is declared in both/),
    ]);
  });
});
