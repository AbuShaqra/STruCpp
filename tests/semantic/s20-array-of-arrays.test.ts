// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An array of arrays (`ARRAY[0..2] OF ARRAY[0..1] OF INT`): accepted with no
 * dialect flag and under a profile that extends iec-3, refused under the
 * built-in iec-3. Messages name the element as written; a variable-length
 * element and a test file's declaration are refused in every dialect.
 */
import { describe, it, expect } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import {
  displayInlineElementTypes,
  lowerInlineArrayElements,
} from "../../src/frontend/lower-inline-array-elements.js";
import { parse } from "../../src/index.js";

const VENDOR: DialectProfile = {
  id: "vendor-a",
  name: "vendor-a",
  extends: "iec-3",
  features: ["pointer_to"],
  semantics: {},
};

function errors(source: string, opts: Partial<CompileOptions> = {}): string[] {
  return compile(source, opts).errors.map(
    (e) => `${e.line}:${e.column}: ${e.message}`,
  );
}

const EVERYWHERE = `VAR_GLOBAL g : ARRAY[0..1] OF ARRAY[0..2] OF DINT; END_VAR
TYPE T_G : ARRAY[0..1] OF ARRAY[0..2] OF INT; END_TYPE
TYPE T_S : STRUCT m : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB_A
VAR m : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
METHOD M : INT
VAR_INPUT vi : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR_OUTPUT vo : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR_IN_OUT vio : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
vo := vi; M := vio[1][1];
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT i : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR_OUTPUT o : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR_IN_OUT io : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
o := i; F := io[0][0];
END_FUNCTION
PROGRAM MAIN
VAR
  a, b : ARRAY[0..1] OF ARRAY[0..1] OF INT := [[1, 2], [3, 4]];
  d3 : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..2] OF SINT := [2([[3(1)], [3(2)]])];
  t : T_G; s : T_S; fb : FB_A; x : INT;
END_VAR
VAR_EXTERNAL g : ARRAY[0..1] OF ARRAY[0..2] OF DINT; END_VAR
a[1][0] := b[0][1] + d3[1][1][2] + t[1][2] + s.m[0][0];
x := F(i := a, o => b, io := a);
x := fb.M(vi := a, vo => b, vio := s.m);
g[1][2] := x;
END_PROGRAM`;

describe("S20 item 94: an array of arrays in each dialect", () => {
  it("is accepted with no dialect flag, under --strict and a vendor profile", () => {
    expect(errors(EVERYWHERE)).toEqual([]);
    expect(errors(EVERYWHERE, { strict: true })).toEqual([]);
    expect(errors(EVERYWHERE, { dialect: VENDOR })).toEqual([]);
  });

  it("is refused under iec-3, once per declaration, naming the element as written", () => {
    expect(
      errors(
        `PROGRAM MAIN
VAR
  a : ARRAY[0..2] OF ARRAY[0..1] OF INT;
  d : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..2] OF SINT;
END_VAR
END_PROGRAM`,
        { dialect: "iec-3" },
      ),
    ).toEqual([
      "3:22: ARRAY[0..1] OF INT as the element type of an ARRAY is not IEC 61131-3 Ed. 3: an element type is a type name; declare it as a TYPE",
      "4:22: ARRAY[0..1] OF ARRAY[0..2] OF SINT as the element type of an ARRAY is not IEC 61131-3 Ed. 3: an element type is a type name; declare it as a TYPE",
    ]);
  });

  it("is refused under iec-3 in a TYPE, a STRUCT field and a FUNCTION input", () => {
    const e = errors(
      `TYPE T_G : ARRAY[0..1] OF ARRAY[0..2] OF INT; END_TYPE
TYPE T_S : STRUCT m : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_STRUCT END_TYPE
FUNCTION F : INT
VAR_INPUT i : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
F := 0;
END_FUNCTION`,
      { dialect: "iec-3" },
    );
    expect(e.map((m) => m.split(": ")[0]).sort()).toEqual([
      "1:27",
      "2:38",
      "4:30",
    ]);
    expect(e.every((m) => m.includes("is not IEC 61131-3 Ed. 3"))).toBe(true);
  });

  it("accepts a named inner ARRAY type under iec-3, as before", () => {
    expect(
      errors(
        `TYPE T_IN : ARRAY[0..1] OF INT; END_TYPE
PROGRAM MAIN VAR a : ARRAY[0..2] OF T_IN; END_VAR a[1][0] := 1; END_PROGRAM`,
        { dialect: "iec-3" },
      ),
    ).toEqual([]);
  });
});

describe("S20 item 94: refusals in every dialect", () => {
  it("refuses a variable-length element, the outer ARRAY[*] accepted", () => {
    const src = `FUNCTION F : INT
VAR_IN_OUT
  ok : ARRAY[*] OF ARRAY[0..1] OF INT;
  no : ARRAY[*] OF ARRAY[*] OF INT;
END_VAR
F := ok[0][1];
END_FUNCTION`;
    for (const opts of [{}, { dialect: VENDOR }]) {
      expect(errors(src, opts)).toEqual([
        "4:20: ARRAY[*] OF INT cannot be the element of an ARRAY: only the outer ARRAY of an array of arrays may be variable-length (ARRAY[*])",
      ]);
    }
  });

  it("refuses an array of arrays a test file declares", () => {
    const r = parseTestFile(
      `TEST 't'
VAR x : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
ASSERT_EQ(x[1][1], 0);
END_TEST`,
      "t.st",
    );
    expect(r.errors.map((e) => `${e.line}:${e.column}: ${e.message}`)).toEqual([
      "2:24: An ARRAY whose element is ARRAY[0..1] OF INT cannot be declared in a test file: declare ARRAY[0..1] OF INT as a TYPE in the sources and use its name",
    ]);
  });
});

describe("S20 item 94: messages name the element as written", () => {
  it("in a binding and a whole-array store of other element arrays", () => {
    expect(
      errors(`FUNCTION F : INT
VAR_IN_OUT io : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
F := 1;
END_FUNCTION
PROGRAM MAIN
VAR
  a : ARRAY[0..1] OF ARRAY[0..2] OF INT;
  b : ARRAY[0..1] OF ARRAY[0..1] OF INT;
  x : INT;
END_VAR
x := F(io := a);
b := a;
a[0] := b[0];
END_PROGRAM`),
    ).toEqual([
      "11:14: VAR_IN_OUT 'io' of type ARRAY[0..1] OF ARRAY[0..1] OF INT cannot be bound to a variable of type ARRAY[0..1] OF ARRAY[0..2] OF INT",
      "12:6: Cannot store ARRAY[0..1] OF ARRAY[0..2] OF INT in a variable of type ARRAY[0..1] OF ARRAY[0..1] OF INT; the element arrays differ",
      "13:9: Cannot store ARRAY[0..1] OF INT in a variable of type ARRAY[0..2] OF INT; the bounds differ",
    ]);
  });

  it("refuses a whole store of two named element arrays of other bounds", () => {
    expect(
      errors(`TYPE T1 : ARRAY[0..1] OF INT; END_TYPE
TYPE T2 : ARRAY[0..2] OF INT; END_TYPE
PROGRAM MAIN
VAR a : ARRAY[0..1] OF T2; m : ARRAY[0..1] OF T1; n : ARRAY[0..1] OF T1; END_VAR
m := a;
m := n;
END_PROGRAM`),
    ).toEqual([
      "5:6: Cannot store ARRAY[0..1] OF T2 in a variable of type ARRAY[0..1] OF T1; the element arrays differ",
    ]);
  });
});

describe("S20 item 94: lowering", () => {
  it("hoists one TYPE per element as written, shared by equal spellings", () => {
    const ast = parse(`PROGRAM MAIN
VAR
  a : ARRAY[0..2] OF ARRAY[0..1] OF INT;
  b : ARRAY[0..5] OF array[0..1] of int;
  c : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..2] OF SINT;
END_VAR
END_PROGRAM`).ast!;
    expect(lowerInlineArrayElements(ast, false)).toEqual([]);
    const decls = ast.programs[0]!.varBlocks[0]!.declarations;
    const [a, b, c] = decls.map((d) => d.type);
    expect(a!.elementTypeName).toMatch(/^__INLINE_ELEMENT_[0-9A-F]{8}$/);
    expect(b!.elementTypeName).toBe(a!.elementTypeName);
    expect(a!.name).toBe(`__INLINE_ARRAY_${a!.elementTypeName}`);
    expect(ast.types.map((t) => t.inlineElement)).toEqual([
      "ARRAY[0..1] OF INT",
      "ARRAY[0..2] OF SINT",
      "ARRAY[0..1] OF ARRAY[0..2] OF SINT",
    ]);
    expect(c!.elementTypeName).toBe(ast.types[2]!.name);
  });

  it("gives a bound naming a local CONSTANT its value", () => {
    const r = compile(`FUNCTION_BLOCK FB_K
VAR CONSTANT M : INT := 4; END_VAR
VAR l : ARRAY[0..1] OF ARRAY[0..M] OF INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR CONSTANT M : INT := 3; END_VAR
VAR l : ARRAY[0..1] OF ARRAY[0..M] OF INT; k : FB_K; END_VAR
l[1][M] := 1;
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toMatch(/= Array1D<IEC_INT, 0, 4>;/);
    expect(r.headerCode).toMatch(/= Array1D<IEC_INT, 0, 3>;/);
  });

  it("names a library's elements apart from another library's", () => {
    const one = parse(
      "PROGRAM P VAR a : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR END_PROGRAM",
    ).ast!;
    const two = parse(
      "PROGRAM P VAR a : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR END_PROGRAM",
    ).ast!;
    lowerInlineArrayElements(one, false, "LIB_A");
    lowerInlineArrayElements(two, false, "LIB_B");
    expect(one.types[0]!.name).not.toBe(two.types[0]!.name);
  });
});

describe("S20 item 94: review fixes", () => {
  it("gives two POUs whose local CONSTANTs differ two element TYPEs at every depth", () => {
    const r = compile(`FUNCTION_BLOCK FB_A
VAR CONSTANT N : INT := 2; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B
VAR CONSTANT N : INT := 5; END_VAR
VAR b : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
b[1][1][5] := 7;
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([]);
    const two = /using (__INLINE_ELEMENT_\w+) = Array1D<IEC_INT, 0, 2>;/.exec(
      r.headerCode,
    )![1]!;
    const five = /using (__INLINE_ELEMENT_\w+) = Array1D<IEC_INT, 0, 5>;/.exec(
      r.headerCode,
    )![1]!;
    expect(r.headerCode).toContain(`= Array1D<${two}, 0, 1>;`);
    expect(r.headerCode).toContain(`= Array1D<${five}, 0, 1>;`);
  });

  it("gives an inner STRING(N) a local CONSTANT's length", () => {
    const r = compile(`FUNCTION_BLOCK FB_A
VAR CONSTANT N : INT := 3; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..1] OF STRING(N); END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B
VAR CONSTANT N : INT := 6; END_VAR
VAR b : ARRAY[0..1] OF ARRAY[0..1] OF STRING(N); END_VAR
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toMatch(/= Array1D<IECStringVar<3>, 0, 1>;/);
    expect(r.headerCode).toMatch(/= Array1D<IECStringVar<6>, 0, 1>;/);
  });

  it("names the element as written in a VAR_EXTERNAL mismatch", () => {
    expect(
      errors(`VAR_GLOBAL g : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
PROGRAM MAIN
VAR_EXTERNAL g : ARRAY[0..1] OF ARRAY[0..2] OF INT; END_VAR
END_PROGRAM`),
    ).toEqual([
      "3:14: Type mismatch for VAR_EXTERNAL 'g' in program 'MAIN': expected 'ARRAY OF ARRAY[0..1] OF INT' but found 'ARRAY OF ARRAY[0..2] OF INT'",
    ]);
  });

  it("names a VLA of arrays as written", () => {
    const d = [
      {
        message: "x __VLA_1D___INLINE_ELEMENT_00000000 y",
        line: 0,
        column: 0,
        severity: "error" as const,
      },
    ];
    const ast = parse(
      "PROGRAM P VAR a : ARRAY[0..1] OF ARRAY[0..3] OF INT; END_VAR END_PROGRAM",
    ).ast!;
    lowerInlineArrayElements(ast, false);
    d[0]!.message = d[0]!.message.replace(
      "00000000",
      ast.types[0]!.name.slice(-8),
    );
    displayInlineElementTypes(d);
    expect(d[0]!.message).toBe("x ARRAY[*] OF ARRAY[0..3] OF INT y");
  });
});

const LIB_IO = `VAR_GLOBAL CONSTANT K : INT := 2; END_VAR
FUNCTION LK_F : DINT
VAR_IN_OUT x : ARRAY[0..1] OF ARRAY[0..K] OF INT; END_VAR
LK_F := x[1][2];
END_FUNCTION`;

describe("S20 item 94: second review", () => {
  it("reads a local CONSTANT's value through a global CONSTANT in an inner STRING(N)", () => {
    const r = compile(`VAR_GLOBAL CONSTANT N : INT := 10; G : INT := 3; END_VAR
FUNCTION_BLOCK FB_A
VAR CONSTANT N : INT := G; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..1] OF STRING(N); END_VAR
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toMatch(/= Array1D<IECStringVar<3>, 0, 1>;/);
    expect(r.headerCode).not.toMatch(/IECStringVar<10>/);
  });

  it("refuses a bound or length naming a local that is no CONSTANT, never reading the global", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT V : INT := 3; L : INT := 5; END_VAR
FUNCTION_BLOCK FB_A
VAR V : INT; L : INT; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..V] OF INT;
  b : ARRAY[0..1] OF ARRAY[0..1] OF STRING(L); END_VAR
END_FUNCTION_BLOCK`),
    ).toEqual([
      "4:33: The bounds of ARRAY[0..V] OF INT must be integer constants: 'V' is not a CONSTANT whose value can be read here",
      "5:37: The length of STRING(L) in ARRAY[0..1] OF STRING(L) must be an integer constant: 'L' is not a CONSTANT whose value can be read here",
    ]);
  });

  it("refuses a local CONSTANT length with no integer value", () => {
    expect(
      errors(`FUNCTION_BLOCK FB_A
VAR CONSTANT R : REAL := 2.5; END_VAR
VAR b : ARRAY[0..1] OF ARRAY[0..1] OF STRING(R); END_VAR
END_FUNCTION_BLOCK`),
    ).toEqual([
      "3:39: The length of STRING(R) in ARRAY[0..1] OF STRING(R) must be an integer constant: the value of 'R' is not an integer",
    ]);
  });

  it("reads each CONSTANT in the scope that declares it", () => {
    const r = compile(`VAR_GLOBAL CONSTANT N : INT := 10; M : INT := 20; END_VAR
FUNCTION_BLOCK FB_A
VAR CONSTANT N : INT := 2; K : INT := M; END_VAR
METHOD Run
VAR CONSTANT N : INT := 4; M : INT := 7; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..N] OF INT;
  b : ARRAY[0..1] OF ARRAY[0..K] OF INT;
  c : ARRAY[0..1] OF ARRAY[0..N+1] OF INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([]);
    for (const upper of [4, 20, 5]) {
      expect(r.headerCode).toContain(`= Array1D<IEC_INT, 0, ${upper}>;`);
    }
    expect(r.headerCode).not.toContain("= Array1D<IEC_INT, 0, 7>;");
  });

  it("names a shared element by its resolved form when its spellings differ", () => {
    expect(
      errors(`FUNCTION_BLOCK X
VAR CONSTANT N : INT := 2; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Y
VAR CONSTANT K : INT := 2; END_VAR
VAR b : ARRAY[0..1] OF ARRAY[0..K] OF INT; r : REF_TO INT; END_VAR
r := REF(b[0]);
END_FUNCTION_BLOCK`),
    ).toEqual([
      "8:6: Cannot assign REF_TO ARRAY[0..2] OF INT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("names a library's element as its archive does, not its source compiled in-process", () => {
    const lib = compileStlib([{ source: LIB_IO, fileName: "lk.st" }], {
      name: "lk",
      version: "1.0.0",
      namespace: "lk",
    });
    expect(lib.errors).toEqual([]);
    expect(
      errors(
        `PROGRAM MAIN
VAR b : ARRAY[0..1] OF ARRAY[0..3] OF INT; n : DINT; END_VAR
n := LK_F(x := b);
END_PROGRAM`,
        { libraries: [lib.archive] },
      ),
    ).toEqual([
      "3:16: VAR_IN_OUT 'x' of type ARRAY[0..1] OF ARRAY[0..2] OF INT cannot be bound to a variable of type ARRAY[0..1] OF ARRAY[0..3] OF INT",
    ]);
  });

  it("checks a program's own element with a library that declares the same one loaded", () => {
    const lib = compileStlib([{ source: LIB_IO, fileName: "lk.st" }], {
      name: "lk",
      version: "1.0.0",
      namespace: "lk",
    });
    expect(
      errors(
        `PROGRAM MAIN
VAR g : ARRAY[0..1] OF ARRAY[0..2] OF INT; y : INT; r : REF_TO INT; END_VAR
y := g[0];
g[0] := 5;
r := REF(g[0]);
END_PROGRAM`,
        { libraries: [lib.archive] },
      ),
    ).toEqual([
      "3:6: Cannot assign an array to a single value",
      "4:9: Cannot assign a single value to an array",
      "5:6: Cannot assign REF_TO ARRAY[0..2] OF INT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });
});
