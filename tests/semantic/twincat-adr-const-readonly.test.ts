// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * ADR(constant) is allowed only as a read-only memory built-in operand; write
 * contexts, unknown calls and constant writes stay refused.
 */
import { describe, it, expect } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";

const SRC = `TYPE Buf : ARRAY[0..3] OF BYTE; END_TYPE
PROGRAM Main
VAR CONSTANT k : Buf := [1, 2, 3, 4]; END_VAR
VAR a : Buf := [1, 2, 3, 4]; b : Buf := [1, 2, 3, 5];
  p : POINTER TO BYTE; c : DINT; n : UDINT; END_VAR
`;

const BODY_LINE = SRC.split("\n").length;
const at = (e: { line: number; column: number; message: string }): string =>
  `${e.line}:${e.column}: ${e.message}`;

function errors(body: string, opts: CompileOptions = {}): string[] {
  return compile(`${SRC}${body}\nEND_PROGRAM\n`, {
    headerFileName: "generated.hpp",
    ...opts,
  }).errors.map(at);
}

const ADDRESS = (what: string): string =>
  `${what} cannot take the constant 'k': a write through the address would change it`;

describe("ADR of a constant in a read-only memory built-in operand", () => {
  it("accepts ADR(constant) in MEMCMP, MEMMOVE and MEMCPY source operands", () => {
    const r = compile(
      `${SRC}c := MEMCMP(ADR(k), ADR(a), SIZEOF(k));
c := MEMCMP(pBuf1 := ADR(k), pBuf2 := ADR(b), n := 4);
n := MEMMOVE(ADR(a), ADR(k), 4);
n := MEMCPY(ADR(a), ADR(k), SIZEOF(k));
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("MEMCMP(&(K), &(A), IEC_SIZEOF(K))");
    expect(r.cppCode).toContain("MEMMOVE(&(A), &(K), 4)");
    expect(r.cppCode).toContain("MEMCPY(&(A), &(K), IEC_SIZEOF(K))");
  });

  it("keeps writable memory built-in operands and other calls refused", () => {
    expect(errors("n := MEMSET(ADR(k), 0, 4);")).toEqual([
      `${BODY_LINE}:17: ${ADDRESS("ADR()")}`,
    ]);
    expect(errors("n := MEMMOVE(ADR(k), ADR(a), 4);")).toEqual([
      `${BODY_LINE}:18: ${ADDRESS("ADR()")}`,
    ]);
    expect(errors("n := MEMCPY(ADR(k), ADR(a), SIZEOF(a));")).toEqual([
      `${BODY_LINE}:17: ${ADDRESS("ADR()")}`,
    ]);
    expect(errors("p := ADR(k);")).toEqual([
      `${BODY_LINE}:10: ${ADDRESS("ADR()")}`,
    ]);
    expect(
      compile(
        `FUNCTION Sink : DINT
VAR_INPUT p : POINTER TO BYTE; END_VAR
Sink := 0;
END_FUNCTION
PROGRAM Main
VAR CONSTANT k : ARRAY[0..3] OF BYTE := [1, 2, 3, 4]; END_VAR
VAR c : DINT; END_VAR
c := Sink(ADR(k));
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      ).errors.map(at),
    ).toEqual([
      "8:15: ADR() cannot take the constant 'k': a write through the address would change it",
    ]);
    expect(errors("k[0] := 9;")).toEqual([
      `${BODY_LINE}:1: Cannot assign to CONSTANT variable 'k'`,
    ]);
  });

  it("keeps the refusal under iec-3 while a profile enabling the features accepts it", () => {
    const memcmp = "c := MEMCMP(ADR(k), ADR(a), SIZEOF(k));";
    const iec = errors(memcmp, { dialect: "iec-3" });
    expect(iec).toContain(`${BODY_LINE}:17: ${ADDRESS("ADR()")}`);
    expect(iec).toContain(
      `${BODY_LINE}:6: MEMCMP needs the feature memory_builtins`,
    );
    expect(
      errors(memcmp, {
        dialect: "iec-3",
        features: ["+pointer_to", "+memory_builtins"],
      }),
    ).toEqual([]);
  });
});

describe("ADR of a constant in read-only built-ins in test files", () => {
  const SOURCE = `TYPE Buf : ARRAY[0..3] OF BYTE; END_TYPE
VAR_GLOBAL CONSTANT k : Buf := [1, 2, 3, 4]; END_VAR
VAR_GLOBAL a : Buf := [1, 2, 3, 4]; END_VAR
PROGRAM Main
END_PROGRAM
`;

  function testErrors(test: string): string[] {
    const compiled = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(compiled.errors).toEqual([]);
    const parsed = parseTestFile(test, "t.test.st", {});
    expect(parsed.errors).toEqual([]);
    return analyzeTestFile(
      parsed.testFile!,
      compiled.symbolTables!,
      compiled.ast,
    ).errors.map(at);
  }

  it("accepts MEMCMP and MEMCPY source operands with ADR(constant)", () => {
    expect(
      testErrors(`TEST 'read'
VAR c : DINT; n : UDINT; END_VAR
c := MEMCMP(ADR(k), ADR(a), SIZEOF(k));
n := MEMCPY(ADR(a), ADR(k), SIZEOF(k));
END_TEST`),
    ).toEqual([]);
  });

  it("still refuses a writable MEMSET operand with ADR(constant)", () => {
    expect(
      testErrors(`TEST 'write'
VAR n : UDINT; END_VAR
n := MEMSET(ADR(k), 0, 4);
END_TEST`),
    ).toEqual([
      "3:17: ADR() cannot take the constant 'k': a write through the address would change it",
    ]);
  });
});
