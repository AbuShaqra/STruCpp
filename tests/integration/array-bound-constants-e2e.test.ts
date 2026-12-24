// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the constants an ARRAY bound or STRING length may name: a
 * CONFIGURATION's, those of a library's types and those a library declares.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions, CompileResult } from "../../src/index.js";

const build = (
  st: string,
  libraries: StlibArchive[] = [],
  options: Partial<CompileOptions> = {},
): CompileResult =>
  compile(st, {
    headerFileName: "generated.hpp",
    libraries,
    features: [
      "+library_namespaces",
      "+sizeof_bounds",
      "+string_length_expressions",
    ],
    ...options,
  });

const messages = (r: CompileResult): string[] => r.errors.map((e) => e.message);

/** The bounds of each variable `a0`, `a1`, ... declared in PROGRAM Main. */
const bounds = (r: CompileResult): string[] =>
  [...r.headerCode.matchAll(/Array1D<IEC_INT, (-?\d+, -?\d+)> A\d+/g)].map(
    (m) => m[1]!,
  );

describe("a constant of a CONFIGURATION in an ARRAY bound", () => {
  const config = (constants: string, externals: string, vars: string): string =>
    `CONFIGURATION Cf
VAR_GLOBAL CONSTANT ${constants} END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#20ms, PRIORITY := 1);
PROGRAM P1 WITH T : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL CONSTANT ${externals} END_VAR
VAR ${vars} END_VAR
a0[1] := 1;
END_PROGRAM
`;

  it("is exact past 2^53", () => {
    const r = build(
      config(
        "B : LINT := 9007199254740990; C : LINT := B + 3;",
        "C : LINT;",
        "a0 : ARRAY[C - 9007199254740992..2] OF INT;",
      ),
    );
    expect(messages(r)).toEqual([]);
    expect(bounds(r)).toEqual(["1, 2"]);
  });

  it("may be an element", () => {
    const r = build(
      config(
        "K : ARRAY[0..1] OF INT := [1, 4];",
        "K : ARRAY[0..1] OF INT;",
        "a0 : ARRAY[K[0]..K[1]] OF INT;",
      ),
    );
    expect(messages(r)).toEqual([]);
    expect(bounds(r)).toEqual(["1, 4"]);
  });

  it("is refused where its value is not constant", () => {
    const r = build(
      config("C : INT := C;", "C : INT;", "a0 : ARRAY[0..C] OF INT;"),
    );
    expect(r.success).toBe(false);
  });
});
