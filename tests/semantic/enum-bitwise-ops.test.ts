// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * Bitwise AND, OR and XOR on enumeration values under enum_integer_ops:
 * computed in the enum's base type and cast back to the enumeration for
 * same-enum expressions; refused for different enumerations, BOOL operands,
 * iec-3, --strict and the feature off.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const SOURCE = `TYPE E_Flags : INT (None := 0, FlagA := 1, FlagB := 2, FlagC := 4); END_TYPE
TYPE E_Bits : WORD (Zero := 0, One := 1); END_TYPE
PROGRAM Main
VAR
  f1 : E_Flags := E_Flags#FlagA;
  f2 : E_Flags := E_Flags#FlagC;
  f : E_Flags;
  i : INT;
  b1 : E_Bits := E_Bits#One;
  b : E_Bits;
  w : WORD;
  inlineMode : (P := 0, Q := 1);
END_VAR
f := f1 OR f2;
f := f1 AND f2;
f := f1 XOR f2;
f := (f1 OR f2) AND E_Flags#FlagC;
i := f1 OR f2;
i := 3 OR f1;
f := f1 OR 3;
b := b1 OR b1;
w := b1 AND WORD#16#F0;
inlineMode := inlineMode OR 2;
END_PROGRAM
`;

describe("enum bitwise operations under enum_integer_ops", () => {
  it("accepts AND, OR and XOR on enums and casts through the base type", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("static_cast<INT_t>");
    expect(r.cppCode).toContain("static_cast<E_FLAGS>");
    expect(r.cppCode).toContain("static_cast<WORD_t>");
    expect(r.cppCode).toContain("static_cast<E_BITS>");
  });

  it("accepts bitwise operations in global initial values", () => {
    const r = compile(
      `TYPE E : INT (A := 1, B := 2); END_TYPE
VAR_GLOBAL
  g1 : E := E#A;
  g2 : E := E#B;
  gr : INT := g1 OR g2;
  ge : E := g1 AND g2;
END_VAR
PROGRAM Main END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });

  it("refuses each operator under iec-3, --strict and the feature off", () => {
    for (const op of ["OR", "AND", "XOR"]) {
      const source = `TYPE E : INT (A := 1, B := 2); END_TYPE
PROGRAM Main VAR e1 : E; e2 : E; r : INT; END_VAR r := e1 ${op} e2; END_PROGRAM`;
      const ok = compile(source, { headerFileName: "generated.hpp" });
      expect(
        ok.errors.map((e) => e.message),
        op,
      ).toEqual([]);
      for (const options of [
        { dialect: "iec-3" as const },
        { strict: true },
        { features: ["-enum_integer_ops"] },
      ]) {
        const r = compile(source, {
          headerFileName: "generated.hpp",
          ...options,
        });
        expect(
          r.errors.map((e) => e.message),
          `${op} ${JSON.stringify(options)}`,
        ).toEqual([
          `Operator '${op}' cannot be applied to the enumeration E; convert it first, for example with TO_INT`,
        ]);
      }
    }
  });

  it("resolves, casts and gates enum bitwise expressions in initializer elements", () => {
    const contexts = [
      `TYPE E : INT (A := 1, B := 2); END_TYPE
TYPE S : STRUCT g : INT := E#A AND E#B; END_STRUCT END_TYPE
PROGRAM Main VAR s : S; END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
PROGRAM Main VAR a : ARRAY[0..0] OF INT := [E#A AND E#B]; END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
TYPE S : STRUCT g : INT := 0; END_STRUCT END_TYPE
PROGRAM Main VAR s : S := (g := E#A AND E#B); END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
FUNCTION_BLOCK FB VAR_INPUT g : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR x : FB := (g := E#A AND E#B); END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
TYPE I : INT := E#A AND E#B; END_TYPE
PROGRAM Main VAR x : I; END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
TYPE ES : STRUCT e : E; END_STRUCT END_TYPE
PROGRAM Main VAR es : ES; a : ARRAY[0..0] OF INT := [es.e AND 2]; END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
PROGRAM Main VAR ea : ARRAY[0..1] OF E; a : ARRAY[0..0] OF INT := [ea[0] AND 2]; END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
FUNCTION FE : E FE := E#A; END_FUNCTION
PROGRAM Main VAR a : ARRAY[0..0] OF INT := [FE() AND 2]; END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
PROGRAM Main VAR ea : E; pe : POINTER TO E := ADR(ea); a : ARRAY[0..0] OF INT := [pe^ AND 2]; END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
TYPE SUB : INT(0..10); END_TYPE
TYPE S : STRUCT g : SUB := E#A AND E#B; END_STRUCT END_TYPE
PROGRAM Main VAR s : S; END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
TYPE EA : E; END_TYPE
PROGRAM Main VAR a : ARRAY[0..0] OF INT := [EA#A AND 2]; END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
TYPE EA : E; END_TYPE
TYPE S : STRUCT g : INT := EA#A AND 2; END_STRUCT END_TYPE
PROGRAM Main VAR s : S; END_VAR END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
FUNCTION_BLOCK FB
METHOD Get : E
Get := E#A;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; a : ARRAY[0..0] OF INT := [fb.Get(1) AND 2]; END_VAR
END_PROGRAM`,
      `TYPE E : INT (A := 1, B := 2); END_TYPE
FUNCTION_BLOCK FB
PROPERTY P : E
GET
P := E#A;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; a : ARRAY[0..0] OF INT := [fb.P AND 2]; END_VAR
END_PROGRAM`,
    ];
    for (const [i, source] of contexts.entries()) {
      const ok = compile(source, { headerFileName: "generated.hpp" });
      expect(
        ok.errors.map((e) => e.message),
        `context ${i}`,
      ).toEqual([]);
      const generated = `${ok.headerCode}\n${ok.cppCode}`;
      expect(generated, `context ${i}`).toContain("static_cast<INT_t>");
      expect(generated, `context ${i}`).toContain("static_cast<E>");
      for (const options of [
        { dialect: "iec-3" as const },
        { strict: true },
        { features: ["-enum_integer_ops"] },
      ]) {
        const r = compile(source, {
          headerFileName: "generated.hpp",
          ...options,
        });
        const messages = r.errors.map((e) => e.message);
        expect(messages, `context ${i} ${JSON.stringify(options)}`).toContain(
          "Operator 'AND' cannot be applied to the enumeration E; convert it first, for example with TO_INT",
        );
        expect(
          messages.filter((m) => m.startsWith("Operator 'AND'")),
          `context ${i} ${JSON.stringify(options)}`,
        ).toHaveLength(1);
      }
    }
  });

  it("refuses different enumerations and BOOL operands in initializer elements", () => {
    const different = compile(
      `TYPE E1 : INT (A := 1); END_TYPE
TYPE E2 : INT (B := 2); END_TYPE
TYPE S : STRUCT g : INT := E1#A OR E2#B; END_STRUCT END_TYPE
PROGRAM Main VAR s : S; END_VAR END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(different.errors.map((e) => e.message)).toEqual([
      "Operator 'OR' cannot be applied to the enumeration E1; convert it first, for example with TO_INT",
    ]);
    const boolOperand = compile(
      `TYPE E : INT (A := 1); END_TYPE
TYPE S : STRUCT g : INT := E#A OR TRUE; END_STRUCT END_TYPE
PROGRAM Main VAR s : S; END_VAR END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(boolOperand.errors.map((e) => e.message)).toEqual([
      "Operator 'OR' cannot be applied to the enumeration E; convert it first, for example with TO_INT",
    ]);
  });

  it("accepts functional AND, OR, XOR and NOT on enum operands", () => {
    const r = compile(
      `TYPE E : INT (A := 1, B := 2); END_TYPE
PROGRAM Main
VAR e1 : E := E#A; e2 : E := E#B; r : E; i : INT; END_VAR
r := NOT (e1 OR e2);
r := NOT (e1);
r := AND(e1, e2);
r := OR(e1, e2);
r := XOR(e1, e2);
i := NOT (e1);
i := AND(e1, 3);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toMatch(/static_cast<(::strucpp::)?E>/);
    expect(r.cppCode).toContain("static_cast<INT_t>");
    const gated: Record<string, string> = {
      NOT: `PROGRAM Main VAR e1 : E; r : E; END_VAR r := NOT (e1); END_PROGRAM`,
      AND: `PROGRAM Main VAR e1 : E; e2 : E; i : INT; END_VAR i := AND(e1, e2); END_PROGRAM`,
      OR: `PROGRAM Main VAR e1 : E; e2 : E; i : INT; END_VAR i := OR(e1, e2); END_PROGRAM`,
      XOR: `PROGRAM Main VAR e1 : E; e2 : E; i : INT; END_VAR i := XOR(e1, e2); END_PROGRAM`,
    };
    for (const [op, body] of Object.entries(gated)) {
      const source = `TYPE E : INT (A := 1, B := 2); END_TYPE\n${body}`;
      for (const options of [
        { dialect: "iec-3" as const },
        { strict: true },
        { features: ["-enum_integer_ops"] },
      ]) {
        const g = compile(source, {
          headerFileName: "generated.hpp",
          ...options,
        });
        expect(
          g.errors.map((e) => e.message),
          `${op} ${JSON.stringify(options)}`,
        ).toEqual([
          `Operator '${op}' cannot be applied to the enumeration E; convert it first, for example with TO_INT`,
        ]);
      }
    }
  });

  it("accepts functional and infix bitwise operations on an enum with a subrange base", () => {
    const r = compile(
      `TYPE SUB : INT(0..10); END_TYPE
TYPE E : SUB (A := 1, B := 2); END_TYPE
PROGRAM Main
VAR e : E := E#A; r : E; i : INT; END_VAR
i := TO_INT(OR(e, 3));
r := OR(e, E#B);
r := e OR 2;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toMatch(/static_cast<(::strucpp::)?E>/);
    expect(r.cppCode).toContain("SUB_");
    const iec3 = compile(
      `TYPE SUB : INT(0..10); END_TYPE
TYPE E : SUB (A := 1, B := 2); END_TYPE
PROGRAM Main
VAR e : E := E#A; r : E; i : INT; END_VAR
i := TO_INT(OR(e, 3));
r := OR(e, E#B);
r := e OR 2;
END_PROGRAM`,
      { headerFileName: "generated.hpp", dialect: "iec-3" },
    );
    expect(
      iec3.errors
        .map((e) => e.message)
        .filter((m) => m.startsWith("Operator 'OR'")),
    ).toHaveLength(3);
  });

  it("resolves a library function returning an alias of a library enum in initializer elements", () => {
    const built = compileStlib(
      [
        {
          source: `TYPE EL : INT (X := 1, Y := 2); END_TYPE
TYPE ELA : EL; END_TYPE
FUNCTION FELA : ELA
  FELA := EL#X;
END_FUNCTION`,
          fileName: "L.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.success).toBe(true);
    const source = `PROGRAM Main
VAR a : ARRAY[0..0] OF INT := [FELA() AND 2]; END_VAR
END_PROGRAM`;
    const ok = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [built.archive!],
    });
    expect(ok.errors.map((e) => e.message)).toEqual([]);
    expect(ok.cppCode).toContain("static_cast<INT_t>");
    expect(ok.cppCode).toContain("static_cast<EL>");
    const iec3 = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [built.archive!],
      dialect: "iec-3",
    });
    expect(iec3.errors.map((e) => e.message)).toEqual([
      "Operator 'AND' cannot be applied to the enumeration EL; convert it first, for example with TO_INT",
    ]);
  });

  it("accepts functional bitwise operations on enums with library alias and subrange bases", () => {
    const built = compileStlib(
      [
        {
          source: `TYPE LBASE : INT; END_TYPE
TYPE ELI : LBASE (X := 1, Y := 2); END_TYPE
TYPE LSUB : INT(0..10); END_TYPE
TYPE ELS : LSUB (X := 1, Y := 2); END_TYPE`,
          fileName: "L.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.success).toBe(true);
    const source = `PROGRAM Main
VAR e : ELI := ELI#X; s : ELS := ELS#X; i : INT; END_VAR
i := TO_INT(OR(e, 3));
i := TO_INT(OR(s, 2));
END_PROGRAM`;
    const ok = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [built.archive!],
    });
    expect(ok.errors.map((e) => e.message)).toEqual([]);
    expect(ok.cppCode).toContain("static_cast<INT_t>");
    expect(ok.cppCode).toContain("IEC_INT");
    const iec3 = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [built.archive!],
      dialect: "iec-3",
    });
    expect(
      iec3.errors
        .map((e) => e.message)
        .filter((m) => m.startsWith("Operator 'OR'")),
    ).toHaveLength(2);
  });

  it("reports only the arity error for wrong-arity functional enum bitwise calls", () => {
    const andOne = compile(
      `TYPE E : INT (A := 1); END_TYPE
PROGRAM Main VAR e : E; r : E; END_VAR r := AND(e); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(andOne.errors.map((e) => e.message)).toEqual([
      "'AND' requires at least 2 argument(s), got 1",
    ]);
    const notTwo = compile(
      `TYPE E : INT (A := 1); END_TYPE
PROGRAM Main VAR e : E; r : E; END_VAR r := NOT(e, e); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(notTwo.errors.map((e) => e.message)).toEqual([
      "'NOT' requires 1 argument(s), got 2",
    ]);
  });

  it("refuses functional bitwise calls on different enumerations and BOOL operands", () => {
    const different = compile(
      `TYPE E1 : INT (A := 1); END_TYPE
TYPE E2 : INT (B := 2); END_TYPE
PROGRAM Main VAR a : E1; b : E2; r : INT; END_VAR r := OR(a, b); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(different.errors.map((e) => e.message)).toEqual([
      "Operator 'OR' cannot be applied to the enumeration E1; convert it first, for example with TO_INT",
    ]);
    const boolOperand = compile(
      `TYPE E : INT (A := 1); END_TYPE
PROGRAM Main VAR e : E; r : INT; END_VAR r := AND(e, TRUE); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(boolOperand.errors.map((e) => e.message)).toEqual([
      "Operator 'AND' cannot be applied to the enumeration E; convert it first, for example with TO_INT",
    ]);
  });

  it("keeps different enumerations and BOOL operands refused", () => {
    const different = compile(
      `TYPE E1 : INT (A := 1); END_TYPE
TYPE E2 : INT (B := 2); END_TYPE
PROGRAM Main VAR a : E1; b : E2; r : INT; END_VAR r := a OR b; END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(different.errors.map((e) => e.message)).toEqual([
      "Operator 'OR' cannot be applied to the enumeration E1; convert it first, for example with TO_INT",
    ]);
    const boolOperand = compile(
      `TYPE E : (A, B); END_TYPE
PROGRAM Main VAR e : E; flag : BOOL; b : BOOL; END_VAR b := e AND flag; END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(boolOperand.errors.map((e) => e.message)).toEqual([
      "Operator 'AND' cannot be applied to the enumeration E; convert it first, for example with TO_INT",
    ]);
  });
});

describe("operands that are no ANY_BIT under iec-3", () => {
  const errorsOf = (type: string, body: string, dialect: "iec-3" | undefined) =>
    compile(
      `TYPE EE : (A0 := 1, B0 := 3); SR : INT(0..10); END_TYPE PROGRAM Main VAR CONSTANT K : ${type} := ${type === "EE" ? "B0" : "3"}; END_VAR ${body} END_PROGRAM`,
      dialect === undefined ? {} : { dialect },
    ).errors.map((e) => e.message);
  const inBound = "VAR a : ARRAY[0..K AND 3] OF INT; END_VAR a[0] := 1;";
  const integer =
    "AND takes bit strings or BOOL (ANY_BIT, IEC 61131-3 Table 31), not INT; convert it with INT_TO_WORD or the like";

  it("a subrange of an integer", () => {
    expect(errorsOf("SR", inBound, "iec-3")).toEqual([integer]);
    expect(
      errorsOf("SR", "VAR i : INT; END_VAR i := K AND 3;", "iec-3"),
    ).toEqual([integer]);
    expect(errorsOf("SR", inBound, undefined)).toEqual([]);
  });

  it("an enumeration in a bound", () => {
    expect(errorsOf("EE", inBound, "iec-3")).toEqual([
      "Operator 'AND' cannot be applied to the enumeration EE; convert it first, for example with TO_INT",
    ]);
  });
});
