// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a library compiled against two libraries that declare one name. The
 * first user library's declaration is the one meant, and the archive records
 * that one; a field inherited from another library's STRUCT keeps that
 * library's types. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const FEATURES = ["struct_extends", "library_namespaces"];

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

const T_LB =
  "TYPE T : STRUCT k : INT := 5; j : INT := 6; END_STRUCT END_TYPE\n";
const T_LA =
  "TYPE T : STRUCT j : INT := 700; k : INT := 800; END_STRUCT END_TYPE\n";
const S_PTR = "TYPE S : STRUCT f : POINTER TO T; END_STRUCT END_TYPE\n";
const S_VAL = "TYPE S : STRUCT f : T; END_STRUCT END_TYPE\n";
const D = "TYPE D EXTENDS S : STRUCT m : INT := 30; END_STRUCT END_TYPE\n";
const H = "TYPE H : STRUCT hh : T; END_STRUCT END_TYPE\n";

// Name, LB, LA, LC, whether LB is loaded first, VARs, body, r
const CASES: Array<
  [string, string, string, string, boolean, string, string, number]
> = [
  [
    "a bare name is the first library's",
    T_LB + S_VAL,
    T_LA,
    "TYPE D : STRUCT f : T; END_STRUCT END_TYPE",
    true,
    "a : D; b : S;",
    "r := a.f.k + b.f.k;",
    10,
  ],
  [
    "a bare name in a FUNCTION",
    T_LB,
    T_LA,
    "FUNCTION F : INT VAR t : T; END_VAR F := t.k; END_FUNCTION",
    true,
    "t : LA.T;",
    "r := F() + t.j;",
    705,
  ],
  [
    "a FUNCTION, a block and a constant",
    `FUNCTION X : INT X := 1; END_FUNCTION
FUNCTION_BLOCK B VAR_OUTPUT q : INT := 20; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT C : INT := 300; END_VAR`,
    `FUNCTION X : INT X := 2; END_FUNCTION
FUNCTION_BLOCK B VAR_OUTPUT q : INT := 40; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT C : INT := 600; END_VAR`,
    "FUNCTION F : INT VAR b1 : B; END_VAR F := X() + b1.q + C; END_FUNCTION",
    true,
    "",
    "r := F();",
    321,
  ],
  [
    "a global read beside the first library's FUNCTION of its name",
    "VAR_GLOBAL X : INT := 7; END_VAR",
    "FUNCTION X : INT X := 1; END_FUNCTION",
    "FUNCTION F : INT F := X; END_FUNCTION",
    false,
    "",
    "r := F();",
    7,
  ],
  [
    "the address of a FUNCTION, of another library and of its own",
    "",
    "FUNCTION X : INT X := 1; END_FUNCTION",
    `FUNCTION Y : INT Y := 2; END_FUNCTION
FUNCTION F : INT VAR p, q : ULINT; END_VAR p := ADR(X); q := ADR(Y);
IF p <> 0 AND q <> 0 AND p <> q THEN F := 3; END_IF; END_FUNCTION`,
    false,
    "",
    "r := F();",
    3,
  ],
  [
    "a call of a global block with TwinCAT's parameter names",
    "VAR_GLOBAL g : INT := 1; END_VAR",
    "VAR_GLOBAL g : CTU; END_VAR",
    "FUNCTION F : INT g(CU := TRUE, RESET := FALSE, PV := 3); F := g.CV; END_FUNCTION",
    false,
    "",
    "r := F();",
    1,
  ],
  [
    "a global of an alias type bound to a reference",
    "VAR_GLOBAL g : INT := 1; END_VAR",
    "TYPE MI : INT; END_TYPE VAR_GLOBAL g : MI := 9; END_VAR",
    "FUNCTION F : INT VAR x : REFERENCE TO INT; END_VAR x REF= g; F := x; END_FUNCTION",
    false,
    "",
    "r := F();",
    9,
  ],
  [
    "a global only the second library emits under another C++ name",
    "VAR_GLOBAL Sqrt : INT := 200; Sqrt_ : INT := 3; END_VAR",
    "VAR_GLOBAL Sqrt : INT := 100; END_VAR",
    "FUNCTION F : INT F := Sqrt; END_FUNCTION",
    false,
    "",
    "r := F();",
    100,
  ],
  [
    "an inherited pointer, its library loaded second",
    T_LB + S_PTR,
    T_LA,
    D,
    false,
    "a : D; t : LB.T;",
    "a.f := ADR(t); r := a.f^.k;",
    5,
  ],
  [
    "an inherited field, its library loaded second",
    T_LB + S_VAL,
    T_LA,
    D,
    false,
    "a : D; t : LA.T;",
    "r := a.f.k + a.m + t.j;",
    735,
  ],
  [
    "an inherited field beside a bare use of its type",
    T_LB + S_VAL,
    T_LA,
    D + H,
    true,
    "a : D; h : H; t : LA.T;",
    "r := a.f.k + a.m + h.hh.j + t.j;",
    741,
  ],
  [
    "a base both libraries declare",
    T_LB + S_VAL,
    T_LA + S_VAL,
    D,
    true,
    "a : D; t : T;",
    "r := a.f.k + a.m + t.j;",
    41,
  ],
  [
    "a base both libraries declare, the other loaded first",
    T_LB + S_VAL,
    T_LA + S_VAL,
    D,
    false,
    "a : D; t : T;",
    "r := a.f.k + a.m + t.j;",
    1530,
  ],
];

describe.skipIf(!hasGpp)("a name two libraries declare, in a third", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-nameowner-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const standard = discoverStlibs("libs").filter(
    (a) => a.manifest.name === "iec-standard-fb",
  );

  it.each(CASES)(
    "%s",
    (name, lbSource, laSource, lc, lbFirst, vars, body, r) => {
      const lb = library("LB", lbSource, standard);
      const la = library("LA", laSource, standard);
      const loaded = [...standard, ...(lbFirst ? [lb, la] : [la, lb])];
      const result = compile(
        `PROGRAM Main ${vars === "" ? "" : `VAR ${vars} END_VAR`} VAR_OUTPUT r : INT; END_VAR ${body} END_PROGRAM`,
        {
          headerFileName: "generated.hpp",
          libraries: [...loaded, library("LC", lc, loaded)],
          features: FEATURES,
        },
      );
      expect(result.errors).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `owner_${name.replace(/\W/g, "_")}`,
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
      });
      expect(out.trim()).toBe(String(r));
    },
  );
});

describe("the library an archive records for a name", () => {
  const owner = (dependencies: StlibArchive[]): string | undefined =>
    library("LC", H, dependencies)
      .chunks?.find((c) => c.name === "H")
      ?.deps.find((d) => d.name === "T")?.library;
  const bundled = (): StlibArchive => {
    const archive = library("BL", T_LB);
    return { ...archive, manifest: { ...archive.manifest, isBuiltin: true } };
  };

  it("is the first user library", () => {
    const [u1, u2] = [library("U1", T_LB), library("U2", T_LA)];
    expect(owner([u1, u2])).toBe("U1");
    expect(owner([u2, u1])).toBe("U2");
  });

  it("is a user library before a bundled one, in either order", () => {
    const user = library("U1", T_LB);
    expect(owner([bundled(), user])).toBe("U1");
    expect(owner([user, bundled()])).toBe("U1");
  });

  it("is another bundled library before the date FUNCTIONs that give way", () => {
    const standard = discoverStlibs("libs").filter((a) =>
      a.manifest.name.startsWith("iec-"),
    );
    const other = library(
      "BL",
      "FUNCTION DAY_OF_WEEK : INT VAR_INPUT i : INT; END_VAR DAY_OF_WEEK := i; END_FUNCTION",
    );
    const bl = { ...other, manifest: { ...other.manifest, isBuiltin: true } };
    const use = "FUNCTION F : INT F := DAY_OF_WEEK(2); END_FUNCTION";
    for (const deps of [
      [...standard, bl],
      [bl, ...standard],
    ]) {
      const chunk = library("LC", use, deps).chunks?.find(
        (c) => c.name === "F",
      );
      expect(chunk?.deps).toEqual([{ library: "BL", name: "DAY_OF_WEEK" }]);
    }
  });

  it("is the global's for a read of a name another library's FUNCTION has", () => {
    const u1 = library("U1", "FUNCTION X : INT X := 1; END_FUNCTION");
    const use = "FUNCTION F : INT F := X; END_FUNCTION";
    const alone = compileStlib([{ source: use, fileName: "LC.st" }], {
      name: "LC",
      version: "1.0.0",
      namespace: "LC",
      dependencies: [u1],
      features: FEATURES,
    });
    expect(alone.errors.map((e) => e.message)).toEqual([
      "'X' names a function; call it with 'X(...)'",
    ]);
    const lc = library("LC", use, [
      u1,
      library("U2", "VAR_GLOBAL X : INT; END_VAR"),
    ]);
    expect(lc.chunks?.find((c) => c.name === "F")?.deps).toEqual([
      { library: "U2", name: "X" },
    ]);
  });
});
