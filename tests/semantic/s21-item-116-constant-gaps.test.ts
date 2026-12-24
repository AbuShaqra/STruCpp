// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 116: constant gaps g++ catches first: a PROGRAM call writing a
 * VAR_INPUT CONSTANT, REF= rebinding a constant instance's VAR_INPUT CONSTANT
 * reference, and a member reached through an interface.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const errors = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

const PROGRAM = `PROGRAM Prg
VAR_INPUT CONSTANT ic : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ic;
END_PROGRAM
`;

describe("S21 item 116: constant gaps", () => {
  it("refuses a PROGRAM call writing a VAR_INPUT CONSTANT", () => {
    expect(
      errors(`${PROGRAM}
PROGRAM MAIN
VAR pr : Prg; END_VAR
pr(ic := 11);
END_PROGRAM
`),
    ).toEqual(["Cannot assign to CONSTANT variable 'pr.ic'"]);
    expect(
      errors(`${PROGRAM}
PROGRAM MAIN
VAR pr : Prg; END_VAR
pr(11);
END_PROGRAM
`),
    ).toEqual(["Cannot assign to CONSTANT variable 'pr.ic'"]);
    expect(
      errors(`${PROGRAM}
PROGRAM MAIN
VAR pr : Prg; END_VAR
pr();
END_PROGRAM
`),
    ).toEqual([]);
    const open = `PROGRAM Prg
VAR_INPUT ic : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ic;
END_PROGRAM
PROGRAM MAIN
VAR pr : Prg; END_VAR
pr(ic := 11);
END_PROGRAM
`;
    expect(errors(open)).toEqual([]);
    const receivers = `${PROGRAM}PROGRAM Holder
VAR pr : Prg; END_VAR
END_PROGRAM
`;
    expect(
      errors(`${receivers}PROGRAM MAIN
VAR h : Holder; END_VAR
h.pr(ic := 11);
END_PROGRAM
`),
    ).toEqual(["Cannot assign to CONSTANT variable 'h.pr.ic'"]);
    expect(
      errors(`${PROGRAM}PROGRAM MAIN
VAR arr : ARRAY[0..1] OF Prg; END_VAR
arr[0](ic := 11);
END_PROGRAM
`),
    ).toEqual(["Cannot assign to CONSTANT variable 'arr[..].ic'"]);
    expect(
      errors(`${PROGRAM}PROGRAM MAIN
VAR pr : Prg; r : REFERENCE TO Prg; END_VAR
r REF= pr;
r(ic := 11);
END_PROGRAM
`),
    ).toEqual(["Cannot assign to CONSTANT variable 'r.ic'"]);
  });

  it("refuses a direct PROGRAM call writing a VAR_INPUT CONSTANT", () => {
    const options = { features: ["+program_methods"] };
    const constant = `${PROGRAM}
PROGRAM MAIN
Prg(ic := 11);
END_PROGRAM
`;
    expect(errors(constant, options)).toEqual([
      "Cannot assign to CONSTANT variable 'Prg.ic'",
    ]);
    expect(
      errors(
        `${PROGRAM}
PROGRAM MAIN
Prg(11);
END_PROGRAM
`,
        options,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'Prg.ic'"]);
    const open = `PROGRAM Prg
VAR_INPUT ic : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ic;
END_PROGRAM
PROGRAM MAIN
Prg(ic := 11);
END_PROGRAM
`;
    expect(errors(open, options)).toEqual([]);
  });

  it("refuses REF= rebinding a constant instance's VAR_INPUT CONSTANT reference", () => {
    const fb = `FUNCTION_BLOCK K
VAR_INPUT CONSTANT rk : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
`;
    expect(
      errors(`${fb}VAR_GLOBAL CONSTANT kh : K; END_VAR
PROGRAM MAIN
VAR y : INT; END_VAR
kh.rk REF= y;
END_PROGRAM
`),
    ).toEqual([
      "REF= cannot rebind 'kh.rk': the reference is part of a constant",
    ]);
    expect(
      errors(`${fb}PROGRAM MAIN
VAR kh : K; y : INT; END_VAR
kh.rk REF= y;
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("refuses an implementation member reached through an interface", () => {
    const source = `INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK C IMPLEMENTS I
VAR CONSTANT kf : INT := 1; END_VAR
METHOD M : INT
M := kf;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR itf : I; c : C; p : POINTER TO INT; END_VAR
itf := c;
itf.kf := 1;
p := ADR(itf.kf);
END_PROGRAM
`;
    expect(errors(source)).toEqual([
      "Interface 'I' has no member 'kf'",
      "Interface 'I' has no member 'kf'",
    ]);
    expect(
      errors(`INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK C IMPLEMENTS I
METHOD M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR itf : I; c : C; n : INT; END_VAR
itf := c;
n := itf.M();
END_PROGRAM
`),
    ).toEqual([]);
    // A declared METHOD is no value, as on an FB
    expect(
      errors(`INTERFACE IMy
METHOD M : INT
END_METHOD
END_INTERFACE
PROGRAM MAIN
VAR itfVar : IMy; n : INT; END_VAR
n := itfVar.M;
END_PROGRAM
`),
    ).toEqual([
      "'M' is a METHOD of 'IMy', not a variable: call it with 'M(...)'",
    ]);
  });
});
