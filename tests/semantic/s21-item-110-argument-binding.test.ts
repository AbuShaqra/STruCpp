// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 110: a positional argument binds the slot codegen binds. A named
 * argument claims its slot; the positional ones fill the rest in declaration
 * order (VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT alike).
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const errors = (
  source: string,
  options: { strict?: boolean; features?: string[] } = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

describe("S21 item 110: positional arguments after a named one", () => {
  const FA = (a: string, c: string, b: string): string => `FUNCTION fa : INT
VAR_INPUT ${a}; ${c}; ${b}; END_VAR
fa := 1;
END_FUNCTION`;

  it("checks a positional argument against the input codegen binds", () => {
    const source = `${FA("a : INT", "c : BOOL", "b : INT")}
PROGRAM Main
VAR i : STRING; t : INT; y : INT; END_VAR
y := fa(c := TRUE, i, t);
END_PROGRAM`;
    // The old mapping checked `i` against `c` (BOOL); codegen binds it to `a`
    expect(errors(source)).toEqual(["Cannot assign STRING to INT"]);
    expect(
      errors(`${FA("a : INT", "c : BOOL", "b : INT")}
PROGRAM Main
VAR i, t : INT; y : INT; END_VAR
y := fa(c := TRUE, i, t);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("checks a positional pointer argument against its own input", () => {
    const source = `FUNCTION fb2 : INT
VAR_INPUT p : POINTER TO INT; c : BOOL; END_VAR
fb2 := 0;
END_FUNCTION
PROGRAM Main
VAR x : INT; y : INT; END_VAR
y := fb2(c := TRUE, x);
END_PROGRAM`;
    // `x` binds `p`; the old mapping checked it against `c` and accepted it
    expect(errors(source)).toEqual([
      "An integer cannot be passed to the POINTER TO input 'p'; pass an address (ADR) or 0",
    ]);
    // The call codegen builds: x is the address of an INT
    expect(
      errors(`FUNCTION fb2 : INT
VAR_INPUT p : POINTER TO INT; c : BOOL; END_VAR
fb2 := 0;
END_FUNCTION
PROGRAM Main
VAR x : INT; y : INT; END_VAR
y := fb2(c := TRUE, ADR(x));
END_PROGRAM`),
    ).toEqual([]);
  });

  it("does not rebind an argument the mapping already placed", () => {
    // `y` binds the VAR_OUTPUT, `x` the ANY input: no argument is an input
    // where the binding says otherwise
    expect(
      errors(`PROGRAM Main VAR y, x : INT; END_VAR y := 0; END_PROGRAM`),
    ).toEqual([]);
    const anyLibrary = compileStlib(
      [
        {
          source: `FUNCTION LO : INT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT v : ANY; END_VAR
LO := 0;
END_FUNCTION`,
          fileName: "lo.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    const withLibrary = (source: string): string[] =>
      compile(source, {
        headerFileName: "generated.hpp",
        libraries: [anyLibrary],
      }).errors.map((e) => e.message);
    expect(
      withLibrary(`PROGRAM Main
VAR y, x : INT; END_VAR
y := LO(y, x);
END_PROGRAM`),
    ).toEqual([]);
    // A named input before a positional output: `s` binds `o` (STRING)
    expect(
      errors(`FUNCTION F : INT
VAR_OUTPUT o : STRING; END_VAR
VAR_INPUT v : INT; END_VAR
F := 0;
END_FUNCTION
PROGRAM Main VAR y : INT; s : STRING; END_VAR
y := F(v := 1, s);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("leaves a call of an FB instance and a shadowed library function alone", () => {
    const fnLibrary = compileStlib(
      [
        {
          source: `FUNCTION SH : INT
VAR_INPUT q : STRING; END_VAR
SH := 0;
END_FUNCTION`,
          fileName: "sh.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    // `SH` is an FB instance here, not the library FUNCTION
    expect(
      compile(
        `FUNCTION_BLOCK T VAR_INPUT p : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR SH : T; END_VAR SH(5); END_PROGRAM`,
        {
          headerFileName: "generated.hpp",
          libraries: [fnLibrary],
        },
      ).errors.map((e) => e.message),
    ).toEqual([]);
    // A derived FB binds its positional arguments base-first, as codegen does
    expect(
      errors(`FUNCTION_BLOCK Base VAR_INPUT x : STRING; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base VAR_INPUT y : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR d : Derived; s : STRING; END_VAR d(s, 1); END_PROGRAM`),
    ).toEqual([]);
    expect(
      errors(`FUNCTION_BLOCK Base VAR_INPUT x : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base VAR_INPUT y : STRING; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR d : Derived; s : STRING; END_VAR d(s); END_PROGRAM`),
    ).toEqual(["Cannot assign STRING to INT"]);
  });

  it("binds an FB invocation's positional arguments as codegen does", () => {
    const withString = (call: string): string => `FUNCTION_BLOCK B
VAR_INPUT a : STRING; c : BOOL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : B; s : STRING; END_VAR
s := 'x';
${call}
END_PROGRAM`;
    // `s` fills the first VAR_INPUT slot; a named argument takes none
    expect(errors(withString("d(c := TRUE, s);"))).toEqual([]);
    expect(errors(withString("d(c := TRUE, 5);"))).toEqual([
      "Cannot assign INT to STRING",
    ]);
    // A named argument before a positional ANY input still wraps it
    const any = compile(
      `FUNCTION_BLOCK B
VAR_INPUT v : ANY; a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; x : INT; END_VAR
b(a := 1, x);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(any.errors.map((e) => e.message)).toEqual([]);
    expect(any.cppCode).toContain("iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, X)");
    // A derived FB binds its base's VAR_INPUT first, as fbPositionalParams
    expect(
      errors(`FUNCTION_BLOCK Base VAR_INPUT x : STRING; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base VAR_INPUT y : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR d : Derived; s : STRING; END_VAR s := 'x'; d(s, 1); END_PROGRAM`),
    ).toEqual([]);
  });

  it("binds a library FB and the enum, REFERENCE TO and VAR_IN_OUT checks", () => {
    const lb = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LB
VAR_INPUT a : STRING; c : BOOL; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "lb.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    const withLb = (call: string): string[] =>
      compile(
        `PROGRAM Main VAR lb : LB; s : STRING; END_VAR
s := 'x';
${call}
END_PROGRAM`,
        { headerFileName: "generated.hpp", libraries: [lb] },
      ).errors.map((e) => e.message);
    expect(withLb("lb(c := TRUE, s);")).toEqual([]);
    expect(withLb("lb(c := TRUE, 5);")).toEqual([
      "Cannot assign INT to STRING",
    ]);
    const enums = (call: string): string[] =>
      errors(`TYPE E : (A0, B0); END_TYPE
FUNCTION F : INT
VAR_INPUT e : E; c : BOOL; END_VAR
F := 0;
END_FUNCTION
PROGRAM Main VAR x : STRING; y : INT; END_VAR
${call}
END_PROGRAM`);
    expect(enums("y := F(c := TRUE, B0);")).toEqual([]);
    expect(enums("y := F(c := TRUE, x);")).toEqual([
      "Cannot assign STRING to parameter 'E' of type E",
    ]);
    expect(
      errors(`FUNCTION F : INT
VAR_INPUT r : REFERENCE TO INT; c : BOOL; END_VAR
F := 0;
END_FUNCTION
PROGRAM Main VAR y : INT; END_VAR
y := F(c := TRUE, 5);
END_PROGRAM`),
    ).toEqual([
      "REFERENCE TO input 'r' needs a variable to refer to, not an expression",
    ]);
    expect(
      errors(`FUNCTION_BLOCK B
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT c : BOOL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : B; x : INT; END_VAR
fb(c := TRUE, x);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("lists a library FB's base inputs first", () => {
    const library = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LBase
VAR_INPUT a : STRING; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LDerived EXTENDS LBase
VAR_INPUT b : INT; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "lb.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    const call = (statement: string): string[] =>
      compile(
        `PROGRAM Main VAR d : LDerived; END_VAR
${statement}
END_PROGRAM`,
        { headerFileName: "generated.hpp", libraries: [library] },
      ).errors.map((e) => e.message);
    expect(call("d(5);")).toEqual(["Cannot assign INT to STRING"]);
    expect(call("d('x');")).toEqual([]);
    expect(call("d(a := 5);")).toEqual(["Cannot assign INT to STRING"]);
  });

  it("wraps an ANY argument for the input it binds", () => {
    // A named argument before the positional ones
    expect(
      errors(`FUNCTION F : INT
VAR_INPUT a : INT; v : ANY; b : INT; END_VAR
F := 0;
END_FUNCTION
PROGRAM Main VAR x, y : INT; r : INT; END_VAR
r := F(v := x, 7, 5);
END_PROGRAM`),
    ).toEqual([]);
    // The positional fills `v2`, whose type class governs its argument
    const typedAny = (call: string): string[] =>
      errors(`FUNCTION F : INT
VAR_INPUT v1 : ANY; v2 : ANY_INT; END_VAR
F := 0;
END_FUNCTION
PROGRAM Main VAR x : INT; s : STRING; r : INT; END_VAR
${call}
END_PROGRAM`);
    expect(typedAny("r := F(v1 := x, s);")).toEqual([
      "Argument 'v2' of 'F' expects ANY_INT, got STRING",
    ]);
    expect(typedAny("r := F(x, s);")).toEqual([
      "Argument 'v2' of 'F' expects ANY_INT, got STRING",
    ]);
  });
});
