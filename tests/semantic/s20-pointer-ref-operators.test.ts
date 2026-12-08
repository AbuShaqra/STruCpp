// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 76: a POINTER TO operand of `*`, `/`, `MOD`, `**`, a unary
 * `-`, `+` or `NOT` on a POINTER TO or REF_TO, and an ordering comparison of
 * a REF_TO with another address are refused with one error per statement.
 * Offsets, differences, `=`/`<>` and POINTER TO ordering stay accepted.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const program = (
  body: string,
): string => `TYPE S : STRUCT r : REF_TO DINT; p : POINTER TO DINT; END_STRUCT END_TYPE
TYPE ARI : REF_TO DINT; END_TYPE
PROGRAM MAIN
VAR x, d : DINT; lw : LINT; w : DWORD; b, c : BOOL; xw : __XWORD;
  r, r2 : REF_TO DINT; ar : ARI; s : S; p, p2 : POINTER TO DINT;
  pp : POINTER TO POINTER TO DINT;
END_VAR
${body}
END_PROGRAM`;

const FIRST = 8;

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

const OFFSET_ONLY = "An address can only be offset by + or - an integer";
const NO_ARITHMETIC =
  "There is no arithmetic on a REF_TO; use a POINTER TO and ADR(...) for address arithmetic";
const NOT_OPERAND =
  "A NOT operand is a pointer or an address; a bit operator takes a bit string or BOOL";
const NO_ORDER =
  "A REF_TO has no order; compare it with = or <>, or use a POINTER TO and ADR(...) to order addresses";

/** Each form gets exactly one error, containing `message`, with and without --strict. */
const expectOneError = (forms: string[], message: string): void => {
  for (const options of [{}, { strict: true }]) {
    for (const form of forms) {
      const got = diagnostics(form, options);
      expect(got.errors.length, `${form} ${JSON.stringify(options)}`).toBe(1);
      expect(got.errors[0], form).toContain(message);
    }
  }
};

describe("S20 item 76: operators on a POINTER TO", () => {
  it("refuses * / MOD ** with a POINTER TO operand", () => {
    expectOneError(
      [
        "lw := p * 2;",
        "lw := 2 * p;",
        "lw := p / 2;",
        "lw := p MOD 2;",
        "lw := p ** 2;",
        "lw := p * p2;",
        "lw := (p) * 2;",
        "lw := p * 2 + 1;",
        "lw := s.p * 2;",
        "lw := pp^ * 2;",
        "p := SEL(c, p, p * 2);",
        "lw := MAX(p * 2, 0);",
        "b := p * 2 = 0;",
        "b := p * 2 = 1.5;",
        "w := (p * 2) AND 1;",
      ],
      OFFSET_ONLY,
    );
  });

  it("refuses unary - + and NOT on a POINTER TO", () => {
    expectOneError(["lw := -p;", "lw := +p;", "lw := -p + 4;"], OFFSET_ONLY);
    expectOneError(["w := NOT p;"], NOT_OPERAND);
  });

  it("keeps offsets, differences, ordering and the pointee's arithmetic", () => {
    for (const options of [{}, { strict: true }]) {
      expect(
        diagnostics(
          `p := ADR(x);
p2 := p + 4;
p2 := p - 4;
lw := p - p2;
b := p > p2;
b := p <= ADR(x);
d := p^ * 2;
d := -p^;
d := s.p^ MOD 2;`,
          options,
        ),
      ).toEqual({ errors: [], warnings: [] });
    }
  });
});

describe("S20 item 76: unary operators on a REF_TO", () => {
  it("refuses - and + on a REF_TO as arithmetic", () => {
    expectOneError(
      ["d := -r;", "d := +r;", "d := -(r);", "d := -ar;", "d := -s.r;"],
      NO_ARITHMETIC,
    );
  });

  it("refuses NOT on a REF_TO as AND is", () => {
    expectOneError(["w := NOT r;", "b := NOT r;"], NOT_OPERAND);
  });

  it("reports a refused chain once", () => {
    expectOneError(
      [
        "lw := -(r + 0);",
        "lw := (r + 0) * p;",
        "b := r + 0 > r2;",
        "b := r + 4 = 1.5;",
        "w := (r + 0) OR 1;",
      ],
      NO_ARITHMETIC,
    );
  });

  it("leaves the referent alone", () => {
    expect(diagnostics("d := -r^;\nd := -s.r^;\nb := NOT (r^ > 0);")).toEqual({
      errors: [],
      warnings: [],
    });
  });
});

describe("S20 item 76: ordering a REF_TO", () => {
  it("refuses < > <= >= of a REF_TO and another address", () => {
    expectOneError(
      [
        "b := r > r2;",
        "b := r < r2;",
        "b := r <= r2;",
        "b := r >= r2;",
        "b := REF(x) > r;",
        "b := ar > REF(x);",
        "b := s.r < r;",
        "b := r > ADR(x);",
        "b := r > p;",
        "b := p > r;",
        "b := (r > r2) AND c;",
        "b := NOT (r > r2);",
      ],
      NO_ORDER,
    );
  });

  it("keeps = <> and the integer comparison of an address", () => {
    expect(
      diagnostics(`b := r = r2;
b := r <> r2;
b := r = REF(x);
b := r > 0;
b := 0 < r;
b := r > lw;
b := r > xw;
b := r^ > r2^;`),
    ).toEqual({ errors: [], warnings: [] });
  });
});
