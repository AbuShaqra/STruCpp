// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the subrange references item 54 left. A REF_TO a subrange points at
 * the variable itself (`IEC_REF_TO<IEC_RAW<SRT>>`), as a POINTER TO one does;
 * a REFERENCE TO an alias of a subrange binds as the subrange does; a library
 * subrange (one its archive records a lower bound for) is held raw by a
 * program's references and by a library block's own. A store through each is
 * checked against the range as a direct store into the variable is. Built
 * and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const REF_TO_SOURCE = `TYPE SRT : INT (0..100); END_TYPE
TYPE ST : STRUCT f : SRT; rf : REF_TO SRT; END_STRUCT END_TYPE
TYPE RS : REF_TO SRT; END_TYPE
VAR_GLOBAL gsr : SRT := 7; gr : REF_TO SRT; END_VAR
FUNCTION F : INT
VAR_INPUT ri : REF_TO SRT; END_VAR
F := ri^; ri^ := ri^ + 1;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT ri : REF_TO SRT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ri^ + 1; ri^ := 50;
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  sr : SRT := 5; arr : ARRAY[0..2] OF SRT; s : ST; fb : FB; a : RS;
  rr : REF_TO REF_TO SRT; r : REF_TO SRT; y : INT; f1 : INT; o1 : INT;
  n : BOOL; v : INT := 200; p : POINTER TO SRT;
END_VAR
n := r = NULL;
r := REF(sr); rr := REF(r); y := rr^^; rr^^ := 9;
f1 := F(ri := REF(sr));
fb(ri := REF(sr)); o1 := fb.o;
a := REF(arr[1]); a^ := 3; s.rf := REF(s.f); s.rf^ := 4;
gr := REF(gsr); gr^ := gr^ + 1;
p := ADR(sr); y := y + p^;
s.rf^ := v;
END_PROGRAM
PROGRAM Ptr
VAR sr : SRT := 5; p : POINTER TO SRT; v : INT := -1; END_VAR
p := ADR(sr); p^ := p^ + 1;
p^ := v;
END_PROGRAM`;

const REF_TO_MAIN = `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    static strucpp::Program_PTR q;
    try { p.run(); } catch (const std::exception& e) { std::cout << e.what() << "|"; }
    try { q.run(); } catch (const std::exception& e) { std::cout << e.what() << "|"; }
    std::cout << p.Y.get() << " " << p.F1.get() << " " << p.O1.get() << " " << p.N.get()
              << " " << p.SR << " " << p.ARR[1] << " " << p.S.F << " " << strucpp::GSR
              << " " << q.SR << std::endl;
    return 0;
}
`;

const ALIAS_SOURCE = `TYPE SRT : INT (0..100); END_TYPE
TYPE SRA : SRT; END_TYPE
TYPE SRB : SRA; END_TYPE
FUNCTION F : INT
VAR_INPUT ri : REFERENCE TO SRA; END_VAR
F := ri; ri := ri + 1;
END_FUNCTION
PROGRAM Main
VAR
  sa : SRA := 5; sb : SRB := 6; r : REFERENCE TO SRA; r2 : REFERENCE TO SRT;
  r3 : REFERENCE TO SRB; q : REF_TO SRA; y : INT; f1 : INT; v : INT := 200;
END_VAR
r REF= sa; r2 REF= sa; r3 REF= sa;
y := r + r2 + r3; r := 7; r2 := r2 + 1; r3 := r3 + 1;
f1 := F(ri := sb);
q := REF(sb); q^ := q^ + 10;
r3 := v;
END_PROGRAM`;

const ALIAS_MAIN = `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    try { p.run(); } catch (const std::exception& e) { std::cout << e.what() << "|"; }
    std::cout << p.Y.get() << " " << p.F1.get() << " " << p.SA << " " << p.SB << std::endl;
    return 0;
}
`;

const LIBRARY = `TYPE LSRT : INT (0..100); END_TYPE
TYPE LSRA : LSRT; END_TYPE
FUNCTION_BLOCK LFB
VAR_INPUT ri : REFERENCE TO LSRT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ri + 1; ri := 50;
END_FUNCTION_BLOCK
FUNCTION_BLOCK LFB2
VAR_INPUT ri : REFERENCE TO LSRT; END_VAR
ri := ri + 100;
END_FUNCTION_BLOCK`;

const LIBRARY_PROGRAM = `TYPE PA : LSRT; END_TYPE
PROGRAM Main
VAR
  sr : LSRT := 5; sa : LSRA := 6; pa : PA := 7; r : REFERENCE TO LSRT;
  ra : REFERENCE TO LSRA; rp : REFERENCE TO PA; q : REF_TO LSRT;
  fb : LFB; fb2 : LFB2; y : INT; o1 : INT;
END_VAR
r REF= sr; y := r + 1; r := 9;
ra REF= sa; ra := ra + 1; rp REF= pa; rp := rp + 1;
q := REF(sa); q^ := q^ + 1;
fb(ri := sr); o1 := fb.o;
fb2(ri := sr);
END_PROGRAM`;

const LIBRARY_MAIN = `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    try { p.run(); } catch (const std::exception& e) { std::cout << e.what() << "|"; }
    std::cout << p.Y.get() << " " << p.O1.get() << " " << p.SR << " " << p.SA
              << " " << p.PA_ << std::endl;
    return 0;
}
`;

const library = (): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "srl",
    version: "1.0.0",
    namespace: "srl",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

const errorsOf = (source: string, libraries: StlibArchive[] = []): string[] =>
  compile(source, { libraries }).errors.map(
    (e) => `${e.line}:${e.column}: ${e.message}`,
  );

describe("S20 item 61: subrange references item 54 left", () => {
  it("declares a REF_TO a subrange over IEC_RAW and checks a store through it", () => {
    const result = compile(REF_TO_SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("IEC_REF_TO<IEC_RAW<SRT>> R;");
    expect(result.headerCode).toContain("using RS = IEC_REF_TO<IEC_RAW<SRT>>;");
    // REF() into a REF_TO alias is a pointer store, not a subrange store
    expect(result.cppCode).toContain("A = REF(");
    expect(result.cppCode).toContain(
      '(*strucpp::iec_deref(S.RF, strucpp::iec_site{"MAIN", 27})) = strucpp::iec_subrange_store(V, ::strucpp::SRT_MIN, ::strucpp::SRT_MAX,',
    );
  });

  it("still refuses a REFERENCE TO an alias that is not a subrange's", () => {
    expect(
      errorsOf(`TYPE MS : STRING; END_TYPE
PROGRAM Main
VAR ms : MS; rm : REFERENCE TO MS; END_VAR
rm REF= ms;
END_PROGRAM
`),
    ).toEqual([
      "4:9: binding a REFERENCE TO MS to a variable of alias type 'MS' is not supported yet",
    ]);
    expect(
      errorsOf(`TYPE SRT : INT (0..100); END_TYPE
TYPE SRA : SRT; END_TYPE
PROGRAM Main
VAR sa : SRA; ri : REFERENCE TO INT; END_VAR
ri REF= sa;
END_PROGRAM
`),
    ).toEqual([
      "5:9: REFERENCE TO INT cannot refer to a SRA variable: writes through the reference would not be checked against the subrange",
    ]);
  });

  it("still refuses a REFERENCE TO the base type bound to a library subrange variable", () => {
    expect(
      errorsOf(
        `PROGRAM Main
VAR s : LSRT; ri : REFERENCE TO INT; END_VAR
ri REF= s;
END_PROGRAM
`,
        [library()],
      ),
    ).toEqual([
      "3:9: binding a REFERENCE TO INT to a variable of alias type 'LSRT' is not supported yet",
    ]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-srrest-"));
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

    it("reads and writes a subrange variable through REF_TO and POINTER TO", () => {
      const result = compile(REF_TO_SOURCE, {
        headerFileName: "generated.hpp",
      });
      // y = 5, rr^^ := 9; F reads 9, writes 10; FB reads 10, writes 50;
      // y + p^ = 55; 200 through s.rf^ and -1 through p^ fault.
      expect(run(result, "s20_srrest_refto", REF_TO_MAIN)).toBe(
        "Value 200 outside 0..100 stored in S.RF in MAIN, line 27|" +
          "Value -1 outside 0..100 stored in P in PTR, line 32|" +
          "55 9 11 1 50 3 4 8 6",
      );
    });

    it("binds a REFERENCE TO an alias of a subrange to the variable itself", () => {
      const result = compile(ALIAS_SOURCE, { headerFileName: "generated.hpp" });
      expect(result.headerCode).toContain("IEC_REFERENCE_TO<IEC_RAW<SRA>> R;");
      // y = 15; sa ends 9; F reads 6, writes 7; q^ adds 10; 200 faults.
      expect(run(result, "s20_srrest_alias", ALIAS_MAIN)).toBe(
        "Value 200 outside 0..100 stored in R3 in MAIN, line 17|15 6 9 17",
      );
    });

    it("binds a library subrange in place, from the program and in the library block", () => {
      const result = compile(LIBRARY_PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: [library()],
      });
      expect(result.headerCode).toContain("IEC_REFERENCE_TO<IEC_RAW<LSRT>> R;");
      expect(result.headerCode).toContain("IEC_REF_TO<IEC_RAW<LSRT>> Q;");
      // y = 6, r := 9; sa, pa + 1 and q^ + 1; LFB reads 9, writes 50;
      // LFB2's 150 faults in the library block.
      expect(run(result, "s20_srrest_lib", LIBRARY_MAIN)).toBe(
        "Value 150 outside 0..100 stored in RI in LFB2, line 10|6 10 50 8 8",
      );
    });
  });
});
