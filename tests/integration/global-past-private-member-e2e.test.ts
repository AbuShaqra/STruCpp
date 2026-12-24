// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A derived block names a global, of the program or a library, though a base
 * has a PRIVATE variable or PROPERTY of the name. g++ and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;
const TWINCAT: Options = {
  dialectFiles: [path.resolve(__dirname, "../../dialects/twincat3.json")],
  dialectIO: nodeDialectIO,
};

const GLOBALS = `FUNCTION_BLOCK Adder
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
TYPE Pt : STRUCT x : INT; y : INT := 4; END_STRUCT; END_TYPE
VAR_GLOBAL g : INT := 5; n : INT; add : Adder; p : Pt; a : ARRAY[0..2] OF INT := [7, 8, 9]; END_VAR
VAR_GLOBAL CONSTANT k : INT := 3; END_VAR
`;
const VARIABLES = `FUNCTION_BLOCK B
VAR PRIVATE g : INT := 90; n : INT; add : INT; p : INT; a : INT; k : INT := 91; END_VAR
METHOD PUBLIC Own : INT Own := g + k; END_METHOD
END_FUNCTION_BLOCK
`;
const property = (name: string): string => `PROPERTY PRIVATE ${name} : INT
GET ${name} := 90; END_GET
SET END_SET
END_PROPERTY
`;
const PROPERTIES = `FUNCTION_BLOCK B
${["g", "n", "add", "p", "a", "k"].map(property).join("")}METHOD PUBLIC Own : INT Own := g + k + 1; END_METHOD
END_FUNCTION_BLOCK
`;
const DERIVED = `FUNCTION_BLOCK C EXTENDS B
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS C
VAR_OUTPUT q : INT; sum : INT; e : INT := k; END_VAR
METHOD PUBLIC Next : INT
g := g + 1; Next := g * 10 + k;
END_METHOD
METHOD PUBLIC Local : INT
VAR g : INT := 2; END_VAR
Local := g;
END_METHOD
add(i := g); q := add.o;
FOR n := 1 TO 3 DO sum := sum + n; END_FOR;
p.x := a[1] + p.y; a[k - 1] := p.x;
END_FUNCTION_BLOCK
`;
const MAIN = `PROGRAM Main
VAR d1 : D; r : ARRAY[0..8] OF DINT; END_VAR
r[0] := d1.Next(); r[1] := g; r[2] := d1.Local(); r[3] := d1.Own();
d1(); r[4] := d1.q; r[5] := d1.sum; r[6] := p.x; r[7] := a[2]; r[8] := d1.e;
END_PROGRAM
`;
const WANT = "63 6 2 181 7 6 12 12 3";

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const { archive, errors } = compileStlib(
    [{ source, fileName: `${name}.st` }],
    { name, version: "1.0.0", namespace: name, dependencies },
  );
  expect(errors).toEqual([]);
  return archive;
};

const errorsOf = (
  source: string,
  libraries: StlibArchive[] = [],
  options: Options = {},
): string[] =>
  compile(source, {
    headerFileName: "generated.hpp",
    libraries,
    ...options,
  }).errors.map((e) => e.message);

it("refuses the PRIVATE member where no global has the name", () => {
  const derived =
    "FUNCTION_BLOCK E EXTENDS B\nVAR_OUTPUT o : INT; END_VAR\no := g;\nEND_FUNCTION_BLOCK\n";
  const main = "PROGRAM Main\nVAR e1 : E; END_VAR\ne1();\nEND_PROGRAM\n";
  expect(errorsOf(VARIABLES + derived + main)).toEqual([
    "'g' is a PRIVATE variable of FUNCTION_BLOCK 'B'; only 'B' itself can access it",
  ]);
  expect(errorsOf(PROPERTIES + derived + main)).toEqual([
    "Cannot access PRIVATE property 'g' of 'B' from outside 'B'.",
  ]);
});

it("names the library's global in messages as written", () => {
  const errors = errorsOf(
    `${VARIABLES}FUNCTION_BLOCK E EXTENDS B\ng := 'a'; k := 4;\nEND_FUNCTION_BLOCK\nPROGRAM Main\nVAR e1 : E; END_VAR\ne1();\nEND_PROGRAM\n`,
    [library("LG", GLOBALS)],
  );
  expect(errors).toHaveLength(2);
  expect(errors.join()).not.toContain("__GLOBAL");
});

describe.skipIf(!hasGpp)("at run time", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-past-private-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    libraries: StlibArchive[],
    options: Options = {},
  ): string => {
    const r = compile(source, {
      headerFileName: "generated.hpp",
      libraries,
      ...options,
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `past_private_${count++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 9; i++) std::cout << (i ? " " : "") << (int)p.R[i];
}`,
    }).trim();
  };

  describe.each([
    ["variable", VARIABLES],
    ["PROPERTY", PROPERTIES],
  ])("a PRIVATE %s of the base", (_, base) => {
    it("and a global of the program", () => {
      expect(run(GLOBALS + base + DERIVED + MAIN, [])).toBe(WANT);
      expect(run(GLOBALS + base + DERIVED + MAIN, [], TWINCAT)).toBe(WANT);
    });

    it("and a library's global", () => {
      const libs = [library("LG", GLOBALS)];
      expect(run(base + DERIVED + MAIN, libs)).toBe(WANT);
      expect(run(base + DERIVED + MAIN, libs, TWINCAT)).toBe(WANT);
    });

    it("both of libraries", () => {
      const libs = [library("LG", GLOBALS), library("LB", base)];
      expect(run(DERIVED + MAIN, libs)).toBe(WANT);
      expect(run(DERIVED + MAIN, [library("LX", GLOBALS + base)])).toBe(WANT);
    });

    it("the derived block of a library too", () => {
      const lg = library("LG", GLOBALS);
      const lb = library("LB", base + DERIVED, [lg]);
      expect(run(MAIN, [lg, lb])).toBe(WANT);
      expect(run(MAIN, [library("LX", GLOBALS + base + DERIVED)])).toBe(WANT);
    });
  });
});
