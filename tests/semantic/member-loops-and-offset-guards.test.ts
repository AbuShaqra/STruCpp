// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The warnings of an unsigned difference as the end of a FOR over a member, an
 * element or `p^`, and as the offset of an address, and what proves it is not
 * below 0.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const LOOP = /^The end value of the FOR loop is an unsigned difference/;
const OFFSET = /^The offset of the address is an unsigned 32-bit difference/;

const program = (body: string): string => `TYPE S : STRUCT
  n, k : UINT; ud, kd : UDINT; a : ARRAY[0..3] OF UDINT; u8 : USINT;
END_STRUCT END_TYPE
FUNCTION Change : BOOL VAR_IN_OUT x : UDINT; END_VAR x := 0; END_FUNCTION
FUNCTION_BLOCK Block VAR k, n : UDINT; c : DINT; END_VAR
METHOD PUBLIC Plain : BOOL FOR THIS^.k := 0 TO n - 1 DO c := c + 1; END_FOR END_METHOD
METHOD PUBLIC Guarded : BOOL IF n > 0 THEN FOR THIS^.k := 0 TO n - 1 DO c := c + 1; END_FOR END_IF END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S; ps : POINTER TO S; pk : POINTER TO UDINT; c : DINT; n, u, v : UDINT; a, b : UINT; x : BOOL; p, q : POINTER TO BYTE; END_VAR
${body}
END_PROGRAM`;

function warned(
  source: string,
  pattern: RegExp,
  options: Partial<CompileOptions> = TWINCAT_PROFILE,
): number {
  const result = compile(source, options);
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return result.warnings.filter((w) => pattern.test(w.message)).length;
}

/** What the block's two METHODs give: the unguarded one. */
const OF_BLOCK = 1;

const over = (target: string, end: string): string =>
  `FOR ${target} := 0 TO ${end} DO c := c + 1; END_FOR`;

describe("a FOR over a member, an element or p^", () => {
  it.each([
    over("s.k", "s.n - 1"),
    over("s.kd", "s.ud - 1"),
    over("ps^.kd", "n - 1"),
    over("pk^", "n - 1"),
    over("s.a[1]", "u - v"),
    `IF s.ud > 0 THEN s.ud := 0; ${over("s.kd", "s.ud - 1")} END_IF`,
  ])("warns: %s", (body) => {
    expect(warned(program(body), LOOP)).toBe(OF_BLOCK + 1);
  });

  it.each([
    `IF s.n > 0 THEN ${over("s.k", "s.n - 1")} END_IF`,
    `IF s.ud = 0 THEN RETURN; END_IF ${over("s.kd", "s.ud - 1")}`,
    `IF n > 0 THEN ${over("pk^", "n - 1")} END_IF`,
    `IF u >= v THEN ${over("s.a[1]", "u - v")} END_IF`,
    over("s.kd", "s.ud"),
    `FOR s.kd := 0 TO n - 1 DO EXIT; END_FOR`,
    `FOR s.kd := 9 TO n - 1 BY -1 DO c := c + 1; END_FOR`,
  ])("does not warn: %s", (body) => {
    expect(warned(program(body), LOOP)).toBe(OF_BLOCK);
  });

  it("still warns of a constant end the variable cannot pass", () => {
    const result = compile(program(over("s.u8", "255")), TWINCAT_PROFILE);
    expect(
      result.warnings.filter((w) =>
        w.message.startsWith(
          "FOR end value 255 is the largest value of USINT, the type of control variable 's.u8'",
        ),
      ),
    ).toHaveLength(1);
  });
});

describe("an unsigned difference as the offset of an address", () => {
  it.each([
    "q := p + (u - v);",
    "IF u >= v THEN u := 0; q := p + (u - v); END_IF",
    "IF u < v THEN q := p + (u - v); END_IF",
    "IF u >= v THEN x := Change(u); q := p + (u - v); END_IF",
    "x := u >= v AND p + (u - v) = q;",
    "x := u < v AND_THEN p + (u - v) = q;",
    "WHILE n > 0 DO n := n - 1; q := p + (n - 1); END_WHILE",
    "IF a >= b THEN q := p + (a - b - 1); END_IF",
  ])("warns: %s", (body) => {
    expect(warned(program(body), OFFSET)).toBe(1);
  });

  it.each([
    "IF u >= v THEN q := p + (u - v); END_IF",
    "IF u >= v THEN q := p + (u - v); u := 0; END_IF",
    "IF u >= v THEN p := p + (u - v); END_IF",
    "IF u >= v THEN q := p + (u - v) * 4; END_IF",
    "IF u < v THEN RETURN; END_IF q := p + (u - v);",
    "IF u < v THEN q := p; ELSE q := p + (u - v); END_IF",
    "IF u < v THEN q := p; ELSIF p + (u - v) = q THEN x := TRUE; END_IF",
    "x := u >= v AND_THEN p + (u - v) = q;",
    "x := u < v OR_ELSE p + (u - v) = q;",
    "WHILE n > 0 DO q := p + (n - 1); n := n - 1; END_WHILE",
    "IF a > b THEN q := p + (a - b - 1); END_IF",
    "u := 7; q := p + (u - 3);",
  ])("does not warn: %s", (body) => {
    expect(warned(program(body), OFFSET)).toBe(0);
  });
});
