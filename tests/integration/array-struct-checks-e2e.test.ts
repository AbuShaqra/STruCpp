// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: ARRAY and STRUCT forms that passed the check and failed in g++: they
 * run with the right values, or the compiler refuses them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = fileURLToPath(
  new URL("../../dialects/twincat3.json", import.meta.url),
);
const SETS: Record<string, Partial<CompileOptions>> = {
  default: {},
  "iec-3": { dialect: "iec-3" },
  twincat3: { dialectFiles: [TWINCAT], dialectIO: nodeDialectIO },
};

const errorsOf = (st: string, set = "default"): string[] =>
  compile(st, SETS[set]).errors.map((e) => e.message);

/** The errors of `st` in every set, which must agree. */
const refused = (st: string): string[] => {
  const [first, ...rest] = Object.keys(SETS).map((set) => errorsOf(st, set));
  for (const other of rest) expect(other).toEqual(first);
  return first!;
};

const compileLibrary = (source: string): ReturnType<typeof compileStlib> =>
  compileStlib([{ source, fileName: "lib.st" }], {
    name: "arrlib",
    version: "1.0.0",
    namespace: "arrlib",
    stNamespace: "ArrLib",
  });
const library = (source: string): StlibArchive => {
  const built = compileLibrary(source);
  expect(built.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
};

let dir = "";
let pch = "";
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-array-checks-"));
  pch = createPCH(dir);
});
afterAll(() => {
  if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
});

/** The values PROGRAM Main leaves in its ARRAY `r`, or the fault that ended it. */
const run = (st: string, options: Partial<CompileOptions> = {}): string => {
  const result = compile(st, { headerFileName: "generated.hpp", ...options });
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath: pch,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `t${count++}`,
    mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  try { p.run(); } catch (const std::exception& e) { std::cout << "fault: " << e.what(); return 0; }
  for (auto& v : p.R) std::cout << static_cast<long long>(v.get()) << " ";
}
`,
  });
};

describe.skipIf(!hasGpp)("a row holding one structure", () => {
  it("fills the first element of its row", () => {
    expect(
      run(`FUNCTION_BLOCK G VAR_INPUT x : INT := 9; END_VAR VAR_OUTPUT q : INT; END_VAR q := x; END_FUNCTION_BLOCK
TYPE S : STRUCT x : INT := 9; END_STRUCT;
  T : ARRAY[0..1,0..0] OF S := [[(x := 1)], [(x := 5)]];
  W : STRUCT f : ARRAY[0..1,0..0] OF S := [[(x := 2)], [(x := 6)]]; END_STRUCT;
END_TYPE
VAR_GLOBAL g : ARRAY[0..1,0..0] OF S := [[(x := 3)], [(x := 7)]]; END_VAR
FUNCTION F : INT VAR a : ARRAY[0..1,0..0] OF S := [[(x := 4)], [(x := 8)]]; END_VAR F := a[1,0].x; END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..1,0..1] OF S := [[(x := 1)], [(x := 5)]]; b : ARRAY[0..1,0..1] OF S := [2([(x := 3)])];
  s : S := (x := 11); c : ARRAY[0..1,0..0] OF S := [[s], [s]]; fb : ARRAY[0..1,0..1] OF G := [[(x := 1)], [(x := 12)]];
  t : T; w : W; r : ARRAY[0..10] OF DINT;
END_VAR
VAR_EXTERNAL g : ARRAY[0..1,0..0] OF S; END_VAR
r[0] := a[0,0].x; r[1] := a[0,1].x; r[2] := a[1,0].x; r[3] := a[1,1].x; r[4] := b[1,0].x;
r[5] := t[1,0].x; r[6] := w.f[1,0].x; r[7] := g[1,0].x; r[8] := F(); r[9] := c[1,0].x;
fb[1,0](); r[10] := fb[1,0].q;
END_PROGRAM
`),
    ).toBe("1 9 5 9 3 5 6 7 8 11 12");
  });

  it("a flat list of structures still fills the array row by row", () => {
    expect(
      run(`TYPE S : STRUCT x : INT := 9; END_STRUCT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1,0..1] OF S := [(x := 1), (x := 5), (x := 6)]; b : ARRAY[0..1,0..1] OF S := [(x := 3)];
  c : ARRAY[0..1,0..1] OF REAL := [1, 2.5]; r : ARRAY[0..4] OF DINT;
END_VAR
r[0] := a[0,1].x; r[1] := a[1,0].x; r[2] := b[0,0].x; r[3] := b[0,1].x; r[4] := REAL_TO_DINT(c[0,1] * 2);
END_PROGRAM
`),
    ).toBe("5 6 3 9 5");
  });
});

/** `s = t` of equal values, then `s <> t` after `change`. */
const compared = (types: string, change: string): string => `${types}
PROGRAM Main
VAR s, t : S; i : INT; r : ARRAY[0..1] OF DINT; END_VAR
IF s = t THEN r[0] := 1; END_IF
${change}
IF s <> t THEN r[1] := 1; END_IF
END_PROGRAM
`;
const NESTED = `TYPE P : STRUCT q : INT; w : ARRAY[0..1] OF INT; END_STRUCT;
  I : ARRAY[0..1] OF P; J : ARRAY[0..1,0..1] OF I; D4 : ARRAY[0..1,0..1,0..1,0..1] OF P;
  PA : ARRAY[0..1] OF REF_TO INT;`;

describe.skipIf(!hasGpp)("= of STRUCTs holding ARRAYs of ARRAYs", () => {
  it.each([
    ["ARRAY[0..1] OF ARRAY[0..1] OF INT", "t.f[1][1] := 3;"],
    ["ARRAY[0..1] OF J", "t.f[1][1,1][0].w[1] := 3;"],
    ["ARRAY[0..1,0..1,0..1,0..1] OF INT", "t.f[1,0,1,0] := 3;"],
    ["ARRAY[0..1] OF D4", "t.f[1][1,0,1,0].q := 3;"],
    ["ARRAY[0..1] OF PA", "t.f[1][0] := REF(i);"],
  ])("compares every element of %s", (type, change) => {
    const types = `${NESTED} S : STRUCT f : ${type}; END_STRUCT; END_TYPE`;
    expect(run(compared(types, change))).toBe("1 1");
  });

  it("compares a library's STRUCT and ARRAY types", () => {
    const lib = library(
      `${NESTED} S : STRUCT f : ARRAY[0..1] OF I; g : D4; END_STRUCT; END_TYPE
FUNCTION LF : INT VAR_INPUT x : INT; END_VAR LF := x; END_FUNCTION
`,
    );
    expect(
      run(compared("", "t.g[1,0,1,0].q := 3;"), { libraries: [lib] }),
    ).toBe("1 1");
    expect(
      run(
        compared(
          "TYPE L4 : D4; S2 : STRUCT f : ARRAY[0..1] OF L4; END_STRUCT; END_TYPE",
          "t.f[1][1,0,1,0].q := 3;",
        ).replace("s, t : S;", "s, t : S2;"),
        { libraries: [lib] },
      ),
    ).toBe("1 1");
  });
});

describe("= of STRUCTs with something uncomparable in an ARRAY of ARRAYs", () => {
  it.each([
    ["G", "holds an instance of FUNCTION_BLOCK 'G' ('f')"],
    ["U", "holds a UNION ('f')"],
  ])("refuses an element of %s", (element, why) => {
    const st = `FUNCTION_BLOCK G VAR x : INT; END_VAR END_FUNCTION_BLOCK
TYPE U : STRUCT OVERLAP z : INT; y : WORD; END_STRUCT; A1 : ARRAY[0..1] OF ${element};
  S : STRUCT f : ARRAY[0..1] OF A1; END_STRUCT; END_TYPE
PROGRAM Main VAR s, t : S; b : BOOL; END_VAR b := s = t; END_PROGRAM
`;
    expect(errorsOf(st)).toEqual([
      `= cannot compare two values of S, which ${why}; compare its members`,
    ]);
  });
});

describe("a STRUCT with two members of one name", () => {
  const main = "PROGRAM Main VAR s : S; END_VAR END_PROGRAM\n";
  it.each([
    ["x : INT; X : REAL;", "X"],
    ["a, a : INT;", "a"],
  ])("is refused: %s", (members, name) => {
    const type = `TYPE S : STRUCT ${members} END_STRUCT; END_TYPE\n`;
    const message = `Duplicate member '${name}' in STRUCT 'S'`;
    expect(refused(type + main)).toEqual([message]);
    // One nothing uses, where every declaration is compiled
    expect(errorsOf(`${type}PROGRAM Main END_PROGRAM\n`)).toEqual([message]);
    expect(compileLibrary(type).errors.map((e) => e.message)).toEqual([
      message,
    ]);
  });

  it("is refused beside inherited members, one error for each", () => {
    const base = "TYPE Base : STRUCT x : INT; END_STRUCT; END_TYPE\n";
    const derived =
      "TYPE S EXTENDS Base : STRUCT x : INT; b, b : INT; END_STRUCT; END_TYPE\n";
    const messages = (st: string, libraries: StlibArchive[]): string[] =>
      compile(st, { ...SETS.twincat3, libraries }).errors.map((e) => e.message);
    const expected = [
      "Field 'x' of STRUCT 'S' is already inherited from 'Base'",
      "Duplicate member 'b' in STRUCT 'S'",
    ];
    expect(messages(base + derived + main, [])).toEqual(expected);
    expect(messages(derived + main, [library(base)])).toEqual(expected);
  });
});

describe("an index on what is no ARRAY", () => {
  const notArray = (path: string, what: string): string =>
    `Cannot index '${path}': ${what} is not an ARRAY`;
  const INT = "a value of type 'INT'";

  it("is refused for every kind of variable", () => {
    expect(
      refused(`TYPE S1 : STRUCT x : INT; END_STRUCT; E1 : (e0, e1); A1 : ARRAY[0..1] OF INT; AL : INT; END_TYPE
FUNCTION_BLOCK G VAR_OUTPUT q : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION F : INT VAR_INPUT x : INT; END_VAR F := x; F[0] := 1; END_FUNCTION
VAR_GLOBAL gg : INT; END_VAR
PROGRAM Main
VAR i : INT; b : BOOL; rl : REAL; ali : AL; en : E1; s : S1; fb : G; a : ARRAY[0..1] OF INT; aa : ARRAY[0..1] OF A1; r : REF_TO INT; END_VAR
VAR_EXTERNAL gg : INT; END_VAR
i[0] := 3; b := b[0]; rl := rl[0]; i := ali[0]; i := en[0]; i := s[0].x; i := s.x[0]; i := gg[0];
fb[7](); i := fb.q[1]; i := a[0][0]; i := aa[0][1][0]; i := r^[0]; i := r[0]; i := F(i[1]);
END_PROGRAM
`).sort(),
    ).toEqual(
      [
        notArray("F", INT),
        notArray("i", INT),
        notArray("b", "a value of type 'BOOL'"),
        notArray("rl", "a value of type 'REAL'"),
        notArray("ali", INT),
        notArray("en", "a value of type 'E1'"),
        notArray("s", "a value of type 'S1'"),
        notArray("s.x", INT),
        notArray("gg", INT),
        notArray("fb", "an instance of FUNCTION_BLOCK 'G'"),
        notArray("fb.q", INT),
        notArray("a[...]", INT),
        notArray("aa[...][...]", INT),
        notArray("r^", INT),
        "Cannot index 'r': a REF_TO takes no index; dereference it with ^ first",
        notArray("i", INT),
      ].sort(),
    );
  });

  it("is refused in every statement, argument and initial value", () => {
    expect(
      refused(`FUNCTION F : INT VAR_IN_OUT x : INT; END_VAR VAR_OUTPUT y : INT; END_VAR F := x; END_FUNCTION
PROGRAM Main
VAR i, j : INT; a : ARRAY[0..1] OF INT; k : INT := i[0]; END_VAR
CASE i[0] OF 1: j := 2; END_CASE;
WHILE i[1] > 2 DO j := 2; END_WHILE;
REPEAT j := 1; UNTIL i[2] = 1 END_REPEAT;
FOR j := i[3] TO i[4] BY i[5] DO a[0] := j; END_FOR;
IF i[6] = 1 THEN j := 1; ELSIF i[7] = 2 THEN j := 3; END_IF;
a[i[8]] := 1; j := ABS(i[9]); j := -(i[10]); F(x := i[11], y => i[12]);
END_PROGRAM
`),
    ).toEqual(Array(14).fill(notArray("i", INT)));
  });

  it("is refused in a METHOD, a derived block and a PROPERTY", () => {
    expect(
      errorsOf(
        `FUNCTION_BLOCK G
VAR z : INT; a : ARRAY[0..1] OF INT; END_VAR
METHOD PUBLIC M : INT z[0] := 1; M := THIS^.z[0] + THIS^.a[0,1]; END_METHOD
PROPERTY PUBLIC P : INT GET P := z[0]; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK H EXTENDS G z[1] := 1; a[0,1] := 1; END_FUNCTION_BLOCK
PROGRAM Main VAR h : H; i : INT; END_VAR h(); i := h.M() + h.P; END_PROGRAM
`,
        "twincat3",
      ).sort(),
    ).toEqual([
      "'THIS.a' has 1 dimension but is indexed with 2 indices.",
      "'a' has 1 dimension but is indexed with 2 indices.",
      notArray("THIS.z", INT),
      notArray("z", INT),
      notArray("z", INT),
      notArray("z", INT),
    ]);
  });

  it("counts the indices of a result, an ARRAY[*] and a POINTER TO", () => {
    expect(
      errorsOf(`TYPE A1 : ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : A1 F[0,1] := 1; END_FUNCTION
FUNCTION W : INT VAR_IN_OUT v : ARRAY[*,*] OF INT; END_VAR v[0] := 1; v[0,1][0] := 1; END_FUNCTION
PROGRAM Main VAR p : POINTER TO INT; i : INT := 1; q : POINTER TO A1; END_VAR
i := p[0,1]; i := q^[0,1]; i := p[0]; i := q^[1];
END_PROGRAM
`).sort(),
    ).toEqual([
      "'F' has 1 dimension but is indexed with 2 indices.",
      "'q^' has 1 dimension but is indexed with 2 indices.",
      "'v' has 2 dimensions but is indexed with 1 index.",
      "Cannot index 'p': a POINTER TO takes one index, not 2",
      notArray("v[...]", INT),
    ]);
  });

  it("is refused for a library's types", () => {
    const lib =
      library(`TYPE LA : ARRAY[0..1] OF INT; LS : STRUCT x : INT; a : LA; END_STRUCT; END_TYPE
FUNCTION_BLOCK LB VAR_OUTPUT q : INT; a : LA; END_VAR q := 1; END_FUNCTION_BLOCK
`);
    const result = compile(
      `PROGRAM Main
VAR s : LS; a : LA; b : LB; m : ARRAY[0..1] OF LB; i : INT; END_VAR
i := s.a[0] + a[1] + b.a[0] + m[0].a[1];
i := s.x[0]; i := a[0][1]; i := a[0,1]; i := b.q[0]; b[0](); i := m[0].q[1];
END_PROGRAM
`,
      { libraries: [lib] },
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      notArray("s.x", INT),
      notArray("a[...]", INT),
      "'a' has 1 dimension but is indexed with 2 indices.",
      notArray("b.q", INT),
      notArray("b", "an instance of FUNCTION_BLOCK 'LB'"),
      notArray("m[...].q", INT),
    ]);
  });
});

describe("a structure or a list for a single value", () => {
  const structure = (what: string): string =>
    `(name := value, ...) initialises a STRUCT or FUNCTION_BLOCK, not ${what}`;
  const LIST = "Cannot assign an array to a single value";
  const TYPES = `TYPE E1 : (e0, e1); SR : INT(0..5); AL : INT; S1 : STRUCT f : INT; END_STRUCT; END_TYPE
INTERFACE IQ END_INTERFACE
FUNCTION_BLOCK G VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK
`;
  const main = (declaration: string): string =>
    `${TYPES}PROGRAM Main VAR ${declaration} END_VAR END_PROGRAM\n`;

  it.each([
    ["INT", "INT"],
    ["AL", "INT"],
    ["STRING", "STRING"],
    ["TIME", "TIME"],
    ["E1", "E1"],
    ["SR", "SR"],
  ])("is refused for %s", (type, shown) => {
    const message = structure(`a value of type '${shown}'`);
    expect(refused(main(`x : ${type} := (a := 1);`))).toEqual([message]);
    expect(refused(main(`x : ARRAY[0..1] OF ${type} := [(a := 1)];`))).toEqual([
      message,
    ]);
    expect(refused(main(`x : ${type} := [1];`))).toEqual([LIST]);
  });

  it("is refused for an interface and a POINTER TO", () => {
    expect(refused(main("x : IQ := (a := 1); y : IQ := [1];"))).toEqual([
      structure("a variable of INTERFACE 'IQ'"),
      LIST,
    ]);
    expect(
      errorsOf(
        main("x : POINTER TO INT := (a := 1); y : POINTER TO INT := [1];"),
      ),
    ).toEqual([structure("a POINTER TO"), LIST]);
  });

  it("is refused in members, inputs, TYPE defaults, locals and globals", () => {
    const INT = structure("a value of type 'INT'");
    expect(refused(main("x : S1 := (f := (a := 1));"))).toEqual([INT]);
    expect(refused(main("x : S1 := (f := [1, 2]);"))).toEqual([LIST]);
    expect(refused(main("x : G := (i := (a := 1));"))).toEqual([INT]);
    expect(refused(main("x : ARRAY[0..1] OF INT := [2((a := 1))];"))).toEqual([
      INT,
    ]);
    const used = "PROGRAM Main VAR x : T; i : INT; END_VAR END_PROGRAM\n";
    expect(refused(`TYPE T : INT := (a := 1); END_TYPE ${used}`)).toEqual([
      INT,
    ]);
    expect(
      refused(
        `TYPE T : STRUCT f : INT := (a := 1); g : INT := [4]; END_STRUCT; END_TYPE ${used}`,
      ),
    ).toEqual([LIST, INT]);
    expect(
      errorsOf(
        `VAR_GLOBAL g : INT := [4]; END_VAR FUNCTION F : INT VAR x : INT := (a := 1); END_VAR END_FUNCTION ${main("i : INT;")}`,
      ).sort(),
    ).toEqual([INT, LIST].sort());
  });

  it("one list too many keeps its own message", () => {
    expect(refused(main("x : ARRAY[0..1] OF INT := [[1], [2]];"))).toEqual([
      expect.stringContaining("is nested 2 levels deep"),
    ]);
  });
});

describe("a REAL literal for an integer", () => {
  const REALS = `TYPE S1 : STRUCT f : INT; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_INPUT t : ARRAY[0..1] OF INT; END_VAR F := t[1]; END_FUNCTION
FUNCTION K : INT VAR_INPUT v : INT; END_VAR K := v; END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..1] OF INT := [1, 2.5]; b : ARRAY[0..1,0..1] OF INT := [[1, 3.5], [3, 4]];
  c : ARRAY[0..1] OF INT := [1, -4.5]; d : ARRAY[0..1,0..1,0..1,0..1] OF INT := [1, 5.5];
  w : ARRAY[0..1] OF WORD := [1, 6.5]; s : S1 := (f := 7.5); x : INT := 8.5; r : ARRAY[0..11] OF DINT;
END_VAR
r[0] := a[1]; r[1] := b[0,1]; r[2] := c[1]; r[3] := d[0,0,0,1]; r[4] := w[1]; r[5] := s.f; r[6] := x;
x := 9.5; r[7] := x; a := [1, 10.5]; r[8] := a[1]; r[9] := F([1, 11.5]); r[10] := K(12.5); x := LREAL#13.5; r[11] := x;
END_PROGRAM
`;

  it.skipIf(!hasGpp)("is cut toward zero, with a warning by default", () => {
    expect(run(REALS)).toBe("2 3 -4 5 6 7 8 9 10 11 12 13");
    expect(compile(REALS).warnings.map((w) => w.message)).toEqual([
      ...Array(4).fill("Implicit narrowing conversion from REAL to INT"),
      "Implicit narrowing conversion from REAL to WORD",
      ...Array(6).fill("Implicit narrowing conversion from REAL to INT"),
      "Implicit narrowing conversion from LREAL to INT",
    ]);
  });

  it("is an error under a dialect profile", () => {
    const expected = [
      ...Array(4).fill("Cannot assign REAL to INT"),
      "Cannot assign REAL to WORD",
      ...Array(6).fill("Cannot assign REAL to INT"),
      "Cannot assign LREAL to INT",
    ];
    expect(errorsOf(REALS, "iec-3")).toEqual(expected);
    expect(errorsOf(REALS, "twincat3")).toEqual(expected);
  });

  it("in a TYPE's default, a subrange and a local is graded the same", () => {
    const st = `TYPE T1 : INT := 1.5; SR : INT(0..5); END_TYPE
FUNCTION F : INT VAR x : INT := 2.5; END_VAR F := x; END_FUNCTION
PROGRAM Main VAR a : T1; b : SR := 3.5; i : INT; END_VAR i := F(); END_PROGRAM
`;
    expect(errorsOf(st)).toEqual([]);
    expect(errorsOf(st, "iec-3")).toEqual(
      Array(3).fill("Cannot assign REAL to INT"),
    );
  });
});

describe("a list in a statement or an argument", () => {
  const TOO_MANY = (name: string, count: number, holds: number): string =>
    `Initializer for '${name}' has ${count} values but the array holds ${holds}. The extra values would be discarded.`;
  const TYPES = `TYPE A1 : ARRAY[0..1] OF INT; S1 : STRUCT f : A1; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_INPUT t : A1; END_VAR F := t[1]; END_FUNCTION
FUNCTION_BLOCK G VAR_INPUT t : A1; END_VAR VAR_OUTPUT q : INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT u : A1; END_VAR M := u[1]; END_METHOD
q := t[1]; END_FUNCTION_BLOCK
`;
  const main = (body: string): string => `${TYPES}PROGRAM Main
VAR a : ARRAY[0..1] OF INT; b : ARRAY[0..1,0..1] OF INT; aa : ARRAY[0..1] OF A1; m : ARRAY[0..1,0..1] OF A1;
  s : S1; x : INT; g : G; k : A1 := [6, 7]; c : BOOL; r : ARRAY[0..9] OF DINT; END_VAR
${body}
END_PROGRAM
`;

  it("must fit the ARRAY it is stored in", () => {
    expect(refused(main("a := [1, 2, 3];"))).toEqual([TOO_MANY("a", 3, 2)]);
    expect(refused(main("b := [[1, 2, 9], [3, 4]];"))).toEqual([
      TOO_MANY("b", 3, 2),
    ]);
    expect(refused(main("s.f := [1, 2, 3]; aa[0] := [1, 2, 3];"))).toEqual([
      TOO_MANY("s.f", 3, 2),
      TOO_MANY("aa[...]", 3, 2),
    ]);
    expect(refused(main("a := [[1, 2], [3, 4]];"))).toEqual([
      expect.stringContaining("is nested 2 levels deep"),
    ]);
    expect(
      refused(`TYPE A1 : ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : A1 F := [1, 2, 3]; END_FUNCTION
PROGRAM Main VAR a : A1; END_VAR a := F(); END_PROGRAM
`),
    ).toEqual([TOO_MANY("F", 3, 2)]);
  });

  it("must fit the input it is passed to", () => {
    expect(
      refused(
        main("x := F([1, 2, 3]); g(t := [1, 2, 3]); x := g.M([1, 2, 3]);"),
      ),
    ).toEqual([TOO_MANY("t", 3, 2), TOO_MANY("t", 3, 2), TOO_MANY("u", 3, 2)]);
    expect(refused(main("a := SEL(c, a, [1, 2, 3]);"))).toEqual([
      TOO_MANY("SEL", 3, 2),
    ]);
  });

  it("is refused where no ARRAY takes it", () => {
    const NO_VALUE =
      "An array literal '[...]' has no value of its own: store it in an array variable first";
    expect(refused(main("x := [1]; s := [1];"))).toEqual([
      "Cannot assign an array to a single value",
      "Cannot assign an array to S1",
    ]);
    expect(refused(main("a := MOVE([1, 2]); x := LEN(['a']);"))).toEqual([
      "'MOVE' cannot take an array literal; store it in an array variable first",
      "'LEN' cannot take an array literal; store it in an array variable first",
    ]);
    expect(
      refused(main("x := [1] + 1; x := -[1]; IF [TRUE] THEN x := 1; END_IF")),
    ).toEqual([NO_VALUE, NO_VALUE, NO_VALUE]);
  });

  it.skipIf(!hasGpp)("fills the ARRAY as an initial value does", () => {
    expect(
      run(
        main(`a := [1, 2]; r[0] := a[1]; b := [[1], [3, 4]]; r[1] := b[1,1]; b := [4(9)]; r[2] := b[1,0];
aa := [[1, 2], [3, 4]]; r[3] := aa[1][1]; aa := [k, [8, 9]]; r[4] := aa[0][1] + aa[1][0];
m := [[1, 2], [3, 4], [5, 6]]; r[5] := m[1,0][1]; m := [[k, k], [k, k]]; r[6] := m[1,1][0];
r[7] := F([1, 3]); g(t := [1, 4]); r[8] := g.q; a := SEL(TRUE, a, [1, 5]); r[9] := a[1];`),
      ),
    ).toBe("2 4 9 4 15 6 6 3 4 5");
  });
});

describe("STRUCT values in operators, selections and conversions", () => {
  const main = (body: string): string => `TYPE S1 : STRUCT a : INT; END_STRUCT;
  S2 : STRUCT a : INT; n : S1; END_STRUCT; U1 : STRUCT OVERLAP a : INT; w : WORD; END_STRUCT; END_TYPE
FUNCTION_BLOCK G END_FUNCTION_BLOCK
FUNCTION F : S1 F.a := 7; END_FUNCTION
PROGRAM Main
VAR s, s0 : S1 := (a := 3); t : S2; u, v : U1; g : G; b : BOOL; i : INT; p : REF_TO S1; e : ARRAY[0..1] OF S1; r : ARRAY[0..4] OF DINT; END_VAR
${body}
END_PROGRAM
`;

  it("have no order and no arithmetic", () => {
    expect(
      refused(
        main(
          "b := s < s0; b := t.n >= e[0]; b := u > v; s := s + s0; s := -s;",
        ),
      ),
    ).toEqual([
      "< cannot order values of S1; compare its members",
      ">= cannot order values of S1; compare its members",
      "> cannot order values of U1; compare its members",
      "Operator '+' does not apply to S1",
      "Operator '-' does not apply to S1",
    ]);
  });

  it("are selected from one type only", () => {
    expect(
      refused(
        main(
          "s := SEL(b, s, t); s := MUX(1, s, t); s := SEL(b, s, 1); u := SEL(b, u, s);",
        ),
      ),
    ).toEqual([
      "'SEL' mixes S1 and S2; a selection takes one type",
      "'MUX' mixes S1 and S2; a selection takes one type",
      "'SEL' mixes S1 and INT; a selection takes one type",
      "'SEL' mixes U1 and S1; a selection takes one type",
    ]);
  });

  it("are no bounds of a FOR loop", () => {
    expect(
      refused(main("FOR i := s TO t.n BY 1 DO r[0] := i; END_FOR")).map(
        (m) => m.split(" of type ")[0],
      ),
    ).toEqual(["FOR start value", "FOR end value"]);
  });

  it("are not converted", () => {
    expect(
      refused(main("i := DINT_TO_INT(s); i := TO_INT(s); i := TO_INT(g);")),
    ).toEqual([
      "Argument 'IN' of 'DINT_TO_INT' is of type S1: a conversion takes one value; convert a member",
      "Argument 'IN' of 'TO_INT' is of type S1: a conversion takes one value; convert a member",
      "Argument 'IN' of 'TO_INT' is an instance of G: a conversion takes one value; convert one it gives",
    ]);
  });

  it.skipIf(!hasGpp)("of one type are selected", () => {
    expect(
      run(
        main(`e[1].a := 5; t.n.a := 6; s := SEL(TRUE, s, e[1]); r[0] := s.a; s := MUX(1, s, t.n); r[1] := s.a;
s := SEL(TRUE, s, F()); r[2] := s.a; p := REF(s0); s := SEL(TRUE, s, p^); r[3] := s.a; r[4] := TO_INT(s.a);`),
      ),
    ).toBe("5 6 7 3 3");
  });
});

describe("an ARRAY[*] stored in a fixed ARRAY", () => {
  const LENGTHS = "fault: Array lengths differ in a whole-array assignment";

  it.skipIf(!hasGpp)("copies the elements in order", () => {
    expect(
      run(`TYPE A1 : ARRAY[0..1] OF INT; S1 : STRUCT f : A1; END_STRUCT; END_TYPE
FUNCTION G : INT VAR_INPUT x : A1; END_VAR G := x[1]; END_FUNCTION
FUNCTION_BLOCK H VAR_IN_OUT v : ARRAY[*] OF INT; END_VAR VAR m : A1; END_VAR VAR_OUTPUT q : INT; END_VAR m := v; q := m[1]; END_FUNCTION_BLOCK
FUNCTION Res : A1 VAR_IN_OUT v : ARRAY[*] OF INT; END_VAR Res := v; END_FUNCTION
FUNCTION Loc : INT VAR_INPUT v : ARRAY[*] OF INT; END_VAR VAR t : ARRAY[5..6] OF INT := v; s : S1; d : ARRAY[0..1] OF DINT; END_VAR
s.f := v; d := v; Loc := t[6] + s.f[1] + DINT_TO_INT(d[1]); END_FUNCTION
FUNCTION Arg : INT VAR_IN_OUT v : ARRAY[*] OF INT; END_VAR Arg := G(v); END_FUNCTION
FUNCTION Sel2 : INT VAR_IN_OUT v, w : ARRAY[*] OF INT; END_VAR VAR t : A1; END_VAR t := SEL(TRUE, v, w); Sel2 := t[1]; END_FUNCTION
FUNCTION Two : INT VAR_IN_OUT v : ARRAY[*,*] OF INT; w : ARRAY[*,*,*] OF INT; END_VAR VAR t : ARRAY[1..2,1..2] OF INT; u : ARRAY[1..2,0..0,3..4] OF INT; END_VAR
t := v; u := w; Two := t[2,1] * 10 + u[2,0,4]; END_FUNCTION
PROGRAM Main
VAR a : A1 := [3, 4]; c : A1 := [5, 6]; h : H; b : ARRAY[0..1,0..1] OF INT := [3, 4, 5, 6];
  d : ARRAY[0..1,0..0,0..1] OF INT := [1, 2, 3, 4]; x : A1; r : ARRAY[0..5] OF DINT; END_VAR
x := Res(a); r[0] := x[1]; h(v := a); r[1] := h.q; r[2] := Loc(a); r[3] := Arg(a); r[4] := Sel2(a, c); r[5] := Two(b, d);
END_PROGRAM
`),
    ).toBe("4 4 12 4 6 54");
  });

  it.skipIf(!hasGpp)("of another length is a fault", () => {
    const st = (
      store: string,
    ): string => `TYPE A1 : ARRAY[0..1] OF INT; END_TYPE
FUNCTION G : INT VAR_INPUT x : A1; END_VAR G := x[1]; END_FUNCTION
FUNCTION F : INT VAR_IN_OUT v : ARRAY[*] OF INT; END_VAR VAR t : A1; END_VAR ${store} END_FUNCTION
PROGRAM Main VAR a : ARRAY[0..2] OF INT; r : ARRAY[0..0] OF DINT; END_VAR r[0] := F(a); END_PROGRAM
`;
    expect(run(st("t := v;"))).toBe(LENGTHS);
    expect(run(st("F := G(v);"))).toBe(LENGTHS);
  });

  it.skipIf(!hasGpp)("is checked against a subrange element", () => {
    expect(
      run(`TYPE SR : INT(0..5); END_TYPE
FUNCTION F : INT VAR_IN_OUT v : ARRAY[*] OF INT; END_VAR VAR t : ARRAY[0..1] OF SR; END_VAR t := v; F := t[1]; END_FUNCTION
PROGRAM Main VAR a : ARRAY[0..1] OF INT := [3, 9]; r : ARRAY[0..0] OF DINT; END_VAR r[0] := F(a); END_PROGRAM
`),
    ).toBe("fault: Value 9 outside 0..5 stored in T in F, line 2");
  });

  it("of another rank or element type is refused", () => {
    expect(
      refused(`TYPE S1 : STRUCT x : INT; END_STRUCT; END_TYPE
FUNCTION G : INT VAR_INPUT x : ARRAY[0..1] OF STRING; END_VAR END_FUNCTION
FUNCTION F : INT VAR_IN_OUT v : ARRAY[*] OF INT; w : ARRAY[*] OF S1; END_VAR
VAR t : ARRAY[0..1,0..0] OF INT; u : ARRAY[0..1] OF INT; b : BOOL; END_VAR
t := v; u := w; F := G(v); t := SEL(b, t, v); END_FUNCTION
PROGRAM Main VAR a : ARRAY[0..1] OF INT; b : ARRAY[0..1] OF S1; i : INT; END_VAR i := F(a, b); END_PROGRAM
`),
    ).toEqual([
      "Cannot store ARRAY[*] OF INT in a variable of type ARRAY[0..1, 0..0] OF INT; the number of dimensions differs",
      "Cannot store ARRAY[*] OF S1 in a variable of type ARRAY[0..1] OF INT",
      "Cannot store ARRAY[*] OF INT in input 'x' of type ARRAY[0..1] OF STRING",
      "'SEL' mixes ARRAYs of 2 and 1 dimensions; a selection takes one type",
    ]);
  });
});

describe.skipIf(!hasGpp)("lists that stay accepted", () => {
  it("beside values, and in calls of blocks and FUNCTIONs named like standard ones", () => {
    expect(
      run(`TYPE T : ARRAY[0..1] OF INT; S1 : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK B VAR_INPUT i : T; s : S1; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC LEN : INT VAR_INPUT i : T; END_VAR LEN := i[1]; END_METHOD
METHOD PUBLIC X : INT X := LEN([3, 4]); END_METHOD
o := i[1]; END_FUNCTION_BLOCK
PROGRAM Main
VAR k : T := [4, 5]; d : ARRAY[0..1,0..1] OF T := [k, [1, 2], [3]]; e : ARRAY[0..1,0..1,0..1] OF T;
  to_int : B; sel : B; m : ARRAY[0..1] OF B; x : S1; r : ARRAY[0..7] OF DINT; END_VAR
r[0] := d[0,0][1]; r[1] := d[1,0][0]; e := [[1, 2], k, [5, 6], k, [9, 1]]; r[2] := e[0,1,0][1]; r[3] := e[1,0,0][0];
to_int(i := [1, 2]); r[4] := to_int.o; sel([1, 6], x); r[5] := sel.o; m[1](i := [1, 7]); r[6] := m[1].o; r[7] := sel.X();
END_PROGRAM
`),
    ).toBe("5 3 6 9 2 6 7 4");
  });
});
