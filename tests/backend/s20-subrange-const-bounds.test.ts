// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A subrange bound naming a CONSTANT past 2^53 folds to its exact value, so
 * the `_MIN` / `_MAX` constants are literals (no conversion of the IECVar
 * constant, no order on its declaration); a bound with a typed literal
 * (`INT#1 + 2`) folds too. One of untyped literals keeps its text. A bound
 * past 2^53 with no exact value in its base type is an error.
 */

import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const SOURCE = `VAR_GLOBAL CONSTANT
  BIG : LINT := 9007199254740993;
  UB : ULINT := 18446744073709551610;
  WB : LWORD := 16#FFFF_FFFF_FFFF_FFF0;
  LMIN : LINT := -9223372036854775807 - 1;
END_VAR
TYPE SB : LINT(BIG..BIG + 10); END_TYPE
TYPE SU : ULINT(UB..UB + 5); END_TYPE
TYPE SW : LWORD(WB..WB + 15); END_TYPE
TYPE SN : LINT(LMIN..LMIN + 3); END_TYPE
TYPE STY : INT(INT#1 + 2..10); END_TYPE
TYPE SNEG : INT(-INT#5 * 2..INT#16#10); END_TYPE
TYPE SRX : INT(1 + 1..2 * 5); END_TYPE
TYPE STR : STRUCT b : SB; t : STY; END_STRUCT END_TYPE
VAR_GLOBAL gb : SB; gt : STY; END_VAR
PROGRAM Main
VAR CONSTANT LB : LINT := 9007199254740995; END_VAR
VAR
  b : SB; t : STY; s : STR; ab : ARRAY[0..1] OF SB; aty : ARRAY[0..1] OF STY;
  ib : LINT(LB..LB + 1); it : INT(INT#1 + 2..10); n : SNEG;
END_VAR
END_PROGRAM`;

describe("S20 item 89: subrange bounds of CONSTANTs past 2^53 and typed literals", () => {
  it("writes the exact bounds as literals", () => {
    const result = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const h = result.headerCode;
    expect(h).toContain("constexpr LINT_t SB_MIN = 9007199254740993;");
    expect(h).toContain("constexpr LINT_t SB_MAX = 9007199254741003;");
    expect(h).toContain("constexpr ULINT_t SU_MIN = 18446744073709551610ULL;");
    expect(h).toContain("constexpr ULINT_t SU_MAX = 18446744073709551615ULL;");
    expect(h).toContain("constexpr LWORD_t SW_MIN = 18446744073709551600ULL;");
    expect(h).toContain(
      "constexpr LINT_t SN_MIN = (-9223372036854775807LL - 1);",
    );
    expect(h).toContain("constexpr INT_t STY_MIN = 3;");
    expect(h).toContain("constexpr INT_t SNEG_MIN = -10;");
    expect(h).toContain("constexpr INT_t SNEG_MAX = 16;");
    expect(h).toContain(
      "constexpr LINT_t __INLINE_SUBRANGE_MAIN_IB_MIN = 9007199254740995;",
    );
    expect(h).toContain("constexpr INT_t __INLINE_SUBRANGE_MAIN_IT_MIN = 3;");
    // Untyped literal arithmetic keeps its text (item 87 folds it where used)
    expect(h).toContain("constexpr INT_t SRX_MIN = 1 + 1;");
    expect(h).not.toMatch(/_M(IN|AX) = [^;]*\b(BIG|UB|WB|LMIN|LB)\b/);
  });

  it("starts each STRUCT field, global, ARRAY element and scalar at the low bound", () => {
    const result = compile(SOURCE, { headerFileName: "generated.hpp" });
    const h = result.headerCode;
    expect(h).toContain("SB B = 9007199254740993;");
    expect(h).toContain("STY T = 3;");
    expect(h).toContain("inline SB GB = 9007199254740993;");
    expect(h).toContain("inline STY GT_ = 3;");
    expect(h).toContain("SB B{9007199254740993};");
    expect(h).toContain("STY T{3};");
    expect(h).toContain("SNEG N{-10};");
    expect(result.cppCode).toContain(
      "AB({strucpp::iec_fill(9007199254740993)}), ATY({strucpp::iec_fill(3)})",
    );
  });

  it("checks a constant initial value against the folded bounds", () => {
    const result = compile(
      `TYPE STY : INT(INT#1 + 2..10); END_TYPE
VAR_GLOBAL CONSTANT BIG : LINT := 9007199254740993; END_VAR
PROGRAM Main VAR t : STY := 2; b : LINT(BIG..BIG + 1) := 9007199254740992; END_VAR END_PROGRAM`,
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      "The initial value 2 of 't' is outside its subrange 3..10",
      "The initial value 9007199254740992 of 'b' is outside its subrange 9007199254740993..9007199254740994",
    ]);
  });

  it("refuses a bound past 2^53 its base type does not hold", () => {
    const result = compile(
      `VAR_GLOBAL CONSTANT BIG : LINT := 9007199254740993; END_VAR
TYPE SX : LINT(BIG * 2000..BIG * 2001); END_TYPE
PROGRAM Main VAR x : SX; END_VAR END_PROGRAM`,
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      "The bounds of a subrange must be integer constants of its base type LINT: this bound has no exact value in it",
      "The bounds of a subrange must be integer constants of its base type LINT: this bound has no exact value in it",
    ]);
  });

  it("records the exact low bound of a library subrange", () => {
    const lib = compileStlib(
      [
        {
          source: `VAR_GLOBAL CONSTANT BIG : LINT := 9007199254740993; END_VAR
TYPE LSB : LINT (BIG..BIG + 10); END_TYPE
TYPE LSTY : INT (INT#1 + 2..10); END_TYPE`,
          fileName: "lib.st",
        },
      ],
      { name: "scb", version: "1.0.0", namespace: "scb" },
    );
    expect(lib.errors).toEqual([]);
    const types = lib.archive.manifest.types ?? [];
    const low = (name: string): string | undefined =>
      types.find((t) => t.name === name)?.subrangeLow;
    expect(low("LSB")).toBe("9007199254740993");
    expect(low("LSTY")).toBe("3");
    const header = lib.archive.chunks.map((c) => c.header).join("\n");
    expect(header).toContain("constexpr LINT_t LSB_MIN = 9007199254740993;");
    expect(header).toContain("constexpr INT_t LSTY_MIN = 3;");
  });
});
