// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S22: a CONSTANT variable without an initializer warns and gets its type's
 * default value, in a PROGRAM, FUNCTION_BLOCK, global and test file.
 */
import { describe, it, expect } from "vitest";
import { compile, parseTestFile, analyzeTestFile } from "../../src/index.js";

const warning = (name: string): string =>
  `CONSTANT variable '${name}' has no initializer; it gets the default value of its type`;

describe("S22: CONSTANT variables without an initializer", () => {
  it("warns for program, FB and global constants and keeps default values", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT g : INT; END_VAR
FUNCTION_BLOCK FB
VAR CONSTANT f : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR CONSTANT p : INT; END_VAR
VAR x : INT; END_VAR
x := g + p;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message).sort()).toEqual(
      [warning("g"), warning("f"), warning("p")].sort(),
    );
    expect(r.cppCode).toContain(": P(0), X(0)");
    expect(r.headerCode).toContain("const inline IEC_INT G{};");
  });

  it("warns in a test file's VAR CONSTANT", () => {
    const source = `FUNCTION_BLOCK FB
VAR CONSTANT f : INT := 1; END_VAR
END_FUNCTION_BLOCK`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const parsed = parseTestFile(
      `TEST 't'
VAR CONSTANT kn : INT; END_VAR
END_TEST`,
      "t.test.st",
      {},
    );
    expect(parsed.errors).toEqual([]);
    const analyzed = analyzeTestFile(parsed.testFile!, r.symbolTables!, r.ast);
    expect(analyzed.errors).toEqual([]);
    expect(analyzed.warnings.map((w) => w.message)).toEqual([warning("kn")]);
  });
});
