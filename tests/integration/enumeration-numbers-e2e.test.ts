// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of enum_as_number (an enumeration's number in CASE, FOR, REAL and the
 * numeric standard functions) and strict_enumerations (`{attribute 'strict'}`).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const profile = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf8",
  ),
) as { features: string[] };
const FEATURES = profile.features.map((f) => `+${f.replace(/^\+/, "")}`);
const without = (id: string): string[] =>
  FEATURES.filter((f) => f !== `+${id}`);

const errorsOf = (
  source: string,
  features: string[] | "iec-3" = FEATURES,
  libraries: StlibArchive[] = [],
): string[] =>
  compile(source, {
    ...(features === "iec-3" ? { dialect: "iec-3" } : { features }),
    libraries,
  }).errors.map((e) => e.message);

const program = (vars: string, body: string): string =>
  `TYPE E : (E0, E1, E5 := 5); END_TYPE
PROGRAM Main
VAR e : E; i : INT; x : REAL; b : BOOL; ${vars} END_VAR
${body}
END_PROGRAM
`;

const STRICT = `{attribute 'strict'}
TYPE ES : (S0, S1, S5 := 5); END_TYPE
`;
const strict = (body: string, vars = ""): string =>
  `${STRICT}TYPE EA : (A0, A1, A7 := 7); END_TYPE
TYPE ST : STRUCT e : ES; END_STRUCT END_TYPE
FUNCTION FE : INT
VAR_INPUT e : ES; END_VAR
END_FUNCTION
FUNCTION FIO : INT
VAR_IN_OUT e : ES; END_VAR
END_FUNCTION
FUNCTION FO : INT
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION
VAR_GLOBAL CONSTANT K1 : INT := 1; K3 : INT := 3; END_VAR
PROGRAM Main
VAR e, e2 : ES; a : EA; i : INT; b : BOOL; s : ST; w : ARRAY[0..5] OF INT; ${vars} END_VAR
${body}
END_PROGRAM
`;

describe("enum_as_number and strict_enumerations in the checker", () => {
  it.each([
    "CASE e OF 1: i := 1; END_CASE",
    "CASE i OF E1: i := 1; END_CASE",
    "FOR e := E0 TO E5 DO ; END_FOR",
    "x := e;",
    "i := ABS(e);",
    "i := SEL(b, e, i);",
  ])("accepts %s with enum_as_number only", (body) => {
    expect(errorsOf(program("", body))).toEqual([]);
    expect(errorsOf(program("", body), without("enum_as_number"))).not.toEqual(
      [],
    );
    expect(errorsOf(program("", body), "iec-3")).not.toEqual([]);
  });

  it("keeps the enumeration where every value is of it", () => {
    expect(
      errorsOf(program("e2 : E;", "e := MAX(e, e2); e := SEL(b, e, E5);")),
    ).toEqual([]);
  });

  it.each([
    ["e := 3;", "Cannot store 3 in ES"],
    ["e := K3;", "Cannot store 3 in ES"],
    ["e := i;", "Cannot store a value of INT in ES"],
    ["e := a;", "Cannot store a value of EA in ES"],
    ["e := A7;", "Cannot store 7 in ES"],
    ["e := TO_INT(e);", "Cannot store a value of INT in ES"],
    ["e := SEL(b, e, 1);", "Cannot store a value of INT in ES"],
    ["s.e := i;", "Cannot store a value of INT in ES"],
    ["i := FE(3);", "Cannot store 3 in ES"],
    ["i := FIO(i);", "Cannot store a value of INT in ES"],
    ["i := FO(o => e);", "Cannot store a value of INT in ES"],
    ["CASE e OF 3: i := 1; END_CASE", "Cannot store 3 in ES"],
    ["i := e + 1;", "Operator '+' cannot be applied to ES"],
    ["i := -e;", "Operator '-' cannot be applied to ES"],
    ["i := w[e * 2];", "Operator '*' cannot be applied to ES"],
  ])("refuses %s for a strict enumeration", (body, message) => {
    const errors = errorsOf(strict(body));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(message);
    expect(errorsOf(strict(body), without("strict_enumerations"))).toEqual([]);
  });

  it("refuses an initial value that is no value of a strict enumeration", () => {
    expect(errorsOf(strict("", "z : ES := 3;"))).toHaveLength(1);
    expect(errorsOf(strict("", "z : ST := (e := 3);"))).toHaveLength(1);
    // TwinCAT does not check an array's elements: a warning
    const array = compile(strict("", "z : ARRAY[0..1] OF ES := [1, 3];"), {
      features: FEATURES,
    });
    expect(array.errors).toEqual([]);
    expect(
      array.warnings.filter((w) => w.message.includes("Cannot store 3 in ES")),
    ).toHaveLength(1);
  });

  it("ignores the attribute with a warning without the feature", () => {
    for (const options of [
      { features: without("strict_enumerations") },
      { dialect: "iec-3" },
    ]) {
      const result = compile(`${STRICT}PROGRAM Main END_PROGRAM\n`, options);
      expect(result.errors).toEqual([]);
      expect(
        result.warnings.filter((w) => w.message.includes("Pragma ignored")),
      ).toHaveLength(1);
    }
  });

  it("keeps a library's enumeration strict", () => {
    const result = compileStlib([{ fileName: "LA.st", source: STRICT }], {
      name: "LA",
      version: "1.0.0",
      namespace: "la",
      stNamespace: "LA",
      dependencies: [],
      features: FEATURES,
    });
    expect(result.errors).toEqual([]);
    const archive = loadStlibArchive(
      JSON.parse(JSON.stringify(result.archive)),
    );
    const use = (body: string): string[] =>
      errorsOf(
        `PROGRAM Main\nVAR e : LA.ES; i : INT; END_VAR\n${body}\nEND_PROGRAM\n`,
        FEATURES,
        [archive],
      );
    expect(use("e := 1; e := LA.ES.S5; i := e;")).toEqual([]);
    expect(use("e := 3;")).toHaveLength(1);
    expect(use("i := e + 1;")).toHaveLength(1);
  });
});

describe.skipIf(!hasGpp)("enumeration numbers at run time", () => {
  let dir = "";
  let pchPath = "";
  let runs = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enumnumbers-"));
    pchPath = createPCH(dir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function run(source: string, count: number): string {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features: FEATURES,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `enumnumbers_${runs++}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  Program_MAIN prog;
  prog.run();
  for (int i = 0; i < ${count}; i++) std::cout << (int)prog.R[i].get() << " ";
}
`,
    }).trim();
  }

  it("compares, steps and computes with the numbers", () => {
    expect(
      run(
        `TYPE E : (E0, E1, E5 := 5); END_TYPE
TYPE EU : (U0, U1, U3 := 3) USINT; END_TYPE
TYPE EN : (NM := -2, N0 := 0, N2 := 2); END_TYPE
FUNCTION FR : REAL
VAR_INPUT v : REAL; END_VAR
FR := v;
END_FUNCTION
FUNCTION FE : INT
VAR_INPUT v : E; END_VAR
CASE v OF
0: FE := 10;
E1, 2..4: FE := 20;
E5: FE := 30;
ELSE FE := 40;
END_CASE
END_FUNCTION
FUNCTION FI : INT
VAR_INPUT v : INT; END_VAR
CASE v OF
E0: FI := 1;
E1..E5: FI := 2;
6: FI := 3;
END_CASE
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..17] OF INT; e : E := E5; u : EU; n : EN; i : INT := 9; x : REAL; b : BOOL; END_VAR
r[0] := FE(E0); r[1] := FE(E1); r[2] := FE(3); r[3] := FE(E5); r[4] := FE(8);
r[5] := FI(0) * 100 + FI(3) * 10 + FI(6);
FOR e := E0 TO E5 DO r[6] := r[6] + 1; END_FOR
r[7] := e;
FOR u := 0 TO U3 BY 2 DO r[8] := r[8] * 10 + u + 1; END_FOR
FOR n := N2 TO NM BY -1 DO r[9] := r[9] + n * n; END_FOR
FOR e := E0 TO 9 DO IF e = E5 THEN EXIT; END_IF END_FOR
r[10] := e;
x := E5; r[11] := TO_INT(x * 2.0);
r[12] := TO_INT(FR(E5) * 3.0);
r[13] := ABS(NM); r[14] := SEL(b, E5, i); r[15] := SEL(NOT b, E5, i);
r[16] := MAX(E5, 3); r[17] := SHL(U3, 2);
END_PROGRAM
`,
        18,
      ),
    ).toBe("10 20 20 30 40 123 6 6 13 10 5 10 15 2 5 9 5 12");
  }, 180_000);
});
