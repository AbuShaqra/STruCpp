// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: object-oriented forms that passed the check and failed in g++, and the
 * forms beside the refused ones that must keep working. g++ and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

interface Case {
  title: string;
  source: string;
  /** Variables of the PROGRAM to print, and what they print. */
  variables: string;
  expected: string;
}

const CASES: Case[] = [
  {
    title: "addresses of what a REFERENCE TO or POINTER TO property gives",
    source: `TYPE S : STRUCT a : INT; b : ARRAY[0..2] OF INT; END_STRUCT END_TYPE
INTERFACE I
PROPERTY Q : INT
GET END_GET
END_PROPERTY
PROPERTY QR : REFERENCE TO INT
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FX
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA IMPLEMENTS I
VAR_INPUT v : INT := 7; s1 : S; x1 : FX; me : I; END_VAR
PROPERTY PUBLIC Q : INT
GET
Q := v;
END_GET
END_PROPERTY
PROPERTY PUBLIC QR : REFERENCE TO INT
GET
QR REF= v;
END_GET
END_PROPERTY
PROPERTY PUBLIC PS : S
GET
PS := s1;
END_GET
END_PROPERTY
PROPERTY PUBLIC PP : POINTER TO INT
GET
PP := ADR(v);
END_GET
END_PROPERTY
PROPERTY PUBLIC PX : FX
GET
PX := x1;
END_GET
END_PROPERTY
PROPERTY PUBLIC PI : I
GET
PI := me;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; p : POINTER TO INT; r : REF_TO INT; it : I; pp : POINTER TO POINTER TO INT; ps : POINTER TO S; k,k2,k3,k4 : INT; pi : POINTER TO I; END_VAR
it := y; y.me := y;
p := ADR(y.QR); k := p^;
p := ADR(y.PP^); k2 := p^;
p := ADR(it.QR); k3 := p^;
r := REF(y.QR); k4 := r^ + 1;
p := ADR(y.PI.QR);
END_PROGRAM
`,
    variables: "K K2 K3 K4",
    expected: "7 7 7 8",
  },
  {
    title: "the address of a getter's own result",
    source: `FUNCTION_BLOCK FA
VAR v : INT := 7; q : POINTER TO INT; END_VAR
PROPERTY PUBLIC P : INT
GET
P := 4;
q := ADR(P);
q^ := 9;
END_GET
END_PROPERTY
METHOD PUBLIC M : INT
M := P;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; k : INT; p2 : POINTER TO INT; END_VAR
k := y.M();
END_PROGRAM
`,
    variables: "K",
    expected: "9",
  },
  {
    title: "a block that refers to itself and holds a local of its type",
    source: `INTERFACE I
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
VAR p : REF_TO FA; q : I; a : ARRAY[0..1] OF REF_TO FB; END_VAR
VAR_IN_OUT io : FA; END_VAR
METHOD PUBLIC M : INT
VAR t : FA; END_VAR
M := 4;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR x : FA; END_VAR METHOD PUBLIC G : INT
G := x.M();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; r : INT; END_VAR
r := f.G();
END_PROGRAM
`,
    variables: "R",
    expected: "4",
  },
  {
    title: "a VAR_STAT of the own type",
    source: `FUNCTION_BLOCK FD
VAR_OUTPUT n : INT; END_VAR
VAR_STAT i : FD; END_VAR
METHOD PUBLIC M : INT
i.n := i.n + 1;
M := i.n;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d, d2 : FD; r : INT; END_VAR
d.M(); r := d2.M();
END_PROGRAM
`,
    variables: "R",
    expected: "2",
  },
  {
    title: "METHOD calls on the own result of a FUNCTION, METHOD and getter",
    source: `TYPE TX : FX; END_TYPE
INTERFACE I
METHOD S : INT
VAR_INPUT v : INT; END_VAR
END_METHOD
PROPERTY Q : INT
GET END_GET
SET END_SET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
VAR_INPUT o : INT; END_VAR
METHOD PUBLIC S : INT
VAR_INPUT v : INT; END_VAR
o := o + v; S := o;
END_METHOD
METHOD PUBLIC S2 : INT
VAR_INPUT v : INT; END_VAR
VAR_OUTPUT w : INT; END_VAR
o := o + v; S2 := o; w := o * 2;
END_METHOD
PROPERTY PUBLIC Q : INT
GET
Q := o;
END_GET
SET
o := Q;
END_SET
END_PROPERTY
METHOD PUBLIC Me : REFERENCE TO FX
Me REF= THIS^;
Me.S(1);
END_METHOD
ACTION Act:
o := o + 100;
END_ACTION
END_FUNCTION_BLOCK
FUNCTION F : FX
VAR k, k2 : INT; END_VAR
F.S(7); F.S2(v := 1, w => k2); k := F.S(2); F.o := F.o + k + k2; F.Q := F.Q + 1; IF F.S(0) > 0 THEN F.Act(); END_IF
END_FUNCTION
FUNCTION FT : TX
FT.S(7); FT.Act(o := FT.o + 1);
END_FUNCTION
FUNCTION FR : REFERENCE TO FX
VAR_IN_OUT b : FX; END_VAR
FR REF= b; FR.S(30);
END_FUNCTION
FUNCTION_BLOCK FH
VAR_INPUT m : FX; END_VAR
METHOD PUBLIC GI : I
GI := m; GI.S(5); GI.Q := GI.Q + 1;
END_METHOD
PROPERTY PUBLIC P : FX
GET
P := m; P.S(3);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR b, c : FX; t : TX; h : FH; q : I; r1,r2,r3,r4,r5,r6,r7 : INT; END_VAR
b := F(); r1 := b.o;
t := FT(); r2 := t.o; c.o := r2;
FR(c); r3 := c.o;
q := h.GI(); r4 := q.Q; r5 := h.m.o;
c := h.P; r6 := c.o;
b.o := 5; b.Me(); r7 := b.o;
END_PROGRAM
`,
    variables: "R1 R2 R3 R4 R5 R6 R7",
    expected: "137 108 138 6 6 9 6",
  },
  {
    title:
      "METHOD calls on an own result that is an alias of REFERENCE TO, a pointer or a derived block",
    source: `TYPE RX : REFERENCE TO FX; END_TYPE
FUNCTION_BLOCK FX
VAR_INPUT o : INT; END_VAR
METHOD PUBLIC S : INT
VAR_INPUT v : INT := 4; END_VAR
o := o + v; S := o;
END_METHOD
METHOD PUBLIC N : REFERENCE TO FX
N REF= THIS^; N.S();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FY EXTENDS FX
METHOD PUBLIC Self : FY
VAR k : INT; END_VAR
Self.o := 2; k := Self.S(v := Self.S()); 
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FR : RX
VAR_IN_OUT b : FX; END_VAR
FR REF= b; FR.S(30);
END_FUNCTION
FUNCTION FP : POINTER TO FX
VAR_IN_OUT b : FX; END_VAR
FP := ADR(b); FP^.S(3);
END_FUNCTION
PROGRAM Main
VAR c : FX; y : FY; r1,r2 : INT; END_VAR
FR(c); FP(c); r1 := c.o;
y := y.Self(); r2 := y.o;
END_PROGRAM
`,
    variables: "R1 R2",
    expected: "33 12",
  },
  {
    title: "a PRIVATE FB_init",
    source: `FUNCTION_BLOCK FA
VAR v : INT; END_VAR
METHOD PRIVATE FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FA; r1 : INT; END_VAR
r1 := x1.v;
END_PROGRAM
`,
    variables: "R1",
    expected: "1",
  },
  {
    title: "PROTECTED FB_inits of a base and a derived block",
    source: `FUNCTION_BLOCK FA
VAR v : INT; END_VAR
METHOD PROTECTED FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PROTECTED FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := v + 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FB; r1 : INT; END_VAR
r1 := x1.v;
END_PROGRAM
`,
    variables: "R1",
    expected: "3",
  },
  {
    title: "a PRIVATE FB_init of a member with arguments",
    source: `FUNCTION_BLOCK FA
VAR v : INT; END_VAR
METHOD PRIVATE FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; n : INT; END_VAR
v := v + n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR m1 : FA(n := 2); END_VAR
METHOD PUBLIC R : INT
R := m1.v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FH; r1 : INT; END_VAR
r1 := x1.R();
END_PROGRAM
`,
    variables: "R1",
    expected: "2",
  },
  {
    title: "THIS as an init argument",
    source: `TYPE PO : POINTER TO FOut; END_TYPE
FUNCTION_BLOCK FBase
VAR o0 : POINTER TO FOut; END_VAR
METHOD PUBLIC FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; own : POINTER TO FOut; END_VAR
o0 := own;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FIn EXTENDS FBase
VAR o : POINTER TO FOut; a : LWORD; END_VAR
METHOD PUBLIC FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; own : POINTER TO FOut; adr1 : LWORD; pv : PVOID; END_VAR
o := own; a := adr1;
END_METHOD
METHOD PUBLIC R : INT
R := o^.v + o0^.v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA1
VAR o : PO; END_VAR
METHOD PUBLIC FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; own : PO; END_VAR
o := own;
END_METHOD
METHOD PUBLIC R : INT
R := o^.v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FOut
VAR v : INT := 9; inn : FIn(own := THIS, adr1 := THIS, pv := THIS); arr : ARRAY[0..1] OF FIn[(own := THIS, adr1 := 0, pv := 0), (own := THIS, adr1 := 0, pv := 0)]; al : FA1(THIS); END_VAR
METHOD PUBLIC R : INT
VAR loc : FA1(own := THIS); END_VAR
R := inn.R() + arr[1].R() + al.R() + loc.R();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : FOut; r1,r2,r3,r4 : INT; END_VAR
r1 := x.R();
END_PROGRAM
`,
    variables: "R1",
    expected: "54",
  },
  {
    title: "THIS as the initial value of a pointer and an LWORD",
    source: `FUNCTION_BLOCK FA
VAR_INPUT n : INT := 4; END_VAR
VAR l : LWORD := THIS; p : POINTER TO FA := THIS; END_VAR
METHOD PUBLIC M : INT
VAR p2 : POINTER TO FA := THIS; END_VAR
IF l = ADR(THIS^) THEN M := p^.n + p2^.n; END_IF
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r : INT; END_VAR
r := a.M();
END_PROGRAM
`,
    variables: "R",
    expected: "8",
  },
  {
    title: "an ABSTRACT FB_init the derived block provides",
    source: `FUNCTION_BLOCK ABSTRACT FA
VAR_OUTPUT v : INT; END_VAR
METHOD PROTECTED ABSTRACT FB_init : BOOL
VAR_INPUT k : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PROTECTED FB_init : BOOL
VAR_INPUT k : INT; END_VAR
v := v + k;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FB
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FB(k := 3); x2 : FC(4); r1,r2 : INT; END_VAR
r1 := x1.v; r2 := x2.v;
END_PROGRAM
`,
    variables: "R1 R2",
    expected: "3 4",
  },
  {
    title:
      "interfaces that redeclare a METHOD with one signature, in a diamond",
    source: `TYPE T : INT; END_TYPE
INTERFACE A
METHOD M : INT
VAR_INPUT x : INT; END_VAR
END_METHOD
END_INTERFACE
INTERFACE B EXTENDS A
METHOD M : INT
VAR_INPUT x : INT; END_VAR
END_METHOD
END_INTERFACE
INTERFACE C EXTENDS A
METHOD M : INT
VAR_INPUT x : INT; END_VAR
END_METHOD
END_INTERFACE
INTERFACE D EXTENDS B, C
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS D
METHOD PUBLIC M : INT
VAR_INPUT x : INT; END_VAR
M := x + 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FX; q : D; a1 : A; r : INT; END_VAR
q := f; r := q.M(2); a1 := q; r := r + a1.M(4);
END_PROGRAM
`,
    variables: "R",
    expected: "8",
  },
  {
    title: "a METHOD and a PROPERTY of two unrelated bases",
    source: `INTERFACE A
METHOD M : INT
END_METHOD
PROPERTY P : INT
GET END_GET
END_PROPERTY
END_INTERFACE
INTERFACE B
METHOD M : INT
END_METHOD
PROPERTY P : INT
GET END_GET
SET END_SET
END_PROPERTY
END_INTERFACE
INTERFACE D EXTENDS A, B
END_INTERFACE
INTERFACE E EXTENDS D, A
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS E
VAR v : INT; END_VAR
METHOD PUBLIC M : INT
M := 7;
END_METHOD
PROPERTY PUBLIC P : INT
GET
P := v;
END_GET
SET
v := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FX; q : D; e1 : E; b1 : B; r : INT; END_VAR
e1 := f; q := e1; q.P := 30; b1 := q; r := q.M() + q.P + b1.P * 2;
END_PROGRAM
`,
    variables: "R",
    expected: "97",
  },
  {
    title:
      "an interface given an instance through a reference, pointer or interface",
    source: `TYPE S : STRUCT i1 : I; f1 : FX; END_STRUCT END_TYPE
INTERFACE I
METHOD G : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
VAR_INPUT n : INT := 5; END_VAR
METHOD PUBLIC G : INT
G := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FG : INT
VAR_INPUT i : I; END_VAR
FG := i.G();
END_FUNCTION
FUNCTION_BLOCK FA
VAR_INPUT x1 : FX; itf : I; s1 : S; END_VAR
METHOD PUBLIC X : FX
X := x1;
END_METHOD
METHOD PUBLIC XR : REFERENCE TO FX
XR REF= x1;
END_METHOD
METHOD PUBLIC XP : POINTER TO FX
XP := ADR(x1);
END_METHOD
METHOD PUBLIC XI : I
XI := x1;
END_METHOD
METHOD PUBLIC XS : S
XS := s1;
END_METHOD
METHOD PUBLIC Me : REFERENCE TO FA
Me REF= THIS^;
END_METHOD
PROPERTY PUBLIC P : FX
GET
P := x1;
END_GET
END_PROPERTY
PROPERTY PUBLIC PR : REFERENCE TO FX
GET
PR REF= x1;
END_GET
END_PROPERTY
PROPERTY PUBLIC IP : I
GET
IP := itf;
END_GET
SET
itf := IP;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION FF : FX
END_FUNCTION
PROGRAM Main
VAR a : FA; f : FX; r1,r2,r3,r4,r5,r6,r7,r8 : INT; q : I; s : S; b : BOOL; aa : ARRAY[0..1] OF I; END_VAR
q := a.XR(); r1 := q.G();
q := a.XP()^; r2 := q.G();
q := a.XI(); r3 := q.G();
q := a.PR; r4 := q.G();
a.IP := f; q := a.IP; r5 := q.G();
q := a.Me().x1; r6 := q.G();
r7 := FG(a.XR()) + FG(a.PR) + FG(a.x1);
q := a.Me().PR; r8 := q.G();
q := a.Me().s1.f1; q := a.Me().IP;
END_PROGRAM
`,
    variables: "R1 R2 R3 R4 R5 R6 R7 R8",
    expected: "5 5 5 5 5 5 15 5",
  },
];

const LIBRARY = `FUNCTION_BLOCK FA
VAR_OUTPUT v : INT; END_VAR
METHOD PROTECTED FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := 2;
END_METHOD
METHOD PUBLIC Twin : FA
Twin.Add(5);
END_METHOD
METHOD PUBLIC Add
VAR_INPUT n : INT; END_VAR
v := v + n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FAbs
VAR_OUTPUT v : INT; END_VAR
METHOD PUBLIC ABSTRACT FB_init : BOOL
VAR_INPUT k : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
`;

const USES_LIBRARY = `FUNCTION_BLOCK FB EXTENDS FAbs
METHOD PUBLIC FB_init : BOOL
VAR_INPUT k : INT; END_VAR
v := v + k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a, t : FA; b : FB(k := 6); r1, r2, r3 : INT; END_VAR
r1 := a.v; t := a.Twin(); r2 := t.v; r3 := b.v;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("object-oriented forms that failed in g++", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-oopgpp-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    name: string,
    source: string,
    variables: string,
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features: FEATURES,
      libraries,
    });
    expect(result.errors).toEqual([]);
    const print = variables
      .split(" ")
      .map((v) => `std::cout << " " << static_cast<long long>(p.${v});`)
      .join("\n");
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
strucpp::Program_MAIN p;
p.run();
${print}
}
`,
    }).trim();
  };

  CASES.forEach((c, i) => {
    it(c.title, () => {
      expect(run(`oopgpp_${i}`, c.source, c.variables)).toBe(c.expected);
    });
  });

  it("a library's PROTECTED and ABSTRACT FB_init, and a call on its METHOD's own result", () => {
    const built = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
      name: "lib",
      version: "1.0.0",
      namespace: "lib",
      features: FEATURES,
    });
    expect(built.errors ?? []).toEqual([]);
    const archive = loadStlibArchive(
      JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
    );
    expect(run("oopgpp_lib", USES_LIBRARY, "R1 R2 R3", [archive])).toBe(
      "2 7 6",
    );
  });
});
