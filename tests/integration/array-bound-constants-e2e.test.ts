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
