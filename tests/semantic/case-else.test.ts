// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy
/**
 * A CASE ELSE is the default branch covering the values no label matches; it
 * is valid after labels, with one or more labels, with no labels, and in a
 * nested CASE.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

type Options = Parameters<typeof compile>[1];

const MODES: Array<[string, Options]> = [
  ["default", {}],
  ["strict", { strict: true }],
  ["iec-3", { dialect: "iec-3" }],
];

describe("CASE ELSE default branch", () => {
  for (const [label, options] of MODES) {
    it(`accepts ELSE after case labels in ${label}`, () => {
      const r = compile(
        `PROGRAM Main
VAR x : INT := 2; r : INT; END_VAR
CASE x OF 1: r := 10; 2, 3: r := 20; ELSE r := 99; END_CASE;
CASE x OF 1: r := 1; ELSE r := 2; END_CASE;
CASE x OF ELSE r := 3; END_CASE;
END_PROGRAM
`,
        { ...options, headerFileName: "generated.hpp" },
      );
      expect(
        r.errors.map((e) => `${e.line}: ${e.message}`),
        label,
      ).toEqual(
        label === "iec-3"
          ? ["5: CASE without a label needs the feature empty_constructs"]
          : [],
      );
      if (label === "iec-3") return;
      expect(r.warnings, label).toEqual([]);
      expect(r.cppCode, label).toContain("default:");
    });

    it(`keeps ELSE in nested and empty CASE branches in ${label}`, () => {
      const r = compile(
        `PROGRAM Main
VAR x : INT := 2; y : INT := 5; r : INT; END_VAR
CASE x OF
  1: ;
  ELSE
    CASE y OF
      5: r := 55;
      ELSE r := 66;
    END_CASE;
END_CASE;
CASE x OF 1: ; 2: r := 2; ELSE ; END_CASE;
END_PROGRAM
`,
        { ...options, headerFileName: "generated.hpp" },
      );
      expect(r.errors, label).toEqual([]);
      expect(r.warnings, label).toEqual([]);
      expect(r.cppCode, label).toContain("default:");
    });
  }

  it("accepts an enumeration CASE ELSE", () => {
    const r = compile(
      `TYPE E : (A, B, C); END_TYPE
PROGRAM Main
VAR e : E := E#C; r : INT; END_VAR
CASE e OF E#A: r := 1; E#B: r := 2; ELSE r := 9; END_CASE;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("default:");
  });
});
