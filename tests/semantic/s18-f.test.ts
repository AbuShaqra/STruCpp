// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch F: forms that passed the check and failed g++. MAX/MIN/LIMIT and
 * the comparison function forms with EN/ENO and a POINTER TO operand, the all-BOOL
 * arithmetic function forms, and shift/rotate calls in enum values and CASE
 * labels are refused.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

const errors = (src: string, options: Partial<CompileOptions> = {}): string[] =>
  compile(src, options).errors.map((e) => e.message);

const POINTERS = `PROGRAM P
VAR p1, p2, p3 : POINTER TO INT; k : INT; b : BOOL; r : BOOL; END_VAR
p1 := ADR(k); p2 := ADR(k); p3 := ADR(k);
`;

describe("F1: a POINTER TO operand of a selection or comparison function", () => {
  it.each(MODES)("is refused (%s)", (_m, options) => {
    for (const [call, param, fn] of [
      ["p3 := MAX(p1, p2);", "IN1", "MAX"],
      ["p3 := MIN(p1, p2);", "IN1", "MIN"],
      ["p3 := LIMIT(p1, p2, p3);", "MN", "LIMIT"],
      // S20 item 14: EQ(p1, p2) is built as `p1 = p2`; with EN it stays refused
      ["r := EQ(EN := TRUE, IN1 := p1, IN2 := p2);", "IN1", "EQ"],
    ] as const) {
      expect(errors(`${POINTERS}${call}\nEND_PROGRAM`, options)).toContain(
        `Argument '${param}' of '${fn}' expects ANY_ELEMENTARY, got POINTER TO INT`,
      );
    }
  });

  it("still accepts SEL and MUX of pointers, which build", () => {
    for (const call of ["p3 := SEL(b, p1, p2);", "p3 := MUX(b, p1, p2);"]) {
      expect(errors(`${POINTERS}${call}\nEND_PROGRAM`)).toEqual([]);
    }
  });
});

describe("F2: an all-BOOL arithmetic function call", () => {
  it.each(MODES)("is refused (%s)", (_m, options) => {
    for (const [call, fn] of [
      ["r := ADD(b, 1);", "ADD"],
      ["r := SUB(b, 1);", "SUB"],
      ["r := MUL(b, TRUE);", "MUL"],
      ["r := DIV(b, TRUE);", "DIV"],
      ["r := MOD(b, TRUE);", "MOD"],
    ] as const) {
      expect(
        errors(
          `PROGRAM P\nVAR b : BOOL; r : BOOL; END_VAR\n${call}\nEND_PROGRAM`,
          options,
        ),
      ).toContain(
        `Argument 'IN1' of '${fn}' expects ANY_NUM, got BOOL; arithmetic on BOOL is not allowed`,
      );
    }
  });

  it("still accepts a BOOL beside a typed number", () => {
    expect(
      errors(`PROGRAM P
VAR b : BOOL; r : BOOL; i : INT; END_VAR
r := ADD(b, i);
r := MUL(b, i);
END_PROGRAM`),
    ).toEqual([]);
  });
});

describe("F3: shift/rotate calls in a constant context", () => {
  it("refuses an enum value computed with SHL or ROL", () => {
    for (const call of ["SHL(1, 4)", "ROL(1, 4)"]) {
      const r = compile(
        `TYPE E : INT (A := ${call}, B := 2); END_TYPE
PROGRAM P
VAR e : E; END_VAR
e := A;
END_PROGRAM`,
      );
      expect(r.errors.map((e) => e.message)).toContain(
        `The value of 'A' in enumeration 'E' must be a constant expression: '${call.slice(0, 3)}' is not a C++ constant`,
      );
    }
  });

  it("refuses a CASE label naming a constant computed with SHL or ROL", () => {
    for (const call of ["SHL(1, 4)", "ROL(1, 4)"]) {
      const r = compile(`PROGRAM P
VAR CONSTANT C : DINT := ${call}; END_VAR
VAR x : DINT; r : INT; END_VAR
CASE x OF C: r := 1; END_CASE;
END_PROGRAM`);
      expect(r.errors.map((e) => e.message)).toContain(
        `CASE label is not a constant expression: '${call.slice(0, 3)}' is not a C++ constant`,
      );
    }
  });

  it("still accepts a literal CASE label and a plain constant", () => {
    expect(
      errors(`PROGRAM P
VAR CONSTANT C : DINT := 4; END_VAR
VAR x : DINT; r : INT; END_VAR
CASE x OF 1: r := 1; C: r := 2; END_CASE;
END_PROGRAM`),
    ).toEqual([]);
  });
});

describe("F1: reference targets, parentheses and mixed selections", () => {
  it("accepts a bare REFERENCE TO an elementary value or its alias", () => {
    expect(
      errors(
        `PROGRAM P
VAR k : INT; r1, r2 : REFERENCE TO INT; o : INT; END_VAR
r1 REF= k; r2 REF= k; o := MAX(r1, r2);
END_PROGRAM`,
        { features: ["+reference_to", "+ref_assign"] },
      ),
    ).toEqual([]);
    expect(
      errors(
        `TYPE MI : INT; END_TYPE
PROGRAM P
VAR k : INT; r1, r2 : REFERENCE TO MI; o : INT; END_VAR
r1 REF= k; r2 REF= k; o := MAX(r1, r2);
END_PROGRAM`,
        { features: ["+reference_to", "+ref_assign"] },
      ),
    ).toEqual([]);
  });

  it("accepts same-C++ pointer spellings in SEL", () => {
    expect(
      errors(`PROGRAM P
VAR k : INT; b : BOOL := TRUE; p1 : POINTER TO int; p2 : POINTER TO INT; o : POINTER TO INT; END_VAR
p1 := ADR(k); p2 := ADR(k); o := SEL(b, p1, p2);
END_PROGRAM`),
    ).toEqual([]);
    expect(
      errors(`TYPE DI : DINT; END_TYPE
TYPE PDI : POINTER TO DI; END_TYPE
PROGRAM P
VAR k : DINT; b : BOOL := TRUE; p1 : PDI; p2 : POINTER TO DINT; o : POINTER TO DINT; END_VAR
p1 := ADR(k); p2 := ADR(k); o := SEL(b, p1, p2);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("accepts SEL of a REFERENCE TO a STRUCT and the STRUCT", () => {
    expect(
      errors(
        `TYPE S : STRUCT x : INT; END_STRUCT END_TYPE
PROGRAM P
VAR s1, s2 : S; r : REFERENCE TO S; b : BOOL := TRUE; o : S; END_VAR
r REF= s1; o := SEL(b, r, s2);
END_PROGRAM`,
        { features: ["+reference_to", "+ref_assign"] },
      ),
    ).toEqual([]);
  });

  it("refuses a REFERENCE TO a STRUCT and a parenthesized pointer", () => {
    expect(
      errors(
        `TYPE S : STRUCT x : INT; END_STRUCT END_TYPE
PROGRAM P
VAR s1, s2 : S; r1, r2 : REFERENCE TO S; o : S; END_VAR
r1 REF= s1; r2 REF= s2; o := MAX(r1, r2);
END_PROGRAM`,
        { features: ["+reference_to", "+ref_assign"] },
      ),
    ).toContain(
      "Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got REFERENCE TO S",
    );
    expect(
      errors(`PROGRAM P
VAR k : INT; p1, p2, p3 : POINTER TO INT; END_VAR
p1 := ADR(k); p2 := ADR(k); p3 := MAX((p1), (p2));
END_PROGRAM`),
    ).toContain(
      "Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got POINTER TO INT",
    );
  });

  it("refuses a REFERENCE TO a pointer and a multi-level pointer", () => {
    expect(
      errors(
        `PROGRAM P
VAR k : INT; p : POINTER TO INT; r : REFERENCE TO POINTER TO INT; o : INT; END_VAR
p := ADR(k); r REF= p; o := ABS(r);
END_PROGRAM`,
        { features: ["+reference_to", "+ref_assign"] },
      ),
    ).toContain(
      "Argument 'IN' of 'ABS' expects ANY_NUM, got REFERENCE TO POINTER TO INT",
    );
    expect(
      errors(`PROGRAM P
VAR k : INT; b : BOOL := TRUE; p1 : POINTER TO INT; pp : POINTER TO POINTER TO INT; out : INT; END_VAR
p1 := ADR(k); pp := ADR(p1); out := SEL(b, p1, pp);
END_PROGRAM`),
    ).toContain(
      "'SEL' mixes POINTER TO INT and POINTER TO POINTER TO INT; a selection takes one type",
    );
  });

  it("resolves pointer TYPE aliases in SEL", () => {
    expect(
      errors(`TYPE PI : POINTER TO INT; END_TYPE
PROGRAM P
VAR k : INT; b : BOOL := TRUE; p1 : PI; p2 : POINTER TO INT; o : POINTER TO INT; END_VAR
p1 := ADR(k); p2 := ADR(k); o := SEL(b, p1, p2);
END_PROGRAM`),
    ).toEqual([]);
    expect(
      errors(`TYPE PI : POINTER TO INT; END_TYPE
PROGRAM P
VAR k : INT; b : BOOL := TRUE; p1 : PI; o : POINTER TO INT; END_VAR
p1 := ADR(k); o := SEL(b, p1, 0);
END_PROGRAM`),
    ).toContain(
      "'SEL' mixes POINTER TO INT and INT; a selection takes one type",
    );
  });

  it("refuses SEL of pointers of different types, and ABS or ADD of a pointer", () => {
    expect(
      errors(`PROGRAM P
VAR k : INT; b : BOOL := TRUE; p1 : POINTER TO INT; pd : POINTER TO DINT; p3 : POINTER TO INT; END_VAR
p1 := ADR(k); p3 := SEL(b, p1, pd);
END_PROGRAM`),
    ).toContain(
      "'SEL' mixes POINTER TO INT and POINTER TO DINT; a selection takes one type",
    );
    expect(
      errors(`PROGRAM P
VAR k : INT; p : POINTER TO INT; o : INT; END_VAR
p := ADR(k);
o := ABS(p); o := ADD(p, 1);
END_PROGRAM`),
    ).toEqual([
      "Argument 'IN' of 'ABS' expects ANY_NUM, got POINTER TO INT",
      "Argument 'IN1' of 'ADD' expects ANY_NUM, got POINTER TO INT",
    ]);
  });
});

describe("F2: typed literals and computed expressions beside BOOL", () => {
  it("is refused: only a plain typed variable is converted", () => {
    for (const call of ["ADD(b, INT#1)", "ADD(b, 1.0 + 2)"]) {
      expect(
        errors(
          `PROGRAM P\nVAR b : BOOL; r : BOOL; i : INT; END_VAR\nr := ${call};\nEND_PROGRAM`,
        ),
      ).toContain(
        "Argument 'IN1' of 'ADD' expects ANY_NUM, got BOOL; arithmetic on BOOL is not allowed",
      );
    }
  });
});

describe("F2: a computed typed expression or a matching typed literal is converted", () => {
  it("accepts the forms codegen harmonises", () => {
    expect(
      errors(`FUNCTION F : INT
F := 5;
END_FUNCTION
PROGRAM P
VAR b : BOOL; r : BOOL; i : INT; d : DINT; END_VAR
r := ADD(b, i + 1);
r := ADD(b, i, INT#1);
r := ADD(b, d, 1);
r := ADD(b, d, INT#1);
r := ADD(b, ABS(5));
r := ADD(b, F());
END_PROGRAM`),
    ).toEqual([]);
  });

  it("refuses a BOOL beside an alias of an integer", () => {
    expect(
      errors(`TYPE MI : INT; END_TYPE
PROGRAM P VAR b : BOOL; r : BOOL; mi : MI; END_VAR
r := ADD(b, mi);
END_PROGRAM`),
    ).toContain(
      "Argument 'IN1' of 'ADD' expects ANY_NUM, got BOOL; arithmetic on BOOL is not allowed",
    );
  });
});

describe("F3: indirect and inline constant expressions", () => {
  it("refuses an enum value naming a constant computed with SHL", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT C : DINT := SHL(1, 4); END_VAR
TYPE E : INT (A := C, B := 2); END_TYPE
PROGRAM P VAR e : E; END_VAR e := A; END_PROGRAM`),
    ).toEqual([
      "The value of 'A' in enumeration 'E' must be a constant expression: 'SHL' is not a C++ constant",
    ]);
  });

  it("refuses an inline enum value computed with SHL", () => {
    expect(
      errors(`PROGRAM P
VAR e : (A := SHL(1, 4), B := 2); END_VAR
e := A;
END_PROGRAM`),
    ).toEqual([
      "The value of 'A' in an inline enumeration must be a constant expression: 'SHL' is not a C++ constant",
    ]);
  });

  it("accepts a comparison-lowered CASE range with a SHL constant", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT C : DINT := SHL(1, 4); END_VAR
PROGRAM P VAR x : DINT; r : INT; END_VAR
CASE x OF 0..C: r := 1; END_CASE;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("does not crash on a CASE label naming a supplied global constant", () => {
    expect(
      errors(
        `PROGRAM P VAR x : DINT; r : INT; END_VAR CASE x OF GC: r := 1; END_CASE; END_PROGRAM`,
        { globalConstants: { GC: 5 } },
      ),
    ).toEqual([]);
  });
});

describe("F2: all-BOOL variables, subranges and integer computed expressions", () => {
  it("refuses all-BOOL variables and a BOOL function result", () => {
    expect(
      errors(`FUNCTION FB2 : BOOL
FB2 := TRUE;
END_FUNCTION
PROGRAM P VAR b1, b2 : BOOL; r : BOOL; END_VAR
r := ADD(b1, b2);
r := ADD(b1, FB2());
END_PROGRAM`),
    ).toEqual([
      "Argument 'IN1' of 'ADD' expects ANY_NUM, got BOOL; arithmetic on BOOL is not allowed",
      "Argument 'IN1' of 'ADD' expects ANY_NUM, got BOOL; arithmetic on BOOL is not allowed",
    ]);
  });

  it("refuses a subrange variable beside BOOL", () => {
    expect(
      errors(`TYPE SI : INT(0..10); END_TYPE
PROGRAM P VAR b : BOOL; r : BOOL; si : SI; END_VAR
r := ADD(b, si);
END_PROGRAM`),
    ).toContain(
      "Argument 'IN1' of 'ADD' expects ANY_NUM, got BOOL; arithmetic on BOOL is not allowed",
    );
  });

  it("refuses a signed literal and accepts a parenthesized one", () => {
    expect(
      errors(`PROGRAM P VAR b : BOOL; r : BOOL; END_VAR
r := ADD(b, -5);
r := ADD(b, -INT#5);
END_PROGRAM`),
    ).toHaveLength(2);
    expect(
      errors(`PROGRAM P VAR b : BOOL; r : BOOL; END_VAR
r := ADD(b, (5));
END_PROGRAM`),
    ).toEqual([]);
  });

  it("refuses a function result of an alias type", () => {
    expect(
      errors(`TYPE MI : INT; END_TYPE
FUNCTION F : MI
F := 5;
END_FUNCTION
PROGRAM P VAR b : BOOL; r : BOOL; END_VAR
r := ADD(b, F());
END_PROGRAM`),
    ).toContain(
      "Argument 'IN1' of 'ADD' expects ANY_NUM, got BOOL; arithmetic on BOOL is not allowed",
    );
  });

  it("accepts an integer constant expression", () => {
    expect(
      errors(`PROGRAM P VAR b : BOOL; r : BOOL; END_VAR
r := ADD(b, 1 + 2);
r := ADD(b, INT#1 + INT#2);
END_PROGRAM`),
    ).toEqual([]);
  });
});

describe("F1/F2: reference targets and pointer arithmetic in selections", () => {
  it("accepts a REFERENCE TO a pointer beside the pointer, and pointer offsets", () => {
    expect(
      errors(
        `PROGRAM P
VAR k : INT; b : BOOL := TRUE; p : POINTER TO INT; r : REFERENCE TO POINTER TO INT; o : POINTER TO INT; END_VAR
p := ADR(k); r REF= p; o := SEL(b, r, p);
END_PROGRAM`,
        { features: ["+reference_to", "+ref_assign"] },
      ),
    ).toEqual([]);
    expect(
      errors(`PROGRAM P
VAR k : INT; b : BOOL := TRUE; p1 : POINTER TO INT; o : POINTER TO INT; END_VAR
p1 := ADR(k); o := SEL(b, p1, p1 + 2);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("accepts a reference to a number beside another number", () => {
    expect(
      errors(
        `PROGRAM P
VAR k : INT; d : DINT; b : BOOL := TRUE; r : REFERENCE TO INT; o : DINT; END_VAR
r REF= k; o := SEL(b, r, d);
END_PROGRAM`,
        { features: ["+reference_to", "+ref_assign"] },
      ),
    ).toEqual([]);
  });

  it("accepts same-C++ temporal pointer spellings", () => {
    expect(
      errors(`PROGRAM P
VAR b : BOOL := TRUE; p1 : POINTER TO TOD; p2 : POINTER TO TIME_OF_DAY; o : POINTER TO TOD; END_VAR
o := SEL(b, p1, p2);
END_PROGRAM`),
    ).toEqual([]);
  });
});
