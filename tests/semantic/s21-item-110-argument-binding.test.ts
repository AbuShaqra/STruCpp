// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 110: a positional argument binds the slot codegen binds. A named
 * argument claims its slot; the positional ones fill the rest in declaration
 * order (VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT alike).
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const errors = (
  source: string,
  options: { strict?: boolean; features?: string[] } = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

describe("S21 item 110: positional arguments after a named one", () => {
  const FA = (a: string, c: string, b: string): string => `FUNCTION fa : INT
VAR_INPUT ${a}; ${c}; ${b}; END_VAR
fa := 1;
END_FUNCTION`;

  it("checks a positional argument against the input codegen binds", () => {
    const source = `${FA("a : INT", "c : BOOL", "b : INT")}
PROGRAM Main
VAR i : STRING; t : INT; y : INT; END_VAR
y := fa(c := TRUE, i, t);
END_PROGRAM`;
    // The old mapping checked `i` against `c` (BOOL); codegen binds it to `a`
    expect(errors(source)).toEqual(["Cannot assign STRING to INT"]);
    expect(
      errors(`${FA("a : INT", "c : BOOL", "b : INT")}
PROGRAM Main
VAR i, t : INT; y : INT; END_VAR
y := fa(c := TRUE, i, t);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("checks a positional pointer argument against its own input", () => {
    const source = `FUNCTION fb2 : INT
VAR_INPUT p : POINTER TO INT; c : BOOL; END_VAR
fb2 := 0;
END_FUNCTION
PROGRAM Main
VAR x : INT; y : INT; END_VAR
y := fb2(c := TRUE, x);
END_PROGRAM`;
    // `x` binds `p`; the old mapping checked it against `c` and accepted it
    expect(errors(source)).toEqual([
      "An integer cannot be passed to the POINTER TO input 'p'; pass an address (ADR) or 0",
    ]);
    // The call codegen builds: x is the address of an INT
    expect(
      errors(`FUNCTION fb2 : INT
VAR_INPUT p : POINTER TO INT; c : BOOL; END_VAR
fb2 := 0;
END_FUNCTION
PROGRAM Main
VAR x : INT; y : INT; END_VAR
y := fb2(c := TRUE, ADR(x));
END_PROGRAM`),
    ).toEqual([]);
  });
});
