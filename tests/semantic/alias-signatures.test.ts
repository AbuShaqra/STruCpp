// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An alias and its type in METHOD signatures: one type with the feature
 * differing_signatures, two without it.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const errorsOf = (source: string, features: string[] = []): string[] =>
  compile(source, {
    dialect: "iec-3",
    features,
    headerFileName: "generated.hpp",
  }).errors.map((e) => e.message);

const provided = `TYPE HR : DINT; END_TYPE
INTERFACE I1
METHOD M : HR
VAR_INPUT a : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I1
METHOD PUBLIC M : DINT
VAR_INPUT a : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FA; END_VAR
f();
END_PROGRAM
`;

const redeclared = `TYPE AI : INT; END_TYPE
FUNCTION_BLOCK BA
METHOD PUBLIC M : INT
VAR_INPUT a : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS BA
METHOD PUBLIC OVERRIDE M : INT
VAR_INPUT a : AI; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`;

describe("an alias and its type in signatures", () => {
  it("is another type under iec-3", () => {
    expect(errorsOf(provided)).toEqual([
      "Method 'M' of FUNCTION_BLOCK 'FA' does not match interface 'I1': it returns DINT, the interface HR",
    ]);
    expect(errorsOf(redeclared)).toEqual([
      "Method 'M' in 'FB' has different signature than parent method in 'BA'. Expected: (INT) : INT, got: (AI) : INT.",
    ]);
  });

  it("is one type with differing_signatures", () => {
    expect(errorsOf(provided, ["+differing_signatures"])).toEqual([]);
    expect(errorsOf(redeclared, ["+differing_signatures"])).toEqual([]);
  });
});
