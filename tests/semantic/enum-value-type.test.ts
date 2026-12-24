/**
 * An enumeration value (`E#M`, `E.M` or a bare member) has its enumeration's
 * type, as an enumeration variable does, so it is not an integer: it cannot
 * be assigned to one, computed with, compared with one, or used as a FOR step.
 * Under `enum_integer_ops` (default/vendor, not iec-3/--strict) enum FOR start
 * and end bounds are cast to the control type. TO_INT gives its number.
 */

import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const HEADER = `
TYPE E2 : (A, B); END_TYPE
TYPE E3 : (B, C, D); END_TYPE
TYPE EV : (X := 5, Y := 10); END_TYPE
TYPE S1 : STRUCT e : E2; i : INT; END_STRUCT END_TYPE
FUNCTION FE : E2 VAR_INPUT v : E2; END_VAR FE := v; END_FUNCTION
FUNCTION_BLOCK FB VAR_INPUT w : E2; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR
  i : INT; en : E2; en3 : E3; dd : DINT; bb : BOOL; r : REAL; w : WORD;
  str : STRING; ae : ARRAY[0..1] OF E2; s : S1; fbi : FB;
END_VAR
`;

function errorsFor(body: string, dialect?: "iec-3"): string[] {
  const result = compile(`${HEADER}${body}\nEND_PROGRAM\n`, {
    // E2.B is the feature enum_dot_qualify, off in iec-3: kept here.
    ...(dialect ? { dialect, features: ["+enum_dot_qualify"] } : {}),
  });
  return result.errors.map((e) => e.message);
}

describe("an enumeration value is not an integer", () => {
  it.each([
    ["i := E2#B;", "Cannot assign E2 to INT"],
    ["i := E2.B;", "Cannot assign E2 to INT"],
    ["i := A;", "Cannot assign E2 to INT"],
    ["i := X;", "Cannot assign EV to INT"],
    ["s.i := E2#B;", "Cannot assign E2 to INT"],
  ])(
    "takes %s into the base type only in the default flavour",
    (body, message) => {
      expect(errorsFor(body)).toEqual([]);
      expect(errorsFor(body, "iec-3")).toEqual([message]);
    },
  );

  it.each([
    ["dd := EV#Y;", "Cannot assign EV to DINT"],
    ["w := E2#B;", "Cannot assign E2 to WORD"],
  ])(
    "takes %s into another integer or bit string only in the default flavour",
    (body, message) => {
      expect(errorsFor(body)).toEqual([]);
      expect(errorsFor(body, "iec-3")).toEqual([message]);
    },
  );

  it.each([
    ["r := E2#B;", "Cannot assign E2 to REAL"],
    ["bb := E2#B;", "Cannot assign E2 to BOOL"],
    ["str := E2#B;", "Cannot assign E2 to STRING"],
  ])(
    "refuses %s into a type that is not an integer or bit string",
    (body, message) => {
      expect(errorsFor(body)).toEqual([message]);
      expect(errorsFor(body, "iec-3")).toEqual([message]);
    },
  );

  it("refuses a value of another enumeration in every dialect", () => {
    for (const body of [
      "en := E3#C;",
      "en := C;",
      "en := E3.C;",
      "s.e := E3#C;",
      "ae[0] := E3#C;",
    ]) {
      expect(errorsFor(body), body).toEqual(["Cannot assign E3 to E2"]);
      expect(errorsFor(body, "iec-3"), body).toEqual([
        "Cannot assign E3 to E2",
      ]);
    }
  });

  it.each([
    ["i := E2#B + 1;", "+"],
    ["dd := dd - E2#B;", "-"],
    ["i := E2#B * 2;", "*"],
    ["i := E2#B MOD 2;", "MOD"],
    ["IF E2#B + 1 > 0 THEN i := 1; END_IF;", "+"],
    ["en := en + 1;", "+"],
    ["dd := dd + en;", "+"],
    ["i := -E2#B;", "-"],
    ["en := -en;", "-"],
    ["i := NOT E2#B;", "NOT"],
    ["en := NOT en;", "NOT"],
  ])("allows arithmetic in %s only outside iec-3", (body, op) => {
    expect(errorsFor(body)).toEqual([]);
    expect(errorsFor(body, "iec-3")).toEqual([
      `Operator '${op}' cannot be applied to the enumeration E2; convert it first, for example with TO_INT`,
    ]);
  });

  it("still refuses bitwise AND of an enumeration", () => {
    expect(errorsFor("bb := en AND bb;")).toEqual([
      "Operator 'AND' cannot be applied to the enumeration E2; convert it first, for example with TO_INT",
    ]);
  });

  it.each([
    [
      "bb := E2#B > 0;",
      "Cannot compare E2 with INT; an enumeration compares only with a value of its own enumeration",
    ],
    [
      "bb := i = E2#B;",
      "Cannot compare INT with E2; an enumeration compares only with a value of its own enumeration",
    ],
    [
      "bb := en = 0;",
      "Cannot compare E2 with INT; an enumeration compares only with a value of its own enumeration",
    ],
  ])(
    "allows the enum/integer comparison %s only outside iec-3",
    (body, message) => {
      expect(errorsFor(body)).toEqual([]);
      expect(errorsFor(body, "iec-3")).toEqual([message]);
    },
  );

  it.each([
    [
      "bb := en = E3#C;",
      "Cannot compare E2 with E3; an enumeration compares only with a value of its own enumeration",
    ],
    [
      "bb := en = C;",
      "Cannot compare E2 with E3; an enumeration compares only with a value of its own enumeration",
    ],
    [
      "bb := E2#A = E3#C;",
      "Cannot compare E2 with E3; an enumeration compares only with a value of its own enumeration",
    ],
  ])("allows the comparison %s only outside iec-3", (body, message) => {
    expect(errorsFor(body)).toEqual([]);
    expect(errorsFor(body, "iec-3")).toEqual([message]);
  });

  it("allows an enum/integer condition only outside iec-3", () => {
    expect(errorsFor("IF en > 0 THEN i := 1; END_IF;")).toEqual([]);
    expect(errorsFor("IF en > 0 THEN i := 1; END_IF;", "iec-3")).toEqual([
      "Cannot compare E2 with INT; an enumeration compares only with a value of its own enumeration",
    ]);
  });

  it.each([
    ["FOR i := E2#A TO E2#B DO dd := dd + 1; END_FOR;", 2],
    ["FOR i := 0 TO E2#B DO dd := dd + 1; END_FOR;", 1],
    ["FOR i := en TO 3 DO dd := dd + 1; END_FOR;", 1],
  ])(
    "allows the enum FOR start/end bounds of %s only outside iec-3",
    (body, count) => {
      expect(errorsFor(body)).toEqual([]);
      expect(errorsFor(body, "iec-3")).toEqual(
        Array.from({ length: count }, () => "Cannot assign E2 to INT"),
      );
    },
  );

  it("takes an enum FOR step only outside iec-3", () => {
    const body = "FOR i := 0 TO 3 BY E2#B DO dd := dd + 1; END_FOR;";
    expect(errorsFor(body)).toEqual([]);
    expect(errorsFor(body, "iec-3")).toEqual([
      "The step (BY) of a FOR loop must be an integer, not 'E2': convert it with TO_INT or the like",
    ]);
  });

  it("refuses MAX and MIN of enumerations under iec-3; one enumeration's values are a vendor form", () => {
    expect(errorsFor("en := MAX(E2#A, E2#B);", "iec-3")).toContain(
      "Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got E2; an enumeration is not ANY_ELEMENTARY: convert it with TO_INT or the like",
    );
    expect(errorsFor("en := MIN(E2#A, en);", "iec-3")).toContain(
      "Argument 'IN1' of 'MIN' expects ANY_ELEMENTARY, got E2; an enumeration is not ANY_ELEMENTARY: convert it with TO_INT or the like",
    );
    expect(errorsFor("en := MAX(en, en);", "iec-3")).toContain(
      "Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got E2; an enumeration is not ANY_ELEMENTARY: convert it with TO_INT or the like",
    );
    expect(errorsFor("en := MAX(E2#A, E2#B);")).toEqual([]);
    expect(errorsFor("en := MIN(E2#A, en);")).toEqual([]);
    expect(errorsFor("en := MAX(en, en);")).toEqual([]);
  });

  it("keeps enumeration use of a value", () => {
    const body = `
      en := E2#B; en := E2.B; en := A; en := B; en3 := B;
      s.e := E2#B; ae[0] := E2#B; ae[1] := A;
      en := FE(E2#B); en := FE(A); fbi(w := E2#B); fbi(w := A);
      bb := en = E2#B; bb := en = A; bb := E2#A < E2#B; bb := E2#A = A;
      bb := E2#A <> en; bb := en >= E2#A; bb := en > en;
      bb := E2#A = E2#B AND en <> E2#A;
      i := TO_INT(E2#B); i := TO_INT(A); i := TO_INT(en) + 1;
      dd := TO_DINT(EV#Y) + 1;
      en := MOVE(E2#B);
      CASE en OF A: i := 1; E2#B: i := 2; END_CASE;
      WHILE en < E2#B DO en := E2#B; END_WHILE;
      FOR i := TO_INT(E2#A) TO TO_INT(E2#B) DO dd := dd + 1; END_FOR;
    `;
    expect(errorsFor(body)).toEqual([]);
    expect(errorsFor(body, "iec-3")).toEqual([]);
  });
});
