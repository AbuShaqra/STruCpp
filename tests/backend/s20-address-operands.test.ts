// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An address operand of a standard selection, shift or conversion function is
 * lowered to its integer value, and a generic over `__XWORD` names `IEC_XWORD`.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const program = (body: string): string => `PROGRAM MAIN
VAR x : INT; lw : LWORD; u : UDINT; xw : __XWORD; p : POINTER TO INT; END_VAR
${body}
END_PROGRAM`;

const cpp = (body: string): string => {
  const r = compile(program(body));
  expect(r.errors).toEqual([]);
  return r.cppCode;
};

describe("S20: address operands of standard functions", () => {
  it.each([
    "lw := MAX(ADR(x), 0);",
    "lw := LIMIT(0, ADR(x), lw);",
    "lw := SEL(TRUE, ADR(x), 0);",
    "lw := MUX(0, ADR(x), 0);",
    "lw := SHL(ADR(x), 1);",
    "lw := ROR(ADR(x), 1);",
    "u := TO_UDINT(ADR(x));",
    "lw := AND(ADR(x), 16#FF);",
    "lw := ADD(ADR(x), 1);",
  ])("%s passes the address's integer value", (body) => {
    expect(cpp(body)).toContain(
      "static_cast<XWORD_t>(strucpp::address_bits(&(X)))",
    );
  });

  it("converts a POINTER TO variable by its address", () => {
    expect(cpp("lw := TO_LWORD(p);")).toContain(
      "static_cast<XWORD_t>(strucpp::address_bits(P))",
    );
  });

  it("names IEC_XWORD for a generic over __XWORD", () => {
    const code = cpp("lw := MAX(xw, 0);");
    expect(code).toContain("static_cast<IEC_XWORD>(0)");
    expect(code).not.toContain("IEC___XWORD");
  });

  it("still refuses a pointer where the generic takes no address", () => {
    expect(
      compile(program("lw := MAX(p, 0);")).errors.map((e) => e.message),
    ).toEqual([
      "Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got POINTER TO INT",
    ]);
    expect(
      compile(program("lw := ABS(ADR(x));")).errors.map((e) => e.message),
    ).toEqual([
      "Argument 'IN' of 'ABS' expects ANY_NUM, got __XWORD (an address)",
    ]);
  });
});
