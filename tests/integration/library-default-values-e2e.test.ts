// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a library TYPE's default computed from its constants, FINAL methods,
 * calls in initial values that leave an output out, and pointer results
 * declared by an alias, in one compile and from a loaded archive.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const profile = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf8",
  ),
) as { features: string[] };
const FEATURES = profile.features.map((f) => `+${f.replace(/^\+/, "")}`);

function library(source: string): {
  archive: StlibArchive;
  warnings: string[];
} {
  const result = compileStlib([{ fileName: "LA.st", source }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
    stNamespace: "LA",
    dependencies: [],
    features: FEATURES,
  });
  expect(result.errors).toEqual([]);
  return {
    archive: loadStlibArchive(JSON.parse(JSON.stringify(result.archive))),
    warnings: (result.warnings ?? []).map((w) => w.message),
  };
}

const errorsOf = (source: string, libraries: StlibArchive[] = []): string[] =>
  compile(source, { features: FEATURES, libraries }).errors.map(
    (e) => e.message,
  );

const DEFAULTS = `TYPE EN : (E0, E1 := 5, E2 := 9); END_TYPE
TYPE S1 : STRUCT a : INT; r : REAL; e : EN; w : WORD; d : INT := 6; END_STRUCT END_TYPE
TYPE S2 : STRUCT s : S1; v : ARRAY[0..1] OF S1; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT
K1 : INT := 10; K2 : INT := K1 - 3; KNEG : INT := -4; KR : REAL := 3; KW : WORD := 16#FF;
KS : S1 := (a := K2, e := E1, r := 1.5); KS2 : S2 := (s := KS, v := [KS, (a := 77)]);
KA : ARRAY[0..2] OF INT := [K1, 2(KNEG)]; KM : ARRAY[1..2, 0..2] OF INT := [1, 2, 3, 4, 5, 6];
END_VAR
TYPE T0 : S1 := (a := KA[1]); END_TYPE
TYPE T1 : S1 := (a := KS.a, e := KS.e); END_TYPE
TYPE T2 : ARRAY[0..1] OF S1 := [(a := LA.K2 * KNEG), (a := KS2.v[1].a)]; END_TYPE
TYPE T3 : INT := KS.d; END_TYPE
TYPE T4 : INT := KM[2, K1 - 8]; END_TYPE
TYPE T5 : REAL := KR / 2; END_TYPE
TYPE T6 : S1 := (w := NOT 16#0F); END_TYPE
TYPE T7 : S1 := (w := KW XOR NOT 16#0F); END_TYPE
FUNCTION FW : WORD
VAR_INPUT x : WORD := NOT 16#0F; END_VAR
FW := x;
END_FUNCTION
`;

const POINTERS = `TYPE PI : POINTER TO INT; END_TYPE
TYPE AL : LWORD; END_TYPE
TYPE E1 : (A0, A1 := 5); END_TYPE
FUNCTION_BLOCK FB
VAR i : INT := 8; END_VAR
METHOD GP : PI
GP := ADR(i);
END_METHOD
METHOD M
VAR_OUTPUT o : PI; END_VAR
o := ADR(i);
END_METHOD
PROPERTY Q : PI
GET
Q := ADR(i);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION LE : E1
LE := A1;
END_FUNCTION
`;

const CALLS = `TYPE IN1 : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION LF : INT
VAR_INPUT a, b : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
LF := a + b; o := a;
END_FUNCTION
FUNCTION_BLOCK FI
VAR v : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR
v := k;
END_METHOD
METHOD FINAL Get : INT
Get := v;
END_METHOD
END_FUNCTION_BLOCK
`;

describe("library defaults and FINAL in the checker", () => {
  it("warns when a default cannot be stored in the library", () => {
    const { archive, warnings } = library(
      `VAR_GLOBAL CONSTANT K : STRING(3) := Name(); M : STRING(3) := 'a$$bcdef'; L : STRING(3) := 'abcdef'; END_VAR
FUNCTION Name : STRING Name := 'abcdef'; END_FUNCTION
TYPE TS : STRING(9) := K; END_TYPE
TYPE TL : STRING(9) := L; END_TYPE
TYPE TM : STRING(9) := M; END_TYPE
TYPE TI : INT := 3; END_TYPE
`,
    );
    expect(
      warnings.filter((w) => w.includes("cannot be stored in the library")),
    ).toEqual([expect.stringContaining("The default of TYPE 'TS'")]);
    const defaults = archive.manifest.types.map((t) => t.defaultValue);
    expect(defaults).toEqual([undefined, "'abc'", "'a$24b'", "3"]);
  });

  it("refuses to declare a FINAL method again or extend a FINAL block", () => {
    const base = `FUNCTION_BLOCK FA
METHOD FINAL M : INT
M := 3;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FINAL FC
END_FUNCTION_BLOCK
`;
    const derived = (
      prefix: string,
    ): string => `FUNCTION_BLOCK D EXTENDS ${prefix}FA
METHOD M : INT
M := 4;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK DC EXTENDS ${prefix}FC
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; c : DC; END_VAR
d.M();
END_PROGRAM
`;
    const refused = [
      expect.stringMatching(/Cannot override FINAL method 'M'/),
      expect.stringMatching(/Cannot extend FINAL FUNCTION_BLOCK/),
    ];
    expect(errorsOf(base + derived(""))).toEqual(refused);
    expect(errorsOf(derived("LA."), [library(base).archive])).toEqual(refused);
  });

  it("refuses a pointer stored in a library's enumeration", () => {
    expect(
      errorsOf(
        `PROGRAM Main
VAR p : POINTER TO INT; e : LA.E1; END_VAR
e := p;
END_PROGRAM
`,
        [library(POINTERS).archive],
      ),
    ).toEqual(["A POINTER TO value cannot be stored in the enumeration E1"]);
  });
});

describe.skipIf(!hasGpp)("library defaults and pointers at run time", () => {
  let dir = "";
  let pchPath = "";
  let runs = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-libdefaults-"));
    pchPath = createPCH(dir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function run(source: string, count: number, libraries: StlibArchive[]) {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features: FEATURES,
      libraries,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `libdefaults_${runs++}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  Program_MAIN prog;
  prog.run();
  for (int i = 0; i < ${count}; i++) std::cout << (int)prog.R[i].get() << " ";
}
`,
    }).trim();
  }
  /** The program against the library's own source, then against its archive. */
  function both(librarySource: string, program: string, count: number) {
    const bare = (s: string): string => s.replaceAll("LA.", "");
    return [
      run(bare(librarySource) + bare(program), count, []),
      run(program, count, [library(librarySource).archive]),
    ];
  }

  it("starts at a default computed from the library's constants", () => {
    const expected = "-4 7 5 -28 77 6 6 15 4080 3855 4080 4080";
    expect(
      both(
        DEFAULTS,
        `PROGRAM Main
VAR r : ARRAY[0..11] OF INT; t0 : LA.T0; t1 : LA.T1; t2 : LA.T2; t3 : LA.T3; t4 : LA.T4;
t5 : LA.T5; t6 : LA.T6; t7 : LA.T7; s : LA.S1 := (w := NOT 16#0F); END_VAR
r[0] := t0.a; r[1] := t1.a; r[2] := TO_INT(t1.e); r[3] := t2[0].a; r[4] := t2[1].a;
r[5] := t3; r[6] := t4; r[7] := TO_INT(t5 * 10.0); r[8] := TO_INT(t6.w AND 16#FFF);
r[9] := TO_INT(t7.w AND 16#FFF); r[10] := TO_INT(s.w AND 16#FFF);
r[11] := TO_INT(LA.FW() AND 16#FFF);
END_PROGRAM
`,
        12,
      ),
    ).toEqual([expected, expected]);
  }, 180_000);

  it("takes pointer results declared by an alias, and nested selections", () => {
    const expected = "8 8 7 7 7 1 1 1 5 5 8";
    expect(
      both(
        POINTERS,
        `VAR_GLOBAL g : INT := LA.LE(); END_VAR
PROGRAM Main
VAR r : ARRAY[0..10] OF INT; f : LA.FB; p : LA.PI; q : POINTER TO INT; a : LA.AL; w : LWORD;
i : INT := 7; no : BOOL; yes : BOOL := TRUE; END_VAR
q := ADR(i);
p := SEL(no, f.GP(), 0); r[0] := p^;
p := SEL(no, f.Q, 0); r[1] := p^;
p := SEL(yes, p, SEL(yes, ADR(i), q)); r[2] := p^;
p := SEL(no, SEL(no, ADR(i), 0), p); r[3] := p^;
p := SEL(yes, p, q) + 0; r[4] := p^;
w := q; IF w = p + 0 THEN r[5] := 1; END_IF
w := f.GP() + 2; IF w = f.GP() + 2 THEN r[6] := 1; END_IF
a := f.GP(); w := f.Q; IF a = w THEN r[7] := 1; END_IF
r[8] := LA.LE(); r[9] := g;
f.M(o => q); r[10] := q^;
END_PROGRAM
`,
        11,
      ),
    ).toEqual([expected, expected]);
  }, 180_000);

  it("calls a FUNCTION with an omitted output in a structure's or FB_init's value", () => {
    const expected = "7 7 7 7 6 6 6";
    expect(
      both(
        CALLS,
        `INTERFACE I_Get
METHOD Get : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FD EXTENDS LA.FI IMPLEMENTS I_Get
END_FUNCTION_BLOCK
VAR_GLOBAL gs : LA.IN1 := (x := LA.LF(3, 4)); ga : ARRAY[0..1] OF LA.IN1 := [(x := 1), (x := LA.LF(3, 4))];
gf : LA.FI(k := LA.LF(4, 2)); END_VAR
PROGRAM Main
VAR r : ARRAY[0..6] OF INT; ls : LA.IN1 := (x := LA.LF(3, 4));
la1 : ARRAY[0..1] OF LA.IN1 := [(x := 1), (x := LA.LF(3, 4))];
li : LA.FI(k := LA.LF(4, 2)); d : FD(k := 6); it : I_Get; END_VAR
r[0] := gs.x; r[1] := ga[1].x; r[2] := ls.x; r[3] := la1[1].x; r[4] := gf.Get(); r[5] := li.Get();
it := d; r[6] := it.Get();
END_PROGRAM
`,
        7,
      ),
    ).toEqual([expected, expected]);
  }, 180_000);
});
