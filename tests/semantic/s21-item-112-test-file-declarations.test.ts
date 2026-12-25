// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 112: test-file declarations that failed g++: a member store
 * through a REFERENCE TO STRUCT, a STRUCT field named like the FB type it
 * holds, a pointer to an FB, a variable of a REFERENCE TO FB alias type and
 * a variable of an INTERFACE alias type ("abstract type").
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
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
    expect(main).toMatch(/iec_ref\(R, "r",[^)]*\)\.A = 7;/);
    expect(main).toContain("R_FB_A& RA = *__own_RA;");
    expect(main).toContain('iec_ref(RA, "ra",');
    expect(main).toContain("IEC_Ptr<FB> P;");
    expect(main).toContain("P = &(F);");
    expect(main).toContain("IEC_ITF<I> IA_;");
    expect(main).not.toContain("IA IA_;");
  });

  it("handles interface aliases in SIZEOF, hidden interface methods and library aliases", () => {
    const sizeofAlias = compile(
      `INTERFACE I
METHOD M : DINT
END_METHOD
END_INTERFACE
TYPE IA : I; END_TYPE
PROGRAM Main
VAR n : DINT; END_VAR
n := SIZEOF(IA);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(sizeofAlias.errors).toEqual([]);
    expect(sizeofAlias.cppCode).toContain("IEC_ITF<class ::strucpp::I>");
    const hidden = compile(
      `INTERFACE I0
METHOD X : INT
END_METHOD
END_INTERFACE
INTERFACE X EXTENDS I0
END_INTERFACE
TYPE XA : X; END_TYPE
TYPE XA2 : XA; END_TYPE
FUNCTION_BLOCK FImp IMPLEMENTS X
METHOD X : INT
X := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR xa : XA2; i : X; f : FImp; n : INT; END_VAR
f();
i := f;
xa := i;
n := xa.X();
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(hidden.errors).toEqual([]);
    expect(hidden.cppCode).toContain("static_cast<I0&>(itf_ref(XA)).X()");
    const lib = compileStlib(
      [
        {
          source: `INTERFACE I_Base
METHOD Get : INT
END_METHOD
END_INTERFACE
TYPE LI : I_Base; END_TYPE
FUNCTION_BLOCK LFB
VAR_INPUT v : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := v;
END_FUNCTION_BLOCK
TYPE L_FBA : LFB; END_TYPE
`,
          fileName: "l.st",
        },
      ],
      { name: "libx", version: "1.0.0", namespace: "libx" },
    );
    expect(lib.errors).toEqual([]);
    const libUser = compile(
      `TYPE IA : LI; END_TYPE
TYPE UA : L_FBA; END_TYPE
PROGRAM Main
VAR ia : IA; a : UA; END_VAR
a(3);
END_PROGRAM
`,
      { libraries: [lib.archive], headerFileName: "generated.hpp" },
    );
    expect(libUser.errors).toEqual([]);
    expect(libUser.headerCode).toContain("IEC_ITF<I_BASE> IA_");
    expect(libUser.cppCode).toContain("A.V = 3;");
  });
});
