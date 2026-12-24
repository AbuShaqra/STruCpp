// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The effects of long chains of calls that end in a recursive cycle: found
 * without deep recursion in the compiler, and exactly.
 */

import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const DEPTH = 1500;

/** The C++ of `G(gx, C0(1))`, C0 calling down to a cycle that does `last`. */
const chain = (last: string): string => {
  const parts = [
    "VAR_GLOBAL gx : INT; END_VAR",
    "FUNCTION G : INT VAR_INPUT a, b : INT; END_VAR G := a * 100 + b; END_FUNCTION",
  ];
  const f = (name: string, body: string): string =>
    `FUNCTION ${name} : INT VAR_INPUT n : INT; END_VAR ${body} END_FUNCTION`;
  for (let i = 0; i < DEPTH; i++) {
    parts.push(f(`C${i}`, `C${i} := C${i + 1}(n);`));
  }
  parts.push(
    f(`C${DEPTH}`, `IF n > 0 THEN C${DEPTH} := Back(n - 1); END_IF;`),
    f("Back", `Back := C${DEPTH}(n); ${last}`),
    "PROGRAM Main VAR r : INT; END_VAR r := G(gx, C0(1)); END_PROGRAM",
  );
  const result = compile(parts.join("\n"));
  expect(result.errors).toEqual([]);
  return result.cppCode;
};

describe("effects of a chain of calls ending in a cycle", () => {
  it("reads the other argument in place when no body writes", () => {
    expect(chain("")).not.toContain("iec_snapshot(");
  });

  it("reads the other argument first when the cycle writes a global", () => {
    expect(chain("gx := gx + 1;")).toContain("iec_snapshot(");
  });
});
