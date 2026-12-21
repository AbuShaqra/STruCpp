// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Enumeration members may use earlier members of the same enumeration as
 * constants, including the type/member same-name case (`Drives := 0,
 * Drives_Servo := Drives + 010000`).
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const SOURCE = `TYPE Drives : UINT (Drives := 0, Drives_Servo := Drives + 010000) END_TYPE
TYPE E_Step : INT (Base := 1, Next := Base + 1, Third := Next * 2) END_TYPE
PROGRAM Main
VAR d : Drives; s : E_Step; END_VAR
d := Drives#Drives_Servo;
s := E_Step#Third;
END_PROGRAM
`;

describe("enumeration members using earlier members", () => {
  it("folds earlier member references into enumeration constants", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("DRIVES_SERVO = 10000");
    expect(r.headerCode).toContain("THIRD = 4");
  });

  it("still rejects a non-constant variable in an enumeration value", () => {
    const r = compile(
      `VAR_GLOBAL g : INT; END_VAR
TYPE E_Bad : INT (A := g) END_TYPE
PROGRAM Main
VAR e : E_Bad; END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toContain(
      "The value of 'A' in enumeration 'E_Bad' must be a constant expression: 'g' is not a constant",
    );
  });

  it("folds bitwise and comparison values referenced by later members", () => {
    const r = compile(
      `TYPE E_Bits : INT (A := 2 AND 3, B := A + 1, C := 1 = 1, D := C * 10) END_TYPE
PROGRAM Main
VAR e : E_Bits; END_VAR
e := E_Bits#D;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("A = 2, B = 3, C = 1, D = 10");
  });

  it("rejects ambiguous bare members and reference cycles", () => {
    const ambiguous = compile(
      `TYPE E1 : INT (X := 1) END_TYPE
TYPE E2 : INT (X := 2) END_TYPE
TYPE E : INT (A := X + 10) END_TYPE
PROGRAM Main
VAR e : E; END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(ambiguous.errors.map((e) => e.message)).toContain(
      "The value of 'A' in enumeration 'E' must be a constant expression: 'X' is not a constant",
    );
    for (const expr of ["NOT A", "A = 1", "A"]) {
      const r = compile(
        `TYPE E : INT (A := ${expr}) END_TYPE
PROGRAM Main
VAR e : E; END_VAR
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      );
      expect(r.errors.map((e) => e.message), expr).toEqual([
        "The value of an enumeration member of 'E' depends on itself: it has no constant value",
      ]);
    }
  });

  it("resolves earlier members of inline enumerations", () => {
    const r = compile(
      `PROGRAM Main
VAR e : INT; i : (A := 1, B := A + 1); END_VAR
e := B;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("{ A = 1, B = 2 }");
  });

  it("prefers the enumeration member over a same-named global constant", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT Drives : UINT := 5; END_VAR
TYPE Drives : UINT (Drives := 0, Drives_Servo := Drives + 010000) END_TYPE
PROGRAM Main
VAR d : Drives; END_VAR
d := Drives#Drives_Servo;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("DRIVES_SERVO = 10000");
  });

  it("resolves a bare library enumeration member by its recorded value", () => {
    const lib = compileStlib(
      [
        {
          fileName: "lib.st",
          source: "TYPE Color : INT (Red := 1, Green := Red + 1) END_TYPE",
        },
      ],
      { name: "libs", version: "1.0.0", namespace: "libs" },
    );
    expect(lib.success, JSON.stringify(lib.errors)).toBe(true);
    const r = compile(
      `TYPE E : INT (A := Green + 1) END_TYPE
PROGRAM Main
VAR e : E; END_VAR
e := E#A;
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [lib.archive] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("enum class E : INT_t { A = 3 }");
  });

  it("rejects inline-enum cycles instead of emitting invalid C++", () => {
    for (const source of [
      `PROGRAM Main VAR e : (A := A); i : INT; END_VAR i := A; END_PROGRAM`,
      `PROGRAM Main VAR e : (A := NOT A); i : INT; END_VAR i := A; END_PROGRAM`,
      `PROGRAM Main VAR e : (A := B, B := A); i : INT; END_VAR i := A; END_PROGRAM`,
    ]) {
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(
        r.errors.map((e) => e.message),
        source,
      ).toEqual([
        "The value of an enumeration member of 'inline enumeration' depends on itself: it has no constant value",
      ]);
    }
  });

  it("rejects cycles through global and POU constants", () => {
    const global = compile(
      `VAR_GLOBAL CONSTANT C : INT := E.A + 1; END_VAR
TYPE E : INT (A := C) END_TYPE
PROGRAM Main VAR e : E; END_VAR e := E#A; END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(global.errors.map((e) => e.message)).toEqual([
      "The value of an enumeration member of 'E' depends on itself: it has no constant value",
    ]);
    const local = compile(
      `PROGRAM Main
VAR CONSTANT C : INT := A + 1; END_VAR
VAR e : (A := C); i : INT; END_VAR
i := A;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(local.errors.map((e) => e.message)).toEqual([
      "The value of an enumeration member of 'inline enumeration' depends on itself: it has no constant value",
    ]);
  });

  it("keeps inline-enum members local to their POU", () => {
    const source = `PROGRAM P1
VAR e : (K := 7); END_VAR
END_PROGRAM
TYPE E : INT (A := K + 1) END_TYPE
PROGRAM P2
VAR f : (B := K + 1); i : INT; arr : ARRAY[0..K] OF INT; END_VAR
i := B; arr[0] := 1;
END_PROGRAM
`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    const messages = r.errors.map((e) => e.message);
    expect(messages).toContain(
      "The value of 'A' in enumeration 'E' must be a constant expression: 'K' is not a constant",
    );
    expect(messages).toContain(
      "The value of 'B' in an inline enumeration must be a constant expression: 'K' is not a constant",
    );
    expect(messages).toContain(
      "The bounds of an ARRAY must be integer constants: 'K' is not a constant",
    );
  });

  it("resolves earlier members in PROPERTY accessor inline enums", () => {
    const r = compile(
      `FUNCTION_BLOCK FB
PROPERTY P : INT
GET
VAR e : (A := 1, B := A + 1); END_VAR
P := B;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("A = 1, B = 2");
  });

  it("keeps a library constant ahead of a same-named library enum member", () => {
    const lc = compileStlib(
      [
        {
          fileName: "c.st",
          source: "VAR_GLOBAL CONSTANT K : INT := 5; END_VAR",
        },
      ],
      { name: "lc", version: "1.0.0", namespace: "lc" },
    );
    const le = compileStlib(
      [
        {
          fileName: "e.st",
          source: "TYPE Color : INT (K := 9, Blue) END_TYPE",
        },
      ],
      { name: "le", version: "1.0.0", namespace: "le" },
    );
    expect(lc.success, JSON.stringify(lc.errors)).toBe(true);
    expect(le.success, JSON.stringify(le.errors)).toBe(true);
    const r = compile(
      `TYPE E : INT (A := K + 1) END_TYPE
PROGRAM Main VAR e : E; END_VAR e := E#A; END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        libraries: [lc.archive, le.archive],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("enum class E : INT_t { A = 6 }");
  });

  it("lets a source declaration hide a same-named library enum member", () => {
    const le = compileStlib(
      [
        {
          fileName: "e.st",
          source: "TYPE Color : INT (Red := 1, Blue := 2) END_TYPE",
        },
      ],
      { name: "le", version: "1.0.0", namespace: "le" },
    );
    expect(le.success, JSON.stringify(le.errors)).toBe(true);
    const cases: Array<[string, string]> = [
      [
        "global variable",
        `VAR_GLOBAL Red : INT; END_VAR
TYPE E : INT (A := Red + 1) END_TYPE
PROGRAM Main VAR e : E; END_VAR e := E#A; END_PROGRAM`,
      ],
      [
        "local variable",
        `PROGRAM Main
VAR Red : INT := 5; END_VAR
VAR e : (A := Red + 1); i : INT; END_VAR
i := A;
END_PROGRAM`,
      ],
      [
        "valueless global constant",
        `VAR_GLOBAL CONSTANT Red : INT; END_VAR
TYPE E : INT (A := Red + 1) END_TYPE
PROGRAM Main VAR e : E; END_VAR e := E#A; END_PROGRAM`,
      ],
      [
        "global constant initialised from a variable",
        `VAR_GLOBAL g : INT; END_VAR
VAR_GLOBAL CONSTANT Red : INT := g; END_VAR
TYPE E : INT (A := Red + 1) END_TYPE
PROGRAM Main VAR e : E; END_VAR e := E#A; END_PROGRAM`,
      ],
    ];
    for (const [name, source] of cases) {
      const r = compile(source, {
        headerFileName: "generated.hpp",
        libraries: [le.archive],
      });
      expect(
        r.errors.map((e) => e.message),
        name,
      ).toEqual([
        expect.stringContaining(
          "must be a constant expression: 'Red' is not a constant",
        ),
      ]);
    }
  });

  it("does not call a dependency on an invalid member a cycle", () => {
    const r = compile(
      `VAR_GLOBAL g : INT; END_VAR
VAR_GLOBAL CONSTANT C : INT := Bad.A + 1; END_VAR
TYPE Bad : INT (A := g) END_TYPE
TYPE E : INT (B := C) END_TYPE
PROGRAM Main VAR e : Bad; f : E; END_VAR e := Bad#A; f := E#B; END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    const messages = r.errors.map((e) => e.message);
    expect(messages).toEqual([
      "The value of 'A' in enumeration 'Bad' must be a constant expression: 'g' is not a constant",
      "The value of 'B' in enumeration 'E' must be a constant expression: 'C' is not a constant",
    ]);
  });

  it("does not call an own invalid member reached through a constant a cycle", () => {
    const named = compile(
      `VAR_GLOBAL g : INT; END_VAR
VAR_GLOBAL CONSTANT C : INT := E.A + 1; END_VAR
TYPE E : INT (A := g, B := C) END_TYPE
PROGRAM Main VAR e : E; END_VAR END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(named.errors.map((e) => e.message)).toEqual([
      "The value of 'A' in enumeration 'E' must be a constant expression: 'g' is not a constant",
      "The value of 'B' in enumeration 'E' must be a constant expression: 'C' is not a constant",
    ]);
    const inline = compile(
      `VAR_GLOBAL g : INT; END_VAR
PROGRAM Main
VAR CONSTANT C : INT := A + 1; END_VAR
VAR e : (A := g, B := C); i : INT; END_VAR
i := B;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(inline.errors.map((e) => e.message)).toEqual([
      "The value of 'A' in an inline enumeration must be a constant expression: 'g' is not a constant",
      "The value of 'B' in an inline enumeration must be a constant expression: 'C' is not a constant",
    ]);
  });
});
