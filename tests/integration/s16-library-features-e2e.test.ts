// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: library features: the values of a library's integer constants in
 * consumers' ARRAY bounds, subranges and CASE labels (an archive without
 * them as before).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");

function library(name: string, source: string): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    dependencies: BUNDLED,
  });
  expect(lib.errors).toEqual([]);
  return lib.archive;
}

const members = (...names: string[]): string =>
  names.map((n) => `(long long)p.${n}`).join(` << " " << `);

const CONSTANTS = `VAR_GLOBAL CONSTANT KN : INT := 4; KM : INT := KN * 2; LS : STRING := 'x'; END_VAR`;

const CONSUMER = `TYPE SRL : INT(0..KM); END_TYPE
PROGRAM MAIN
VAR a : ARRAY[0..KN] OF INT; s : SRL := 7; i : INT := 5;
  R1 : INT; R2 : INT; R3 : INT; END_VAR
R1 := TO_INT(UPPER_BOUND(a, 1));
CASE i OF 1..KM: R2 := 1; 3: R2 := 3; ELSE R2 := 2; END_CASE;
R3 := s + KN;
END_PROGRAM`;

describe("library constants with values", () => {
  it("are recorded in the manifest, integer constants only", () => {
    const globals = library("lc", CONSTANTS).manifest.globals ?? [];
    expect(globals.map((g) => [g.name.toUpperCase(), g.value])).toEqual([
      ["KN", 4],
      ["KM", 8],
      ["LS", undefined],
    ]);
  });

  it("an archive without the values refuses the bounds as before", () => {
    const archive = library("lc", CONSTANTS);
    for (const g of archive.manifest.globals ?? []) delete g.value;
    const r = compile(CONSUMER, {
      libraries: [...BUNDLED, loadStlibArchive(archive)],
    });
    expect(r.errors.map((e) => e.message)).toEqual([
      "The bounds of a subrange must be integer constants: 'KM' is a library constant, which carries no value here",
      "The bounds of an ARRAY must be integer constants: 'KN' is not a constant",
    ]);
  });

  it("a CASE label overlapping a range up to one warns", () => {
    const r = compile(CONSUMER, {
      libraries: [
        ...BUNDLED,
        loadStlibArchive(
          JSON.parse(JSON.stringify(library("lc", CONSTANTS))) as StlibArchive,
        ),
      ],
    });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toContain(
      "CASE label 3 overlaps an earlier label; only the first that matches runs",
    );
  });
});

describe.skipIf(!hasGpp)("library constants with values — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16g4-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("bound an ARRAY, a subrange and a CASE range", () => {
    const archive = loadStlibArchive(
      JSON.parse(JSON.stringify(library("lc", CONSTANTS))) as StlibArchive,
    );
    const result = compile(CONSUMER, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, archive],
    });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "s16g4_1",
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${members("R1", "R2", "R3")} << std::endl;
    return 0;
}
`,
    });
    expect(out).toBe("4 1 11");
  });
});
