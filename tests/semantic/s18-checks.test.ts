// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch C: false refusals and missing or wrong diagnostics. A subrange
 * argument to a standard function, a METHOD's ARRAY result viewed by an
 * ARRAY[*] input, an FB member initial value through a never-bound reference,
 * an FB_init that binds nothing, the relation between library STRUCTs, an
 * untyped bit constant under --strict, and the operands of AND/OR/XOR and of
 * date or time arithmetic. Also the two upstream conformance ports: LIMIT with
 * MN > MX and a string literal wider than 254.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

const errors = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] => compile(source, options).errors.map((e) => e.message);

describe("C1: a subrange argument to a standard function", () => {
  const NAMED = `TYPE R : INT(0..100); END_TYPE
PROGRAM P
VAR x : R; b : BOOL; END_VAR
b := GT(x, 5);
END_PROGRAM`;
  const INLINE = `PROGRAM P
VAR x : INT(0..100); b : BOOL; END_VAR
b := GT(x, 5);
END_PROGRAM`;

  it.each(MODES)("accepts a named and an inline subrange (%s)", (_m, opts) => {
    for (const src of [NAMED, INLINE]) {
      expect(compile(src, opts).errors).toEqual([]);
    }
  });
});

describe("C2: a METHOD's ARRAY result into a VAR_INPUT ARRAY[*]", () => {
  const SRC = `TYPE Arr : ARRAY[1..3] OF INT; END_TYPE
FUNCTION_BLOCK FB
METHOD M : Arr
  M[1] := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
F := a[1];
END_FUNCTION
PROGRAM P
VAR fb : FB; r : INT; END_VAR
r := F(fb.M());
END_PROGRAM`;

  it.each(MODES)("accepts it (%s)", (_m, opts) => {
    const result = compile(SRC, opts);
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
  });
});

describe("C3: an FB member initial value through a never-bound reference", () => {
  const SRC = `FUNCTION_BLOCK Inner
VAR_OUTPUT v : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Outer
VAR_OUTPUT r : REFERENCE TO Inner; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR f : Outer; x : INT := f.r.v; END_VAR
END_FUNCTION_BLOCK`;

  it("warns by default and errors under iec-3 and --strict", () => {
    expect(compile(SRC).warnings.map((w) => w.message)).toEqual([
      expect.stringContaining(
        "The initial value of 'x' reads through the REFERENCE TO 'f.r', which nothing binds before FUNCTION_BLOCK 'Holder' is created",
      ),
    ]);
    for (const [, opts] of MODES.slice(1)) {
      expect(compile(SRC, opts).errors.map((e) => e.message)).toContain(
        "The initial value of 'x' reads through the REFERENCE TO 'f.r', which nothing binds before FUNCTION_BLOCK 'Holder' is created: it faults at start-up; assign 'x' in the FB's body instead",
      );
    }
  });
});

describe("C4: an FB_init that binds nothing", () => {
  const source = (body: string): string => `FUNCTION_BLOCK Inner
VAR_OUTPUT v : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Outer
VAR_OUTPUT r : REFERENCE TO Inner; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
${body}
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  inr : Inner;
  f : Outer;
  x : INT := f.r.v;
END_VAR`;

  it("does not claim an FB_init binds when its body binds nothing", () => {
    const warns = compile(source(""), {
      features: ["+fb_init"],
    }).warnings.map((w) => w.message);
    expect(warns).toEqual([
      expect.stringContaining(
        "which nothing binds before the globals are created",
      ),
    ]);
    expect(warns.join("\n")).not.toContain("only an FB_init binds");
  });
});

describe("C5: library STRUCTs related by EXTENDS", () => {
  const lib = compileStlib(
    [
      {
        fileName: "structlib.st",
        source: `TYPE LS : STRUCT a : INT; END_STRUCT END_TYPE
TYPE LB EXTENDS LS : STRUCT b : INT; END_STRUCT END_TYPE`,
      },
    ],
    {
      name: "structlib",
      version: "1.0.0",
      namespace: "structlib",
      features: ["+struct_extends"],
    },
  );
  expect(lib.errors).toEqual([]);

  it("names the relation in the assignment refusal", () => {
    const result = compile(
      `PROGRAM P
VAR s : LS; b : LB; END_VAR
s := b;
END_PROGRAM`,
      { libraries: [lib.archive], features: ["+struct_extends"] },
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      "Cannot assign LB to LS: a structured variable is assignment-compatible only with the same type (LB EXTENDS LS)",
    ]);
  });
});

describe("C6: an untyped bit constant in arithmetic under --strict", () => {
  const SRC = `PROGRAM P
VAR d : DINT; r : DINT; END_VAR
r := (SHL(1, 4) OR 1) + d;
END_PROGRAM`;

  it.each(MODES)("accepts it (%s)", (_m, opts) => {
    expect(compile(SRC, opts).errors).toEqual([]);
  });
});

describe("C7: the operands of AND/OR/XOR and date or time arithmetic", () => {
  const SRC = `PROGRAM P
VAR t : TIME; b : BOOL; x : TIME; y : TIME; END_VAR
x := t AND 16#F0;
y := b + t;
END_PROGRAM`;

  it.each(MODES)("names the operand types (%s)", (_m, opts) => {
    expect(errors(SRC, opts)).toEqual([
      "Operator 'AND' does not apply to TIME and INT",
      "Operator '+' does not apply to BOOL and TIME",
    ]);
  });
});

describe("upstream conformance ports", () => {
  it("LIMIT is MIN(MAX(IN, MN), MX) also when MN > MX", () => {
    const result = compile(`PROGRAM P
VAR mn : INT := 3; mx : INT := 1; lo : INT := 0; hi : INT := 5;
limLo : INT; limHi : INT; out : INT; END_VAR
limLo := LIMIT(mn, lo, mx);
limHi := LIMIT(mn, hi, mx);
out := limLo * 10 + limHi;
END_PROGRAM`);
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("LIMIT(MN, LO, MX)");
  });

  it("sizes a STRING literal operand to the literal, not the 254 default", () => {
    const long = "a".repeat(300);
    const result = compile(`PROGRAM P
VAR l : INT; c : STRING[400]; END_VAR
l := LEN('${long}');
c := CONCAT('${long}', 'x');
END_PROGRAM`);
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("IECString<");
    expect(result.cppCode).not.toContain(`IECString<254>("${long}")`);
  });
});
