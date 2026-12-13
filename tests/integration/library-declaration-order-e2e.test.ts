// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the order of declarations in the program's header. A library FUNCTION
 * or interface names a block or STRUCT defined later, an interface EXTENDS a
 * later one, a block holds a later one that points back at it, a program's TYPE names a library ARRAY, alias or UNION of a
 * STRUCT holding a block, and types point at each other. Also a library
 * STRUCT's REFERENCE TO field and a library global ARRAY OF POINTER TO.
 * Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type {
  LibraryChunk,
  StlibArchive,
} from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const NODE =
  "FUNCTION_BLOCK Node VAR_INPUT i : INT; END_VAR VAR_OUTPUT q : INT; END_VAR q := i + 1; END_FUNCTION_BLOCK\n";
const SN = "TYPE SN : STRUCT x : Node; k : INT; END_STRUCT END_TYPE\n";
const ITF_LATER_BASE = `INTERFACE I_B EXTENDS I_A METHOD MB : INT END_METHOD END_INTERFACE
INTERFACE I_C EXTENDS I_B METHOD MC : INT END_METHOD END_INTERFACE
INTERFACE I_A METHOD MA : INT VAR_INPUT c : I_C; END_VAR END_METHOD END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I_C
METHOD MA : INT VAR_INPUT c : I_C; END_VAR MA := c.MC() + 1; END_METHOD
METHOD MB : INT MB := 20; END_METHOD
METHOD MC : INT MC := 300; END_METHOD
END_FUNCTION_BLOCK
`;
const ITF_USE = `PROGRAM Main
VAR f1 : F; a : I_A; c : I_C; END_VAR VAR_OUTPUT r : INT; END_VAR
a := f1; c := f1; r := a.MA(c) + c.MB();
END_PROGRAM`;
const MUTUAL = `TYPE A1 : STRUCT p : PB; n : INT; END_STRUCT END_TYPE
TYPE B1 : STRUCT p : PA; n : INT; END_STRUCT END_TYPE
TYPE PA : POINTER TO A1; END_TYPE
TYPE PB : POINTER TO B1; END_TYPE
TYPE H1 : STRUCT c : C1; n : INT; END_STRUCT END_TYPE
TYPE C1 : STRUCT up : POINTER TO H1; END_STRUCT END_TYPE
TYPE PAr : POINTER TO Ar; END_TYPE
TYPE Ar : ARRAY[0..1] OF E1; END_TYPE
TYPE E1 : STRUCT p : PAr; n : INT; END_STRUCT END_TYPE
`;
const MUTUAL_USE = `PROGRAM Main
VAR a : A1; b : B1; h : H1; e : Ar; END_VAR VAR_OUTPUT r : INT; END_VAR
a.p := ADR(b); b.p := ADR(a); a.p^.n := 3; b.p^.n := 40;
h.c.up := ADR(h); h.c.up^.n := 500;
e[0].p := ADR(e); e[0].p^[1].n := 6000;
r := a.n + b.n + h.n + e[1].n;
END_PROGRAM`;

// Blocks that hold one another's type, each written before what it holds
const BACK_POINTERS = `FUNCTION_BLOCK Parent
VAR c : Child; h : Hold; a : Arr2; m : ARRAY[0..1] OF Al; s : Sub; w : InOut; END_VAR
VAR_OUTPUT n, g : INT; END_VAR
METHOD V : INT VAR_INST v1 : Child2; END_VAR v1(up := THIS); V := v1.q; END_METHOD
c(up := THIS); h.c(); m[1](); s(up := THIS); g := c.q; w(p := THIS^);
n := Read1(ADR(c)) + h.c.q * 10 + a[1].k * 100 + m[1].q + s.q + s.z + V() + w.q;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Sub EXTENDS Child VAR_OUTPUT z : INT := 1000; END_VAR SUPER^(); END_FUNCTION_BLOCK
FUNCTION_BLOCK InOut VAR_IN_OUT p : Parent; END_VAR VAR_OUTPUT q : INT; END_VAR q := p.g * 1000; END_FUNCTION_BLOCK
TYPE Arr2 : Arr; END_TYPE
TYPE Arr : ARRAY[0..1] OF Hold; END_TYPE
TYPE Al : Child; END_TYPE
TYPE Hold : STRUCT c : Child; up : POINTER TO Parent; k : INT := 2; END_STRUCT END_TYPE
FUNCTION_BLOCK Child VAR_INPUT up : POINTER TO Parent; END_VAR VAR_OUTPUT q : INT; END_VAR q := 4; END_FUNCTION_BLOCK
FUNCTION_BLOCK Child2 VAR_INPUT up : POINTER TO Parent; END_VAR VAR_OUTPUT q : INT; END_VAR q := 5; END_FUNCTION_BLOCK
FUNCTION Read1 : INT VAR_INPUT p : POINTER TO Child; END_VAR VAR l : Child; END_VAR l(); Read1 := p^.q * l.q; END_FUNCTION
`;
const BACK_USE =
  "PROGRAM Main VAR t : Parent; END_VAR VAR_OUTPUT r : INT; END_VAR t(); r := t.n; END_PROGRAM";
// 16 + 40 + 200 + 4 + 4 + 1000 + 5 + 4000
const BACK_R = 5269;

// D repeats the pointer it inherits, and its target holds D
const INHERITED = `TYPE S : STRUCT p : POINTER TO T; n : INT := 2; END_STRUCT END_TYPE
TYPE T : STRUCT d : D; k : INT := 5; END_STRUCT END_TYPE
TYPE D EXTENDS S : STRUCT m : INT := 30; END_STRUCT END_TYPE
`;
const INHERITED_USE =
  "PROGRAM Main VAR a : D; t : T; END_VAR VAR_OUTPUT r : INT; END_VAR a.p := ADR(t); r := a.p^.k + a.p^.d.m + a.n; END_PROGRAM";
const EXTERNAL = `VAR_GLOBAL ga : A; END_VAR
FUNCTION_BLOCK A VAR b : B; END_VAR VAR_OUTPUT q : INT; END_VAR b(); q := b.q; END_FUNCTION_BLOCK
FUNCTION_BLOCK B VAR_EXTERNAL ga : A; END_VAR VAR_OUTPUT q : INT; END_VAR q := 7 + ga.q; END_FUNCTION_BLOCK
`;
const EXTERNAL_USE =
  "PROGRAM Main VAR a : A; END_VAR VAR_OUTPUT r : INT; END_VAR a(); r := a.q; END_PROGRAM";

// Name, library source, program, r, features
const CASES: Array<[string, string, string, number, string[]?]> = [
  [
    "a FUNCTION naming a block that holds its caller",
    `FUNCTION_BLOCK Leaf VAR_INPUT p : POINTER TO Tree; END_VAR VAR_OUTPUT q : INT; END_VAR
q := Calc(p); END_FUNCTION_BLOCK
FUNCTION_BLOCK Tree VAR_OUTPUT n : INT := 3; END_VAR VAR root : Leaf; END_VAR
root(p := THIS); n := root.q; END_FUNCTION_BLOCK
FUNCTION Calc : INT VAR_INPUT p : POINTER TO Tree; END_VAR Calc := p^.n + gt.n; END_FUNCTION
VAR_GLOBAL gt : Tree; END_VAR`,
    "PROGRAM Main VAR t : Tree; END_VAR VAR_OUTPUT r : INT; END_VAR t(); r := t.n; END_PROGRAM",
    6,
  ],
  [
    "a METHOD default and a VAR_INST value calling such a FUNCTION",
    `FUNCTION_BLOCK Leaf VAR_OUTPUT q : INT; END_VAR
METHOD M : INT VAR_INPUT a : INT := Calc(4); END_VAR M := a; END_METHOD
METHOD N : INT VAR_INST k : INT := Calc(50); END_VAR N := k; END_METHOD
q := M() + N(); END_FUNCTION_BLOCK
FUNCTION_BLOCK Tree VAR_OUTPUT n : INT; END_VAR VAR root : Leaf; END_VAR
root(); n := root.q; END_FUNCTION_BLOCK
FUNCTION Calc : INT VAR_INPUT i : INT; END_VAR VAR t : POINTER TO Tree; END_VAR
Calc := i + Other(t); END_FUNCTION
FUNCTION Other : INT VAR_INPUT t : POINTER TO Tree; END_VAR Other := 100; END_FUNCTION`,
    "PROGRAM Main VAR t : Tree; END_VAR VAR_OUTPUT r : INT; END_VAR t(); r := t.n; END_PROGRAM",
    254,
  ],
  ["library interfaces extending later ones", ITF_LATER_BASE, ITF_USE, 321],
  [
    "project interfaces extending later ones",
    "",
    ITF_LATER_BASE + ITF_USE,
    321,
  ],
  [
    "a TYPE of a library ARRAY, alias and UNION",
    `${NODE}TYPE AI : ARRAY[0..1] OF SN; END_TYPE
TYPE AL : SN; END_TYPE
TYPE UN : UNION a : POINTER TO SN; b : LWORD; END_UNION END_TYPE
${SN}`,
    `TYPE CE : AI; END_TYPE
TYPE CL : AL; END_TYPE
TYPE CU : UN; END_TYPE
TYPE CA : ARRAY[0..1] OF AI; END_TYPE
TYPE CP : STRUCT p : POINTER TO AI; END_STRUCT END_TYPE
TYPE CS : STRUCT a : AI; u : UN; END_STRUCT END_TYPE
PROGRAM Main VAR e : CE; l : CL; u : CU; a : CA; p : CP; s : CS; END_VAR VAR_OUTPUT r : INT; END_VAR
e[1].k := 1; l.x(i := 19); a[1][0].k := 300; p.p := ADR(s.a); p.p^[1].k := 4000;
u.a := ADR(e[1]); s.u.b := u.b;
r := s.u.a^.k + l.x.q + a[1][0].k + s.a[1].k;
END_PROGRAM`,
    4321,
    ["union"],
  ],
  ["library blocks holding later ones", BACK_POINTERS, BACK_USE, BACK_R],
  ["project blocks holding later ones", "", BACK_POINTERS + BACK_USE, BACK_R],
  ["library blocks reaching a later one's global", EXTERNAL, EXTERNAL_USE, 7],
  [
    "project blocks reaching a later one's global",
    "",
    EXTERNAL + EXTERNAL_USE,
    7,
  ],
  [
    "a library STRUCT repeating an inherited pointer",
    INHERITED,
    INHERITED_USE,
    37,
    ["struct_extends"],
  ],
  [
    "a project STRUCT repeating an inherited pointer",
    "",
    INHERITED + INHERITED_USE,
    37,
    ["struct_extends"],
  ],
  // The names are words of the generated header, in other case
  ...["Outputs", "Local", "Array1D"].map(
    (t): [string, string, string, number] => [
      `a library TYPE named ${t}`,
      `FUNCTION_BLOCK P VAR_INPUT i1 : INT; END_VAR VAR_OUTPUT q : INT := 2; END_VAR
VAR l : POINTER TO ${t}; a : ARRAY[0..1] OF INT; END_VAR q := q + 1; END_FUNCTION_BLOCK
TYPE ${t} : STRUCT p : P; q : INT := 8; END_STRUCT END_TYPE`,
      `PROGRAM Main VAR a : ${t}; END_VAR VAR_OUTPUT r : INT; END_VAR a.p(); r := a.q; END_PROGRAM`,
      8,
    ],
  ),
  ["library types pointing at each other", MUTUAL, MUTUAL_USE, 6543],
  ["project types pointing at each other", "", MUTUAL + MUTUAL_USE, 6543],
  [
    "project UNIONs pointing at each other",
    "",
    `TYPE U1 : UNION p : POINTER TO U2; s : S1; l : LWORD; END_UNION END_TYPE
TYPE U2 : UNION p : POINTER TO U1; i : INT; END_UNION END_TYPE
TYPE S1 : STRUCT p : POINTER TO U1; END_STRUCT END_TYPE
PROGRAM Main VAR a : U1; b : U2; END_VAR VAR_OUTPUT r : INT; END_VAR
a.p := ADR(b); a.p^.i := 7; r := b.i; END_PROGRAM`,
    7,
    ["union"],
  ],
  [
    "a library STRUCT's REFERENCE TO field",
    `TYPE P0 : STRUCT n : INT; a : ARRAY[0..1] OF INT; END_STRUCT END_TYPE
TYPE O : STRUCT p : REFERENCE TO P0; i : REFERENCE TO INT; END_STRUCT END_TYPE
TYPE W : STRUCT o : O; END_STRUCT END_TYPE
TYPE OL : ARRAY[0..1] OF O; END_TYPE`,
    `PROGRAM Main VAR w : W; v, c : P0; k : INT; l : OL; pp : POINTER TO O; END_VAR VAR_OUTPUT r : INT; END_VAR
w.o.p REF= v; w.o.i REF= k; w.o.p.n := 1; w.o.p.a[1] := 20; w.o.i := 300;
l[1].p REF= c; l[1].p.n := 4000; pp := ADR(w.o); pp^.p.n := pp^.p.n + 1;
r := v.n + w.o.p.a[1] + k + c.n; c := w.o.p; r := r + c.a[1];
END_PROGRAM`,
    4342,
  ],
  [
    "a library global ARRAY of pointers",
    `TYPE P0 : STRUCT n : INT; END_STRUCT END_TYPE
VAR_GLOBAL gb : ARRAY[0..1] OF POINTER TO P0; gs : ARRAY[1..2] OF STRING[5];
ga : ARRAY[0..1,0..2] OF INT; END_VAR`,
    `PROGRAM Main VAR v : P0; s : STRING[5]; END_VAR VAR_OUTPUT r : INT; END_VAR
gb[1] := ADR(v); v.n := 5; gs[2] := 'abc'; s := gs[2]; ga[1, 2] := 60;
r := gb[1]^.n + ga[1, 2] + LEN(s) * 100;
END_PROGRAM`,
    365,
  ],
];

describe.skipIf(!hasGpp)("declaration order of libraries and types", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-declorder-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const library = (
    source: string,
    features: string[] = [],
    name = "orderlib",
    dependencies: StlibArchive[] = [],
  ): StlibArchive => {
    const lib = compileStlib([{ source, fileName: "lib.st" }], {
      name,
      version: "1.0.0",
      namespace: name,
      dependencies,
      features,
    });
    expect(lib.errors).toEqual([]);
    return lib.archive;
  };
  const run = (
    name: string,
    program: string,
    libraries: StlibArchive[],
    features: string[] = [],
  ): string => {
    const result = compile(program, {
      headerFileName: "generated.hpp",
      libraries,
      features,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `order_${name.replace(/\W/g, "_")}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
    }).trim();
  };

  it.each(CASES)(
    "builds and runs: %s",
    (name, source, program, r, features) => {
      const libraries = source === "" ? [] : [library(source, features)];
      expect(run(name, program, libraries, features)).toBe(String(r));
    },
  );

  it("orders an older archive that has the holding block first", () => {
    const archive = library(BACK_POINTERS);
    const chunks = archive.chunks ?? [];
    const rank = (c: LibraryChunk): number =>
      ["PARENT", "ARR2", "ARR", "HOLD", "SUB"].indexOf(c.name) >>> 0;
    const older = [...chunks].sort((a, b) => rank(a) - rank(b));
    expect(older[0]!.name).toBe("PARENT");
    const out = run("older", BACK_USE, [{ ...archive, chunks: older }]);
    expect(out).toBe(String(BACK_R));
  });

  it.each([
    ["T", "a.f.k"],
    ["POINTER TO T", "a.f^.k"],
  ])(
    "takes an inherited field of %s from the base's library, not from another with a T",
    (field, read) => {
      const features = ["struct_extends", "library_namespaces"];
      const lb = library(
        `TYPE T : STRUCT k : INT := 5; j : INT := 6; END_STRUCT END_TYPE
TYPE S : STRUCT f : ${field}; END_STRUCT END_TYPE`,
        features,
        "LB",
      );
      const la = library(
        "TYPE T : STRUCT j : INT := 700; k : INT := 800; END_STRUCT END_TYPE",
        features,
        "LA",
      );
      const lc = library(
        "TYPE D EXTENDS S : STRUCT m : INT := 30; END_STRUCT END_TYPE",
        features,
        "LC",
        [lb, la],
      );
      const bind = field === "T" ? "" : "a.f := ADR(t);";
      const out = run(
        `inherited ${field}`,
        `PROGRAM Main VAR a : D; t : T; END_VAR VAR_OUTPUT r : INT; END_VAR ${bind} r := ${read} + a.m; END_PROGRAM`,
        [lb, la, lc],
        features,
      );
      expect(out).toBe("35");
    },
  );
});
