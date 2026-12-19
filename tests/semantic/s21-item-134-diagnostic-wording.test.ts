// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 134: library names in messages keep their declared spelling, a
 * shared default warns once, and a library constant without a value is named.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const errors = (
  source: string,
  libraries: ReturnType<typeof compileStlib>["archive"][] = [],
): string[] =>
  compile(source, { headerFileName: "generated.hpp", libraries }).errors.map(
    (e) => e.message,
  );

describe("S21 item 134: diagnostic wording", () => {
  it("spells library STRUCT fields, types, aliases and globals as declared", () => {
    const library = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK Holder
VAR FIELDNAME : INT; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "holder.st",
        },
        {
          source: `TYPE LibStruct : STRUCT fieldName : INT; END_STRUCT END_TYPE
TYPE LibOther : STRUCT g : INT; END_STRUCT END_TYPE
TYPE LibAlias : LibOther; END_TYPE
VAR_GLOBAL libGlobal : INT; cval : INT; END_VAR`,
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    );
    expect(library.errors).toEqual([]);
    const lib = [library.archive];
    expect(
      errors(
        `PROGRAM Main VAR s : LibStruct; x : INT; END_VAR
x := s;
END_PROGRAM`,
        lib,
      ),
    ).toEqual(["Cannot assign LibStruct to INT"]);
    expect(
      errors(
        `PROGRAM Main VAR y : LibAlias; s : LibStruct; END_VAR
y := s;
END_PROGRAM`,
        lib,
      ),
    ).toEqual(["Cannot assign LibStruct to LibOther"]);
    expect(
      errors(
        `PROGRAM Main VAR s : LibStruct; a : ARRAY[0..s.fieldName] OF INT; END_VAR
END_PROGRAM`,
        lib,
      ),
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 's.fieldName' is not a constant",
    ]);
    expect(
      errors(
        `PROGRAM Main VAR a : ARRAY[0..libGlobal] OF INT; END_VAR
END_PROGRAM`,
        lib,
      ),
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 'libGlobal' is not a constant",
    ]);
    expect(
      errors(
        `PROGRAM Main
VAR FIELDNAME : INT; s : LibStruct; a : ARRAY[0..s.fieldName] OF INT; END_VAR
END_PROGRAM`,
        lib,
      ),
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 's.fieldName' is not a constant",
    ]);
    expect(
      errors(
        `PROGRAM Main
VAR CONSTANT FIELDNAME : INT := 1; END_VAR
FIELDNAME := 2;
END_PROGRAM`,
        lib,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'FIELDNAME'"]);
    expect(
      errors(
        `PROGRAM Main VAR CONSTANT CVAL : INT := 1; END_VAR CVAL := 2; END_PROGRAM`,
        lib,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'CVAL'"]);
    expect(
      errors(
        `TYPE ST : STRUCT CVAL : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR s : ST; a : ARRAY[0..s.CVAL] OF INT; END_VAR
END_PROGRAM`,
        lib,
      ),
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 's.CVAL' is not a constant",
    ]);
    expect(
      errors(
        `TYPE Other : STRUCT FieldName : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR s : LibStruct; a : ARRAY[0..s.FIELDNAME] OF INT; END_VAR
END_PROGRAM`,
        lib,
      ),
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 's.fieldName' is not a constant",
    ]);
    const closed = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK Ton
VAR_OUTPUT Q : BOOL; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "ton.st",
        },
      ],
      { name: "T", version: "1.0.0", namespace: "T", noSource: true },
    );
    expect(
      errors(
        `PROGRAM Main
VAR ton : INT; t : TON; END_VAR
t.Nope := 1;
END_PROGRAM`,
        [closed.archive],
      ),
    ).toEqual(["Function block 'TON' has no member 'Nope'"]);
  });

  it("warns once when a default pads both a 1-D and a 2-D list", () => {
    const r = compile(
      `TYPE D : INT := DINT#1; END_TYPE
PROGRAM Main
VAR
  one : ARRAY[0..1] OF ARRAY[0..1] OF D := [[DINT#1]];
  two : ARRAY[0..1] OF D := [DINT#1];
END_VAR
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => `${w.line}:${w.column} ${w.message}`)).toEqual(
      [
        "4:46 Implicit narrowing conversion from DINT to INT",
        "1:17 Implicit narrowing conversion from DINT to INT",
        "5:30 Implicit narrowing conversion from DINT to INT",
      ],
    );
  });

  it("says a library constant without a value carries none", () => {
    const without = compileStlib(
      [
        {
          source: "VAR_GLOBAL CONSTANT libConst : INT; END_VAR",
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    );
    const withValue = compileStlib(
      [
        {
          source: "VAR_GLOBAL CONSTANT libConst : INT := 3; END_VAR",
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    );
    const source = `TYPE E : (A := libConst); END_TYPE
PROGRAM Main VAR e : E; END_VAR e := A; END_PROGRAM`;
    expect(errors(source, [without.archive])).toEqual([
      "The value of 'A' in enumeration 'E' must be a constant expression: 'libConst' is a library constant, which carries no value here",
    ]);
    expect(errors(source, [withValue.archive])).toEqual([]);
  });
});
