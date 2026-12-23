// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a library's STRUCT with BIT members, its STRUCTs stored in a UNION, and
 * its INTERFACE reached by more than one path, through archives read from JSON.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  compileLibraries,
  compileStlib,
} from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const PROFILE = JSON.parse(
  fs.readFileSync(
    path.join(import.meta.dirname, "../../dialects/twincat3.json"),
    "utf8",
  ),
) as { features: string[] };
const FEATURES = PROFILE.features.map((f) => `+${f.replace(/^\+/, "")}`);

const reload = (archive: StlibArchive): StlibArchive =>
  loadStlibArchive(JSON.parse(JSON.stringify(archive)));
const metadata = (name: string) => ({
  name,
  version: "1.0.0",
  namespace: name.toLowerCase(),
  stNamespace: name,
});

function library(
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    ...metadata(name),
    dependencies,
    features: FEATURES,
  });
  expect(r.errors).toEqual([]);
  return reload(r.archive);
}

function group(sources: Record<string, string>): StlibArchive[] {
  const names = Object.keys(sources);
  const r = compileLibraries(
    {
      libraries: names.map((n) => ({ ...metadata(n), files: [`${n}.st`] })),
    },
    names.map((n) => ({
      library: n,
      fileName: `${n}.st`,
      source: sources[n]!,
    })),
    { features: FEATURES },
  );
  expect(r.errors).toEqual([]);
  return r.archives.map(reload);
}

const STRUCTS = `TYPE EN : (E0, E1, E2); END_TYPE
TYPE IN1 : STRUCT k : INT; b0 : BIT; END_STRUCT END_TYPE
TYPE ST : STRUCT a : INT := 3; b1 : BIT; b2 : BIT := TRUE; b3 : BIT; w : WORD; b4 : BIT := TRUE; e : EN; ar : ARRAY[0..1] OF INT; n : IN1; EN : INT; END_STRUCT END_TYPE
TYPE AST : ARRAY[0..1] OF ST; END_TYPE
FUNCTION_BLOCK FBS
VAR_INPUT i : ST; END_VAR
VAR_OUTPUT o : ST; END_VAR
o := i; o.b1 := NOT i.b1;
END_FUNCTION_BLOCK
`;
const UNION_LIB = `TYPE UB : UNION s : LA.ST; w : ARRAY[0..19] OF WORD; END_UNION END_TYPE
FUNCTION FU : INT
VAR_INPUT u : UB; END_VAR
FU := u.s.a;
END_FUNCTION
`;
const INTERFACES = `INTERFACE I_A
METHOD MA : INT
END_METHOD
END_INTERFACE
INTERFACE I_B EXTENDS I_A
METHOD MB : INT
END_METHOD
END_INTERFACE
INTERFACE I_C EXTENDS I_A
METHOD MC : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I_A
VAR n : INT := 4; END_VAR
METHOD MA : INT
MA := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION CallA : INT
VAR_INPUT i : I_A; END_VAR
CallA := i.MA();
END_FUNCTION
`;
const BLOCK = `FUNCTION_BLOCK FM EXTENDS LI.FA IMPLEMENTS LI.I_B
METHOD MB : INT
MB := 6;
END_METHOD
END_FUNCTION_BLOCK
`;
const PROVIDERS = `TYPE SP : STRUCT a : INT; END_STRUCT END_TYPE
INTERFACE I_P
PROPERTY P : INT
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK LB
VAR n : INT := 4; END_VAR
METHOD M : INT
VAR_INPUT x : INT; END_VAR
VAR_IN_OUT io : SP; END_VAR
VAR_OUTPUT o : INT; END_VAR
M := n + x; io.a := x; o := 2;
END_METHOD
PROPERTY P : INT
GET
P := n;
END_GET
SET
n := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK LC EXTENDS LB
END_FUNCTION_BLOCK
`;
/** A block whose library base provides the METHOD and PROPERTY its interfaces declare. */
const IMPLEMENTER = `INTERFACE I_M
METHOD M : INT
VAR_INPUT x : INT; END_VAR
VAR_IN_OUT io : LP.SP; END_VAR
VAR_OUTPUT o : INT; END_VAR
END_METHOD
PROPERTY P : INT
GET
END_GET
SET
END_SET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FO EXTENDS LP.LC IMPLEMENTS LP.I_P, I_M
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FO; i : LP.I_P; m : I_M; s : LP.SP; r1, r2, r3, r4, r5 : INT; END_VAR
i := f; m := f;
r1 := i.P; m.P := 9; r2 := i.P; r3 := m.M(x := 3, io := s, o => r4); r5 := s.a;
END_PROGRAM
`;
const HOLDERS = `TYPE SR : STRUCT p : REFERENCE TO INT; END_STRUCT END_TYPE
TYPE SP : STRUCT p : POINTER TO INT; s : STRING(5); t : TIME; r : REAL; sr : INT(0..9); END_STRUCT END_TYPE
TYPE MID : STRUCT v : INT := 4; f : BIT := TRUE; END_STRUCT END_TYPE
TYPE HM : STRUCT m : MID; am : ARRAY[1..2, 0..1] OF MID; END_STRUCT END_TYPE
TYPE UI : UNION h : HM; w : WORD; END_UNION END_TYPE
TYPE HU : STRUCT u : UI; x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FX
VAR_OUTPUT q : INT; END_VAR
END_FUNCTION_BLOCK
TYPE SF : STRUCT f : FX; END_STRUCT END_TYPE
INTERFACE I_A
END_INTERFACE
TYPE SI : STRUCT i : I_A; END_STRUCT END_TYPE
`;

/** [name, archives, source, INT variables of Main to print, their values] */
const CASES: Array<[string, () => StlibArchive[], string, string[], string]> = [
  [
    "BIT members in the default of a UNION-typed STRUCT field",
    () => [],
    `TYPE BB : STRUCT b0 : BIT; b1 : BIT; w : WORD; END_STRUCT END_TYPE
TYPE UB : UNION n : LWORD; b : BB; END_UNION END_TYPE
TYPE S : STRUCT u : UB := (b := (b1 := TRUE, w := 5)); v : ARRAY[0..1] OF UB := [(b := (b0 := TRUE)), (b := (b1 := TRUE))]; END_STRUCT END_TYPE
PROGRAM Main
VAR s : S; r1, r2, r3 : INT; END_VAR
r1 := SEL(s.u.b.b1 AND NOT s.u.b.b0, 0, 1); r2 := WORD_TO_INT(s.u.b.w);
r3 := SEL(s.v[0].b.b0 AND s.v[1].b.b1, 0, 1);
END_PROGRAM
`,
    ["R1", "R2", "R3"],
    "1 5 1",
  ],
  [
    "members inherited from a library block for an INTERFACE",
    () => [library("LP", PROVIDERS)],
    IMPLEMENTER,
    ["R1", "R2", "R3", "R4", "R5"],
    "4 9 12 2 3",
  ],
  [
    "members inherited from a grouped library's block for an INTERFACE",
    () => group({ LP: PROVIDERS }),
    IMPLEMENTER,
    ["R1", "R2", "R3", "R4", "R5"],
    "4 9 12 2 3",
  ],
  [
    "two INTERFACEs declaring other accessors of one inherited PROPERTY",
    () => [],
    `${PROVIDERS}${IMPLEMENTER}`.replaceAll("LP.", ""),
    ["R1", "R2", "R3", "R4", "R5"],
    "4 9 12 2 3",
  ],
  [
    "BIT members of a library STRUCT keep their bytes and defaults",
    () => [library("LA", STRUCTS)],
    `TYPE D EXTENDS ST : STRUCT z : BIT := TRUE; END_STRUCT END_TYPE
PROGRAM Main
VAR s : LA.ST; f : LA.FBS; d1 : D; t : ST := (b3 := TRUE, a := 9); al : AST; g : ARRAY[0..1] OF ST; r1, r2, r3, r4, r5, r6 : INT; st1 : STRING; END_VAR
r1 := s.a + SEL(s.b2, 0, 10) + SEL(s.b1, 0, 100) + SEL(s.b4, 0, 1000);
f(i := s); r2 := SEL(f.o.b1, 0, 1) + SEL(f.o.b2, 0, 10);
r3 := d1.a + SEL(d1.b2, 0, 10) + SEL(d1.z, 0, 100) + SEL(d1.b4, 0, 1000);
r4 := t.a + SEL(t.b3, 0, 10) + SEL(t.b2, 0, 100);
al[1].b1 := TRUE; al[1].n.b0 := TRUE; g[1].b3 := al[1].b1; r5 := SEL(al[1].b1, 0, 1) + SEL(g[1].b3, 0, 10) + SEL(al[1].n.b0, 0, 100) + SEL(al[0].b1, 0, 1000);
st1 := BOOL_TO_STRING(al[1].b1); r6 := LEN(st1) + SIZEOF(s) * 100;
END_PROGRAM
`,
    ["R1", "R2", "R3", "R4", "R5", "R6"],
    "1013 11 1113 119 111 2004",
  ],
  [
    "a UNION stores a library STRUCT, in ARRAYs and STRUCTs too",
    () => [library("LA", STRUCTS)],
    `TYPE L : STRUCT q : ST; h : INT; END_STRUCT END_TYPE
TYPE U : UNION s : LA.ST; b : ARRAY[0..39] OF BYTE; ss : AST; l : L; aa : ARRAY[0..1] OF ST; END_UNION END_TYPE
PROGRAM Main
VAR u1 : U; s : ST; r1, r2, r3, r4, r5, r6 : INT; END_VAR
u1.s.a := 16#0201; r1 := u1.b[0] + u1.b[1] * 10; u1.s.b2 := TRUE; r2 := u1.b[2]; u1.s.n.k := 7; u1.s.e := EN.E2; s := u1.s; r3 := s.n.k + s.a + TO_INT(s.e) * 1000;
s.b3 := TRUE; u1.s := s; r4 := u1.b[2]; r5 := u1.l.q.n.k; u1.ss[1].a := 5; r6 := u1.aa[1].a + SEL(u1.s.b3, 0, 100);
END_PROGRAM
`,
    ["R1", "R2", "R3", "R4", "R5", "R6"],
    "21 2 2520 6 7 105",
  ],
  [
    "a program's and a library's UNION store the same library STRUCT",
    () => {
      const first = library("LA", STRUCTS);
      return [first, library("LB", UNION_LIB, [first])];
    },
    `TYPE U : UNION s : LA.ST; w : WORD; END_UNION END_TYPE
PROGRAM Main
VAR u1 : U; u2 : LB.UB; r1, r2 : INT; END_VAR
u1.w := 4; u2.w[0] := 5; r1 := u1.s.a; r2 := LB.FU(u2);
END_PROGRAM
`,
    ["R1", "R2"],
    "4 5",
  ],
  [
    "blocks reach a library interface by two paths",
    () => [library("LI", INTERFACES)],
    `FUNCTION_BLOCK F1 IMPLEMENTS I_B, I_C
METHOD MA : INT
MA := 1;
END_METHOD
METHOD MB : INT
MB := 2;
END_METHOD
METHOD MC : INT
MC := 3;
END_METHOD
END_FUNCTION_BLOCK
INTERFACE I_D EXTENDS I_A
METHOD MD : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK F2 EXTENDS FA IMPLEMENTS I_D, I_C
METHOD MD : INT
MD := 5;
END_METHOD
METHOD MC : INT
MC := MA() + 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : F1; g : F2; a0 : FA; ia, ib2 : I_A; ib : I_B; ic : I_C; id : I_D; r1, r2, r3, r4, r5 : INT; END_VAR
ib := f; ia := ib; ic := f; ib2 := ic; r1 := ia.MA() + ib.MB() * 10 + ic.MC() * 100; r2 := SEL(ia = ib2, 0, 1);
id := g; ia := g; r3 := ia.MA() + id.MD() * 10 + id.MA() * 100; r4 := CallA(g) + CallA(f) * 10; ia := a0; r5 := ia.MA(); ic := g;
IF __QUERYINTERFACE(ia, ic) THEN r5 := r5 + 10; END_IF
END_PROGRAM
`,
    ["R1", "R2", "R3", "R4", "R5"],
    "321 1 454 14 4",
  ],
  [
    "the same with interfaces renamed by a group compile",
    () =>
      group({
        LA: `INTERFACE I_A
METHOD MA : INT
END_METHOD
END_INTERFACE
INTERFACE I_B EXTENDS I_A
METHOD MB : INT
END_METHOD
END_INTERFACE
INTERFACE I_C EXTENDS I_A
METHOD MC : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I_A
VAR n : INT := 4; END_VAR
METHOD MA : INT
MA := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION CallA : INT
VAR_INPUT i : I_A; END_VAR
CallA := i.MA();
END_FUNCTION
`,
        LB: `INTERFACE I_A
METHOD MA : INT
END_METHOD
METHOD MZ : INT
END_METHOD
END_INTERFACE
INTERFACE I_B EXTENDS I_A
METHOD MB : INT
END_METHOD
END_INTERFACE
INTERFACE I_C EXTENDS I_A
METHOD MC : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I_A
VAR n : INT := 40; END_VAR
METHOD MA : INT
MA := n;
END_METHOD
METHOD MZ : INT
MZ := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION CallA : INT
VAR_INPUT i : I_A; END_VAR
CallA := i.MA();
END_FUNCTION
`,
      }),
    `FUNCTION_BLOCK F1 IMPLEMENTS LA.I_B, LA.I_C
METHOD MA : INT
MA := 1;
END_METHOD
METHOD MB : INT
MB := 2;
END_METHOD
METHOD MC : INT
MC := 3;
END_METHOD
END_FUNCTION_BLOCK
INTERFACE I_D EXTENDS LA.I_A
METHOD MD : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK F2 EXTENDS LA.FA IMPLEMENTS I_D, LA.I_C
METHOD MD : INT
MD := 5;
END_METHOD
METHOD MC : INT
MC := MA() + 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : F1; g : F2; a0 : LA.FA; ia, ib2 : LA.I_A; ib : LA.I_B; ic : LA.I_C; id : I_D; r1, r2, r3, r4, r5 : INT; END_VAR
ib := f; ia := ib; ic := f; ib2 := ic; r1 := ia.MA() + ib.MB() * 10 + ic.MC() * 100; r2 := SEL(ia = ib2, 0, 1);
id := g; ia := g; r3 := ia.MA() + id.MD() * 10 + id.MA() * 100; r4 := LA.CallA(g) + LA.CallA(f) * 10; ia := a0; r5 := ia.MA(); ic := g;
IF __QUERYINTERFACE(ia, ic) THEN r5 := r5 + 10; END_IF
END_PROGRAM
`,
    ["R1", "R2", "R3", "R4", "R5"],
    "321 1 454 14 4",
  ],
  [
    "a library block reaches it by two paths",
    () => {
      const first = library("LI", INTERFACES);
      return [first, library("L2", BLOCK, [first])];
    },
    `PROGRAM Main
VAR f : L2.FM; ia : LI.I_A; ib : LI.I_B; r1, r2 : INT; END_VAR
ib := f; ia := f; r1 := ia.MA() + ib.MB() * 10; ia := ib; r2 := ia.MA();
END_PROGRAM
`,
    ["R1", "R2"],
    "64 4",
  ],
  [
    "a renamed library STRUCT, strings, pointers and nested UNIONs in a UNION",
    () => [library("LA", HOLDERS)],
    `TYPE U1 : UNION s : LA.SP; b : ARRAY[0..31] OF BYTE; END_UNION END_TYPE
TYPE U2 : UNION h : LA.HM; m : LA.MID; w : WORD; hu : HU; END_UNION END_TYPE
PROGRAM Main
VAR a : U1; c : U2; x : INT := 8; r1, r2, r3, r4 : INT; END_VAR
a.s.p := ADR(x); a.s.s := 'abcdefg'; a.s.t := T#3ms; a.s.sr := 4; r1 := LEN(a.s.s) * 10 + a.s.p^; r2 := TO_INT(TIME_TO_DINT(a.s.t)) + a.s.sr * 10;
c.m.v := 77; c.h.am[2,1].v := 5; c.h.am[2,1].f := TRUE; r3 := TO_INT(c.w); r4 := c.hu.u.h.am[2,1].v + SEL(c.h.am[2,1].f, 0, 10) + SEL(c.h.am[2,0].f, 0, 100);
END_PROGRAM
`,
    ["R1", "R2", "R3", "R4"],
    "58 43 77 15",
  ],
  [
    "two libraries' different STRUCTs of one name in a UNION",
    () =>
      group({
        LA: `TYPE SH : STRUCT a : INT := 1; b : BIT := TRUE; END_STRUCT END_TYPE
FUNCTION FF : INT
VAR_INPUT s : SH; END_VAR
FF := s.a + SEL(s.b, 0, 100);
END_FUNCTION
`,
        LB: `TYPE SH : STRUCT a : INT := 2; c : BIT; b : BIT := TRUE; END_STRUCT END_TYPE
FUNCTION FF : INT
VAR_INPUT s : SH; END_VAR
FF := s.a + SEL(s.b, 0, 100);
END_FUNCTION
`,
      }),
    `TYPE U : UNION x : LA.SH; y : LB.SH; w : ARRAY[0..1] OF WORD; END_UNION END_TYPE
PROGRAM Main
VAR a : LA.SH; b : LB.SH; u1 : U; r1, r2, r3, r4 : INT; END_VAR
r1 := LA.FF(a); r2 := LB.FF(b); u1.y.b := TRUE; r3 := TO_INT(u1.w[1]); u1.x.b := TRUE; r4 := TO_INT(u1.w[1]);
END_PROGRAM
`,
    ["R1", "R2", "R3", "R4"],
    "101 102 2 3",
  ],
  [
    "two separately built libraries' BIT STRUCTs of one name",
    () => [
      library("LA", "TYPE T : STRUCT a : BIT; END_STRUCT END_TYPE\n"),
      library("LB", "TYPE T : STRUCT z : INT; a : BIT; END_STRUCT END_TYPE\n"),
    ],
    `TYPE U : UNION x : LA.T; y : LB.T; b : ARRAY[0..3] OF BYTE; END_UNION END_TYPE
PROGRAM Main
VAR x : LA.T; y : LB.T; u1 : U; r1, r2, r3 : INT; END_VAR
y.a := TRUE; r1 := SEL(y.a, 0, 1) + SEL(x.a, 0, 10); u1.y := y; r2 := u1.b[2]; u1.x.a := TRUE; r3 := u1.b[0];
END_PROGRAM
`,
    ["R1", "R2", "R3"],
    "1 1 1",
  ],
  [
    "a field default names a BIT member through a library's ARRAY types",
    () => [
      library(
        "LA",
        `TYPE SB : STRUCT a : INT; x : BIT; END_STRUCT END_TYPE
TYPE ASB : ARRAY[0..1] OF SB; END_TYPE
TYPE AAL : ASB; END_TYPE
TYPE CO : STRUCT ar : ASB; END_STRUCT END_TYPE
`,
      ),
    ],
    `TYPE H : STRUCT v : LA.ASB := [(x := TRUE)]; w : LA.AAL := [(a := 1), (x := TRUE)]; c : LA.CO := (ar := [(x := TRUE)]); o : ARRAY[0..1] OF LA.ASB := [[(x := TRUE)]]; END_STRUCT END_TYPE
PROGRAM Main
VAR h1 : H; r1 : INT; END_VAR
r1 := SEL(h1.v[0].x, 0, 1) + SEL(h1.w[1].x, 0, 10) + SEL(h1.c.ar[0].x, 0, 100) + SEL(h1.v[1].x, 0, 1000);
END_PROGRAM
`,
    ["R1"],
    "111",
  ],
  [
    "an initial value of a library's UNION names a BIT member",
    () => [
      library(
        "LA",
        `TYPE SB : STRUCT a : INT; x : BIT; END_STRUCT END_TYPE
TYPE UL : UNION s : SB; b : ARRAY[0..3] OF BYTE; END_UNION END_TYPE
`,
      ),
    ],
    `PROGRAM Main
VAR u1 : LA.UL := (s := (a := 8, x := TRUE)); r1, r2 : INT; END_VAR
r1 := u1.b[0]; r2 := u1.b[2];
END_PROGRAM
`,
    ["R1", "R2"],
    "8 1",
  ],
  ...(["gains", "loses"] as const).map(
    (change): [string, () => StlibArchive[], string, string[], string] => [
      `a library ${change} a UNION over its STRUCT after a dependent was built`,
      () => {
        const plain = "TYPE TT : STRUCT a : INT; END_STRUCT END_TYPE\n";
        const stored = `${plain}TYPE UC : UNION x : TT; w : WORD; END_UNION END_TYPE\n`;
        const built = library("LC", change === "gains" ? plain : stored);
        const used = library("LC", change === "gains" ? stored : plain);
        return [
          used,
          library(
            "LB",
            "TYPE UB : UNION x : LC.TT; w : WORD; END_UNION END_TYPE\n",
            [built],
          ),
        ];
      },
      `PROGRAM Main
VAR u1 : LB.UB; r1 : INT; END_VAR
u1.w := 5; r1 := u1.x.a;
END_PROGRAM
`,
      ["R1"],
      "5",
    ],
  ),
];

it.each([
  ["ASI", "INTERFACE type 'I_A'"],
  ["ALI", "INTERFACE type 'I_A'"],
  ["AFX", "FUNCTION_BLOCK type 'FX'"],
  ["ALF", "FUNCTION_BLOCK type 'FX'"],
])(
  "refuses library type %s, which holds an instance, in a UNION",
  (type, held) => {
    const lib = library(
      "LA",
      `${HOLDERS}TYPE ASI : ARRAY[0..1] OF SI; END_TYPE
TYPE ALI : SI; END_TYPE
TYPE AFX : ARRAY[0..1] OF FX; END_TYPE
TYPE ALF : SF; END_TYPE
`,
    );
    const r = compile(
      `TYPE U : UNION s : LA.${type}; w : WORD; END_UNION END_TYPE
PROGRAM Main
VAR a : U; END_VAR
END_PROGRAM
`,
      { features: FEATURES, libraries: [lib] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      `Member 's' of UNION 'U' is of type '${type}', which holds ${held}: a UNION member must be data, not a function block, interface or program instance`,
    ]);
  },
);

it("refuses a PROPERTY the library base lacks or gives another type or accessor", () => {
  const check = (property: string): string[] =>
    compile(
      `INTERFACE I_M\n${property}\nEND_PROPERTY\nEND_INTERFACE\nFUNCTION_BLOCK FO EXTENDS LP.LR IMPLEMENTS I_M\nEND_FUNCTION_BLOCK\nPROGRAM Main\nVAR f : FO; END_VAR\nEND_PROGRAM\n`,
      { features: FEATURES, libraries: [provider] },
    ).errors.map((e) => `${e.line}: ${e.message}`);
  const provider = library(
    "LP",
    "FUNCTION_BLOCK LR\nPROPERTY P : INT\nGET\nP := 1;\nEND_GET\nEND_PROPERTY\nEND_FUNCTION_BLOCK\n",
  );
  expect(check("PROPERTY P : INT\nGET\nEND_GET")).toEqual([]);
  expect(check("PROPERTY X : INT\nGET\nEND_GET")).toEqual([
    "7: FUNCTION_BLOCK 'FO' implements 'I_M' but does not provide property 'X'.",
  ]);
  expect(check("PROPERTY P : REAL\nGET\nEND_GET")).toEqual([
    "7: Property 'P' of FUNCTION_BLOCK 'FO' has type INT, but 'I_M' declares it REAL.",
  ]);
  expect(check("PROPERTY P : INT\nSET\nEND_SET")).toEqual([
    "7: FUNCTION_BLOCK 'FO' implements 'I_M' but its property 'P' has no SET accessor.",
  ]);
});

it("marks an archive with BIT members so that older compilers refuse it", () => {
  const version = (member: string): number =>
    library("LA", `TYPE S : STRUCT x : ${member}; END_STRUCT END_TYPE\n`)
      .formatVersion;
  expect([version("BIT"), version("BOOL")]).toEqual([4, 1]);
});

it("refuses a REFERENCE TO inside a library STRUCT stored in a UNION", () => {
  const lib = library(
    "LA",
    "TYPE SR : STRUCT p : REFERENCE TO INT; END_STRUCT END_TYPE\nTYPE HR : STRUCT s : SR; END_STRUCT END_TYPE\n",
  );
  const r = compile(
    `TYPE U : UNION h : HR; w : WORD; END_UNION END_TYPE
PROGRAM Main
VAR a : U; END_VAR
END_PROGRAM
`,
    { features: FEATURES, libraries: [lib] },
  );
  expect(r.errors.map((e) => e.message)).toEqual([
    "Member 'h' stored in UNION 'U' holds a REFERENCE TO: a REFERENCE TO in a UNION is not supported yet",
  ]);
});

it("refuses a library STRUCT whose archive records no fields in a UNION", () => {
  const lib = library("LA", "TYPE SX : STRUCT p : INT; END_STRUCT END_TYPE\n");
  for (const t of lib.manifest.types) delete t.fields;
  const r = compile(
    `TYPE U : UNION h : SX; w : WORD; END_UNION END_TYPE
PROGRAM Main
VAR a : U; END_VAR
END_PROGRAM
`,
    { features: FEATURES, libraries: [lib] },
  );
  expect(r.errors.map((e) => e.message)).toEqual([
    "Member 'h' stored in UNION 'U' is of library type 'SX', whose archive does not record what it holds; recompile the library",
  ]);
});

it("lists the BIT members of a library STRUCT in the debug map", () => {
  const r = compile(
    `PROGRAM Main
VAR s : ST; END_VAR
END_PROGRAM
CONFIGURATION C
RESOURCE R0 ON PLC
TASK T0(INTERVAL := T#20ms, PRIORITY := 0);
PROGRAM I0 WITH T0 : Main;
END_RESOURCE
END_CONFIGURATION
`,
    { features: FEATURES, libraries: [library("LA", STRUCTS)] },
  );
  expect(r.errors).toEqual([]);
  expect(JSON.stringify(r.debugMap)).toMatch(
    /S\.B2"[^}]*"type":"BIT"[^}]*"bit":1/,
  );
});

describe.skipIf(!hasGpp)("library STRUCTs and INTERFACEs (g++)", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-lib-forms-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(CASES)("%s", (name, archives, source, variables, values) => {
    const r = compile(source, {
      headerFileName: "generated.hpp",
      features: FEATURES,
      libraries: archives(),
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: name.replace(/\W+/g, "_").slice(0, 40),
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${variables.map((v) => `p.${v}.get()`).join(' << " " << ')};
  return 0;
}
`,
    });
    expect(stdout.trim()).toBe(values);
  });
});
