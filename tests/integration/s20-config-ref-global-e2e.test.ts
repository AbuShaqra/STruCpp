// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: CONFIGURATION globals of type REFERENCE TO, bound with REF= in a
 * program and used through VAR_EXTERNAL: an FB's property, input, output and
 * call, and a REFERENCE TO INT read and written. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK FPt
VAR_INPUT k : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
PROPERTY P : INT
GET
  P := q;
END_GET
SET
  q := P;
END_SET
END_PROPERTY
q := q + k;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL gr : REFERENCE TO FPt; ri : REFERENCE TO INT; g : INT; END_VAR
VAR a : INT; b : INT; c : INT; d : INT; f : FPt; END_VAR
gr REF= f;
ri REF= g;
gr.P := 3;
gr(k := 2);
gr.k := 4;
gr();
a := gr.q + gr.P;
ri := 5;
ri := ri + 1;
b := g;
c := f.q;
d := ri * 10 + gr.q;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL
  gr : REFERENCE TO FPt;
  ri : REFERENCE TO INT;
  g : INT := 1;
END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

const BITS = `TYPE ST : STRUCT w : WORD; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL rw : REFERENCE TO WORD; rs : REFERENCE TO ST; w : WORD; s : ST; END_VAR
VAR x : BOOL; y : BOOL; z : WORD; v : WORD; END_VAR
rw REF= w;
rs REF= s;
rw.3 := TRUE;
x := rw.3;
rs.w.1 := TRUE;
y := rs.w.1;
z := rw + rs.w;
v := w;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL rw : REFERENCE TO WORD; rs : REFERENCE TO ST; w : WORD; s : ST; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

const ACCESS = `FUNCTION_BLOCK FPt
VAR_INPUT k : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := q + k;
END_FUNCTION_BLOCK
FUNCTION TakeIO : INT
VAR_IN_OUT r : FPt; END_VAR
TakeIO := r.q;
END_FUNCTION
FUNCTION Bump : INT
VAR_IN_OUT v : INT; END_VAR
v := v + 1;
Bump := v;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL gr : REFERENCE TO FPt; rs : REFERENCE TO STRING; s : STRING; END_VAR
VAR f : FPt; p : POINTER TO FPt; a : INT; b : INT; c : INT; d : INT; x : INT; t : STRING; END_VAR
gr REF= f;
rs REF= s;
f.k := 7;
f();
p := ADR(gr);
a := p^.q;
b := TakeIO(gr);
c := Bump(gr.q);
d := f.q;
rs := 'hello';
rs := CONCAT(rs, '!');
x := LEN(rs);
t := LEFT(rs, 3);
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL gr : REFERENCE TO FPt; rs : REFERENCE TO STRING; s : STRING; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

describe.skipIf(!hasGpp)(
  "S20 item 18: CONFIGURATION REFERENCE TO globals",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-cfgref-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("builds and runs", () => {
      const result = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_config_ref_global",
        mainCode: `
#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.INST.run();
    auto& p = cfg.INST;
    std::cout << p.A.get() << " " << p.B.get() << " " << p.C.get() << " "
              << p.D.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("18 6 9 69");
    });

    it("reads and writes bits through REFERENCE TO globals", () => {
      const result = compile(BITS, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_config_ref_global_bits",
        mainCode: `
#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.INST.run();
    auto& p = cfg.INST;
    std::cout << p.X.get() << " " << p.Y.get() << " " << p.Z.get() << " "
              << p.V.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("1 1 10 8");
    });

    it("takes the address of, binds in-outs to and passes strings through REFERENCE TO globals", () => {
      const result = compile(ACCESS, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_config_ref_global_access",
        mainCode: `
#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.INST.run();
    auto& p = cfg.INST;
    std::cout << p.A.get() << " " << p.B.get() << " " << p.C.get() << " "
              << p.D.get() << " " << p.X.get() << " " << p.T.get().c_str() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("7 7 8 8 6 hel");
    });
  },
);
