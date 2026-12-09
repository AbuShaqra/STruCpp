// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 95 review: a CASE label list longer than eight tokens
 * (`E.A, E.B, E.C:`, `__SYSTEM.TYPE_CLASS.TYPE_INT, ...:`) did not parse: the
 * label lookahead stopped after eight tokens. It now scans to the colon, and
 * still tells a label from the statements of the element before it.
 */
import { describe, it, expect } from "vitest";
import { parse } from "../../src/frontend/parser.js";
import { buildAST } from "../../src/frontend/ast-builder.js";
import type { CaseStatement } from "../../src/frontend/ast.js";

/** The CASE of `body` (in a PROGRAM): each element's label count and statement count. */
const shape = (body: string, decls = ""): Array<[number, number]> => {
  const result = parse(`TYPE MyE : (A1, B1, C1, D1); END_TYPE
PROGRAM Main
VAR e : MyE; x, y, a, b : INT; fb : TON; ${decls}END_VAR
${body}
END_PROGRAM`);
  expect(result.errors).toEqual([]);
  const unit = buildAST(result.cst!);
  const stmt = unit.programs[0]!.body[0] as CaseStatement;
  expect(stmt.kind).toBe("CaseStatement");
  return stmt.cases.map((c) => [c.labels.length, c.statements.length]);
};

describe("S20 item 95: CASE label lists of any length", () => {
  it("parses a list of qualified enumeration values", () => {
    expect(
      shape(`CASE e OF
  MyE.A1, MyE.B1, MyE.C1: x := 1;
  MyE.D1: x := 2;
END_CASE`),
    ).toEqual([
      [3, 1],
      [1, 1],
    ]);
  });

  it("parses a list of __SYSTEM.TYPE_CLASS values", () => {
    expect(
      shape(`CASE x OF
  __SYSTEM.TYPE_CLASS.TYPE_INT, __SYSTEM.TYPE_CLASS.TYPE_DINT, __SYSTEM.TYPE_CLASS.TYPE_LINT: y := 1;
END_CASE`),
    ).toEqual([[3, 1]]);
  });

  it("parses long lists of integers, negatives, ranges and typed values", () => {
    expect(
      shape(`CASE x OF
  1, 2, 3, 4, 5, 6, 7, 8: y := 1;
  -1, -2, -3, -4, -5: y := 2;
  10..15, 20..25, 30..35: y := 3;
  INT#40, INT#41, INT#42, INT#43, INT#44: y := 4;
END_CASE`),
    ).toEqual([
      [8, 1],
      [5, 1],
      [3, 1],
      [5, 1],
    ]);
    expect(
      shape(`CASE e OF
  MyE#A1, MyE#B1, MyE#C1, MyE#D1: x := 1;
END_CASE`),
    ).toEqual([[4, 1]]);
  });

  it("parses labels written with operator keywords (NOT 16#00F0)", () => {
    expect(
      shape(`CASE x OF
  NOT 16#00F0: y := 1;
  1, NOT 16#0F, 16#1 OR 16#2: y := 2;
  7 MOD 4, 16#3 AND 16#1, 16#3 XOR 16#1: y := 3;
  3 - -1, 1, 5..10 - -1: y := 4;
END_CASE`),
    ).toEqual([
      [1, 1],
      [3, 1],
      [3, 1],
      [3, 1],
    ]);
  });

  it("keeps the statements of an element apart from the next label", () => {
    expect(
      shape(
        `CASE x OF
  1: y := 1;
     a := (b + y) * 2;
     fb(IN := TRUE, PT := T#1s);
     pr REF= a;
     e := MyE.A1;
  2..5:
     IF a > b THEN y := 2; END_IF;
  MyE.A1, MyE.B1, MyE.C1: y := 3;
ELSE
  y := 4;
END_CASE`,
        "pr : REFERENCE TO INT; ",
      ),
    ).toEqual([
      [1, 5],
      [1, 1],
      [3, 1],
    ]);
  });

  it.each([
    ["a run of NOT", Array.from({ length: 2000 }, () => "NOT").join(" ")],
    ["two binary operators", "AND OR"],
    [
      "alternating prefixes",
      Array.from({ length: 1000 }, () => "- NOT").join(" ") + " 1",
    ],
    [
      "operator keywords only",
      Array.from({ length: 50 }, () => "AND OR XOR MOD").join(" "),
    ],
  ])("stops at stray operator keywords (%s): a few errors", (_name, stray) => {
    const started = Date.now();
    const result = parse(`PROGRAM P
VAR x, k : INT; END_VAR
CASE x OF
1: k := 1;
2: ${stray}
3: k := 3;
END_CASE
END_PROGRAM`);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.length).toBeLessThanOrEqual(4);
  });

  it("stops at a stray operand: a few errors, the first at it", () => {
    const stray = Array.from({ length: 2000 }, () => "k").join(" ");
    const started = Date.now();
    const result = parse(`PROGRAM P
VAR x, k : INT; END_VAR
CASE x OF
1: k := 1;
2: ${stray}
3: k := 3;
END_CASE
END_PROGRAM`);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.length).toBeLessThanOrEqual(4);
    const first = result.errors[0]!.token;
    expect([first.startLine, first.startColumn]).toEqual([5, 4]);
  });
});
