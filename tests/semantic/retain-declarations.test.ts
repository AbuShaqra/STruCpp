// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** What RETAIN declarations are told, and what makes a stored retain image stale. */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const CFG = `
CONFIGURATION C0 RESOURCE R ON PLC TASK t0(INTERVAL := T#20ms, PRIORITY := 0);
PROGRAM I WITH t0 : Main; END_RESOURCE END_CONFIGURATION`;

const warnings = (source: string): string[] => {
  const result = compile(source + CFG);
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return result.warnings.map((w) => `${w.line}: ${w.message}`);
};

describe("RETAIN of an address", () => {
  it.each([
    ["RETAIN", "POINTER TO INT", "a POINTER TO"],
    ["RETAIN", "REF_TO INT", "a REF_TO"],
    ["RETAIN", "I1", "an interface reference"],
    ["RETAIN", "ARRAY[0..1] OF POINTER TO INT", "a POINTER TO"],
    ["RETAIN", "ARRAY[0..1] OF I1", "an interface reference"],
    ["RETAIN", "PA", "a POINTER TO"],
    ["RETAIN", "AA", "a REF_TO"],
    ["PERSISTENT", "POINTER TO INT", "a POINTER TO"],
  ])("warns at VAR %s v : %s", (word, type, what) => {
    const types = `INTERFACE I1 END_INTERFACE TYPE PA : POINTER TO INT; AA : ARRAY[0..1] OF REF_TO INT; END_TYPE\n`;
    const message = `2: ${word} has no effect on 'v': ${what} holds an address, which is not kept over a restart`;
    const section = `VAR ${word} v : ${type}; END_VAR`;
    expect(
      warnings(`${types}PROGRAM Main ${section} END_PROGRAM`).filter((w) =>
        w.includes("has no effect"),
      ),
    ).toEqual([message]);
    expect(
      warnings(
        `${types}FUNCTION_BLOCK F ${section} END_FUNCTION_BLOCK\nPROGRAM Main VAR f : F; END_VAR END_PROGRAM`,
      ).filter((w) => w.includes("has no effect")),
    ).toEqual([message]);
  });

  it("says so of a member of a retained STRUCT or block", () => {
    const found =
      warnings(`TYPE S : STRUCT p : POINTER TO INT; n : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK F VAR r : REF_TO INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR RETAIN s : S; f : F; END_VAR VAR t : S; END_VAR END_PROGRAM`);
    expect(found.filter((w) => w.includes("RETAIN"))).toEqual([
      "1: I.S.P is not debuggable: a POINTER TO holds an address, which the debugger cannot show or write. RETAIN does not keep it.",
      "2: I.F.R is not debuggable: a REF_TO holds an address, which the debugger cannot show or write. RETAIN does not keep it.",
    ]);
  });

  it("says nothing of what is kept or not RETAIN", () => {
    expect(
      warnings(`TYPE S : STRUCT n : INT; END_STRUCT END_TYPE
PROGRAM Main VAR RETAIN s : S; a : ARRAY[0..2] OF INT; END_VAR VAR p : POINTER TO INT; END_VAR END_PROGRAM`).filter(
        (w) => w.includes("RETAIN"),
      ),
    ).toEqual([]);
  });
});

describe("contradicting qualifiers name the word written", () => {
  it.each([
    ["NON_RETAIN PERSISTENT", "both PERSISTENT and NON_RETAIN"],
    ["PERSISTENT CONSTANT", "both PERSISTENT and CONSTANT"],
    ["NON_RETAIN RETAIN", "both RETAIN and NON_RETAIN"],
  ])("VAR %s", (words, expected) => {
    const { errors } = compile(
      `PROGRAM Main VAR ${words} x : INT := 1; END_VAR END_PROGRAM${CFG}`,
    );
    expect(errors.map((e) => e.message)).toEqual([
      `Variable cannot be ${expected}`,
    ]);
  });
  it("in a section that cannot be PERSISTENT", () => {
    const { errors } = compile(
      `PROGRAM Main VAR_TEMP PERSISTENT x : INT; END_VAR END_PROGRAM${CFG}`,
    );
    expect(errors.map((e) => e.message)).toEqual([
      "VAR_TEMP cannot be PERSISTENT",
    ]);
  });
});

describe("the retain layout", () => {
  const hash = (types: string, vars: string): string => {
    const result = compile(
      `${types}\nPROGRAM Main VAR RETAIN ${vars} END_VAR END_PROGRAM${CFG}`,
      { features: ["+union"] },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return result.debugMap!.retainLayoutHash!;
  };
  const E = "TYPE E : (stop, run, fault); END_TYPE";
  const E2 = "TYPE E : (stop, fault, run); END_TYPE";
  const st = (field: string): string =>
    `TYPE S : STRUCT m : ${field}; END_STRUCT END_TYPE`;
  const un = (field: string): string =>
    `TYPE U : UNION m : ${field}; b : ARRAY[0..1] OF BYTE; END_UNION END_TYPE`;

  it.each([
    ["the bounds of a subrange", "", "x : INT(0..100);", "", "x : INT(0..9);"],
    ["a subrange against its base", "", "x : INT;", "", "x : INT(0..9);"],
    ["the values of an enumeration", E, "e : E;", E2, "e : E;"],
    ["an inline enumeration", "", "e : (a1, b1);", "", "e : (b1, a1);"],
    [
      "an alias of an enumeration",
      `${E} TYPE A : E; END_TYPE`,
      "e : A;",
      `${E2} TYPE A : E; END_TYPE`,
      "e : A;",
    ],
    [
      "the elements of an ARRAY",
      E,
      "e : ARRAY[0..1] OF E;",
      E2,
      "e : ARRAY[0..1] OF E;",
    ],
    ["a STRUCT member", st("INT(0..9)"), "s : S;", st("INT(0..8)"), "s : S;"],
    ["a UNION member", un("INT(0..9)"), "u : U;", un("INT(0..8)"), "u : U;"],
    ["a UNION member's type", un("INT"), "u : U;", un("WORD"), "u : U;"],
    [
      "string lengths",
      "",
      "s : STRING(20); t : STRING(30);",
      "",
      "s : STRING(30); t : STRING(20);",
    ],
  ])("changes with %s", (_what, types1, vars1, types2, vars2) => {
    expect(hash(types1, vars1)).not.toBe(hash(types2, vars2));
  });

  it("stays with bounds and values written another way", () => {
    const k = "VAR_GLOBAL CONSTANT K : INT := 9; END_VAR";
    expect(hash(k, "x : INT(0..K);")).toBe(hash("", "x : INT(0..9);"));
    expect(hash("TYPE E : (a1 := 0, b1 := 1); END_TYPE", "e : E;")).toBe(
      hash("TYPE E : (a1, b1); END_TYPE", "e : E;"),
    );
  });

  it("holds no constant", () => {
    const { debugMap } = compile(
      `FUNCTION_BLOCK F VAR CONSTANT k : INT := 5; END_VAR VAR n : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK G VAR RETAIN m : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK H VAR CONSTANT c : G; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR RETAIN f : F; END_VAR VAR h : H; END_VAR END_PROGRAM${CFG}`,
    );
    expect(debugMap!.retainVars!.map((v) => v.path)).toEqual(["I.F.N"]);
    expect(
      debugMap!.leaves.filter((l) => l.readOnly).map((l) => l.path),
    ).toEqual(["I.F.K", "I.H.C.M"]);
  });
});
