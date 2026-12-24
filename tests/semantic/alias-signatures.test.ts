// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An alias and its type in METHOD signatures: one type with the feature
 * differing_signatures, two without it.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const errorsOf = (source: string, features: string[] = []): string[] =>
  compile(source, {
    dialect: "iec-3",
    features,
    headerFileName: "generated.hpp",
  }).errors.map((e) => e.message);

const provided = `TYPE HR : DINT; END_TYPE
INTERFACE I1
METHOD M : HR
VAR_INPUT a : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I1
METHOD PUBLIC M : DINT
VAR_INPUT a : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FA; END_VAR
f();
END_PROGRAM
`;

const redeclared = `TYPE AI : INT; END_TYPE
FUNCTION_BLOCK BA
METHOD PUBLIC M : INT
VAR_INPUT a : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS BA
METHOD PUBLIC OVERRIDE M : INT
VAR_INPUT a : AI; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`;

describe("an alias and its type in signatures", () => {
  it("is another type under iec-3", () => {
    expect(errorsOf(provided)).toEqual([
      "Method 'M' of FUNCTION_BLOCK 'FA' does not match interface 'I1': it returns DINT, the interface HR",
    ]);
    expect(errorsOf(redeclared)).toEqual([
      "Method 'M' in 'FB' has different signature than parent method in 'BA'. Expected: (INT) : INT, got: (AI) : INT.",
    ]);
  });

  it("is one type with differing_signatures", () => {
    expect(errorsOf(provided, ["+differing_signatures"])).toEqual([]);
    expect(errorsOf(redeclared, ["+differing_signatures"])).toEqual([]);
  });
});

describe("one type written in two ways", () => {
  const TYPES = `TYPE PI : POINTER TO INT; END_TYPE
TYPE TI : ARRAY[0..1] OF INT; END_TYPE
TYPE Z : INT(0..3); END_TYPE
TYPE AI : INT; END_TYPE
`;
  const program = (
    base: "abstract" | "interface",
    block: string,
    wanted: string,
    own: string,
  ): string => {
    const member = (type: string): string =>
      `M : BOOL ${block} x : ${type}; END_VAR`;
    return (
      TYPES +
      (base === "abstract"
        ? `FUNCTION_BLOCK ABSTRACT FA METHOD PUBLIC ABSTRACT ${member(wanted)} END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA METHOD PUBLIC OVERRIDE ${member(own)} ; END_METHOD END_FUNCTION_BLOCK
`
        : `INTERFACE FA METHOD ${member(wanted)} END_METHOD END_INTERFACE
FUNCTION_BLOCK FD IMPLEMENTS FA METHOD PUBLIC ${member(own)} ; END_METHOD END_FUNCTION_BLOCK
`) +
      "PROGRAM Main VAR d : FD; END_VAR d(); END_PROGRAM\n"
    );
  };
  const POINTERS = ["+pointer_to"];
  const ALIASES: Array<[string, string]> = [
    ["POINTER TO INT", "PI"],
    ["ARRAY[0..1] OF INT", "TI"],
    ["INT(0..3)", "Z"],
    ["INT", "AI"],
  ];
  const count = (
    base: "abstract" | "interface",
    block: string,
    pair: [string, string],
    features: string[],
  ): number =>
    errorsOf(program(base, block, ...pair), [...POINTERS, ...features]).length;

  it.each(["abstract", "interface"] as const)(
    "takes an alias in inputs and outputs only with differing_signatures, in an in-out never (%s)",
    (base) => {
      const on = ["+differing_signatures"];
      for (const pair of ALIASES) {
        for (const block of ["VAR_INPUT", "VAR_OUTPUT"]) {
          expect(count(base, block, pair, on)).toBe(0);
          expect(count(base, block, pair, [])).toBe(1);
        }
        expect(count(base, "VAR_IN_OUT", pair, on)).toBe(1);
        expect(count(base, "VAR_IN_OUT", pair, [])).toBe(1);
      }
    },
  );

  it.each(["abstract", "interface"] as const)(
    "takes DATE_AND_TIME for DT and equal subranges in every dialect, UINT for WORD in none (%s)",
    (base) => {
      for (const features of [[], ["+differing_signatures"]]) {
        for (const block of ["VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT"]) {
          for (const pair of [
            ["DT", "DATE_AND_TIME"],
            ["TIME_OF_DAY", "TOD"],
            ["ARRAY[0..1] OF DT", "ARRAY[0..1] OF DATE_AND_TIME"],
            ["INT(0..3)", "INT(0..3)"],
          ] as Array<[string, string]>) {
            expect(count(base, block, pair, features)).toBe(0);
          }
          expect(count(base, block, ["WORD", "UINT"], features)).toBe(1);
          expect(count(base, block, ["INT(0..3)", "INT(0..4)"], features)).toBe(
            1,
          );
        }
      }
    },
  );

  it("binds a variable to an in-out of the same subrange", () => {
    const source = (range: string): string =>
      `FUNCTION F : INT VAR_IN_OUT x : INT(0..3); END_VAR F := x; END_FUNCTION
PROGRAM Main VAR r : INT; v : INT(${range}); END_VAR r := F(x := v); END_PROGRAM
`;
    expect(errorsOf(source("0..3"))).toEqual([]);
    expect(errorsOf(source("0..4"))).toEqual([
      "VAR_IN_OUT 'x' of type INT(0..3) is bound to a variable of type INT(0..4)",
    ]);
  });
});
