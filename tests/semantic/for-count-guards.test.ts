// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The warning of an unsigned difference as a FOR's end value, and what before the loop proves it is not below 0. */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const WARNING = /^The end value of the FOR loop is an unsigned difference/;

function warned(source: string): number {
  const result = compile(source, TWINCAT_PROFILE);
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return result.warnings.filter((w) => WARNING.test(w.message)).length;
}

const TYPES = `TYPE S : STRUCT n : UINT; m : UINT; END_STRUCT END_TYPE
FUNCTION Look : BOOL VAR_INPUT x : UINT; END_VAR Look := x > 3; END_FUNCTION
FUNCTION Change : BOOL VAR_IN_OUT x : UINT; END_VAR x := 0; END_FUNCTION
FUNCTION Give : BOOL VAR_OUTPUT o : UINT; END_VAR o := 0; END_FUNCTION
FUNCTION Clear : BOOL VAR_EXTERNAL g : UINT; END_VAR g := 0; END_FUNCTION
VAR_GLOBAL g : UINT; END_VAR
`;
const VARS = `n, m, a, b, k : UINT; i : UINT; c : DINT; x, y : BOOL; s : S; e : ARRAY[0..3] OF S;
ps : POINTER TO S; ud, kd : UDINT; ul : ULINT; w : WORD; bt : BYTE; l : LINT; q : BOOL; z : INT;`;
const program = (body: string): string =>
  `${TYPES}PROGRAM Main VAR ${VARS} END_VAR\n${body}\nEND_PROGRAM`;
const LOOP = "FOR k := 0 TO n - 1 DO c := c + 1; END_FOR";
const until = (end: string): string =>
  `FOR k := 0 TO ${end} DO c := c + 1; END_FOR`;

describe("a count tested before the loop", () => {
  it.each([
    `IF n > 0 THEN ${LOOP} END_IF`,
    `IF n <> 0 THEN ${LOOP} END_IF`,
    `IF n >= 1 THEN ${LOOP} END_IF`,
    `IF n > 5 THEN ${LOOP} END_IF`,
    `IF n = 4 THEN ${LOOP} END_IF`,
    `IF 0 < n THEN ${LOOP} END_IF`,
    `IF 0 <> n THEN ${LOOP} END_IF`,
    `IF 1 <= n THEN ${LOOP} END_IF`,
    `IF n > UINT#0 THEN ${LOOP} END_IF`,
    `IF n > m THEN ${LOOP} END_IF`,
    `IF NOT (n = 0) THEN ${LOOP} END_IF`,
    `IF NOT (n = 0 OR x) THEN ${LOOP} END_IF`,
    `IF (n > 0) AND (x OR y) THEN ${LOOP} END_IF`,
    `IF x AND_THEN n > 0 THEN ${LOOP} END_IF`,
    `IF a <> b AND s.n > 0 THEN ${until("s.n - 1")} END_IF`,
    `IF e[2].n > 0 THEN ${until("e[2].n - 1")} END_IF`,
    `IF e[z].n > 0 THEN ${until("e[z].n - 1")} END_IF`,
    `IF ps^.n > 0 THEN ${until("ps^.n - 1")} END_IF`,
    `IF n = 0 THEN c := 0; ELSE ${LOOP} END_IF`,
    `IF n < 1 THEN c := 0; ELSE ${LOOP} END_IF`,
    `IF n = 0 THEN c := 0; ELSIF x THEN ${LOOP} END_IF`,
    `IF x THEN c := 0; ELSIF n > 0 THEN ${LOOP} END_IF`,
    `IF n > 0 THEN IF x THEN WHILE y DO ${LOOP} y := FALSE; END_WHILE END_IF END_IF`,
    `IF n > 0 THEN CASE z OF 1: ${LOOP} END_CASE END_IF`,
    `IF n > 0 THEN m := n; c := 0; x := Look(n); x := Look(x := n); s.n := 0; ${LOOP} END_IF`,
    `IF s.n > 0 THEN s.m := 0; ${until("s.n - 1")} END_IF`,
    `IF n = 0 THEN RETURN; END_IF ${LOOP}`,
    `IF x THEN RETURN; ELSIF n = 0 THEN c := 1; RETURN; END_IF ${LOOP}`,
    `IF n > 0 THEN c := 1; ELSE RETURN; END_IF ${LOOP}`,
    `IF n = 0 THEN IF x THEN RETURN; ELSE RETURN; END_IF END_IF ${LOOP}`,
    `REPEAT IF n = 0 THEN EXIT; END_IF ${LOOP} n := n - 1; UNTIL x END_REPEAT`,
    `WHILE x DO IF n = 0 THEN CONTINUE; END_IF ${LOOP} END_WHILE`,
    `WHILE n > 0 DO ${LOOP} n := n - 1; END_WHILE`,
    `IF a >= b THEN ${until("a - b")} END_IF`,
    `IF b < a THEN ${until("a - b - 1")} END_IF`,
    `IF a > b THEN ${until("a - b + 1")} END_IF`,
    `IF n > 2 THEN ${until("n - 2 - 1")} END_IF`,
    `IF n > 0 THEN ${until("(n - 1) * 2")} END_IF`,
    `IF n > 0 AND m > 0 THEN ${until("(n - 1) + (m - 1)")} END_IF`,
    `IF ud > 0 THEN FOR kd := 0 TO ud - 1 DO c := c + 1; END_FOR END_IF`,
    `IF bt <> 0 THEN ${until("bt - 1")} END_IF`,
    `IF w > 16#0 THEN FOR kd := 0 TO w - 1 DO c := c + 1; END_FOR END_IF`,
    `IF n > 0 THEN FOR l := 0 TO n - 1 DO c := c + 1; END_FOR END_IF`,
    `n := 4; ${LOOP}`,
    `ud := SIZEOF(e) / SIZEOF(e[0]); FOR kd := 0 TO ud - 1 DO c := c + 1; END_FOR`,
    `ud := SIZEOF(e) / SIZEOF(S); c := 3; FOR kd := 0 TO ud - 1 DO c := c + 1; END_FOR`,
    `FOR kd := 0 TO SIZEOF(e) / SIZEOF(e[0]) - 1 DO c := c + 1; END_FOR`,
    `ud := ul - 5; IF ud > 0 THEN FOR kd := 0 TO ud - 1 DO c := c + 1; END_FOR END_IF`,
  ])("does not warn: %s", (body) => {
    expect(warned(program(body))).toBe(0);
  });

  it.each([
    LOOP,
    `IF x THEN ${LOOP} END_IF`,
    `IF n >= 0 THEN ${LOOP} END_IF`,
    `IF n < 5 THEN ${LOOP} END_IF`,
    `IF n <> 1 THEN ${LOOP} END_IF`,
    `IF m > 0 THEN ${LOOP} END_IF`,
    `IF n > 0 OR x THEN ${LOOP} END_IF`,
    `IF NOT (n > 0) THEN ${LOOP} END_IF`,
    `IF n > 0 THEN c := 0; ELSE ${LOOP} END_IF`,
    `IF n = 0 AND x THEN c := 0; ELSE ${LOOP} END_IF`,
    `IF n > 0 THEN c := 0; END_IF ${LOOP}`,
    `IF n > 1 THEN ${until("n - 3")} END_IF`,
    `IF a > 0 THEN ${until("a - b")} END_IF`,
    `IF a <> b THEN ${until("a - b")} END_IF`,
    `IF n > 0 THEN ${until("(n - 1) + (m - 1)")} END_IF`,
    `IF e[1].n > 0 THEN ${until("e[2].n - 1")} END_IF`,
    `IF n - 1 >= 0 THEN ${LOOP} END_IF`,
    `IF n = 0 THEN c := 1; END_IF ${LOOP}`,
    `IF n = 0 AND x THEN RETURN; END_IF ${LOOP}`,
    `IF x THEN c := 0; ELSIF n = 0 THEN RETURN; END_IF ${LOOP}`,
    `n := m; ${LOOP}`,
    `FOR n := 0 TO n - 1 DO c := c + 1; END_FOR`,
    `ud := SIZEOF(e) / SIZEOF(e[0]); FOR kd := 0 TO ud - 2 DO c := c + 1; END_FOR`,
  ])("warns: %s", (body) => {
    expect(warned(program(body))).toBe(1);
  });
});

describe("a count stored to between the test and the loop", () => {
  it.each([
    "n := m;",
    "IF x THEN n := m; END_IF",
    "Change(n);",
    "Change(x := n);",
    "Give(o => n);",
    "MEMSET(ADR(n), 0, 2);",
    "FOR n := 9 TO 3 BY -1 DO c := 0; END_FOR",
  ])("warns after %s", (store) => {
    expect(warned(program(`IF n > 0 THEN ${store} ${LOOP} END_IF`))).toBe(1);
  });

  it("warns after a store to a part or to the index", () => {
    const loop = until("e[z].n - 1");
    for (const store of [
      "z := 2;",
      "e[1].n := 0;",
      "e[z] := s;",
      "e[z].n := 0;",
    ]) {
      expect(
        warned(program(`IF e[z].n > 0 THEN ${store} ${loop} END_IF`)),
      ).toBe(1);
    }
    expect(
      warned(
        program(`IF ps^.n > 0 THEN ps := ADR(s); ${until("ps^.n - 1")} END_IF`),
      ),
    ).toBe(1);
  });

  it("warns where a loop around it, or its own body, stores", () => {
    expect(
      warned(
        program(
          `IF n > 0 THEN WHILE x DO ${LOOP} n := n - 1; END_WHILE END_IF`,
        ),
      ),
    ).toBe(1);
    expect(
      warned(
        program(
          "IF n > 0 THEN FOR k := 0 TO n - 1 DO n := n - 1; END_FOR END_IF",
        ),
      ),
    ).toBe(1);
  });

  it("warns after a call that stores to a global, not after one that reads it", () => {
    const body = (call: string): string =>
      `${TYPES}PROGRAM Main VAR_EXTERNAL g : UINT; END_VAR VAR ${VARS} END_VAR
IF g > 0 THEN ${call} ${until("g - 1")} END_IF
END_PROGRAM`;
    expect(warned(body("Clear();"))).toBe(1);
    expect(warned(body("x := Look(g);"))).toBe(0);
  });
});

describe("the other POUs", () => {
  const block = (method: string, call = ""): string => `${TYPES}
FUNCTION_BLOCK F VAR n, k : UINT; c : DINT; x : BOOL; END_VAR
METHOD Reset : BOOL n := 0; END_METHOD
METHOD Indirect : BOOL Reset(); END_METHOD
METHOD Count : BOOL c := c + 1; END_METHOD
METHOD Run : BOOL ${method} END_METHOD
IF n > 0 THEN ${call} ${LOOP} END_IF
END_FUNCTION_BLOCK
PROGRAM Main VAR f1 : F; END_VAR f1(); f1.Run(); END_PROGRAM`;

  it("does not warn in a block and its METHOD", () => {
    expect(warned(block(`IF n > 0 THEN ${LOOP} END_IF`, "Count();"))).toBe(0);
    expect(warned(block(`IF n = 0 THEN RETURN; END_IF ${LOOP}`))).toBe(0);
    expect(
      warned(block(`IF THIS^.n > 0 THEN ${until("THIS^.n - 1")} END_IF`)),
    ).toBe(0);
  });

  it("warns after a METHOD that stores to the count", () => {
    expect(warned(block("", "Reset();"))).toBe(1);
    expect(warned(block("", "Indirect();"))).toBe(1);
    expect(warned(block("", "THIS^.Reset();"))).toBe(1);
    expect(
      warned(
        block(`IF THIS^.n > 0 THEN n := 0; ${until("THIS^.n - 1")} END_IF`),
      ),
    ).toBe(1);
  });

  it("follows a FUNCTION and an initial value nothing stores over", () => {
    const fn = (declared: string, body: string): string =>
      `FUNCTION F : DINT VAR_INPUT n : UINT; END_VAR
VAR a : ARRAY[0..4] OF INT; k, c : UDINT; ${declared} END_VAR ${body} END_FUNCTION
PROGRAM Main VAR d : DINT; END_VAR d := F(3); END_PROGRAM`;
    expect(warned(fn("", `IF n > 0 THEN ${LOOP} END_IF`))).toBe(0);
    expect(warned(fn("", LOOP))).toBe(1);
    const count = "p : UDINT := SIZEOF(a) / SIZEOF(a[0]);";
    expect(warned(fn(count, until("p - 1")))).toBe(0);
    expect(warned(fn(count, `p := n; ${until("p - 1")}`))).toBe(1);
    expect(warned(fn(count, `${until("p - 1")} p := 0;`))).toBe(1);
  });
});
