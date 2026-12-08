// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 75: SEL/MUX of a named ARRAY type (or an alias of one) beside an
 * ARRAY of other bounds, dimensions or element type is refused as two inline
 * ARRAYs are; a named and an inline ARRAY of one shape stay accepted.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const PRELUDE = `TYPE A3 : ARRAY[0..2] OF INT; END_TYPE
TYPE A3b : ARRAY[0..2] OF INT; END_TYPE
TYPE A3d : ARRAY[0..2] OF DINT; END_TYPE
TYPE A5 : ARRAY[1..5] OF INT; END_TYPE
TYPE AL : A3; END_TYPE
TYPE AL5 : A5; END_TYPE
TYPE A2D : ARRAY[0..1, 0..2] OF INT; END_TYPE
TYPE AM : ARRAY[-1..1] OF INT; END_TYPE
TYPE MI : INT; END_TYPE
TYPE AMI : ARRAY[0..2] OF MI; END_TYPE
VAR_GLOBAL CONSTANT N : INT := 2; END_VAR
TYPE AN : ARRAY[0..N] OF INT; END_TYPE
PROGRAM Main
VAR c : BOOL; k : INT; a3 : A3; a3b : A3b; a3d : A3d; a5 : A5; al : AL; al5 : AL5;
  a2d : A2D; am : AM; ami : AMI; an : AN;
  i3 : ARRAY[0..2] OF INT; i5 : ARRAY[1..5] OF INT; i3d : ARRAY[0..2] OF DINT;
  i13 : ARRAY[1..3] OF INT; i2d : ARRAY[0..1, 0..2] OF INT; im : ARRAY[-1..1] OF INT;
  imi : ARRAY[0..2] OF MI;
END_VAR
`;

/** Line 20 holds the statement under test. */
const errorsOf = (body: string, strict: boolean): string[] =>
  compile(`${PRELUDE}${body}\nEND_PROGRAM`, { strict }).errors.map(
    (e) => `${e.line}:${e.column}: ${e.message}`,
  );

const MIXES = (fn: string): string =>
  `'${fn}' mixes an ARRAY with an ARRAY of other bounds or element type; a selection of an ARRAY takes ARRAYs of its declared type only`;

describe.each([false, true])("S20 item 75 (strict %s)", (strict) => {
  it.each([
    ["a3 := SEL(c, a3, i5);", 7, "SEL"],
    ["i5 := SEL(c, i5, a3);", 7, "SEL"],
    ["a3 := SEL(c, a3, i3d);", 7, "SEL"],
    ["a3 := SEL(c, a3, i13);", 7, "SEL"],
    ["a3 := SEL(c, a3, a5);", 7, "SEL"],
    ["a3 := SEL(c, a3, a3d);", 7, "SEL"],
    ["a3 := SEL(c, al, i5);", 7, "SEL"],
    ["a3 := SEL(c, al, al5);", 7, "SEL"],
    ["a3 := MUX(k, a3, i5, a3);", 7, "MUX"],
    ["a2d := SEL(c, a2d, i3);", 8, "SEL"],
    ["am := SEL(c, am, i3);", 7, "SEL"],
    ["ami := SEL(c, ami, i3);", 8, "SEL"],
  ])("refuses %s", (body, col, fn) => {
    expect(errorsOf(body, strict)).toEqual([`20:${col}: ${MIXES(fn)}`]);
  });

  it.each([
    "a3 := SEL(c, a3, i3);",
    "i3 := SEL(c, i3, a3);",
    "a3 := SEL(c, a3, a3b);",
    "a3 := SEL(c, al, i3);",
    "a3 := SEL(c, al, a3);",
    "a3 := MUX(k, a3, i3, al);",
    "a2d := SEL(c, a2d, i2d);",
    "am := SEL(c, am, im);",
    "ami := SEL(c, ami, imi);",
    // A bound that is not a literal is not judged
    "an := SEL(c, an, i3);",
  ])("accepts %s", (body) => {
    expect(errorsOf(body, strict)).toEqual([]);
  });
});
