// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S22: TwinCAT S= (set) and R= (reset) assignments set or clear a BOOL when
 * the right-hand side is TRUE.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

describe("S22: TwinCAT S= and R= assignment", () => {
  it("compiles to set and reset logic", () => {
    const r = compile(
      `PROGRAM Main
VAR a, b, c : BOOL; END_VAR
a := FALSE;
b := TRUE;
a S= b;
c := TRUE;
c R= b;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("(A) | (B)");
    expect(r.cppCode).toContain("(C) & (!(B))");
  });
});
