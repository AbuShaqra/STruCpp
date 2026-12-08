// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A subrange whose low bound is not a written literal starts at that bound:
 * the library compiler folds a bound of literals into `subrangeLow`, a
 * consumer of an archive without one takes it from the header's `_MIN`
 * (its value when the text is literal arithmetic, else the constant), and a
 * local one folds the same way. An element of a library ARRAY TYPE of a
 * subrange is checked on store, and on entry as a VAR_INPUT.
 */

import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  headerBoundValue,
  headerSubrangeLow,
} from "../../src/library/library-utils.js";

const LIBRARY = `VAR_GLOBAL CONSTANT BIG : LINT := 9007199254740993; END_VAR
TYPE LBIG : LINT (BIG..BIG + 10); END_TYPE
TYPE LSRX : INT (1 + 1..2 * 5); END_TYPE
TYPE LTY : INT (INT#1 + 2..10); END_TYPE
TYPE LPW : DINT (2 ** 3..100); END_TYPE
TYPE LSRT : INT (0..100); END_TYPE
TYPE LARR : ARRAY[1..3] OF LSRT; END_TYPE
TYPE LARR2 : LARR; END_TYPE`;

const archive = (): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "sri",
    version: "1.0.0",
    namespace: "sri",
  });
  expect(lib.errors).toEqual([]);
  return JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
};

const PROGRAM = `TYPE SRX : INT (1 + 1..2 * 5); END_TYPE
TYPE STY : INT (INT#1 + 2..10); END_TYPE
FUNCTION F : INT VAR_INPUT p : LARR; END_VAR F := 0; END_FUNCTION
PROGRAM Main
VAR
  c : LSRX; t : LTY; w : LPW; b : LBIG; lc : SRX; lt : STY;
  x : LARR; x2 : LARR2; v : INT := 7;
END_VAR
x[2] := v; x2[1] := v; F(x);
END_PROGRAM`;

describe("S20 item 87: subranges with expression bounds start at their low bound (codegen)", () => {
  it("evaluates a header bound of decimal arithmetic only", () => {
    expect(headerBoundValue("1 + 1")).toBe(2n);
    expect(headerBoundValue("-3 + 5 * (2 - 1)")).toBe(2n);
    expect(headerBoundValue("-7 / 2")).toBe(-3n);
    expect(headerBoundValue("9007199254740993")).toBe(9007199254740993n);
    expect(headerBoundValue("BIG")).toBeUndefined();
    expect(headerBoundValue("0x2")).toBeUndefined();
    expect(headerBoundValue("1 / 0")).toBeUndefined();
    expect(headerBoundValue("(1 + 1")).toBeUndefined();
    expect(
      headerSubrangeLow(
        "constexpr INT_t S_MIN = 1 + 1;\nconstexpr INT_t S_MAX = 9;\n",
        "S",
      ),
    ).toBe(2n);
    expect(
      headerSubrangeLow("constexpr INT_t S_MIN = 1;\n", "S"),
    ).toBeUndefined();
  });

  it("records a folded low bound for a bound of literals", () => {
    const types = archive().manifest.types ?? [];
    const low = (name: string): string | undefined =>
      types.find((t) => t.name === name)?.subrangeLow;
    expect(low("LSRX")).toBe("2");
    expect(low("LTY")).toBe("3");
    expect(low("LPW")).toBe("8");
    // Item 89: a CONSTANT bound past 2^53 folds exactly
    expect(low("LBIG")).toBe("9007199254740993");
  });

  for (const old of [false, true]) {
    it(`starts each subrange at its low bound${old ? " (no subrangeLow)" : ""}`, () => {
      const a = archive();
      if (old) for (const t of a.manifest.types ?? []) delete t.subrangeLow;
      const result = compile(PROGRAM, { libraries: [loadStlibArchive(a)] });
      expect(result.errors).toEqual([]);
      expect(result.headerCode).toContain("LSRX C{2};");
      expect(result.headerCode).toContain("LTY T{3};");
      expect(result.headerCode).toContain("LPW W{8};");
      expect(result.headerCode).toContain("LBIG B{9007199254740993};");
      expect(result.headerCode).toContain("SRX LC{2};");
      // Item 89: a bound with a typed literal folds as well
      expect(result.headerCode).toContain("STY LT{3};");
    });
  }

  it("checks a store into an element of a library ARRAY TYPE and its alias", () => {
    const result = compile(PROGRAM, {
      libraries: [loadStlibArchive(archive())],
    });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toMatch(
      /iec_at\(X, [^\n]*, 2\) = strucpp::iec_subrange_store\(V, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "X",/,
    );
    expect(result.cppCode).toMatch(
      /iec_at\(X2, [^\n]*, 1\) = strucpp::iec_subrange_store\(V, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "X2",/,
    );
    expect(result.cppCode).toContain(
      '(void)strucpp::iec_subrange_store_each(P, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "P",',
    );
  });
});
