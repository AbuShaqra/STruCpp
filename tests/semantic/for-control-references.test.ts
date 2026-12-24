// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The iec-3 warning for a FOR control variable changed through a reference:
 * only where the reference may refer to the variable when the store runs.
 */

import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const VARS = `VAR i, k, z, n : INT; b : BOOL; q, p : REF_TO INT; r : REFERENCE TO INT; END_VAR`;

/** The lines of `body` (from 1) warned at, in the POU `head` opens. */
const linesOf = (
  body: string,
  head = `PROGRAM Main\n${VARS}`,
  foot = "END_PROGRAM",
): number[] => {
  const result = compile(`${head}\n${body}\n${foot}\n`, {
    dialect: "iec-3",
    features: ["+pointer_to", "+reference_to", "+ref_assign"],
  });
  expect(result.errors).toEqual([]);
  const before = head.split("\n").length;
  return result.warnings
    .filter((w) => w.message.includes("(here through a reference to it)"))
    .map((w) => w.line - before);
};

const LOOP = "FOR i := 1 TO 3 DO\nq^ := 0;\nEND_FOR;";

describe("a store through a reference in a FOR loop", () => {
  it.each([
    [
      "set to the control variable only after the loop",
      `q := REF(z);\n${LOOP}\nq := REF(i);`,
    ],
    ["set back before the loop", `q := REF(i);\nq := REF(z);\n${LOOP}`],
    ["set to NULL before the loop", `q := REF(i);\nq := NULL;\n${LOOP}`],
    ["given another pointer", `p := REF(z);\nq := REF(i);\nq := p;\n${LOOP}`],
    [
      "set back in both branches",
      `q := REF(i);\nIF b THEN q := REF(z); ELSE q := REF(k); END_IF;\n${LOOP}`,
    ],
    [
      "set in the loop before the store",
      "FOR i := 1 TO 3 DO\nq := REF(z); q^ := 0; q := REF(i);\nEND_FOR;",
    ],
    [
      "a REFERENCE TO rebound",
      "r REF= i; r REF= z;\nFOR i := 1 TO 3 DO\nr := 0;\nEND_FOR;",
    ],
  ])("is not warned: %s", (_what, body) => {
    expect(linesOf(body)).toEqual([]);
  });

  it.each<[string, string, number[]]>([
    ["set before the loop", `q := REF(i);\n${LOOP}`, [3]],
    [
      "set in one branch",
      `q := REF(z);\nIF b THEN q := REF(i); END_IF;\n${LOOP}`,
      [4],
    ],
    [
      "set back in one CASE only",
      `q := REF(i);\nCASE k OF 1: q := REF(z); END_CASE;\n${LOOP}`,
      [4],
    ],
    [
      "set at the end of each pass",
      "q := REF(z);\nFOR i := 1 TO 3 DO\nq^ := 0; q := REF(i);\nEND_FOR;",
      [3],
    ],
    ["left by the last run of the PROGRAM", `${LOOP}\nq := REF(i);`, [2]],
    [
      "left by the last run before a RETURN",
      `${LOOP}\nq := REF(i);\nIF b THEN RETURN; END_IF;\nq := REF(z);`,
      [2],
    ],
    [
      "set before a CONTINUE",
      "q := REF(z);\nFOR i := 1 TO 3 DO\nq^ := 0;\nIF b THEN q := REF(i); CONTINUE; END_IF;\nq := REF(z);\nEND_FOR;",
      [3],
    ],
    [
      "set before an EXIT of an inner loop",
      "FOR i := 1 TO 3 DO\nq := REF(z);\nWHILE b DO\nq := REF(i); EXIT;\nEND_WHILE;\nq^ := 0;\nEND_FOR;",
      [6],
    ],
    [
      "set in a REPEAT",
      `q := REF(z);\nREPEAT q := REF(i); UNTIL b END_REPEAT;\n${LOOP}`,
      [4],
    ],
    [
      "given a pointer to it",
      `p := REF(i);\nq := REF(i);\nq := p;\n${LOOP}`,
      [5],
    ],
    [
      "given what is not known",
      `q := REF(i);\nq := REF(z);\nq := SEL(b, p, q);\n${LOOP}`,
      [5],
    ],
    [
      "a REFERENCE TO, whose value is stored",
      "r REF= i;\nr := 5;\nFOR i := 1 TO 3 DO\nr := 0;\nEND_FOR;",
      [4],
    ],
  ])("is warned: %s", (_what, body, lines) => {
    expect(linesOf(body)).toEqual(lines);
  });

  // A FUNCTION's variables start anew, an instance's stay
  it("knows what a FUNCTION, METHOD and FUNCTION_BLOCK keep", () => {
    const body = `q := REF(z);\nIF b THEN q := REF(i); END_IF;`;
    const late = `${LOOP}\n${body}`;
    expect(linesOf(late, `FUNCTION F : INT\n${VARS}`, "END_FUNCTION")).toEqual(
      [],
    );
    expect(
      linesOf(
        late,
        `FUNCTION_BLOCK B\nMETHOD PUBLIC M\n${VARS}`,
        "END_METHOD\nEND_FUNCTION_BLOCK",
      ),
    ).toEqual([]);
    expect(
      linesOf(late, `FUNCTION_BLOCK B\n${VARS}`, "END_FUNCTION_BLOCK"),
    ).toEqual([2]);
    expect(
      linesOf(
        late,
        `FUNCTION_BLOCK B\n${VARS}\nMETHOD PUBLIC M`,
        "END_METHOD\nEND_FUNCTION_BLOCK",
      ),
    ).toEqual([2]);
    expect(
      linesOf(late, `PROGRAM Main\n${VARS.replace("VAR i", "VAR_TEMP i")}`),
    ).toEqual([]);
  });

  // Another METHOD gives the member q the reference
  const block = (body: string, own = "", take = "q := REF(i);"): number[] =>
    linesOf(
      body,
      `FUNCTION_BLOCK B\n${VARS}\nMETHOD PUBLIC Take\n${take}\nEND_METHOD\nMETHOD PUBLIC M\n${own}`,
      "END_METHOD\nEND_FUNCTION_BLOCK",
    );
  it.each<[string, string, number[]]>([
    ["before the METHOD runs", LOOP, [2]],
    ["in a call after it was set back", `q := REF(z);\nTake();\n${LOOP}`, [4]],
    [
      "in a call of the loop",
      "q := REF(z);\nFOR i := 1 TO 3 DO\nq^ := 0; Take();\nEND_FOR;",
      [3],
    ],
    ["set back before the loop", `q := REF(z);\n${LOOP}`, []],
    [
      "set back in the loop",
      "FOR i := 1 TO 3 DO\nq := REF(z); q^ := 0;\nEND_FOR;",
      [],
    ],
  ])("knows a reference another METHOD takes: %s", (_what, body, lines) => {
    expect(block(body)).toEqual(lines);
  });

  it("knows a local that hides what another METHOD names", () => {
    expect(block(LOOP, "VAR i : INT; END_VAR")).toEqual([]);
    expect(block(LOOP, "VAR q : REF_TO INT; END_VAR")).toEqual([]);
  });

  it("warns of a call only where the callee's reference may be the control variable", () => {
    const calls = (store: string): number => {
      const result = compile(
        `FUNCTION_BLOCK B\n${VARS}\nMETHOD PUBLIC S\n${store}\nEND_METHOD\nMETHOD PUBLIC M\nq := REF(i);\nFOR i := 1 TO 3 DO S(); END_FOR;\nEND_METHOD\nEND_FUNCTION_BLOCK\nPROGRAM Main VAR f : B; END_VAR f.M(); END_PROGRAM\n`,
        { dialect: "iec-3", features: ["+reference_to"] },
      );
      expect(result.errors).toEqual([]);
      return result.warnings.filter((w) => w.message.includes("by the call of"))
        .length;
    };
    expect(calls("q^ := 0;")).toBe(1);
    expect(calls("q := REF(z); q^ := 0;")).toBe(0);
  });
});
