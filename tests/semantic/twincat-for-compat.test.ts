// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * TwinCAT FOR compatibility: bit-string control variables under permissive_for
 * and enum start/end bounds under enum_integer_ops, refused under iec-3/--strict.
 */
import { describe, it, expect } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";

const errorsOf = (source: string, opts: CompileOptions = {}): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...opts }).errors.map(
    (e) => e.message,
  );

const WORD_FOR = `PROGRAM Main
VAR w : WORD; n : INT := 4; c : INT; END_VAR
FOR w := 1 TO n DO c := c + 1; END_FOR;
END_PROGRAM
`;

const ENUM_FOR = `TYPE E_Max : INT (START := 1, LIMIT := 4); END_TYPE
PROGRAM Main
VAR i : INT; c : INT; END_VAR
FOR i := E_Max#START TO E_Max#LIMIT DO c := c + i; END_FOR;
END_PROGRAM
`;

describe("TwinCAT FOR compatibility", () => {
  it("accepts BYTE, WORD, DWORD and LWORD control variables by default and with the TwinCAT profile", () => {
    for (const type of ["BYTE", "WORD", "DWORD", "LWORD"]) {
      const src = `PROGRAM Main
VAR ctrl : ${type}; n : INT := 3; c : INT; END_VAR
FOR ctrl := 1 TO n DO c := c + 1; END_FOR;
END_PROGRAM
`;
      expect(errorsOf(src)).toEqual([]);
      expect(errorsOf(src, { features: ["+permissive_for"] })).toEqual([]);
    }
    const r = compile(WORD_FOR, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("for (W = 1; W <= N; W++)");
  });

  it("refuses a bit-string FOR control variable under iec-3 and --strict", () => {
    const expected = [
      "FOR control variable 'w' must be an integer type, got WORD",
    ];
    expect(errorsOf(WORD_FOR, { dialect: "iec-3" })).toEqual(expected);
    expect(errorsOf(WORD_FOR, { strict: true })).toEqual(expected);
    expect(errorsOf(WORD_FOR, { features: ["-permissive_for"] })).toEqual(
      expected,
    );
  });

  it("accepts enum start and end bounds under enum_integer_ops and casts them to the control type", () => {
    const r = compile(ENUM_FOR, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("static_cast<INT_t>");
    expect(r.cppCode).toContain("E_MAX::START");
    expect(r.cppCode).toContain("E_MAX::LIMIT");

    const word = compile(
      `TYPE E_B : WORD (A := 1, B := 3); END_TYPE
PROGRAM Main
VAR w : WORD; c : INT; END_VAR
FOR w := E_B#A TO E_B#B DO c := c + 1; END_FOR;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(word.errors).toEqual([]);
    expect(word.cppCode).toContain("static_cast<WORD_t>");
  });

  it("refuses enum FOR bounds under iec-3, --strict and enum_integer_ops off", () => {
    const expected = [
      "Cannot assign E_Max to INT",
      "Cannot assign E_Max to INT",
    ];
    expect(errorsOf(ENUM_FOR, { dialect: "iec-3" })).toEqual(expected);
    expect(errorsOf(ENUM_FOR, { strict: true })).toEqual(expected);
    expect(errorsOf(ENUM_FOR, { features: ["-enum_integer_ops"] })).toEqual(
      expected,
    );
  });

  it.each([
    ["enum_integer_ops off", { features: ["-enum_integer_ops"] }],
    ["iec-3", { dialect: "iec-3" }],
    ["strict", { strict: true }],
  ] as Array<[string, CompileOptions]>)(
    "refuses an enum FOR step (%s)",
    (_label, opts) => {
      const src = `TYPE E_Max : INT (LIMIT := 4); END_TYPE
PROGRAM Main
VAR i, sum : INT; END_VAR
FOR i := 1 TO 4 BY E_Max#LIMIT DO sum := sum + 1; END_FOR;
END_PROGRAM
`;
      expect(errorsOf(src, opts)).toEqual([
        "The step (BY) of a FOR loop must be an integer, not 'E_Max': convert it with TO_INT or the like",
      ]);
    },
  );
});
