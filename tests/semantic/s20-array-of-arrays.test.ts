// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An array of arrays (`ARRAY[0..2] OF ARRAY[0..1] OF INT`): accepted with no
 * dialect flag and under a profile that extends iec-3, refused under the
 * built-in iec-3. Messages name the element as written; a variable-length
 * element is refused in every dialect. Test-file declarations lower too.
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
  features: ["pointer_to", "array_of_arrays"],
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

  it("lowers an array of arrays a test file declares", () => {
    const r = parseTestFile(
      `TEST 't'
VAR x : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
ASSERT_EQ(x[1][1], 0);
END_TEST`,
      "t.st",
    );
    expect(r.errors).toEqual([]);
    expect(r.testFile?.inlineTypes?.map((t) => t.definition.kind)).toEqual([
      "ArrayDefinition",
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
      "3:14: Type mismatch for VAR_EXTERNAL 'g' in program 'MAIN': expected 'ARRAY[0..1] OF ARRAY[0..1] OF INT' but found 'ARRAY[0..1] OF ARRAY[0..2] OF INT'",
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

  it("treats a local variable in an element's bounds as the plain declaration beside it", () => {
    const r = compile(`VAR_GLOBAL CONSTANT V : INT := 3; END_VAR
FUNCTION_BLOCK FB_A
VAR V : INT; w : INT; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..V] OF INT; pa : ARRAY[0..V] OF INT;
  b : ARRAY[0..1] OF ARRAY[0..w] OF INT; pb : ARRAY[0..w] OF INT; END_VAR
END_FUNCTION_BLOCK`);
    const at = (e: { line: number; column: number; message: string }) =>
      `${e.line}:${e.column}: ${e.message}`;
    expect(r.warnings.map(at)).toEqual([
      "4:33: 'V' in the bounds of an ARRAY is a variable here, which hides the constant 'V'; the constant's value is used",
      "4:58: 'V' in the bounds of an ARRAY is a variable here, which hides the constant 'V'; the constant's value is used",
    ]);
    expect(r.errors.map(at)).toEqual([
      "5:31: The bounds of an ARRAY must be integer constants: 'w' is not a constant",
      "5:56: The bounds of an ARRAY must be integer constants: 'w' is not a constant",
    ]);
  });

  it("refuses a length naming a POU constant whose value is not known at compile time", () => {
    expect(
      errors(`FUNCTION_BLOCK FB_A
VAR CONSTANT M : INT := SIZEOF(INT); END_VAR
VAR pm : STRING(M); am : ARRAY[0..1] OF ARRAY[0..1] OF STRING(M); END_VAR
END_FUNCTION_BLOCK`),
    ).toEqual([
      "3:56: The length of STRING(M) in the element of an array of arrays must be an integer constant whose value is known here: 'M' of 'FB_A' has none",
      "3:10: The length of STRING(M) must be an integer constant whose value is known here: 'M' has none",
    ]);
  });

  it("reads a METHOD's names before its FB's, as array-bounds.ts does", () => {
    const r = compile(`VAR_GLOBAL CONSTANT N : INT := 10; M : INT := 20; END_VAR
FUNCTION_BLOCK FB_A
VAR CONSTANT N : INT := 2; K : INT := M; END_VAR
METHOD Run
VAR CONSTANT N : INT := 4; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..N] OF INT;
  b : ARRAY[0..1] OF ARRAY[0..K] OF INT;
  c : ARRAY[0..1] OF ARRAY[0..N+1] OF INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([]);
    const elements = [
      ...r.headerCode.matchAll(
        /using __INLINE_ELEMENT_\w+ = Array1D<IEC_INT, 0, (\d+)>;/g,
      ),
    ].map((m) => Number(m[1]));
    expect(elements.sort((x, y) => x - y)).toEqual([4, 5, 20]);
  });

  it("names an element two scopes write otherwise by its values", () => {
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

describe("S20 item 94: third review", () => {
  /** The C++ upper bound of each one-dimensional INT array the header declares. */
  const uppers = (code: string): number[] =>
    [...code.matchAll(/Array1D<IEC_INT, 0, (\d+)>/g)].map((m) => Number(m[1]));

  it("reads an inherited CONSTANT before a global of its name", () => {
    const r = compile(`VAR_GLOBAL CONSTANT N : INT := 9; END_VAR
FUNCTION_BLOCK Base
VAR CONSTANT N : INT := 3; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR a : ARRAY[0..1] OF ARRAY[0..N] OF INT; p : ARRAY[0..N] OF INT; END_VAR
METHOD M : INT
VAR b : ARRAY[0..1] OF ARRAY[0..N] OF STRING(N); END_VAR
M := 0;
END_METHOD
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([]);
    const all = r.headerCode + r.cppCode;
    expect(uppers(all)).toEqual(expect.arrayContaining([3]));
    expect(uppers(all)).not.toContain(9);
    expect(all).toMatch(/= Array1D<IECStringVar<3>, 0, 3>;/);
  });

  it("reads an inherited CONSTANT with no global of its name", () => {
    const r = compile(`FUNCTION_BLOCK Base
VAR CONSTANT N : INT := 3; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR a : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
METHOD M : INT
VAR b : ARRAY[0..1] OF ARRAY[0..N] OF STRING(N); END_VAR
M := 0;
END_METHOD
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toMatch(/= Array1D<IEC_INT, 0, 3>;/);
    expect(r.headerCode).toMatch(/= Array1D<IECStringVar<3>, 0, 3>;/);
  });

  it("gives a library base FB's constant the value the plain declaration gets", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LBase
VAR CONSTANT N : INT := 3; END_VAR
VAR_OUTPUT q : INT; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "lb.st",
        },
      ],
      { name: "lb", version: "1.0.0", namespace: "lb" },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `VAR_GLOBAL CONSTANT N : INT := 9; END_VAR
FUNCTION_BLOCK Derived EXTENDS LBase
VAR p : ARRAY[0..N] OF INT; a : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
END_FUNCTION_BLOCK`,
      { libraries: [lib.archive] },
    );
    expect(r.errors).toEqual([]);
    // The archive records no base constant: both read the global alike
    const found = uppers(r.headerCode + r.cppCode);
    expect(new Set(found).size).toBe(1);
  });

  it("reads lengths through a library global, a typed literal and a qualified global", () => {
    const lib = compileStlib(
      [
        {
          source: "VAR_GLOBAL CONSTANT LN : INT := 5; END_VAR",
          fileName: "ln.st",
        },
      ],
      { name: "ln", version: "1.0.0", namespace: "ln" },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `PROGRAM MAIN
VAR CONSTANT L : INT := LN * 2; T : INT := INT#4; Q : INT := GVL.G; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..L] OF STRING(L);
  b : ARRAY[0..1] OF ARRAY[0..1] OF STRING(T);
  c : ARRAY[0..1] OF ARRAY[0..Q] OF STRING(Q); END_VAR
END_PROGRAM`,
      {
        libraries: [lib.archive],
        additionalSources: [
          {
            source: "VAR_GLOBAL CONSTANT G : INT := 6; END_VAR",
            fileName: "GVL.st",
            globalListName: "GVL",
          },
        ],
        features: ["named_global_lists"],
      } as Partial<CompileOptions>,
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toMatch(/= Array1D<IECStringVar<10>, 0, 10>;/);
    expect(r.headerCode).toMatch(/= Array1D<IECStringVar<4>, 0, 1>;/);
    expect(r.headerCode).toMatch(/= Array1D<IECStringVar<6>, 0, 6>;/);
  });

  it("names two different element TYPEs a message would spell alike by their resolved forms", () => {
    expect(
      errors(`FUNCTION_BLOCK FA
VAR CONSTANT K : INT := 2; END_VAR
VAR_IN_OUT io : ARRAY[0..1] OF ARRAY[0..K] OF INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR CONSTANT K : INT := 3; END_VAR
VAR x : ARRAY[0..1] OF ARRAY[0..K] OF INT; fa : FA; END_VAR
fa(io := x);
END_PROGRAM`),
    ).toEqual([
      "8:10: VAR_IN_OUT 'io' of type ARRAY[0..1] OF ARRAY[0..2] OF INT cannot be bound to a variable of type ARRAY[0..1] OF ARRAY[0..3] OF INT",
    ]);
  });

  it("matches a VAR_EXTERNAL and binds across scopes by shape", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT N : INT := 2; END_VAR
VAR_GLOBAL g : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
FUNCTION_BLOCK FA
VAR CONSTANT K : INT := 2; END_VAR
VAR_IN_OUT io : ARRAY[0..1] OF ARRAY[0..K] OF INT; END_VAR
VAR_INPUT vi : ARRAY[0..1] OF ARRAY[0..K] OF INT; END_VAR
VAR_OUTPUT vo : ARRAY[0..1] OF ARRAY[0..K] OF INT; END_VAR
vo := vi;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR_EXTERNAL g : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
VAR CONSTANT J : INT := 2; END_VAR
VAR x : ARRAY[0..1] OF ARRAY[0..J] OF INT; fa : FA; END_VAR
fa(io := x, vi := g, vo => x);
g := x;
END_PROGRAM`),
    ).toEqual([]);
  });
});

describe("S20 item 94: fourth review", () => {
  it("matches a VAR_EXTERNAL whose element is spelled otherwise but has the global's shape", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
VAR_GLOBAL g : ARRAY[0..1] OF ARRAY[0..N] OF INT;
  h : ARRAY[0..1] OF ARRAY[0..3] OF INT;
  i : ARRAY[0..1] OF ARRAY[0..1+2] OF INT;
  j : ARRAY[0..1] OF ARRAY[0..16#3] OF ARRAY[0..N] OF STRING(N); END_VAR
PROGRAM MAIN
VAR_EXTERNAL g : ARRAY[0..1] OF ARRAY[0..3] OF INT;
  h : ARRAY[0..1] OF ARRAY[0..N] OF INT;
  i : ARRAY[0..1] OF ARRAY[0..3] OF INT;
  j : ARRAY[0..1] OF ARRAY[0..3] OF ARRAY[0..3] OF STRING(3); END_VAR
END_PROGRAM`),
    ).toEqual([]);
  });

  it("still refuses a VAR_EXTERNAL whose element has another shape", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
VAR_GLOBAL g : ARRAY[0..1] OF ARRAY[0..N] OF INT;
  s : ARRAY[0..1] OF ARRAY[0..1] OF STRING(N); END_VAR
PROGRAM MAIN
VAR_EXTERNAL g : ARRAY[0..1] OF ARRAY[0..4] OF INT;
  s : ARRAY[0..1] OF ARRAY[0..1] OF STRING(4); END_VAR
END_PROGRAM`),
    ).toEqual([
      "5:14: Type mismatch for VAR_EXTERNAL 'g' in program 'MAIN': expected 'ARRAY[0..1] OF ARRAY[0..N] OF INT' but found 'ARRAY[0..1] OF ARRAY[0..4] OF INT'",
      "6:3: Type mismatch for VAR_EXTERNAL 's' in program 'MAIN': expected 'ARRAY[0..1] OF ARRAY[0..1] OF STRING(N)' but found 'ARRAY[0..1] OF ARRAY[0..1] OF STRING(4)'",
    ]);
  });

  it("reads a POU's own CONSTANT in a VAR_EXTERNAL's element, as the plain declaration does", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
VAR_GLOBAL g : ARRAY[0..1] OF ARRAY[0..K] OF INT; p : ARRAY[0..K] OF INT; END_VAR
PROGRAM MAIN
VAR CONSTANT K2 : INT := 3; END_VAR
VAR_EXTERNAL g : ARRAY[0..1] OF ARRAY[0..K2] OF INT; p : ARRAY[0..K2] OF INT; END_VAR
g[1][3] := 7;
END_PROGRAM`),
    ).toEqual([]);
  });
});

describe("S20 item 94: fifth review", () => {
  const external = (global: string, ext: string): string[] =>
    errors(`VAR_GLOBAL CONSTANT N : INT := 1; END_VAR
TYPE E3 : ARRAY[0..1] OF INT; END_TYPE
VAR_GLOBAL g : ${global}; END_VAR
PROGRAM MAIN
VAR_EXTERNAL g : ${ext}; END_VAR
END_PROGRAM`);
  const mismatch = (expected: string, found: string): string[] => [
    `5:14: Type mismatch for VAR_EXTERNAL 'g' in program 'MAIN': expected '${expected}' but found '${found}'`,
  ];

  it.each([
    ["POINTER TO INT", "INT"],
    ["REF_TO INT", "INT"],
    ["INT", "REF_TO INT"],
    ["REFERENCE TO INT", "INT"],
    ["REF_TO REF_TO INT", "REF_TO INT"],
  ])("refuses a VAR_EXTERNAL element of %s against %s", (theirs, ours) => {
    expect(
      external(
        `ARRAY[0..1] OF ARRAY[0..N] OF ${theirs}`,
        `ARRAY[0..1] OF ARRAY[0..1] OF ${ours}`,
      ),
    ).toEqual(
      mismatch(
        `ARRAY[0..1] OF ARRAY[0..N] OF ${theirs}`,
        `ARRAY[0..1] OF ARRAY[0..1] OF ${ours}`,
      ),
    );
  });

  it.each(["POINTER TO INT", "REF_TO REF_TO INT", "REFERENCE TO INT"])(
    "accepts a VAR_EXTERNAL element of %s spelled otherwise",
    (element) => {
      expect(
        external(
          `ARRAY[0..1] OF ARRAY[0..N] OF ${element}`,
          `ARRAY[0..1] OF ARRAY[0..1] OF ${element}`,
        ),
      ).toEqual([]);
    },
  );

  it("names a named element against an inline one without an internal name", () => {
    expect(
      external("ARRAY[0..1] OF E3", "ARRAY[0..1] OF ARRAY[0..1] OF INT"),
    ).toEqual(
      mismatch("ARRAY[0..1] OF E3", "ARRAY[0..1] OF ARRAY[0..1] OF INT"),
    );
  });
});

describe("S20 item 94: sixth review", () => {
  const DEFAULT_80: DialectProfile = {
    id: "vendor-80",
    name: "vendor-80",
    extends: "iec-3",
    features: ["string_default_80", "array_of_arrays"],
    semantics: {},
  };
  const external = (
    global: string,
    ext: string,
    opts: Partial<CompileOptions> = {},
  ): string[] =>
    errors(
      `VAR_GLOBAL g : ARRAY[0..1] OF ARRAY[0..3] OF ${global}; END_VAR
PROGRAM MAIN
VAR_EXTERNAL g : ARRAY[0..1] OF ARRAY[0..3] OF ${ext}; END_VAR
END_PROGRAM`,
      opts,
    );
  const mismatch = (global: string, ext: string): string[] => [
    `3:14: Type mismatch for VAR_EXTERNAL 'g' in program 'MAIN': expected 'ARRAY[0..1] OF ARRAY[0..3] OF ${global}' but found 'ARRAY[0..1] OF ARRAY[0..3] OF ${ext}'`,
  ];

  it("matches a STRING or WSTRING element with no length to the default length", () => {
    expect(external("STRING", "STRING(254)")).toEqual([]);
    expect(external("WSTRING(254)", "WSTRING")).toEqual([]);
    expect(external("STRING", "STRING(80)")).toEqual(
      mismatch("STRING", "STRING(80)"),
    );
  });

  it("matches the default length of string_default_80", () => {
    const opts = { dialect: DEFAULT_80 };
    expect(external("STRING", "STRING(80)", opts)).toEqual([]);
    expect(external("WSTRING(80)", "WSTRING", opts)).toEqual([]);
    expect(external("STRING", "STRING(254)", opts)).toEqual(
      mismatch("STRING", "STRING(254)"),
    );
  });

  it("shows a TYPE named with the compiler's inline-array prefix as an array (known limit)", () => {
    expect(
      errors(`TYPE __INLINE_ARRAY_X : STRUCT a : INT; END_STRUCT END_TYPE
VAR_GLOBAL g : ARRAY[0..1] OF ARRAY[0..3] OF INT; END_VAR
PROGRAM MAIN
VAR_EXTERNAL g : __INLINE_ARRAY_X; END_VAR
END_PROGRAM`),
    ).toEqual([
      "4:14: Type mismatch for VAR_EXTERNAL 'g' in program 'MAIN': expected 'ARRAY[0..1] OF ARRAY[0..3] OF INT' but found 'ARRAY OF X'",
    ]);
  });
});
