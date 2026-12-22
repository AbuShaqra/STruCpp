// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `{attribute 'qualified_only'}` on an enumeration TYPE keeps its members out
 * of the bare global namespace: they do not clash with same-named GVL
 * constants and are reached only qualified (`E#A`, `E.A`).
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

describe("qualified_only enumeration attribute", () => {
  it("does not clash with a same-named GVL constant", () => {
    const r = compile(
      `{attribute 'qualified_only'}
TYPE E_Mode : INT (A := 1, B := 2); END_TYPE
VAR_GLOBAL CONSTANT A : INT := 5; END_VAR
PROGRAM Main
VAR m : E_Mode; x : INT; END_VAR
m := E_Mode#A;
x := A;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([]);
    expect(r.headerCode).toContain("enum class E_MODE : INT_t { A = 1, B = 2 }");
    expect(r.cppCode).toContain("M = E_MODE::A;");
    expect(r.cppCode).toContain("X = A;");
  });

  it("refuses a bare member when no global of the name exists", () => {
    const r = compile(
      `{attribute 'qualified_only'}
TYPE E_Mode : INT (A := 1, B := 2); END_TYPE
PROGRAM Main
VAR m : E_Mode; x : INT; END_VAR
m := E_Mode#A;
x := A;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'A'",
    ]);
  });

  it("accepts qualified dot access and attribute placement before the type name", () => {
    const r = compile(
      `TYPE
{ attribute 'QUALIFIED_ONLY' }
E_Mode : INT (A := 1, B := 2);
END_TYPE
PROGRAM Main
VAR m : E_Mode; END_VAR
m := E_Mode.A;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("M = E_MODE::A;");
  });

  it("is ignored with a pragma warning when the feature is off", () => {
    const r = compile(
      `{attribute 'qualified_only'}
TYPE E_Mode : INT (A := 1, B := 2); END_TYPE
PROGRAM Main
VAR m : E_Mode; x : INT; END_VAR
x := A;
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        dialect: "iec-3",
        features: [
          "+enum_dot_qualify",
          "+enum_integer_ops",
          "-qualified_only_attribute",
        ],
      },
    );
    expect(r.warnings.map((w) => w.message)).toEqual([
      "Pragma ignored: {attribute 'qualified_only'}",
    ]);
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });

  it("works when selected under --dialect iec-3 with the feature", () => {
    const r = compile(
      `{attribute 'qualified_only'}
TYPE E_Mode : INT (A := 1, B := 2); END_TYPE
PROGRAM Main
VAR m : E_Mode; END_VAR
m := E_Mode#A;
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        dialect: "iec-3",
        features: ["+qualified_only_attribute"],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([]);
  });

  it("keeps qualified-only members out of array bounds and other enums", () => {
    const typeRef = compile(
      `{attribute 'qualified_only'}
TYPE E1 : INT (A := 1); END_TYPE
TYPE E2 : INT (C := A); END_TYPE
`,
      { headerFileName: "generated.hpp" },
    );
    expect(typeRef.errors.map((e) => e.message)).toEqual([
      "The value of 'C' in enumeration 'E2' must be a constant expression: 'A' is not a constant",
    ]);
    const bound = compile(
      `{attribute 'qualified_only'}
TYPE E1 : INT (A := 1); END_TYPE
VAR_GLOBAL A : INT := 5; END_VAR
TYPE Arr : ARRAY[0..A] OF INT; END_TYPE
`,
      { headerFileName: "generated.hpp" },
    );
    expect(bound.errors.map((e) => e.message)).toEqual([
      "The bounds of an ARRAY must be integer constants: 'A' is not a constant",
    ]);
  });

  it("does not clash with a local variable initializer", () => {
    const r = compile(
      `{attribute 'qualified_only'}
TYPE E : INT (A := 1); END_TYPE
PROGRAM Main
VAR A : INT := 5; m : E := A; END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([]);
    expect(r.cppCode).not.toContain("E::A");
  });

  it("handles stacked attributes, nested comments and multiple types in a block", () => {
    const stacked = compile(
      `{attribute 'qualified_only'}
{attribute 'other'}
TYPE E : INT (A := 1); END_TYPE
PROGRAM Main VAR x : INT; END_VAR x := A; END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(stacked.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'A'",
    ]);
    const nested = compile(
      `{attribute 'qualified_only'} (* outer (* inner *) outer *)
TYPE E : INT (A := 1); END_TYPE
PROGRAM Main VAR x : INT; END_VAR x := A; END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(nested.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'A'",
    ]);
    const multi = compile(
      `{attribute 'qualified_only'}
TYPE
E1 : INT (A := 1);
E2 : INT (B := 2);
END_TYPE
PROGRAM Main VAR x : INT; END_VAR x := A + B; END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(multi.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'A'",
      "Undeclared variable 'B'",
    ]);
  });

  it("keeps a library's qualified-only members out of the consumer bare namespace", () => {
    const lib = compileStlib(
      [
        {
          fileName: "l.st",
          source: `{attribute 'qualified_only'}
TYPE E_LIB : INT (LA := 1); END_TYPE`,
        },
      ],
      { name: "libs", version: "1.0.0", namespace: "libs" },
    );
    expect(lib.success, JSON.stringify(lib.errors)).toBe(true);
    expect(lib.archive?.manifest.types[0]?.qualifiedOnly).toBe(true);
    const bare = compile(
      `PROGRAM Main VAR x : INT; END_VAR x := LA; END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [lib.archive] },
    );
    expect(bare.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'LA'",
    ]);
    const qualified = compile(
      `PROGRAM Main VAR e : E_LIB; END_VAR e := E_LIB#LA; END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [lib.archive] },
    );
    expect(qualified.errors.map((e) => e.message)).toEqual([]);
  });

  it("rejects bare library qualified-only members in type-directed contexts and aliases", () => {
    const lib = compileStlib(
      [
        {
          fileName: "l.st",
          source: `{attribute 'qualified_only'}
TYPE E_LIB : INT (LA := 1, LB := 2); END_TYPE
FUNCTION F : INT
VAR_INPUT x : E_LIB; END_VAR
F := 0;
END_FUNCTION`,
        },
      ],
      { name: "libs", version: "1.0.0", namespace: "libs" },
    );
    expect(lib.success, JSON.stringify(lib.errors)).toBe(true);
    const bodies = [
      "m := LA;",
      "m : E_LIB := LA;",
      "x := F(LA);",
      "b := m = LA;",
      "CASE m OF LA: x := 1; END_CASE;",
    ];
    for (const body of bodies) {
      const source =
        body === "m : E_LIB := LA;"
          ? `PROGRAM Main VAR m : E_LIB := LA; END_VAR END_PROGRAM`
          : `PROGRAM Main VAR m : E_LIB; x : INT; b : BOOL; END_VAR ${body} END_PROGRAM`;
      const r = compile(source, {
        headerFileName: "generated.hpp",
        libraries: [lib.archive],
      });
      expect(r.errors.map((e) => e.message), body).toEqual([
        "Undeclared variable 'LA'",
      ]);
    }
    const alias = compile(
      `TYPE A : E_LIB; END_TYPE
PROGRAM Main VAR m : A; END_VAR m := LA; END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [lib.archive] },
    );
    expect(alias.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'LA'",
    ]);
  });

  it("finds the TYPE block end from tokens, not comments or strings", () => {
    const withComment = compile(
      `{attribute 'qualified_only'}
TYPE
 E1 : INT (A := 1); (* END_TYPE *)
 E2 : INT (B := 2);
END_TYPE
PROGRAM Main VAR x : INT; END_VAR x := A + B; END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(withComment.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'A'",
      "Undeclared variable 'B'",
    ]);
    const withString = compile(
      `{attribute 'qualified_only'}
TYPE
 S : STRUCT x : STRING := 'END_TYPE'; END_STRUCT;
 E2 : INT (B := 2);
END_TYPE
PROGRAM Main VAR x : INT; END_VAR x := B; END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(withString.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'B'",
    ]);
  });

  it("does not treat an alias of a qualified-only enum as a bare value", () => {
    const r = compile(
      `{attribute 'qualified_only'}
TYPE E : INT (A := 1); END_TYPE
TYPE E2 : E; END_TYPE
PROGRAM Main
VAR p : REFERENCE TO INT; x : INT; END_VAR
p REF= A;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'A'",
    ]);
  });

  it.each([
    ["alone", ""],
    [
      "beside enumerations with the same member",
      "TYPE F : (Run, Z); END_TYPE\nTYPE G : (Run, Y); END_TYPE\n",
    ],
  ])("takes its own member as its bare default, %s", (_what, others) => {
    const r = compile(
      `${others}{attribute 'qualified_only'}
TYPE E_Mode : (Idle := 2, Run := 5) := Run; END_TYPE
PROGRAM Main
VAR m : E_Mode; END_VAR
m := E_Mode.Idle;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("E_MODE::RUN");
  });

  it("still refuses a default that is none of its members", () => {
    const r = compile(
      `{attribute 'qualified_only'}
TYPE E_Mode : (Idle, Run) := Nope; END_TYPE
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "The default value of enumeration 'E_Mode' must be one of its values",
    ]);
  });
});
