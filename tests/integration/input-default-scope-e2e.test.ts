// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the default of a FUNCTION or METHOD input is evaluated where the input
 * is declared, not at the call that leaves it out, and a library passes every
 * such default on. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const FEATURES = [
  "struct_extends",
  "library_namespaces",
  "fb_init",
  "program_methods",
];

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
    dependencies,
    features: FEATURES,
  });
  expect(lib.errors).toEqual([]);
  return lib.archive;
};

const program = (vars: string, body: string): string =>
  `PROGRAM MAIN VAR r : INT; ${vars} END_VAR ${body} END_PROGRAM`;

const CALC =
  "FUNCTION Calc : INT VAR_INPUT x : INT; END_VAR Calc := x * 10; END_FUNCTION\n";
const GLOBALS =
  "VAR_GLOBAL CONSTANT C : INT := 7; CA : ARRAY[0..1] OF INT := [11, 12]; END_VAR\n" +
  "VAR_GLOBAL g : INT := 9; END_VAR\n" +
  "TYPE S : STRUCT n : INT := 3; m : INT := 1; END_STRUCT END_TYPE\n" +
  "TYPE E : (E0, E1 := 5); END_TYPE\n" +
  "VAR_GLOBAL gs : S := (n := 6); END_VAR\n";

const pous = (type: string, value: string, read: string): string =>
  `FUNCTION_BLOCK K METHOD M : INT VAR_INPUT a : ${type} := ${value}; END_VAR M := ${read}; END_METHOD END_FUNCTION_BLOCK\n` +
  `FUNCTION F : INT VAR_INPUT a : ${type} := ${value}; END_VAR F := ${read}; END_FUNCTION\n`;

// Name, type, default, what the POU reads of it, value
const FORMS: Array<[string, string, string, string, number]> = [
  ["a FUNCTION call", "INT", "Calc(4)", "a", 40],
  ["a call with a named argument", "INT", "Calc(x := 4)", "a", 40],
  ["a constant as an argument", "INT", "Calc(C) + 1", "a", 71],
  ["a constant", "INT", "C", "a", 7],
  ["a variable", "INT", "g", "a", 9],
  ["a STRUCT member", "INT", "gs.n", "a", 6],
  ["an ARRAY element", "INT", "CA[1]", "a", 12],
  ["a standard function", "INT", "MAX(3, 8)", "a", 8],
  ["a STRUCT value", "S", "(n := 8)", "a.n * 10 + a.m", 81],
  ["an ARRAY value", "ARRAY[0..2] OF INT", "[4, 5]", "a[1] * 10 + a[2]", 50],
  ["an enumeration value", "E", "E#E1", "SEL(a = E#E1, 1, 5)", 5],
  ["an address", "POINTER TO INT", "ADR(g)", "a^", 9],
  ["a reference", "REFERENCE TO INT", "g", "a", 9],
  ["a STRING", "STRING(3)", "CONCAT('ab', 'cd')", "LEN(a)", 3],
];

const LOCAL_C = pous("INT", "C", "a");

// Name, libraries (source, dependencies), program, r
const CASES: Array<
  [string, Array<[string, string, string[]]>, string, number]
> = [
  [
    "a local of the caller is not read",
    [],
    GLOBALS + LOCAL_C + program("k : K; C : INT := 99;", "r := k.M() + F();"),
    14,
  ],
  [
    "nor with a library's input",
    [["LA", GLOBALS + LOCAL_C, []]],
    program("k : K; C : INT := 99;", "r := k.M() + F();"),
    14,
  ],
  [
    "nor when another input is given by name",
    [],
    "VAR_GLOBAL CONSTANT C : INT := 7; END_VAR\n" +
      "FUNCTION F : INT VAR_INPUT a, b : INT := C; END_VAR F := a * 10 + b; END_FUNCTION\n" +
      program("C : INT := 99;", "r := F(b := 1);"),
    71,
  ],
  [
    "a constant of the block, of its base and of the METHOD",
    [],
    "FUNCTION_BLOCK B VAR CONSTANT Q : INT := 8; D : INT := Q + 1; END_VAR END_FUNCTION_BLOCK\n" +
      "FUNCTION_BLOCK K EXTENDS B METHOD M : INT VAR CONSTANT Z : INT := 20; END_VAR VAR_INPUT a : INT := D; b : INT := Z; END_VAR M := a + b; END_METHOD END_FUNCTION_BLOCK\n" +
      program("k : K; D : INT := 99;", "r := k.M();"),
    29,
  ],
  [
    "a default that reads the block, inside the block",
    [],
    "FUNCTION_BLOCK K VAR v : INT := 6; END_VAR METHOD M : INT VAR_INPUT a : INT := v; END_VAR M := a; END_METHOD METHOD N : INT N := M(); END_METHOD END_FUNCTION_BLOCK\n" +
      program("k : K;", "r := k.N();"),
    6,
  ],
  [
    "through interfaces, each its own default",
    [
      [
        "LA",
        CALC +
          "INTERFACE I METHOD M : INT VAR_INPUT a : INT := Calc(4); END_VAR END_METHOD END_INTERFACE\n" +
          "FUNCTION_BLOCK K IMPLEMENTS I METHOD M : INT VAR_INPUT a : INT := Calc(5); END_VAR M := a; END_METHOD END_FUNCTION_BLOCK\n",
        [],
      ],
    ],
    program("k : K; i : I;", "i := k; r := i.M() + k.M();"),
    90,
  ],
  [
    "inherited from a library block",
    [["LA", CALC + pous("INT", "Calc(4)", "a"), []]],
    "FUNCTION_BLOCK X EXTENDS K METHOD Z : INT Z := M(); END_METHOD END_FUNCTION_BLOCK\n" +
      program("x : X;", "r := x.M() + x.Z();"),
    80,
  ],
  [
    "a default that uses another library",
    [
      ["LA", CALC + "VAR_GLOBAL CONSTANT C : INT := 7; END_VAR\n", []],
      ["LB", pous("INT", "Calc(C)", "a"), ["LA"]],
    ],
    program("k : K;", "r := k.M();"),
    70,
  ],
  [
    "the same names in two libraries",
    [
      ["LA", CALC + pous("INT", "Calc(1)", "a"), []],
      ["LB", CALC.replace("10", "100") + pous("INT", "Calc(2)", "a"), []],
    ],
    program("k : LA.K; q : LB.K;", "r := k.M() + q.M();"),
    210,
  ],
  [
    "a default that uses its own block",
    [
      [
        "LA",
        "FUNCTION_BLOCK K METHOD M : INT VAR_INPUT a : INT := Use(); END_VAR M := a; END_METHOD END_FUNCTION_BLOCK\n" +
          "FUNCTION Use : INT VAR k : K; END_VAR Use := k.M(a := 6); END_FUNCTION\n",
        [],
      ],
    ],
    program("k : K;", "r := k.M();"),
    6,
  ],
  [
    "in a global's initial value",
    [],
    CALC +
      pous("INT", "Calc(4)", "a") +
      "VAR_GLOBAL gk : K; gr : INT := gk.M(); END_VAR\n" +
      program("", "r := gr;"),
    40,
  ],
  [
    "in a library global's initial value",
    [
      [
        "LA",
        "VAR_GLOBAL CONSTANT C : INT := 7; END_VAR\n" +
          "FUNCTION F : INT VAR_INPUT a : INT := C; END_VAR F := a; END_FUNCTION\n" +
          "VAR_GLOBAL gr : INT := F(); END_VAR\n",
        [],
      ],
    ],
    program("", "r := gr;"),
    7,
  ],
  [
    "an FB_init input of a library's global",
    [
      [
        "LA",
        "VAR_GLOBAL CONSTANT C : INT := 7; END_VAR\n" +
          "FUNCTION_BLOCK K VAR v : INT; END_VAR\n" +
          "METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; n : INT := C; END_VAR v := n; END_METHOD\n" +
          "METHOD G : INT G := v; END_METHOD END_FUNCTION_BLOCK\n" +
          "VAR_GLOBAL gk : K; END_VAR\n",
        [],
      ],
    ],
    program("C : INT := 3; k : K;", "r := gk.G() + k.G();"),
    14,
  ],
  [
    "a CONFIGURATION global of the FUNCTION and of the block",
    [],
    "FUNCTION F : INT VAR_EXTERNAL cg : INT; END_VAR VAR_INPUT a : INT := cg + 1; END_VAR F := a; END_FUNCTION\n" +
      "FUNCTION_BLOCK K VAR_EXTERNAL cg : INT; END_VAR METHOD M : INT VAR_INPUT a : INT := cg + 2; END_VAR M := a; END_METHOD END_FUNCTION_BLOCK\n" +
      program("k : K;", "r := F() + k.M();") +
      " CONFIGURATION Cf VAR_GLOBAL cg : INT := 20; END_VAR RESOURCE R ON P TASK T(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM I WITH T : MAIN; END_RESOURCE END_CONFIGURATION",
    43,
  ],
  [
    "constants of one name at two levels, each its own",
    [],
    "VAR_GLOBAL CONSTANT C : INT := 7; END_VAR\n" +
      "FUNCTION_BLOCK B VAR CONSTANT D : INT := C + 1; END_VAR END_FUNCTION_BLOCK\n" +
      "FUNCTION_BLOCK K EXTENDS B VAR CONSTANT C : INT := 50; END_VAR\n" +
      "METHOD M : INT VAR_INPUT a : INT := D + C; END_VAR M := a; END_METHOD\n" +
      "METHOD N : INT VAR CONSTANT D : INT := 100; END_VAR VAR_INPUT a : INT := D + C; END_VAR N := a; END_METHOD END_FUNCTION_BLOCK\n" +
      program("k : K;", "r := k.M() + k.N();"),
    208,
  ],
  [
    "an input named like the constant it takes",
    [
      [
        "LA",
        "VAR_GLOBAL CONSTANT C : INT := 7; END_VAR\n" +
          "FUNCTION F : INT VAR_INPUT C : INT := C; END_VAR F := C; END_FUNCTION\n",
        [],
      ],
    ],
    program("", "r := F() * 10 + F(1);"),
    71,
  ],
  [
    "an enumeration named like a member of the block",
    [
      [
        "LA",
        "TYPE Mode : (Off, Auto := 4); END_TYPE\n" +
          "FUNCTION_BLOCK K VAR Mode : Mode; END_VAR METHOD M : INT VAR_INPUT a : Mode := Mode.Auto; END_VAR\n" +
          "IF a = Mode#Auto THEN M := 4; END_IF; END_METHOD END_FUNCTION_BLOCK\n",
        [],
      ],
    ],
    program("k : K;", "r := k.M();"),
    4,
  ],
  [
    "a block named like the library",
    [
      [
        "LA",
        "VAR_GLOBAL CONSTANT C : INT := 7; END_VAR\n" +
          "FUNCTION F : INT VAR_INPUT a : INT := C; END_VAR F := a; END_FUNCTION\n",
        [],
      ],
    ],
    "VAR_GLOBAL CONSTANT D : INT := 50; END_VAR\n" +
      "FUNCTION_BLOCK LA METHOD F : INT VAR_INPUT a : INT := D; END_VAR F := a; END_METHOD END_FUNCTION_BLOCK\n" +
      program("k : LA;", "r := k.F() + F();"),
    57,
  ],
  [
    "a PROGRAM's METHOD in a global's initial value",
    [],
    "VAR_GLOBAL CONSTANT C : INT := 7; END_VAR\n" +
      "PROGRAM Q VAR z : INT; END_VAR METHOD M : INT VAR_INPUT a : INT := C; END_VAR M := a; END_METHOD END_PROGRAM\n" +
      "VAR_GLOBAL gr : INT := Q.M(); END_VAR\n" +
      program("", "r := gr;"),
    7,
  ],
  [
    "after the arguments given, which may write what it reads",
    [],
    "VAR_GLOBAL g : INT := 5; END_VAR\n" +
      "FUNCTION Inc : INT g := g + 1; Inc := g; END_FUNCTION\n" +
      "FUNCTION F : INT VAR_INPUT a : INT := g; b : INT; c : INT := g; END_VAR F := a * 100 + b * 10 + c; END_FUNCTION\n" +
      program("", "r := F(b := Inc());"),
    666,
  ],
  [
    "a constant declared with another that hides what a base reads",
    [],
    "VAR_GLOBAL CONSTANT D : INT := 100; END_VAR\n" +
      "FUNCTION_BLOCK B VAR CONSTANT X : INT := D; END_VAR END_FUNCTION_BLOCK\n" +
      "FUNCTION_BLOCK K EXTENDS B VAR CONSTANT A, D : INT := 3; END_VAR\n" +
      "METHOD M : INT VAR_INPUT v : INT := A + X; w : INT := A * 10 + D; END_VAR M := v + w; END_METHOD END_FUNCTION_BLOCK\n" +
      program("k : K;", "r := k.M();"),
    136,
  ],
  [
    "after an ARRAY literal of a TYPE named like a variable of the caller",
    [],
    "VAR_GLOBAL g : INT := 5; END_VAR\n" +
      "FUNCTION Inc : INT g := g + 1; Inc := g; END_FUNCTION\n" +
      "TYPE AT2 : ARRAY[0..1] OF INT; END_TYPE\n" +
      "FUNCTION F : INT VAR_INPUT a : AT2; b : INT := Inc(); END_VAR F := a[0] * 10 + b; END_FUNCTION\n" +
      program("AT2 : INT; z : INT := 2;", "r := F([z, 1]);"),
    26,
  ],
  [
    "after a block given as an interface and an ARRAY literal",
    [],
    "VAR_GLOBAL g : INT := 5; END_VAR\n" +
      "FUNCTION Inc : INT g := g + 1; Inc := g; END_FUNCTION\n" +
      "INTERFACE I METHOD Up : INT END_METHOD END_INTERFACE\n" +
      "FUNCTION_BLOCK K IMPLEMENTS I VAR v : INT; END_VAR METHOD Up : INT v := v + 1; Up := v; END_METHOD END_FUNCTION_BLOCK\n" +
      "FUNCTION F : INT VAR_INPUT i : I; a : ARRAY[0..1] OF INT; b : INT := Inc(); END_VAR F := i.Up() * 100 + a[0] * 10 + b; END_FUNCTION\n" +
      program(
        "k : K; p : POINTER TO K; z : INT := 2;",
        "p := ADR(k); r := F(k, [z, 1]) + F((k), [z, 1]) + F(p[0], [1, z]); r := r + k.Up() * 1000;",
      ),
    4671,
  ],
];

describe("where an input default is evaluated", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-defscope-"));
    if (hasGpp) pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    libraries: StlibArchive[],
    name: string,
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries,
      features: FEATURES,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << (int)p.R.get(); }`,
      testName: name.replace(/\W/g, "_"),
    });
  };

  it.skipIf(!hasGpp).each(FORMS)(
    "a library input takes %s",
    (name, type, value, read, expected) => {
      const source = CALC + GLOBALS + pous(type, value, read);
      const calls = program("k : K;", "r := k.M() * 100 + F();");
      expect(run(source + calls, [], `${name}_p`)).toBe(`${expected * 101}`);
      expect(run(calls, [library("LA", source)], `${name}_l`)).toBe(
        `${expected * 101}`,
      );
    },
    120_000,
  );

  it.skipIf(!hasGpp).each(CASES)(
    "%s",
    (name, sources, main, expected) => {
      const archives: StlibArchive[] = [];
      for (const [lib, source, deps] of sources) {
        archives.push(
          library(
            lib,
            source,
            archives.filter((a) => deps.includes(a.manifest.name)),
          ),
        );
      }
      expect(run(main, archives, name)).toBe(`${expected}`);
    },
    120_000,
  );

  it("warns in a library about a default only the call can evaluate", () => {
    const lib = compileStlib(
      [
        {
          source:
            "FUNCTION_BLOCK K VAR v : INT; END_VAR\n" +
            "METHOD M : INT VAR_INPUT a : INT := v; END_VAR M := a; END_METHOD\n" +
            "METHOD PRIVATE P : INT VAR_INPUT a : INT := v; END_VAR P := a; END_METHOD END_FUNCTION_BLOCK\n" +
            "FUNCTION F : INT VAR_INPUT z : INT := 4; a : INT := z + 1; END_VAR F := a; END_FUNCTION",
          fileName: "k.st",
        },
      ],
      { name: "LA", version: "1.0.0", namespace: "LA" },
    );
    expect(lib.errors).toEqual([]);
    expect(lib.warnings?.map((w) => w.message)).toEqual([
      "The default of input 'a' of FUNCTION 'F' reads another input: " +
        "a program that uses the library must give 'a' in each call",
      "The default of input 'a' of METHOD 'K.M' reads the block itself or another input: " +
        "a program that uses the library must give 'a' in each call",
    ]);
    const result = compile(program("", "r := F();"), {
      libraries: [lib.archive],
    });
    expect(result.errors[0]?.message).toContain("missing required input");
  });

  it("names the block, not the default's FUNCTION, when a declaration hides what it needs", () => {
    const la = library("LA", GLOBALS + LOCAL_C);
    const result = compile(
      "VAR_GLOBAL C : INT := 1; END_VAR " + program("k : K;", "r := k.M();"),
      { libraries: [la], features: FEATURES },
    );
    expect(result.errors[0]?.message).toContain(
      "where 'K', which this program",
    );
  });

  it("leaves a default of literals as it is", () => {
    const result = compile(
      "FUNCTION F : INT VAR_INPUT a : INT := -(1 + 2) * 3; END_VAR F := a; END_FUNCTION " +
        program("", "r := F();"),
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).not.toContain("__DEF_");
  });
});
