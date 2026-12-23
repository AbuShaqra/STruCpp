// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Initial values that are checked as the assignment they stand for: pointer
 * results and aliases, and enumeration values in aliases and subranges.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile } from "../../src/index.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const errorsOf = (declarations: string, types = ""): string[] =>
  compile(
    `TYPE PARR : POINTER TO ARRAY[0..1] OF INT; PLONG : POINTER TO ARRAY[0..2] OF INT; E : (V0, V7 := 7); AI : INT; AR : REAL; END_TYPE
${types}
FUNCTION_BLOCK FC
VAR v : INT; END_VAR
METHOD MP : POINTER TO INT
VAR_INPUT i : INT; END_VAR
MP := ADR(v);
END_METHOD
METHOD MR : REF_TO INT
MR := REF(v);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR ${declarations} END_VAR
END_PROGRAM
`,
    { features: FEATURES },
  ).errors.map((e) => e.message);

describe("initial values checked as assignments", () => {
  it.each([
    "f : FC; p : POINTER TO INT := f.MP(1);",
    "a : ARRAY[0..1] OF INT; p : PARR := ADR(a); q : PARR := p;",
    "p : POINTER TO INT; u : ULINT := p; w : LWORD := p + 2;",
    "p : POINTER TO INT; a : ARRAY[0..1] OF POINTER TO INT := [p + 2, p];",
    "a : AI := V7;",
  ])("accepts %s", (declarations) => {
    expect(errorsOf(declarations)).toEqual([]);
  });

  it.each([
    "f : FC; p : POINTER TO INT := f.MR();",
    "p : PLONG; q : PARR := p;",
    "p : POINTER TO INT; d : DINT := p + 2;",
    "a : ARRAY[0..1] OF POINTER TO INT := ['x', 'y'];",
  ])("refuses %s", (declarations) => {
    expect(errorsOf(declarations)).toHaveLength(
      declarations.includes("'y'") ? 2 : 1,
    );
  });
});
