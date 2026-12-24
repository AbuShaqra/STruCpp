// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of values reached through pointers and references: CHAR order, captured
 * outputs, REFERENCE TO and `q^` bound to a VAR_IN_OUT, members behind THIS.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const SETS: Record<string, Partial<CompileOptions>> = {
  default: {},
  twincat3: { features: FEATURES },
  "iec-3": { dialect: "iec-3" },
};
const ALL = Object.keys(SETS);
const REFERENCES = ["default", "twincat3"];

const program = (vars: string, body: string): string =>
  `PROGRAM Main
VAR r : ARRAY[0..7] OF INT; ${vars} END_VAR
${body}
END_PROGRAM
`;

interface Case {
  name: string;
  sets: string[];
  source: string;
  expected: string;
  /** The messages of the warnings, when they matter. */
  warnings?: string[];
}

const CASES: Case[] = [
  {
    name: "p^ of a CHAR is ordered by its character code",
    sets: ALL,
    source: program(
      "a : CHAR := CHAR#'$80'; b : CHAR := 'a'; c : CHAR; p : REF_TO CHAR := REF(a); q : REF_TO CHAR := REF(b);",
      `c := MIN(p^, q^); r[0] := BOOL_TO_INT(c = b);
r[1] := BOOL_TO_INT(p^ < b) + 2 * BOOL_TO_INT((p^) < q^) + 4 * BOOL_TO_INT(b > p^);
r[2] := BOOL_TO_INT(p^ >= CHAR#'b') + 2 * BOOL_TO_INT(GT(p^, 'a')) + 4 * BOOL_TO_INT(LT(b, p^));
c := LIMIT('a', p^, 'z'); r[3] := BOOL_TO_INT(c = 'z');
c := MAX(p^, b); r[4] := BOOL_TO_INT(c = a);`,
    ),
    expected: "1 0 7 1 1 0 0 0",
  },
  {
    name: "a CHAR behind an alias, a member, an element, a global and THIS",
    sets: ALL,
    source: `TYPE AC : CHAR; END_TYPE
TYPE S : STRUCT p : REF_TO CHAR; END_STRUCT; END_TYPE
VAR_GLOBAL gc : CHAR := CHAR#'$80'; gp : REF_TO CHAR := REF(gc); END_VAR
FUNCTION F : INT VAR_INPUT p : REF_TO CHAR; b : CHAR; END_VAR
F := BOOL_TO_INT(p^ > b);
END_FUNCTION
FUNCTION_BLOCK G VAR p : REF_TO CHAR; b : CHAR := 'a'; END_VAR
METHOD PUBLIC M : INT VAR_INPUT x : REF_TO CHAR; END_VAR
p := x;
M := BOOL_TO_INT(THIS.p^ > THIS.b) + 2 * BOOL_TO_INT(MAX(THIS.p^, b) = p^);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL gp : REF_TO CHAR; END_VAR
VAR r : ARRAY[0..7] OF INT; a : CHAR := CHAR#'$80'; b : CHAR := 'a'; g : G; s : S;
aa : ARRAY[0..1] OF REF_TO CHAR; ac : AC := CHAR#'$80'; ap : REF_TO AC; END_VAR
aa[1] := REF(a); ap := REF(ac); s.p := REF(a);
r[0] := F(REF(a), b); r[1] := g.M(REF(a));
r[2] := BOOL_TO_INT(aa[1]^ > b); r[3] := BOOL_TO_INT(ap^ > b);
r[4] := BOOL_TO_INT(s.p^ > b); r[5] := BOOL_TO_INT(gp^ > b);
END_PROGRAM
`,
    expected: "1 3 1 1 1 1 0 0",
  },
  {
    name: "the result is stored after an output captured through a pointer to the target",
    sets: ALL,
    source: `TYPE S : STRUCT a : INT; b : INT; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_OUTPUT o : INT; END_VAR o := 5; F := 7; END_FUNCTION
FUNCTION FS : S VAR_OUTPUT o : INT; END_VAR o := 5; FS.a := 7; FS.b := 8; END_FUNCTION
FUNCTION_BLOCK G VAR z : INT; END_VAR
METHOD PUBLIC M : INT VAR_OUTPUT o : INT; END_VAR o := 5; M := 7; END_METHOD
END_FUNCTION_BLOCK
${program(
  "c : INT; p : REF_TO INT := REF(c); s : S; ps : REF_TO S := REF(s); g : G; e1 : BOOL := TRUE; a : ARRAY[0..7] OF INT;",
  `c := F(o => p^); r[0] := c;
p^ := F(o => c); r[1] := c;
s := FS(o => ps^.a); r[2] := s.a * 10 + s.b;
c := g.M(o => p^); r[3] := c;
c := F(EN := e1, o => p^); r[4] := c;
c := 1; a[c] := F(o => p^); r[5] := a[1] * 10 + a[5];
c := 1; a[c] := F(EN := e1, o => p^); r[6] := a[1] * 10 + a[5];
e1 := FALSE; c := 3; c := F(EN := e1, o => p^); r[7] := c;`,
)}`,
    expected: "7 7 78 7 7 70 70 3",
  },
  {
    name: "operands beside a call that writes through a pointer are read in order",
    sets: ALL,
    source: `FUNCTION F : INT VAR_OUTPUT o : INT; END_VAR o := 5; F := 7; END_FUNCTION
FUNCTION I : INT VAR_IN_OUT o : INT; END_VAR o := o + 1; I := 100; END_FUNCTION
FUNCTION B : BOOL VAR_OUTPUT o : INT; END_VAR o := 5; B := TRUE; END_FUNCTION
FUNCTION H : INT VAR_IN_OUT x : INT; y : INT; END_VAR x := F(o => y) + x; H := x; END_FUNCTION
${program(
  "c : INT; w : WORD; p : REF_TO INT := REF(c);",
  `c := 1; r[0] := F(o => p^) + c;
c := 1; r[1] := c + F(o => p^);
c := 1; r[2] := I(o := p^) + c;
c := 1; r[3] := c + I(o := p^);
c := 1; r[4] := F(o => c) + p^;
c := 0; IF F(o => p^) = 7 THEN r[5] := c; END_IF;
r[6] := H(c, c);
c := 0; c := F(o => p^) + F(o => c); r[7] := c;`,
)}`,
    expected: "12 8 102 101 12 5 12 14",
  },
  {
    name: "an output captured into a REFERENCE TO the target",
    sets: REFERENCES,
    source: `TYPE SR : STRUCT rf : REFERENCE TO INT; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_OUTPUT o : INT; END_VAR o := 5; F := 7; END_FUNCTION
FUNCTION B : BOOL VAR_OUTPUT o : INT; END_VAR o := 5; B := TRUE; END_FUNCTION
FUNCTION_BLOCK G VAR c : INT; q : REFERENCE TO INT; p : POINTER TO INT; END_VAR
METHOD PUBLIC M : INT VAR_OUTPUT o : INT; END_VAR o := 5; M := 7; END_METHOD
METHOD PUBLIC N : INT
q REF= c; p := ADR(c);
c := M(o => THIS.q); N := c * 10; c := M(o => THIS.p^); N := N + c;
END_METHOD
END_FUNCTION_BLOCK
${program(
  "c : INT; q : REFERENCE TO INT REF= c; g : G; sr : SR; e1 : BOOL := TRUE;",
  `sr.rf REF= c;
c := F(o => q); r[0] := c;
q := F(o => c); r[1] := c;
c := F(o => sr.rf); r[2] := c;
c := 1; r[3] := F(o => sr.rf) + c;
r[4] := g.N();
c := 0; c.4 := B(o => q); r[5] := c;
c := 0; c.4 := B(EN := e1, o => q); r[6] := c;`,
)}`,
    expected: "7 7 7 12 77 21 21 0",
  },
  {
    name: "a REFERENCE TO given to a VAR_IN_OUT: the in-out is its target",
    sets: REFERENCES,
    source: `VAR_GLOBAL g : INT := 4; END_VAR
FUNCTION F : INT VAR_IN_OUT p : INT; END_VAR
g := 10; F := p; p := p + 1;
END_FUNCTION
FUNCTION_BLOCK K VAR_IN_OUT p : INT; END_VAR VAR_OUTPUT m : REF_TO INT; END_VAR
m := REF(p);
END_FUNCTION_BLOCK
FUNCTION_BLOCK G VAR z : INT; rz : REFERENCE TO INT; END_VAR
METHOD PUBLIC M VAR_IN_OUT p : INT; END_VAR z := 7; p := p + 1; END_METHOD
METHOD PUBLIC N : INT rz REF= z; M(p := THIS.rz); N := z; END_METHOD
END_FUNCTION_BLOCK
FUNCTION FR : INT VAR_INPUT q : REFERENCE TO INT; END_VAR VAR k : K; END_VAR
k(p := q); k.m^ := 9; FR := q;
END_FUNCTION
${program(
  "rf : REFERENCE TO INT REF= g; x : INT := 4; rx : REFERENCE TO INT REF= x; f1 : K; g1 : G;",
  `r[0] := F(p := rf); r[1] := g;
f1(p := rx); f1.m^ := 50; r[2] := x;
r[3] := g1.N(); r[4] := FR(x); r[5] := x;`,
)}`,
    expected: "10 11 50 8 9 9 0 0",
    warnings: [],
  },
  {
    name: "a REFERENCE TO an alias, a subrange, an enumeration or a STRING as an in-out",
    sets: REFERENCES,
    source: `TYPE A : INT; END_TYPE
TYPE SU : INT(0..10); END_TYPE
TYPE E : (E0, E1, E2); END_TYPE
TYPE T8 : STRING(8); END_TYPE
VAR_GLOBAL ga : A; gs : SU; ge : E; gt : STRING; g8 : T8; END_VAR
FUNCTION FA : INT VAR_IN_OUT p : A; END_VAR ga := 5; p := p + 1; END_FUNCTION
FUNCTION FS : INT VAR_IN_OUT p : SU; END_VAR gs := 5; p := p + 1; END_FUNCTION
FUNCTION FE : INT VAR_IN_OUT p : E; END_VAR ge := E2; FE := BOOL_TO_INT(p = E2); END_FUNCTION
FUNCTION FT : INT VAR_IN_OUT p : STRING; END_VAR gt := 'abcd'; FT := LEN(p); END_FUNCTION
FUNCTION F8 : INT VAR_IN_OUT p : T8; END_VAR g8 := 'abc'; F8 := LEN(p); END_FUNCTION
${program(
  "ra : REFERENCE TO A REF= ga; rs : REFERENCE TO SU REF= gs; e : REFERENCE TO E REF= ge; rt : REFERENCE TO STRING REF= gt; t8 : REFERENCE TO T8 REF= g8;",
  `FA(p := ra); r[0] := ga; FS(p := rs); r[1] := gs; r[2] := FE(p := e);
r[3] := FT(p := rt); r[4] := F8(p := t8);`,
)}`,
    expected: "6 6 1 4 3 0 0 0",
    warnings: [],
  },
  {
    name: "a REFERENCE TO inside a shared STRUCT as an in-out",
    sets: REFERENCES,
    source: `TYPE A : INT; END_TYPE
TYPE V : STRUCT v : INT; END_STRUCT; END_TYPE
TYPE SR : STRUCT rf : REFERENCE TO INT; ra : REFERENCE TO A; rv : REFERENCE TO V; END_STRUCT; END_TYPE
CONFIGURATION C
VAR_GLOBAL gs : SR; ga : A; gi : INT; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : Main;
END_RESOURCE
END_CONFIGURATION
FUNCTION FA : INT VAR_IN_OUT p : A; END_VAR VAR_EXTERNAL ga : A; END_VAR ga := 5; p := p + 1; END_FUNCTION
FUNCTION FI : INT VAR_IN_OUT p : INT; END_VAR VAR_EXTERNAL gi : INT; END_VAR gi := 5; p := p + 1; END_FUNCTION
FUNCTION FV : INT VAR_IN_OUT p : V; END_VAR p.v := p.v + 1; END_FUNCTION
FUNCTION_BLOCK K VAR_IN_OUT p : INT; END_VAR VAR_EXTERNAL gi : INT; END_VAR gi := 7; p := p + 1; END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL gs : SR; ga : A; gi : INT; END_VAR
VAR r : ARRAY[0..7] OF INT; k : K; q : REFERENCE TO INT; v : V; END_VAR
gs.ra REF= ga; gs.rf REF= gi; q REF= gi; gs.rv REF= v;
FA(p := gs.ra); r[0] := ga; FI(p := gs.rf); r[1] := gi;
k(p := gs.rf); r[2] := gi; FI(p := q); r[3] := gi; FV(p := gs.rv); r[4] := v.v;
END_PROGRAM
`,
    expected: "6 6 8 6 1 0 0 0",
  },
  {
    name: "q^ of a REF_TO an alias as an in-out of that alias",
    sets: ALL,
    source: `TYPE A : INT; END_TYPE
TYPE AW : WSTRING(8); END_TYPE
TYPE AC : CHAR; END_TYPE
TYPE AD : LDATE; END_TYPE
TYPE S : STRUCT q : REF_TO A; v : A; END_STRUCT; END_TYPE
VAR_GLOBAL ga : A; END_VAR
FUNCTION F VAR_IN_OUT p : A; END_VAR ga := 5; p := p + 1; END_FUNCTION
FUNCTION FW VAR_IN_OUT p : AW; END_VAR p := "abc"; END_FUNCTION
FUNCTION FC VAR_IN_OUT p : AC; END_VAR p := 'x'; END_FUNCTION
FUNCTION FD VAR_IN_OUT p : AD; END_VAR p := LDATE#2020-01-02; END_FUNCTION
FUNCTION_BLOCK K VAR_IN_OUT p : A; END_VAR p := p + 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK G VAR q : REF_TO A; v : A; END_VAR
METHOD PUBLIC M VAR_IN_OUT p : A; END_VAR p := p + 1; END_METHOD
METHOD PUBLIC N : INT q := REF(v); M(p := q^); M(p := THIS.q^); N := v; END_METHOD
END_FUNCTION_BLOCK
${program(
  "q : REF_TO A := REF(ga); x : A; w : AW; qw : REF_TO AW := REF(w); c : AC; qc : REF_TO AC := REF(c); d : AD; qd : REF_TO AD := REF(d); k : K; g : G; s : S; aq : ARRAY[0..1] OF REF_TO A;",
  `F(p := q^); r[0] := ga; q := REF(x); k(p := q^); g.M(p := q^); r[1] := x;
FW(p := qw^); r[2] := LEN(w); FC(p := qc^); r[3] := BOOL_TO_INT(c = 'x');
FD(p := qd^); r[4] := BOOL_TO_INT(d = LDATE#2020-01-02); r[5] := g.N();
s.q := REF(s.v); F(p := s.q^); aq[1] := REF(s.v); F(p := aq[1]^); r[6] := s.v;`,
)}`,
    expected: "6 2 3 1 1 2 2 0",
    warnings: [],
  },
  {
    name: "q^ of a shared REF_TO an alias as an in-out",
    sets: ALL,
    source: `TYPE A : INT; END_TYPE
TYPE S : STRUCT q : REF_TO A; END_STRUCT; END_TYPE
CONFIGURATION C
VAR_GLOBAL gq : REF_TO A; ga : A; gs : S; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : Main;
END_RESOURCE
END_CONFIGURATION
FUNCTION F : INT VAR_IN_OUT p : A; END_VAR VAR_EXTERNAL ga : A; END_VAR ga := 5; p := p + 1; END_FUNCTION
PROGRAM Main
VAR_EXTERNAL gq : REF_TO A; ga : A; gs : S; END_VAR
VAR r : ARRAY[0..7] OF INT; END_VAR
gq := REF(ga); gs.q := REF(ga);
F(p := gq^); r[0] := ga; F(p := gs.q^); r[1] := ga;
END_PROGRAM
`,
    expected: "6 6 0 0 0 0 0 0",
  },
  {
    name: "an output captured into a member behind THIS or SUPER of another type",
    sets: ALL,
    source: `TYPE U : UINT; END_TYPE
TYPE S : STRUCT f : INT; g : DINT; u : U; t : STRING(3); l : LDT; END_STRUCT; END_TYPE
FUNCTION F VAR_OUTPUT a : INT; END_VAR a := 7; END_FUNCTION
FUNCTION FU VAR_OUTPUT a : UINT; END_VAR a := 6; END_FUNCTION
FUNCTION FT VAR_OUTPUT a : STRING; END_VAR a := 'abcdef'; END_FUNCTION
FUNCTION FD VAR_OUTPUT a : DT; END_VAR a := DT#2020-01-01-0:0:0; END_FUNCTION
FUNCTION_BLOCK K VAR_OUTPUT o : INT; END_VAR o := 9; END_FUNCTION_BLOCK
FUNCTION_BLOCK B VAR s : S; t : ARRAY[1..2] OF DINT; d : DINT; END_VAR
METHOD PUBLIC MO VAR_OUTPUT a : INT; END_VAR a := 3; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK G EXTENDS B VAR k : K; ss : ARRAY[0..1] OF S; END_VAR
METHOD PUBLIC M : DINT
F(a => THIS.s.g); F(a => THIS.t[1]); FU(a => THIS.s.u); FT(a => THIS.s.t); FD(a => THIS.s.l);
M := s.g + t[1] * 10 + s.u * 100 + LEN(s.t) * 1000;
IF s.l <> LDT#2020-01-01-0:0:0 THEN M := 0; END_IF;
END_METHOD
METHOD PUBLIC N : DINT
F(a => s.g); F(a => t[2]); F(a => THIS.d); THIS.MO(a => THIS.ss[1].g);
N := s.g + t[2] * 10 + d * 100 + ss[1].g * 1000;
END_METHOD
METHOD PUBLIC O : DINT
k(o => THIS.s.g); k(o => THIS.t[1]); O := s.g + t[1] * 10; F(a => SUPER.s.g); O := O + s.g * 100;
END_METHOD
END_FUNCTION_BLOCK
${program(
  "g : G;",
  "r[0] := DINT_TO_INT(g.M()); r[1] := DINT_TO_INT(g.N()); r[2] := DINT_TO_INT(g.O());",
)}`,
    expected: "3677 3777 799 0 0 0 0 0",
  },
  {
    name: "an output captured into a member reached by THIS^ or a REFERENCE TO member",
    sets: ["twincat3"],
    source: `TYPE S : STRUCT g : DINT; x : LREAL; END_STRUCT; END_TYPE
TYPE SR : STRUCT rf : REFERENCE TO DINT; END_STRUCT; END_TYPE
FUNCTION F VAR_OUTPUT a : INT; END_VAR a := 7; END_FUNCTION
FUNCTION_BLOCK G VAR s : S; rf : REFERENCE TO DINT; d, e : DINT; sr : SR; p : POINTER TO DINT; END_VAR
METHOD PUBLIC M : DINT
rf REF= d; sr.rf REF= e;
F(a => THIS^.s.g); F(a => THIS^.rf); F(a => THIS^.sr.rf); F(a => THIS^.s.x);
M := s.g + d * 10 + e * 100 + LREAL_TO_DINT(s.x) * 1000;
p := ADR(d); d := 0; F(a => THIS^.p^); IF d <> 7 THEN M := 0; END_IF;
END_METHOD
END_FUNCTION_BLOCK
${program("g : G;", "r[0] := DINT_TO_INT(g.M());")}`,
    expected: "7777 0 0 0 0 0 0 0",
  },
  {
    name: "an output of a nested call is stored before the outer call or block runs",
    sets: ALL,
    source: `VAR_GLOBAL gg : INT; END_VAR
FUNCTION F : INT VAR_OUTPUT o : INT; END_VAR o := 5; F := 7; END_FUNCTION
FUNCTION H : INT VAR_INPUT x : INT; END_VAR H := x * 10 + gg; END_FUNCTION
FUNCTION_BLOCK K VAR_INPUT x : INT; y : INT; END_VAR VAR_OUTPUT z : INT; END_VAR
z := x * 100 + y * 10 + gg;
END_FUNCTION_BLOCK
FUNCTION_BLOCK B
METHOD PUBLIC M : INT VAR_INPUT x : INT; END_VAR M := x * 10 + gg; END_METHOD
END_FUNCTION_BLOCK
${program(
  "p : REF_TO INT := REF(gg); k : K; b : B;",
  `gg := 1; r[0] := H(F(o => p^));
gg := 1; k(x := F(o => p^)); r[1] := k.z;
gg := 1; k(x := F(o => p^), y := gg); r[2] := k.z;
gg := 1; r[3] := b.M(F(o => p^));`,
)}`,
    expected: "75 705 755 75 0 0 0 0",
  },
];

describe.skipIf(!hasGpp)("values reached through references", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-refvalue-"));
    pchPath = createPCH(tempDir);
  }, 120_000);

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(
    CASES.flatMap((c, i) =>
      c.sets.map((set) => ({ ...c, set, id: `ref_value_${i}_${set[0]}` })),
    ),
  )(
    "$name ($set)",
    ({ source, expected, set, id, warnings }) => {
      const result = compile(source, {
        headerFileName: "generated.hpp",
        ...SETS[set],
      });
      expect(result.errors.map((e) => e.message)).toEqual([]);
      if (warnings !== undefined) {
        expect(result.warnings.map((w) => w.message)).toEqual(warnings);
      }
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: id,
          extraFlags: ["-fsanitize=address,undefined"],
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 8; i++) std::cout << p.R[i].get() << (i < 7 ? " " : "");
}`,
        }),
      ).toBe(expected);
    },
    60_000,
  );
});

describe("a REFERENCE TO given to a VAR_IN_OUT", () => {
  const F = `FUNCTION F : INT VAR_IN_OUT p : INT; END_VAR p := 1; END_FUNCTION
`;
  const messages = (vars: string, strict: boolean): string[][] => {
    const result = compile(F + program(vars, "r[0] := F(p := q);"), { strict });
    return [result.errors, result.warnings].map((list) =>
      list.map((m) => m.message),
    );
  };

  it("is no other type under --strict", () => {
    expect(messages("x : INT; q : REFERENCE TO INT REF= x;", true)[0]).toEqual(
      [],
    );
  });

  it("still names a target of another type", () => {
    expect(
      messages("x : DINT; q : REFERENCE TO DINT REF= x;", false)[1],
    ).toEqual([
      "VAR_IN_OUT 'p' of type INT is bound to a variable of type REFERENCE TO DINT; it is passed by copy-in / copy-out, not by reference",
    ]);
    expect(
      messages("x : STRING; q : REFERENCE TO STRING REF= x;", false)[0],
    ).toEqual([
      "VAR_IN_OUT 'p' of type INT cannot be bound to a variable of type REFERENCE TO STRING",
    ]);
  });
});
