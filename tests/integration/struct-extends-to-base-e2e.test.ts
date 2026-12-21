// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * E2E for a derived STRUCT copied member-wise into its base STRUCT:
 * assignment, initializers, inputs, in-outs, chains, aliases and library bases.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)(
  "derived STRUCT copied into base STRUCT - g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-struct-base-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs assignment, calls and in-out base copies", () => {
      const r = compile(
        `TYPE
  ST_A : STRUCT a1 : INT := 7; a2 : BOOL; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b1 : INT := 3; END_STRUCT;
END_TYPE
FUNCTION F_IN : INT VAR_INPUT x : ST_A; END_VAR F_IN := x.a1; END_FUNCTION
FUNCTION F_IO : INT VAR_IN_OUT x : ST_A; END_VAR x.a1 := x.a1 + 10; F_IO := x.a1; END_FUNCTION
FUNCTION_BLOCK FB_U VAR_INPUT x : ST_A; END_VAR METHOD M : INT VAR_INPUT y : ST_A; END_VAR M := y.a1; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR a : ST_A; b : ST_B := (a1 := 1, a2 := TRUE, b1 := 99); arr : ARRAY[0..0] OF ST_A := [b]; i : DINT; fb : FB_U; END_VAR
a := b;
i := TO_DINT(a.a1);
IF a.a2 THEN i := i + 1; END_IF;
b.a1 := 2; b.a2 := FALSE;
i := i * 10 + F_IN(b);
i := i * 10 + fb.M(b);
fb(x := b);
i := i * 10 + fb.x.a1;
i := i * 10 + arr[0].a1;
b.a1 := 1;
i := i * 10 + F_IO(b);
i := i * 1000 + b.a1 * 10 + b.b1;
END_PROGRAM
`,
        { headerFileName: "generated.hpp", features: ["+struct_extends"] },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "struct_base_copy",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_DINT(p.I) << std::endl;
    return 0;
}
`,
      });
      // a:=b (1,TRUE); i=2; F_IN(b)=2 ->22; fb.M(b)=2 ->222;
      // fb.x.a1=2 ->2222; arr[0].a1=1 ->22221; F_IO(b) sets b.a1=11 ->222221;
      // b.a1=11, b.b1=99 -> 222221209
      expect(stdout).toBe("222221209");
    });

    it("runs chains, aliases, struct fields, FB init arguments and FB in-outs", () => {
      const r = compile(
        `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
  ST_C EXTENDS ST_B : STRUCT c : INT := 3; END_STRUCT;
  AL_A : ST_A;
  ST_S : STRUCT x : ST_A; END_STRUCT;
END_TYPE
FUNCTION F_IN : INT VAR_INPUT x : ST_A; END_VAR F_IN := x.a; END_FUNCTION
FUNCTION_BLOCK FB_U VAR_INPUT x : ST_A; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_IO VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 10; END_FUNCTION_BLOCK
PROGRAM Main
VAR
  c : ST_C := (a := 5, b := 6, c := 7);
  ab : AL_A;
  bb : ST_B;
  s : ST_S := (x := c);
  fb : FB_U := (x := c);
  fbio : FB_IO;
  i : DINT;
END_VAR
ab := c;
bb := c;
i := ab.a * 100 + bb.a * 10 + bb.b + F_IN(c);
i := i * 100 + s.x.a * 10 + fb.x.a;
fbio(bb);
i := i * 1000 + bb.a * 10 + bb.b;
END_PROGRAM
`,
        { headerFileName: "generated.hpp", features: ["+struct_extends"] },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "struct_base_chain",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_DINT(p.I) << std::endl;
    return 0;
}
`,
      });
      // ab.a=5, bb=(a=5,b=6), F_IN(c)=5 -> 500+50+6+5=561;
      // s.x.a=5, fb.x.a=5 -> 56100+50+5=56155;
      // fbio(bb) sets bb.a=15 keeping bb.b=6 -> 56155156
      expect(stdout).toBe("56155156");
    });

    it("runs source and library derived STRUCT copies into library bases", () => {
      const built = compileStlib(
        [
          {
            source: `TYPE LB : STRUCT z : INT := 11; END_STRUCT; END_TYPE
TYPE LS EXTENDS LB : STRUCT a : INT := 3; END_STRUCT; END_TYPE
FUNCTION LF : INT VAR_INPUT p : LB; END_VAR LF := p.z; END_FUNCTION`,
            fileName: "L.st",
          },
        ],
        {
          name: "L",
          version: "1.0.0",
          namespace: "l",
          features: ["+struct_extends"],
        },
      );
      expect(built.success, JSON.stringify(built.errors)).toBe(true);
      const r = compile(
        `TYPE MS EXTENDS LS : STRUCT c : INT := 7; END_STRUCT; END_TYPE
PROGRAM Main
VAR m : MS := (z := 4, a := 6, c := 7); ls : LS := (z := 5, a := 8);
    lb : LB; lb2 : LB; i : DINT; END_VAR
lb := m;
lb2 := ls;
i := lb.z * 100 + lb2.z * 10 + LF(p := m);
END_PROGRAM
`,
        {
          headerFileName: "generated.hpp",
          libraries: [built.archive!],
          features: ["+struct_extends"],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "struct_base_library",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_DINT(p.I) << std::endl;
    return 0;
}
`,
      });
      // lb.z=4, lb2.z=5, LF(p := m) = m.z = 4 -> 400+50+4=454
      expect(stdout).toBe("454");
    });

    it("runs a derived STRUCT into a base FUNCTION result and global initializer", () => {
      const r = compile(
        `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
END_TYPE
FUNCTION F_RET : ST_A VAR_INPUT x : ST_B; END_VAR F_RET := x; END_FUNCTION
VAR_GLOBAL
  GB : ST_B := (a := 8, b := 9);
  GA : ST_A := GB;
END_VAR
PROGRAM Main
VAR b : ST_B := (a := 4, b := 9); a : ST_A; i : DINT; END_VAR
a := F_RET(b);
i := a.a * 100 + GA.a * 10 + GB.a;
END_PROGRAM
`,
        { headerFileName: "generated.hpp", features: ["+struct_extends"] },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "struct_base_result_global",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_DINT(p.I) << std::endl;
    return 0;
}
`,
      });
      // a.a = 4, GA.a = 8, GB.a = 8 -> 400 + 80 + 8 = 488
      expect(stdout).toBe("488");
    });

    it("runs derived output captures, action outputs and SUPER^ arguments", () => {
      const r = compile(
        `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
  ST_S : STRUCT f : ST_A; END_STRUCT;
END_TYPE
FUNCTION_BLOCK FB_O
VAR_INPUT v : INT; END_VAR
VAR_OUTPUT o : ST_B; END_VAR
o.a := v; o.b := v + 10;
ACTION ActCopy o.a := 11; END_ACTION
END_FUNCTION_BLOCK
FUNCTION F_OUT : INT
VAR_INPUT v : INT; END_VAR
VAR_OUTPUT o : ST_B; END_VAR
o.a := v; o.b := v + 20; F_OUT := 1;
END_FUNCTION
FUNCTION_BLOCK B0
VAR_INPUT x : ST_A; END_VAR
VAR_OUTPUT o : ST_B; END_VAR
o.a := x.a + 5; o.b := 7;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B0
VAR b : ST_B := (a := 4, b := 9); a : ST_A; END_VAR
SUPER^(x := b, o => a);
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  fb : FB_O;
  x : ST_A;
  arr : ARRAY[0..0] OF ST_A;
  s : ST_S;
  d : D;
  i : DINT;
END_VAR
fb(v := 3, o => x);
fb(v := 5, o => arr[0]);
fb.ActCopy(o => arr[0]);
i := F_OUT(v := 7, o => s.f);
d();
i := i * 1000 + x.a * 100 + arr[0].a * 10 + s.f.a;
i := i * 100 + d.a.a;
END_PROGRAM
`,
        { headerFileName: "generated.hpp", features: ["+struct_extends"] },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "struct_base_captures",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_DINT(p.I) << std::endl;
    return 0;
}
`,
      });
      // x.a=3, arr[0].a=11, s.f.a=7, i=1 -> 1417; d.a.a=9 -> 141709
      expect(stdout).toBe("141709");
    });

    it("runs action and shared configuration-global in-out base copies", () => {
      const local = compile(
        `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
END_TYPE
FUNCTION_BLOCK FB_ACT
VAR_IN_OUT x : ST_A; END_VAR
ACTION AddTen x.a := x.a + 10; END_ACTION
END_FUNCTION_BLOCK
FUNCTION F_IO : INT VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 1; F_IO := x.a; END_FUNCTION
PROGRAM Main
VAR b : ST_B := (a := 1, b := 2); fa : FB_ACT; i : DINT; END_VAR
fa.AddTen(x := b);
i := F_IO(b);
i := i * 100 + b.a * 10 + b.b;
END_PROGRAM
`,
        { headerFileName: "generated.hpp", features: ["+struct_extends"] },
      );
      expect(local.errors).toEqual([]);
      const localOut = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: local.headerCode,
        cppCode: local.cppCode,
        timeout: 15000,
        testName: "struct_base_action_inout",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_DINT(p.I) << std::endl;
    return 0;
}
`,
      });
      // b.a: 1 -> 11 (action) -> 12 (F_IO); b.b=2 -> 1322
      expect(localOut).toBe("1322");

      const shared = compile(
        `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
END_TYPE
FUNCTION F_IO_SH : INT VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 10; F_IO_SH := x.a; END_FUNCTION
FUNCTION_BLOCK FB_IO_SH VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 2; END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : ST_B := (a := 5, b := 6); END_VAR
RESOURCE Res ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL g : ST_B; END_VAR
VAR fi : FB_IO_SH; i : DINT; END_VAR
i := F_IO_SH(g);
fi(g);
i := i * 100 + g.a * 10 + g.b;
END_PROGRAM
`,
        {
          fileName: "main.st",
          headerFileName: "generated.hpp",
          features: ["+struct_extends"],
        },
      );
      expect(shared.errors).toEqual([]);
      const sharedOut = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: shared.headerCode,
        cppCode: shared.cppCode,
        timeout: 15000,
        testName: "struct_base_shared_inout",
        mainCode: `#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.P.run();
    std::cout << TO_DINT(cfg.P.I) << std::endl;
    return 0;
}
`,
      });
      // g.a: 5 -> 15 (F_IO_SH) -> 17 (FB_IO_SH); g.b=6 -> 1500+170+6=1676
      expect(sharedOut).toBe("1676");
    });

    it("runs library function in-outs and aliases of library aliases", () => {
      const built = compileStlib(
        [
          {
            source: `TYPE LB : STRUCT z : INT := 11; END_STRUCT; END_TYPE
TYPE LS EXTENDS LB : STRUCT a : INT := 3; END_STRUCT; END_TYPE
TYPE ALB : LB; END_TYPE
TYPE ALS : LS; END_TYPE
FUNCTION LF_IO : INT VAR_IN_OUT p : LB; END_VAR p.z := p.z + 10; LF_IO := p.z; END_FUNCTION`,
            fileName: "L.st",
          },
        ],
        {
          name: "L",
          version: "1.0.0",
          namespace: "l",
          features: ["+struct_extends"],
        },
      );
      expect(built.success, JSON.stringify(built.errors)).toBe(true);
      const r = compile(
        `TYPE
  MALB : ALB;
  MALS : ALS;
  MS EXTENDS LS : STRUCT c : INT := 7; END_STRUCT;
  DA EXTENDS MALB : STRUCT d : INT := 1; END_STRUCT;
END_TYPE
PROGRAM Main
VAR
  m : MS := (z := 4, a := 6, c := 7);
  lb : LB;
  alb : ALB;
  malb : MALB;
  mals : MALS;
  als : ALS := (z := 5, a := 8);
  da : DA;
  i : DINT;
END_VAR
malb := m;
malb := als;
mals := m;
i := LF_IO(p := m);
lb := da;
alb := da;
malb := da;
i := i * 100 + lb.z * 10 + malb.z;
i := i * 10 + alb.z;
i := i * 10 + da.z;
END_PROGRAM
`,
        {
          headerFileName: "generated.hpp",
          libraries: [built.archive!],
          features: ["+struct_extends"],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "struct_base_library_inout",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_DINT(p.I) << std::endl;
    return 0;
}
`,
      });
      // m.z 4 -> 14; da.z default 11 copied to lb, alb and malb;
      // i = 14*100 + 11*10 + 11 = 1521; i = 15221; i = 152221
      expect(stdout).toBe("152221");
    });

    it("runs shared REFERENCE TO member base in-out copies", () => {
      const r = compile(
        `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
  TGS : STRUCT r : REFERENCE TO ST_B; END_STRUCT;
END_TYPE
FUNCTION F_IO_REF : INT VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 10; F_IO_REF := x.a; END_FUNCTION
FUNCTION_BLOCK FB_IO_REF VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 2; END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : ST_B := (a := 5, b := 6); gs : TGS; END_VAR
RESOURCE Res ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL g : ST_B; gs : TGS; END_VAR
VAR fb : FB_IO_REF; i : DINT; END_VAR
gs.r REF= g;
i := F_IO_REF(x := gs.r);
fb(x := gs.r);
i := i * 100 + gs.r.a * 10 + gs.r.b;
END_PROGRAM
`,
        {
          fileName: "main.st",
          headerFileName: "generated.hpp",
          features: ["+struct_extends"],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "struct_base_ref_member_inout",
        timeout: 15000,
        mainCode: `#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.P.run();
    std::cout << TO_DINT(cfg.P.I) << std::endl;
    return 0;
}
`,
      });
      // g.a: 5 -> 15 (F_IO_REF) -> 17 (FB_IO_REF); g.b=6 -> 1676
      expect(stdout).toBe("1676");
    });

    it("runs configuration global struct initializers", () => {
      const r = compile(
        `TYPE
  ST_A : STRUCT a : INT := 7; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 3; END_STRUCT;
  ST_S : STRUCT f : ST_A; END_STRUCT;
END_TYPE
PROGRAM Main END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL
  GB2 : ST_B := (a := 4, b := 5);
  GA2 : ST_A := GB2;
  AR2 : ARRAY[0..0] OF ST_A := [GB2];
  S2 : ST_S := (f := GB2);
END_VAR
RESOURCE Res ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`,
        {
          fileName: "main.st",
          headerFileName: "generated.hpp",
          features: ["+struct_extends"],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "struct_base_config_init",
        mainCode: `#include <iostream>
int main() {
    std::cout << (long long)strucpp::GA2.value.A.get() << " "
              << (long long)strucpp::AR2.value.at(0).A.get() << " "
              << (long long)strucpp::S2.value.F.A.get() << " "
              << (long long)strucpp::GB2.value.B.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("4 4 4 5");
    });
  },
);
