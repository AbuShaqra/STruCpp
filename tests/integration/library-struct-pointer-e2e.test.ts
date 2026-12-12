// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a library STRUCT holding a pointer, a reference or an alias of another
 * STRUCT of the library that holds a function block (its own or a bundled
 * TON). The STRUCT with the block is emitted after the one naming it, so the
 * program's header must declare it first. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs(path.resolve(__dirname, "../../libs"));

const USE = `
FUNCTION_BLOCK Use
VAR_INPUT k : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
VAR inn : Inner; o : Outer; END_VAR
inn.n := k;
o.p := ADR(inn);
IF o.p <> 0 THEN o.p^.n := o.p^.n + 1; END_IF
q := inn.n;
END_FUNCTION_BLOCK
`;

const INNER = "TYPE Inner : STRUCT t : TON; n : INT; END_STRUCT END_TYPE\n";
const outer = (type: string): string =>
  `TYPE Outer : STRUCT p : ${type}; k : INT; END_STRUCT END_TYPE\n`;

// Name and library source
const LIBRARIES: Array<[string, string]> = [
  ["pointer", outer("POINTER TO Inner") + INNER + USE],
  ["pointed-first", INNER + outer("POINTER TO Inner") + USE],
  [
    "own-block",
    outer("POINTER TO Inner") +
      INNER.replace("TON", "Own") +
      "FUNCTION_BLOCK Own VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK\n" +
      USE,
  ],
  [
    "alias",
    outer("POINTER TO Al") + "TYPE Al : Inner; END_TYPE\n" + INNER + USE,
  ],
  [
    "both-ways",
    outer("POINTER TO Inner") +
      "TYPE Inner : STRUCT b : POINTER TO Outer; u : POINTER TO Use; t : TON; n : INT; END_STRUCT END_TYPE\n" +
      USE,
  ],
  [
    "reference-and-array",
    `TYPE Outer : STRUCT p : POINTER TO Inner; r : REF_TO Inner; f : REFERENCE TO Inner;
  a : ARRAY[0..1] OF POINTER TO Inner; v : Arr; k : INT; END_STRUCT END_TYPE
TYPE Arr : ARRAY[0..1] OF Inner; END_TYPE
` +
      INNER +
      USE,
  ],
];

describe.skipIf(!hasGpp)(
  "library STRUCT pointing to a STRUCT that holds a function block",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-libptr-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it.each(LIBRARIES)("builds and runs: %s", (name, source) => {
      const lib = compileStlib([{ source, fileName: "lib.st" }], {
        name: "ptrlib",
        version: "1.0.0",
        namespace: "ptrlib",
        dependencies: BUNDLED,
      });
      expect(lib.errors).toEqual([]);
      const libraries: StlibArchive[] = [...BUNDLED, lib.archive];
      const result = compile(
        "PROGRAM Main\nVAR u : Use; v : Outer; END_VAR\nu(k := 4);\nv.k := u.q;\nEND_PROGRAM\n",
        { headerFileName: "generated.hpp", libraries },
      );
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `library_struct_pointer_${name.replace(/-/g, "_")}`,
        mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.V.K.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("5");
    });

    it("builds and runs with blocks and STRUCTs of two libraries", () => {
      const library = (
        name: string,
        source: string,
        dependencies: StlibArchive[],
      ): StlibArchive => {
        const lib = compileStlib([{ source, fileName: `${name}.st` }], {
          name,
          version: "1.0.0",
          namespace: name,
          dependencies,
        });
        expect(lib.errors).toEqual([]);
        return lib.archive;
      };
      const l1 = library(
        "l1",
        `TYPE S1 : STRUCT p : POINTER TO S2; f : POINTER TO F2; END_STRUCT END_TYPE
TYPE S2 : STRUCT t : F2; n : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK F1 VAR s : S1; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK F2 VAR u : F1; END_VAR END_FUNCTION_BLOCK
`,
        BUNDLED,
      );
      const l2 = library(
        "l2",
        `FUNCTION_BLOCK G1 VAR f : F1; s : S1; h : POINTER TO S2; END_VAR END_FUNCTION_BLOCK
TYPE T1 : STRUCT g : POINTER TO T2; a : POINTER TO S2; END_STRUCT END_TYPE
TYPE T2 : STRUCT g : G1; n : INT; END_STRUCT END_TYPE
`,
        [...BUNDLED, l1],
      );
      const result = compile(
        "PROGRAM Main\nVAR a : T1; b : T2; r : INT; END_VAR\na.g := ADR(b);\na.g^.n := 6;\nr := b.n;\nEND_PROGRAM\n",
        { headerFileName: "generated.hpp", libraries: [...BUNDLED, l1, l2] },
      );
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "library_struct_pointer_two",
        mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("6");
    });
  },
);
