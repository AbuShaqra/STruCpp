// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 25: a bare name that is both a variable of the POU and a value of
 * an enumeration means the variable in a statement and the enumerator in an
 * initial value (the variable there too when it is of another type). Either
 * is a warning, an error under iec-3 and --strict; a qualified `TE#E2` or a
 * name with one meaning never is.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const TYPES = "TYPE TE : (E0, E1, E2); END_TYPE\n";

const run = (
  source: string,
  mode: "default" | "strict" | "iec3" = "default",
): { errors: string[]; warnings: string[] } => {
  const r = compile(
    TYPES + source,
    mode === "strict"
      ? { strict: true }
      : mode === "iec3"
        ? { dialect: "iec-3" }
        : {},
  );
  const fmt = (e: { line: number; column: number; message: string }) =>
    `${e.line}:${e.column}: ${e.message}`;
  return { errors: r.errors.map(fmt), warnings: r.warnings.map(fmt) };
};

const IN_BODY =
  "'E2' names both the variable 'e2' and the enumerator TE#E2; it means the variable here — write TE#E2 for the enumerator, or rename the variable";
const IN_INIT =
  "'E2' names both the variable 'e2' and the enumerator TE#E2; in an initial value it means the enumerator — write TE#E2 to say so, or rename the variable";

const PROGRAM_BODY = `PROGRAM Main
VAR v1 : TE := TE#E2; e2 : TE := TE#E1; b : BOOL; END_VAR
b := v1 = E2;
END_PROGRAM`;

const FUNCTION_INIT = `FUNCTION F : DINT
VAR v1 : TE := E2; e2 : TE := TE#E1; END_VAR
F := 1;
END_FUNCTION`;

describe("S20 item 25: a name that is both a variable and an enumerator", () => {
  it("warns on a statement's bare name: the variable", () => {
    expect(run(PROGRAM_BODY)).toEqual({
      errors: [],
      warnings: [`4:11: ${IN_BODY}`],
    });
  });

  it("warns on an initial value's bare name: the enumerator", () => {
    expect(run(FUNCTION_INIT)).toEqual({
      errors: [],
      warnings: [`3:16: ${IN_INIT}`],
    });
  });

  it.each(["strict", "iec3"] as const)("is an error under %s", (mode) => {
    expect(run(PROGRAM_BODY, mode).errors).toEqual([`4:11: ${IN_BODY}`]);
    expect(run(FUNCTION_INIT, mode).errors).toEqual([`3:16: ${IN_INIT}`]);
  });

  it("matches the name in any case and spells it as written", () => {
    const r = run(`FUNCTION_BLOCK FB
VAR_INPUT Mode : TE; END_VAR
VAR v1 : TE; b : BOOL; END_VAR
METHOD M : BOOL
M := v1 = mode;
END_METHOD
END_FUNCTION_BLOCK
TYPE TM : (MODE, OTHER); END_TYPE`);
    expect(r.warnings).toEqual([
      "6:11: 'mode' names both the variable 'Mode' and the enumerator TM#MODE; it means the variable here — write TM#MODE for the enumerator, or rename the variable",
    ]);
  });

  it("says nothing for a qualified value, a name with one meaning, or a store", () => {
    const r = run(`FUNCTION_BLOCK FB
VAR v1 : TE := TE#E2; e2 : TE := TE.E1; x : TE := E0; p : POINTER TO TE := ADR(e2); END_VAR
VAR_OUTPUT o : TE; END_VAR
v1 := TE#E2;
e2 := E0;
o := TE.E2;
p := ADR(e2);
END_FUNCTION_BLOCK`);
    expect(r).toEqual({ errors: [], warnings: [] });
    expect(run(PROGRAM_BODY.replace("e2 : TE", "v2 : TE"))).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it("reads an initial value naming a variable of another type as the variable", () => {
    const r = run(`TYPE TN : (N, K); END_TYPE
FUNCTION F : INT
VAR n : INT := 3; m : INT := n + 1; END_VAR
F := m;
END_FUNCTION`);
    expect(r).toEqual({
      errors: [],
      warnings: [
        "4:30: 'n' names both the variable 'n' and the enumerator TN#N; it means the variable here — write TN#N for the enumerator, or rename the variable",
      ],
    });
  });

  it("reads it as the enumerator for a variable of an alias of the enumeration", () => {
    const r = run(`TYPE TA : TE; END_TYPE
FUNCTION F : DINT
VAR v1 : TE := E2; e2 : TA := TE#E1; END_VAR
F := 1;
END_FUNCTION`);
    expect(r).toEqual({ errors: [], warnings: [`4:16: ${IN_INIT}`] });
  });

  it.each([
    [
      "FUNCTION",
      `FUNCTION F : DINT
VAR e2 : BOOL := TRUE; v1 : TE := E2; END_VAR
F := 1;
END_FUNCTION`,
    ],
    [
      "FUNCTION_BLOCK",
      `FUNCTION_BLOCK FB
VAR e2 : BOOL := TRUE; v1 : TE := E2; END_VAR
END_FUNCTION_BLOCK`,
    ],
    [
      "PROGRAM",
      `PROGRAM Main
VAR e2 : BOOL := TRUE; v1 : TE := E2; END_VAR
END_PROGRAM`,
    ],
    [
      "METHOD",
      `FUNCTION_BLOCK FM
METHOD M : DINT
VAR e2 : BOOL := TRUE; v1 : TE := E2; END_VAR
M := 1;
END_METHOD
END_FUNCTION_BLOCK`,
    ],
  ])(
    "reads a %s initial value of the enumeration's type as the enumerator, beside a variable of another type",
    (_kind, source) => {
      const r = compile(TYPES + source);
      expect(r.errors).toEqual([]);
      expect(r.warnings.map((w) => w.message)).toEqual([IN_INIT]);
      expect(r.cppCode).toMatch(/V1(?: = |\()TE::E2\b/);
      expect(r.cppCode).not.toMatch(/V1(?: = |\()E2\b/);
    },
  );

  it("reads it as the enumerator through an alias, and as the variable inside a larger value", () => {
    const r = run(`TYPE TA : TE; END_TYPE
FUNCTION F : DINT
VAR e2 : BOOL := TRUE; v1 : TA := E2; i : INT := BOOL_TO_INT(e2); END_VAR
F := 1;
END_FUNCTION`);
    expect(r).toEqual({
      errors: [],
      warnings: [
        `4:35: ${IN_INIT}`,
        "4:62: 'e2' names both the variable 'e2' and the enumerator TE#E2; it means the variable here — write TE#E2 for the enumerator, or rename the variable",
      ],
    });
  });

  it("says nothing for a value of two enumerations, which its target settles", () => {
    const r = run(`TYPE TF : (E2, F1); END_TYPE
PROGRAM Main
VAR v1 : TE := TE#E2; e2 : TE; b : BOOL; END_VAR
b := v1 = E2;
END_PROGRAM`);
    expect(r).toEqual({ errors: [], warnings: [] });
  });
});

// Positions inside an initial value that expect the enumeration: an ARRAY
// element, a STRUCT field, an operand of SEL/MUX/MAX/MIN/LIMIT, a TYPE default.
const POSITION_TYPES = `TYPE E : (A, B, C); END_TYPE
TYPE S : STRUCT f : E; g : INT; END_STRUCT END_TYPE
TYPE ST : S := (f := B); END_TYPE
`;
const POSITION_VARS = `VAR b : BOOL := TRUE; c : BOOL := TRUE; x : BOOL := TRUE;
  ae : ARRAY[0..1] OF E := [B, C]; s : S := (f := B); st : ST;
  e1 : E := SEL(x, A, B); e2 : E := MAX(A, B); e3 : E := MIN(C, B);
  e4 : E := MUX(1, A, B); e5 : E := LIMIT(A, B, C); END_VAR`;

describe("S20 item 25: a position of an initial value expecting the enumeration", () => {
  it.each([
    ["FUNCTION", `FUNCTION F : DINT\n${POSITION_VARS}\nF := 1;\nEND_FUNCTION`],
    [
      "FUNCTION_BLOCK",
      `FUNCTION_BLOCK FB\n${POSITION_VARS}\nEND_FUNCTION_BLOCK`,
    ],
    ["PROGRAM", `PROGRAM Main\n${POSITION_VARS}\nEND_PROGRAM`],
    [
      "METHOD",
      `FUNCTION_BLOCK FM\nMETHOD M : DINT\n${POSITION_VARS}\nM := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK`,
    ],
  ])(
    "names the enumerator in a %s, beside variables of another type",
    (_kind, source) => {
      const r = compile(POSITION_TYPES + source);
      expect(r.errors).toEqual([]);
      const warnings = r.warnings.map((w) => w.message);
      expect(warnings).toHaveLength(11);
      for (const w of warnings) expect(w).toContain("it means the enumerator");
      expect(r.cppCode).not.toMatch(/[(,{\s]\s*(?:B|C)\s*[),}]/);
    },
  );

  it("keeps the variable where the position expects another type", () => {
    const r = compile(`TYPE E : (A, B, C); END_TYPE
FUNCTION F : DINT
VAR b : BOOL := TRUE; ab : ARRAY[0..1] OF BOOL := [B, FALSE]; END_VAR
F := 1;
END_FUNCTION`);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "'B' names both the variable 'b' and the enumerator E#B; it means the variable here — write E#B for the enumerator, or rename the variable",
    ]);
  });
});
