// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 8: a function or method REF_TO output binds by C++ reference, so it
 * is captured only into a REF_TO of its exact type (a base FB's REF_TO fails
 * g++). A function block output is copied after the call, so a base FB's
 * REF_TO takes it, as an assignment does. A derived FB's REF_TO takes neither.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const FBS = `FUNCTION_BLOCK FBase
VAR_OUTPUT v : DINT; END_VAR
v := 42;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBase
METHOD M : INT
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
o := p;
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FO : INT
VAR_INPUT p : REF_TO FDer; END_VAR
VAR_OUTPUT o : REF_TO FDer; END_VAR
o := p;
FO := 1;
END_FUNCTION
FUNCTION FOB : INT
VAR_INPUT p : REF_TO FBase; END_VAR
VAR_OUTPUT o : REF_TO FBase; END_VAR
o := p;
FOB := 1;
END_FUNCTION
FUNCTION_BLOCK FBO
VAR_INPUT p : REF_TO FBase; END_VAR
VAR_OUTPUT o : REF_TO FBase; END_VAR
o := p;
END_FUNCTION_BLOCK
`;

const errors = (body: string): string[] =>
  compile(
    `${FBS}PROGRAM MAIN
VAR d : FDer; rd : REF_TO FDer; rb : REF_TO FBase; n : INT; u : FBO; END_VAR
${body}
END_PROGRAM`,
  ).errors.map((e) => e.message);

const FN_TEXT =
  "a function or method's REF_TO output can only be captured into a REF_TO of its declared type";

describe("S20-8: REF_TO outputs into a base or derived FB's REF_TO", () => {
  it("refuses a function's derived output into a base REF_TO", () => {
    expect(errors("n := FO(p := REF(d), o => rb);")).toEqual([
      `Cannot assign REF_TO FDer to REF_TO FBase: ${FN_TEXT}`,
    ]);
  });

  it("refuses a method's derived output into a base REF_TO", () => {
    expect(errors("n := d.M(p := REF(d), o => rb);")).toEqual([
      `Cannot assign REF_TO FDer to REF_TO FBase: ${FN_TEXT}`,
    ]);
  });

  it("refuses a function's base output into a derived REF_TO", () => {
    expect(errors("n := FOB(p := REF(d), o => rd);")).toEqual([
      `Cannot assign REF_TO FBase to REF_TO FDer: ${FN_TEXT}`,
    ]);
  });

  it("accepts a function's output into a REF_TO of its type", () => {
    expect(errors("n := FO(p := REF(d), o => rd);")).toEqual([]);
  });

  it("refuses an FB's base output into a derived REF_TO", () => {
    expect(errors("u(p := REF(d), o => rd);")).toEqual([
      "Cannot assign REF_TO FBase to REF_TO FDer: a function block's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
  });
});
