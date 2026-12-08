// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a variable of a subrange whose low bound is an expression of literals
 * (`INT(1 + 1..2 * 5)`) starts at that bound, not 0: a library one (its
 * archive now records `subrangeLow`; an older archive's header `_MIN` gives
 * it) and a local one, as a scalar, ARRAY element, STRUCT field, FB member
 * and global. A store into an element of a library ARRAY TYPE of a
 * subrange (`x : LARR; x[i] := v`) is range-checked. Built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBRARY = `TYPE LSRT : INT (0..100); END_TYPE
TYPE LSRX : INT (1 + 1..2 * 5); END_TYPE
TYPE LARR : ARRAY[1..3] OF LSRT; END_TYPE
TYPE LARX : ARRAY[1..3] OF LSRX; END_TYPE
TYPE LM : ARRAY[1..2, 1..2] OF LSRX; END_TYPE
TYPE LST : STRUCT f : LSRX; a : ARRAY[0..1] OF LSRX; r : LARR; END_STRUCT END_TYPE
FUNCTION_BLOCK LFB VAR_OUTPUT o : LSRX; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL lg : LSRX; END_VAR`;

const PROGRAM = `TYPE SRX : INT (1 + 1..2 * 5); END_TYPE
TYPE CST : STRUCT f : SRX; g : LSRX; END_STRUCT END_TYPE
TYPE MYA : LARR; END_TYPE
VAR_GLOBAL gx : SRX; gl : LSRX; END_VAR
PROGRAM Main
VAR
  c : LSRX; ac : ARRAY[0..1] OF LSRX; s : LST; fb : LFB; xx : LARX; m : LM;
  w : INT; lc : SRX; cs : CST; lac : ARRAY[0..1] OF SRX;
  x : LARR; my : MYA; v : INT := 7; i : INT := 1;
END_VAR
w := lg; x[i] := 100; my[3] := v; xx[2] := v; m[1, 2] := 10; s.r[2] := 0;
END_PROGRAM
PROGRAM Arr
VAR x : LARR; i : INT := 2; v : INT := 101; END_VAR
x[i] := v;
END_PROGRAM
PROGRAM Alias
VAR my : MYA; v : INT := -1; END_VAR
my[1] := v;
END_PROGRAM
PROGRAM Multi
VAR m : LM; v : INT := 11; END_VAR
m[2, 1] := v;
END_PROGRAM
PROGRAM Field
VAR s : LST; v : INT := 200; END_VAR
s.r[3] := v;
END_PROGRAM`;

const MAIN = `
#include <iostream>
template <typename P> void run(P& p) {
    try { p.run(); } catch (const std::exception& e) { std::cout << e.what() << "|"; }
}
int main() {
    static strucpp::Program_MAIN p;
    static strucpp::Program_ARR a; static strucpp::Program_ALIAS al;
    static strucpp::Program_MULTI m; static strucpp::Program_FIELD f;
    std::cout << p.C << " " << p.AC[1] << " " << p.S.F << " " << p.S.A[0] << " "
              << p.FB.O << " " << strucpp::LG << " " << p.XX[3] << " " << p.M(2, 2) << " "
              << p.LC << " " << p.CS.F << " "
              << p.CS.G << " " << p.LAC[0] << " " << strucpp::GX << " " << strucpp::GL << "|";
    run(p); run(a); run(al); run(m); run(f);
    std::cout << p.X[1] << " " << p.MY[3] << " " << p.XX[2] << " " << p.M(1, 2) << std::endl;
    return 0;
}
`;

/** The library, round-tripped as a consumer loads it; `old` drops `subrangeLow` as an older archive. */
const library = (old = false): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "sri",
    version: "1.0.0",
    namespace: "sri",
  });
  expect(lib.errors).toEqual([]);
  const archive = JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
  if (old) {
    for (const t of archive.manifest.types ?? []) delete t.subrangeLow;
  }
  return loadStlibArchive(archive);
};

describe("S20 item 87: expression-bounded subranges start at their low bound; library ARRAY TYPE stores checked", () => {
  it("records the folded low bound in the archive", () => {
    const types = library().manifest.types ?? [];
    const low = (name: string): string | undefined =>
      types.find((t) => t.name === name)?.subrangeLow;
    expect(low("LSRX")).toBe("2");
    expect(low("LSRT")).toBe("0");
  });

  it("starts each variable at its low bound and checks the ARRAY TYPE's element stores", () => {
    for (const old of [false, true]) {
      const result = compile(PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: [library(old)],
      });
      expect(result.errors).toEqual([]);
      expect(result.headerCode).toContain("LSRX C{2};");
      expect(result.headerCode).toContain("SRX LC{2};");
      expect(result.headerCode).toContain("inline LSRX GL = 2;");
      expect(result.headerCode).toContain("inline SRX GX = 2;");
      expect(result.cppCode).toContain("AC({strucpp::iec_fill(2)})");
      expect(result.cppCode).toContain(
        'strucpp::iec_at(X, strucpp::iec_site{"ARR", 15}, I) = strucpp::iec_subrange_store(V, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "X", strucpp::iec_site{"ARR", 15});',
      );
    }
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-libsri-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const run = (old: boolean, testName: string): string => {
      const result = compile(PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: [library(old)],
      });
      expect(result.errors).toEqual([]);
      return compileAndRunStandalone({
        tempDir: fs.mkdtempSync(path.join(tempDir, `${testName}-`)),
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName,
        mainCode: MAIN,
      });
    };

    const expected =
      "2 2 2 2 2 2 2 2 2 2 2 2 2 2|" +
      "Value 101 outside 0..100 stored in X in ARR, line 15|" +
      "Value -1 outside 0..100 stored in MY in ALIAS, line 19|" +
      "Value 11 outside 2..10 stored in M in MULTI, line 23|" +
      "Value 200 outside 0..100 stored in S.R in FIELD, line 27|" +
      "100 7 7 10";

    it("starts at the low bound, stores in range and faults out of range", () => {
      expect(run(false, "s20_libsri_new")).toBe(expected);
    });

    it("does the same from an archive with no subrangeLow", () => {
      expect(run(true, "s20_libsri_old")).toBe(expected);
    });
  });
});
