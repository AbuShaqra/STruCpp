// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 155: reference members behind properties build with g++
 * and run, including aliases, array properties, library/interface receivers
 * and shared-reference locking.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const features = ["fb_property", "self_caret", "reference_to", "property"];

const BASIC = `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
METHOD inc
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : SG; END_VAR
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (s := (r := REF(gext))); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kc.PK^.r.inc();
kc.PK^.r.v := 20;
out := kc.PK^.r.v;
END_PROGRAM
`;

const MATRIX = `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
METHOD inc
v := v + 1;
END_METHOD
METHOD two
VAR_INPUT a : INT; b : INT; END_VAR
v := a * 100 + b;
END_METHOD
METHOD dflt
VAR_INPUT a : INT := 7; END_VAR
v := a * 10 + 1;
END_METHOD
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF SG; END_TYPE
TYPE PB : POINTER TO SG; END_TYPE
TYPE RSG : REFERENCE TO SG; END_TYPE
TYPE RARR : REFERENCE TO ARR; END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : SG; arr : ARR; END_VAR
METHOD bare
PAR[0].r.v := 31;
PK^.r.v := 21;
END_METHOD
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
PROPERTY PBP : PB
GET PBP := ADR(THIS^.s); END_GET
END_PROPERTY
PROPERTY PR : RSG
GET PR REF= THIS^.s; END_GET
END_PROPERTY
PROPERTY PAR : ARR
GET PAR := THIS^.arr; END_GET
END_PROPERTY
PROPERTY PRR : RARR
GET PRR REF= THIS^.arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; gext2 : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (s := (r := REF(gext))); END_VAR
PROGRAM Main
VAR gd : D; a : INT; b : INT; out : INT; END_VAR
gd.s.r REF= gext;
gd.arr[0].r REF= gext2;
kc.PK^.r.two(b := 2, a := 1);
kc.PK^.r.dflt();
gd.PBP^.r.inc();
gd.PBP^.r.two(a := 3, b := 4);
gd.PR.r.v := 20;
gd.PAR[0].r.inc();
gd.PAR[0].r.v := 30;
gd.PRR[0].r.v := 40;
gd.bare();
a := kc.PK^.r.v;
b := gd.arr[0].r.v;
out := a + b + gext2.v;
END_PROGRAM
`;

const CONST_ARRAY = `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
METHOD inc
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
TYPE SARR : STRUCT a : ARRAY[0..2] OF REFERENCE TO B; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : SARR; END_VAR
PROPERTY PK : POINTER TO SARR
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (s := (a := [REF(gext), REF(gext), REF(gext)])); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kc.PK^.a[0].inc();
kc.PK^.a[0].v := 20;
kc.s.a[0].inc();
kc.s.a[0].v := 21;
out := kc.PK^.a[0].v + kc.s.a[0].v;
END_PROGRAM
`;

const LIBRARY_ARRAY = `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF SG; END_TYPE
TYPE PARR : POINTER TO ARR; END_TYPE
TYPE RARR : REFERENCE TO ARR; END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC arr : ARR; END_VAR
PROPERTY PRR : RARR
GET PRR REF= THIS^.arr; END_GET
END_PROPERTY
PROPERTY PARRP : PARR
GET PARRP := ADR(THIS^.arr); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;

const SHARED = `TYPE TB : STRUCT v : INT; END_STRUCT END_TYPE
TYPE TS : STRUCT r : REFERENCE TO TB; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : TS; END_VAR
PROPERTY PK : POINTER TO TS
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
PROPERTY PR : REFERENCE TO TS
GET PR REF= THIS^.s; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : TB; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : TB; END_VAR
VAR fb : D; x : INT; END_VAR
fb.s.r REF= g;
fb.PK^.r.v := 7;
fb.PR.r.v := 9;
x := fb.PR.r.v + g.v;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g : TB; END_VAR
VAR x : INT; END_VAR
x := g.v;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 155: reference member behind property — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-155-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("calls and writes through the referenced instance", () => {
      const r = compile(BASIC, {
        headerFileName: "generated.hpp",
        features,
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "property_reference_member",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("20");
    });

    it("binds arguments and follows aliases and array properties", () => {
      const r = compile(MATRIX, {
        headerFileName: "generated.hpp",
        features,
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "property_reference_matrix",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.A.get() << " " << p.B.get() << " " << p.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("21 31 83");
    });

    it("accepts constant library and interface receivers", () => {
      const library = compileStlib(
        [
          {
            source: `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : SG; END_VAR
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK`,
            fileName: "lib.st",
          },
        ],
        { name: "L", version: "1.0.0", namespace: "L", features },
      );
      expect(library.errors).toEqual([]);
      const libSource = `VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (s := (r := REF(gext))); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kc.PK^.r.v := 20;
out := kc.PK^.r.v;
END_PROGRAM
`;
      const rl = compile(libSource, {
        headerFileName: "generated.hpp",
        features,
        libraries: [library.archive],
      });
      expect(rl.errors).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: rl.headerCode,
          cppCode: rl.cppCode,
          testName: "property_reference_library",
          mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
        }),
      ).toBe("20");

      const ifaceSource = `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
INTERFACE I
PROPERTY PK : POINTER TO SG
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK D IMPLEMENTS I
VAR PUBLIC s : SG; END_VAR
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL gd : D := (s := (r := REF(gext))); END_VAR
VAR_GLOBAL CONSTANT kit : I := gd; END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kit.PK^.r.v := 20;
out := kit.PK^.r.v;
END_PROGRAM
`;
      const ri = compile(ifaceSource, {
        headerFileName: "generated.hpp",
        features,
      });
      expect(ri.errors).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: ri.headerCode,
          cppCode: ri.cppCode,
          testName: "property_reference_interface",
          mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
        }),
      ).toBe("20");
    });

    it("builds a constant array of REFERENCE TO and accesses it directly and through a property", () => {
      const r = compile(CONST_ARRAY, {
        headerFileName: "generated.hpp",
        features,
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "property_reference_const_array",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("42");
    });

    it("builds library alias array properties and constant reference arrays", () => {
      const library = compileStlib(
        [
          {
            source: `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF SG; END_TYPE
TYPE PARR : POINTER TO ARR; END_TYPE
TYPE RARR : REFERENCE TO ARR; END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC arr : ARR; END_VAR
PROPERTY PRR : RARR
GET PRR REF= THIS^.arr; END_GET
END_PROPERTY
PROPERTY PARRP : PARR
GET PARRP := ADR(THIS^.arr); END_GET
END_PROPERTY
END_FUNCTION_BLOCK`,
            fileName: "lib.st",
          },
        ],
        { name: "L", version: "1.0.0", namespace: "L", features },
      );
      expect(library.errors).toEqual([]);
      const r = compile(
        `VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (arr := [(r := REF(gext)), (r := REF(gext))]); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kc.PRR[0].r.v := 20;
kc.PARRP^[0].r.v := 30;
out := kc.PRR[0].r.v + kc.PARRP^[0].r.v;
END_PROGRAM
`,
        {
          headerFileName: "generated.hpp",
          features,
          libraries: [library.archive],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "property_reference_library_array",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("60");
    });

    it("builds standalone, named and library array-of-reference initializers", () => {
      const library = compileStlib(
        [
          {
            source: `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE LBRB : REFERENCE TO B; END_TYPE
TYPE SARR : STRUCT a : ARRAY[0..1] OF REFERENCE TO B; END_STRUCT END_TYPE
TYPE SARRB : STRUCT a : ARRAY[0..1] OF LBRB; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC sab : SARR; sabb : SARRB; END_VAR
END_FUNCTION_BLOCK`,
            fileName: "lib.st",
          },
        ],
        { name: "L", version: "1.0.0", namespace: "L", features },
      );
      expect(library.errors).toEqual([]);
      const r = compile(
        `TYPE RB : REFERENCE TO B; END_TYPE
TYPE ARRB : ARRAY[0..1] OF RB; END_TYPE
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT ca : ARRAY[0..1] OF REFERENCE TO B := [REF(gext), REF(gext)]; END_VAR
VAR_GLOBAL CONSTANT cb : ARRB := [REF(gext), REF(gext)]; END_VAR
VAR_GLOBAL CONSTANT ks : SARR := (a := [REF(gext), REF(gext)]); END_VAR
VAR_GLOBAL CONSTANT kc : D := (sab := (a := [REF(gext), REF(gext)]), sabb := (a := [REF(gext), REF(gext)])); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
ca[0].v := 1;
cb[0].v := 2;
ks.a[0].v := 3;
kc.sab.a[0].v := 4;
kc.sabb.a[0].v := 5;
out := gext.v;
END_PROGRAM
`,
        {
          headerFileName: "generated.hpp",
          features,
          libraries: [library.archive],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "property_reference_array_inits",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("5");
    });

    it("builds a shared array-of-reference initializer threaded", () => {
      const r = compile(
        `TYPE TB : STRUCT v : INT; END_STRUCT END_TYPE
TYPE SARR : STRUCT a : ARRAY[0..1] OF REFERENCE TO TB; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL g : TB; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : TB; END_VAR
VAR s : SARR := (a := [REF(g), REF(g)]); x : INT; END_VAR
s.a[0].v := 7;
x := s.a[0].v + g.v;
END_PROGRAM
`,
        { headerFileName: "generated.hpp", features },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "property_reference_shared_array_init",
        extraFlags: ["-DSTRUCPP_THREADED", "-pthread"],
        mainCode: `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.IA.run();
    std::printf("%d\\n", (int)g_config.IA.X.get());
    return 0;
}
`,
      });
      expect(stdout).toBe("14");
    });

    it("locks a reference member behind a REFERENCE TO FB property threaded", () => {
      const r = compile(
        `TYPE TB : STRUCT v : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR PUBLIC r : REFERENCE TO TB; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D
VAR PUBLIC b : B; END_VAR
PROPERTY PRB : REFERENCE TO B
GET PRB REF= THIS^.b; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : TB; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : TB; END_VAR
VAR fb : D; x : INT; END_VAR
fb.b.r REF= g;
fb.PRB.r.v := 7;
x := fb.PRB.r.v + g.v;
END_PROGRAM
`,
        { headerFileName: "generated.hpp", features },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "property_reference_fb_shared",
        extraFlags: ["-DSTRUCPP_THREADED", "-pthread"],
        mainCode: `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.IA.run();
    std::printf("%d\\n", (int)g_config.IA.X.get());
    return 0;
}
`,
      });
      expect(stdout).toBe("14");
    });

    it("builds and runs a shared reference member behind a property threaded", () => {
      const r = compile(SHARED, {
        headerFileName: "generated.hpp",
        features,
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "property_reference_shared",
        extraFlags: ["-DSTRUCPP_THREADED", "-pthread"],
        mainCode: `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.IA.run();
    std::printf("%d\\n", (int)g_config.IA.X.get());
    return 0;
}
`,
      });
      expect(stdout).toBe("18");
    });
  },
);
