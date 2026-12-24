// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Diagnostics for forms that built and ran with a wrong value (or a fault):
 * - ADR of an interface variable into a POINTER TO (the pointer is read as
 *   the implementing instance), REF of one into a REF_TO, REF= of one;
 * - a call through, or a binding of, a CONSTANT instance's interface
 *   PROPERTY that returns a member of the instance;
 * - an undefined enumeration value `E#X` / `E.X`;
 * - MEMCPY into a FUNCTION_BLOCK instance from another type;
 * and the forms next to them that stay accepted.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const MODES: Array<[string, Record<string, unknown>]> = [
  ["default", {}],
  ["--strict", { strict: true }],
];

const errorsOf = (
  src: string,
  options: Record<string, unknown> = {},
): string[] =>
  compile(src, { headerFileName: "g.hpp", ...options }).errors.map(
    (e) => e.message,
  );
const warningsOf = (
  src: string,
  options: Record<string, unknown> = {},
): string[] =>
  compile(src, { headerFileName: "g.hpp", ...options }).warnings.map(
    (e) => e.message,
  );

const ITF = `INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
METHOD M : INT
M := 7;
END_METHOD
END_FUNCTION_BLOCK
TYPE SP : STRUCT p : POINTER TO I; i : I; END_STRUCT END_TYPE
FUNCTION G : INT
VAR_INPUT p : POINTER TO I; END_VAR
G := p^.M();
END_FUNCTION
`;

const program = (vars: string, body: string): string =>
  `${ITF}PROGRAM Main
VAR fx : FX; gi : I; pgi : POINTER TO I; rgi : REFERENCE TO I; rr : REF_TO I; r : INT;
  s : SP; ag : ARRAY[1..2] OF I; lw : LWORD; ${vars} END_VAR
${body}
END_PROGRAM
`;

const ADR_MESSAGE =
  "POINTER TO I points at a variable of INTERFACE I, not at a FX: store the block in such a variable and take its ADR";

describe("ADR / REF of an interface variable", () => {
  it.each([
    ["a plain store", "pgi := ADR(gi);"],
    ["a STRUCT field pointer", "s.p := ADR(gi);"],
    ["a STRUCT field's interface", "pgi := ADR(s.i);"],
    ["an array element", "pgi := ADR(ag[1]);"],
    ["an argument", "r := G(ADR(gi));"],
    ["a named argument", "r := G(p := ADR(gi));"],
    ["in parentheses", "pgi := (ADR(gi));"],
  ])(
    "ADR into a POINTER TO the INTERFACE, a block's refused: %s",
    (_, body) => {
      for (const [, options] of MODES) {
        expect(errorsOf(program("", body), options)).toEqual([]);
        expect(
          errorsOf(
            program("", body.replace(/ADR\([^)]*\)/, "ADR(fx)")),
            options,
          ),
        ).toEqual([ADR_MESSAGE]);
      }
    },
  );

  it("refuses ADR of a block as initial value, local and global", () => {
    expect(errorsOf(program("pl : POINTER TO I := ADR(fx);", ""))).toEqual([
      ADR_MESSAGE,
    ]);
    expect(
      errorsOf(`${ITF}VAR_GLOBAL gg : FX; pg : POINTER TO I := ADR(gg); END_VAR
PROGRAM Main
VAR_EXTERNAL pg : POINTER TO I; END_VAR
VAR r : INT; END_VAR
r := 1;
END_PROGRAM
`),
    ).toEqual([ADR_MESSAGE]);
  });

  it("refuses REF of an interface variable into a REF_TO (it failed g++)", () => {
    expect(errorsOf(program("", "rr := REF(gi);"))).toEqual([
      "REF of a variable of interface I cannot give a REF_TO: take REF of the FUNCTION_BLOCK instance, or use the interface variable itself",
    ]);
  });

  it("binds a REFERENCE TO to the interface variable, a REF_TO only to an instance", () => {
    const src = program("", "gi := fx; rgi REF= gi; r := rgi.M();");
    for (const [, options] of MODES) {
      expect(errorsOf(src, options)).toEqual([]);
      expect(errorsOf(program("", "rgi REF= fx;"), options)).toEqual([
        "REFERENCE TO I refers to a variable of INTERFACE I, not to a FX: store the block in such a variable first",
      ]);
      expect(errorsOf(program("", "rr REF= gi;"), options)).toEqual([
        "REF= of a variable of interface I cannot give a REF_TO: bind the FUNCTION_BLOCK instance, or use the interface variable itself",
      ]);
    }
    expect(warningsOf(src)).toEqual([]);
  });

  it("refuses ADR of a block into a POINTER TO an alias of the interface, a parameter too", () => {
    const src = `${ITF}TYPE IA : I; END_TYPE
FUNCTION GA : INT VAR_INPUT p : POINTER TO IA; END_VAR GA := 1; END_FUNCTION
PROGRAM Main
VAR gi : IA; fx : FX; pa : POINTER TO IA; r : INT; END_VAR
pa := ADR(gi);
r := GA(ADR(gi));
pa := ADR(fx);
r := GA(ADR(fx));
END_PROGRAM
`;
    expect(errorsOf(src)).toEqual([ADR_MESSAGE, ADR_MESSAGE]);
  });

  it("keeps ADR of an interface variable into a POINTER TO BYTE or DWORD, a parameter too", () => {
    for (const [, options] of MODES) {
      const src = `${ITF}FUNCTION GB : INT VAR_INPUT p : POINTER TO BYTE; END_VAR GB := 1; END_FUNCTION
PROGRAM Main
VAR gi : I; pb : POINTER TO BYTE; pd : POINTER TO DWORD; r : INT; END_VAR
pb := ADR(gi);
pd := ADR(gi);
r := GB(ADR(gi));
END_PROGRAM
`;
      expect(errorsOf(src, options)).toEqual([]);
    }
  });

  it("keeps a pointer or reference at the variable, ADR into an integer and MEMCPY of the slot", () => {
    for (const [, options] of MODES) {
      const src = program(
        "gi2 : I; u : ULINT;",
        `gi := fx; pgi := ADR(gi); r := pgi^.M(); rgi REF= gi; r := rgi.M();
 lw := ADR(gi); u := MEMCPY(ADR(gi2), ADR(gi), SIZEOF(gi));`,
      );
      expect(errorsOf(src, options)).toEqual([]);
    }
  });
});

describe("a CONSTANT instance's interface PROPERTY", () => {
  const src = (body: string): string => `INTERFACE IC
METHOD Bump : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FC IMPLEMENTS IC
VAR n : INT; END_VAR
METHOD Bump : INT
n := n + 1; Bump := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR_INPUT k : INT; END_VAR
VAR c : FC; END_VAR
VAR_EXTERNAL ge : FC; END_VAR
PROPERTY PI : IC
GET
PI := c;
END_GET
END_PROPERTY
PROPERTY PE : IC
GET
PE := ge;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION G : INT VAR_INPUT i : IC; END_VAR G := 1; END_FUNCTION
VAR_GLOBAL ge : FC; END_VAR
PROGRAM Main
VAR CONSTANT ch : FH := (k := 1); END_VAR
VAR h : FH; i : IC; r : INT; b : BOOL; END_VAR
${body}
END_PROGRAM
`;
  const message =
    "The CONSTANT instance 'ch' cannot give its PROPERTY PI of interface IC: it refers to a member of the instance, which a method called through it could change";

  it.each([
    ["a method call through it", "r := ch.PI.Bump();"],
    ["a binding to an interface variable", "i := ch.PI;"],
    ["an interface argument", "r := G(ch.PI);"],
  ])("refuses %s in every mode", (_, body) => {
    for (const [, options] of MODES) {
      expect(errorsOf(src(body), options)).toEqual([message]);
    }
  });

  it("keeps a comparison, a non-CONSTANT instance and a getter returning an external", () => {
    for (const [, options] of MODES) {
      expect(
        errorsOf(
          src(
            "b := ch.PI <> 0; r := h.PI.Bump(); i := h.PI; r := ch.PE.Bump();",
          ),
          options,
        ),
      ).toEqual([]);
    }
  });
});

describe("an undefined enumeration value", () => {
  it("refuses E#X and E.X in a body and an initial value (they failed g++)", () => {
    expect(
      errorsOf(`TYPE E_Mode : (IDLE, RUN); END_TYPE
PROGRAM Main
VAR e : E_Mode := E_Mode#IDLEX; b : BOOL; END_VAR
e := E_Mode#RUNX;
e := E_Mode.STOPX;
b := e = E_Mode#IDLE;
END_PROGRAM
`),
    ).toEqual([
      "'IDLEX' is not a value of enumeration E_MODE",
      "'RUNX' is not a value of enumeration E_MODE",
      "'STOPX' is not a value of enumeration E_MODE",
    ]);
  });
});

describe("MEMCPY into a FUNCTION_BLOCK instance", () => {
  const src = (
    body: string,
  ): string => `TYPE ST : STRUCT q : POINTER TO INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB_A
VAR_OUTPUT p : POINTER TO INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B
VAR_OUTPUT p : POINTER TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR fa, fb : FB_A; fz : FB_B; pf : POINTER TO FB_A; s : ST; u : ULINT; a, b : INT;
  buf : ARRAY[0..15] OF BYTE; END_VAR
${body}
END_PROGRAM
`;
  const into =
    "MEMCPY into an instance of FUNCTION_BLOCK 'FB_A' overwrites its hidden dispatch data as if it were its members and breaks the instance; copy its members instead";

  it("warns by default, refuses under --strict: from memory or another FB type", () => {
    const body =
      "pf := ADR(fa); u := MEMCPY(pf, ADR(s), SIZEOF(s)); u := MEMCPY(ADR(fa), ADR(fz), SIZEOF(fz));";
    expect(errorsOf(src(body))).toEqual([]);
    expect(warningsOf(src(body))).toEqual([into, into]);
    expect(errorsOf(src(body), { strict: true })).toEqual([into, into]);
  });

  it("keeps a copy over an instance of the same type, reading an instance's bytes and plain memory", () => {
    for (const [, options] of MODES) {
      const body =
        "u := MEMCPY(ADR(fb), ADR(fa), SIZEOF(fa)); u := MEMCPY(ADR(buf), ADR(fa), 4); u := MEMCPY(ADR(s), ADR(fa), SIZEOF(s)); u := MEMCPY(ADR(a), ADR(b), SIZEOF(b));";
      expect(errorsOf(src(body), options)).toEqual([]);
      expect(warningsOf(src(body), options)).toEqual([]);
    }
  });
});

describe("a pointer read through a dereferenced STRUCT pointer (pinned)", () => {
  it("warns for `r := ps^.p` as for `r := s.p` by default, refuses both under --strict", () => {
    const src = `TYPE ST : STRUCT p : POINTER TO INT; END_STRUCT END_TYPE
PROGRAM Main
VAR s : ST; ps : POINTER TO ST; r : INT; END_VAR
r := s.p;
r := ps^.p;
END_PROGRAM
`;
    const message =
      "A POINTER TO value gives a 64-bit address, which INT cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT";
    expect(errorsOf(src)).toEqual([]);
    expect(warningsOf(src)).toEqual([message, message]);
    expect(errorsOf(src, { strict: true })).toEqual([message, message]);
  });
});
