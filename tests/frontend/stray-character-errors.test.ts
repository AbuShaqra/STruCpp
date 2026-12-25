// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A character ST does not have gives one error: what the parser says at the
 * token after it follows from it and is left out.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { parseTestSource } from "../../src/frontend/parser.js";

const SIGNS = ["%", "?", "||", "$", "\\", "~", "`", "!", "@", "§"];

const sitesOf = (statement: string): string[] =>
  compile(`FUNCTION FA : INT
VAR_INPUT x : INT; END_VAR
FA := x;
END_FUNCTION
PROGRAM Main
VAR a, b, c : INT; ar : ARRAY[0..3] OF INT; END_VAR
${statement}
nope := 1;
END_PROGRAM
`).errors.map((e) => `${e.line}:${e.column}`);

describe("a character ST does not have", () => {
  it.each(SIGNS)("gives one error in each place: %s", (sign) => {
    for (const statement of [
      `a := b ${sign} 2;`,
      `a := b ${sign} c;`,
      `a := b ${sign} (c + 1);`,
      `a := ar[1] ${sign} (c + 1);`,
      `a := ${sign}b;`,
      `a := b ${sign};`,
      `${sign} a := 1;`,
      `a := 1; ${sign}`,
      `a ${sign} := 1;`,
      `FA(1 ${sign} 2);`,
      `FA(b ${sign} (c));`,
      `a := ar[b ${sign} (c)];`,
      `IF a > 1 ${sign} b > 2 THEN a := 1; END_IF`,
    ]) {
      const column = statement.indexOf(sign) + 1;
      const sites = sitesOf(statement).filter((s) => s.startsWith("7:"));
      expect([statement, ...sites]).toEqual([statement, `7:${column}`]);
    }
  });

  it("is read as the operator it means, so the rest is still checked", () => {
    for (const statement of [
      "a := b % c;",
      "a := b % (c + 1);",
      "a := b || c;",
      "a := b $ (c + 1);",
    ]) {
      expect(sitesOf(statement)).toEqual(["7:8", "8:1"]);
    }
  });

  it("gives one error for each of them", () => {
    expect(sitesOf("a := b ? 2 $ 3;").slice(0, 2)).toEqual(["7:8", "7:12"]);
  });

  it("leaves the errors that do not follow from it", () => {
    expect(sitesOf("a := b $ + 1; a := (2;")).toEqual(["7:8", "7:22", "8:1"]);
  });

  it("gives one error in a test file", () => {
    const { errors } = parseTestSource(
      "TEST 'a'\nVAR a, b : INT; END_VAR\na := b $ 2;\nEND_TEST\n",
    );
    expect(errors).toHaveLength(1);
  });
});
