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

  it("says nothing for a value of two enumerations, which its target settles", () => {
    const r = run(`TYPE TF : (E2, F1); END_TYPE
PROGRAM Main
VAR v1 : TE := TE#E2; e2 : TE; b : BOOL; END_VAR
b := v1 = E2;
END_PROGRAM`);
    expect(r).toEqual({ errors: [], warnings: [] });
  });
});
