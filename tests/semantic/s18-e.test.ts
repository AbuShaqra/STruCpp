// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch E: silent wrong values. An untyped constant shift nested in
 * arithmetic with a variable, or widened into REAL, is shifted in 64 bits;
 * the FB_init order check sees a store or read with a non-constant index.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

const E3 = (order: string): string => `FUNCTION_BLOCK Writer
VAR n : INT; END_VAR
VAR_EXTERNAL
  arr : ARRAY[0..1] OF INT;
  i : INT;
END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
arr[i] := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Reader
VAR n : INT; END_VAR
VAR_EXTERNAL
  arr : ARRAY[0..1] OF INT;
END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
n := arr[0];
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  arr : ARRAY[0..1] OF INT;
  i : INT := 0;
${order}
END_VAR`;

const FEATURES = { features: ["+fb_init"] };

describe("E1/E2: a constant shift in a 64-bit target", () => {
  const E1 = `PROGRAM P
VAR li : LINT := 4; out : LINT; END_VAR
out := SHL(1, 30) * 4 / li;
END_PROGRAM`;
  const E2 = `PROGRAM P
VAR r : REAL; out : LINT; END_VAR
r := SHL(1, 40);
out := REAL_TO_LINT(r);
END_PROGRAM`;

  it.each(MODES)("adds no diagnostic (%s)", (_m, options) => {
    for (const src of [E1, E2]) {
      const r = compile(src, options);
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([]);
    }
  });

  it("keeps a small nested shift and a runtime DINT operand in DINT", () => {
    const r = compile(`PROGRAM P
VAR li : LINT; di : DINT := 1073741824; END_VAR
li := SHL(1, 2) * di;
END_PROGRAM`);
    expect(r.cppCode).toContain("iec_mul<DINT_t>");
    expect(r.cppCode).not.toContain("iec_mul<LINT_t>");
  });
});

describe("E3: a non-constant index in the FB_init order check", () => {
  it("warns when a later store may not cover the read", () => {
    const r = compile(E3("  rd : Reader;\n  w1 : Writer;"), FEATURES);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "The FB_init of 'rd' reads 'arr' before the FB_init of 'w1', declared after it, which may not store it (an index is not constant): the read may be stale",
    ]);
  });

  it("warns when an earlier store may not cover the read", () => {
    const r = compile(E3("  w1 : Writer;\n  rd : Reader;"), FEATURES);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "The FB_init of 'rd' reads 'arr', which the FB_init of 'w1' before it may not store (an index is not constant): the read may be stale",
    ]);
  });

  it("stays a warning under --strict (only possibly stale)", () => {
    const r = compile(E3("  rd : Reader;\n  w1 : Writer;"), {
      ...FEATURES,
      strict: true,
    });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(1);
  });
});

describe("E3: a certain store wins over a wildcard one", () => {
  const SRC = (
    order: string,
    readerInit = "n := arr[0];",
  ): string => `FUNCTION_BLOCK W1
VAR_EXTERNAL
  arr : ARRAY[0..1] OF INT;
  i : INT;
END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
arr[i] := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK W2
VAR_EXTERNAL
  arr : ARRAY[0..1] OF INT;
END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
arr[0] := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Rd
VAR n : INT; END_VAR
VAR_EXTERNAL
  arr : ARRAY[0..1] OF INT;
  i : INT;
END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
${readerInit}
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  arr : ARRAY[0..1] OF INT;
  i : INT := 0;
${order}
END_VAR`;

  it("names the certain later writer, and errors under --strict", () => {
    const r = compile(SRC("  r1 : Rd;\n  wa : W1;\n  wb : W2;"), {
      features: ["+fb_init"],
      strict: true,
    });
    expect(r.errors.map((e) => e.message)).toEqual([
      "The FB_init of 'r1' reads 'arr' before the FB_init of 'wb', declared after it, stores into it: FB_init runs in declaration order",
    ]);
  });

  it("does not hide a later exact store behind the reader's own wildcard store", () => {
    const r = compile(
      SRC("  r1 : Rd;\n  wb : W2;", "arr[i] := 1;\nn := arr[0];"),
      { features: ["+fb_init"], strict: true },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "The FB_init of 'r1' reads 'arr' before the FB_init of 'wb', declared after it, stores into it: FB_init runs in declaration order",
    ]);
  });
});
