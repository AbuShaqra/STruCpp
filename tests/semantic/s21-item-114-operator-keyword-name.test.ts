// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 114: an operator keyword used as a name is checked as any name.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const program = (body: string, decls = "y : INT; k : INT;"): string =>
  `PROGRAM P\nVAR ${decls} END_VAR\n${body}\nEND_PROGRAM\n`;

describe("S21 item 114: operator keywords as names", () => {
  it("refuses undeclared operator keywords used as values", () => {
    for (const [body, name] of [
      ["y := -NOT;", "NOT"],
      ["k := AND OR 3;", "AND"],
      ["k := MOD;", "MOD"],
      ["k := OR;", "OR"],
      ["k := XOR;", "XOR"],
    ] as const) {
      const r = compile(program(body), { headerFileName: "generated.hpp" });
      expect(r.errors.map((e) => e.message)).toContain(
        `Undeclared variable '${name}'`,
      );
    }
  });

  it("accepts a declared operator keyword and the function-call form", () => {
    const declared = compile(
      program("AND := 3; y := AND;", "AND : INT; y : INT;"),
      { headerFileName: "generated.hpp" },
    );
    expect(declared.errors).toEqual([]);
    const call = compile(
      program("k := AND(y, 3); k := OR(k, y);", "y : INT; k : INT;"),
      { headerFileName: "generated.hpp" },
    );
    expect(call.errors).toEqual([]);
  });
});
