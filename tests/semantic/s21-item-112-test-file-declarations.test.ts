// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 112: test-file declarations that failed g++: a member store
 * through a REFERENCE TO STRUCT, a STRUCT field named like the FB type it
 * holds, a pointer to an FB, a variable of a REFERENCE TO FB alias type and
 * a variable of an INTERFACE alias type ("abstract type").
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import {
  buildPOUInfoFromAST,
  generateTestMain,
} from "../../src/backend/test-main-gen.js";

const SOURCE = `FUNCTION_BLOCK FB
VAR_INPUT v : DINT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := v + 1;
END_FUNCTION_BLOCK
TYPE R_FB : REFERENCE TO FB; END_TYPE
TYPE R_FB_A : R_FB; END_TYPE
TYPE ST : STRUCT a : DINT; fb : FB; END_STRUCT END_TYPE
INTERFACE I
METHOD M : DINT
END_METHOD
END_INTERFACE
TYPE IA : I; END_TYPE
PROGRAM Main
VAR s : ST; r : INT; END_VAR
r := 1;
END_PROGRAM
`;

function testMainFor(test: string): string {
  const compiled = compile(SOURCE, {
    headerFileName: "generated.hpp",
    isTestBuild: true,
  });
  expect(compiled.errors.map((e) => e.message)).toEqual([]);
  const parsed = parseTestFile(test, "t.test.st");
  expect(parsed.errors).toEqual([]);
  const { pous } = buildPOUInfoFromAST(compiled.ast!);
  return generateTestMain([parsed.testFile!], {
    headerFileName: "generated.hpp",
    pous,
    ast: compiled.ast!,
    isTestBuild: true,
  });
}

describe("S21 item 112: test-file declarations", () => {
  it("declares and reaches struct refs, FB fields, pointers, FB and interface aliases", () => {
    const main = testMainFor(`TEST 't'
VAR s : ST; st : ST; r : REFERENCE TO ST; ra : R_FB_A; f : FB; p : POINTER TO FB; ia : IA; END_VAR
s.fb(3);
r REF= st;
r.a := 7;
ra REF= f;
ra(2);
p := ADR(f);
p^(3);
ASSERT_TRUE(ia = 0);
END_TEST
`);
    expect(main).toContain("IEC_REFERENCE_TO<ST> R;");
    expect(main).toMatch(/iec_ref\(R, "R",[^)]*\)\.A = 7;/);
    expect(main).toContain("R_FB_A RA;");
    expect(main).toContain('iec_ref(RA, "RA",');
    expect(main).toContain("IEC_Ptr<FB> P;");
    expect(main).toContain("P = &(F);");
    expect(main).toContain("IEC_ITF<IA> IA_;");
    expect(main).not.toContain("IA IA_;");
  });
});
