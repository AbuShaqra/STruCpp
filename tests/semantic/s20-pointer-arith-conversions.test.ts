// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 26: arithmetic on a REF_TO is refused with one error; a
 * dereferenced POINTER TO stored into a POINTER TO of another pointee is
 * checked as `pi := pd` is; `ADR(x) + n` beside a pointer in SEL/MUX is the
 * address `ADR(x)` is.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const program = (
  body: string,
): string => `TYPE S : STRUCT r : REF_TO DINT; pp : POINTER TO POINTER TO DINT; END_STRUCT END_TYPE
TYPE ARI : REF_TO DINT; END_TYPE
PROGRAM MAIN
VAR x, y : DINT; i : INT; lw : LINT; d : DINT; b, c : BOOL; xw : __XWORD;
  r, r2 : REF_TO DINT; ar : ARI; s : S; rr : REF_TO REF_TO DINT;
  p, pd : POINTER TO DINT; pi : POINTER TO INT; pr : POINTER TO REAL;
  pp : POINTER TO POINTER TO DINT; ppp : POINTER TO POINTER TO POINTER TO DINT;
END_VAR
${body}
END_PROGRAM`;

const FIRST = 9;

const diagnostics = (
  body: string,
  options: CompileOptions = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(program(body), options);
  return {
    errors: r.errors.map((e) => `${e.line - FIRST + 1}: ${e.message}`),
    warnings: r.warnings.map((e) => `${e.line - FIRST + 1}: ${e.message}`),
  };
};

const NO_ARITHMETIC =
  "There is no arithmetic on a REF_TO; use a POINTER TO and ADR(...) for address arithmetic";

describe("S20 item 26: REF_TO arithmetic", () => {
  it("refuses + - * / MOD ** on a REF_TO with one error per statement", () => {
    const forms = [
      "p := r + 0;",
      "p := 4 + r;",
      "p := r - 4;",
      "r2 := r + 0;",
      "lw := r + 0;",
      "lw := r - REF(x);",
      "lw := r - p;",
      "lw := p - r;",
      "lw := r - r2;",
      "b := r + 4 = p;",
      "p := REF(x) + 4;",
      "lw := r + 0 - 1;",
      "d := r * 2;",
      "d := r / 2;",
      "d := r MOD 2;",
      "lw := r ** 2;",
      "p := (r) + 1;",
      "p := ar + 4;",
      "p := s.r + 4;",
      "p := rr^ + 4;",
      "p := SEL(c, p, r + 4);",
      "lw := MAX(r + 4, 0);",
    ];
    for (const options of [{}, { strict: true }]) {
      for (const form of forms) {
        const got = diagnostics(form, options);
        expect(got.errors.length, form).toBe(1);
        expect(got.errors[0], form).toContain(NO_ARITHMETIC);
      }
    }
  });

  it("leaves the referent's arithmetic and comparisons alone", () => {
    expect(
      diagnostics(`r := REF(x);
d := r^ + 1;
d := s.r^ * 2;
d := rr^^ + 1;
b := r = r2;
p := p + 4;`),
    ).toEqual({ errors: [], warnings: [] });
  });
});

describe("S20 item 26: a dereferenced pointer into a POINTER TO", () => {
  it("checks pi := pp^ as pi := pd", () => {
    const body = `pi := pd;
pi := pp^;
pi := (pp^);
pi := s.pp^;
pi := ppp^^;
pr := pp^;
p := pp^;`;
    expect(diagnostics(body)).toEqual({
      errors: [],
      warnings: [
        "1: Implicit narrowing conversion from DINT to INT",
        "2: Implicit narrowing conversion from DINT to INT",
        "3: Implicit narrowing conversion from DINT to INT",
        "4: Implicit narrowing conversion from DINT to INT",
        "5: Implicit narrowing conversion from DINT to INT",
      ],
    });
    const strict =
      "Implicit conversion from DINT to INT is not allowed; use DINT_TO_INT";
    expect(diagnostics(body, { strict: true }).errors).toEqual([
      `1: ${strict}`,
      `2: ${strict}`,
      `3: ${strict}`,
      `4: ${strict}`,
      `5: ${strict}`,
      "6: Implicit conversion from DINT to REAL is not allowed; use DINT_TO_REAL",
    ]);
  });
});

describe("S20 item 26: ADR(x) + n beside a pointer", () => {
  it("accepts the offset where ADR(x) is accepted", () => {
    for (const options of [{}, { strict: true }]) {
      expect(
        diagnostics(
          `p := SEL(c, p, ADR(x) + 4);
p := SEL(c, ADR(x) + 4, p);
p := SEL(c, p, 4 + ADR(x));
p := SEL(c, p, ADR(x) - 4);
p := SEL(c, p, ADR(x) + 4 + 4);
p := MUX(1, p, ADR(x) + 4);
p := SEL(c, ADR(x), ADR(x) + 4);`,
          options,
        ),
      ).toEqual({ errors: [], warnings: [] });
    }
  });

  it("keeps the refusals ADR(x) and an __XWORD have", () => {
    expect(diagnostics("p := SEL(c, p, ADR(i) + 4);").errors).toEqual([
      "1: 'SEL' mixes POINTER TO DINT and POINTER TO INT; a selection takes one type",
    ]);
    expect(diagnostics("p := SEL(c, p, ADR(x) + xw);").errors).toEqual([
      "1: 'SEL' mixes POINTER TO DINT and __XWORD; a selection takes one type",
    ]);
    expect(diagnostics("r := SEL(c, r, ADR(x) + 4);").errors).toEqual([
      "1: 'SEL' mixes REF_TO DINT and POINTER TO DINT; a selection takes one type",
    ]);
  });
});
