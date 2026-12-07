// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: references item 61 left. An ARRAY OF REF_TO / REFERENCE TO a subrange
 * holds each element over `IEC_RAW`, as a scalar reference does, so its
 * elements bind the variable itself and a store through one is range-checked;
 * `r REF= q^` of such a pointer binds the variable it points at. A reference
 * to a plain alias (`TYPE MI : INT`) or to its base binds a variable of the
 * alias, which C++ holds as the raw value, through `iec_var_at`. Built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const ARRAY_SOURCE = `TYPE SRT : INT (0..100); END_TYPE
TYPE SRA : SRT; END_TYPE
TYPE RA : ARRAY[0..1] OF REF_TO SRT; END_TYPE
TYPE ST : STRUCT f : SRT; ra : ARRAY[0..1] OF REF_TO SRT; rr : ARRAY[0..1] OF REFERENCE TO SRT; END_STRUCT END_TYPE
VAR_GLOBAL gsr : SRT := 7; ga : ARRAY[0..1] OF REF_TO SRT; gb : ARRAY[0..1] OF REFERENCE TO SRT; END_VAR
FUNCTION F : INT
VAR_INPUT a : ARRAY[*] OF REF_TO SRT; END_VAR
F := a[0]^; a[1]^ := a[1]^ + 1;
END_FUNCTION
FUNCTION G : INT
VAR_INPUT r : REF_TO SRT; END_VAR
G := r^ * 2;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT ra : RA; END_VAR
VAR m : ARRAY[1..2] OF REFERENCE TO SRT; END_VAR
VAR_OUTPUT o : INT; END_VAR
m[1] REF= ra[0]^; o := m[1] + 1; m[1] := 50;
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  sr : SRT := 5; s2 : SRT := 6; sa : SRA := 3; ra : RA; i : INT := 1; fb : FB;
  pa : ARRAY[0..1] OF REFERENCE TO SRT; aa : ARRAY[0..1] OF REF_TO SRA; s : ST;
  y : INT; f1 : INT; g1 : INT; o1 : INT; v : INT := 200;
END_VAR
ra[0] := REF(sr); ra[i] := REF(s2);
y := ra[0]^ + ra[1]^;
f1 := F(ra);
g1 := G(ra[i]);
fb(ra := ra); o1 := fb.o;
pa[0] REF= s2; pa[0] := pa[0] + 10;
aa[0] := REF(sa); aa[0]^ := aa[0]^ + 1;
s.ra[0] := REF(s.f); s.ra[0]^ := 4; s.rr[1] REF= s.f; s.rr[1] := s.rr[1] + 1;
ga[1] := REF(gsr); ga[1]^ := ga[1]^ + 1; gb[0] REF= gsr; gb[0] := gb[0] + 1;
ra[i]^ := v;
END_PROGRAM
PROGRAM Low
VAR sr : SRT := 5; pa : ARRAY[0..1] OF REFERENCE TO SRT; v : INT := -1; END_VAR
pa[1] REF= sr; pa[1] := v;
END_PROGRAM`;

const ARRAY_MAIN = `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    static strucpp::Program_LOW q;
    try { p.run(); } catch (const std::exception& e) { std::cout << e.what() << "|"; }
    try { q.run(); } catch (const std::exception& e) { std::cout << e.what() << "|"; }
    std::cout << p.Y.get() << " " << p.F1.get() << " " << p.G1.get() << " " << p.O1.get()
              << " " << p.SR << " " << p.S2 << " " << p.SA << " " << p.S.F
              << " " << strucpp::GSR << " " << q.SR << std::endl;
    return 0;
}
`;

const ALIAS_SOURCE = `TYPE MI : INT; END_TYPE
TYPE MJ : MI; END_TYPE
TYPE MT : TIME; END_TYPE
TYPE ST : STRUCT f : MI; r : REFERENCE TO MI; END_STRUCT END_TYPE
TYPE SR : STRUCT r : REFERENCE TO INT; k : INT; END_STRUCT END_TYPE
VAR_GLOBAL gm : MI := 7; gr : REFERENCE TO MI; END_VAR
FUNCTION F : INT
VAR_INPUT ri : REFERENCE TO MI; END_VAR
F := ri; ri := ri + 1;
END_FUNCTION
FUNCTION G : INT
VAR_INPUT pi : REF_TO INT; END_VAR
G := pi^; pi^ := pi^ * 2;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT ri : REFERENCE TO MI; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ri + 1; ri := 50;
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  mi : MI := 5; i : INT := 6; mj : MJ := 2; m : MI := 3; s : ST; am : ARRAY[0..1] OF MI;
  ar : ARRAY[0..1] OF REF_TO MI; fb : FB; mt : MT := T#1s;
  r : REFERENCE TO MI; p : REF_TO MI; ri : REFERENCE TO INT; pi : REF_TO INT;
  rt : REFERENCE TO TIME; ri2 : REFERENCE TO MI := REF(m); sr : SR := (r := REF(mj));
  y : INT; f1 : INT; g1 : INT; o1 : INT; td : DINT;
END_VAR
r REF= mi; y := r; r := r + 1;
p := REF(mi); p^ := p^ + 10;
r REF= i; r := r + 100;
p := REF(i); p^ := p^ + 1000;
ri REF= mi; ri := ri + 1;
pi := REF(mi); pi^ := pi^ + 1;
r REF= mj; r := r + 40; sr.r := sr.r + 1;
f1 := F(ri := m); ri2 := ri2 + 100;
g1 := G(pi := REF(gm)); gr REF= gm; gr := gr + 1;
fb(ri := am[1]); o1 := fb.o;
s.f := 4; s.r REF= s.f; s.r := s.r + 1;
ar[0] := REF(am[0]); ar[0]^ := 9;
rt REF= mt; rt := rt + T#500ms; td := TIME_TO_DINT(mt);
END_PROGRAM`;

const ALIAS_MAIN = `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.Y.get() << " " << p.F1.get() << " " << p.G1.get() << " " << p.O1.get()
              << " " << p.MI_ << " " << p.I.get() << " " << p.MJ_ << " " << p.M
              << " " << p.S.F << " " << p.AM[0] << " " << p.AM[1] << " " << strucpp::GM
              << " " << p.TD.get() << std::endl;
    return 0;
}
`;

const LIBRARY = `TYPE LMI : INT; END_TYPE
FUNCTION_BLOCK LFB
VAR_INPUT ri : REFERENCE TO LMI; END_VAR
ri := ri + 100;
END_FUNCTION_BLOCK`;

const LIBRARY_PROGRAM = `PROGRAM Main
VAR lm : LMI := 5; r : REFERENCE TO LMI; ri : REFERENCE TO INT; p : REF_TO LMI; fb : LFB; END_VAR
r REF= lm; r := r + 1; ri REF= lm; ri := ri + 1; p := REF(lm); p^ := p^ + 1;
fb(ri := lm);
END_PROGRAM`;

const LIBRARY_MAIN = `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.LM << std::endl;
    return 0;
}
`;

const library = (): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "mil",
    version: "1.0.0",
    namespace: "mil",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

const errorsOf = (source: string): string[] =>
  compile(source, {}).errors.map((e) => `${e.line}:${e.column}: ${e.message}`);

describe("S20 item 70: arrays of subrange references, references to a plain alias", () => {
  it("declares each array element over IEC_RAW", () => {
    const result = compile(ARRAY_SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain(
      "using RA = Array1D<IEC_REF_TO<IEC_RAW<SRT>>, 0, 1>;",
    );
    expect(result.headerCode).toContain(
      "Array1D<IEC_REFERENCE_TO<IEC_RAW<SRT>>, 0, 1> PA;",
    );
    expect(result.headerCode).toContain(
      "Array1D<IEC_REF_TO<IEC_RAW<SRA>>, 0, 1> AA;",
    );
  });

  it("binds a variable of a plain alias through iec_var_at", () => {
    const result = compile(ALIAS_SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("IEC_REFERENCE_TO<MI> R;");
    expect(result.cppCode).toContain("R.bind(strucpp::iec_var_at(MI_));");
    expect(result.cppCode).toContain("F(ref_bind(strucpp::iec_var_at(M)))");
  });

  it("still refuses a REFERENCE TO bound to a variable of a STRING alias", () => {
    expect(
      errorsOf(`TYPE MS : STRING; END_TYPE
PROGRAM Main
VAR ms : MS; r : REFERENCE TO STRING; END_VAR
r REF= ms;
END_PROGRAM
`),
    ).toEqual([
      "4:8: binding a REFERENCE TO STRING to a variable of alias type 'MS' is not supported yet",
    ]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-refarr-"));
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

    it("reads, writes and range-checks subrange variables through array elements", () => {
      const result = compile(ARRAY_SOURCE, { headerFileName: "generated.hpp" });
      // y = 11; F reads 5, s2 7; G 14; FB binds sr: o 6, sr 50; pa[0] s2 17;
      // sa 4; s.f 4 then 5; gsr 8 then 9; 200 through ra[i]^ and -1 through pa[1] fault.
      expect(run(result, "s20_refarr_sr", ARRAY_MAIN)).toBe(
        "Value 200 outside 0..100 stored in RA in MAIN, line 35|" +
          "Value -1 outside 0..100 stored in PA in LOW, line 39|" +
          "11 5 14 6 50 17 4 5 9 5",
      );
    });

    it("reads and writes a plain alias variable through references to it and to its base", () => {
      const result = compile(ALIAS_SOURCE, { headerFileName: "generated.hpp" });
      // mi: 5, +1, +10, +1, +1 = 18; i: 6 + 100 + 1000; mj: 2 + 40 + 1;
      // m: F reads 3, writes 4, +100; gm: G reads 7, doubles, +1; am[1] by FB 50;
      // s.f 5; am[0] 9; mt 1.5 s.
      expect(run(result, "s20_refarr_alias", ALIAS_MAIN)).toBe(
        "5 3 7 1 18 1106 43 104 5 9 50 15 1500",
      );
    });

    it("binds a variable of a library's plain alias", () => {
      const result = compile(LIBRARY_PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: [library()],
      });
      // lm: 5 + 1 + 1 + 1, then LFB + 100
      expect(run(result, "s20_refarr_lib", LIBRARY_MAIN)).toBe("108");
    });
  });
});
