// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 14: the 64-bit address guard sees addresses inside expressions
 * (`xw + 1`, `ADD(ADR(x), 1) + 1`), a conversion of an address into a
 * narrower type warns (an error under iec-3 and --strict), and the comparison
 * functions take a pointer or address as the comparison operators do.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const program = (body: string): string => `PROGRAM MAIN
VAR x, y : INT; xw : __XWORD; d : DINT; u : ULINT; l : LWORD; r : REAL;
  s : STRING; lr : LREAL; b : BOOL; c : CHAR; dw : DWORD;
  p, q : POINTER TO INT; rf : REF_TO INT; pr : POINTER TO REAL; END_VAR
${body}
END_PROGRAM`;

const diagnostics = (
  body: string,
  options: CompileOptions = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(program(body), options);
  return {
    errors: r.errors.map((e) => `${e.line}: ${e.message}`),
    warnings: r.warnings.map((e) => `${e.line}: ${e.message}`),
  };
};

const narrow = (line: number, what: string, type: string): string =>
  `${line}: ${what} gives a 64-bit address, which ${type} cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT`;

const kept = (line: number, fn: string, type: string): string =>
  `${line}: ${fn} of an address keeps only part of it: ${type} cannot hold a 64-bit address; convert to __XWORD, LWORD or ULINT to keep it`;

describe("S20 item 14: addresses in expressions", () => {
  it("refuses an address offset stored into a narrow integer", () => {
    for (const options of [{}, { strict: true }]) {
      expect(
        diagnostics(
          `d := xw + 1;
d := ADD(xw, 1) + 1;
d := ADD(ADR(x), 1) + 1;
d := 1 + xw;`,
          options,
        ).errors,
      ).toEqual([
        narrow(5, "__XWORD", "DINT"),
        narrow(6, "__XWORD", "DINT"),
        narrow(7, "__XWORD", "DINT"),
        narrow(8, "__XWORD", "DINT"),
      ]);
    }
  });

  it("types an address offset as an address, so a 64-bit integer takes it", () => {
    expect(
      diagnostics(`u := ADD(ADR(x), 1) + 1;
u := xw + 4;
xw := xw - 2;`),
    ).toEqual({ errors: [], warnings: [] });
  });

  it("keeps an address difference an integer", () => {
    expect(
      diagnostics(`d := TO_DINT(ADR(x) - ADR(y));
d := TO_DINT(ADR(x) - ADR(y) + 1);`),
    ).toEqual({ errors: [], warnings: [] });
  });
});

describe("S20 item 14: conversions of an address", () => {
  const body = `d := TO_DINT(ADR(x));
r := TO_REAL(ADR(x));
dw := TO_DWORD(p);
d := TO_DINT(rf);
d := UDINT_TO_DINT(ADR(x));
c := TO_CHAR(xw + 4);`;
  const expected = [
    kept(5, "TO_DINT", "DINT"),
    kept(6, "TO_REAL", "REAL"),
    kept(7, "TO_DWORD", "DWORD"),
    kept(8, "TO_DINT", "DINT"),
    kept(9, "UDINT_TO_DINT", "UDINT"),
    kept(10, "TO_CHAR", "CHAR"),
  ];

  it("warns by default", () => {
    expect(diagnostics(body)).toEqual({ errors: [], warnings: expected });
  });

  it("is an error under iec-3 and --strict", () => {
    expect(
      diagnostics(body, {
        dialect: "iec-3",
        features: ["+pointer_to", "+address_words"],
      }).errors,
    ).toEqual(expected);
    expect(diagnostics(body, { strict: true }).errors).toEqual(expected);
  });

  it("accepts a conversion that keeps the address or does not narrow it", () => {
    for (const options of [{}, { strict: true }]) {
      expect(
        diagnostics(
          `l := TO_LWORD(ADR(x));
u := TO_ULINT(p);
s := TO_STRING(ADR(x));
lr := TO_LREAL(ADR(x));
b := TO_BOOL(ADR(x));
d := TO_DINT(x);`,
          options,
        ),
      ).toEqual({ errors: [], warnings: [] });
    }
  });
});

describe("S20 item 14: comparison functions", () => {
  it("compare a pointer or address as the operators do", () => {
    expect(
      diagnostics(`b := EQ(ADR(x), p);
b := NE(p, ADR(x));
b := EQ(p, q);
b := GT(ADR(x), p);
b := LE(p, xw);
b := EQ(rf, REF(x));
b := NE(p, 0);`),
    ).toEqual({ errors: [], warnings: [] });
  });

  it("reports an operand's warning once", () => {
    expect(diagnostics("b := EQ(p, TO_DINT(ADR(x)));")).toEqual({
      errors: [],
      warnings: [kept(5, "TO_DINT", "DINT")],
    });
  });

  it("keeps refusing a pointer beside a REAL or STRING", () => {
    expect(
      diagnostics(`b := EQ(p, 1.5);
b := GT(p, 'abc');`).errors,
    ).toEqual([
      "5: Argument 'IN1' of 'EQ' expects ANY_ELEMENTARY, got POINTER TO INT",
      "6: Argument 'IN1' of 'GT' expects ANY_ELEMENTARY, got POINTER TO INT",
    ]);
  });
});
