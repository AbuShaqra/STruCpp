// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The own result of a FUNCTION, METHOD or accessor, a bare PROPERTY giving a
 * reference and an inherited member, bound to a VAR_IN_OUT or capturing an
 * output: the types are checked, and what the callee writes arrives.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};

const CALLEES = `TYPE
  SR : INT(0..100);
  LS : STRUCT c : INT; a : ARRAY[0..2] OF INT; sr : SR; s : STRING[10]; d : DINT; b : ARRAY[0..1] OF DINT; END_STRUCT;
END_TYPE
FUNCTION FU : INT
VAR_IN_OUT n : INT; END_VAR
n := n + 1;
END_FUNCTION
FUNCTION FC : INT
VAR_IN_OUT s : STRING[30]; END_VAR
s := CONCAT(s, 'y');
END_FUNCTION
FUNCTION FS : INT
VAR_IN_OUT s : LS; END_VAR
s.c := s.c + 1;
END_FUNCTION
FUNCTION FA : INT
VAR_IN_OUT a : ARRAY[0..2] OF INT; END_VAR
a[1] := a[1] + 1;
END_FUNCTION
FUNCTION FV : INT
VAR_IN_OUT a : ARRAY[*] OF INT; END_VAR
a[1] := a[1] + 1;
END_FUNCTION
FUNCTION FQ : INT
VAR_OUTPUT q : INT; END_VAR
q := 4;
END_FUNCTION
FUNCTION FO : INT
VAR_OUTPUT a : ARRAY[0..2] OF INT; END_VAR
a[1] := 7;
END_FUNCTION
FUNCTION_BLOCK BU
VAR_IN_OUT n : INT; END_VAR
n := n + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK BM
METHOD PUBLIC M : INT
VAR_IN_OUT n : INT; END_VAR
n := n + 1;
END_METHOD
METHOD PUBLIC O : INT
VAR_OUTPUT q : INT; END_VAR
q := 6;
END_METHOD
END_FUNCTION_BLOCK
`;

interface RunCase {
  name: string;
  source: string;
  /** The body of PROGRAM Main, which writes `r`. */
  main: string;
  expected: string;
}

const RUN_CASES: RunCase[] = [
  {
    name: "a result, its members and elements bound to an in-out of their type",
    source: `FUNCTION F : INT
VAR z : BU; m : BM; END_VAR
F := 5; z(n := F); FU(n := F); m.M(n := F); FU(F);
END_FUNCTION
FUNCTION G : LS
VAR z : BU; m : BM; END_VAR
G.c := 5; z(n := G.c); FU(n := G.c); m.M(n := G.a[1]); FA(a := G.a); FS(s := G);
END_FUNCTION
FUNCTION H : ARRAY[0..2] OF INT
H[1] := 5; FU(n := H[1]); FA(a := H); FV(H);
END_FUNCTION
FUNCTION_BLOCK T
METHOD PUBLIC M : INT M := 1; FU(n := M); END_METHOD
END_FUNCTION_BLOCK
`,
    main: `VAR g1 : LS; h1 : ARRAY[0..2] OF INT; t : T; END_VAR
r[0] := F(); g1 := G(); r[1] := g1.c; r[2] := g1.a[1]; h1 := H(); r[3] := h1[1]; r[4] := t.M();`,
    expected: "9 8 2 8 2 0",
  },
  {
    name: "a result bound to an in-out of another type",
    source: `FUNCTION F : SR F := 5; FU(n := F); END_FUNCTION
FUNCTION G : REAL
VAR z : BU; END_VAR
G := 6.0; z(n := G); FU(n := G);
END_FUNCTION
FUNCTION H : STRING[10] H := 'a'; FC(s := H); END_FUNCTION
FUNCTION K : LS K.s := 'ab'; FC(s := K.s); FU(n := K.sr); END_FUNCTION
FUNCTION_BLOCK T
METHOD PUBLIC M : SR
VAR m1 : BM; END_VAR
M := 7; FU(n := M); m1.M(n := M);
END_METHOD
PROPERTY PUBLIC P : SR GET P := 8; FU(n := P); END_GET END_PROPERTY
END_FUNCTION_BLOCK
`,
    main: `VAR k1 : LS; t : T; END_VAR
r[0] := F(); r[1] := REAL_TO_INT(G()); r[2] := LEN(H()); k1 := K(); r[3] := LEN(k1.s) * 10 + k1.sr; r[4] := t.M(); r[5] := t.P;`,
    expected: "6 8 2 31 9 9",
  },
  {
    name: "a pointer in a result, and a result that is a REFERENCE TO",
    source: `FUNCTION F : POINTER TO SR
VAR_IN_OUT x : SR; END_VAR
F := ADR(x); FU(n := F^);
END_FUNCTION
FUNCTION G : REFERENCE TO LS
VAR_IN_OUT x : LS; END_VAR
G REF= x; FS(G); FU(n := G.c); FU(n := G.sr);
END_FUNCTION
FUNCTION H : REFERENCE TO INT
VAR_IN_OUT x : INT; END_VAR
H REF= x; FU(n := H); FQ(q => H); FU(n := H);
END_FUNCTION
`,
    main: `VAR x : SR := 3; s : LS; END_VAR
F(x); r[0] := x; G(s); r[1] := s.c; r[2] := s.sr; H(r[3]);`,
    expected: "4 2 1 5 0 0",
  },
  {
    name: "a bare PROPERTY giving a reference, and an inherited member",
    source: `FUNCTION_BLOCK T0
VAR j : SR; k : INT; e : DINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK T EXTENDS T0
VAR s : LS; END_VAR
VAR_OUTPUT q : ARRAY[0..5] OF INT; END_VAR
PROPERTY R : REFERENCE TO LS GET R REF= s; END_GET END_PROPERTY
PROPERTY P : POINTER TO LS GET P := ADR(s); END_GET END_PROPERTY
METHOD PRIVATE N : INT
VAR R : INT := 2; END_VAR
FU(n := R); N := R;
END_METHOD
FU(n := R.c); FU(n := P^.c); FS(R); FU(n := R.sr); FC(s := R.s); FU(n := j); FU(n := k); FQ(q => e);
q[0] := s.c; q[1] := s.sr; q[2] := LEN(s.s); q[3] := j * 10 + k; q[4] := DINT_TO_INT(e); q[5] := N();
END_FUNCTION_BLOCK
`,
    main: `VAR t : T; END_VAR
t(); r := t.q;`,
    expected: "3 1 1 11 4 3",
  },
  {
    name: "an output captured into a result of another type",
    source: `FUNCTION F : DINT FQ(q => F); END_FUNCTION
FUNCTION G : LS
VAR m : BM; END_VAR
FQ(q => G.d); m.O(q => G.b[1]); FQ(q => G.sr);
END_FUNCTION
FUNCTION_BLOCK T
METHOD PUBLIC M : DINT FQ(q => M); END_METHOD
PROPERTY PUBLIC P : DINT GET FQ(q => P); END_GET END_PROPERTY
END_FUNCTION_BLOCK
`,
    main: `VAR g1 : LS; t : T; END_VAR
r[0] := DINT_TO_INT(F()); g1 := G(); r[1] := DINT_TO_INT(g1.d); r[2] := DINT_TO_INT(g1.b[1]); r[3] := g1.sr; r[4] := DINT_TO_INT(t.M()); r[5] := DINT_TO_INT(t.P);`,
    expected: "4 4 6 4 4 4",
  },
  {
    name: "an output captured through THIS^ and a PROPERTY",
    source: `FUNCTION_BLOCK B
VAR s : LS; END_VAR
PROPERTY PUBLIC P : REFERENCE TO LS GET P REF= s; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK T
VAR s : LS; f : B; e : ARRAY[0..1] OF DINT; END_VAR
VAR_OUTPUT q : ARRAY[0..5] OF INT; END_VAR
FQ(q => THIS^.s.d); FQ(q => THIS^.s.b[1]); FQ(q => THIS^.e[1]); FQ(q => f.P.d); FQ(q => THIS^.f.P.b[0]);
q[0] := DINT_TO_INT(s.d); q[1] := DINT_TO_INT(s.b[1]); q[2] := DINT_TO_INT(e[1]);
q[3] := DINT_TO_INT(f.P.d); q[4] := DINT_TO_INT(f.P.b[0]);
END_FUNCTION_BLOCK
`,
    main: `VAR t : T; END_VAR
t(); r := t.q;`,
    expected: "4 4 4 4 4 0",
  },
];

const builtLibraries = new Map<string, StlibArchive>();
const libraryOf = (options: CompileOptions): StlibArchive => {
  const key = JSON.stringify(options);
  let archive = builtLibraries.get(key);
  if (archive === undefined) {
    const built = compileStlib([{ fileName: "LA.st", source: CALLEES }], {
      name: "LA",
      version: "1.0.0",
      namespace: "la",
      ...options,
    });
    expect(built.errors).toEqual([]);
    archive = loadStlibArchive(
      JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
    );
    builtLibraries.set(key, archive);
  }
  return archive;
};

const errorsOf = (source: string, options: CompileOptions): string[] =>
  compile(source, options).errors.map((e) => e.message);

describe("own results as arguments, checked", () => {
  const main = "PROGRAM Main\nF();\nEND_PROGRAM\n";
  it.each([
    [
      "FUNCTION F : STRING[10] FU(n := F); END_FUNCTION",
      "VAR_IN_OUT 'n' of type INT cannot be bound to a variable of type STRING(10)",
    ],
    [
      "FUNCTION F : ARRAY[0..3] OF INT FA(a := F); END_FUNCTION",
      "VAR_IN_OUT 'a' of type ARRAY[0..2] OF INT cannot be bound to a variable of type ARRAY[0..3] OF INT",
    ],
    [
      "FUNCTION F : ARRAY[0..3] OF REAL FV(a := F); END_FUNCTION",
      "VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type ARRAY[0..3] OF REAL",
    ],
    [
      "FUNCTION F : ARRAY[0..3] OF INT FO(a => F); END_FUNCTION",
      "VAR_OUTPUT 'a' of type ARRAY[0..2] OF INT cannot be bound to a variable of type ARRAY[0..3] OF INT",
    ],
  ])("refuses %s", (pou, message) => {
    for (const options of [TWINCAT, {}]) {
      expect(errorsOf(`${CALLEES}${pou}\n${main}`, options)).toEqual([message]);
      expect(
        errorsOf(`${pou}\n${main}`, {
          ...options,
          libraries: [libraryOf(options)],
        }),
      ).toEqual([message]);
    }
  });

  it("takes a result of another type as a variable of that type", () => {
    const callee =
      "FUNCTION FU : INT\nVAR_IN_OUT n : INT; END_VAR\nn := n + 1;\nEND_FUNCTION\n";
    const own = `${callee}FUNCTION F : REAL FU(n := F); END_FUNCTION\n${main}`;
    const local = `${callee}FUNCTION F : INT
VAR v : REAL; END_VAR
FU(n := v);
END_FUNCTION
${main}`;
    const text =
      "VAR_IN_OUT 'n' of type INT is bound to a variable of type REAL";
    for (const source of [own, local]) {
      const r = compile(source);
      expect(r.errors).toEqual([]);
      expect(r.warnings.map((w) => w.message)).toEqual([
        `${text}; it is passed by copy-in / copy-out, not by reference`,
      ]);
      expect(errorsOf(source, { dialect: "iec-3" })).toEqual([text]);
    }
  });

  it("still refuses the value of a PROPERTY that returns a copy", () => {
    const source = `${CALLEES}FUNCTION_BLOCK T
VAR s : LS; END_VAR
PROPERTY P : LS GET P := s; END_GET END_PROPERTY
FU(n := P.c);
END_FUNCTION_BLOCK
PROGRAM Main
VAR t : T; END_VAR
t();
END_PROGRAM
`;
    expect(errorsOf(source, TWINCAT)).toEqual([
      "VAR_IN_OUT 'n' must be bound to a variable, not a member of the value of PROPERTY 'P': its getter returns a copy",
    ]);
  });
});

describe.skipIf(!hasGpp)("own results as arguments, run (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-own-results-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(
    RUN_CASES.flatMap((c, i) =>
      [false, true].map((library) => ({ ...c, id: i, library })),
    ),
  )(
    "$name (callees in a library: $library)",
    ({ source, main, expected, id, library }) => {
      const text = `${source}PROGRAM Main
VAR_OUTPUT r : ARRAY[0..5] OF INT; END_VAR
${main}
END_PROGRAM
`;
      const r = compile(library ? text : CALLEES + text, {
        ...TWINCAT,
        headerFileName: "generated.hpp",
        libraries: library ? [libraryOf(TWINCAT)] : [],
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `own_results_${id}_${library}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 6; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out).toBe(expected);
    },
    120_000,
  );
});
