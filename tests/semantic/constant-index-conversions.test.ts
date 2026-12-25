// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A constant index written as a conversion of a constant, or as a constant of
 * a CONFIGURATION or RESOURCE, is checked against the ARRAY's bounds.
 */
import { describe, expect, it } from "vitest";
import * as path from "path";
import { loadStlibFromFile } from "../../src/node/library-loader.js";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const errors = (
  source: string,
  options: Partial<CompileOptions> = TWINCAT_PROFILE,
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );
const outside = (value: number): string =>
  `The index ${value} is outside the bounds 1..3 of the ARRAY`;

const program = (body: string, before = ""): string => `${before}
TYPE E : (ea := 1, big := 9) INT; END_TYPE
PROGRAM MAIN
VAR CONSTANT
  K : INT := 4; K2 : INT := 2; K300 : INT := 300; NEG : INT := -1; W : WORD := 5; L : LREAL := 7.4;
  R7 : REAL := 7.4; R36 : REAL := 3.6; R3 : REAL := 3.4; R25 : REAL := 2.5; R35 : REAL := 3.5;
END_VAR
VAR a : ARRAY[1..3] OF INT; b : ARRAY[40..50] OF INT; v : INT := 9; END_VAR
${body}
END_PROGRAM
`;

describe("a conversion of a constant as an index", () => {
  it.each([
    ["TO_INT(K)", 4],
    ["to_int((K))", 4],
    ["INT_TO_DINT(K)", 4],
    ["TO_INT(TO_DINT(K))", 4],
    ["ANY_TO_INT(K)", 4],
    ["TO_INT(K + 1)", 5],
    ["TO_INT(R7)", 7],
    ["REAL_TO_INT(R36)", 4],
    ["LREAL_TO_INT(L)", 7],
    ["TO_INT(E.big)", 9],
    ["WORD_TO_INT(W)", 5],
    ["INT_TO_USINT(NEG)", 255],
    ["TO_USINT(K300)", 44],
  ])("a[%s] is outside", (index, value) => {
    expect(errors(program(`a[${index}] := 1;`))).toEqual([outside(value)]);
  });

  it("is checked beside the bundled library of the standard functions", () => {
    const libraries = [
      loadStlibFromFile(
        path.resolve(__dirname, "../../libs/iec-std-functions.stlib"),
      ),
    ];
    for (const index of ["TO_INT(K)", "ANY_TO_INT(K)", "INT_TO_DINT(K)"]) {
      expect(
        errors(program(`a[${index}] := 1;`), { ...TWINCAT_PROFILE, libraries }),
        index,
      ).toEqual([outside(4)]);
    }
  });

  it.each([
    "a[TO_INT(K2)]",
    "b[TO_USINT(K300)]",
    "a[REAL_TO_INT(R3)]",
    "a[TO_INT(E.ea)]",
    // Halfway between two integers: left to the run
    "a[TO_INT(R25)]",
    "a[TO_INT(R35)]",
    // Not looked through, as in TwinCAT
    "a[MIN(K, 9)]",
    "a[ABS(NEG)]",
    "a[SEL(TRUE, 1, K)]",
    "a[TO_INT(v)]",
  ])("%s is taken", (target) => {
    expect(errors(program(`${target} := 1;`))).toEqual([]);
  });

  it("is checked under iec-3 too", () => {
    const source = (index: string): string =>
      `PROGRAM MAIN VAR CONSTANT K : INT := 4; END_VAR VAR a : ARRAY[1..3] OF INT; END_VAR
a[${index}] := 1;
END_PROGRAM`;
    expect(errors(source("INT_TO_DINT(K)"), { dialect: "iec-3" })).toEqual([
      outside(4),
    ]);
  });

  it("is not one of the user's or a library's FUNCTION or METHOD of the name", () => {
    const own = `FUNCTION TO_INT : INT VAR_INPUT x : INT; END_VAR TO_INT := 1; END_FUNCTION`;
    expect(errors(program("a[TO_INT(K)] := 1;", own))).toEqual([]);
    const lib = compileStlib(
      [{ source: own.replaceAll("TO_INT", "K_TO_INT"), fileName: "l.st" }],
      { name: "l", version: "1.0.0", namespace: "L", ...TWINCAT_PROFILE },
    );
    expect(lib.errors).toEqual([]);
    expect(
      errors(program("a[K_TO_INT(K)] := 1;"), {
        ...TWINCAT_PROFILE,
        libraries: [lib.archive],
      }),
    ).toEqual([]);
    expect(
      errors(`FUNCTION_BLOCK FB
VAR CONSTANT K : INT := 4; END_VAR
VAR a : ARRAY[1..3] OF INT; END_VAR
METHOD TO_INT : INT VAR_INPUT x : INT; END_VAR TO_INT := 1; END_METHOD
a[TO_INT(K)] := 1;
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB; END_VAR f(); END_PROGRAM`),
    ).toEqual([]);
  });
});

describe("a constant of a CONFIGURATION or RESOURCE as an index", () => {
  const source = (config: string, resource: string): string => `PROGRAM P
VAR_EXTERNAL CONSTANT KC : INT; END_VAR
VAR a : ARRAY[1..3] OF INT; END_VAR
a[KC] := 1;
END_PROGRAM
CONFIGURATION C
${config}
RESOURCE R ON PLC
${resource}
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : P;
END_RESOURCE
END_CONFIGURATION
`;
  const constant = (value: number): string =>
    `VAR_GLOBAL CONSTANT KC : INT := ${value}; END_VAR`;

  it.each([TWINCAT_PROFILE, {}, { dialect: "iec-3" }])(
    "is checked (%#)",
    (options) => {
      expect(errors(source(constant(5), ""), options)).toEqual([outside(5)]);
      expect(errors(source("", constant(6)), options)).toEqual([outside(6)]);
      expect(errors(source(constant(2), ""), options)).toEqual([]);
    },
  );

  it.each([
    ["KC + 1", "KC : INT := 5;", [outside(6)]],
    ["-KC", "KC : INT := 5;", [outside(-5)]],
    ["INT_TO_DINT(KC + 1)", "KC : INT := 5;", [outside(6)]],
    ["KC", "K0 : INT := 9; KC : INT := K0;", [outside(9)]],
    // Held as its type holds it: 257 is 1
    ["KC", "KC : USINT := 257;", []],
  ])("a[%s] with %s", (index, declared, expected) => {
    const config = `VAR_GLOBAL CONSTANT ${declared} END_VAR`;
    const type = /KC : (\w+)/.exec(declared)![1]!;
    expect(
      errors(
        source(config, "")
          .replace("a[KC]", `a[${index}]`)
          .replace("KC : INT; END_VAR\nVAR a", `KC : ${type}; END_VAR\nVAR a`),
      ),
    ).toEqual(expected);
  });
});
