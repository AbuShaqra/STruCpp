// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: S20 item 25. A local of a FUNCTION or METHOD named like an enumerator
 * (`e1 : TE := E2; e2, e3 : TE := E3;`) had its initial values emitted bare
 * (`IEC_TE E2 = E3;`), which failed g++ or copied another local; a FUNCTION_BLOCK
 * member's (`E1(E2)`) read a member not yet constructed. In an initial value
 * a variable of that enumeration now names the enumerator everywhere, as in a
 * PROGRAM; a variable of another type stays the variable (a PROGRAM's
 * `m : INT := n + 1` beside `TN : (N, K)` read TN::N and gave 1), as in a
 * statement; an ADR operand stays the variable. `TO_DINT` of such a local
 * inside arithmetic builds and gives the enumerator's value.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE TE : (E1, E2, E3); END_TYPE
TYPE TN : (N, K); END_TYPE
FUNCTION G : INT
VAR n : INT := 3; m : INT := n + 1; END_VAR
G := m;
END_FUNCTION
FUNCTION F : DINT
VAR a, b : INT; e1 : TE := E2; e2, e3 : TE := E3; END_VAR
F := TO_DINT(e1) * 100 + TO_DINT(e2) * 10 + TO_DINT(e3);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT e1 : TE := E3; END_VAR
VAR e2 : TE := E1; e3 : TE := E2; pe : POINTER TO TE := ADR(e2); END_VAR
VAR_OUTPUT r : DINT; viaPtr : DINT; same : BOOL; END_VAR
r := TO_DINT(e1) * 100 + TO_DINT(e2) * 10 + TO_DINT(e3);
viaPtr := TO_DINT(pe^);
same := e1 = E2;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FM
METHOD M : DINT
VAR a, b : INT; e1 : TE := E2; e2, e3 : TE := E3; END_VAR
M := TO_DINT(e1) * 100 + TO_DINT(e2) * 10 + TO_DINT(e3);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR e1 : TE := E2; e2 : TE := E1; pe : POINTER TO TE := ADR(e2);
  inst : FB; mi : FM; rf : DINT; rm : DINT; rp : DINT; viaPtr : DINT;
  n : INT := 3; m : INT := n + 1; rg : INT; END_VAR
rf := F();
rm := mi.M();
inst();
rp := TO_DINT(e1) * 100 + TO_DINT(e2) * 10;
viaPtr := TO_DINT(pe^);
rg := G();
END_PROGRAM`;

describe("S20 item 25: initial values of locals named like enumerators", () => {
  it("names the enumerator in FUNCTION, METHOD and FUNCTION_BLOCK initial values", () => {
    const result = compile(SOURCE);
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("IEC_TE E1 = TE::E2;");
    expect(result.cppCode).toContain("IEC_TE E2 = TE::E3;");
    expect(result.cppCode).toContain("E1(TE::E3), E2(TE::E1), E3(TE::E2)");
    expect(result.cppCode).not.toMatch(/IEC_TE E\d = E\d;/);
    expect(result.cppCode).toContain("PE(&(E2))");
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "strucpp-s20-enumclash-"),
      );
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("computes each local's enumerator value", () => {
      const result = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_enum_name_clash",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << m.RF.get() << " " << m.RM.get() << " " << m.INST.R.get() << " "
              << m.INST.VIAPTR.get() << " " << m.INST.SAME.get() << " "
              << m.RP.get() << " " << m.VIAPTR.get() << " " << m.M.get() << " "
              << m.RG.get() << std::endl;
    return 0;
}
`,
      });
      console.log(
        `enum name clash rf rm inst.r inst.viaPtr inst.same rp viaPtr m rg: ${stdout}`,
      );
      // F: E2,E3,E3 = 1,2,2; FB: E3,E1,E2 = 2,0,1, e1 = e2 (E3 = E1) FALSE;
      // Main: E2,E1 = 1,0; pe points at e2; m and G() read n = 3.
      expect(stdout).toBe("122 122 201 0 0 100 0 4 4");
    });
  });
});

// A variable of another type (BOOL) beside a variable of the enumeration
// whose whole initial value is the bare name: the enumerator.
const OTHER_TYPE_SOURCE = `TYPE E : (A, B, C); END_TYPE
FUNCTION F : DINT
VAR b : BOOL := TRUE; e1 : E := B; END_VAR
F := TO_DINT(e1);
END_FUNCTION
FUNCTION_BLOCK FB
VAR b : BOOL := TRUE; e1 : E := B; END_VAR
VAR_OUTPUT r : DINT; END_VAR
r := TO_DINT(e1);
END_FUNCTION_BLOCK
FUNCTION_BLOCK FM
METHOD M : DINT
VAR c : BOOL := TRUE; e1 : E := C; END_VAR
M := TO_DINT(e1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : BOOL := TRUE; e1 : E := B; inst : FB; mi : FM;
  rf : DINT; rm : DINT; rp : DINT; END_VAR
rf := F();
rm := mi.M();
inst();
rp := TO_DINT(e1);
END_PROGRAM`;

describe("S20 item 25: an enumeration's initial value beside a variable of another type", () => {
  it("names the enumerator in FUNCTION, FUNCTION_BLOCK, METHOD and PROGRAM", () => {
    const result = compile(OTHER_TYPE_SOURCE);
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("IEC_E E1 = E::B;");
    expect(result.cppCode).toContain("IEC_E E1 = E::C;");
    expect(result.cppCode).toContain("E1(E::B)");
    expect(result.cppCode).not.toMatch(/IEC_ENUM_Var<E>\((B|C)\)|E1\((B|C)\)/);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "strucpp-s20-enumclash-other-"),
      );
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("computes each enumerator value", () => {
      const result = compile(OTHER_TYPE_SOURCE, {
        headerFileName: "generated.hpp",
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_enum_name_clash_other",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << m.RF.get() << " " << m.RM.get() << " " << m.INST.R.get() << " "
              << m.RP.get() << std::endl;
    return 0;
}
`,
      });
      // B = 1 in F, FB and Main; C = 2 in the METHOD.
      expect(stdout).toBe("1 2 1 1");
    });
  });
});

// An ARRAY element, a STRUCT field, an operand of SEL/MUX/MAX/MIN/LIMIT and a
// TYPE default expecting the enumeration, beside BOOL variables b and c.
const POSITION_VARS = `VAR b : BOOL := TRUE; c : BOOL := TRUE; x : BOOL := TRUE;
  ae : ARRAY[0..1] OF E := [B, C]; s : S := (f := B); st : ST;
  e1 : E := SEL(x, A, B); e2 : E := MAX(A, B); e3 : E := MIN(C, B);
  e4 : E := MUX(1, A, C); e5 : E := LIMIT(A, B, C); END_VAR`;
const POSITION_SUM = `TO_DINT(ae[0]) * 1000000 + TO_DINT(ae[1]) * 100000
  + TO_DINT(s.f) * 10000 + TO_DINT(st.f) * 1000 + TO_DINT(e1) * 100
  + TO_DINT(e2) * 10 + TO_DINT(e3) + TO_DINT(e4) + TO_DINT(e5)`;
const POSITION_SOURCE = `TYPE E : (A, B, C); END_TYPE
TYPE S : STRUCT f : E; g : INT; END_STRUCT END_TYPE
TYPE ST : S := (f := B); END_TYPE
FUNCTION F : DINT
${POSITION_VARS}
F := ${POSITION_SUM};
END_FUNCTION
FUNCTION_BLOCK FB
${POSITION_VARS}
VAR_OUTPUT r : DINT; END_VAR
r := ${POSITION_SUM};
END_FUNCTION_BLOCK
FUNCTION_BLOCK FM
METHOD M : DINT
${POSITION_VARS}
M := ${POSITION_SUM};
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
${POSITION_VARS}
VAR inst : FB; mi : FM; rf : DINT; rm : DINT; rp : DINT; END_VAR
rf := F();
rm := mi.M();
inst();
rp := ${POSITION_SUM};
END_PROGRAM`;

describe.skipIf(!hasGpp)(
  "S20 item 25: positions of an initial value expecting the enumeration",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "strucpp-s20-enumclash-pos-"),
      );
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("builds and gives the enumerators in FUNCTION, FUNCTION_BLOCK, METHOD and PROGRAM", () => {
      const result = compile(POSITION_SOURCE, {
        headerFileName: "generated.hpp",
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_enum_name_clash_positions",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << m.RF.get() << " " << m.RM.get() << " " << m.INST.R.get() << " "
              << m.RP.get() << std::endl;
    return 0;
}
`,
      });
      // ae = [B, C], s.f = st.f = SEL = MAX = B, MIN = B, MUX = C, LIMIT = B:
      // 1, 2, 1, 1, 1, 1 then 1 + 2 + 1.
      expect(stdout).toBe("1211114 1211114 1211114 1211114");
    });
  },
);
