// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a library's enumeration with values past 2^53: the archive records
 * them exactly, and a program finds its members and their numbers.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const LIBRARY = `VAR_GLOBAL CONSTANT K : LINT := 9007199254740991; END_VAR
TYPE
  EB : LINT (A := 9007199254740993, B, C := 5);
  EU : ULINT (UA := 18446744073709551615, UB := 1);
  EN : LINT (NA := -9007199254740995, NB);
  EK : LINT (KA := K + 2, KB);
  ES : LINT (SA := 9007199254740991, SB, SC);
END_TYPE
FUNCTION FB1 : EB
FB1 := EB#B;
END_FUNCTION
`;
const PROGRAM = `TYPE Mine : LINT (MA := A + 1, MB := B + 1, MC := KB); END_TYPE
VAR_GLOBAL CONSTANT GK : LINT := EB#A; END_VAR
PROGRAM Main
VAR r : ARRAY[0..10] OF LINT; u : ULINT; e : EB := EB#B; END_VAR
r[0] := TO_LINT(e); e := A; r[1] := TO_LINT(e); r[2] := TO_LINT(FB1());
u := TO_ULINT(UA);
r[3] := TO_LINT(EN#NB); r[4] := TO_LINT(KA); r[5] := TO_LINT(ES#SC); r[6] := GK;
r[7] := TO_LINT(Mine#MA); r[8] := TO_LINT(MB); r[9] := TO_LINT(MC);
CASE e OF A: r[10] := 1; C: r[10] := 2; END_CASE
END_PROGRAM
`;
const EXPECTED =
  "9007199254740994 9007199254740993 9007199254740994 -9007199254740994 9007199254740993 9007199254740993 9007199254740993 9007199254740994 9007199254740995 9007199254740994 1 18446744073709551615";

const library = () => {
  const built = compileStlib([{ source: LIBRARY, fileName: "l.st" }], {
    name: "l",
    version: "1.0.0",
    namespace: "l",
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
};

describe("a library's enumeration values past 2^53", () => {
  it("are recorded exactly, the others as numbers", () => {
    const { types } = library().manifest;
    const membersOf = (name: string) =>
      types.find((t) => t.name === name)?.members;
    expect(membersOf("EB")).toEqual([
      { name: "A", value: "9007199254740993" },
      { name: "B" },
      { name: "C", value: 5 },
    ]);
    expect(membersOf("EU")?.[0]?.value).toBe("18446744073709551615");
    expect(membersOf("EN")?.[0]?.value).toBe("-9007199254740995");
    expect(membersOf("EK")?.[0]?.value).toBe("9007199254740993");
    expect(membersOf("ES")?.[0]?.value).toBe(9007199254740991);
  });

  it("are names of the enumeration, and no others are", () => {
    const errors = compile(
      "PROGRAM Main\nVAR e : EB; END_VAR\ne := EB#B;\ne := EB#Nope;\nEND_PROGRAM\n",
      { libraries: [library()] },
    ).errors;
    expect(errors.map((e) => e.line)).toEqual([4]);
  });
});

describe.skipIf(!hasGpp)("a program using them (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-wide-enum-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each([true, false])(
    "gets their numbers, from a library: %s",
    (lib) => {
      const result = compile(lib ? PROGRAM : LIBRARY + PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: lib ? [library()] : [],
      });
      expect(result.errors.map((e) => e.message)).toEqual([]);
      const output = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `wide_enum_${lib}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 11; i++) std::cout << p.R[i].get() << " ";
  std::cout << p.U.get();
  return 0;
}`,
      });
      expect(output).toBe(EXPECTED);
    },
    60_000,
  );
});
