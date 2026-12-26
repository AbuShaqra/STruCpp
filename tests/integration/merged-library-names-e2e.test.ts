// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * When declarations of two libraries written alike are one type: where they
 * are written does not matter, what each name in them reaches does. Also
 * archives loaded in chains, alone, or beside a newer build of the owner.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile,
  compileLibraries,
  compileStlib,
  loadStlibFromString,
} from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = [
  "+library_namespaces",
  "+property",
  "+pointer_to",
  "+array_of_arrays",
  "+qualified_only_attribute",
  "+struct_extends",
];

const reload = (archive: StlibArchive): StlibArchive =>
  loadStlibFromString(JSON.stringify(archive));

function library(
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
  features: string[] = FEATURES,
): StlibArchive {
  const r = compileStlib([{ fileName: `${name}.st`, source }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    dependencies,
    features,
  });
  expect(r.errors).toEqual([]);
  return reload(r.archive);
}

function group(sources: Record<string, string>): {
  archives: StlibArchive[];
  warnings: string[];
} {
  const names = Object.keys(sources);
  const r = compileLibraries(
    { libraries: names.map((name) => ({ name, files: [`${name}.st`] })) },
    names.map((name) => ({
      library: name,
      fileName: `${name}.st`,
      source: sources[name]!,
    })),
    { features: FEATURES },
  );
  expect(r.errors).toEqual([]);
  return {
    archives: r.archives.map(reload),
    warnings: r.warnings.map((w) => w.message),
  };
}

/** The declarations `archive` has from another library, as `NAME<OWNER`. */
const copies = (archive: StlibArchive): string[] =>
  [...archive.manifest.types, ...(archive.manifest.interfaces ?? [])].flatMap(
    (d) =>
      d.reexportedFrom === undefined ? [] : [`${d.name}<${d.reexportedFrom}`],
  );

const messages = (source: string, libraries: StlibArchive[]): string[] =>
  compile(source, { features: FEATURES, libraries }).errors.map(
    (e) => e.message,
  );

const DECLARATIONS = `TYPE SS : STRUCT a, b : INT; END_STRUCT END_TYPE
TYPE SX EXTENDS SS : STRUCT c : INT; END_STRUCT END_TYPE
TYPE EN : (E1, E2 := 5); END_TYPE
INTERFACE IA
METHOD M : INT
VAR_INPUT x, y : INT; END_VAR
END_METHOD
END_INTERFACE
`;
const MOVED = `

TYPE
  SS : STRUCT
    a, b : INT;
  END_STRUCT
END_TYPE
TYPE SX   EXTENDS SS : STRUCT c : INT; END_STRUCT END_TYPE
TYPE EN : (E1,
  E2 := 5); END_TYPE
INTERFACE IA
  METHOD M : INT
    VAR_INPUT x,   y : INT; END_VAR
  END_METHOD
END_INTERFACE
`;

describe("declarations written alike", () => {
  it("are one wherever the file has them", () => {
    const all = ["EN<LA", "IA<LA", "SS<LA", "SX<LA"];
    const together = group({ LA: DECLARATIONS, LB: MOVED });
    expect(copies(together.archives[1]!).sort()).toEqual(all);
    const LA = library("LA", DECLARATIONS);
    expect(copies(library("LB", MOVED, [LA])).sort()).toEqual(all);
  });

  it("stay apart where a member of the same name has another value", () => {
    const own = "TYPE S1 : STRUCT a : INT := Q2; END_STRUCT END_TYPE\n";
    const LA = library("LA", `${own}TYPE QA : (Q1, Q2 := 1); END_TYPE\n`);
    const LB = library("LB", `${own}TYPE QB : (Q1, Q2 := 9); END_TYPE\n`, [LA]);
    expect(copies(LB)).toEqual([]);
  });

  it("stay apart where they read a constant of their own list", () => {
    const source = (n: number): string =>
      `TYPE S1 : STRUCT a : INT := CN; b : ARRAY[0..CN] OF INT; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT CN : INT := ${n}; END_VAR
`;
    const LA = library("LA", source(3));
    expect(copies(library("LB", source(7), [LA]))).toEqual([]);
  });

  it("compare the names of a third library by that library", () => {
    const L0 = library("L0", "TYPE X : INT; END_TYPE\n");
    const L1 = library("L1", "TYPE X : LREAL; END_TYPE\n");
    const E = "TYPE E : STRUCT x1 : X; END_STRUCT END_TYPE\n";
    const LA = library("LA", E, [L0]);
    expect(copies(library("LB", E, [LA, L0]))).toEqual(["E<LA"]);
    expect(copies(library("LB", E, [L1, LA, L0]))).toEqual([]);
    expect(
      copies(library("LB", `${E}TYPE X : INT; END_TYPE\n`, [LA, L0])),
    ).not.toContain("E<LA");
  });

  it("stay apart under another default STRING length", () => {
    const E = "TYPE E : STRUCT x1 : STRING; END_STRUCT END_TYPE\n";
    const F = "TYPE F : STRUCT x1 : STRING(10); END_STRUCT END_TYPE\n";
    const LA = library("LA", E + F, [], [...FEATURES, "+string_default_80"]);
    expect(copies(library("LB", E + F, [LA]))).toEqual(["F<LA"]);
  });

  it("stay apart where only one is qualified_only", () => {
    const E = "TYPE E : (E1, E2); END_TYPE\n";
    const attribute = "{attribute 'qualified_only'}\n";
    const LA = library("LA", attribute + E);
    const use = "FUNCTION FB1 : E\nFB1 := E2;\nEND_FUNCTION\n";
    expect(copies(library("LB", E + use, [LA]))).toEqual([]);
    expect(copies(library("LB", attribute + E, [LA]))).toEqual(["E<LA"]);
  });
});

describe("a bare name two siblings declare", () => {
  it("is the first library's FUNCTION where the arguments fit it, else the standard one", () => {
    const max = (n: number): string =>
      `FUNCTION MAX : INT\nVAR_INPUT a, b : INT; END_VAR\nMAX := ${n};\nEND_FUNCTION\n`;
    const { archives, warnings } = group({
      LA: max(1),
      LB: max(2),
      LE: "FUNCTION FE1 : INT\nFE1 := MAX(3, 4);\nEND_FUNCTION\nFUNCTION FE2 : INT\nFE2 := MAX(3, 4, 5);\nEND_FUNCTION\n",
    });
    expect(warnings.join()).toMatch(
      /'MAX' is ambiguous: the libraries 'LA' and 'LB' declare it/,
    );
    const cpp = (name: string): string | undefined =>
      archives[2]!.chunks.find((c) => c.name === name)?.cpp;
    expect(cpp("FE1")).toMatch(/MAX__LA/);
    expect(cpp("FE2")).toMatch(/[^:\w]MAX\(/);
  });
});

describe("archives with copies of another library's declarations", () => {
  const S1 = "TYPE S1 : STRUCT a : INT; END_STRUCT END_TYPE\n";
  const use = (name: string): string =>
    `FUNCTION ${name} : INT\nVAR s : S1; END_VAR\ns.a := 4; ${name} := s.a;\nEND_FUNCTION\n`;

  it("resolve through a chain of libraries, in any order", () => {
    const LA = library("LA", S1);
    const LB = library("LB", S1 + use("FB1"), [LA]);
    const LC = library("LC", S1 + use("FC1"), [LB]);
    const program = (ns: string[]): string =>
      `PROGRAM Main
VAR ${ns.map((n) => `${n.toLowerCase()}1 : ${n}.S1;`).join(" ")} END_VAR
${ns.map((n) => `${ns[0]!.toLowerCase()}1 := ${n.toLowerCase()}1;`).join("\n")}
END_PROGRAM
`;
    expect(messages(program(["LA", "LB", "LC"]), [LA, LB, LC])).toEqual([]);
    expect(messages(program(["LC", "LB", "LA"]), [LC, LB, LA])).toEqual([]);
    expect(messages(program(["LB", "LC"]), [LB, LC])).toEqual([]);
    expect(messages(program(["LC"]), [LC])).toEqual([]);
  });

  it("name the library to recompile when the owner's has changed", () => {
    const LB = library("LB", S1 + use("FB1"), [library("LA", S1)]);
    const program =
      "PROGRAM Main\nVAR i : INT; END_VAR\ni := FB1();\nEND_PROGRAM\n";
    const changed = library(
      "LA",
      "TYPE S1 : STRUCT z : LREAL; END_STRUCT END_TYPE\n",
    );
    expect(messages(program, [changed, LB])).toEqual([
      "Library 'LB' was compiled with 'S1' of library 'LA', which declares it differently now: recompile 'LB'",
    ]);
    const without = library("LA", "TYPE T1 : INT; END_TYPE\n");
    expect(messages(program, [without, LB])).toEqual([]);
  });
});

describe.skipIf(!hasGpp)("merged declarations and overrides (g++)", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-merged-names-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });
  const run = (
    testName: string,
    source: string,
    libraries: StlibArchive[],
  ): string => {
    const r = compile(source, {
      headerFileName: "generated.hpp",
      features: FEATURES,
      libraries,
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName,
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << p.X1.get() << " " << p.X2.get();
  return 0;
}
`,
    }).trim();
  };

  const ARRAYS = `TYPE S1 : STRUCT a : INT; END_STRUCT END_TYPE
TYPE AA : ARRAY[0..1] OF ARRAY[0..1] OF S1; END_TYPE
`;
  it.each([
    ["group", () => group({ LA: ARRAYS, LB: ARRAYS }).archives[1]!],
    ["single", () => library("LB", ARRAYS, [library("LA", ARRAYS)])],
  ])("an array of arrays builds from its copy alone (%s)", (mode, build) => {
    expect(
      run(
        `arrays_${mode}`,
        `PROGRAM Main
VAR s1 : LB.AA; x1, x2 : INT; END_VAR
s1[0][1].a := 4; x1 := s1[0][1].a; x2 := s1[1][1].a;
END_PROGRAM
`,
        [build()],
      ),
    ).toBe("4 0");
  });

  it("a METHOD spelled as in a library's source overrides it", () => {
    const LA = library(
      "LA",
      `TYPE HR : DINT; END_TYPE
INTERFACE I1
METHOD M : HR
VAR_INPUT a, b : HR; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I1
METHOD M : DINT
VAR_INPUT a, b : DINT; END_VAR
M := a + b;
END_METHOD
END_FUNCTION_BLOCK
`,
      [],
      [...FEATURES, "+differing_signatures"],
    );
    expect(
      run(
        "override",
        `FUNCTION_BLOCK FU EXTENDS LA.FA
METHOD M : DINT
VAR_INPUT a, b : DINT; END_VAR
M := 100;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FU; i1 : LA.I1; p : POINTER TO LA.FA; x1, x2 : DINT; END_VAR
i1 := f; x1 := i1.M(1, 2); p := ADR(f); x2 := p^.M(1, 2);
END_PROGRAM
`,
        [LA],
      ),
    ).toBe("100 100");
  });
});
