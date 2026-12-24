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

  it("accepts a subrange a library declares", () => {
    const lib = compileStlib(
      [
        {
          fileName: "sub.st",
          source: "TYPE Percent : INT(0..100); END_TYPE",
        },
      ],
      { name: "sublib", version: "1.0.0", namespace: "sublib" },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `PROGRAM P
VAR p : Percent; b : BOOL; END_VAR
b := GT(p, 5);
END_PROGRAM`,
      { libraries: [lib.archive] },
    );
    expect(r.errors).toEqual([]);
  });
});

describe("C2: a METHOD's ARRAY result into a VAR_INPUT ARRAY[*]", () => {
  const SRC = `TYPE Arr : ARRAY[1..3] OF INT; END_TYPE
FUNCTION_BLOCK FB
METHOD PUBLIC M : Arr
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

  it("accepts a receiver with a field or subscript", () => {
    const r = compile(
      `TYPE Arr : ARRAY[1..3] OF INT; END_TYPE
FUNCTION_BLOCK Inner
METHOD PUBLIC M : Arr
  M[1] := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Outer
VAR_OUTPUT inner : Inner; END_VAR
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
F := a[1];
END_FUNCTION
PROGRAM P
VAR o : Outer; arr : ARRAY[1..2] OF Inner; r1, r2, r3 : INT; END_VAR
r1 := F(o.inner.M());
r2 := F(arr[1].M());
r3 := F(arr[2].M());
END_PROGRAM`,
    );
    expect(r.errors).toEqual([]);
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
END_FUNCTION_BLOCK
PROGRAM P
VAR h : Holder; END_VAR
END_PROGRAM`;

  it("stays silent for an FB type nothing instantiates", () => {
    const unused = `FUNCTION_BLOCK Inner
VAR_OUTPUT v : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Outer
VAR_OUTPUT r : REFERENCE TO Inner; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR f : Outer; x : INT := f.r.v; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Unused
VAR h : Holder; END_VAR
END_FUNCTION_BLOCK`;
    expect(compile(unused).warnings).toEqual([]);
    expect(compile(unused, { strict: true }).errors).toEqual([]);
  });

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

  it("warns for a base FB created through a derived instance", () => {
    const r = compile(`FUNCTION_BLOCK Inner
VAR_OUTPUT v : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
VAR_OUTPUT r : REFERENCE TO Inner; END_VAR
VAR x : INT := r.v; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
END_FUNCTION_BLOCK
PROGRAM P
VAR d : Derived; END_VAR
END_PROGRAM`);
    expect(r.warnings.map((w) => w.message)).toEqual([
      expect.stringContaining("FUNCTION_BLOCK 'Base' is created"),
    ]);
  });

  const HOLDER = `FUNCTION_BLOCK Inner
VAR_OUTPUT v : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Outer
VAR_OUTPUT r : REFERENCE TO Inner; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR f : Outer; x : INT := f.r.v; END_VAR
END_FUNCTION_BLOCK`;

  it("follows a TYPE alias and a STRUCT field", () => {
    const r = compile(`${HOLDER}
TYPE H : Holder; END_TYPE
TYPE S : STRUCT h : H; END_STRUCT END_TYPE
PROGRAM P
VAR s : S; END_VAR
END_PROGRAM`);
    expect(r.warnings.map((w) => w.message)).toEqual([
      expect.stringContaining("FUNCTION_BLOCK 'Holder' is created"),
    ]);
  });

  it("follows an alias of a named ARRAY type holding the FB", () => {
    const r = compile(`${HOLDER}
TYPE ArrOfHolder : ARRAY[1..3] OF Holder; END_TYPE
TYPE AliasArr : ArrOfHolder; END_TYPE
PROGRAM P
VAR a : AliasArr; END_VAR
END_PROGRAM`);
    expect(r.warnings.map((w) => w.message)).toEqual([
      expect.stringContaining("FUNCTION_BLOCK 'Holder' is created"),
    ]);
  });
});

describe("C4: an FB_init that binds nothing", () => {
  const source = (body: string): string => `FUNCTION_BLOCK Inner
VAR_OUTPUT v : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Outer
VAR_OUTPUT r : REFERENCE TO Inner; END_VAR
METHOD PUBLIC FB_init : BOOL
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

  it("copies a derived library STRUCT into its base", () => {
    const result = compile(
      `PROGRAM P
VAR s : LS; b : LB; END_VAR
s := b;
END_PROGRAM`,
      { libraries: [lib.archive], features: ["+struct_extends"] },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
  });

  it("names the relation in the base-to-derived assignment refusal", () => {
    const result = compile(
      `PROGRAM P
VAR s : LS; b : LB; END_VAR
b := s;
END_PROGRAM`,
      { libraries: [lib.archive], features: ["+struct_extends"] },
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      "Cannot assign LS to LB: a structured variable is assignment-compatible only with the same type (LB EXTENDS LS)",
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
      "Operator 'AND' does not apply to TIME and INT; AND, OR and XOR take no date or time operand",
      "Operator '+' does not apply to BOOL and TIME; a BOOL has no arithmetic with a date or time",
    ]);
  });

  it("refuses a temporal logical operand in an initial value too", () => {
    const r = compile(`VAR_GLOBAL CONSTANT t : TIME := T#1s; END_VAR
TYPE S : STRUCT x : BOOL := t AND 1; END_STRUCT END_TYPE
PROGRAM P
VAR v : S; END_VAR
END_PROGRAM`);
    expect(r.errors.map((e) => e.message)).toContain(
      "Operator 'AND' does not apply to TIME and INT; AND, OR and XOR take no date or time operand",
    );
  });

  it.each([
    ["t AND -1", "TIME and INT"],
    ["t AND (1 + 2)", "TIME and INT"],
    ["t AND NOT FALSE", "TIME and BOOL"],
  ])("refuses a composite untyped operand in a default (%s)", (expr, types) => {
    const r = compile(`VAR_GLOBAL CONSTANT t : TIME := T#1s; END_VAR
TYPE S : STRUCT x : BOOL := ${expr}; END_STRUCT END_TYPE
PROGRAM P
VAR v : S; END_VAR
END_PROGRAM`);
    expect(r.errors.map((e) => e.message)).toContain(
      `Operator 'AND' does not apply to ${types}; AND, OR and XOR take no date or time operand`,
    );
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

describe("C7: one diagnostic for a temporal logical operand", () => {
  it("does not repeat the body refusal in an initial value", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT t : TIME := T#1s; v : INT := 1; b : BOOL := t AND v; END_VAR`,
    );
    expect(
      r.errors.filter(
        (e) =>
          e.message ===
          "Operator 'AND' does not apply to TIME and INT; AND, OR and XOR take no date or time operand",
      ),
    ).toHaveLength(1);
  });
});
