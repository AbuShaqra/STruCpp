// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the constants an ARRAY bound or STRING length may name: a
 * CONFIGURATION's, those of a library's types and those a library declares.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions, CompileResult } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    stNamespace: name,
    dependencies,
  });
  expect(r.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
};

const build = (
  st: string,
  libraries: StlibArchive[] = [],
  options: Partial<CompileOptions> = {},
): CompileResult =>
  compile(st, {
    headerFileName: "generated.hpp",
    libraries,
    features: [
      "+library_namespaces",
      "+sizeof_bounds",
      "+string_length_expressions",
    ],
    ...options,
  });

const messages = (r: CompileResult): string[] => r.errors.map((e) => e.message);

/** The bounds of each variable `a0`, `a1`, ... declared in PROGRAM Main. */
const bounds = (r: CompileResult): string[] =>
  [...r.headerCode.matchAll(/Array1D<IEC_INT, (-?\d+, -?\d+)> A\d+/g)].map(
    (m) => m[1]!,
  );

/** PROGRAM Main with an ARRAY for each of `dims`, `r[i]` the upper bound of the i-th. */
const program = (dims: readonly string[], before = ""): string => `${before}
PROGRAM Main
VAR ${dims.map((d, i) => `a${i} : ARRAY[${d}] OF INT;`).join(" ")}
  r : ARRAY[0..9] OF DINT;
END_VAR
${dims.map((_, i) => `r[${i}] := UPPER_BOUND(a${i}, 1); a${i}[r[${i}]] := 1;`).join("\n")}
END_PROGRAM
`;

const TYPES = `TYPE T : INT; END_TYPE
TYPE S : STRUCT m : INT; END_STRUCT END_TYPE
TYPE TA : ARRAY[1..2] OF INT; END_TYPE
TYPE TB : ARRAY[0..1] OF S; END_TYPE
TYPE EN : (V0, V1 := 6); END_TYPE
TYPE SR : INT(2..9); END_TYPE
TYPE BT : BYTE; END_TYPE
TYPE BL : BOOL; END_TYPE
`;

const TYPED = `VAR_GLOBAL CONSTANT
  KA : ARRAY[0..1] OF T := [3, 4]; KS : ARRAY[0..1] OF S := [(m := 2), (m := 6)];
  KT : TA := [8, 9]; KT2 : TB := [(m := 1), (m := 5)];
  KE : ARRAY[0..1] OF EN := [V1, V0]; KR : ARRAY[0..1] OF SR := [3, 7];
  KB : ARRAY[0..1] OF BT := [1, 3]; KL : ARRAY[0..1] OF BL := [FALSE, TRUE];
END_VAR
`;

describe("a constant of a CONFIGURATION in an ARRAY bound", () => {
  const config = (constants: string, externals: string, vars: string): string =>
    `CONFIGURATION Cf
VAR_GLOBAL CONSTANT ${constants} END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#20ms, PRIORITY := 1);
PROGRAM P1 WITH T : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL CONSTANT ${externals} END_VAR
VAR ${vars} END_VAR
a0[1] := 1;
END_PROGRAM
`;

  it("is exact past 2^53", () => {
    const r = build(
      config(
        "B : LINT := 9007199254740990; C : LINT := B + 3;",
        "C : LINT;",
        "a0 : ARRAY[C - 9007199254740992..2] OF INT;",
      ),
    );
    expect(messages(r)).toEqual([]);
    expect(bounds(r)).toEqual(["1, 2"]);
  });

  it("may be an element", () => {
    const r = build(
      config(
        "K : ARRAY[0..1] OF INT := [1, 4];",
        "K : ARRAY[0..1] OF INT;",
        "a0 : ARRAY[K[0]..K[1]] OF INT;",
      ),
    );
    expect(messages(r)).toEqual([]);
    expect(bounds(r)).toEqual(["1, 4"]);
  });

  it("is refused where its value is not constant", () => {
    const r = build(
      config("C : INT := C;", "C : INT;", "a0 : ARRAY[0..C] OF INT;"),
    );
    expect(r.success).toBe(false);
  });
});

describe("a constant of a library's type in an ARRAY bound", () => {
  it("refuses an index outside it", () => {
    const r = build(program(["0..KT[3]"], TYPED), [library("LA", TYPES)]);
    expect(messages(r)).toEqual([
      "The bounds of an ARRAY must be integer constants: 'KT' is not a constant",
    ]);
  });
});

const DERIVED = `VAR_GLOBAL CONSTANT ic : INT := 9; END_VAR
FUNCTION_BLOCK D EXTENDS B
VAR a : ARRAY[0..ic] OF INT; b : ARRAY[0..jc] OF INT; END_VAR
VAR_OUTPUT o, p : DINT; END_VAR
o := UPPER_BOUND(a, 1); p := UPPER_BOUND(b, 1);
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; r : ARRAY[0..9] OF DINT; END_VAR
d(); r[0] := d.o; r[1] := d.p;
END_PROGRAM
`;
const BLOCK = `FUNCTION_BLOCK B
VAR CONSTANT kc : INT := 3; END_VAR
VAR_INPUT CONSTANT ic : INT := 2; jc : INT := kc + 1; END_VAR
END_FUNCTION_BLOCK
`;

describe("a library base's VAR_INPUT CONSTANT in a derived block's bound", () => {
  it("hides a global, also where the archive has no value", () => {
    const lib = library("LA", BLOCK);
    for (const input of lib.manifest.functionBlocks[0]!.inputs) {
      delete input.value;
    }
    const note = (name: string): string =>
      `The bounds of an ARRAY must be integer constants: '${name}' is a constant of a library FUNCTION_BLOCK, which carries no value here`;
    expect(messages(build(DERIVED, [lib]))).toEqual([note("ic"), note("jc")]);
  });
});

const VALUES = `TYPE EN : (V0, V1 := 6); END_TYPE
TYPE S0 : STRUCT z : INT := 8; END_STRUCT END_TYPE
TYPE S : STRUCT
  m : INT; k : INT := 4; e : EN := V1; x : LREAL := 2.5; b : BOOL := TRUE;
  v : ARRAY[1..3] OF BYTE := [1, 2, 3]; n : S0;
END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT
  K53 : LINT := 9007199254740993; KU : ULINT := 18446744073709551615;
  KB : BOOL := TRUE; KF : BOOL := NOT KB; KBA : ARRAY[0..1] OF BOOL := [TRUE, FALSE];
  KA : ARRAY[0..2] OF INT := [3, 5, 7]; KC : ARRAY[0..2] OF INT := KA;
  KM : ARRAY[1..2, 0..2] OF INT := [1, 2, 3, 4, 5, 6];
  KN : ARRAY[0..1] OF ARRAY[0..1] OF INT := [[1, 2], [3, 4]];
  KS : S := (m := 3); KZ : ARRAY[0..3] OF S := [(m := 1), (m := 2, k := 9)];
  KR : ARRAY[0..1] OF LREAL := [1.0, 2.0];
  KBIG : ARRAY[0..1] OF LINT := [9007199254740993, 1];
END_VAR
FUNCTION_BLOCK BC
VAR CONSTANT la : ARRAY[0..1] OF INT := [4, KA[2]]; lb : BOOL := TRUE; lk : LINT := K53; END_VAR
END_FUNCTION_BLOCK
`;

describe("the constants a library's archive records", () => {
  const lib = library("LA", VALUES);
  const errorsOf = (
    dim: string,
    before = "",
    options: Partial<CompileOptions> = {},
  ): string[] => messages(build(program([dim], before), [lib], options));

  it("records only what a plain integer value cannot hold", () => {
    const entries = new Map(lib.manifest.globals!.map((g) => [g.name, g]));
    expect(entries.get("K53")).toMatchObject({
      constantValue: "LINT#9007199254740993",
    });
    expect(entries.get("KB")!.constantValue).toBe("BOOL#TRUE");
    // The last element stands for those after it
    expect(entries.get("KZ")!.constantValue).toMatchObject({
      bounds: [[0, 3]],
      elements: [
        { members: { M: "INT#1", K: "INT#4", E: "INT#6", B: "BOOL#TRUE" } },
        { members: { M: "INT#2", K: "INT#9" } },
        { members: { M: "INT#0", K: "INT#4" } },
      ],
    });
    expect(entries.get("KR")!.constantValue).toBeUndefined();
  });

  it.each([
    ["0..KA[3]", "'KA' is not a constant"],
    ["0..KS.x", "'KS.x' is not a constant"],
    ["0..KR[0]", "'KR' is a library constant, which carries no value here"],
    ["0..KM[1]", "'KM' is not a constant"],
  ])("refuses %s", (dim, note) => {
    expect(errorsOf(dim)).toEqual([
      `The bounds of an ARRAY must be integer constants: ${note}`,
    ]);
  });

  it("a variable of the program hides the library's constant", () => {
    expect(errorsOf("0..KA[1]", "VAR_GLOBAL KA : INT; END_VAR")).toEqual([
      "The bounds of an ARRAY must be integer constants: 'KA' is not a constant",
    ]);
  });

  it("keeps the element's type for --dialect iec-3", () => {
    expect(
      errorsOf("0..KA[1] AND 3", "", { dialect: "iec-3", features: [] }),
    ).toEqual([
      "AND takes bit strings or BOOL (ANY_BIT, IEC 61131-3 Table 31), not INT; convert it with INT_TO_WORD or the like",
    ]);
  });
});

describe("an ARRAY bound past 2^53", () => {
  const refusal = (value: string): string =>
    `The ARRAY bound ${value} is not supported: past 2^53 (9007199254740992) not every bound can be held exactly`;
  const wide = "9007199254740995..9007199254740997";
  const both = ["9007199254740995", "9007199254740997"].map(refusal);

  it.each([
    ["a variable", program([wide]), both],
    [
      "a named type",
      `TYPE TA : ARRAY[${wide}] OF INT; END_TYPE\n${program([])}`,
      both,
    ],
    [
      "a POINTER TO ARRAY",
      `PROGRAM Main VAR p : POINTER TO ARRAY[${wide}] OF INT; END_VAR END_PROGRAM`,
      both,
    ],
    [
      "a STRUCT's member",
      `TYPE S : STRUCT a : ARRAY[${wide}] OF INT; END_STRUCT END_TYPE\n${program([])}`,
      both,
    ],
    [
      "a constant and a negative bound",
      program(
        ["-9007199254740993..K - 9007199254740994"],
        "VAR_GLOBAL CONSTANT K : LINT := 1; END_VAR",
      ),
      ["-9007199254740993", "-9007199254740993"].map(refusal),
    ],
  ])("is refused where its double is another: %s", (_, st, expected) => {
    expect(messages(build(st))).toEqual(expected);
  });

  it("is taken where it is held exactly", () => {
    const r = build(program(["9007199254740992..9007199254740994"]));
    expect(messages(r)).toEqual([]);
    expect(bounds(r)).toEqual(["9007199254740992, 9007199254740994"]);
  });
});

describe("a constant two libraries declare", () => {
  const constant = "VAR_GLOBAL CONSTANT CN : INT := 3; END_VAR";
  const warning =
    "'CN' is ambiguous: the libraries 'LA' and 'LB' declare it, and the bare name takes the declaration of 'LA', the first loaded. Write LA.CN or LB.CN to choose one";

  it.each([
    "a0 : ARRAY[0..CN] OF INT;",
    "s : STRING(CN);",
    "s : STRING(CN + 1);",
    "s : ARRAY[0..1] OF STRING(CN);",
    "s : INT(0..CN);",
    "s : (Aa := CN, Bb);",
  ])("warns once and takes the first one's: %s", (vars) => {
    const r = build(`PROGRAM Main VAR ${vars} END_VAR END_PROGRAM`, [
      library("LA", constant),
      library("LB", constant.replace("3", "6")),
    ]);
    expect(messages(r)).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([warning]);
  });

  it("is refused where the first one is a variable", () => {
    const r = build(program(["0..CN"]), [
      library("LA", constant.replace("CONSTANT ", "")),
      library("LB", constant),
    ]);
    expect(messages(r)).toEqual([
      "The bounds of an ARRAY must be integer constants: 'CN' is declared by more than one library, so it carries no value here",
    ]);
  });
});

describe.skipIf(!hasGpp)("constants in ARRAY bounds (g++)", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-bound-const-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** The first `count` values of `r` after a run. */
  const run = (r: CompileResult, testName: string, count: number): number[] => {
    expect(messages(r)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  using namespace strucpp;
  Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << p.R[i].get() << ' ';
  return 0;
}
`,
    });
    return out.trim().split(/\s+/).map(Number);
  };

  it("takes a library base's VAR_INPUT CONSTANT as a source base's", () => {
    const own = build(BLOCK + DERIVED);
    const lib = build(DERIVED, [library("LA", BLOCK)]);
    expect(lib.warnings.map((w) => w.message)).toEqual(
      own.warnings.map((w) => w.message),
    );
    expect(run(own, "input_constant_own", 2)).toEqual([2, 4]);
    expect(run(lib, "input_constant_library", 2)).toEqual([2, 4]);
  });

  it("takes a library's ARRAY, STRUCT, BOOL and 64-bit constants", () => {
    const dims: Array<[string, number]> = [
      ["K53 - 9007199254740992..2", 2],
      ["KU - 18446744073709551614..3", 3],
      ["KBIG[0] - 9007199254740992..2", 2],
      ["0..LA.KA[1]", 5],
      ["0..KC[2] + KM[2, 1] + KN[1][0]", 15],
      ["0..KS.m + LA.KS.k + KS.e + KS.v[3] + KS.n.z", 24],
      ["0..KZ[1].k + KZ[3].k", 13],
      ["0..SEL(KB, 1, 2)", 2],
      ["0..SEL(LA.KF, 1, 2) + SEL(KBA[1], 1, 2) + SEL(KS.b, 1, 2)", 4],
    ];
    const r = build(program(dims.map(([d]) => d)), [library("LA", VALUES)]);
    const low = bounds(r).map((b) => Number(b.split(",")[0]));
    expect(low).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 0]);
    expect(run(r, "library_values", dims.length)).toEqual(
      dims.map(([, high]) => high),
    );
  });

  it("takes the first of two libraries' constants of a name", () => {
    const constants = (n: number): string =>
      `VAR_GLOBAL CONSTANT CN : INT := ${n}; KE : ARRAY[0..1] OF INT := [${n + 1}, 0]; END_VAR`;
    const r = build(
      `PROGRAM Main
VAR a : ARRAY[0..CN] OF INT; b : ARRAY[0..KE[0]] OF INT;
  s : STRING(CN) := 'abcdefgh'; r : ARRAY[0..9] OF DINT;
END_VAR
r[0] := UPPER_BOUND(a, 1); r[1] := UPPER_BOUND(b, 1); r[2] := LEN(s); r[3] := CN;
END_PROGRAM
`,
      [library("LA", constants(3)), library("LB", constants(6))],
    );
    expect(run(r, "first_library", 4)).toEqual([3, 4, 3, 3]);
  });

  it("takes them through a further library, a base block and an enumeration", () => {
    const first = library("LA", VALUES);
    const second = library(
      "LB",
      `VAR_GLOBAL CONSTANT
  QA : ARRAY[0..KA[0]] OF INT := [KA[1], 8]; QS : S := (m := 11);
  QB : BOOL := KB; Q53 : LINT := KBIG[0];
END_VAR
`,
      [first],
    );
    const r = build(
      `TYPE E : (e0 := KA[1], e1 := LA.KS.m, e2 := SEL(KB, 10, 20)); END_TYPE
TYPE SR : INT(0..KA[2]); END_TYPE
FUNCTION_BLOCK D EXTENDS BC
VAR a : ARRAY[0..la[1]] OF INT; b : ARRAY[lk - 9007199254740992..SEL(lb, 1, 2)] OF INT; END_VAR
VAR_OUTPUT o, p : DINT; END_VAR
o := UPPER_BOUND(a, 1); p := LOWER_BOUND(b, 1);
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  a0 : ARRAY[0..QA[0]] OF INT; a1 : ARRAY[0..QS.m] OF INT;
  a2 : ARRAY[Q53 - 9007199254740992..SEL(QB, 1, 2)] OF INT;
  d : D; x : SR := 7; s : STRING(KA[1]) := 'abcdefgh'; e : E := E#e2;
  r : ARRAY[0..9] OF DINT;
END_VAR
d(); r[0] := UPPER_BOUND(a0, 1); r[1] := UPPER_BOUND(a1, 1);
r[2] := LOWER_BOUND(a2, 1); r[3] := UPPER_BOUND(a2, 1);
r[4] := d.o; r[5] := d.p; r[6] := x; r[7] := LEN(s); r[8] := e;
END_PROGRAM
`,
      [first, second],
    );
    expect(run(r, "library_chain", 9)).toEqual([5, 11, 1, 2, 7, 1, 7, 5, 20]);
  });

  it("takes elements and members of a library's types", () => {
    const dims = [
      ...["0..KA[0]", "0..KS[1].m", "0..KT[2]", "0..KT2[1].m", "0..KE[0]"],
      ...["0..KR[1]", "0..SHL(KB[1], 7)", "0..SEL(KL[1], 1, 2)"],
    ];
    const r = build(program(dims, TYPED), [library("LA", TYPES)]);
    expect(run(r, "library_types", dims.length)).toEqual([
      3, 6, 9, 5, 6, 7, 128, 2,
    ]);
  });
});
