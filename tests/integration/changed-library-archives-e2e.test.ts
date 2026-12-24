// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Libraries of one group and libraries compiled alone, mixed: one of them
 * rebuilt or changed after the other was compiled, and names two of them share.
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

const NAMESPACES = ["+library_namespaces"];

const reload = (archive: StlibArchive): StlibArchive =>
  loadStlibFromString(JSON.stringify(archive));

function tryLibrary(
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
  features: string[] = NAMESPACES,
): { archive: StlibArchive; errors: string[] } {
  const r = compileStlib([{ fileName: `${name}.st`, source }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    dependencies,
    features,
  });
  return { archive: r.archive, errors: r.errors.map((e) => e.message) };
}

function library(
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
  features: string[] = NAMESPACES,
): StlibArchive {
  const r = tryLibrary(name, source, dependencies, features);
  expect(r.errors).toEqual([]);
  return reload(r.archive);
}

/** The archives of one group compile, in order. */
function group(
  sources: Record<string, string>,
  features: string[] = NAMESPACES,
): StlibArchive[] {
  const names = Object.keys(sources);
  const r = compileLibraries(
    { libraries: names.map((name) => ({ name, files: [`${name}.st`] })) },
    names.map((name) => ({
      library: name,
      fileName: `${name}.st`,
      source: sources[name]!,
    })),
    { features },
  );
  expect(r.errors).toEqual([]);
  return r.archives.map(reload);
}

const program = (body: string, vars = ""): string =>
  `PROGRAM Main VAR r : INT; ${vars} END_VAR ${body} END_PROGRAM\n`;

const messages = (
  source: string,
  libraries: StlibArchive[],
  features: string[] = NAMESPACES,
): string[] =>
  compile(source, { features, libraries }).errors.map((e) => e.message);

describe.skipIf(!hasGpp)("mixed library archives", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-changed-libs-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The value of `r` after one cycle of `source`. */
  function run(
    source: string,
    libraries: StlibArchive[],
    features: string[] = NAMESPACES,
  ): number {
    const r = compile(source, { features, libraries });
    expect(r.errors).toEqual([]);
    return Number(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        testName: `mixed_${count++}`,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << static_cast<int>(p.R.get());
}
`,
      }),
    );
  }

  describe("a global of a sibling library named by its namespace", () => {
    const G = "VAR_GLOBAL g : INT := 1; END_VAR\n";
    const OWN = "VAR_GLOBAL g : INT := 2; END_VAR\n";
    const FB = "FUNCTION Fb : INT Fb := LA.g * 10; END_FUNCTION\n";
    const LISTS = [...NAMESPACES, "+named_global_lists"];

    it.each([
      ["of one name in both", OWN, NAMESPACES],
      ["of one library only", "", NAMESPACES],
      ["of one name in both, with named lists", OWN, LISTS],
      ["of one library only, with named lists", "", LISTS],
    ])("is reached: %s", (_, own, features) => {
      const libraries = group({ LA: G, LB: own + FB }, features);
      expect(run(program("r := Fb();"), libraries, features)).toBe(10);
    });

    it("is reached through the list of the library's name", () => {
      const fb = FB.replace("LA.g", "LA.LA.g");
      const libraries = group({ LA: G, LB: OWN + fb }, LISTS);
      expect(run(program("r := Fb();"), libraries, LISTS)).toBe(10);
    });

    it("bounds an ARRAY as a constant", () => {
      const constant = (n: number): string =>
        `VAR_GLOBAL CONSTANT g : INT := ${n}; END_VAR\n`;
      const libraries = group({
        LA: constant(1),
        LB: `${constant(2)}FUNCTION Fb : INT VAR a : ARRAY[0..LA.g] OF INT; END_VAR
Fb := LA.g * 10 + UPPER_BOUND(a, 1); END_FUNCTION\n`,
      });
      expect(run(program("r := Fb();"), libraries)).toBe(11);
    });

    it("may be written so in its own library", () => {
      const fa = (vars: string): string =>
        `${G}FUNCTION Fa : INT ${vars} Fa := LA.g; END_FUNCTION\n`;
      const plain = group({ LA: fa(""), LB: OWN });
      expect(run(program("r := Fa();"), plain)).toBe(1);
      const local = group(
        { LA: fa("VAR g : INT := 7; END_VAR"), LB: OWN },
        LISTS,
      );
      expect(run(program("r := Fa();"), local, LISTS)).toBe(1);
    });

    it("is refused where the library has none", () => {
      const r = compileLibraries(
        {
          libraries: [
            { name: "LA", files: ["LA.st"] },
            { name: "LB", files: ["LB.st"] },
          ],
        },
        [
          { library: "LA", fileName: "LA.st", source: G },
          {
            library: "LB",
            fileName: "LB.st",
            source: FB.replace("LA.g", "LA.h"),
          },
        ],
        { features: NAMESPACES },
      );
      expect(r.errors.map((e) => e.message)).toEqual([
        "Library LA (namespace 'LA') declares no 'H'",
      ]);
    });
  });

  describe("a TYPE two libraries declare alike", () => {
    const H = "TYPE H : DINT := 3; END_TYPE\n";
    const FB = `FUNCTION Fb : INT VAR h : H; END_VAR Fb := DINT_TO_INT(h); END_FUNCTION\n`;

    it.each([
      ["without namespaces", []],
      ["with namespaces", NAMESPACES],
    ])("is the same after its library is compiled alone %s", (_, features) => {
      const [, LB] = group({ LA: H, LB: H + FB }, features);
      const LA = library("LA", H, [], features);
      const main = program("r := Fb();");
      expect(run(main, [LA, LB!], features)).toBe(3);
      expect(run(main, [LB!, LA], features)).toBe(3);
    });

    it("is the same where a field is named like a TYPE", () => {
      const both = `TYPE E : (P1, P2) := P2; S : STRUCT e : E; n : INT := 4; END_STRUCT; END_TYPE\n`;
      const [, LB] = group({
        LA: both,
        LB: `${both}FUNCTION Fb : INT VAR s : S; END_VAR Fb := s.n; END_FUNCTION\n`,
      });
      const LA = library("LA", both);
      const main = program("r := s.n;", "s : LA.S;");
      expect(messages(main, [LA, LB!])).toEqual([]);
    });

    it("is refused where its library declares another now", () => {
      const [, LB] = group({ LA: H, LB: H + FB });
      for (const now of ["DINT := 4", "INT := 3"]) {
        const LA = library("LA", `TYPE H : ${now}; END_TYPE\n`);
        expect(messages(program("r := Fb();"), [LA, LB!])).toEqual([
          "Library 'LB' was compiled with 'H' of library 'LA', which declares it differently now: recompile 'LB'",
        ]);
      }
    });
  });
});
