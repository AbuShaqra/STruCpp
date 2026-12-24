// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the stores into a library subrange that item 69 left unchecked are
 * range-checked as a local subrange's are: an element of a library STRUCT's
 * ARRAY field, and a subrange whose bounds are literal expressions (no
 * `subrangeLow` in the archive; its header still declares `_MIN` / `_MAX`).
 * An integer literal inside a library subrange's decimal header bounds needs
 * no check. Built and run.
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
TYPE LST : STRUCT
  arr : ARRAY[0..2] OF LSRT;
  m : ARRAY[0..1, 0..1] OF LSRT;
  x : ARRAY[0..1] OF LSRX;
END_STRUCT END_TYPE`;

const PROGRAM = `PROGRAM Main
VAR ls : LST; c : LSRX; l : LSRT; i : INT := 1; END_VAR
ls.arr[i] := 100; ls.m[1, 0] := 0; ls.x[0] := 10; c := 2; l := 100;
END_PROGRAM
PROGRAM Arr
VAR ls : LST; i : INT := 2; v : INT := 200; END_VAR
ls.arr[i] := v;
END_PROGRAM
PROGRAM Multi
VAR ls : LST; v : INT := -1; END_VAR
ls.m[0, 1] := v;
END_PROGRAM
PROGRAM ExprField
VAR ls : LST; v : INT := 1; END_VAR
ls.x[1] := v;
END_PROGRAM
PROGRAM Expr
VAR c : LSRX; v : INT := 11; END_VAR
c := v;
END_PROGRAM
PROGRAM Konst
VAR l : LSRT; v : INT := 101; END_VAR
l := v;
END_PROGRAM`;

const MAIN = `
#include <iostream>
template <typename P> void run(P& p) {
    try { p.run(); } catch (const std::exception& e) { std::cout << e.what() << "|"; }
}
int main() {
    static strucpp::Program_MAIN p;
    static strucpp::Program_ARR a; static strucpp::Program_MULTI m;
    static strucpp::Program_EXPRFIELD xf; static strucpp::Program_EXPR x;
    static strucpp::Program_KONST k;
    run(p); run(a); run(m); run(xf); run(x); run(k);
    std::cout << p.LS.ARR[1] << " " << p.LS.M(1, 0) << " " << p.LS.X[0] << " "
              << p.C << " " << p.L << std::endl;
    return 0;
}
`;

/** The library, round-tripped as a consumer loads it; `old` drops `subrangeLow` and the header bounds. */
const library = (old = false): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "srf",
    version: "1.0.0",
    namespace: "srf",
  });
  expect(lib.errors).toEqual([]);
  const archive = JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
  if (old) {
    for (const t of archive.manifest.types ?? []) delete t.subrangeLow;
    for (const c of archive.chunks) {
      c.header = c.header.replace(/^constexpr .*_(MIN|MAX) = .*\n/gm, "");
    }
  }
  return loadStlibArchive(archive);
};

describe("S20 item 80: stores into library subrange ARRAY fields and expression bounds", () => {
  it("checks each store, and no in-range literal against decimal bounds", () => {
    const result = compile(PROGRAM, {
      headerFileName: "generated.hpp",
      libraries: [library()],
    });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain(
      'strucpp::iec_at(LS.ARR, strucpp::iec_site{"ARR", 7}, I) = strucpp::iec_subrange_store(V, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "LS.ARR", strucpp::iec_site{"ARR", 7});',
    );
    expect(result.cppCode).toContain(
      'strucpp::iec_at(LS.X, strucpp::iec_site{"EXPRFIELD", 15}, 1) = strucpp::iec_subrange_store(V, ::strucpp::LSRX_MIN, ::strucpp::LSRX_MAX, "LS.X",',
    );
    expect(result.cppCode).toContain(
      'C = strucpp::iec_subrange_store(V, ::strucpp::LSRX_MIN, ::strucpp::LSRX_MAX, "C",',
    );
    // In range of LSRT's decimal bounds: unchecked; LSRX's are expressions: checked
    expect(result.cppCode).toContain("    L = 100;");
    expect(result.cppCode).toContain(
      'C = strucpp::iec_subrange_store(2, ::strucpp::LSRX_MIN, ::strucpp::LSRX_MAX, "C",',
    );
    expect(result.cppCode).toContain(
      'L = strucpp::iec_subrange_store(V, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "L",',
    );
  });

  it("leaves the stores unchecked when the header declares no bounds", () => {
    const result = compile(PROGRAM, { libraries: [library(true)] });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).not.toContain("_MIN");
    expect(result.cppCode).toContain("C = V;");
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-libsrf-"));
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

    it("stores in range and faults out of range as a local subrange does", () => {
      expect(run(false, "s20_libsrf_store")).toBe(
        "Value 200 outside 0..100 stored in LS.ARR in ARR, line 7|" +
          "Value -1 outside 0..100 stored in LS.M in MULTI, line 11|" +
          "Value 1 outside 2..10 stored in LS.X in EXPRFIELD, line 15|" +
          "Value 11 outside 2..10 stored in C in EXPR, line 19|" +
          "Value 101 outside 0..100 stored in L in KONST, line 23|" +
          "100 0 10 2 100",
      );
    });

    it("stores out of range unchecked from an archive with no header bounds", () => {
      expect(run(true, "s20_libsrf_old")).toBe("100 0 10 2 100");
    });
  });
});
