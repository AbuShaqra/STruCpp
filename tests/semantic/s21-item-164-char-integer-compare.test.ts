// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 164: a CHAR compared with an integer in the default TwinCAT/CODESYS
 * flavour, refused under --dialect iec-3 and --strict.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const source = (body: string): string => `PROGRAM Main
VAR c : CHAR; i : INT; b : BYTE; w : WCHAR; x : BOOL; END_VAR
${body}
END_PROGRAM
`;

describe("S21 item 164: CHAR compared with an integer", () => {
  it("accepts CHAR/integer comparisons and compares the character code", () => {
    const r = compile(
      source(
        `x := c = 16#41;
x := c = 1;
x := c = i;
x := 16#41 = c;
x := c < i;
x := i < c;`,
      ),
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("iec_cmp_eq");
    expect(r.cppCode).toContain("iec_cmp_lt");
    expect(r.cppCode).toContain(
      "iec_cmp_eq(static_cast<uint8_t>(iec_unwrap(C)), iec_unwrap(I))",
    );
    expect(r.cppCode).toContain(
      "iec_cmp_lt(iec_unwrap(I), static_cast<uint8_t>(iec_unwrap(C)))",
    );
  });

  it("checks dereferenced CHAR comparisons and refuses unary CHAR operators", () => {
    const deref = compile(
      `PROGRAM Main VAR c : CHAR; b : BYTE; w : WCHAR; x : BOOL; p : POINTER TO CHAR; END_VAR
p := ADR(c);
x := p^ = 200;
x := 65 < p^;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(deref.errors.map((e) => e.message)).toEqual([]);
    expect(deref.cppCode).toContain("iec_cmp_eq");
    expect(deref.cppCode).toContain("iec_cmp_lt");
    for (const options of [{ dialect: "iec-3" as const }, { strict: true }]) {
      const r = compile(
        `PROGRAM Main VAR c : CHAR; x : BOOL; p : POINTER TO CHAR; END_VAR
p := ADR(c);
x := p^ = 200;
END_PROGRAM`,
        { headerFileName: "generated.hpp", ...options },
      );
      expect(
        r.errors.map((e) => e.message),
        JSON.stringify(options),
      ).toContain(
        "Cannot compare CHAR with INT; a CHAR compares only with a CHAR",
      );
    }
    for (const body of ["x := p^ = b;", "x := p^ = w;", "x := p^ = 1.0;"]) {
      const r = compile(
        `PROGRAM Main VAR c : CHAR; b : BYTE; w : WCHAR; x : BOOL; p : POINTER TO CHAR; END_VAR
p := ADR(c);
${body}
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      );
      expect(
        r.errors
          .map((e) => e.message)
          .some((m) => m.startsWith("Cannot compare CHAR with")),
        body,
      ).toBe(true);
    }
    for (const [body, op] of [
      ["x := -c = 65;", "-"],
      ["x := +c = 65;", "+"],
      ["x := NOT c = 65;", "NOT"],
    ] as const) {
      const r = compile(source(body), { headerFileName: "generated.hpp" });
      expect(
        r.errors.map((e) => e.message),
        body,
      ).toContain(`Operator '${op}' does not apply to CHAR`);
    }
    const derefUnary = compile(
      `PROGRAM Main VAR c : CHAR; wc : WCHAR; x : BOOL; p : POINTER TO CHAR; pw : POINTER TO WCHAR; END_VAR
p := ADR(c);
pw := ADR(wc);
x := -p^ = 65;
x := +p^ = 65;
x := NOT p^ = 65;
x := -pw^ = 65;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(derefUnary.errors.map((e) => e.message)).toEqual([
      "Operator '-' does not apply to CHAR",
      "Operator '+' does not apply to CHAR",
      "Operator 'NOT' does not apply to CHAR",
      "Operator '-' does not apply to WCHAR",
    ]);
  });

  it("refuses the comparisons under iec-3 and --strict", () => {
    for (const options of [{ dialect: "iec-3" as const }, { strict: true }]) {
      const left = compile(source("x := c = 16#41;"), {
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(
        left.errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual([
        "Cannot compare CHAR with INT; a CHAR compares only with a CHAR",
      ]);
      const reverse = compile(source("x := 16#41 = c;"), {
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(
        reverse.errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual([
        "Cannot compare INT with CHAR; a CHAR compares only with a CHAR",
      ]);
    }
  });

  it("still refuses CHAR beside a bit string, WCHAR or REAL", () => {
    expect(
      compile(source("x := c = b;"), {
        headerFileName: "generated.hpp",
      }).errors.map((e) => e.message),
    ).toEqual([
      "Cannot compare CHAR with BYTE; a CHAR compares only with a CHAR",
    ]);
    expect(
      compile(source("x := c = w;"), {
        headerFileName: "generated.hpp",
      }).errors.map((e) => e.message),
    ).toEqual([
      "Cannot compare CHAR with WCHAR; a CHAR compares only with a CHAR",
    ]);
    expect(
      compile(source("x := c = 1.0;"), {
        headerFileName: "generated.hpp",
      }).errors.map((e) => e.message),
    ).toContain(
      "Cannot compare CHAR with REAL; a CHAR compares only with a CHAR",
    );
  });
});
