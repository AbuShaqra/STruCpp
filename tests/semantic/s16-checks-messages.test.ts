// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Missing checks and messages: an integer division or MOD by the constant 0,
 * MAX/MIN/LIMIT of one enumeration's values, members reached through a
 * POINTER TO an FB, inline array types in messages, and the arguments of
 * calls in test files.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import type { CompileOptions } from "../../src/types.js";
import { discoverStlibs } from "../../src/node/library-loader.js";

const BUNDLED = discoverStlibs("libs");

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

function diagnostics(
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } {
  const r = compile(source, { libraries: BUNDLED, ...options });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((e) => e.message),
  };
}

describe("a division or MOD by the constant 0", () => {
  const SOURCE = `PROGRAM P
VAR a : INT; b : INT; c : INT := 7; r : REAL; END_VAR
a := 5 / 0;
b := c MOD (0);
r := r / 0.0;
a := c / 2;
END_PROGRAM`;

  it("warns by default", () => {
    const { errors, warnings } = diagnostics(SOURCE);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([
      "Division by the constant 0; it faults when it runs",
      "MOD by the constant 0 always gives 0",
    ]);
  });

  it.each(MODES.slice(1))(
    "an integer division is an error under %s",
    (_, mode) => {
      const { errors, warnings } = diagnostics(SOURCE, mode);
      expect(errors).toEqual(["Division by the constant 0"]);
      expect(warnings).toContain("MOD by the constant 0 always gives 0");
    },
  );
});

describe("MAX, MIN and LIMIT of an enumeration", () => {
  const SOURCE = `TYPE E : (E1, E2, E3); END_TYPE
TYPE F : (F1, F2); END_TYPE
PROGRAM P
VAR a : E; b : E; f : F; m : E; END_VAR
m := MAX(a, b);
m := MIN(a, E#E2);
m := LIMIT(E#E1, a, b);
END_PROGRAM`;

  it("of one enumeration's values is accepted by default", () => {
    expect(diagnostics(SOURCE).errors).toEqual([]);
  });

  it("of two enumerations is refused", () => {
    expect(
      diagnostics(SOURCE.replace("m := MAX(a, b);", "m := MAX(a, f);")).errors,
    ).toEqual([
      "Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got E; an enumeration is not ANY_ELEMENTARY: convert it with TO_INT or the like",
    ]);
  });

  it.each(MODES.slice(1))("is refused under %s", (_, mode) => {
    expect(diagnostics(SOURCE, mode).errors).toEqual([
      "Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got E; an enumeration is not ANY_ELEMENTARY: convert it with TO_INT or the like",
      "Argument 'IN1' of 'MIN' expects ANY_ELEMENTARY, got E; an enumeration is not ANY_ELEMENTARY: convert it with TO_INT or the like",
      "Argument 'MN' of 'LIMIT' expects ANY_ELEMENTARY, got E; an enumeration is not ANY_ELEMENTARY: convert it with TO_INT or the like",
    ]);
  });
});

describe("a member of an FB reached through a POINTER TO", () => {
  const SOURCE = `FUNCTION_BLOCK FB
VAR_OUTPUT q : INT; END_VAR
VAR PROTECTED h : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM P
VAR f : FB; p : POINTER TO FB; t : TON; pt : POINTER TO TON; o : INT; END_VAR
p := ADR(f); pt := ADR(t);
p^.q := 5;
p^.h := 6;
pt^.ET := T#5s;
o := p^.q;
END_PROGRAM`;
  const MESSAGES = [
    "'q' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written",
    "'h' is an internal variable of FUNCTION_BLOCK 'FB' and cannot be accessed from outside",
    "'ET' is a VAR_OUTPUT of FUNCTION_BLOCK 'TON'; from outside it can be read, not written",
  ];

  it("is checked as through the instance: a warning by default", () => {
    const { errors, warnings } = diagnostics(SOURCE, {
      features: ["+pointer_to"],
    });
    expect(errors).toEqual([]);
    expect(warnings).toEqual(
      MESSAGES.map(
        (m) => `${m} (here through a pointer, which reaches it as it is)`,
      ),
    );
  });

  it("is an error under --strict", () => {
    expect(
      diagnostics(SOURCE, { strict: true, features: ["+pointer_to"] }).errors,
    ).toEqual(MESSAGES);
  });
});

describe("an inline array type in a message", () => {
  it("is named ARRAY OF T", () => {
    expect(
      diagnostics(`TYPE St_Point : STRUCT x : INT; END_STRUCT; END_TYPE
PROGRAM P
VAR a : ARRAY[0..1] OF St_Point; p : St_Point; END_VAR
p := a;
END_PROGRAM`).errors,
    ).toEqual(["Cannot assign ARRAY OF St_Point to St_Point"]);
  });
});

describe("a call in a test file", () => {
  const SOURCE = `FUNCTION_BLOCK FB
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i;
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT i : INT; END_VAR
F := i;
END_FUNCTION
PROGRAM P
END_PROGRAM
`;

  it("checks an FB's argument names and each input as in a POU", () => {
    const src = compile(SOURCE);
    expect(src.errors).toEqual([]);
    const parsed = parseTestFile(
      "TEST 'c'\nVAR fb : FB; t : TIME := T#5ms; r : INT; n : INT := 2; END_VAR\nfb(i := t);\nfb(zz := 1);\nr := F(i := t);\nfb(i := n);\nr := F(n);\nEND_TEST\n",
      "t.st",
    );
    expect(parsed.errors).toEqual([]);
    expect(
      analyzeTestFile(parsed.testFile!, src.symbolTables!, src.ast).errors.map(
        (e) => `${e.line}: ${e.message}`,
      ),
    ).toEqual([
      "3: Cannot assign TIME to INT",
      "4: FB has no input or output named ZZ",
      "5: Cannot assign TIME to INT",
    ]);
  });
});

describe("overlapping CASE labels of a library enumeration", () => {
  it("are found by the library's values", async () => {
    const { compileStlib } = await import("../../src/index.js");
    const { loadStlibArchive } =
      await import("../../src/library/library-loader.js");
    const lib = compileStlib(
      [
        {
          source: "TYPE LXE : (L1 := 1, L2 := 5, L3 := 9); END_TYPE",
          fileName: "le.st",
        },
      ],
      { name: "le", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const { errors, warnings } = diagnostics(
      `PROGRAM P
VAR e : LXE; r : INT; END_VAR
CASE e OF L1..L3: r := 1; L2: r := 2; END_CASE;
END_PROGRAM`,
      { libraries: [...BUNDLED, archive] },
    );
    expect(errors).toEqual([]);
    expect(warnings).toEqual([
      "CASE label L2 overlaps an earlier label; only the first that matches runs",
    ]);
  });
});
