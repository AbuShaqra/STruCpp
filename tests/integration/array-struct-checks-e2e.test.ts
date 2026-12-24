// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: ARRAY and STRUCT forms that passed the check and failed in g++: they
 * run with the right values, or the compiler refuses them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = fileURLToPath(
  new URL("../../dialects/twincat3.json", import.meta.url),
);
const SETS: Record<string, Partial<CompileOptions>> = {
  default: {},
  "iec-3": { dialect: "iec-3" },
  twincat3: { dialectFiles: [TWINCAT], dialectIO: nodeDialectIO },
};

const errorsOf = (st: string, set = "default"): string[] =>
  compile(st, SETS[set]).errors.map((e) => e.message);

/** The errors of `st` in every set, which must agree. */
const refused = (st: string): string[] => {
  const [first, ...rest] = Object.keys(SETS).map((set) => errorsOf(st, set));
  for (const other of rest) expect(other).toEqual(first);
  return first!;
};

const compileLibrary = (source: string): ReturnType<typeof compileStlib> =>
  compileStlib([{ source, fileName: "lib.st" }], {
    name: "arrlib",
    version: "1.0.0",
    namespace: "arrlib",
    stNamespace: "ArrLib",
  });
const library = (source: string): StlibArchive => {
  const built = compileLibrary(source);
  expect(built.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
};

let dir = "";
let pch = "";
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-array-checks-"));
  pch = createPCH(dir);
});
afterAll(() => {
  if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
});

/** The values PROGRAM Main leaves in its ARRAY `r`, or the fault that ended it. */
const run = (st: string, options: Partial<CompileOptions> = {}): string => {
  const result = compile(st, { headerFileName: "generated.hpp", ...options });
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath: pch,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `t${count++}`,
    mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  try { p.run(); } catch (const std::exception& e) { std::cout << "fault: " << e.what(); return 0; }
  for (auto& v : p.R) std::cout << static_cast<long long>(v.get()) << " ";
}
`,
  });
};

describe.skipIf(!hasGpp)("a row holding one structure", () => {
  it("fills the first element of its row", () => {
    expect(
      run(`FUNCTION_BLOCK G VAR_INPUT x : INT := 9; END_VAR VAR_OUTPUT q : INT; END_VAR q := x; END_FUNCTION_BLOCK
TYPE S : STRUCT x : INT := 9; END_STRUCT;
  T : ARRAY[0..1,0..0] OF S := [[(x := 1)], [(x := 5)]];
  W : STRUCT f : ARRAY[0..1,0..0] OF S := [[(x := 2)], [(x := 6)]]; END_STRUCT;
END_TYPE
VAR_GLOBAL g : ARRAY[0..1,0..0] OF S := [[(x := 3)], [(x := 7)]]; END_VAR
FUNCTION F : INT VAR a : ARRAY[0..1,0..0] OF S := [[(x := 4)], [(x := 8)]]; END_VAR F := a[1,0].x; END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..1,0..1] OF S := [[(x := 1)], [(x := 5)]]; b : ARRAY[0..1,0..1] OF S := [2([(x := 3)])];
  s : S := (x := 11); c : ARRAY[0..1,0..0] OF S := [[s], [s]]; fb : ARRAY[0..1,0..1] OF G := [[(x := 1)], [(x := 12)]];
  t : T; w : W; r : ARRAY[0..10] OF DINT;
END_VAR
VAR_EXTERNAL g : ARRAY[0..1,0..0] OF S; END_VAR
r[0] := a[0,0].x; r[1] := a[0,1].x; r[2] := a[1,0].x; r[3] := a[1,1].x; r[4] := b[1,0].x;
r[5] := t[1,0].x; r[6] := w.f[1,0].x; r[7] := g[1,0].x; r[8] := F(); r[9] := c[1,0].x;
fb[1,0](); r[10] := fb[1,0].q;
END_PROGRAM
`),
    ).toBe("1 9 5 9 3 5 6 7 8 11 12");
  });

  it("a flat list of structures still fills the array row by row", () => {
    expect(
      run(`TYPE S : STRUCT x : INT := 9; END_STRUCT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1,0..1] OF S := [(x := 1), (x := 5), (x := 6)]; b : ARRAY[0..1,0..1] OF S := [(x := 3)];
  c : ARRAY[0..1,0..1] OF REAL := [1, 2.5]; r : ARRAY[0..4] OF DINT;
END_VAR
r[0] := a[0,1].x; r[1] := a[1,0].x; r[2] := b[0,0].x; r[3] := b[0,1].x; r[4] := REAL_TO_DINT(c[0,1] * 2);
END_PROGRAM
`),
    ).toBe("5 6 3 9 5");
  });
});

/** `s = t` of equal values, then `s <> t` after `change`. */
const compared = (types: string, change: string): string => `${types}
PROGRAM Main
VAR s, t : S; i : INT; r : ARRAY[0..1] OF DINT; END_VAR
IF s = t THEN r[0] := 1; END_IF
${change}
IF s <> t THEN r[1] := 1; END_IF
END_PROGRAM
`;
const NESTED = `TYPE P : STRUCT q : INT; w : ARRAY[0..1] OF INT; END_STRUCT;
  I : ARRAY[0..1] OF P; J : ARRAY[0..1,0..1] OF I; D4 : ARRAY[0..1,0..1,0..1,0..1] OF P;
  PA : ARRAY[0..1] OF REF_TO INT;`;

describe.skipIf(!hasGpp)("= of STRUCTs holding ARRAYs of ARRAYs", () => {
  it.each([
    ["ARRAY[0..1] OF ARRAY[0..1] OF INT", "t.f[1][1] := 3;"],
    ["ARRAY[0..1] OF J", "t.f[1][1,1][0].w[1] := 3;"],
    ["ARRAY[0..1,0..1,0..1,0..1] OF INT", "t.f[1,0,1,0] := 3;"],
    ["ARRAY[0..1] OF D4", "t.f[1][1,0,1,0].q := 3;"],
    ["ARRAY[0..1] OF PA", "t.f[1][0] := REF(i);"],
  ])("compares every element of %s", (type, change) => {
    const types = `${NESTED} S : STRUCT f : ${type}; END_STRUCT; END_TYPE`;
    expect(run(compared(types, change))).toBe("1 1");
  });

  it("compares a library's STRUCT and ARRAY types", () => {
    const lib = library(
      `${NESTED} S : STRUCT f : ARRAY[0..1] OF I; g : D4; END_STRUCT; END_TYPE
FUNCTION LF : INT VAR_INPUT x : INT; END_VAR LF := x; END_FUNCTION
`,
    );
    expect(
      run(compared("", "t.g[1,0,1,0].q := 3;"), { libraries: [lib] }),
    ).toBe("1 1");
    expect(
      run(
        compared(
          "TYPE L4 : D4; S2 : STRUCT f : ARRAY[0..1] OF L4; END_STRUCT; END_TYPE",
          "t.f[1][1,0,1,0].q := 3;",
        ).replace("s, t : S;", "s, t : S2;"),
        { libraries: [lib] },
      ),
    ).toBe("1 1");
  });
});

describe("= of STRUCTs with something uncomparable in an ARRAY of ARRAYs", () => {
  it.each([
    ["G", "holds an instance of FUNCTION_BLOCK 'G' ('f')"],
    ["U", "holds a UNION ('f')"],
  ])("refuses an element of %s", (element, why) => {
    const st = `FUNCTION_BLOCK G VAR x : INT; END_VAR END_FUNCTION_BLOCK
TYPE U : STRUCT OVERLAP z : INT; y : WORD; END_STRUCT; A1 : ARRAY[0..1] OF ${element};
  S : STRUCT f : ARRAY[0..1] OF A1; END_STRUCT; END_TYPE
PROGRAM Main VAR s, t : S; b : BOOL; END_VAR b := s = t; END_PROGRAM
`;
    expect(errorsOf(st)).toEqual([
      `= cannot compare two values of S, which ${why}; compare its members`,
    ]);
  });
});

describe("a STRUCT with two members of one name", () => {
  const main = "PROGRAM Main VAR s : S; END_VAR END_PROGRAM\n";
  it.each([
    ["x : INT; X : REAL;", "X"],
    ["a, a : INT;", "a"],
  ])("is refused: %s", (members, name) => {
    const type = `TYPE S : STRUCT ${members} END_STRUCT; END_TYPE\n`;
    const message = `Duplicate member '${name}' in STRUCT 'S'`;
    expect(refused(type + main)).toEqual([message]);
    // One nothing uses, where every declaration is compiled
    expect(errorsOf(`${type}PROGRAM Main END_PROGRAM\n`)).toEqual([message]);
    expect(compileLibrary(type).errors.map((e) => e.message)).toEqual([
      message,
    ]);
  });

  it("is refused beside inherited members, one error for each", () => {
    const base = "TYPE Base : STRUCT x : INT; END_STRUCT; END_TYPE\n";
    const derived =
      "TYPE S EXTENDS Base : STRUCT x : INT; b, b : INT; END_STRUCT; END_TYPE\n";
    const messages = (st: string, libraries: StlibArchive[]): string[] =>
      compile(st, { ...SETS.twincat3, libraries }).errors.map((e) => e.message);
    const expected = [
      "Field 'x' of STRUCT 'S' is already inherited from 'Base'",
      "Duplicate member 'b' in STRUCT 'S'",
    ];
    expect(messages(base + derived + main, [])).toEqual(expected);
    expect(messages(derived + main, [library(base)])).toEqual(expected);
  });
});
