// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The FB_init order check and a store at a non-constant index: an earlier
 * instance's store the reader has overwritten at the same index is no reason
 * to warn; one it may have left is.
 */

import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const EXTERNALS = `VAR_EXTERNAL arr : ARRAY[0..3] OF INT; i : INT; j : INT; END_VAR`;
const INIT = `METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR`;

/** The stale-read warnings of `w : W; rd : Rd` with these FB_init bodies. */
const warningsOf = (
  writer: string,
  reader: string,
  between = "",
  base = "",
): string[] => {
  const source = `FUNCTION Ix : INT
Ix := 1;
END_FUNCTION
FUNCTION Pos : INT VAR_INPUT n : INT; END_VAR
Pos := n;
END_FUNCTION
FUNCTION First : INT
VAR_EXTERNAL arr : ARRAY[0..3] OF INT; END_VAR
First := arr[1];
END_FUNCTION
FUNCTION_BLOCK W
${EXTERNALS}
${INIT}
${writer}
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Mid
${EXTERNALS}
${INIT}
${between}
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
${EXTERNALS}
VAR b : INT; END_VAR
${INIT}
${base}
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Rd EXTENDS Base
VAR x : INT; END_VAR
${INIT}
${reader}
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  arr : ARRAY[0..3] OF INT; i : INT; j : INT;
  w1 : W(k := 1); m1 : Mid(k := 2); rd1 : Rd(k := 2);
END_VAR
PROGRAM Main
END_PROGRAM`;
  const result = compile(source, { features: ["+fb_init"] });
  expect(result.errors).toEqual([]);
  return result.warnings
    .map((w) => w.message)
    .filter((m) => m.includes("may be stale"));
};

const STALE =
  "The FB_init of 'rd1' reads 'arr', which the FB_init of 'w1' before it may not store (an index is not constant): the read may be stale";

describe("an earlier FB_init store at a non-constant index", () => {
  it.each([
    ["arr[Ix()] := 5;", "arr[Ix()] := 9; x := arr[1];"],
    ["arr[i] := 5;", "arr[i] := 9; x := arr[1];"],
    ["arr[i + 1] := 5;", "arr[(i + 1)] := 9; x := arr[1];"],
    ["arr[Pos(i)] := 5;", "arr[POS(I)] := 9; x := arr[1];"],
    ["arr[i] := 5;", "x := 3; arr[i] := 9; x := arr[1];"],
  ])("is silent where the reader overwrote it: %s then %s", (w, r) => {
    expect(warningsOf(w, r)).toEqual([]);
  });

  it.each([
    // No store of the reader
    ["arr[Ix()] := 5;", "x := arr[1];"],
    // Another index
    ["arr[i] := 5;", "arr[j] := 9; x := arr[1];"],
    ["arr[i] := 5;", "arr[i + 1] := 9; x := arr[1];"],
    ["arr[Pos(1)] := 5;", "arr[Pos(2)] := 9; x := arr[1];"],
    // One text, two variables: each instance's own k
    ["arr[k] := 5;", "arr[k] := 9; x := arr[1];"],
    // The store follows the read
    ["arr[i] := 5;", "x := arr[1]; arr[i] := 9;"],
    ["arr[i] := 5;", "arr[i] := arr[1] + 1;"],
    ["arr[i] := 5;", "x := First(); arr[i] := 9;"],
    // The index has changed
    ["arr[i] := 5; i := 2;", "arr[i] := 9; x := arr[1];"],
    ["arr[i] := 5;", "i := 2; arr[i] := 9; x := arr[1];"],
    // Not certainly stored
    ["arr[i] := 5;", "IF k = 1 THEN arr[i] := 9; END_IF; x := arr[1];"],
  ])("warns where the reader may read what it left: %s then %s", (w, r) => {
    expect(warningsOf(w, r)).toEqual([STALE]);
  });

  it("warns when an instance between them changes the index", () => {
    const reader = "arr[i] := 9; x := arr[1];";
    expect(warningsOf("arr[i] := 5;", reader, "i := 2;")).toEqual([STALE]);
    expect(warningsOf("arr[i] := 5;", reader, "j := 2;")).toEqual([]);
  });

  it("warns when a base's FB_init, which runs first, reads it", () => {
    const reader = "arr[i] := 9; x := arr[1];";
    expect(warningsOf("arr[i] := 5;", reader, "", "b := arr[1];")).toEqual([
      STALE,
    ]);
    expect(warningsOf("arr[i] := 5;", reader, "", "b := 1;")).toEqual([]);
  });
});
