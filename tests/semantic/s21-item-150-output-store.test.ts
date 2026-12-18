// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 150: a named `:=` argument bound to a VAR_OUTPUT is refused. An
 * output is captured with `=>`, not assigned as an input.
 */
import { describe, it, expect } from "vitest";
import {
  analyzeTestFile,
  compile,
  compileStlib,
  parseTestFile,
} from "../../src/index.js";

const errors = (
  source: string,
  options: {
    libraries?: ReturnType<typeof compileStlib>["archive"][];
    features?: string[];
  } = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

const CAPTURE = "'o' is a VAR_OUTPUT: capture it with '=>'";

describe("S21 item 150: a named assignment to a VAR_OUTPUT", () => {
  it("refuses := on a FUNCTION and METHOD output", () => {
    expect(
      errors(`FUNCTION F : INT
VAR_OUTPUT o : INT; END_VAR
F := o;
END_FUNCTION
PROGRAM Main
F(o := 5);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
    expect(
      errors(`FUNCTION_BLOCK FB
METHOD M : INT
VAR_OUTPUT o : INT; END_VAR
M := o;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : FB; x : INT; END_VAR
x := b.M(o := 5);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
    expect(
      errors(`FUNCTION_BLOCK FB
METHOD M : INT
VAR_OUTPUT o : INT; END_VAR
M := o;
END_METHOD
END_FUNCTION_BLOCK
TYPE S : STRUCT b : FB; END_STRUCT; END_TYPE
PROGRAM Main
VAR s : S; x : INT; END_VAR
x := s.b.M(o := 5);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
  });

  it("refuses := on a variable too, and keeps => and := on inputs", () => {
    expect(
      errors(`FUNCTION F : INT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT a : INT; END_VAR
F := a;
END_FUNCTION
PROGRAM Main
VAR x, y : INT; END_VAR
F(a := 1, o := y);
x := F(a := 4, o => y);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
  });

  it("refuses := on an FB invocation, an array element and a member", () => {
    const fb = `FUNCTION_BLOCK B
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK`;
    expect(
      errors(`${fb}
PROGRAM Main
VAR b : B; END_VAR
b(o := 5);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
    expect(
      errors(`${fb}
PROGRAM Main
VAR a : ARRAY[0..1] OF B; END_VAR
a[0](o := 5);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
    expect(
      errors(`${fb}
TYPE S : STRUCT b : B; END_STRUCT; END_TYPE
PROGRAM Main
VAR s : S; END_VAR
s.b(o := 5);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
  });

  it("refuses := on an inherited FB output and an interface method output", () => {
    expect(
      errors(`FUNCTION_BLOCK Base
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; END_VAR
d(o := 5);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
    expect(
      errors(`INTERFACE I
METHOD M : INT
VAR_OUTPUT o : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK B IMPLEMENTS I
METHOD M : INT
VAR_OUTPUT o : INT; END_VAR
M := o;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : I; x : INT; END_VAR
x := i.M(o := 5);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
  });

  it("refuses := on a library FUNCTION, FB and METHOD output", () => {
    const archive = compileStlib(
      [
        {
          source: `FUNCTION LF : INT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT a : INT; END_VAR
LF := a;
END_FUNCTION
FUNCTION_BLOCK LB
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LB2
METHOD M : INT
VAR_OUTPUT o : INT; END_VAR
M := o;
END_METHOD
END_FUNCTION_BLOCK`,
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    expect(
      errors(
        `PROGRAM Main
VAR x : INT; END_VAR
x := LF(a := 1, o := 5);
END_PROGRAM`,
        { libraries: [archive] },
      ),
    ).toEqual([CAPTURE.replace("'o'", "'O'")]);
    expect(
      errors(
        `PROGRAM Main
VAR b : LB; END_VAR
b(o := 5);
END_PROGRAM`,
        { libraries: [archive] },
      ),
    ).toEqual([CAPTURE.replace("'o'", "'O'")]);
    expect(
      errors(
        `PROGRAM Main
VAR b : LB2; x : INT; END_VAR
x := b.M(o := 5);
END_PROGRAM`,
        { libraries: [archive] },
      ),
    ).toEqual([CAPTURE.replace("'o'", "'O'")]);
  });

  it("refuses := on a library-derived FB's inherited output", () => {
    const archive = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LBase
VAR_OUTPUT baseOut : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LDerived EXTENDS LBase
END_FUNCTION_BLOCK`,
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    for (const source of [
      `PROGRAM Main
VAR d : LDerived; END_VAR
d(baseOut := 5);
END_PROGRAM`,
      `FUNCTION_BLOCK Local EXTENDS LDerived
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Local; END_VAR
d(baseOut := 5);
END_PROGRAM`,
    ]) {
      expect(errors(source, { libraries: [archive] })).toEqual([
        CAPTURE.replace("'o'", "'BASEOUT'"),
      ]);
    }
  });

  it("refuses := on a PROGRAM instance's VAR_OUTPUT, by variable or element", () => {
    const prog = `PROGRAM P
VAR_OUTPUT o : INT; END_VAR
END_PROGRAM`;
    expect(
      errors(`${prog}
PROGRAM Main
VAR p : P; END_VAR
p(o := 5);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
    expect(
      errors(`${prog}
PROGRAM Main
VAR a : ARRAY[0..1] OF P; END_VAR
a[0](o := 5);
END_PROGRAM`),
    ).toEqual([CAPTURE]);
    expect(
      errors(
        `${prog}
PROGRAM Main
P(o := 5);
END_PROGRAM`,
        { features: ["+program_methods"] },
      ),
    ).toEqual(["'o' is a VAR_OUTPUT of PROGRAM 'P': capture it with '=>'"]);
  });

  it("refuses := in TEST bodies once, including array, member and pointer method receivers", () => {
    const src = compile(
      `FUNCTION_BLOCK B
VAR_OUTPUT b_out : INT; END_VAR
METHOD M : INT
VAR_OUTPUT o : INT; END_VAR
M := o;
END_METHOD
END_FUNCTION_BLOCK
TYPE S : STRUCT f : B; END_STRUCT; END_TYPE
PROGRAM Main
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+pointer_to"] },
    );
    expect(src.errors).toEqual([]);
    const testErrors = (test: string): string[] => {
      const parsed = parseTestFile(test, "t.st", {
        features: ["+pointer_to"],
      });
      expect(parsed.errors).toEqual([]);
      return analyzeTestFile(
        parsed.testFile!,
        src.symbolTables!,
        src.ast,
      ).errors.map((e) => e.message);
    };
    expect(
      testErrors(`TEST 't'
VAR b : B; END_VAR
b(b_out := 5);
END_TEST`),
    ).toEqual([CAPTURE.replace("'o'", "'b_out'")]);
    for (const receiver of ["fa[0]", "s.f", "pf^"]) {
      expect(
        testErrors(`TEST 't'
VAR fa : ARRAY[0..1] OF B; s : S; pf : POINTER TO B; x : INT; END_VAR
x := ${receiver}.M(o := 5);
END_TEST`),
      ).toEqual([CAPTURE]);
    }
  });

  it("keeps a named input, a positional output and an output capture", () => {
    expect(
      errors(`FUNCTION_BLOCK B
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := a;
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; y : INT; END_VAR
b(a := 5, o => y);
END_PROGRAM`),
    ).toEqual([]);
  });
});
