// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** required_function_inputs and constant_bit_access, on and off; located constants; CHAR constants in an enumeration. */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;
const iec3: Options = { dialect: "iec-3" };
const messages = (source: string, options: Options = {}) => {
  const { errors, warnings } = compile(source, options);
  return {
    errors: errors.map((e) => e.message),
    warnings: warnings.map((w) => w.message),
  };
};

const F = `FUNCTION F : INT VAR_INPUT a, b : INT; c : INT := 3; END_VAR F := a + b + c; END_FUNCTION
FUNCTION_BLOCK FB METHOD PUBLIC M : INT VAR_INPUT a, b : INT; END_VAR M := a + b; END_METHOD END_FUNCTION_BLOCK
`;
const call = (value: string) =>
  `${F}PROGRAM Main VAR i : INT; f1 : FB; END_VAR i := ${value}; END_PROGRAM`;

describe("an input left out of a call", () => {
  const refused = [
    expect.stringMatching(/^'F' is missing required input: b$/i),
  ];

  it("is an error in the default and the TwinCAT set", () => {
    for (const options of [{}, TWINCAT_PROFILE]) {
      expect(messages(call("F(a := 1)"), options).errors).toEqual(refused);
    }
  });

  it("is taken under iec-3, but not in a call without arguments", () => {
    expect(messages(call("F()"), iec3).errors).toEqual([
      expect.stringMatching(/^'F' is missing required inputs: a, b$/i),
    ]);
    expect(messages(call("F(a := 1)"), iec3)).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it("is a warning in the default set without the feature, as for a METHOD", () => {
    const left =
      "is called without its input 'b', which has the default value of the type";
    const options = { features: ["-required_function_inputs"] };
    expect(messages(call("F(a := 1)"), options)).toEqual({
      errors: [],
      warnings: [`'F' ${left}`],
    });
    expect(messages(call("f1.M(a := 1)"))).toEqual({
      errors: [],
      warnings: [`'M' ${left}`],
    });
  });

  it("is an error in a list without names in every set", () => {
    for (const options of [{}, iec3, TWINCAT_PROFILE]) {
      expect(messages(call("F(1)"), options).errors).toEqual(refused);
    }
  });

  it("gives no message for an input with an initial value", () => {
    for (const options of [{}, TWINCAT_PROFILE]) {
      expect(messages(call("F(a := 1, b := 2)"), options)).toEqual({
        errors: [],
        warnings: [],
      });
    }
  });
});

describe("a bit selected by a constant", () => {
  const source = `VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
PROGRAM Main VAR w : WORD; b : BOOL; END_VAR b := w.K; END_PROGRAM`;

  it("is taken in the default and the TwinCAT set", () => {
    expect(messages(source).errors).toEqual([]);
    expect(messages(source, TWINCAT_PROFILE).errors).toEqual([]);
  });

  it("is refused without the feature", () => {
    const refused = [
      "A bit selected by the constant 'K' needs the feature constant_bit_access; write the number of the bit",
    ];
    expect(messages(source, iec3).errors).toEqual(refused);
    expect(
      messages(source, { features: ["-constant_bit_access"] }).errors,
    ).toEqual(refused);
  });
});

it.each([
  [
    "%IX0.9 : BOOL := TRUE",
    "Bit index 9 out of range (0-7) in address '%IX0.9'",
  ],
  ["%MW0 : BOOL := TRUE", "Type 'BOOL' is not compatible with address size W"],
])("checks the address of a located constant: %s", (declaration, message) => {
  const { errors } = messages(
    `PROGRAM Main VAR CONSTANT c AT ${declaration}; END_VAR END_PROGRAM`,
  );
  expect(errors).toEqual([expect.stringContaining(message)]);
});

it("takes a CHAR constant as the value of an enumeration of CHAR", () => {
  const source = (
    type: string,
  ) => `VAR_GLOBAL CONSTANT K : ${type}; L : CHAR := K; END_VAR
TYPE E : CHAR (A := K, B := L); END_TYPE PROGRAM Main VAR e1 : E; END_VAR e1 := A; END_PROGRAM`;
  const ok = compile(source("CHAR := 'x'"));
  expect(ok.errors).toEqual([]);
  expect(messages(source("REAL := 1.5")).errors.join()).toContain(
    "The value of 'A' in enumeration 'E' must be an integer",
  );
});
