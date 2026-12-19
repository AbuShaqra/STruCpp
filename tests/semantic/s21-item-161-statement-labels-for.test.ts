// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 161: TwinCAT statement labels and the permissive
 * `FOR i := a TO j := n DO` form.
 */
import { describe, it, expect } from "vitest";
import { compile, parse } from "../../src/index.js";
import { isILBody } from "../../src/il/il-detector.js";

describe("S21 item 161: statement labels and permissive FOR", () => {
  it("accepts labels before statements and ignores them in code generation", () => {
    const source = `PROGRAM Main
VAR x : INT; END_VAR
start:
x := 1;
again: second:
IF x = 1 THEN
  done:
  x := x + 1;
END_IF;
END_PROGRAM`;
    expect(parse(source).errors).toEqual([]);
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("X = 1;");
    expect(r.cppCode).toContain("X = strucpp::iec_add<DINT_t>({X, 1});");
  });

  it("accepts and initializes the end variable in a permissive FOR", () => {
    const source = `PROGRAM Main
VAR i : INT; j : INT; sum : INT; END_VAR
sum := 0;
FOR i := 1 TO j := 3 DO
  sum := sum + i;
END_FOR;
END_PROGRAM`;
    expect(parse(source).errors).toEqual([]);
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("J = 3;");
  });

  it("rejects a non-variable end target in permissive FOR", () => {
    for (const bound of ["3", "j + 1"]) {
      const r = compile(
        `FUNCTION F : INT F := 1; END_FUNCTION
PROGRAM Main
VAR i : INT; j : INT; END_VAR
FOR i := 1 TO ${bound} := 5 DO
  j := i;
END_FOR;
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      );
      expect(
        r.errors.map((e) => e.message),
        bound,
      ).toContain("A FOR end bound assignment must target a variable");
    }
  });

  it("rejects non-variable symbols as permissive FOR end targets", () => {
    const cases: Array<[string, string]> = [
      [
        `FUNCTION_BLOCK FB
METHOD M
VAR i : INT; END_VAR
FOR i := 1 TO THIS := 5 DO END_FOR;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; END_VAR fb.M(); END_PROGRAM`,
        "THIS",
      ],
      [
        `FUNCTION_BLOCK FB
METHOD M
VAR i : INT; END_VAR
FOR i := 1 TO THIS^ := 5 DO END_FOR;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; END_VAR fb.M(); END_PROGRAM`,
        "THIS^",
      ],
      [
        `FUNCTION F : INT F := 1; END_FUNCTION
PROGRAM Main
VAR i : INT; END_VAR
FOR i := 1 TO F := 5 DO END_FOR;
END_PROGRAM`,
        "function",
      ],
      [
        `PROGRAM Other VAR x : INT; END_VAR x := 1; END_PROGRAM
PROGRAM Main
VAR i : INT; END_VAR
FOR i := 1 TO Other := 5 DO END_FOR;
END_PROGRAM`,
        "program",
      ],
      [
        `FUNCTION_BLOCK FB2 VAR x : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR i : INT; END_VAR
FOR i := 1 TO FB2 := 5 DO END_FOR;
END_PROGRAM`,
        "FB type",
      ],
    ];
    for (const [source, label] of cases) {
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(
        r.errors.map((e) => e.message),
        label,
      ).toContain("A FOR end bound assignment must target a variable");
    }
    const member = compile(
      `FUNCTION_BLOCK FB
VAR i : INT; END_VAR
METHOD M
FOR i := 1 TO THIS.i := 5 DO END_FOR;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; END_VAR fb.M(); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(member.errors.map((e) => e.message)).toEqual([]);
  });

  it("evaluates the permissive FOR end value once into the end variable", () => {
    const r = compile(
      `PROGRAM Main
VAR i : INT; j : INT; sum : INT; END_VAR
j := 2;
FOR i := 1 TO j := j + 1 DO
  sum := sum + i;
END_FOR;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode.match(/iec_add<DINT_t>\(\{J, 1\}\)/g)?.length).toBe(1);
    expect(r.cppCode).toContain("I <= J");
  });

  it("accepts a FUNCTION result variable as permissive FOR end target", () => {
    const r = compile(
      `FUNCTION F : INT
VAR i : INT; sum : INT; END_VAR
FOR i := 1 TO F := 3 DO
  sum := sum + i;
END_FOR;
F := sum;
END_FUNCTION
PROGRAM Main VAR x : INT; END_VAR x := F(); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });

  it("keeps a label-only IL body as IL and classifies label-first ST as ST", () => {
    expect(isILBody("start:\n")).toBe(true);
    expect(isILBody("start:\nx := 1;\n")).toBe(false);
  });

  it("keeps the standard FOR form and rejects a missing bound", () => {
    const r = compile(
      `PROGRAM Main
VAR i : INT; sum : INT; END_VAR
FOR i := 1 TO 3 BY 2 DO
  sum := sum + i;
END_FOR;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const bad = parse(`PROGRAM Main
VAR i : INT; END_VAR
FOR i := 1 TO DO
END_FOR;
END_PROGRAM`);
    expect(bad.errors.length).toBeGreaterThan(0);
  });
});
