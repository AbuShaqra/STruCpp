// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Stores through pointers and of addresses: a sum with a selected or returned
 * pointer is an address, a dereferenced CHAR takes no number, and a pointer a
 * PROPERTY gives into a constant is reported where it is copied. A STRING
 * length named by a supplied constant is compared by its value. Under iec-3 a
 * FOR control variable changed by a call in the body is reported.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";

function run(
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } {
  const r = compile(source, options);
  const text = (e: { line: number; column: number; message: string }): string =>
    `${e.line}:${e.column}: ${e.message}`;
  return { errors: r.errors.map(text), warnings: r.warnings.map(text) };
}

const program = (vars: string, body: string, before = ""): string =>
  `PROGRAM Main VAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n${before}`;

describe("a selected or returned pointer plus a number", () => {
  const VARS =
    "k : INT; d : DWORD; ul : ULINT; lw : LWORD; g : BOOL; v : INT; q : POINTER TO INT; f : Fb;";
  const DECLS = `FUNCTION Fp : POINTER TO INT
Fp := 0;
END_FUNCTION
FUNCTION_BLOCK Fb
VAR z : INT; END_VAR
METHOD M : POINTER TO INT
M := ADR(z);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Fi : INT VAR_INPUT x : INT; END_VAR
Fi := x;
END_FUNCTION
`;
  const cannot = (type: string): string =>
    `__XWORD gives a 64-bit address, which ${type} cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT`;

  it.each([
    ["k := SEL(g, q, q) + 1;", "INT"],
    ["k := MUX(0, q, q) + 1;", "INT"],
    ["k := 1 + SEL(g, q, q);", "INT"],
    ["k := (SEL(g, q, q)) - v;", "INT"],
    ["k := SEL(g, q, q) + 1 + 1;", "INT"],
    ["k := Fp() + 1;", "INT"],
    ["k := f.M() + 1;", "INT"],
    ["d := SEL(g, q, q) + 1;", "DWORD"],
  ])("is refused in a narrow integer: %s", (stmt, type) => {
    for (const options of [{}, { strict: true }]) {
      const at = stmt.indexOf(":=") + 4;
      expect(run(program(VARS, stmt, DECLS), options).errors).toEqual([
        `2:${at}: ${cannot(type)}`,
      ]);
    }
  });

  it("is refused in an INT input", () => {
    expect(
      run(program(VARS, "k := Fi(SEL(g, q, q) + 1);", DECLS)).errors,
    ).toEqual([`2:9: ${cannot("INT")}`]);
  });

  it("is accepted in a 64-bit integer and a pointer", () => {
    expect(
      run(
        program(
          VARS,
          "ul := SEL(g, q, q) + 2;\nlw := MUX(0, q, q) + 2;\nul := Fp() + 2;\nq := SEL(g, q, q) + 2;\nk := SEL(g, 1, 2) + 1;",
          DECLS,
        ),
      ),
    ).toEqual({ errors: [], warnings: [] });
  });
});
