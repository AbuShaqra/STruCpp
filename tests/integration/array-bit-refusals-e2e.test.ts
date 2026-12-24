// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: which array, STRUCT and bit forms are accepted, refused and how the
 * refusal reads. The accepted ones are built with g++ and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { KNOWN_FEATURES } from "../../src/dialect/features.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

let tempDir: string;
let pchPath: string;
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-arrref-"));
  if (hasGpp) pchPath = createPCH(tempDir);
}, 120000);
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const errorsOf = (source: string, options: CompileOptions = {}): string[] =>
  compile(source, options).errors.map((e) => `${e.line}: ${e.message}`);
const warningsOf = (source: string, options: CompileOptions = {}): string[] => {
  const r = compile(source, options);
  expect(r.errors).toEqual([]);
  return r.warnings.map((w) => `${w.line}: ${w.message}`);
};

/** Compile, build and run `source`; `body` prints from `strucpp::Program_MAIN prog`. */
function run(
  testName: string,
  source: string,
  body: string,
  options: CompileOptions = {},
): string {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  expect(r.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName,
    mainCode: `
#include <iostream>
int main() {
    ${body}
    return 0;
}
`,
  }).trim();
}

/** The program run once for each N below `count`, printing the fault or `ok`. */
const faultsPerCase = (count: number): string => `
    for (int n = 0; n < ${count}; n++) {
        strucpp::Program_MAIN prog;
        prog.N = n;
        try { prog.run(); std::cout << "ok\\n"; }
        catch (const std::exception& e) { std::cout << e.what() << "\\n"; }
    }`;

describe("a bit of a subrange variable", () => {
  it("is refused past the width of the base type", () => {
    expect(
      errorsOf(`TYPE SB : BYTE(0..5); END_TYPE
PROGRAM Main
VAR s : SB; r : BOOL; END_VAR
r := s.7;
r := s.8;
END_PROGRAM`),
    ).toEqual(["5: Bit index 8 is out of range for type SB (0..7)"]);
  });

  it("is accepted for a library's subrange, which checks the store", () => {
    const lib = compileStlib(
      [{ source: "TYPE SB : BYTE(0..5); END_TYPE", fileName: "l.st" }],
      { name: "l", version: "1.0.0", namespace: "l" },
    );
    expect(lib.success).toBe(true);
    const r = compile(
      `PROGRAM Main VAR s : SB; END_VAR s.2 := TRUE; END_PROGRAM`,
      { libraries: [lib.archive] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("iec_subrange_store(");
  });

  it.skipIf(!hasGpp)("is read and written wherever the variable is", () => {
    expect(
      run(
        "subrange_bits",
        `TYPE SB : BYTE(0..5); SI : INT(-4..5); ASB : SB; ST1 : STRUCT f : SB; w : WORD; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT GK : INT := 1; GE : INT := 6 / 2; END_VAR
VAR_GLOBAL gs : SB; gst : ST1; END_VAR
FUNCTION_BLOCK FB
VAR_INPUT CONSTANT ck : INT := 2; END_VAR
VAR_INPUT w : WORD; END_VAR
VAR_OUTPUT q : BOOL; s : SB; END_VAR
VAR ps : SB; END_VAR
PROPERTY P : SB
GET P := ps; END_GET
SET ps := P; END_SET
END_PROPERTY
METHOD M : SB
VAR_INPUT v : SB; END_VAR
M := v; M.0 := TRUE;
END_METHOD
q := w.ck;
s.2 := TRUE;
END_FUNCTION_BLOCK
FUNCTION F : BOOL
VAR_IN_OUT a : SB; END_VAR
a.0 := TRUE; F := a.GK;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL CONSTANT GK : INT; GE : INT; END_VAR
VAR_EXTERNAL gs : SB; gst : ST1; END_VAR
VAR s : SB; a : ASB; n : SI := -4; st : ST1; arr : ARRAY[0..2] OF SB; fbi : FB; w : WORD := 16#0008;
 r1, r2, r3, r4, r5, r6 : BOOL; p : REF_TO SB; i : INT := 1; x : INT; END_VAR
s.0 := TRUE; a.GK := TRUE; r1 := n.15; r2 := n.0; n.0 := TRUE;
st.f.2 := TRUE; arr[i].2 := TRUE; arr[i].GK := FALSE; 
fbi(ck := 3, w := w); r3 := fbi.q; r4 := w.GE;
fbi.P.0 := TRUE; 
gs.2 := TRUE; gst.f.0 := TRUE; gst.f.GK := FALSE; gst.w.GK := TRUE;
p := REF(s); p^.2 := TRUE;
r5 := F(st.f);
x := fbi.M(4);
END_PROGRAM`,
        `strucpp::Program_MAIN p; p.run();
    auto out = [](long long v) { std::cout << v << " "; };
    out(p.S); out(p.A); out(p.N); out(p.ST.F); out(p.ARR[1]); out(p.FBI.S);
    out((bool)p.R1); out((bool)p.R2); out((bool)p.R3); out((bool)p.R4);
    out((bool)p.R5); out(p.X); out(p.FBI.PS);`,
      ),
    ).toBe("5 2 -3 5 4 4 1 0 1 1 0 5 1");
  });

  it.skipIf(!hasGpp)("faults when the store leaves the range", () => {
    const out = run(
      "subrange_bit_faults",
      `TYPE SB : BYTE(0..5); ST1 : STRUCT f : SB; END_STRUCT; END_TYPE
VAR_GLOBAL gs : SB := 3; gt : ST1; END_VAR
FUNCTION_BLOCK FB
VAR ps : SB; st : ST1; END_VAR
PROPERTY P : SB
GET P := ps; END_GET
SET ps := P; END_SET
END_PROPERTY
METHOD G : REFERENCE TO ST1
G REF= st;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR_INPUT n : INT; END_VAR
VAR s : SB := 3; st : ST1; arr : ARRAY[0..2] OF SB; fbi : FB; p : REF_TO SB; r : REFERENCE TO SB; rg : REFERENCE TO SB; rt : REFERENCE TO ST1; w : WORD; END_VAR
VAR CONSTANT k : INT := ABS(-8); k3 : INT := ABS(-17); END_VAR
CASE n OF
0: s.2 := TRUE;
1: st.f.3 := TRUE;
2: arr[1].3 := TRUE;
3: fbi.P.3 := TRUE;
4: p := REF(s); p^.2 := TRUE;
5: r REF= s; r.2 := TRUE;
6: rg REF= gs; rg.2 := TRUE;
7: gs.2 := TRUE;
8: gt.f.3 := TRUE;
9: rt REF= gt; rt.f.3 := TRUE;
10: fbi.G().f.3 := TRUE;
11: w.k3 := TRUE;
12: w.k := TRUE;
END_CASE
END_PROGRAM`,
      faultsPerCase(13),
      {
        features: KNOWN_FEATURES,
      },
    );
    expect(out.split("\n")).toEqual([
      "Value 7 outside 0..5 stored in S in MAIN, line 18",
      "Value 8 outside 0..5 stored in ST.F in MAIN, line 19",
      "Value 8 outside 0..5 stored in ARR in MAIN, line 20",
      "Value 8 outside 0..5 stored in FBI.P in MAIN, line 21",
      "Value 7 outside 0..5 stored in P in MAIN, line 22",
      "Value 7 outside 0..5 stored in R in MAIN, line 23",
      "Value 7 outside 0..5 stored in RG in MAIN, line 24",
      "Value 7 outside 0..5 stored in GS in MAIN, line 25",
      "Value 8 outside 0..5 stored in GT.F in MAIN, line 26",
      "Value 8 outside 0..5 stored in RT.F in MAIN, line 27",
      "Value 8 outside 0..5 stored in FBI.G().F in MAIN, line 28",
      "Bit index out of range: 17 in MAIN, line 29",
      "ok",
    ]);
  });
});

describe("a bit selected by a name", () => {
  const main = (body: string): string => `VAR_GLOBAL gk : INT := 1; END_VAR
PROGRAM Main
VAR CONSTANT k : INT := 20; kd : INT := 34 / 2; k2 : INT := 2; neg : INT := -1; tk : TIME := T#1s; rk : REAL := 1.0; bk : BOOL := TRUE; END_VAR
VAR w : WORD; r : REAL := 1.0; b : BOOL; i : INT; s : STRING; aw : ARRAY[0..1] OF WORD; END_VAR
${body}
END_PROGRAM`;

  it("needs an integer constant inside the width", () => {
    const by =
      "5: A bit is selected by a number or an integer constant, not by";
    expect(errorsOf(main("b := w.k2; w.k2 := TRUE; aw[i].k2 := b;"))).toEqual(
      [],
    );
    for (const [body, message] of [
      ["w.k := TRUE;", "5: Bit index 20 is out of range for type WORD (0..15)"],
      [
        "w.kd := TRUE;",
        "5: Bit index 17 is out of range for type WORD (0..15)",
      ],
      ["b := w.neg;", "5: Bit index -1 is out of range for type WORD (0..15)"],
      ["b := w.r;", `${by} the variable 'r'`],
      ["w.i := TRUE;", `${by} the variable 'i'`],
      ["b := w.gk;", `${by} the variable 'gk'`],
      ["aw[0].i := b;", `${by} the variable 'i'`],
      ["b := w.tk;", `${by} 'tk' of type TIME`],
      ["b := w.rk;", `${by} 'rk' of type REAL`],
      ["b := w.bk;", `${by} 'bk' of type BOOL`],
      ["b := r.k2;", "5: Bit access is not valid on type REAL"],
      ["b := s.k2;", "5: Bit access is not valid on type STRING"],
      ["b := w.k2.k2;", "5: A value of type 'WORD' has no member 'k2'"],
    ] as const) {
      expect(errorsOf(main(body)), body).toEqual([message]);
    }
  });

  it("takes the value of the global a VAR_EXTERNAL CONSTANT names", () => {
    expect(
      errorsOf(`VAR_GLOBAL CONSTANT gk : INT := 17; gl : INT := 3; END_VAR
PROGRAM Main
VAR_EXTERNAL CONSTANT gk : INT; gl : INT; END_VAR
VAR w : WORD; END_VAR
w.gl := TRUE;
w.gk := TRUE;
END_PROGRAM`),
    ).toEqual(["6: Bit index 17 is out of range for type WORD (0..15)"]);
  });

  it("is checked in METHOD, PROPERTY and ACTION bodies", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK FB
VAR w : WORD; v : INT; END_VAR
METHOD M
w.v := TRUE;
END_METHOD
PROPERTY PUBLIC P : WORD
GET
P := w; P.v := TRUE;
END_GET
END_PROPERTY
ACTION A : w.v := TRUE; END_ACTION
END_FUNCTION_BLOCK`)
        .map((e) => e.split(":")[0])
        .sort(),
    ).toEqual(["11", "4", "8"]);
  });
});

describe("a UNION or STRUCT OVERLAP member of a type with its own default", () => {
  const types = (open: string, close: string): string =>
    `TYPE SR : INT(3..5); D : INT := 4; P : STRUCT a : SR; END_STRUCT;
U : ${open} r : SR; l : INT; d1 : D; ar : ARRAY[0..1] OF SR; p1 : P; ad : ARRAY[0..1] OF D; ${close}; END_TYPE`;
  const main = `
PROGRAM Main
VAR u1 : U; h : ARRAY[0..1] OF U; x : INT; y : INT; END_VAR
x := u1.l; u1.l := 4; y := u1.r; h[1].d1 := 7;
END_PROGRAM`;

  it("still refuses a written initial value", () => {
    expect(
      errorsOf(
        "TYPE SR : INT(3..5);\nU : STRUCT OVERLAP\nr : SR := 4; l : INT; END_STRUCT; END_TYPE",
      ),
    ).toEqual([
      "3: Member 'r' of STRUCT OVERLAP 'U' has an initial value: an overlapped structure cannot be initialized explicitly",
    ]);
  });

  it.skipIf(!hasGpp)("starts at zero, as every member does", () => {
    const body = `strucpp::Program_MAIN p; p.run();
    std::cout << p.X.get() << " " << p.Y.get() << " " << p.H[1].L.get();`;
    expect(
      run("overlap", types("STRUCT OVERLAP", "END_STRUCT") + main, body),
    ).toBe("0 4 7");
    expect(
      run("union", types("UNION", "END_UNION") + main, body, {
        features: ["union"],
      }),
    ).toBe("0 4 7");
  });
});

describe("ARRAY[*] beside fixed bounds", () => {
  const message =
    "An ARRAY mixes '*' with fixed bounds: '*' stands for every dimension or for none";

  it("is refused wherever an ARRAY type is written", () => {
    expect(
      errorsOf(`FUNCTION F : INT
VAR_IN_OUT
a : ARRAY[*, 0..1] OF INT;
b : ARRAY[0..1, *] OF INT;
c : ARRAY[*, *] OF INT;
END_VAR
F := a[0, 1];
END_FUNCTION
FUNCTION_BLOCK FB
METHOD M
VAR_INPUT
d : ARRAY[*, *, 1..2] OF INT;
END_VAR
END_METHOD
END_FUNCTION_BLOCK`),
    ).toEqual([`3: ${message}`, `4: ${message}`, `12: ${message}`]);
  });
});

describe("a FOR control variable that is a member or an element", () => {
  const message =
    "The control variable of a FOR must be a plain variable, not a member or an element";

  it("gives one message", () => {
    expect(
      errorsOf(`TYPE S : STRUCT i : INT; step : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR i : INT; n : INT; p : POINTER TO INT; END_VAR
FOR THIS.i := 0 TO 3 DO n := n + 1; IF n > 2 THEN EXIT; END_IF END_FOR
FOR p^ := 0 TO 3 DO n := n + 1; END_FOR
FOR THIS := 0 TO 3 DO n := n + 1; END_FOR
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S; a : ARRAY[0..3] OF INT; l : INT; END_VAR
FOR s.i := 0 TO 3 DO l := l + 1; END_FOR
FOR s.step := 0 TO 6 BY 2 DO l := l + 1; END_FOR
FOR a[0] := 0 TO 3 DO l := l + 1; END_FOR
FOR l := 0 TO 3 DO a[l] := l; END_FOR
END_PROGRAM`),
    ).toEqual([4, 5, 6, 10, 11, 12].map((line) => `${line}: ${message}`));
  });
});

describe("a constant of the element's ARRAY type beside a list", () => {
  const main = (
    decl: string,
  ): string => `TYPE T : ARRAY[0..1] OF INT; T3 : ARRAY[0..2] OF INT; END_TYPE
VAR_GLOBAL CONSTANT KT : T := [4,5]; K3 : T3 := [1,2,3]; END_VAR
PROGRAM Main
VAR a : ${decl}; END_VAR
END_PROGRAM`;

  it("must be of that type, a single value is refused", () => {
    const mixes =
      "4: Initializer for 'a' mixes nested and flat values. Either give every element its own list, or write the whole array flat.";
    const bounds =
      "4: Cannot store ARRAY[0..2] OF INT in a variable of type ARRAY[0..1] OF INT; the bounds differ";
    for (const [decl, message] of [
      ["ARRAY[0..1] OF T := [3, [8,9]]", mixes],
      ["ARRAY[0..1,0..1] OF INT := [KT, [8,9]]", mixes],
      ["ARRAY[0..1] OF T := [K3, [8,9]]", bounds],
      ["T := K3", bounds],
      [
        "ARRAY[0..1] OF T := [KT, [8,9], KT]",
        "4: Initializer for 'a' has 3 entries but that dimension holds 2. The extra entries would be discarded.",
      ],
    ] as const) {
      expect(errorsOf(main(decl)), decl).toEqual([message]);
    }
  });

  it.skipIf(!hasGpp)("gives each element its own value", () => {
    expect(
      run(
        "constant_beside_list",
        `TYPE T : ARRAY[0..1] OF INT; TT : ARRAY[0..1] OF T; H : STRUCT m : ARRAY[0..1] OF T := [[1,2],[3,4]]; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT KT : T := [4,5]; KT2 : TT := [KT, [6,7]]; END_VAR
FUNCTION F : INT
VAR b : ARRAY[0..1] OF T := [KT, [8,9]]; END_VAR
F := b[0][1] * 10 + b[1][0];
END_FUNCTION
FUNCTION_BLOCK FB
VAR CONSTANT K1 : T := [1,2]; END_VAR
VAR b : ARRAY[0..2] OF T := [[8,9], 2(K1)]; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : ARRAY[0..1] OF T := [KT, [8,9]]; c : ARRAY[0..1,0..1] OF T := [KT, [1,2], KT, [3,4]]; d : ARRAY[0..1] OF TT := [KT2, [KT,[1]]];
e : ARRAY[0..1] OF ARRAY[0..1] OF INT := [[8,9], KT]; h1 : H := (m := [KT, [5,6]]); g : ARRAY[0..1,0..1] OF T := [[KT,[1,2]],[[3,4],KT]]; fbi : FB; x : INT; v : T := [7,7]; w : ARRAY[0..1] OF T := [v, [1]]; END_VAR
x := F();
END_PROGRAM`,
        `strucpp::Program_MAIN p; p.run();
std::cout<<p.X.get(); auto T=[](auto&t){std::cout<<" "<<t[0].get()<<","<<t[1].get();};
T(p.B[0]);T(p.B[1]);std::cout<<" |";T(p.C(0,0));T(p.C(0,1));T(p.C(1,0));T(p.C(1,1));std::cout<<" |";T(p.D[0][0]);T(p.D[0][1]);T(p.D[1][0]);T(p.D[1][1]);std::cout<<" |";T(p.E[0]);T(p.E[1]);T(p.H1.M[0]);T(p.H1.M[1]);
std::cout<<" |";T(p.G(0,0));T(p.G(0,1));T(p.G(1,0));T(p.G(1,1));std::cout<<" |";T(p.FBI.B[0]);T(p.FBI.B[1]);T(p.FBI.B[2]);T(p.W[0]);T(p.W[1]);std::cout<<"";`,
      ),
    ).toBe(
      "58 4,5 8,9 | 4,5 1,2 4,5 3,4 | 4,5 6,7 4,5 1,0 | 8,9 4,5 4,5 5,6 | 4,5 1,2 3,4 4,5 | 8,9 1,2 1,2 7,7 1,0",
    );
  });
});

describe("= and <> of two STRUCT types", () => {
  const main = (
    statement: string,
  ): string => `TYPE S : STRUCT a : INT; END_STRUCT; AS : S; T : STRUCT a : INT; END_STRUCT;
H : STRUCT f : T; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT KS : S := (a := 1); KT : T := (a := 1); END_VAR
FUNCTION FT : T FT.a := 1; END_FUNCTION
PROGRAM Main
VAR s1 : S; t1 : T; as1 : AS; h1 : H; ar : ARRAY[0..1] OF T; p : REF_TO T; r : BOOL; END_VAR
${statement}
END_PROGRAM`;

  it("are refused, one type through an alias is not", () => {
    for (const same of ["s1 = as1", "KS <> s1", "h1.f = ar[1]", "KT = p^"]) {
      expect(errorsOf(main(`r := ${same};`)), same).toEqual([]);
    }
    for (const other of ["t1", "h1.f", "ar[0]", "p^", "KT", "FT()"]) {
      expect(errorsOf(main(`r := s1 = ${other};`)), other).toEqual([
        "7: = cannot compare S with T: they are different STRUCT types; compare their members",
      ]);
    }
    expect(errorsOf(main("IF KS <> KT THEN ; END_IF"))).toEqual([
      "7: <> cannot compare S with T: they are different STRUCT types; compare their members",
    ]);
  });
});

describe("a warning about a repeated value", () => {
  it("is given once", () => {
    const wraps =
      "The constant expression is -1, outside USINT (0..255): it wraps";
    expect(
      warningsOf(`TYPE S : STRUCT u : USINT; END_STRUCT; END_TYPE
VAR_GLOBAL
g : ARRAY[0..2] OF USINT := [3(-1)];
END_VAR
PROGRAM Main
VAR
a : ARRAY[0..99] OF USINT := [100(-1)];
b : ARRAY[0..2] OF S := [3((u := -1))];
c : ARRAY[0..2, 0..1] OF USINT := [3([-1, 2])];
d : ARRAY[0..3] OF USINT := [-1, 3(-1)];
END_VAR
END_PROGRAM`).filter((w) => w.includes("wraps")),
    ).toEqual([7, 8, 9, 10, 10, 3].map((line) => `${line}: ${wraps}`));
  });
});

describe("a whole ARRAY[*] assignment of another length", () => {
  it.skipIf(!hasGpp)("faults with the variable, POU and line", () => {
    const fault = "Array lengths differ in a whole-array assignment to";
    expect(
      run(
        "vla_lengths",
        `FUNCTION F : INT
VAR_IN_OUT v : ARRAY[*] OF INT; w : ARRAY[*] OF INT; END_VAR
v := w;
END_FUNCTION
FUNCTION F2 : INT
VAR_IN_OUT v : ARRAY[*,*] OF INT; w : ARRAY[*,*] OF INT; END_VAR
v := w;
END_FUNCTION
FUNCTION F3 : INT
VAR_IN_OUT v : ARRAY[*,*,*] OF INT; w : ARRAY[*,*,*] OF INT; END_VAR
v := w;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT v : ARRAY[*] OF INT; END_VAR
VAR l : ARRAY[0..3] OF INT; END_VAR
METHOD M
VAR_INPUT w : ARRAY[*] OF INT; END_VAR
VAR_OUTPUT o : ARRAY[*] OF INT; END_VAR
o := w;
END_METHOD
v := l;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_INPUT n : INT; END_VAR
VAR a : ARRAY[0..1] OF INT; b : ARRAY[1..4] OF INT; c : ARRAY[2..3] OF INT := [5,6]; a2 : ARRAY[0..1,0..1] OF INT; b2 : ARRAY[0..1,0..2] OF INT; 
a3 : ARRAY[0..1,0..1,0..1] OF INT; b3 : ARRAY[0..1,0..1,0..2] OF INT; x : INT; fbi : FB; END_VAR
CASE n OF
0: x := F(a, b);
1: x := F2(a2, b2);
2: x := F3(a3, b3);
3: fbi(v := a);
4: fbi.M(w := b, o => a);
5: x := F(a, c);
END_CASE
END_PROGRAM`,
        faultsPerCase(6),
      ).split("\n"),
    ).toEqual([
      `${fault} V in F, line 3`,
      `${fault} V in F2, line 7`,
      `${fault} V in F3, line 11`,
      `${fault} V in FB, line 21`,
      `${fault} O in FB.M, line 19`,
      "ok",
    ]);
  });
});
