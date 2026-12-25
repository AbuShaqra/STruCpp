// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: forms the TwinCAT set takes beyond IEC 61131-3: a FOR that counts in a
 * member, an element, p^ or a PROPERTY, and a POINTER TO a derived block for a
 * VAR_IN_OUT POINTER TO its base.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const twincat = (
  JSON.parse(
    fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
  ) as { features: string[] }
).features;

const errorsOf = (source: string, features?: readonly string[]): string[] =>
  compile(source, features ? { features } : {}).errors.map(
    (e) => `${e.line}: ${e.message}`,
  );

const BLOCK = `TYPE E1 : (k0, k1, k2, k3); END_TYPE
TYPE S1 : STRUCT a : INT; e : E1; r : INT(0..100); w : WORD; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR_INPUT m : INT; END_VAR
VAR_OUTPUT q : INT; gets : INT; sets : INT; END_VAR
PROPERTY Q1 : INT
GET
  gets := gets + 1; Q1 := q;
END_GET
SET
  sets := sets + 1; q := Q1;
END_SET
END_PROPERTY
METHOD PUBLIC Own : INT
VAR t : INT; END_VAR
FOR Q1 := 1 TO 3 DO t := t + Q1; END_FOR
FOR THIS^.m := 5 TO 1 BY -2 DO t := t + 100; END_FOR
FOR THIS^.Q1 := 1 TO 2 DO t := t + 1000; END_FOR
Own := t;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Idx : INT
VAR_IN_OUT c : INT; END_VAR
c := c + 1; Idx := 1;
END_FUNCTION
FUNCTION Stp : INT
VAR_IN_OUT c : INT; END_VAR
c := c + 1; Stp := -1;
END_FUNCTION
`;

const DERIVED = `FUNCTION_BLOCK D EXTENDS B
METHOD PUBLIC Inherited : INT
FOR Q1 := 3 TO 1 BY -1 DO Inherited := Inherited * 10 + Q1; END_FOR
END_METHOD
END_FUNCTION_BLOCK
`;

const LOOPS = `VAR_GLOBAL gs : S1; gar : ARRAY[0..3] OF INT; END_VAR
PROGRAM Main
VAR
  r : ARRAY[0..19] OF INT; s : S1; ar : ARRAY[0..3] OF INT; p : POINTER TO INT;
  i, c, d, j : INT; x : B; y : D; st : INT := -2; ps : POINTER TO S1;
END_VAR
FOR s.a := 1 TO 10 DO
  IF s.a = 3 THEN CONTINUE; END_IF
  IF s.a = 6 THEN EXIT; END_IF
  CASE s.a OF 4: CONTINUE; END_CASE
  r[0] := r[0] + s.a;
END_FOR
r[1] := s.a;
FOR ar[1] := 10 TO 1 BY st DO r[2] := r[2] + 1; END_FOR
r[3] := ar[1];
p := ADR(i);
FOR p^ := 1 TO 3 DO
  r[4] := r[4] + p^;
  FOR x.m := 1 TO 2 DO r[4] := r[4] + 10; CONTINUE; END_FOR
END_FOR
r[5] := i;
FOR x.Q1 := 1 TO 3 DO r[6] := r[6] + 1; END_FOR
r[7] := x.q; r[8] := x.gets * 10 + x.sets;
FOR ar[Idx(c)] := 1 TO 3 DO ; END_FOR
FOR s.a := 3 TO 1 BY Stp(d) DO ; END_FOR
r[9] := c; r[10] := d;
FOR gs.a := 1 TO 3 DO r[11] := r[11] + gs.a; END_FOR
FOR gar[2] := 1 TO 3 DO r[12] := r[12] + gar[2]; END_FOR
ps := ADR(s);
FOR ps^.a := 1 TO j := 4 DO r[13] := r[13] + 1; END_FOR
FOR s.e := E1.k0 TO E1.k2 DO r[14] := r[14] + 1; END_FOR
FOR s.r := 0 TO 9 BY 3 DO r[15] := r[15] + 1; END_FOR
FOR s.w := 0 TO 2 DO r[16] := r[16] + 1; END_FOR
r[17] := x.Own();
r[18] := y.Inherited();
FOR s.a := 5 TO 1 DO r[19] := 1; END_FOR
END_PROGRAM
`;
// gets of Q1: 4 tests and 3 steps; sets: the start and 3 steps
const LOOPED = "8 6 5 0 66 4 3 4 74 11 7 6 6 4 3 4 3 2306 321 0";

const BASE = `FUNCTION_BLOCK PB
VAR_INPUT n : INT; END_VAR
METHOD PUBLIC V : INT
V := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK PD EXTENDS PB
VAR_INPUT k : INT; END_VAR
METHOD PUBLIC V : INT
V := n * 10;
END_METHOD
END_FUNCTION_BLOCK
TYPE PPB : POINTER TO PB; PPD : POINTER TO PD; END_TYPE
INTERFACE ITF
METHOD Swap : INT
VAR_IN_OUT p : POINTER TO PB; END_VAR
END_METHOD
END_INTERFACE
FUNCTION Take : INT
VAR_IN_OUT p : POINTER TO PB; END_VAR
VAR_INPUT q : POINTER TO PD; END_VAR
Take := p^.V(); p := q;
END_FUNCTION
FUNCTION TakeAlias : INT
VAR_IN_OUT p : PPB; END_VAR
TakeAlias := p^.V(); p := 0;
END_FUNCTION
FUNCTION_BLOCK FT IMPLEMENTS ITF
VAR_IN_OUT p : POINTER TO PB; END_VAR
VAR_INPUT q : POINTER TO PD; END_VAR
VAR_OUTPUT z : INT; END_VAR
METHOD PUBLIC Swap : INT
VAR_IN_OUT p : POINTER TO PB; END_VAR
Swap := p^.V(); p := q;
END_METHOD
z := p^.V();
p := q;
END_FUNCTION_BLOCK
`;

const POINTERS = `TYPE SP : STRUCT p : POINTER TO PD; END_STRUCT END_TYPE
VAR_GLOBAL gp : POINTER TO PD; gs : SP; END_VAR
PROGRAM Main
VAR_EXTERNAL gp : POINTER TO PD; gs : SP; END_VAR
VAR
  r : ARRAY[0..19] OF INT; d1, d2 : PD; p1 : POINTER TO PD; al : PPD;
  pa : ARRAY[0..1] OF POINTER TO PD; f : FT; i : ITF; s : SP;
END_VAR
d1.n := 1; d2.n := 2; f.q := ADR(d2); i := f;
p1 := ADR(d1); r[0] := Take(p := p1, q := ADR(d2)); r[1] := p1^.n;
pa[1] := ADR(d1); f(p := pa[1]); r[2] := f.z; r[3] := pa[1]^.n;
al := ADR(d1); r[4] := f.Swap(p := al); r[5] := al^.n;
s.p := ADR(d1); r[6] := i.Swap(s.p); r[7] := s.p^.n;
gp := ADR(d1); r[8] := Take(gp, ADR(d2)); r[9] := gp^.n;
gs.p := ADR(d1); f(p := gs.p); r[10] := f.z; r[11] := gs.p^.n;
gp := ADR(d1); f(p := gp); r[12] := gp^.n;
p1 := ADR(d1); IF Take(p1, ADR(d2)) = 10 THEN r[13] := p1^.n; END_IF
WHILE Take(p1, ADR(d1)) = 20 DO r[14] := r[14] + 1; END_WHILE
r[15] := p1^.n;
p1 := ADR(d2); r[16] := TakeAlias(p1); IF p1 = 0 THEN r[17] := 1; END_IF
al := ADR(d1); r[18] := TakeAlias(al); IF al = 0 THEN r[19] := 1; END_IF
END_PROGRAM
`;
const POINTED = "10 2 10 2 10 2 10 2 10 2 10 2 2 2 1 1 20 1 10 1";

describe("a POINTER TO a derived block as VAR_IN_OUT (derived_pointer_inouts)", () => {
  const call = (decls: string, body: string): string =>
    `${BASE}FUNCTION_BLOCK Other END_FUNCTION_BLOCK
FUNCTION TakeD : INT VAR_IN_OUT p : POINTER TO PD; END_VAR ; END_FUNCTION
PROGRAM Main VAR ${decls} END_VAR
${body}
END_PROGRAM
`;
  const at = BASE.split("\n").length + 3;
  const refused = (arg: string, what: string, base: string): string =>
    `VAR_IN_OUT 'p' of type POINTER TO ${base} cannot be bound to '${arg}', a POINTER TO ${what}: pass a POINTER TO ${base} variable, set with ADR(...)`;

  it("is refused without the feature, by default and in a set without it", () => {
    const source = call("d : POINTER TO PD; x : POINTER TO PD;", "Take(d, x);");
    const expected = [`${at}: ${refused("d", "PD", "PB")}`];
    expect(errorsOf(source)).toEqual(expected);
    expect(compile(source, {}).errors[0]?.suggestion).toBe(
      "accepted with the feature derived_pointer_inouts",
    );
    const off = twincat.filter((f) => f !== "derived_pointer_inouts");
    expect(errorsOf(source, off)).toEqual(expected);
    expect(errorsOf(source, twincat)).toEqual([]);
  });

  it("keeps refusing a base for a derived one and an unrelated block", () => {
    expect(
      errorsOf(
        call(
          "b : POINTER TO PB; o : POINTER TO Other; q : POINTER TO PD;",
          "TakeD(b);\nTake(o, q);",
        ),
        twincat,
      ),
    ).toEqual([
      `${at}: ${refused("b", "PB", "PD")}`,
      `${at + 1}: ${refused("o", "OTHER", "PB")}`,
    ]);
  });
});

describe("a FOR over a member, an element, p^ or a PROPERTY (for_any_variable)", () => {
  const PLAIN =
    "The control variable of a FOR must be a plain variable, not a member or an element";
  const MAIN = (decls: string, body: string): string =>
    `${BLOCK}PROGRAM Main\nVAR ${decls} END_VAR\n${body}\nEND_PROGRAM\n`;
  const at = BLOCK.split("\n").length + 2;

  it("is refused without the feature, by default and under iec-3", () => {
    const source =
      "TYPE S : STRUCT a : INT; END_STRUCT END_TYPE\nPROGRAM Main\nVAR s : S; END_VAR\nFOR s.a := 0 TO 3 DO ; END_FOR\nEND_PROGRAM\n";
    const refused = [`4: ${PLAIN}`];
    expect(errorsOf(source)).toEqual(refused);
    expect(
      compile(source, { dialect: "iec-3" }).errors.map(
        (e) => `${e.line}: ${e.message}`,
      ),
    ).toEqual(refused);
    const off = twincat.filter((f) => f !== "for_any_variable");
    expect(errorsOf(source, off)).toEqual(refused);
    expect(compile(source, {}).errors[0]?.suggestion).toBe(
      "accepted with the feature for_any_variable",
    );
    expect(errorsOf(source, twincat)).toEqual([]);
  });

  it("refuses a target that is no integer", () => {
    expect(
      errorsOf(
        MAIN(
          "a : ARRAY[0..1] OF REAL; s : S1; b : ARRAY[0..1] OF BOOL;",
          "FOR a[0] := 0 TO 3 DO ; END_FOR\nFOR s.w.0 := 0 TO 1 DO ; END_FOR",
        ),
        twincat,
      ),
    ).toEqual([
      `${at}: FOR control variable 'a[0]' must be an integer type, got REAL`,
      `${at + 1}: FOR control variable 's.w.0' must be an integer type, got BOOL`,
    ]);
  });

  it("refuses a PROPERTY without SET, a constant and an unknown member once", () => {
    const ro = `FUNCTION_BLOCK R
PROPERTY P : INT
GET
P := 1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : R; END_VAR
VAR CONSTANT c : ARRAY[0..1] OF INT := [1, 2]; END_VAR
FOR x.P := 0 TO 3 DO ; END_FOR
FOR c[0] := 0 TO 3 DO ; END_FOR
FOR x.nope := 0 TO 3 DO ; END_FOR
END_PROGRAM
`;
    const errors = errorsOf(ro, twincat);
    expect(errors.map((e) => e.split(":")[0]).sort()).toEqual([
      "11",
      "12",
      "13",
    ]);
  });
});

describe.skipIf(!hasGpp)("the TwinCAT forms run (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-twincat-forms-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const run = (
    source: string,
    testName: string,
    count: number,
    library?: string,
  ): string => {
    const libraries = [];
    if (library !== undefined) {
      const lib = compileStlib([{ source: library, fileName: "lib.st" }], {
        name: "lib",
        version: "1.0.0",
        namespace: "lib",
        features: twincat,
      });
      expect(lib.errors).toEqual([]);
      libraries.push(loadStlibArchive(JSON.parse(JSON.stringify(lib.archive))));
    }
    const result = compile(source, {
      features: twincat,
      headerFileName: "generated.hpp",
      libraries,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << static_cast<int>(p.R[i].get());
  return 0;
}`,
    });
  };

  it("counts in each kind of target as in a plain variable", () => {
    expect(run(BLOCK + DERIVED + LOOPS, "for_targets", 20)).toBe(LOOPED);
  }, 120_000);

  it("counts in the members and the PROPERTY of a library's block", () => {
    expect(run(DERIVED + LOOPS, "for_targets_lib", 20, BLOCK)).toBe(LOOPED);
  }, 120_000);

  // The step may leave the range, as a plain FOR's does; a store in the body may not
  it("ends a loop over a whole subrange in a member, an element and p^", () => {
    const source = `TYPE SR : INT(2..9); SS : STRUCT a : SR; END_STRUCT END_TYPE
VAR_GLOBAL gs : SS; END_VAR
PROGRAM Main
VAR_EXTERNAL gs : SS; END_VAR
VAR r : ARRAY[0..7] OF INT; s : SS; x : SR; ar : ARRAY[0..1] OF SR; p : POINTER TO SR; END_VAR
FOR x := 2 TO 9 DO r[0] := r[0] + 1; END_FOR
FOR s.a := 2 TO 9 DO IF s.a = 4 THEN CONTINUE; END_IF r[1] := r[1] + 1; END_FOR
r[2] := s.a;
FOR ar[1] := 9 TO 2 BY -1 DO r[3] := r[3] + 1; END_FOR
r[4] := ar[1];
p := ADR(x);
FOR p^ := 2 TO 9 DO r[5] := r[5] + 1; END_FOR
FOR gs.a := 2 TO 9 BY 4 DO r[6] := r[6] + gs.a; END_FOR
r[7] := gs.a;
END_PROGRAM
`;
    expect(run(source, "for_subranges", 8)).toBe("8 7 10 8 1 8 8 10");
  }, 120_000);

  it("stores through an in/out POINTER TO a base into the caller's pointer", () => {
    expect(run(BASE + POINTERS, "derived_pointers", 20)).toBe(POINTED);
  }, 120_000);

  it("does so for the in/outs of a library", () => {
    expect(run(POINTERS, "derived_pointers_lib", 20, BASE)).toBe(POINTED);
  }, 120_000);
});
