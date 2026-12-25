// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** A constant outside a subrange: the message names the place stored into. */
import { expect, it } from "vitest";
import { compile } from "../../src/index.js";

it.each([
  ["a[1] := 20;", "a[...]"],
  ["p^ := 20;", "p^"],
  ["s.x := 20;", "s.x"],
  ["n := 20;", "n"],
])("%s names %s", (statement, place) => {
  const { errors } =
    compile(`TYPE R : INT (0..10); T : STRUCT x : R; END_STRUCT; END_TYPE
PROGRAM Main VAR a : ARRAY[0..2] OF R; p : REF_TO R; s : T; n : R; END_VAR ${statement} END_PROGRAM`);
  expect(errors.map((e) => e.message)).toEqual([
    `The value 20 is outside the subrange 0..10 of '${place}'`,
  ]);
});
