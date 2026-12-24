// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a program's store into a library subrange variable is range-checked
 * as a store into its own subrange is: directly (a variable, an alias, a
 * library FB's member, a library global, a library STRUCT's field, an array
 * element) and through a REFERENCE TO or REF_TO. The check uses the
 * `_MIN` / `_MAX` constants the archive's header declares; an archive with
 * no `subrangeLow` and no header bounds (older) stays unchecked. Built and run.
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
TYPE LSRA : LSRT; END_TYPE
TYPE LST : STRUCT f : LSRT; END_STRUCT END_TYPE
VAR_GLOBAL lg : LSRT; END_VAR
FUNCTION_BLOCK LFB
VAR_INPUT i : LSRT; END_VAR
VAR m : LSRT; END_VAR
m := i;
END_FUNCTION_BLOCK`;

const PROGRAM = `TYPE PSR : LSRA; END_TYPE
TYPE SRT : INT (0..100); END_TYPE
PROGRAM Main
VAR
  l : LSRT; ps : PSR; st : LST; fb : LFB; arr : ARRAY[0..1] OF LSRT;
  r : REFERENCE TO LSRT; q : REF_TO LSRT;
END_VAR
l := 50; ps := 60; st.f := 70; fb.i := 80; lg := 90; arr[1] := 100;
r REF= l; r := r + 1; q := REF(ps); q^ := q^ + 1;
END_PROGRAM
PROGRAM Direct
VAR l : LSRT; v : INT := 200; END_VAR
l := v;
END_PROGRAM
PROGRAM Member
VAR fb : LFB; v : INT := 101; END_VAR
fb.i := v;
END_PROGRAM
PROGRAM Glob
VAR v : INT := -1; END_VAR
lg := v;
END_PROGRAM
PROGRAM Field
VAR st : LST; v : INT := 300; END_VAR
st.f := v;
END_PROGRAM
PROGRAM ByRef
VAR l : LSRT; r : REFERENCE TO LSRT; v : INT := 150; END_VAR
r REF= l; r := v;
END_PROGRAM
PROGRAM ByRefTo
VAR ps : PSR; q : REF_TO LSRT; v : INT := 160; END_VAR
q := REF(ps); q^ := v;
END_PROGRAM
PROGRAM Konst
VAR ps : PSR; v : INT := -5; END_VAR
ps := v;
END_PROGRAM
PROGRAM Local
VAR s : SRT; v : INT := 200; END_VAR
s := v;
END_PROGRAM`;

const MAIN = `
#include <iostream>
template <typename P> void run(P& p) {
    try { p.run(); } catch (const std::exception& e) { std::cout << e.what() << "|"; }
}
int main() {
    static strucpp::Program_MAIN p;
    static strucpp::Program_DIRECT d; static strucpp::Program_MEMBER m;
    static strucpp::Program_GLOB g; static strucpp::Program_FIELD f;
    static strucpp::Program_BYREF r; static strucpp::Program_BYREFTO q;
    static strucpp::Program_KONST c; static strucpp::Program_LOCAL l;
    run(p); run(d); run(m); run(g); run(f); run(r); run(q); run(c); run(l);
    std::cout << p.L << " " << p.PS << " " << p.ST.F << " " << strucpp::LG
              << " " << p.ARR[1] << std::endl;
    return 0;
}
`;

/** The library, round-tripped as a consumer loads it; `strip` drops `subrangeLow` and the header bounds (an older archive). */
const library = (strip = false): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "srs",
    version: "1.0.0",
    namespace: "srs",
  });
  expect(lib.errors).toEqual([]);
  const archive = JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
  if (strip) {
    for (const t of archive.manifest.types ?? []) delete t.subrangeLow;
    for (const c of archive.chunks) {
      c.header = c.header.replace(/^constexpr .*_(MIN|MAX) = .*\n/gm, "");
    }
  }
  return loadStlibArchive(archive);
};

const OLD_PROGRAM = `PROGRAM Main
VAR l : LSRT; v : INT := 200; END_VAR
l := v;
END_PROGRAM`;

describe("S20 item 69: a program's store into a library subrange variable", () => {
  it("checks each store against the library type's bounds", () => {
    const result = compile(PROGRAM, {
      headerFileName: "generated.hpp",
      libraries: [library()],
    });
    expect(result.errors).toEqual([]);
    const check = (target: string, pou: string, line: number): string =>
      `${target} = strucpp::iec_subrange_store(V, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "${target}", strucpp::iec_site{"${pou}", ${line}});`;
    expect(result.cppCode).toContain(check("L", "DIRECT", 13));
    expect(result.cppCode).toContain(check("FB.I", "MEMBER", 17));
    expect(result.cppCode).toContain(check("LG", "GLOB", 21));
    expect(result.cppCode).toContain(check("ST.F", "FIELD", 25));
    expect(result.cppCode).toContain(
      'strucpp::iec_ref(R, "r", strucpp::iec_site{"BYREF", 29}) = strucpp::iec_subrange_store(V, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "R",',
    );
    expect(result.cppCode).toContain(
      '(*strucpp::iec_deref(Q, strucpp::iec_site{"BYREFTO", 33})) = strucpp::iec_subrange_store(V, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "Q",',
    );
  });

  it("leaves a store unchecked when the archive records no bounds", () => {
    const result = compile(OLD_PROGRAM, { libraries: [library(true)] });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("L = V;");
    expect(result.cppCode).not.toContain("LSRT_MIN");
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-libsr-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const run = (
      result: ReturnType<typeof compile>,
      testName: string,
      mainCode: string,
    ): string => {
      expect(result.errors).toEqual([]);
      return compileAndRunStandalone({
        tempDir: fs.mkdtempSync(path.join(tempDir, `${testName}-`)),
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName,
        mainCode,
      });
    };

    it("stores in range and faults out of range as a local subrange does", () => {
      const result = compile(PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: [library()],
      });
      expect(run(result, "s20_libsr_store", MAIN)).toBe(
        "Value 200 outside 0..100 stored in L in DIRECT, line 13|" +
          "Value 101 outside 0..100 stored in FB.I in MEMBER, line 17|" +
          "Value -1 outside 0..100 stored in LG in GLOB, line 21|" +
          "Value 300 outside 0..100 stored in ST.F in FIELD, line 25|" +
          "Value 150 outside 0..100 stored in R in BYREF, line 29|" +
          "Value 160 outside 0..100 stored in Q in BYREFTO, line 33|" +
          "Value -5 outside 0..100 stored in PS in KONST, line 37|" +
          "Value 200 outside 0..100 stored in S in LOCAL, line 41|" +
          "51 61 70 90 100",
      );
    });

    it("stores out of range unchecked from an archive with no bounds", () => {
      const result = compile(OLD_PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: [library(true)],
      });
      expect(
        run(
          result,
          "s20_libsr_old",
          `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.L << std::endl;
    return 0;
}
`,
        ),
      ).toBe("200");
    });
  });
});
