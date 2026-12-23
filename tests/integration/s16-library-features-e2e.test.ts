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
      "The bounds of an ARRAY must be integer constants: 'KN' is a library constant, which carries no value here",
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

describe.skipIf(!hasGpp)(
  "library constants: namespaces, shadowing, CASE labels, enumerations — e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16g4b-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    /** A library whose C++ and ST namespaces are its name. */
    const named = (name: string, source: string): StlibArchive => {
      const lib = compileStlib([{ source, fileName: `${name}.st` }], {
        name,
        version: "1.0.0",
        namespace: name,
        dependencies: BUNDLED,
      });
      expect(lib.errors).toEqual([]);
      return loadStlibArchive(
        JSON.parse(JSON.stringify(lib.archive)) as StlibArchive,
      );
    };
    const run = (
      source: string,
      libs: StlibArchive[],
      outputs: string[],
      testName: string,
      features: string[] = [],
    ): { out: string; warnings: string[] } => {
      const result = compile(source, {
        headerFileName: "generated.hpp",
        libraries: [...BUNDLED, ...libs],
        features,
      });
      expect(result.errors).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName,
        mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${members(...outputs)} << std::endl;
    return 0;
}
`,
      });
      return { out, warnings: result.warnings.map((w) => w.message) };
    };

    it("NS.N of two libraries declaring N bounds by the library used", () => {
      const r = run(
        `TYPE R : INT (0..LA.N); END_TYPE
PROGRAM MAIN
VAR a : ARRAY[0..LA.N] OF INT; s : R := 3; UA : DINT; RN : INT; RS : INT; END_VAR
UA := UPPER_BOUND(a, 1); RN := LA.N; RS := s;
END_PROGRAM`,
        [
          named("la", "VAR_GLOBAL CONSTANT N : INT := 3; END_VAR"),
          named("lb", "VAR_GLOBAL CONSTANT N : INT := 5; END_VAR"),
        ],
        ["UA", "RN", "RS"],
        "s16g4_ns",
        ["+library_namespaces"],
      );
      expect(r.out).toBe("3 3 3");
    });

    it("a single CASE label naming a library constant runs", () => {
      const r = run(
        `PROGRAM MAIN
VAR x : INT := 9; y : INT := 4; R1 : INT; R2 : INT; END_VAR
CASE x OF N: R1 := 1; M: R1 := 2; ELSE R1 := 3; END_CASE;
CASE y OF N: R2 := 1; 4: R2 := 2; ELSE R2 := 3; END_CASE;
END_PROGRAM`,
        [
          named(
            "lk",
            "VAR_GLOBAL CONSTANT N : INT := 4; M : INT := 9; END_VAR",
          ),
        ],
        ["R1", "R2"],
        "s16g4_case",
      );
      expect(r.out).toBe("2 1");
      expect(r.warnings).toEqual([
        "CASE label 4 overlaps an earlier label; only the first that matches runs",
      ]);
    });

    it("an enumeration value naming a library constant", () => {
      const r = run(
        `TYPE E2 : INT (X0 := N, X1, X2 := N * -5); END_TYPE
PROGRAM MAIN
VAR e : E2 := X1; V : INT; W : INT; END_VAR
V := TO_INT(e); e := X2; W := TO_INT(e);
END_PROGRAM`,
        [named("le", "VAR_GLOBAL CONSTANT N : INT := -2; END_VAR")],
        ["V", "W"],
        "s16g4_enum",
      );
      expect(r.out).toBe("-1 10");
    });

    it("a value of an enumeration of the sources wins over a library constant of its name", () => {
      const r = run(
        `TYPE E : (EA, EB, EC); END_TYPE
PROGRAM MAIN
VAR a : ARRAY[0..EB] OF INT; s : INT (0..EB) := 1; U : DINT; END_VAR
U := UPPER_BOUND(a, 1);
END_PROGRAM`,
        [named("lv", "VAR_GLOBAL CONSTANT EB : INT := 7; END_VAR")],
        ["U"],
        "s16g4_enum_wins",
      );
      expect(r).toEqual({ out: "1", warnings: [] });
    });

    it("a constant of the sources hidden by a variable bounds as before, with a warning", () => {
      const r = run(
        `VAR_GLOBAL CONSTANT N : INT := 4; END_VAR
FUNCTION_BLOCK B
VAR N : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR arr : ARRAY[0..N] OF INT; END_VAR
VAR_OUTPUT u : DINT; END_VAR
u := UPPER_BOUND(arr, 1);
END_FUNCTION_BLOCK
FUNCTION F : DINT
VAR_INPUT N : INT; END_VAR
VAR arr : ARRAY[0..N] OF INT; END_VAR
F := UPPER_BOUND(arr, 1);
END_FUNCTION
PROGRAM MAIN
VAR d : D; U1 : DINT; U2 : DINT; END_VAR
d(); U1 := d.u; U2 := F(9);
END_PROGRAM`,
        [],
        ["U1", "U2"],
        "s16g4_hidden_unit",
      );
      expect(r.out).toBe("4 4");
      expect(r.warnings).toEqual([
        "'N' in the bounds of an ARRAY is a variable here, which hides the constant 'N'; the constant's value is used",
        "'N' in the bounds of an ARRAY is a variable here, which hides the constant 'N'; the constant's value is used",
      ]);
    });

    it("refuses a CASE range bound by a variable hiding a library constant", () => {
      const errors = compile(
        `PROGRAM MAIN
VAR N : INT := 4; x : INT := 3; R : INT; END_VAR
CASE x OF 1..N: R := 1; ELSE R := 3; END_CASE;
END_PROGRAM`,
        {
          libraries: [
            ...BUNDLED,
            named("lh", "VAR_GLOBAL CONSTANT N : INT := 4; END_VAR"),
          ],
        },
      ).errors.map((e) => e.message);
      expect(errors).toEqual([
        "CASE label is not a constant expression: 'N' is a variable",
      ]);
    });
  },
);
