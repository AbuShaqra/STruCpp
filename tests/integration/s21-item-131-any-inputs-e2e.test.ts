// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: item 131 ANY descriptors for structs, unions, arrays, enums, FBs,
 * interfaces, pointers, references, VAR_IN_OUT, ARRAY[*], BITs and
 * subranges, and values passed to ANY inputs from a test file. Built with
 * g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const SOURCE = `
TYPE E : (A, B); END_TYPE
TYPE E2 : (C, D) DINT; END_TYPE
TYPE SB : STRUCT x : INT; y : BIT; z : INT; END_STRUCT END_TYPE
TYPE STB : STRUCT f : BIT; g : BIT; h : INT; END_STRUCT END_TYPE
TYPE ASB : SB; END_TYPE
TYPE U1 : UNION a : INT; b : DWORD; END_UNION END_TYPE
TYPE AA : ARRAY[0..2] OF INT; END_TYPE
TYPE A2 : ARRAY[0..1, 0..2] OF INT; END_TYPE
TYPE ASBS : ARRAY[0..1] OF SB; END_TYPE
TYPE AI : INT; END_TYPE
TYPE SR : INT(0..10); END_TYPE
TYPE RI : REFERENCE TO INT; END_TYPE
TYPE PI : POINTER TO INT; END_TYPE
TYPE RR : REF_TO INT; END_TYPE
INTERFACE I_S
METHOD Size : DINT
VAR_INPUT a : ANY; END_VAR
END_METHOD
END_INTERFACE
FUNCTION F_TC : DINT
VAR_INPUT v : ANY; END_VAR
F_TC := DINT_TO_DINT(TO_DINT(v.typeclass)) * 1000 + v.diSize;
END_FUNCTION
FUNCTION F_Int : DINT
VAR_INPUT v : ANY_INT; END_VAR
F_Int := F_TC(v);
END_FUNCTION
FUNCTION F_Bit : DINT
VAR_INPUT v : ANY_BIT; END_VAR
F_Bit := F_TC(v);
END_FUNCTION
FUNCTION F_ByteAt : INT
VAR_INPUT v : ANY; off : INT; END_VAR
VAR p : POINTER TO BYTE; END_VAR
p := v.pvalue;
p := p + off;
F_ByteAt := BYTE_TO_INT(p^);
END_FUNCTION
FUNCTION F_SetViaPtr : DINT
VAR_INPUT v : ANY; x : INT; END_VAR
VAR p : POINTER TO INT; END_VAR
p := v.pvalue;
p^ := x;
F_SetViaPtr := x;
END_FUNCTION
FUNCTION F_SetSB : DINT
VAR_INPUT v : ANY; x : INT; END_VAR
VAR p : POINTER TO SB; END_VAR
p := v.pvalue;
p^.x := x;
F_SetSB := x;
END_FUNCTION
FUNCTION F_TCRefIo : DINT
VAR_IN_OUT io : REF_TO INT; END_VAR
F_TCRefIo := F_TC(io);
END_FUNCTION
FUNCTION F_IO : DINT
VAR_IN_OUT io : INT; st : SB; arr : ARRAY[*] OF INT; END_VAR
F_SetViaPtr(io, 55);
F_IO := F_TC(io) + F_TC(st) + F_TC(arr);
END_FUNCTION
FUNCTION_BLOCK FB IMPLEMENTS I_S
VAR_INPUT v : ANY; END_VAR
VAR_OUTPUT o : DINT; sz : DINT; ios : DINT; END_VAR
VAR_IN_OUT io : INT; st : SB; arr : ARRAY[*] OF INT; END_VAR
METHOD Size : DINT
VAR_INPUT a : ANY; END_VAR
Size := a.diSize;
END_METHOD
o := Size(a := THIS^);
sz := F_TC(THIS^);
ios := F_TC(io) + F_TC(st) + F_TC(arr);
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  en : E; e2 : E2; s : SB; sb : STB; sa : ASB; u : U1;
  arr : ARRAY[0..1] OF INT; a2 : A2; aas : ASBS; aa : AA;
  ai : AI; i : INT; sr : SR; ri : REFERENCE TO INT; ria : RI;
  p : POINTER TO INT; pia : PI; rto : REF_TO INT; rtoa : RR;
  pv : PVOID; xw : __XWORD; w : WORD := 16#A500; byv : BYTE := 16#5A;
  fb : FB; it : I_S; k : DINT;
  v : ARRAY[0..49] OF DINT;
END_VAR
ri REF= i; ria REF= i; p := ADR(i); pia := ADR(i); rto := REF(i); rtoa := REF(i);
sb.f := TRUE; sb.g := TRUE;
v[0] := F_TC(en); v[1] := F_TC(e2); v[2] := F_TC(s); v[3] := F_TC(sa);
v[4] := F_TC(u); v[5] := F_TC(arr); v[6] := F_TC(aa); v[7] := F_TC(ai);
v[8] := F_TC(i); v[9] := F_TC(sr); v[10] := F_TC(ri); v[11] := F_TC(ria);
v[12] := F_TC(rto); v[13] := F_TC(rtoa); v[14] := F_TC(p); v[15] := F_TC(pia);
v[16] := F_TC(pv); v[17] := F_TC(xw); v[18] := F_TC(w.3); v[19] := F_TC(w.10);
v[20] := F_TC(s.y); v[21] := F_TC(sb.f); v[22] := F_TC(fb); v[23] := F_TC(it);
v[24] := F_TC(arr[1]); v[25] := F_TC(s.x); v[26] := F_TC(p^); v[27] := F_TC(rto^);
v[28] := F_TC(a2); v[29] := F_TC(aas); v[30] := F_TC(sb.h);
v[31] := F_Int(en); v[32] := F_Int(byv); v[33] := F_Int(w); v[34] := F_Bit(w.10);
v[35] := F_ByteAt(w.10, 0);
v[36] := F_ByteAt(sb.f, 0);
F_SetSB(s, 77);
v[37] := s.x;
F_SetViaPtr(i, 123);
v[38] := i;
F_SetViaPtr(ri, 66);
v[39] := i;
v[40] := F_IO(i, s, arr);
v[41] := i;
fb(io := i, st := s, arr := arr);
v[42] := fb.o; v[43] := fb.sz; v[44] := fb.ios;
it := fb;
v[45] := fb.Size(s);
v[46] := F_TC((rto));
v[47] := F_ByteAt((w.10), 0);
v[48] := F_TC((s.y));
v[49] := F_TCRefIo(rto);
END_PROGRAM
`;

const MAIN = `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    for (int i = 0; i < 50; i++) {
        std::cout << p.V[i].get() << (i + 1 == 50 ? "" : ",");
    }
    std::cout << std::endl;
    return 0;
}
`;

describe.skipIf(!hasGpp)("S21 item 131: ANY descriptors, built and run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-131-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("describes each measured variable and writes through its address", () => {
    const result = compile(SOURCE, {
      headerFileName: "generated.hpp",
      features: [
        "bit_type",
        "union",
        "reference_to",
        "ref_assign",
        "pointer_to",
        "platform_types",
        "self_caret",
        "postfix_enum_base",
      ],
    });
    expect(result.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "s21_131_descriptors",
      mainCode: MAIN,
    });
    console.log(`ANY descriptors (item 131): ${stdout}`);
    expect(stdout.split(",").map(Number)).toEqual([
      25002, 25004, 28006, 28006, 28004, 26004, 26006, 7002, 7002, 24002, 23002,
      23002, 23002, 23002, 22008, 22008, 5008, 5008, 1001, 1001, 1001, 1001,
      28096, 28008, 7002, 7002, 7002, 7002, 26012, 26012, 7002, 25002, 2001,
      3002, 1001, 165, 3, 77, 123, 66, 68016, 55, 96, 28096, 68016, 6, 23002,
      165, 1001, 23002,
    ]);
  });

  it("passes test-file variables to ANY inputs and stores", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `
TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION F_Any : DINT
VAR_INPUT v : ANY; END_VAR
F_Any := DINT_TO_DINT(TO_DINT(v.typeclass)) * 1000 + v.diSize;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT v : ANY; END_VAR
VAR_OUTPUT o : DINT; END_VAR
METHOD M : DINT
VAR_INPUT a : ANY; END_VAR
M := a.diSize;
END_METHOD
o := F_Any(v);
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; s : ST; i : INT; o : DINT; END_VAR
o := F_Any(s);
f(v := i);
o := f.o;
END_PROGRAM
`,
      testST: `SETUP
VAR ss : ST; END_VAR
END_SETUP
TEST 'passes values to ANY inputs'
VAR m : Main; s : ST; i : INT; a : ARRAY[0..2] OF INT; f : FB; z : DINT; END_VAR
z := F_Any(s);
ASSERT_EQ(z, 28002);
z := F_Any(a);
ASSERT_EQ(z, 26006);
z := F_Any(i);
ASSERT_EQ(z, 7002);
z := F_Any(ss);
ASSERT_EQ(z, 28002);
m.f(v := s);
ASSERT_EQ(m.f.o, 28002);
m.f.v := i;
m.f();
ASSERT_EQ(m.f.o, 7002);
f(v := a);
ASSERT_EQ(f.o, 26006);
z := f.M(a := s);
ASSERT_EQ(z, 2);
END_TEST
`,
      testFileName: "s21_131.test.st",
      isTestBuild: true,
      passSourceAst: true,
      tempDirPrefix: "strucpp-s21-131-test-",
    });
    expect(stdout).toContain("[PASS] passes values to ANY inputs");
    expect(exitCode).toBe(0);
  });
});
