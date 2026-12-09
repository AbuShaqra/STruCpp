// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 98: a bare name two loaded libraries declare takes the first
 * loaded library's declaration, with a warning naming every declaring
 * library, once per name per POU. A qualified `NS.X` does not warn; nor
 * does a name the sources declare or a local hides, nor a library's own
 * references to its own declaration. Generated C++ is unchanged.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { testFileAmbiguousNameWarnings } from "../../src/semantic/ambiguous-library-names.js";

const BUNDLED = discoverStlibs("libs");

const library = (name: string, source: string): StlibArchive => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: name,
    dependencies: [],
  });
  expect(r.errors).toEqual([]);
  return r.archive;
};

const decls = (k: number): string => `VAR_GLOBAL g_X : INT := ${k}; END_VAR
INTERFACE I_X
METHOD M : INT END_METHOD
END_INTERFACE
TYPE ST_X : STRUCT a : INT := ${k}; END_STRUCT; END_TYPE
TYPE E_X : (RED := ${k}, GREEN); END_TYPE
TYPE R_X : INT(0..${k * 10}); END_TYPE
TYPE A_X : INT; END_TYPE
FUNCTION_BLOCK FB_X
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + ${k};
END_FUNCTION_BLOCK
FUNCTION F_X : INT
VAR_INPUT i : INT; END_VAR
F_X := i + ${k};
END_FUNCTION
FUNCTION G_${k} : INT
VAR_INPUT i : INT; END_VAR
VAR s : ST_X; END_VAR
G_${k} := F_X(i) + s.a;
END_FUNCTION
`;

const LA = library("LA", decls(1));
const LB = library("LB", decls(2));
const ON = { features: ["+library_namespaces"] };
const warned = (r: { warnings: { message: string }[] }): string[] =>
  r.warnings.map((w) => w.message).filter((m) => m.includes("ambiguous"));

const LC = library(
  "LC",
  "FUNCTION F_X : INT\nVAR_INPUT i : INT; END_VAR\nF_X := i;\nEND_FUNCTION\n",
);
const libs = [...BUNDLED, LA, LB];
const ambiguity = (
  name: string,
  libraries: string,
  first: string,
  hint: string,
): string =>
  `'${name}' is ambiguous: the libraries ${libraries} declare it, and the bare name takes the ` +
  `declaration of '${first}', the first loaded${hint}`;
const both = (name: string): string =>
  ambiguity(
    name,
    "'LA' and 'LB'",
    "LA",
    `. Write LA.${name} or LB.${name} to choose one`,
  );

const PROGRAM = `PROGRAM Main
VAR fb : FB_X; fb2 : FB_X; s : ST_X; e : E_X := E_X#GREEN; r : R_X; al : A_X; x : INT; END_VAR
fb(i := 1);
x := F_X(1) + F_X(2) + s.a + r + al + G_1(1) + G_2(2);
END_PROGRAM
FUNCTION_BLOCK U EXTENDS FB_X
VAR y : INT; END_VAR
y := F_X(o);
END_FUNCTION_BLOCK
`;

describe("a bare name two libraries declare (item 98)", () => {
  it("warns once per name per POU, naming the library taken and the other", () => {
    const r = compile(PROGRAM, { ...ON, libraries: libs });
    expect(r.errors).toEqual([]);
    expect(
      r.warnings
        .filter((w) => w.message.includes("ambiguous"))
        .map((w) => `${w.line}:${w.column} ${w.message}`),
    ).toEqual([
      `2:10 ${both("FB_X")}`,
      `2:32 ${both("ST_X")}`,
      `2:42 ${both("E_X")}`,
      `2:64 ${both("R_X")}`,
      `2:74 ${both("A_X")}`,
      `4:6 ${both("F_X")}`,
      `6:26 ${both("FB_X")}`,
      `8:6 ${both("F_X")}`,
    ]);
  });

  it("does not change the generated C++", () => {
    const qualified = PROGRAM.replace(/\bFB_X\b/g, "LA.FB_X").replace(
      /\b(ST_X|E_X|R_X|A_X|F_X)\b/g,
      "LA.$1",
    );
    const bare = compile(PROGRAM, { ...ON, libraries: libs });
    const named = compile(qualified, { ...ON, libraries: libs });
    expect(warned(named)).toEqual([]);
    expect(bare.cppCode).toBe(named.cppCode);
    expect(bare.headerCode).toBe(named.headerCode);
  });

  it("does not warn for LA.X or LB.X", () => {
    const r = compile(
      `PROGRAM Main
VAR a : LA.FB_X; b : LB.FB_X; s : LB.ST_X; x : INT; END_VAR
a(i := 1); b(i := 2);
x := LA.F_X(1) + LB.F_X(2) + s.a + LA.g_X;
END_PROGRAM
`,
      { ...ON, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(warned(r)).toEqual([]);
  });

  it("does not warn where the sources or a variable hide the name", () => {
    const r = compile(
      `FUNCTION F_X : INT
VAR_INPUT i : INT; END_VAR
F_X := i;
END_FUNCTION
PROGRAM Main
VAR FB_X : INT; x : INT; END_VAR
FB_X := 1;
x := F_X(FB_X);
END_PROGRAM
`,
      { ...ON, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(warned(r)).toEqual([]);
  });

  it("does not warn for a library's own references to its declarations", () => {
    const r = compile(
      "PROGRAM Main\nVAR x : INT; END_VAR\nx := G_1(1) + G_2(2);\nEND_PROGRAM\n",
      { ...ON, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(warned(r)).toEqual([]);
  });

  it("names only the first library's qualified form for a global or INTERFACE", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_I IMPLEMENTS I_X
METHOD M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT; END_VAR
x := g_X;
END_PROGRAM
`,
      { ...ON, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(warned(r)).toEqual([
      ambiguity(
        "g_X",
        "'LA' and 'LB'",
        "LA",
        ". Write LA.g_X to name it explicitly",
      ),
      ambiguity(
        "I_X",
        "'LA' and 'LB'",
        "LA",
        ". Write LA.I_X to name it explicitly",
      ),
    ]);
  });

  it("warns once for an enumeration value written E#M and E.M", () => {
    const r = compile(
      `FUNCTION F_E : BOOL
F_E := E_X#GREEN = E_X.RED;
END_FUNCTION
`,
      {
        features: ["+library_namespaces", "+enum_dot_qualify"],
        libraries: libs,
      },
    );
    expect(r.errors).toEqual([]);
    expect(
      r.warnings
        .filter((w) => w.message.includes("ambiguous"))
        .map((w) => `${w.line}:${w.column} ${w.message.split(":")[0]}`),
    ).toEqual(["2:8 'E_X' is ambiguous"]);
  });

  it("warns in ACTION bodies, written inside the POU or outside it", () => {
    const r = compile(
      `PROGRAM Main
VAR x : INT; END_VAR
Act();
END_PROGRAM
ACTION Main.Act :
x := F_X(1);
END_ACTION
FUNCTION_BLOCK FB_T
VAR y : INT; END_VAR
Inner();
ACTION Inner :
y := F_X(2);
END_ACTION
END_FUNCTION_BLOCK
`,
      { ...ON, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(
      r.warnings
        .filter((w) => w.message.includes("ambiguous"))
        .map((w) => `${w.line}:${w.column} ${w.message.split(":")[0]}`),
    ).toEqual(["12:6 'F_X' is ambiguous", "6:6 'F_X' is ambiguous"]);
  });

  it("does not warn for an enumeration value of the sources named like a library POU", () => {
    const r = compile(
      `TYPE E_Mine : (gV, F_X); END_TYPE
PROGRAM Main
VAR e : E_Mine := gV; i : (FB_X, ST_X); END_VAR
e := F_X;
i := FB_X;
END_PROGRAM
`,
      { ...ON, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(warned(r)).toEqual([]);
  });

  it("does not warn for a POU's own or inherited ACTION or METHOD named like a library POU", () => {
    const r = compile(
      `PROGRAM Main
VAR x : INT; END_VAR
METHOD F_X : INT
VAR_INPUT i : INT; END_VAR
F_X := 42;
END_METHOD
x := F_X(1);
G_X();
END_PROGRAM
ACTION Main.G_X :
x := 1;
END_ACTION
FUNCTION_BLOCK FB_B
VAR y : INT; END_VAR
METHOD F_X : INT
F_X := 1;
END_METHOD
ACTION g_X :
y := 2;
END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_C EXTENDS FB_B
y := F_X();
g_X();
END_FUNCTION_BLOCK
`,
      {
        features: ["+library_namespaces", "+program_methods"],
        libraries: libs,
      },
    );
    expect(r.errors).toEqual([]);
    expect(warned(r)).toEqual([]);
  });

  it("hides a library name by a METHOD's own variable in that METHOD only", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_T
METHOD M1 : INT
VAR g_X : INT; END_VAR
M1 := g_X;
END_METHOD
METHOD M2 : INT
M2 := g_X;
END_METHOD
END_FUNCTION_BLOCK
`,
      { ...ON, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(
      r.warnings
        .filter((w) => w.message.includes("ambiguous"))
        .map((w) => `${w.line}:${w.column} ${w.message.split(":")[0]}`),
    ).toEqual(["7:7 'g_X' is ambiguous"]);
  });

  it("walks a PROPERTY's GET and SET each with its own variables", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_P
VAR n : INT; END_VAR
PROPERTY P : INT
GET
VAR F_X : INT; END_VAR
P := F_X;
END_GET
SET
n := F_X(P);
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
      { ...ON, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(
      r.warnings
        .filter((w) => w.message.includes("ambiguous"))
        .map((w) => `${w.line}:${w.column} ${w.message.split(":")[0]}`),
    ).toEqual(["9:6 'F_X' is ambiguous"]);
  });

  it("takes an inherited member from the library a namespaced EXTENDS names", () => {
    const q = (k: string): string => `FUNCTION G_S : INT
VAR_INPUT x : INT; END_VAR
G_S := x;
END_FUNCTION
FUNCTION_BLOCK FB_Q_${k}
VAR_INPUT G_S : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := G_S;
END_FUNCTION_BLOCK
`;
    // G_S is LQD.FB_Q_d's input here, not a library's FUNCTION
    const r = compile(
      `FUNCTION_BLOCK FB_U EXTENDS LQD.FB_Q_d
o := G_S + 1;
END_FUNCTION_BLOCK
`,
      {
        ...ON,
        libraries: [...BUNDLED, library("LQC", q("c")), library("LQD", q("d"))],
      },
    );
    expect(r.errors).toEqual([]);
    expect(warned(r)).toEqual([]);
  });

  it("places the warning at a type name inside ARRAY and POINTER", () => {
    const r = compile(
      `PROGRAM Main
VAR a : ARRAY[0..1] OF fb_x; p : POINTER TO ST_X; END_VAR
END_PROGRAM
`,
      { ...ON, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(
      r.warnings
        .filter((w) => w.message.includes("ambiguous"))
        .map((w) => `${w.line}:${w.column} ${w.message.split(":")[0]}`),
    ).toEqual(["2:24 'FB_X' is ambiguous", "2:45 'ST_X' is ambiguous"]);
  });

  it("names every library declaring it", () => {
    const r = compile(
      "PROGRAM Main\nVAR x : INT; END_VAR\nx := F_X(1);\nEND_PROGRAM\n",
      { ...ON, libraries: [...libs, LC] },
    );
    expect(r.errors).toEqual([]);
    expect(warned(r)).toEqual([
      ambiguity(
        "F_X",
        "'LA', 'LB' and 'LC'",
        "LA",
        ". Write LA.F_X, LB.F_X or LC.F_X to choose one",
      ),
    ]);
  });

  it("stays a warning under --strict", () => {
    const r = compile(
      "PROGRAM Main\nVAR x : INT; END_VAR\nx := F_X(1);\nEND_PROGRAM\n",
      { ...ON, strict: true, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(warned(r)).toEqual([both("F_X")]);
  });

  it("adds nothing to the error the feature off gives (item 91)", () => {
    const r = compile(
      "PROGRAM Main\nVAR x : INT; END_VAR\nx := F_X(1);\nEND_PROGRAM\n",
      { libraries: libs },
    );
    expect(r.errors.map((e) => e.message)).toContain(
      "'F_X' is declared by the libraries 'LA' and 'LB': two libraries cannot declare one name unless the feature library_namespaces is on. Rename it in one of them, or load only one",
    );
    expect(warned(r)).toEqual([]);
  });

  it("does not warn for a bundled name a user library replaces, nor for a yielded or standard FUNCTION", () => {
    const mock = library(
      "mocks",
      "FUNCTION_BLOCK TON\nVAR_INPUT IN : BOOL; PT : TIME; END_VAR\nVAR_OUTPUT Q : BOOL; ET : TIME; END_VAR\nQ := IN;\nEND_FUNCTION_BLOCK\n",
    );
    const r = compile(
      `PROGRAM Main
VAR t : TON; d : INT; r : REAL; END_VAR
t(IN := TRUE, PT := T#1S);
d := DAY_OF_WEEK(D#2026-12-08);
r := ROUND(1.5, 0) + ATAN2(1.0, 1.0);
END_PROGRAM
`,
      { ...ON, libraries: [...BUNDLED, mock] },
    );
    expect(r.errors).toEqual([]);
    expect(warned(r)).toEqual([]);
  });

  it("warns in a library being compiled, naming only the first library's qualified form", () => {
    const r = compileStlib(
      [
        {
          source:
            "FUNCTION H : INT\nVAR_INPUT i : INT; END_VAR\nH := F_X(i);\nEND_FUNCTION\n",
          fileName: "lh.st",
        },
      ],
      {
        name: "LH",
        version: "1.0.0",
        namespace: "strucpp",
        dependencies: [LA, LB],
        ...ON,
      },
    );
    expect(r.errors).toEqual([]);
    expect((r.warnings ?? []).map((w) => w.message)).toContain(
      ambiguity(
        "F_X",
        "'LA' and 'LB'",
        "LA",
        ". Write LA.F_X to name it explicitly",
      ),
    );
  });

  it("warns in a --test file, once per TEST", () => {
    const parsed = parseTestFile(
      `TEST 'one'
  VAR f : FB_X; x : INT; END_VAR
  x := F_X(1) + F_X(2);
  ASSERT_EQ(x, F_X(3));
END_TEST
TEST 'two'
  VAR F_X : INT; END_VAR
  ASSERT_EQ(F_X, 0);
END_TEST
TEST 'three'
  ASSERT_EQ(F_X(1), 2);
END_TEST
`,
      "t.test.st",
    );
    expect(parsed.errors).toEqual([]);
    const warnings = testFileAmbiguousNameWarnings(
      parsed.testFile!,
      libs,
      undefined,
      { namespaces: true },
    );
    expect(warnings.map((w) => `${w.line} ${w.message}`)).toEqual([
      `2 ${both("FB_X")}`,
      `3 ${both("F_X")}`,
      `11 ${both("F_X")}`,
    ]);
  });
});

describe("a bare name in an array of arrays (items 94 and 98)", () => {
  it("warns on the element type of an inner ARRAY, and not on a qualified one", () => {
    const r = compile(
      `PROGRAM MAIN
VAR a : ARRAY[0..1] OF ARRAY[0..1] OF ST_X;
b : ARRAY[0..1] OF ARRAY[0..1] OF LB.ST_X; END_VAR
b[0][0].a := 5;
END_PROGRAM`,
      { fileName: "m.st", libraries: [LA, LB], ...ON },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => `${w.line}:${w.column}`)).toEqual(["2:39"]);
    expect(warned(r)[0]).toContain("'ST_X' is ambiguous");
  });

  const NA = library("NA", "VAR_GLOBAL CONSTANT N : INT := 1; END_VAR");
  const NB = library("NB", "VAR_GLOBAL CONSTANT N : INT := 2; END_VAR");

  it("takes a POU's own CONSTANT in an inner bound, as in a plain one", () => {
    const r = compile(
      `FUNCTION_BLOCK FB
VAR CONSTANT N : INT := 3; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..N] OF INT; b : ARRAY[0..N] OF INT; END_VAR
METHOD M
VAR c : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
c[0][3] := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR CONSTANT N : INT := 3; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
a[0][3] := 1;
END_PROGRAM`,
      { fileName: "m.st", libraries: [NA, NB], ...ON },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("warns once in each POU that writes the same inner element", () => {
    const r = compile(
      `PROGRAM MAIN
VAR a : ARRAY[0..1] OF ARRAY[0..1] OF ST_X; c : ARRAY[0..1] OF ST_X; END_VAR
END_PROGRAM
PROGRAM P2
VAR a : ARRAY[0..1] OF ARRAY[0..1] OF ST_X; c : ARRAY[0..1] OF ST_X; END_VAR
END_PROGRAM`,
      { fileName: "m.st", libraries: [LA, LB], ...ON },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => `${w.line}:${w.column}`)).toEqual([
      "2:39",
      "5:39",
    ]);
    expect(warned(r).every((w) => w.includes("'ST_X' is ambiguous"))).toBe(
      true,
    );
  });
});
