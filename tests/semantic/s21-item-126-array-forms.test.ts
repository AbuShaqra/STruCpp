// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 126: ARRAY forms that failed g++: a STRUCT field default naming a
 * constant ARRAY, mixed literal kinds in a 2-D/3-D array, TIME/LTIME rows, and
 * ARRAYs of four and more dimensions (initial value and access); a wrong index
 * count on an ARRAY field is checked.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const errors = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

describe("S21 item 126: ARRAY forms", () => {
  it("lowers a STRUCT field default naming a constant ARRAY", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT CA : ARRAY[0..1] OF INT := [1, 2]; END_VAR
TYPE S : STRUCT a : ARRAY[0..1] OF INT := CA; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : S; END_VAR END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("Array1D<IEC_INT, 0, 1> A = {1, 2};");
  });

  it("accepts mixed literal kinds and TIME/LTIME rows in 2-D and 3-D arrays", () => {
    expect(
      errors(`PROGRAM P
VAR
  r2 : ARRAY[0..1, 0..1] OF REAL := [[1, 2.5], [3, 4]];
  r3 : ARRAY[0..1, 0..1, 0..1] OF REAL := [[[1, 2.5], [3, 4]], [[5, 6], [7, 8.5]]];
END_VAR
END_PROGRAM
`),
    ).toEqual([]);
    expect(
      errors(`PROGRAM P
VAR t : ARRAY[0..1, 0..1] OF TIME := [[T#1s, T#2s], [T#3s, LTIME#4s]]; END_VAR
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("accepts four and five dimensional arrays in initial values and access", () => {
    expect(
      errors(`TYPE A4 : ARRAY[0..1, 0..1, 0..1, 0..1] OF INT; END_TYPE
PROGRAM P
VAR
  a : A4 := [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  b : ARRAY[0..1, 0..1, 0..1, 0..1, 0..1] OF INT :=
    [[[[[1, 2], [3, 4]], [[5, 6], [7, 8]]], [[[9, 10], [11, 12]], [[13, 14], [15, 16]]]],
     [[[[17, 18], [19, 20]], [[21, 22], [23, 24]]], [[[25, 26], [27, 28]], [[29, 30], [31, 32]]]]];
  x : INT;
END_VAR
x := a[0, 1, 0, 1] + b[1, 0, 1, 0, 1];
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("refuses a scalar STRUCT field default naming an ARRAY constant", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT CA : ARRAY[0..0] OF INT := [5]; END_VAR
TYPE S : STRUCT x : INT := CA; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : S; END_VAR END_PROGRAM
`),
    ).toEqual(["Cannot assign an array to a single value"]);
  });

  it("checks the index count of an ARRAY STRUCT field", () => {
    expect(
      errors(`TYPE S : STRUCT a : ARRAY[0..1] OF INT; END_STRUCT END_TYPE
PROGRAM P VAR s : S; x : INT; END_VAR x := s.a[1, 1]; END_PROGRAM
`),
    ).toEqual(["'S' has 1 dimension but is indexed with 2 indices."]);
    expect(
      errors(`TYPE S : STRUCT a : ARRAY[0..1] OF INT; END_STRUCT END_TYPE
PROGRAM P VAR s : S; END_VAR s.a[1, 1] := 2; END_PROGRAM
`),
    ).toEqual(["'S' has 1 dimension but is indexed with 2 indices."]);
  });
});
