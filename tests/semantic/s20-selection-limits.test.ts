// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 27: a selection of pointers to an inline ARRAY is indexed after
 * `^`, and a FUNCTION's POINTER TO STRING result compares by its declared
 * length. What stays refused gives one error per statement.
 */
import { describe, it, expect } from "vitest";
import * as path from "path";
import { compile } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";

const libraries = discoverStlibs(path.resolve(__dirname, "../../libs"));

const MODES = [
  ["no libraries", {}],
  ["bundled libraries", { libraries }],
  ["bundled libraries, --strict", { libraries, strict: true }],
] as const;

const arraySource = (stmt: string): string => `PROGRAM MAIN
VAR ai : ARRAY[0..3] OF INT; bj : ARRAY[1..4] OF INT; di : ARRAY[0..3] OF DINT;
  pai : POINTER TO ARRAY[0..3] OF INT; pbj : POINTER TO ARRAY[1..4] OF INT;
  m : ARRAY[1..2, 0..1] OF DINT; pm : POINTER TO ARRAY[1..2, 0..1] OF DINT;
  g : BOOL; out : DINT; arr : ARRAY[0..3] OF INT; END_VAR
${stmt}
END_PROGRAM`;

const stringSource = (stmt: string): string => `FUNCTION FS : POINTER TO STRING
VAR_INPUT p : POINTER TO STRING; END_VAR
FS := p;
END_FUNCTION
FUNCTION F80 : POINTER TO STRING(80)
VAR_INPUT p : POINTER TO STRING(80); END_VAR
F80 := p;
END_FUNCTION
PROGRAM MAIN
VAR s : STRING; s80 : STRING(80); ps : POINTER TO STRING; p8 : POINTER TO STRING(80); END_VAR
${stmt}
END_PROGRAM`;

const derefNeeds = (what: string): string =>
  `A dereference of a call result needs a POINTER TO or REF_TO a named type, not ${what}; assign the result to a variable first`;

describe.each(MODES)("S20 item 27 (%s)", (_mode, options) => {
  const errors = (src: string, features: string[] = []): string[] =>
    compile(src, {
      ...options,
      features: ["+call_result_access", ...features],
    }).errors.map((e) => e.message);

  it.each([
    "out := SEL(g, pai, ADR(ai))^[1];",
    "out := SEL(g, ADR(ai), pai)^[1];",
    "out := MUX(1, ADR(ai), pai, ADR(ai))^[2];",
    "SEL(g, pai, ADR(ai))^[0] := 9;",
    "out := SEL(g, pm, ADR(m))^[2, 1];",
  ])("accepts %s", (stmt) => {
    expect(errors(arraySource(stmt))).toEqual([]);
  });

  it.each([
    [
      "out := SEL(g, pai, ADR(bj))^[1];",
      "'SEL' mixes POINTER TO ARRAY[0..3] OF INT and POINTER TO ARRAY[1..4] OF INT; a selection takes one type",
    ],
    [
      "out := SEL(g, pai, pbj)^[1];",
      "'SEL' mixes POINTER TO ARRAY[0..3] OF INT and POINTER TO ARRAY[1..4] OF INT; a selection takes one type",
    ],
    [
      "out := SEL(g, pai, ADR(di))^[1];",
      "'SEL' mixes POINTER TO ARRAY[0..3] OF INT and POINTER TO ARRAY[0..3] OF DINT; a selection takes one type",
    ],
    [
      "arr := SEL(g, pai, ADR(ai))^;",
      derefNeeds("a REFERENCE TO or POINTER TO"),
    ],
    [
      "out := SEL(g, pm, ADR(m))^[1];",
      derefNeeds("a REFERENCE TO or POINTER TO"),
    ],
    [
      "out := SEL(g, pm, ADR(m))^[1][0];",
      derefNeeds("a REFERENCE TO or POINTER TO"),
    ],
    ["out := SEL(g, pai, ADR(ai))^[1]^;", derefNeeds("INT")],
  ])("refuses %s once", (stmt, message) => {
    expect(errors(arraySource(stmt))).toEqual([message]);
  });

  it.each([
    "ps := SEL(TRUE, FS(ADR(s)), ADR(s));",
    "ps := SEL(TRUE, ADR(s), FS(ADR(s)));",
    "p8 := MUX(1, ADR(s80), F80(ADR(s80)));",
    "p8 := SEL(FALSE, F80(ADR(s80)), p8);",
  ])("accepts %s", (stmt) => {
    expect(errors(stringSource(stmt))).toEqual([]);
  });

  it.each([
    [
      "ps := SEL(TRUE, F80(ADR(s80)), ADR(s));",
      "'SEL' mixes POINTER TO STRING(80) and POINTER TO STRING(254); a selection takes one type",
    ],
    [
      "p8 := SEL(TRUE, FS(ADR(s)), ADR(s80));",
      "'SEL' mixes POINTER TO STRING(254) and POINTER TO STRING(80); a selection takes one type",
    ],
    [
      "ps := SEL(TRUE, FS(ADR(s)), F80(ADR(s80)));",
      "'SEL' mixes POINTER TO STRING(254) and POINTER TO STRING(80); a selection takes one type",
    ],
    [
      "ps := SEL(TRUE, FS(ADR(s)), s);",
      "'SEL' mixes POINTER TO STRING(254) and STRING; a selection takes one type",
    ],
  ])("refuses %s once", (stmt, message) => {
    expect(errors(stringSource(stmt))).toEqual([message]);
  });

  it("gives a FUNCTION's POINTER TO STRING the length 80 under string_default_80", () => {
    const s80 = ["+string_default_80"];
    expect(
      errors(stringSource("p8 := SEL(TRUE, FS(ADR(s)), ADR(s80));"), s80),
    ).toEqual([]);
    expect(
      errors(stringSource("ps := SEL(TRUE, FS(ADR(s)), s);"), s80),
    ).toEqual([
      "'SEL' mixes POINTER TO STRING(80) and STRING; a selection takes one type",
    ]);
  });
});
