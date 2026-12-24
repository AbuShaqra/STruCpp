// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 165: ARRAY bounds from a POU's VAR CONSTANT declared later whose
 * initializer is a conversion call over a GVL-qualified constant.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const GVL = `VAR_GLOBAL CONSTANT
  MAX_NBR_OF_CUSTOMERS : USINT := 100;
  NBR_OF_PARAMETERS_PER_CUSTOMER : USINT := 58;
END_VAR
`;

describe("S21 item 165: array bounds from converted constants", () => {
  it("folds conversion calls over GVL-qualified constants in later VAR CONSTANT", () => {
    const r = compile(
      `PROGRAM CSV_Recipe_read
VAR
  database : ARRAY[0..MAX_CSV_ROWS, 0..MAX_CSV_COLUMNS] OF STRING(MAX_CSV_FIELD_LENGTH);
END_VAR
VAR CONSTANT
  MAX_CSV_ROWS : UINT := USINT_TO_UINT(Recipe.MAX_NBR_OF_CUSTOMERS) + 1;
  MAX_CSV_COLUMNS : UINT := Recipe.NBR_OF_PARAMETERS_PER_CUSTOMER - 1;
  MAX_CSV_FIELD_LENGTH : UINT := 50;
END_VAR
END_PROGRAM`,
      {
        fileName: "CSV_Recipe_read.st",
        headerFileName: "generated.hpp",
        additionalSources: [
          { source: GVL, fileName: "Recipe.st", globalListName: "Recipe" },
        ],
        features: ["named_global_lists"],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain(
      "Array2D<IECStringVar<50>, 0, 101, 0, 57> DATABASE;",
    );
  });

  it("folds UDINT and generic conversion forms, including global initializers", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT
  BASE : USINT := 7;
  DERIVED : UDINT := USINT_TO_UDINT(BASE) + 3;
END_VAR
PROGRAM Main
VAR
  a : ARRAY[1..DERIVED] OF INT;
  b : ARRAY[0..LOCAL_MAX] OF INT;
END_VAR
VAR CONSTANT
  LOCAL_MAX : DINT := TO_DINT(USINT_TO_UINT(Base.Other)) * 2;
END_VAR
END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        additionalSources: [
          {
            source: `VAR_GLOBAL CONSTANT
  Other : USINT := 5;
END_VAR`,
            fileName: "Base.st",
            globalListName: "Base",
          },
        ],
        features: ["named_global_lists"],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toMatch(/Array1D<IEC_INT, 1, 10>/);
    expect(r.headerCode).toMatch(/Array1D<IEC_INT, 0, 10>/);
  });

  it("wraps narrowing conversions at the target width", () => {
    const r = compile(
      `PROGRAM Main
VAR
  arr1 : ARRAY[0..A] OF INT;
  arr2 : ARRAY[0..B] OF INT;
END_VAR
VAR CONSTANT
  A : USINT := UINT_TO_USINT(300);
  B : INT := BYTE_TO_SINT(200) + 101;
END_VAR
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toMatch(/Array1D<IEC_INT, 0, 44> ARR1;/);
    expect(r.headerCode).toMatch(/Array1D<IEC_INT, 0, 45> ARR2;/);
  });

  it("folds a wide-to-narrow conversion exactly past 2^53", () => {
    const r = compile(
      `PROGRAM Main
VAR
  arr1 : ARRAY[0..ULINT_TO_USINT(18446744073709551615)] OF INT;
  arr2 : ARRAY[0..N] OF INT;
END_VAR
VAR CONSTANT
  BIG : ULINT := 18446744073709551615;
  N : USINT := ULINT_TO_USINT(BIG);
END_VAR
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toMatch(/Array1D<IEC_INT, 0, 255> ARR1;/);
    expect(r.headerCode).toMatch(/Array1D<IEC_INT, 0, 255> ARR2;/);
  });

  it("folds a rounded cancellation exactly in a converted STRING length", () => {
    const r = compile(
      `PROGRAM Main
VAR
  s : STRING(SL);
END_VAR
VAR CONSTANT
  SL : USINT := ULINT_TO_USINT(9007199254740993 - 9007199254740992);
END_VAR
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("IECStringVar<1>");
  });

  it("keeps the hidden-constant warning/error through a conversion", () => {
    const src = `VAR_GLOBAL CONSTANT MAX : USINT := 5; END_VAR
PROGRAM Main
VAR
  MAX : USINT := 2;
  arr : ARRAY[0..N] OF INT;
END_VAR
VAR CONSTANT
  N : UINT := USINT_TO_UINT(MAX);
END_VAR
END_PROGRAM`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.warnings?.map((w) => w.message)).toContain(
      "'MAX' in the bounds of an ARRAY is a variable here, which hides the constant 'MAX'; the constant's value is used",
    );
    for (const options of [{ dialect: "iec-3" as const }, { strict: true }]) {
      const strict = compile(src, {
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(
        strict.errors.map((e) => e.message).join(" "),
        JSON.stringify(options),
      ).toContain(
        "The bounds of an ARRAY must be integer constants: 'MAX' is a variable here, which hides the constant 'MAX'",
      );
    }
  });

  it("does not silently fold 64-bit bounds past 2^53 or a user FUNCTION shadow", () => {
    const huge = compile(
      `PROGRAM Main
VAR a : ARRAY[0..N] OF INT; END_VAR
VAR CONSTANT
  N : ULINT := ULINT_TO_ULINT(18446744073709551615);
END_VAR
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(huge.errors.map((e) => e.message)).toEqual([
      "The ARRAY bound 18446744073709551615 is not supported: past 2^53 (9007199254740992) not every bound can be held exactly",
    ]);
    const shadow = compile(
      `FUNCTION USINT_TO_UINT : UINT
USINT_TO_UINT := 7;
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..N] OF INT; END_VAR
VAR CONSTANT
  N : UINT := USINT_TO_UINT(5);
END_VAR
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(shadow.errors.map((e) => e.message).join(" ")).toContain(
      "is not a constant",
    );
    const ownMethod = compile(
      `FUNCTION_BLOCK FB
METHOD USINT_TO_UINT : UINT
USINT_TO_UINT := 7;
END_METHOD
VAR
  arr : ARRAY[0..N] OF INT;
END_VAR
VAR CONSTANT
  N : UINT := USINT_TO_UINT(5);
END_VAR
END_FUNCTION_BLOCK`,
      { headerFileName: "generated.hpp" },
    );
    expect(ownMethod.errors.map((e) => e.message).join(" ")).toContain(
      "is not a constant",
    );
  });
});
