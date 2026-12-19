// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 159: AND_THEN and OR_ELSE are TwinCAT/CODESYS short-circuit BOOL
 * operators: parser, type checker and codegen.
 */
import { describe, it, expect } from "vitest";
import { compile, parse } from "../../src/index.js";

const source = (body: string): string => `FUNCTION Inc : BOOL
VAR_IN_OUT n : DINT; END_VAR
n := n + 1;
Inc := TRUE;
END_FUNCTION
PROGRAM Main
VAR n : DINT; r : BOOL; x : INT; b : BOOL; i : INT; END_VAR
${body}
END_PROGRAM`;

const errorsOf = (body: string): string[] =>
  compile(source(body), { headerFileName: "generated.hpp" }).errors.map(
    (e) => e.message,
  );

describe("S21 item 159: AND_THEN and OR_ELSE short-circuit operators", () => {
  it("parses and emits C++ short-circuit operators", () => {
    const body = `r := FALSE AND_THEN Inc(n);
r := TRUE OR_ELSE Inc(n);
r := TRUE AND_THEN Inc(n);
r := FALSE OR_ELSE Inc(n);
r := FALSE AND_THEN TRUE OR_ELSE TRUE;`;
    expect(parse(source(body)).errors).toEqual([]);
    const r = compile(source(body), { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain(
      "R = (static_cast<bool>(false)) && (static_cast<bool>(INC(N)));",
    );
    expect(r.cppCode).toContain(
      "R = (static_cast<bool>(true)) || (static_cast<bool>(INC(N)));",
    );
    expect(r.cppCode).toMatch(
      /R = \(static_cast<bool>\(\(static_cast<bool>\(false\)\) && \(static_cast<bool>\(true\)\)\)\) \|\| \(static_cast<bool>\(true\)\);/,
    );
  });

  it("requires BOOL operands and returns BOOL", () => {
    expect(errorsOf("r := b AND_THEN (i > 0);")).toEqual([]);
    expect(errorsOf("r := NOT b OR_ELSE FALSE;")).toEqual([]);
    expect(errorsOf("x := 1 AND_THEN TRUE;")).toEqual([
      "Operator 'AND_THEN' requires BOOL operands, got INT and BOOL",
    ]);
    expect(errorsOf("x := TRUE OR_ELSE 1;")).toEqual([
      "Operator 'OR_ELSE' requires BOOL operands, got BOOL and INT",
    ]);
    expect(errorsOf("x := 1 OR_ELSE 2;")).toEqual([
      "Operator 'OR_ELSE' requires BOOL operands, got INT and INT",
    ]);
    const alias = compile(
      `TYPE TB : BOOL; END_TYPE
FUNCTION G : BOOL
VAR_INPUT b : TB; END_VAR
G := b AND_THEN FALSE;
END_FUNCTION
PROGRAM Main VAR r : BOOL; END_VAR
r := G(TRUE);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(alias.errors.map((e) => e.message)).toEqual([]);
  });

  it("keeps AND_THEN and OR_ELSE usable as contextual names", () => {
    const r = compile(
      `FUNCTION AND_THEN : BOOL
VAR_INPUT a : BOOL; END_VAR
AND_THEN := NOT a;
END_FUNCTION
TYPE E : (AND_THEN, OR_ELSE); END_TYPE
PROGRAM OR_ELSE
VAR AND_THEN : BOOL; a, b : BOOL; e : E; END_VAR
AND_THEN := a AND_THEN b;
a := AND_THEN(a);
e := OR_ELSE;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("Program_OR_ELSE::Program_OR_ELSE()");
    expect(r.cppCode).toContain("A = ::strucpp::AND_THEN(A);");
    expect(errorsOf("r := AND_THEN;")).toEqual([
      "Undeclared variable 'AND_THEN'",
    ]);
    expect(errorsOf("r := AND_THEN(TRUE, FALSE);")).toEqual([
      "Undeclared function 'AND_THEN'",
    ]);
    expect(
      compile(
        `TYPE E : (AND_THEN, OR_ELSE); END_TYPE
PROGRAM Main VAR e : E; x : INT; END_VAR
e := OR_ELSE;
CASE e OF
  OR_ELSE: x := 1;
  AND_THEN: x := 2;
ELSE x := 3;
END_CASE;
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      ).errors.map((e) => e.message),
    ).toEqual([]);
    expect(
      compile(
        `PROGRAM Main
VAR CONSTANT AND_THEN : INT := 10; END_VAR
VAR s : STRING(AND_THEN); t : STRING[OR_ELSE]; END_VAR
VAR CONSTANT OR_ELSE : INT := 10; END_VAR
s := 'a'; t := 'b';
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      ).errors.map((e) => e.message),
    ).toEqual([]);
    expect(
      compile(
        `TYPE OR_ELSE : INT; END_TYPE
TYPE E : (A, B) OR_ELSE; END_TYPE
PROGRAM Main VAR e : E; END_VAR e := A; END_PROGRAM`,
        { headerFileName: "generated.hpp", features: ["+postfix_enum_base"] },
      ).errors.map((e) => e.message),
    ).toEqual([]);
  });
});