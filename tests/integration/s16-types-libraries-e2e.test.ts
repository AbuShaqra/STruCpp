// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: values that were wrong, and forms that passed the check and failed
 * g++, with their values: CASE ranges with enumeration or constant bounds,
 * interface VAR_IN_OUTs, creation order through MEMCPY and methods, library
 * TYPE defaults of results, members named like their FB, REFERENCE TO
 * properties, `REF(p^)` and `REF= p^`, TYPE aliases of references, and
 * date and time kinds stored through a pointer to their long form.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");

const FEATURES = [
  "+pointer_to",
  "+reference_to",
  "+ref_assign",
  "+property",
  "+fb_property",
  "+self_caret",
];

function library(name: string, source: string): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    dependencies: BUNDLED,
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

/** `(long long)p.A << " " << ...` for the program members named. */
const members = (...names: string[]): string =>
  names.map((n) => `(long long)p.${n}`).join(` << " " << `);

describe.skipIf(!hasGpp)("types, libraries and checks — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16g-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const build = (
    source: string,
    print: string,
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...libraries],
      features: FEATURES,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s16g_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${print} << std::endl;
    return 0;
}
`,
    });
  };

  it("a CASE range with enumeration or constant bounds matches every value between them", () => {
    const out = build(
      `VAR_GLOBAL CONSTANT GN : INT := 6; END_VAR
TYPE XE : (LA := 10, LB := 20, LC := 30, LD := 40); END_TYPE
PROGRAM MAIN
VAR CONSTANT N : INT := 7; END_VAR
VAR i : INT := 5; e : XE := XE#LC; f : XE := XE#LA; c : INT;
  R1 : INT; R2 : INT; R3 : INT; R4 : INT; R5 : INT; END_VAR
CASE i OF 1..N: R1 := 1; ELSE R1 := 2; END_CASE
CASE i OF 1..GN: R2 := 1; ELSE R2 := 2; END_CASE
CASE e OF LB..LD: R3 := 1; ELSE R3 := 2; END_CASE
CASE f OF LB..LD: R4 := 1; XE#LA: R4 := 3; ELSE R4 := 2; END_CASE
FOR c := 1 TO 3 DO
  CASE c OF 2..N: R5 := R5 + 10; EXIT; ELSE R5 := R5 + 1; END_CASE
END_FOR
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5"),
    );
    expect(out).toBe("1 1 1 3 11");
  });

  it("a VAR_IN_OUT of an interface type refers to the caller's interface variable", () => {
    const out = build(
      `INTERFACE I_X
METHOD M : INT
END_METHOD
END_INTERFACE
INTERFACE I_Y EXTENDS I_X
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I_Y
VAR n : INT := 3; END_VAR
METHOD M : INT
n := n + 1;
M := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FU
VAR_IN_OUT A : I_X; END_VAR
VAR_INPUT f : I_X; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Pass : INT
VAR_IN_OUT B : I_X; END_VAR
Pass := Inner(B);
END_METHOD
IF f <> 0 THEN A := f; END_IF
o := A.M();
END_FUNCTION_BLOCK
FUNCTION Inner : INT
VAR_IN_OUT C : I_X; END_VAR
Inner := C.M();
END_FUNCTION
FUNCTION SetIt : BOOL
VAR_IN_OUT C : I_X; END_VAR
VAR_INPUT v : I_X; END_VAR
C := v;
SetIt := TRUE;
END_FUNCTION
PROGRAM MAIN
VAR fx : FX; fy : FX; i : I_X; j : I_X; y : I_Y; fu : FU; b : BOOL;
  R1 : INT; R2 : INT; R3 : INT; R4 : INT; R5 : INT; END_VAR
fu(A := fx, o => R1);
y := fy;
fu(A := y, o => R2);
fu(A := i, f := fx, o => R3);
R4 := fu.Pass(B := i) + 100 * fu.Pass(i);
b := SetIt(C := j, v := fy);
R5 := Inner(j);
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5"),
    );
    // fu(A := i, f := fx) sets i to fx; SetIt sets j to fy (stepped once)
    expect(out).toBe("4 4 5 706 5");
  });

  it("MEMCPY into a global and a method storing into a global instance order a later reader after them", () => {
    const reader = `FUNCTION Q : INT
VAR_EXTERNAL gr : INT; END_VAR
Q := gr;
END_FUNCTION
PROGRAM MAIN
VAR_EXTERNAL gr : INT; END_VAR
VAR X : INT; END_VAR
X := gr;
END_PROGRAM`;
    expect(
      build(
        `FUNCTION W : INT
VAR_EXTERNAL gs : INT; END_VAR
VAR src : INT := 9; END_VAR
MEMCPY(ADR(gs), ADR(src), 2);
W := 0;
END_FUNCTION
FUNCTION R : INT
VAR_EXTERNAL gs : INT; END_VAR
R := gs;
END_FUNCTION
VAR_GLOBAL gs : INT := 1; gq : INT := Q(); gw : INT := W(); gr : INT := R(); END_VAR
${reader}`,
        members("X"),
      ),
    ).toBe("9");
    expect(
      build(
        `FUNCTION_BLOCK FB
VAR_OUTPUT v : INT := 1; END_VAR
METHOD Set : INT
THIS^.Bump();
Set := 0;
END_METHOD
METHOD Bump : INT
v := 9;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION W : INT
VAR_EXTERNAL gf : FB; END_VAR
W := gf.Set();
END_FUNCTION
FUNCTION R : INT
VAR_EXTERNAL gf : FB; END_VAR
R := gf.v;
END_FUNCTION
VAR_GLOBAL gf : FB; gq : INT := Q(); gw : INT := W(); gr : INT := R(); END_VAR
${reader}`,
        members("X"),
      ),
    ).toBe("9");
  });

  it("a FUNCTION or METHOD result of a library TYPE starts at that type's default", () => {
    const lib = library(
      "lres",
      `TYPE LA : ARRAY[0..2] OF INT := [5, 6, 7]; END_TYPE
TYPE LI : INT := 5; END_TYPE
TYPE LTT : TIME := T#3s; END_TYPE`,
    );
    const out = build(
      `FUNCTION F : LA
END_FUNCTION
FUNCTION G : LI
END_FUNCTION
FUNCTION H : LTT
END_FUNCTION
FUNCTION_BLOCK FB
METHOD M : LA
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR a : LA; fb : FB; R1 : INT; R2 : INT; R3 : INT; R4 : DINT; END_VAR
a := F(); R1 := a[1];
a := fb.M(); R2 := a[2];
R3 := G();
R4 := TIME_TO_DINT(H());
END_PROGRAM`,
      members("R1", "R2", "R3", "R4"),
      [lib],
    );
    expect(out).toBe("6 7 5 3000");
  });

  it("a member named like its own FUNCTION_BLOCK, own, inherited and in a library", () => {
    const lib = library(
      "lfbname",
      `FUNCTION_BLOCK LFB
VAR_OUTPUT LFB : INT := 6; END_VAR
END_FUNCTION_BLOCK`,
    );
    const out = build(
      `FUNCTION_BLOCK FB
VAR_INPUT Fb : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Get : INT
Get := FB * 2;
END_METHOD
o := FB + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FB
VAR FD : INT := 5; END_VAR
o := FD + FB;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; d : FD; l : LFB; R1 : INT; R2 : INT; R3 : INT; R4 : INT; END_VAR
f(FB := 3);
R1 := f.o; R2 := f.Get();
d(FB := 4);
R3 := d.o;
l();
R4 := l.LFB;
END_PROGRAM`,
      members("R1", "R2", "R3", "R4"),
      [lib],
    );
    expect(out).toBe("4 6 9 6");
  });

  it("a member of what a REFERENCE TO property refers to, read and written", () => {
    const out = build(
      `TYPE S : STRUCT a : INT; b : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR st : S := (a := 3, b := 4); END_VAR
PROPERTY P : REFERENCE TO S
GET
P REF= st;
END_GET
END_PROPERTY
METHOD M : INT
M := THIS^.P.a + P.b;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR fb : FB; r : REFERENCE TO S; R1 : INT; R2 : INT; R3 : INT; END_VAR
fb.P.b := 11;
R1 := fb.P.b;
R2 := fb.M();
r REF= fb.P;
R3 := r.a;
END_PROGRAM`,
      members("R1", "R2", "R3"),
    );
    expect(out).toBe("11 14 3");
  });

  it("REF(p^) and r REF= p^ refer to the variable the pointer points to", () => {
    const out = build(
      `TYPE E : (E1, E2, E3); END_TYPE
TYPE S : STRUCT a : INT; b : INT; END_STRUCT; END_TYPE
PROGRAM MAIN
VAR g : INT := 4; e : E := E#E2; s : S; st : STRING := 'ab'; t : TON;
  pg : POINTER TO INT; pe : POINTER TO E; ps : POINTER TO S;
  pst : POINTER TO STRING; pt : POINTER TO TON;
  rg : REFERENCE TO INT; re : REFERENCE TO E; rs : REFERENCE TO S;
  rst : REFERENCE TO STRING; rt : REFERENCE TO TON; pr : REF_TO INT;
  R1 : INT; R2 : INT; R3 : INT; R4 : INT; R5 : INT; END_VAR
pg := ADR(g); pe := ADR(e); ps := ADR(s); pst := ADR(st); pt := ADR(t);
rg REF= pg^; re REF= pe^; rs REF= ps^; rst REF= pst^; rt REF= pt^;
rg := 9; re := E#E3; rs.b := 6; rst := 'xyz';
rt(IN := TRUE, PT := T#1s);
R1 := g; R2 := TO_INT(e); R3 := s.b; R4 := LEN(st);
pr := REF(pg^);
pr^ := 8;
R5 := g;
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5"),
    );
    expect(out).toBe("9 2 6 3 8");
  });

  it("a TYPE alias of REF_TO or REFERENCE TO: REF= into one, and an input of one bound to its argument", () => {
    const out = build(
      `TYPE RI : REFERENCE TO INT; END_TYPE
TYPE PRI : REF_TO INT; END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT r : RI; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := r;
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT r : RI; END_VAR
r := r + 1;
F := r;
END_FUNCTION
PROGRAM MAIN
VAR g : INT := 4; h : INT := 1; k : INT := 0; fb : FB; r : RI; pr : PRI;
  R1 : INT; R2 : INT; R3 : INT; R4 : INT; R5 : INT; END_VAR
fb(r := g);
R1 := fb.o;
R2 := F(r := g);
R3 := F(g);
r REF= h;
r := 7;
R4 := h;
pr REF= k;
pr^ := 3;
R5 := k;
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5"),
    );
    expect(out).toBe("4 5 6 7 3");
  });

  it("TIME, DATE, TOD and DT stored or captured through a pointer to their long form", () => {
    const out = build(
      `FUNCTION_BLOCK FB
VAR_OUTPUT t : TIME := T#5s; d : DATE := D#2020-01-01; tod1 : TOD := TOD#00:00:02;
  dt1 : DT := DT#1970-01-01-00:00:03; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR fb : FB; t : TIME := T#2s; lt : LTIME; ld : LDATE; ltod : LTOD; ldt : LDT;
  p : POINTER TO LTIME; pd : POINTER TO LDATE; ptod : POINTER TO LTOD; pdt : POINTER TO LDT;
  R1 : LINT; R2 : LINT; R3 : LINT; R4 : LINT; R5 : LINT; END_VAR
p := ADR(lt); pd := ADR(ld); ptod := ADR(ltod); pdt := ADR(ldt);
p^ := t;
R1 := LTIME_TO_LINT(lt);
fb(t => p^, d => pd^, tod1 => ptod^, dt1 => pdt^);
R2 := LTIME_TO_LINT(lt);
R3 := LDATE_TO_LINT(ld);
R4 := LTOD_TO_LINT(ltod);
R5 := LDT_TO_LINT(ldt);
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5"),
    );
    expect(out).toBe(
      "2000000000 5000000000 1577836800000000000 2000000000 3000000000",
    );
  });
  it("an interface in-out given an instance through THIS^, a member, an inherited member or SUPER^", () => {
    const COMMON = `INTERFACE I_X
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I_X
VAR n : INT; END_VAR
METHOD M : INT
n := n + 1; M := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK USER
VAR_IN_OUT A : I_X; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := A.M();
END_FUNCTION_BLOCK
FUNCTION Call1 : INT
VAR_IN_OUT C : I_X; END_VAR
Call1 := C.M();
END_FUNCTION
`;
    const run = (pous: string, main: string): string =>
      build(
        `${COMMON}${pous}
PROGRAM MAIN
VAR h : HOLDER; R1 : INT; END_VAR
${main}
END_PROGRAM`,
        members("R1"),
      );
    // THIS^.member to an FB's in-out, and to a FUNCTION's
    expect(
      run(
        `FUNCTION_BLOCK HOLDER
VAR fx : FX; u : USER; END_VAR
VAR_OUTPUT o : INT; END_VAR
u(A := THIS^.fx, o => o);
END_FUNCTION_BLOCK`,
        "h(); h(); R1 := h.o;",
      ),
    ).toBe("2");
    expect(
      run(
        `FUNCTION_BLOCK HOLDER
VAR fx : FX; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := Call1(THIS^.fx);
END_FUNCTION_BLOCK`,
        "h(); h(); R1 := h.o;",
      ),
    ).toBe("2");
    // THIS^ itself, positional and named
    expect(
      run(
        `FUNCTION_BLOCK HOLDER IMPLEMENTS I_X
VAR n : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
n := n + 1; M := n;
END_METHOD
o := Call1(THIS^) + 10 * Call1(C := THIS^);
END_FUNCTION_BLOCK`,
        "h(); R1 := h.o;",
      ),
    ).toBe("21");
    // An inherited member, to a FUNCTION and to an FB
    expect(
      run(
        `FUNCTION_BLOCK BASEH
VAR fx : FX; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK HOLDER EXTENDS BASEH
VAR_OUTPUT o : INT; END_VAR
VAR u : USER; END_VAR
o := Call1(fx);
u(A := fx);
o := o + 10 * u.o;
END_FUNCTION_BLOCK`,
        "h(); R1 := h.o;",
      ),
    ).toBe("21");
    // SUPER^.member
    expect(
      run(
        `FUNCTION_BLOCK BASEH
VAR fx : FX; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK HOLDER EXTENDS BASEH
VAR_OUTPUT o : INT; END_VAR
o := Call1(SUPER^.fx);
END_FUNCTION_BLOCK`,
        "h(); R1 := h.o;",
      ),
    ).toBe("1");
  });

  it("MAX, MIN and LIMIT of one enumeration's values order them by value", () => {
    const out = build(
      `TYPE E : (E1 := 10, E2 := 5, E3 := 20); END_TYPE
PROGRAM MAIN
VAR a : E := E#E1; b : E := E#E3; c : E := E#E2;
  R1 : INT; R2 : INT; R3 : INT; R4 : INT; END_VAR
R1 := TO_INT(MAX(a, b));
R2 := TO_INT(MIN(a, c));
R3 := TO_INT(LIMIT(c, b, a));
R4 := TO_INT(MAX(c, E#E1));
END_PROGRAM`,
      members("R1", "R2", "R3", "R4"),
    );
    expect(out).toBe("20 5 10 10");
    // Three or more values, variables and values mixed, and nested
    const more = build(
      `TYPE XE : (LA := 10, LB := 20, LC := 30, LD := 40); END_TYPE
PROGRAM MAIN
VAR a : XE := XE#LB; b : XE := XE#LC; c : XE := XE#LA; d : XE := XE#LD;
  R1 : INT; R2 : INT; R3 : INT; R4 : INT; R5 : INT; R6 : INT; END_VAR
R1 := TO_INT(MAX(a, b, c));
R2 := TO_INT(MIN(a, b, c, d));
R3 := TO_INT(MAX(a, XE#LA, c));
R4 := TO_INT(MIN(MAX(a, b, c), d, XE#LB));
R5 := TO_INT(MAX(a, b, c, d));
R6 := TO_INT(LIMIT(c, MAX(a, b, d), b));
END_PROGRAM`,
      members("R1", "R2", "R3", "R4", "R5", "R6"),
    );
    expect(more).toBe("30 10 20 20 40 30");
  });
});
