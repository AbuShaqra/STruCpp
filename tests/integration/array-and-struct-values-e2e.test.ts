// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of the values ARRAYs and STRUCTs take: subrange checks of initial
 * values, lists and copies, and the defaults of what an initializer omits.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const SETS: Array<[string, Record<string, unknown>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", { features: FEATURES }],
];

const library = (source: string): StlibArchive => {
  const built = compileStlib([{ fileName: "la.st", source }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
    stNamespace: "LA",
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
};

describe.skipIf(!hasGpp)("values of ARRAYs and STRUCTs (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-values-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  let programs = 0;
  const build = (
    source: string,
    mainCode: string,
    options: Record<string, unknown>,
  ): string => {
    const r = compile(source, { ...options, headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `values_${programs++}`,
      mainCode: `#include <iostream>\nint main() {\n${mainCode}\n}\n`,
    }).trim();
  };

  /** What each FUNCTION_BLOCK, built and run once, faults with ("ok" for none). */
  const faults = (
    source: string,
    blocks: readonly string[],
    options: Record<string, unknown> = {},
  ): string[] =>
    build(
      source,
      blocks
        .map(
          (b) =>
            `  try { strucpp::${b} f; f(); std::cout << "ok\\n"; } catch (const std::exception& e) { std::cout << e.what() << "\\n"; }`,
        )
        .join("\n"),
      options,
    ).split("\n");

  /** The elements of `r` after one run of PROGRAM Main. */
  const values = (
    source: string,
    options: Record<string, unknown> = {},
  ): string =>
    build(
      source,
      `  strucpp::Program_MAIN p; p.run();
  for (auto& v : p.R) std::cout << static_cast<long long>(v.get()) << " ";`,
      options,
    );

  const SUBRANGES = `TYPE SR : INT(1..5); SW : INT(1..9); S : STRUCT a : SR; b : ARRAY[0..1] OF SR; END_STRUCT;
T : ARRAY[0..1] OF SR; A : ARRAY[0..1] OF INT; END_TYPE
FUNCTION FL : INT VAR_INPUT n : INT; END_VAR VAR x : SR := n; END_VAR FL := x; END_FUNCTION
FUNCTION FO : INT VAR_OUTPUT q : INT; END_VAR q := 9; END_FUNCTION
FUNCTION FW : INT VAR_OUTPUT q : SW; END_VAR q := 9; END_FUNCTION
FUNCTION FA : A FA[0] := 1; FA[1] := 9; END_FUNCTION
`;
  const block = (name: string, vars: string, body = ""): string =>
    `FUNCTION_BLOCK ${name} VAR n : INT := 9; ${vars} END_VAR\n${body}\nEND_FUNCTION_BLOCK\n`;

  it.each(SETS)(
    "faults at an initial value outside its subrange (%s)",
    (_, options) => {
      const cases: Array<[string, string]> = [
        ["x : SR := n;", "X"],
        ["x : S := (a := n);", "X.A"],
        ["x : S := (b := [1, n]);", "X.B"],
        ["x : ARRAY[0..1] OF SR := [1, n];", "X"],
        ["x : ARRAY[0..1,0..1] OF SR := [[1, 1], [2, n]];", "X"],
        ["x : ARRAY[0..1] OF T := [[1, 1], [2, n]];", "X"],
        ["x : ARRAY[0..1] OF S := [(a := 1), (a := n)];", "X.A"],
        ["a : ARRAY[0..1] OF INT := [1, 9]; x : ARRAY[0..1] OF SR := a;", "X"],
        ["x, y : SR := (n);", "X, Y"],
      ];
      const source = cases.map(([vars], i) => block(`FB${i}`, vars)).join("");
      expect(
        faults(
          SUBRANGES +
            source +
            block("FBL", "r : INT;", "r := FL(9);") +
            block(
              "FBK",
              "m : INT := 3; x : SR := m; y : S := (a := m, b := [m]); z : ARRAY[0..1] OF SR := [m, m];",
            ),
          [...cases.map((_c, i) => `FB${i}`), "FBL", "FBK"],
          options,
        ),
      ).toEqual([
        ...cases.map(
          ([, name], i) =>
            `Value 9 outside 1..5 stored in ${name} in FB${i}, line ${7 + 3 * i}`,
        ),
        "Value 9 outside 1..5 stored in X in FL, line 3",
        "ok",
      ]);
    },
    180_000,
  );

  it.each(SETS)(
    "faults at a list, a captured output and a returned ARRAY (%s)",
    (_, options) => {
      const cases: Array<[string, string, string]> = [
        ["x : ARRAY[0..1] OF SR;", "x := [1, n];", "X"],
        ["x : S;", "x.b := ([1, n]);", "X.B"],
        ["x : SR;", "FO(q => x);", "X"],
        ["x : ARRAY[0..1] OF SR;", "FO(q => x[1]);", "X"],
        ["x : S;", "FW(q => x.a);", "X.A"],
        ["x : ARRAY[0..1] OF SR;", "x := FA();", "X"],
      ];
      const got = faults(
        SUBRANGES +
          cases.map(([v, body], i) => block(`FB${i}`, v, body)).join("") +
          block(
            "FBK",
            "m : INT := 3; x : ARRAY[0..1] OF SR; y : SR;",
            "x := [m, m]; x := x;",
          ),
        [...cases.map((_c, i) => `FB${i}`), "FBK"],
        options,
      );
      expect(got).toEqual([
        ...cases.map(
          ([, , name], i) =>
            `Value 9 outside 1..5 stored in ${name} in FB${i}, line ${8 + 3 * i}`,
        ),
        "ok",
      ]);
    },
    180_000,
  );

  it.each(SETS.filter(([name]) => name !== "iec-3"))(
    "faults at a copied in/out, a PROPERTY's SET and SEL (%s)",
    (_, options) => {
      const source = `${SUBRANGES}FUNCTION IO : INT VAR_IN_OUT q : INT; END_VAR q := 9; END_FUNCTION
FUNCTION IR : INT VAR_IN_OUT q : SR; END_VAR IR := q; END_FUNCTION
FUNCTION_BLOCK BR VAR_IN_OUT q : SR; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK P VAR m : INT; k : T; END_VAR
PROPERTY PS : SR GET PS := 1; END_GET SET m := PS; END_SET END_PROPERTY
PROPERTY PT : T GET PT := k; END_GET SET k := PT; END_SET END_PROPERTY
END_FUNCTION_BLOCK
${block("FB0", "x : SR;", "IO(q := x);")}${block("FB1", "", "IR(q := n);")}${block("FB2", "b : BR;", "b(q := n);")}
${block("FB3", "f : P;", "f.PS := n;")}${block("FB4", "f : P; a : A := [1, 9];", "f.PT := a;")}`;
      const got = faults(source, ["FB0", "FB1", "FB2", "FB3", "FB4"], options);
      expect(got.map((l) => l.replace(/ in \w+(\.\w+)?, line.*/, ""))).toEqual(
        ["X", "Q", "Q", "PS", "PT"].map(
          (name) => `Value 9 outside 1..5 stored in ${name}`,
        ),
      );
    },
    180_000,
  );

  it("faults for a library's subranges, blocks and FUNCTIONs", () => {
    const la =
      library(`TYPE LSR : INT(1..5); LS : STRUCT a : LSR; b : ARRAY[0..1] OF LSR; END_STRUCT; END_TYPE
FUNCTION LF : INT VAR_INPUT n : INT; END_VAR VAR x : LSR := n; END_VAR LF := x; END_FUNCTION
FUNCTION LO : INT VAR_OUTPUT q : INT; END_VAR q := 9; END_FUNCTION
FUNCTION_BLOCK LP VAR m : INT; END_VAR
PROPERTY P : LSR GET P := 1; END_GET SET m := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`);
    const got = faults(
      block("FB0", "x : LS := (a := n);") +
        block("FB1", "x : LS := (b := [n]);") +
        block("FB2", "x : ARRAY[0..1] OF LSR := [n];") +
        block("FB3", "x : LSR;", "LO(q => x);") +
        block("FB4", "f : LP;", "f.P := n;") +
        block("FB5", "r : INT;", "r := LF(9);"),
      ["FB0", "FB1", "FB2", "FB3", "FB4", "FB5"],
      { libraries: [la] },
    );
    expect(got.map((l) => l.replace(/ in \w+(\.\w+)?, line.*/, ""))).toEqual(
      ["X.A", "X.B", "X", "X", "P", "X"].map(
        (name) => `Value 9 outside 1..5 stored in ${name}`,
      ),
    );
  }, 180_000);

  it("faults in a test file's declarations and statements", () => {
    const { stdout } = runE2ETestPipeline({
      sourceST: SUBRANGES,
      testST: `TEST 'a' VAR n : INT := 9; x : SR := n; END_VAR ASSERT_EQ(1, 1); END_TEST
TEST 'b' VAR n : INT := 9; x : S := (a := n); END_VAR ASSERT_EQ(1, 1); END_TEST
TEST 'c' VAR n : INT := 9; x : ARRAY[0..1] OF SR := [n]; END_VAR ASSERT_EQ(1, 1); END_TEST
TEST 'd' VAR n : INT := 9; x : ARRAY[0..1] OF SR; END_VAR x := [1, n]; ASSERT_EQ(1, 1); END_TEST
TEST 'e' VAR x : SR; END_VAR FO(q => x); ASSERT_EQ(1, 1); END_TEST
TEST 'f' VAR n : INT := 3; x : ARRAY[0..1] OF SR := [n]; END_VAR ASSERT_EQ(x[0], 3); END_TEST
`,
      passSourceAst: true,
    });
    const name = (n: string, line: number): string =>
      `Value 9 outside 1..5 stored in ${n} in TEST, line ${line}`;
    expect(stdout).toContain(name("X", 1));
    expect(stdout).toContain(name("X.A", 2));
    expect(stdout).toContain(name("X", 3));
    expect(stdout).toContain(name("X", 4));
    expect(stdout).toContain(name("X", 5));
    expect(stdout).toContain("[PASS] f");
  }, 180_000);

  it("reads a returned REFERENCE TO and constants into subrange places", () => {
    expect(
      values(
        `${SUBRANGES}VAR_GLOBAL CONSTANT K : INT := 3; KS : SR := K; END_VAR
VAR_GLOBAL g : INT := 4; gs : SR := g; END_VAR
FUNCTION FR : REFERENCE TO INT FR REF= g; END_FUNCTION
PROGRAM Main
VAR x : SR := FR(); a : ARRAY[0..KS] OF SR := [FR(), 1]; r : ARRAY[0..4] OF INT; END_VAR
r[0] := x; r[1] := a[0]; r[2] := KS; r[3] := gs; r[4] := a[3];
END_PROGRAM
`,
      ),
    ).toBe("4 4 3 4 1");
  }, 180_000);

  const DEFAULTS = `TYPE I : STRUCT a : INT := 2; b : INT := 3; c : INT := 4; END_STRUCT;
J : I := (a := 7); K : J := (b := 8);
S : STRUCT j : I := (a := 7); k : K; END_STRUCT;
S2 : S := (j := (c := 9), k := (c := 6)); A2 : ARRAY[0..1] OF K := [(c := 5)]; END_TYPE
`;

  it.each(SETS)(
    "keeps the TYPE's default of a member the initializer leaves out (%s)",
    (_, options) => {
      expect(
        values(
          `${DEFAULTS}VAR_GLOBAL g : J := (b := 1); gs : S := (j := (b := 1)); END_VAR
FUNCTION F : INT VAR j : J := (b := 1); s : S := (j := (b := 1)); END_VAR F := j.a * 10 + s.j.a; END_FUNCTION
PROGRAM Main
VAR o : J := (b := 1); q : J; k : K := (c := 1); s : S2 := (j := (b := 1)); aa : A2;
x : ARRAY[0..1] OF S := [(j := (b := 1), k := (a := 0))]; r : ARRAY[0..21] OF INT; END_VAR
r[0] := o.a; r[1] := q.a; r[2] := k.a; r[3] := k.b; r[4] := k.c;
r[5] := s.j.a; r[6] := s.j.b; r[7] := s.j.c; r[8] := s.k.a; r[9] := s.k.b; r[10] := s.k.c;
r[11] := aa[0].a; r[12] := aa[0].b; r[13] := aa[0].c; r[14] := aa[1].c;
r[15] := x[0].j.a; r[16] := x[0].k.a; r[17] := x[0].k.b; r[18] := x[1].j.a;
r[19] := F(); r[20] := g.a; r[21] := gs.j.a;
END_PROGRAM
`,
          options,
        ),
      ).toBe("7 7 7 8 1 7 1 9 7 8 6 7 8 5 4 7 0 8 7 77 7 7");
    },
    180_000,
  );

  it.each(SETS)(
    "takes those defaults in constants, blocks and through a constant (%s)",
    (_, options) => {
      expect(
        values(
          `${DEFAULTS}FUNCTION_BLOCK F1 VAR_INPUT a : INT := 2; b : INT := 3; END_VAR VAR_OUTPUT o : INT; END_VAR o := a * 10 + b; END_FUNCTION_BLOCK
TYPE F2 : F1 := (a := 7); T : STRUCT f : F1 := (a := 7); END_STRUCT;
H : I := KI; W : STRUCT f : I := KJ; h : H := KB; END_STRUCT; N : I := (a := KN); END_TYPE
VAR_GLOBAL CONSTANT KI : I := (a := 6); KJ : J := (b := 1); KB : I := (b := 5); KS : S := (j := (b := 1)); KN : INT := 5; END_VAR
PROGRAM Main
VAR f : F2 := (b := 1); t : T := (f := (b := 1)); h : H := (b := 1); w : W; z : ARRAY[0..KJ.a] OF INT; y : ARRAY[0..KS.j.a] OF INT;
KN : INT := 1; n : N := (b := 1); r : ARRAY[0..8] OF INT; END_VAR
f(o => r[0]); t.f(o => r[1]); r[2] := h.a; r[3] := h.b; r[4] := w.f.a; r[5] := w.h.a;
r[6] := DINT_TO_INT(UPPER_BOUND(z, 1)); r[7] := DINT_TO_INT(UPPER_BOUND(y, 1)); r[8] := n.a;
END_PROGRAM
`,
          options,
        ),
      ).toBe("71 71 6 1 7 2 7 7 5");
    },
    180_000,
  );

  it("takes a library TYPE's defaults, in a program and a test file", () => {
    const la =
      library(`TYPE LI : STRUCT a : INT := 2; b : INT := 3; END_STRUCT; LJ : LI := (a := 7);
LS : STRUCT j : LI := (a := 7); k : LJ; END_STRUCT; END_TYPE
FUNCTION LF : INT VAR j : LJ := (b := 1); END_VAR LF := j.a; END_FUNCTION
`);
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `TYPE P : LS := (j := (a := 9)); W : STRUCT f : LI := KJ; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT KJ : LJ := (b := 1); END_VAR
FUNCTION_BLOCK FB
VAR x : LJ := (b := 1); y : LS := (j := (b := 1), k := (b := 1)); z : P := (j := (b := 1)); w : W; v : INT; END_VAR
v := LF();
END_FUNCTION_BLOCK
`,
      testST: `TEST 'defaults'
VAR t : FB; j : LJ := (b := 1); s : LS := (j := (b := 1)); a : ARRAY[0..1] OF LJ := [(b := 1)]; END_VAR
ASSERT_EQ(t.x.a, 7); ASSERT_EQ(t.y.j.a, 7); ASSERT_EQ(t.y.k.a, 7); ASSERT_EQ(t.z.j.a, 9); ASSERT_EQ(t.z.j.b, 1);
ASSERT_EQ(t.w.f.a, 7); t(); ASSERT_EQ(t.v, 7); ASSERT_EQ(j.a, 7); ASSERT_EQ(s.j.a, 7); ASSERT_EQ(a[0].a, 7); ASSERT_EQ(a[1].b, 3);
END_TEST
`,
      passSourceAst: true,
      compileOptions: { libraries: [la] },
    });
    expect(stdout).toContain("1 passed");
    expect(exitCode).toBe(0);
  }, 180_000);

  it("takes in a STRUCT field the members of a default that calls or reads a global", () => {
    const types = `FUNCTION FG : INT FG := 6; END_FUNCTION
VAR_GLOBAL gv : I := (a := 7, b := 8); g2 : INT := 4; END_VAR
TYPE I : STRUCT a : INT := 2; b : INT := 3; END_STRUCT; J : I := (a := FG()); V : I := gv;
O : STRUCT k : V := (b := 9); m : ARRAY[0..2] OF J := [(b := 1)]; END_STRUCT; END_TYPE
`;
    const main = `PROGRAM Main
VAR o1 : O; r : ARRAY[0..5] OF INT; END_VAR
r := [o1.k.a, o1.k.b, o1.m[0].a, o1.m[0].b, o1.m[1].a, o1.m[1].b];
END_PROGRAM
`;
    expect(values(types + main)).toBe("7 9 6 1 6 3");
    expect(values(main, { libraries: [library(types)] })).toBe("7 9 6 1 6 3");
    const refused = compile(types.replace("(b := 9)", "(b := g2)") + main);
    expect(refused.errors.map((e) => e.message)).toEqual([
      "The default of STRUCT field 'O.k' must be a constant expression: 'g2' is a global variable, not a constant",
    ]);
  }, 180_000);

  it("reads a member C++ renames through '.G' past a local of its name", () => {
    expect(
      values(
        `TYPE N : STRUCT p : INT := 4; END_STRUCT; I : STRUCT n : N; END_STRUCT; END_TYPE
VAR_GLOBAL g : I; END_VAR
PROGRAM Main
VAR g : INT := 1; p : N; r : ARRAY[0..1] OF INT; END_VAR
p := .g.n; r[0] := p.p; r[1] := g;
END_PROGRAM
`,
        { features: FEATURES },
      ),
    ).toBe("4 1");
  }, 180_000);

  const LISTS = `TYPE D : INT := 7; T : ARRAY[0..1] OF D; J : STRUCT a : INT := 4; END_STRUCT; K : J := (a := 9);
SR : INT(3..5); S : STRUCT f : ARRAY[0..2] OF D; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_INPUT t : ARRAY[0..1] OF D; END_VAR F := t[1]; END_FUNCTION
FUNCTION FR : T FR := [2]; END_FUNCTION
FUNCTION_BLOCK FB VAR_INPUT t : ARRAY[0..1] OF D; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT u : ARRAY[0..1] OF D; END_VAR M := u[1]; END_METHOD
o := t[1];
END_FUNCTION_BLOCK
`;

  it.each(SETS)(
    "gives a list in a statement or argument its elements' defaults (%s)",
    (_, options) => {
      expect(
        values(
          `${LISTS}VAR_GLOBAL g : ARRAY[0..1] OF D; END_VAR
PROGRAM Main
VAR a : ARRAY[0..1] OF D; b : ARRAY[0..1,0..1] OF D; c : ARRAY[0..1] OF T; k : ARRAY[0..1] OF K; k1 : K := (a := 1);
s : ARRAY[0..2] OF SR; st : S; fb1 : FB; i : INT := 3; r : ARRAY[0..17] OF INT; END_VAR
a := [1]; r[0] := a[1];
b := [[1], [2, 3]]; r[1] := b[0,1]; r[2] := b[1,1]; b := [1, 2, 3]; r[3] := b[1,1];
c := [[1], [i]]; r[4] := c[0][1]; r[5] := c[1][1]; r[6] := c[1][0]; c := [[1]]; r[7] := c[1][0];
k := [k1]; r[8] := k[1].a; r[9] := k[0].a;
s := [4]; r[10] := s[2];
st.f := ([1]); r[11] := st.f[2];
r[12] := F(t := [1]); fb1(t := [1], o => r[13]); r[14] := fb1.M(u := [1]);
g := [1]; r[15] := g[1]; a := FR(); r[16] := a[1]; a := [1, 2]; r[17] := a[1];
END_PROGRAM
`,
          options,
        ),
      ).toBe("7 7 3 7 7 7 3 7 9 1 3 7 7 7 7 7 7 2");
    },
    180_000,
  );

  it("gives them in a test file's statements too", () => {
    const { stdout } = runE2ETestPipeline({
      sourceST: LISTS,
      testST: `TEST 'lists' VAR a : T; f1 : FB; s : ARRAY[0..2] OF SR; b : ARRAY[0..1,0..1] OF D; END_VAR
a := [1]; ASSERT_EQ(a[1], 7); ASSERT_EQ(F(t := [1]), 7); f1(t := [1]); ASSERT_EQ(f1.o, 7);
s := [4]; ASSERT_EQ(s[2], 3); b := [[1], [2, 3]]; ASSERT_EQ(b[0,1], 7);
END_TEST
`,
      passSourceAst: true,
    });
    expect(stdout).toContain("1 passed");
  }, 180_000);

  it.each(SETS)(
    "gives SIZEOF of an ARRAY[*] the array's size (%s)",
    (_, options) => {
      expect(
        values(
          `TYPE S : STRUCT a : INT; b : DINT; END_STRUCT; END_TYPE
FUNCTION F1 : UDINT VAR_IN_OUT v : ARRAY[*] OF DINT; END_VAR F1 := SIZEOF(v); END_FUNCTION
FUNCTION F2 : UDINT VAR_IN_OUT v : ARRAY[*,*] OF INT; END_VAR F2 := SIZEOF(v); END_FUNCTION
FUNCTION F3 : UDINT VAR_IN_OUT v : ARRAY[*,*,*] OF BOOL; END_VAR F3 := SIZEOF(v); END_FUNCTION
FUNCTION FS : UDINT VAR_INPUT v : ARRAY[*] OF S; END_VAR FS := SIZEOF(v); END_FUNCTION
FUNCTION_BLOCK FB VAR_IN_OUT v : ARRAY[*] OF DINT; END_VAR VAR_OUTPUT o : UDINT; END_VAR
METHOD PUBLIC M : UDINT VAR_IN_OUT w : ARRAY[*] OF STRING(9); END_VAR M := SIZEOF(w); END_METHOD
o := SIZEOF(v);
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : ARRAY[0..4] OF DINT; b : ARRAY[1..2,-1..1] OF INT; c : ARRAY[0..1,0..1,0..2] OF BOOL; s : ARRAY[0..1] OF S;
st : ARRAY[0..1] OF STRING(9); f : FB; r : ARRAY[0..11] OF UDINT; END_VAR
r[0] := F1(a); r[1] := SIZEOF(a); r[2] := F2(b); r[3] := SIZEOF(b); r[4] := F3(c); r[5] := SIZEOF(c);
r[6] := FS(s); r[7] := SIZEOF(s); f(v := a, o => r[8]); r[9] := 20; r[10] := f.M(st); r[11] := SIZEOF(st);
END_PROGRAM
`,
          options,
        ),
      ).toBe("20 20 12 12 12 12 16 16 20 20 20 20");
    },
    180_000,
  );

  it.each(SETS)(
    "shares the copy of one overlapped member in two in/outs (%s)",
    (_, options) => {
      expect(
        values(
          `TYPE U : STRUCT OVERLAP a : INT; b : WORD; c : ARRAY[0..1] OF INT; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_IN_OUT x : INT; y : INT; END_VAR x := 3; F := y; END_FUNCTION
FUNCTION_BLOCK FB VAR_IN_OUT x : INT; y : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT VAR_IN_OUT x : INT; y : INT; END_VAR x := 4; M := y; END_METHOD
x := 5; o := y;
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : U; f1 : FB; fa : ARRAY[0..1] OF FB; i : INT := 1; r : ARRAY[0..9] OF INT; END_VAR
r[0] := F(u.a, u.a); r[1] := u.a;
u.a := 0; f1(x := u.a, y := u.a, o => r[2]); r[3] := u.a;
u.a := 0; r[4] := f1.M(u.a, u.a); r[5] := u.a;
r[6] := F(u.c[i], u.c[i]); r[7] := u.c[1];
u.a := 0; fa[i](x := u.a, y := u.a, o => r[8]); r[9] := u.a;
END_PROGRAM
`,
          options,
        ),
      ).toBe("3 3 5 5 4 4 3 3 5 5");
    },
    180_000,
  );
});

describe("diagnostics of lists and overlapped in/outs", () => {
  const diagnostics = (
    source: string,
    options: Record<string, unknown>,
  ): { errors: string[]; warnings: string[] } => {
    const r = compile(source, options);
    const at = (d: { line: number; message: string }): string =>
      `${d.line}: ${d.message}`;
    return { errors: r.errors.map(at), warnings: r.warnings.map(at) };
  };

  it.each(SETS)(
    "refuses a constant outside its subrange in a list (%s)",
    (_, options) => {
      const refused = (value: number, name: string): string =>
        `The value ${value} of '${name}' is outside its subrange 0..3`;
      expect(
        diagnostics(
          `TYPE SR : INT(0..3); TA : ARRAY[0..1] OF SR; TB : TA; S : STRUCT f : TA; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_INPUT p : ARRAY[0..1] OF SR; END_VAR F := p[1]; END_FUNCTION
PROGRAM Main
VAR b : ARRAY[0..1] OF SR; c : ARRAY[0..1] OF TA; d : TB; e : S; m : ARRAY[0..1,0..1] OF SR; r : INT; END_VAR
b := [1, 9];
c := [[1, 2], [3, 8]];
d := [7];
e.f := ([1, -1]);
m := [[1], [6]];
r := F(p := [5]);
b := [1, 3];
END_PROGRAM
`,
          options,
        ).errors,
      ).toEqual([
        `5: ${refused(9, "b")}`,
        `6: ${refused(8, "c")}`,
        `7: ${refused(7, "d")}`,
        `8: ${refused(-1, "e.f")}`,
        `9: ${refused(6, "m")}`,
        `10: ${refused(5, "p")}`,
      ]);
    },
  );

  it.each(SETS)(
    "warns of two in/outs on one overlapped storage, and of a callee naming it (%s)",
    (_, options) => {
      const { errors, warnings } = diagnostics(
        `TYPE N : STRUCT p : INT; q : INT; END_STRUCT; U : STRUCT OVERLAP a : INT; b : INT; c : ARRAY[0..1] OF INT; n : N; END_STRUCT;
W : STRUCT k : U; l : U; END_STRUCT; END_TYPE
VAR_GLOBAL g : U; END_VAR
FUNCTION F : INT VAR_IN_OUT x : INT; y : INT; END_VAR x := 3; F := y; END_FUNCTION
FUNCTION FU : INT VAR_IN_OUT x : U; y : INT; END_VAR x.a := 3; FU := y; END_FUNCTION
FUNCTION H : INT VAR_IN_OUT x : INT; END_VAR VAR_EXTERNAL g : U; END_VAR x := 3; H := g.a; END_FUNCTION
FUNCTION_BLOCK FB VAR_IN_OUT x : INT; y : INT; END_VAR VAR_EXTERNAL g : U; END_VAR
METHOD PUBLIC M : INT VAR_IN_OUT x : INT; END_VAR g.b := x; END_METHOD
x := 5;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : U; END_VAR
VAR v, o : U; w1 : W; f1 : FB; i, k : INT; r : INT; END_VAR
r := F(v.a, v.b);
r := F(v.a, v.n.p);
f1(x := v.a, y := v.b);
r := F(v.c[i], v.c[k]);
r := FU(v, v.a);
r := H(g.a);
f1.M(g.a);
r := F(v.a, o.b); r := F(v.a, v.a); r := F(w1.k.a, w1.l.a); r := F(v.n.p, v.n.q); r := F(v.c[0], v.c[1]); r := H(v.a);
END_PROGRAM
`,
        options,
      );
      expect(errors).toEqual([]);
      expect(
        warnings.map((w) => w.replace(/;.*/, "").replace(/ of UNION.*/, "")),
      ).toEqual([
        ...[14, 15, 16, 17, 18].map(
          (line) =>
            `${line}: VAR_IN_OUT 'x' and 'y' are bound to the same storage`,
        ),
        "19: VAR_IN_OUT 'x' is bound to a member of the global UNION 'g', which 'H' also uses by its name",
        "20: VAR_IN_OUT 'x' is bound to a member of the global UNION 'g', which 'M' also uses by its name",
      ]);
    },
  );
});
