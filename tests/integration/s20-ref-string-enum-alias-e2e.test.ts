// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: S20 item 81. A REFERENCE TO / REF_TO binds a variable of a STRING or
 * WSTRING alias, which C++ holds as the raw string, through the layout-checked
 * `iec_var_at`, and a variable of an enumeration alias, which is the
 * enumeration's IEC_ENUM_Var, as it is: by REF=, REF(), a REFERENCE TO initial
 * value, a STRUCT initializer and FUNCTION / FB / method inputs, locally, in a
 * STRUCT, an ARRAY, a global and a library's alias. Built and run, default
 * and --strict.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions } from "../../src/types.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE S10 : STRING(10); END_TYPE
TYPE S11 : S10; END_TYPE
TYPE SB : STRING; END_TYPE
TYPE WS : WSTRING; END_TYPE
TYPE TE : (A, B, C); END_TYPE
TYPE TA : TE; END_TYPE
TYPE TB : TA; END_TYPE
TYPE ST : STRUCT f : S10; e : TA; END_STRUCT END_TYPE
TYPE SR : STRUCT r : REFERENCE TO S10; e : REFERENCE TO TE; END_STRUCT END_TYPE
VAR_GLOBAL gs : S10 := 'g'; gt : TA := B; END_VAR
FUNCTION FS : INT
VAR_INPUT r : REFERENCE TO S10; END_VAR
FS := LEN(r); r := CONCAT(r, 'x');
END_FUNCTION
FUNCTION FP : INT
VAR_INPUT p : REF_TO STRING(10); END_VAR
FP := LEN(p^); p^ := 'pp';
END_FUNCTION
FUNCTION FE : INT
VAR_INPUT r : REFERENCE TO TE; END_VAR
FE := TO_INT(r); r := C;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO TA; rs : REFERENCE TO WS; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := TO_INT(r); r := A; rs := "fbw";
END_FUNCTION_BLOCK
FUNCTION_BLOCK FM
METHOD M : INT
VAR_INPUT r : REFERENCE TO STRING(10); e : REF_TO TA; END_VAR
M := LEN(r); r := 'm'; e^ := C;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  s10 : S10 := 'abc'; s11 : S11 := 'q'; sb : SB := 'bb'; ws : WS := "w"; ta : TA := B; tb : TB := C;
  st : ST; as : ARRAY[0..1] OF S10; s2 : S10 := 'z'; ta2 : TA := B; s3 : S10 := 'i';
  r1 : REFERENCE TO S10; r2 : REFERENCE TO STRING(10); r3 : REFERENCE TO STRING; r4 : REFERENCE TO WSTRING;
  r5 : REFERENCE TO TE; r6 : REFERENCE TO TA; ri : REFERENCE TO S10 := REF(s3);
  p1 : REF_TO S10; p2 : REF_TO STRING; p3 : REF_TO TA; p4 : REF_TO TE; p5 : REF_TO WS;
  sr : SR := (r := REF(s2), e := REF(ta2)); ar : ARRAY[0..1] OF REF_TO S10; ae : ARRAY[0..1] OF REFERENCE TO TA;
  fb : FB; fm : FM; n1 : INT; n2 : INT; n3 : INT; n4 : INT; o1 : INT; y : STRING; e : INT; k : INT;
END_VAR
r1 REF= s10; y := r1; r1 := CONCAT(r1, 'd');
r2 REF= s11; r2 := 'q2';
r3 REF= sb; r3 := CONCAT(r3, 'c');
r4 REF= ws; r4 := "ww";
r5 REF= ta; e := TO_INT(r5); r5 := A;
r6 REF= tb; r6 := B;
p1 := REF(s10); p1^ := CONCAT(p1^, 'e');
p2 := REF(sb); p2^ := CONCAT(p2^, '!');
p3 := REF(tb); p3^ := A;
p4 := REF(ta); p4^ := C;
p5 := REF(ws); p5^ := CONCAT(p5^, "5");
n1 := FS(r := st.f); n2 := FP(p := REF(as[1])); n3 := FE(gt);
fb(r := st.e, rs := ws); o1 := fb.o;
r1 REF= gs; r1 := 'gg';
ri := CONCAT(ri, 'j'); sr.r := CONCAT(sr.r, 'y'); k := TO_INT(sr.e);
ar[1] := REF(s3); ar[1]^ := CONCAT(s3, 'k');
ae[0] REF= ta2; ae[0] := A;
n4 := fm.M(s2, REF(ta2));
END_PROGRAM`;

const MAIN = `
#include <iostream>
template<typename V> int en(const V& v) { return static_cast<int>(static_cast<strucpp::TE>(v)); }
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.Y.c_str() << "|" << p.S10_.c_str() << "|" << p.S11_.c_str() << "|" << p.SB_.c_str()
              << "|" << p.WS_.length() << "|" << en(p.TA_.get()) << "|" << en(p.TB_.get())
              << "|" << p.ST_.F.c_str() << "|" << en(p.ST_.E) << "|" << p.AS[1].c_str()
              << "|" << strucpp::GS.c_str() << "|" << en(strucpp::GT_.get())
              << "|" << p.S3.c_str() << "|" << p.S2.c_str() << "|" << en(p.TA2.get())
              << "|" << p.N1.get() << " " << p.N2.get() << " " << p.N3.get() << " " << p.N4.get()
              << " " << p.O1.get() << " " << p.E.get() << " " << p.K.get() << std::endl;
    return 0;
}
`;

const LIBRARY = `TYPE LS : STRING(8); END_TYPE
TYPE LE : (X, Y, Z); END_TYPE
TYPE LA : LE; END_TYPE
FUNCTION_BLOCK LFB
VAR_INPUT rs : REFERENCE TO LS; re : REFERENCE TO LA; END_VAR
rs := CONCAT(rs, 'L'); re := Z;
END_FUNCTION_BLOCK`;

const LIBRARY_PROGRAM = `PROGRAM Main
VAR ls : LS := 'a'; la : LA := Y; r : REFERENCE TO LS; rs : REFERENCE TO STRING(8); re : REFERENCE TO LE; p : REF_TO LA; fb : LFB; END_VAR
r REF= ls; r := CONCAT(r, 'b'); rs REF= ls; rs := CONCAT(rs, 'c');
re REF= la; re := X; p := REF(la); p^ := Y;
fb(rs := ls, re := la);
END_PROGRAM`;

const LIBRARY_MAIN = `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.LS_.c_str() << "|" << static_cast<int>(static_cast<strucpp::LE__L>(p.LA_.get())) << std::endl;
    return 0;
}
`;

const library = (): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "sel",
    version: "1.0.0",
    namespace: "sel",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

const MODES: [string, CompileOptions][] = [
  ["default", {}],
  ["--strict", { strict: true }],
];

describe("S20 item 81: references to a STRING or enumeration alias", () => {
  it("binds a string alias through iec_var_at, an enumeration alias as it is", () => {
    const result = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("S10 S10_;");
    expect(result.headerCode).toContain("IEC_TA TA_;");
    expect(result.cppCode).toContain("R1.bind(strucpp::iec_var_at(S10_));");
    expect(result.cppCode).toContain("R4.bind(strucpp::iec_var_at(WS_));");
    expect(result.cppCode).toContain("R5.bind(TA_);");
    expect(result.cppCode).toContain("P1 = strucpp::REF(strucpp::iec_var_at(S10_));");
    expect(result.cppCode).toContain(
      "N1 = FS(ref_bind(strucpp::iec_var_at(ST_.F)));",
    );
    expect(result.cppCode).toContain("FB_.R = ref_bind(ST_.E);");
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-refstr-"));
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

    it.each(MODES)(
      "reads and writes string and enumeration alias variables through references (%s)",
      (mode, options) => {
        const result = compile(SOURCE, {
          ...options,
          headerFileName: "generated.hpp",
        });
        // y 'abc'; s10 + d + e; s11 'q2'; sb + c + !; ws "ww" + "5", then FB "fbw";
        // ta B, read 1, A, C; tb C, B, A; st.f '' then FS 'x'; st.e A, FB A;
        // as[1] 'pp'; gs 'gg'; gt B, FE reads 1, C; s3 'ij' then 'ijk';
        // s2 'zy', M reads 2, 'm'; ta2 B, read 1, A, M C.
        expect(
          run(result, `s20_refstr_${mode === "default" ? "d" : "s"}`, MAIN),
        ).toBe("abc|abcde|q2|bbc!|3|2|0|x|0|pp|gg|2|ijk|m|2|0 0 1 2 0 1 1");
      },
    );

    it("binds variables of a library's string and enumeration aliases", () => {
      const result = compile(LIBRARY_PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: [library()],
      });
      // ls: 'a' + b + c, then LFB + L; la: Y, X, Y, then LFB Z
      expect(run(result, "s20_refstr_lib", LIBRARY_MAIN)).toBe("abcL|2");
    });
  });
});
