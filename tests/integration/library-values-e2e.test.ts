// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a library declares has the same value and the same use in a program, a second library and one program with the same source.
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

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

type DialectSet = "default" | "twincat" | "iec-3";

interface Case {
  name: string;
  sets: DialectSet[];
  libraries: Record<string, string>;
  program: string;
  /** The variables of Main to compare, by name. */
  results: string[];
  expected: string;
}

/** The TYPE defaults of a library that name a constant of another library. */
const LIBRARY_CONSTANTS: Case[] = [
  {
    name: "a TYPE's default naming another library's constant",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "beside a STRING of the constant's name",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : STRING := 'a'; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "in an ARRAY default",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : ARRAY[0..1] OF INT := [K, 2];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b[0]*10+b[1];
END_PROGRAM
`,
    results: ["r"],
    expected: "62",
  },
  {
    name: "in a STRUCT alias's default",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE S : STRUCT a : INT; END_STRUCT; T : S := (a := K);
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : INT := 1; b : T; r : INT; END_VAR
r := b.a;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "in a subrange's default",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT(1..9) := K;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "in an expression",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K + 0;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "beside a variable of a library block",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K;
END_TYPE
FUNCTION_BLOCK F
VAR b : B; K : INT := 1; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := b;
END_FUNCTION_BLOCK
`,
    },
    program: `
PROGRAM Main
VAR f : F; r : INT; END_VAR
f(); r := f.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "beside a field of a library STRUCT",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K; S : STRUCT K : INT := 2; m : B; END_STRUCT;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.m;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "beside a field of the program's STRUCT",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K;
END_TYPE
`,
    },
    program: `
TYPE S : STRUCT K : INT := 2; m : B; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.m;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "an enumeration value of another library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : (P1, P2, P3);
END_TYPE
`,
      LB: `
TYPE A : ARRAY[0..1] OF E := [P3, P2];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR P3 : INT := 7; a : A; r : INT; END_VAR
r := TO_INT(a[0])*10+TO_INT(a[1]);
END_PROGRAM
`,
    results: ["r"],
    expected: "21",
  },
  {
    name: "REAL, TIME and STRING constants",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : REAL := 2.5; L : TIME := T#3ms; S : STRING := 'abc'; END_VAR
`,
      LB: `
TYPE B : REAL := K; C : TIME := L; D : STRING := S;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K, L, S : INT := 1; b : B; c : C; d : D; r : INT; END_VAR
r := REAL_TO_INT(b * 10.0) + LEN(d); IF c = T#3ms THEN r := r + 100; END_IF
END_PROGRAM
`,
    results: ["r"],
    expected: "128",
  },
  {
    name: "a constant of a third library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
VAR_GLOBAL CONSTANT K2 : INT := K + 1; END_VAR
`,
      LC: `
TYPE B : INT := K2;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K, K2 : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "7",
  },
  {
    name: "enumeration and STRUCT constants",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE E : (P1, P2, P3); S : STRUCT e : E; k : INT; END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT KE : E := P3; KS : S := (e := P2, k := 8); END_VAR
`,
      LB: `
TYPE T : S := (e := P3, k := 4); U : E := KE; V : S := KS; W : E := KS.e; X : ARRAY[0..1] OF S := [(e := P2), (e := KE, k := KS.k)];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR P1, P2, P3, KE, KS : INT := 7; t : T; u : U; v : V; w : W; x : X; r : DINT; END_VAR
r := TO_INT(t.e)*100000+TO_INT(u)*10000+v.k*1000+TO_INT(v.e)*100+TO_INT(w)*10+x[1].k+TO_INT(x[1].e);
END_PROGRAM
`,
    results: ["r"],
    expected: "228120",
  },
  {
    name: "constants of each kind of type",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE Al : INT := 3;
END_TYPE
VAR_GLOBAL CONSTANT A : ARRAY[0..2] OF REAL := [1.5, 2.5]; B : BOOL := TRUE; W : WORD := 16#FF; L : LINT := 9007199254740995; N : INT := -4; Q : Al := 5; TD : DATE := D#2020-01-02; U : USINT := 200; END_VAR
`,
      LB: `
TYPE TA : REAL := A[1]; TB : BOOL := B; TW : WORD := W; TL : LINT := L; TN : INT := N * 2; TQ : INT := Q; TT : DATE := TD; TU : INT := U + 100; TAA : ARRAY[0..2] OF REAL := A;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR A, B, W, L, N, Q, TD, U : STRING := 'x'; a1 : TA; b1 : TB; w1 : TW; l1 : TL; n1 : TN; q1 : TQ; d1 : TT; u1 : TU; aa : TAA; r : DINT; END_VAR
r := 0; IF a1 = 2.5 THEN r := r + 1; END_IF IF b1 THEN r := r + 2; END_IF IF w1 = 16#FF THEN r := r + 4; END_IF IF l1 = 9007199254740995 THEN r := r + 8; END_IF IF n1 = -8 THEN r := r + 16; END_IF IF q1 = 5 THEN r := r + 32; END_IF IF d1 = D#2020-01-02 THEN r := r + 64; END_IF IF u1 = 300 THEN r := r + 128; END_IF IF aa[1] = 2.5 AND aa[2] = 0.0 THEN r := r + 256; END_IF
END_PROGRAM
`,
    results: ["r"],
    expected: "511",
  },
  {
    name: "a STRUCT constant's member left out",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
TYPE S : STRUCT m : INT := 3; n : INT; END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT KS : S := (n := 5); END_VAR
`,
      LB: `
TYPE B : INT := KS.m; C : S := KS;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR KS : INT := 1; b : B; c : C; r : INT; END_VAR
r := b*100+c.m*10+c.n;
END_PROGRAM
`,
    results: ["r"],
    expected: "335",
  },
  {
    name: "through the library's namespace",
    sets: ["twincat"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := LA.K; C : ARRAY[0..1] OF INT := [LA.K, 2];
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR K, LA : INT := 1; b : B; c : C; r : INT; END_VAR
r := b*10+c[0];
END_PROGRAM
`,
    results: ["r"],
    expected: "66",
  },
  {
    name: "in a FUNCTION result and an inherited variable",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
      LB: `
TYPE B : INT := K;
END_TYPE
FUNCTION F : B
VAR_INPUT K : INT; END_VAR
END_FUNCTION
FUNCTION_BLOCK G
VAR_INPUT K : INT; b : B; END_VAR
END_FUNCTION_BLOCK
`,
    },
    program: `
FUNCTION_BLOCK H EXTENDS G
VAR c : B; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := c*10+b;
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : H; r : INT; END_VAR
h(); r := h.q*10+F(1);
END_PROGRAM
`,
    results: ["r"],
    expected: "666",
  },
];

/** TYPE defaults in a scope with a name of the constant's. */
const HIDDEN_CONSTANTS: Case[] = [
  {
    name: "a field of the constant's name",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; S : STRUCT K : INT := 1; b : B; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "such a STRUCT in a library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; S : STRUCT K : INT := 1; b : B; END_STRUCT;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "a STRUCT alias's default beside the field",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE S1 : STRUCT a : INT; END_STRUCT; T : S1 := (a := K); S : STRUCT K : INT := 1; t : T; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.t.a;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "that alias in a library",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE S1 : STRUCT a : INT; END_STRUCT; T : S1 := (a := K); S : STRUCT K : INT := 1; t : T; END_STRUCT;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.t.a;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "an ARRAY type's default beside the field",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE A : ARRAY[0..1] OF INT := [K, 2]; S : STRUCT K : INT := 1; b : A; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b[0];
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "a field of the base STRUCT",
    sets: ["twincat"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE S0 : STRUCT K : INT := 1; END_STRUCT;
END_TYPE
TYPE B : INT := K; S EXTENDS S0 : STRUCT b : B; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "a field named as the enumeration value",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE E : (P1, P2, P3); B : E := P3; S : STRUCT P3 : INT := 1; b : B; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := TO_INT(s.b);
END_PROGRAM
`,
    results: ["r"],
    expected: "2",
  },
  {
    name: "a library's constant beside the program's variable",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
    },
    program: `
TYPE B : INT := K;
END_TYPE
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "a library's constant beside a field",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
`,
    },
    program: `
TYPE B : INT := K; A : ARRAY[0..1] OF INT := [K, K + 1]; S : STRUCT K : INT := 1; b : B; a : A; c : ARRAY[0..1] OF B; d : ARRAY[0..2] OF B := [3]; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b*1000 + s.a[1]*100+s.c[1]*10+s.d[2];
END_PROGRAM
`,
    results: ["r"],
    expected: "6766",
  },
  {
    name: "elements an initializer leaves out",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; A : ARRAY[0..1] OF INT := [K, K + 1]; S : STRUCT K : INT := 1; b : B; a : A; c : ARRAY[0..1] OF B; d : ARRAY[0..2] OF B := [3]; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b*1000 + s.a[1]*100+s.c[1]*10+s.d[2];
END_PROGRAM
`,
    results: ["r"],
    expected: "6766",
  },
  {
    name: "REAL, STRING, TIME and BOOL beside fields",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : REAL := 2.5; L : STRING := 'abc'; T1 : TIME := T#3ms; E1 : BOOL := TRUE; END_VAR
TYPE B : REAL := K; C : STRING := L; D : TIME := T1; E : BOOL := E1; S : STRUCT K, L, T1, E1 : INT := 1; b : B; c : C; d : D; e : E; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := REAL_TO_INT(s.b*10.0)+LEN(s.c); IF s.d = T#3ms AND s.e THEN r := r + 100; END_IF
END_PROGRAM
`,
    results: ["r"],
    expected: "128",
  },
  {
    name: "a nested STRUCT in a block",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; I : STRUCT b : B; END_STRUCT; S : STRUCT K : INT := 1; i : I; j : ARRAY[0..1] OF I; END_STRUCT;
END_TYPE
FUNCTION_BLOCK F
VAR K : INT; s : S; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := s.i.b*10+s.j[1].b;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : F; r : INT; END_VAR
f(); r := f.q;
END_PROGRAM
`,
    results: ["r"],
    expected: "66",
  },
  {
    name: "fields named as an enumeration and its value",
    sets: ["default", "twincat", "iec-3"],
    libraries: {},
    program: `
TYPE E : (P1, P2, P3); B : E := P3; A : ARRAY[0..1] OF E := [P3, P2]; S : STRUCT P3, E : INT := 1; b : B; d : A; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := TO_INT(s.b)*10+TO_INT(s.d[0]);
END_PROGRAM
`,
    results: ["r"],
    expected: "22",
  },
  {
    name: "a library's enumeration value",
    sets: ["default", "twincat"],
    libraries: {
      LA: `
TYPE E : (P1, P2, P3);
END_TYPE
`,
    },
    program: `
TYPE B : E := P3; A : ARRAY[0..1] OF E := [P3, P2]; S : STRUCT P3, E : INT := 1; b : B; d : A; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; P3 : INT; b : B; r : INT; END_VAR
r := TO_INT(s.b)*100+TO_INT(s.d[0])*10+TO_INT(b);
END_PROGRAM
`,
    results: ["r"],
    expected: "222",
  },
  {
    name: "a global that is no constant",
    sets: ["default", "twincat"],
    libraries: {},
    program: `
VAR_GLOBAL K : INT := 6; END_VAR
TYPE B : INT := K; S : STRUCT K : INT := 1; b : B; END_STRUCT;
END_TYPE
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b;
END_PROGRAM
`,
    results: ["r"],
    expected: "6",
  },
  {
    name: "TYPEs of one library in a STRUCT of another",
    sets: ["default", "twincat", "iec-3"],
    libraries: {
      LA: `
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; T : ARRAY[0..1] OF B;
END_TYPE
`,
      LB: `
TYPE S : STRUCT K : INT := 1; b : B; t : T; END_STRUCT;
END_TYPE
`,
    },
    program: `
PROGRAM Main
VAR s : S; r : INT; END_VAR
r := s.b*10+s.t[1];
END_PROGRAM
`,
    results: ["r"],
    expected: "66",
  },
];

const GROUPS: Array<[string, Case[]]> = [
  ["A constant of another library in a TYPE's default", LIBRARY_CONSTANTS],
  ["A TYPE's default where its constant's name is hidden", HIDDEN_CONSTANTS],
];

function optionsOf(set: DialectSet): {
  features?: string[];
  dialect?: string;
} {
  if (set === "twincat") return { features: TWINCAT };
  return set === "iec-3" ? { dialect: "iec-3" } : {};
}

/** The archives of `libraries`, each built with those before it. */
function build(
  libraries: Record<string, string>,
  set: DialectSet,
): StlibArchive[] {
  const archives: StlibArchive[] = [];
  for (const [name, source] of Object.entries(libraries)) {
    const built = compileStlib([{ fileName: `${name}.st`, source }], {
      name,
      version: "1.0.0",
      namespace: name.toLowerCase(),
      ...(set === "twincat" ? { stNamespace: name } : {}),
      ...optionsOf(set),
      dependencies: [...archives],
    });
    expect(built.errors).toEqual([]);
    archives.push(
      loadStlibArchive(
        JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
      ),
    );
  }
  return archives;
}

describe.skipIf(!hasGpp)("Values of a library's declarations (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-libvalues-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe.each(
    GROUPS.map(([title, cases], group) => ({ title, cases, group })),
  )("$title", ({ cases, group }) => {
    it.each(
      cases.flatMap((c, i) =>
        c.sets.map((set) => ({ ...c, set, id: `g${group}c${i}${set}` })),
      ),
    )(
      "$name ($set)",
      ({ libraries, program, results, expected, set, id }) => {
        const r = compile(program, {
          ...optionsOf(set),
          headerFileName: "generated.hpp",
          libraries: build(libraries, set),
        });
        expect(r.errors.map((e) => e.message)).toEqual([]);
        const shown = results.map((v) => `+p.${v.toUpperCase()}.get()`);
        const out = compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode,
          cppCode: r.cppCode,
          testName: id.replace("-", ""),
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${shown.join(' << " " << ')};
}
`,
        });
        expect(out.trim()).toBe(expected);
      },
      180_000,
    );
  });
});
