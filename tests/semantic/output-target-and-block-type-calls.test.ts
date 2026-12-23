// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Calls g++ refused: an output captured in something that is no variable, and
 * a FUNCTION_BLOCK's type called as if it were an instance.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const errors = (statement: string): string[] =>
  compile(`FUNCTION F1 : INT
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := x;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
METHOD M : INT
VAR_OUTPUT o : INT; END_VAR
END_METHOD
q := x;
END_FUNCTION_BLOCK
FUNCTION Same : INT
END_FUNCTION
PROGRAM Main
VAR f : FB; a : INT; v : ARRAY[0..1] OF INT; p : POINTER TO INT; ok : BOOL; END_VAR
${statement}
END_PROGRAM
`).errors.map((e) => e.message);

describe("the target of an output", () => {
  it.each(["(1 + 2)", "5", "a + a", "-a", "F1(x := 1)", "f.M()"])(
    "is no %s",
    (value) => {
      const refused = (name: string): string[] => [
        `'${name}' output must be bound to a variable`,
      ];
      expect(errors(`F1(x := 1, o => ${value});`)).toEqual(refused("o"));
      expect(errors(`f(x := 1, q => ${value});`)).toEqual(refused("q"));
      expect(errors(`f.M(o => ${value});`)).toEqual(refused("o"));
    },
  );

  it.each(["a", "(a)", "v[1]", "p^", "f.x"])("may be %s", (value) => {
    expect(errors(`F1(x := 1, o => ${value});`)).toEqual([]);
  });

  it("reports ENO once", () => {
    expect(errors("F1(EN := TRUE, x := 1, ENO => TRUE);")).toEqual([
      "'ENO' output must be bound to a variable",
    ]);
  });
});

it.each(["a := FB();", "FB(x := 1);", "IF FB() THEN a := 1; END_IF"])(
  "refuses %s, a call of a FUNCTION_BLOCK's type",
  (statement) => {
    expect(errors(statement)).toEqual([
      "Cannot call 'FB': it is a FUNCTION_BLOCK type, not a function or function block instance",
    ]);
  },
);

it("still calls a FUNCTION and an instance", () => {
  expect(errors("a := Same(); f(x := 1); a := f.q;")).toEqual([]);
});
