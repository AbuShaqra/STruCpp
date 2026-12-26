// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a qualified-only global variable list is reached through its list name.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `{attribute 'qualified_only'}
VAR_GLOBAL
reserveGap : INT := 3;
kindCode : INT := 4;
END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := GVL.reserveGap + GVL.kindCode;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "qualified_only global variable list — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-qgvl-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("reads its globals through the list name", () => {
      const r = compile(SOURCE, {
        fileName: "GVL.st",
        headerFileName: "generated.hpp",
        features: ["+named_global_lists"],
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "qualified_only_gvl",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << static_cast<long>(p.X.get()) << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("7");
    });

    it("runs methods on the instances of the list", () => {
      const r = compile(
        `FUNCTION_BLOCK FB_Counter
VAR_INPUT start : INT; END_VAR
VAR_OUTPUT total : INT; END_VAR
METHOD PUBLIC Cyclic
total := total + 1;
END_METHOD
METHOD PUBLIC Add : INT
VAR_INPUT a : INT; b : INT; END_VAR
total := total + a * b;
Add := total;
END_METHOD
total := start;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Derived EXTENDS FB_Counter
END_FUNCTION_BLOCK
TYPE ST_Cell : STRUCT fb : FB_Counter; END_STRUCT END_TYPE
{attribute 'qualified_only'}
VAR_GLOBAL
fbStation : FB_Counter;
fbDerived : FB_Derived;
cell : ST_Cell;
END_VAR
PROGRAM Main
VAR
  fbStation : FB_Counter;
  station : INT; derived : INT; nested : INT; own : INT; ret : INT;
END_VAR
GVL.fbStation.Cyclic();
ret := GVL.fbStation.Add(b := 3, a := 2);
GVL.fbDerived.Cyclic();
GVL.cell.fb(start := 40);
GVL.cell.fb.Cyclic();
fbStation.Add(10, 10);
station := GVL.fbStation.total;
derived := GVL.fbDerived.total;
nested := GVL.cell.fb.total;
own := fbStation.total;
END_PROGRAM
`,
        {
          fileName: "GVL.st",
          headerFileName: "generated.hpp",
          features: ["+named_global_lists"],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "qualified_only_gvl_methods",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    p.run();
    std::cout << p.STATION.get() << " " << p.RET.get() << " "
              << p.DERIVED.get() << " " << p.NESTED.get() << " "
              << p.OWN.get() << std::endl;
    return 0;
}
`,
      });
      // Two scans: station 2 * (1 + 6), derived 2 * 1, nested set to 40 then + 1.
      expect(stdout).toBe("14 14 2 41 200");
    });

    it("reads a list's own bare names and an enumeration's bare default", () => {
      const r = compile(
        `{attribute 'qualified_only'}
TYPE E_State : (Idle := 2, Run := 5) := Run; END_TYPE
TYPE E_Other : (Run := 9, Stop); END_TYPE
{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT
N : INT := 3;
M : INT := N * 2;
END_VAR
{attribute 'qualified_only'}
VAR_GLOBAL
v : INT := M + 1;
a : ARRAY[1..N] OF INT := [N, M, 7];
s : STRING(N) := 'abcdef';
p : POINTER TO INT := ADR(v);
state : E_State;
END_VAR
PROGRAM Main
VAR sum : INT; viaPtr : INT; len : INT; both : INT; st : INT; END_VAR
sum := GVL.a[1] + GVL.a[2] + GVL.a[GVL.N];
viaPtr := GVL.p^;
len := LEN(GVL.s);
both := v + PLAIN.v + GVL.v;
st := GVL.state;
END_PROGRAM
`,
        {
          fileName: "GVL.st",
          headerFileName: "generated.hpp",
          features: ["+named_global_lists"],
          additionalSources: [
            {
              fileName: "PLAIN.st",
              source: "VAR_GLOBAL v : INT := 100; END_VAR",
            },
          ],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "qualified_only_gvl_own_names",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.SUM.get() << " " << p.VIAPTR.get() << " " << p.LEN.get()
              << " " << p.BOTH.get() << " " << p.ST.get() << std::endl;
    return 0;
}
`,
      });
      // 3 + 6 + 7, v = 7, 'abc', 100 + 100 + 7, Run = 5
      expect(stdout).toBe("16 7 3 207 5");
    });

    it("prefers an enumeration target's value and its own list's name", () => {
      const r = compile(
        `TYPE E : (Idle, Run, Stop); END_TYPE
TYPE ST_E : STRUCT e : E; END_STRUCT END_TYPE
TYPE ST_D : STRUCT d : INT := GVL.K; END_STRUCT END_TYPE
FUNCTION_BLOCK FB_A
METHOD PUBLIC Get : INT
Get := 8;
END_METHOD
END_FUNCTION_BLOCK
{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT N : INT := 3; K : INT := N * 2; END_VAR
{attribute 'qualified_only'}
VAR_GLOBAL
Run : E := Stop;
bare : E := Run;
field : ST_E := (e := Run);
Go : INT := 1;
inlined : (Go, Off) := Go;
w : INT := 1;
z : INT := w;
nested : ARRAY[0..1] OF ARRAY[1..N] OF INT := [[1, 2, N], [4, 5, K]];
kind : (Low := N, High) := High;
f : FB_A;
got : INT := f.Get();
END_VAR
PROGRAM Main
VAR a : INT; b : INT; c : INT; d : INT; e1 : INT; g : INT; h : INT; k : INT; dflt : ST_D; END_VAR
a := GVL.bare;
b := GVL.field.e;
c := GVL.inlined;
d := GVL.z;
e1 := GVL.nested[0][3] + GVL.nested[1][3];
g := GVL.kind;
h := GVL.got;
k := dflt.d;
END_PROGRAM
`,
        {
          fileName: "GVL.st",
          headerFileName: "generated.hpp",
          features: ["+named_global_lists", "+array_of_arrays"],
          additionalSources: [
            {
              fileName: "C.st",
              source: "VAR_GLOBAL CONSTANT N : INT := 1; END_VAR",
            },
          ],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "qualified_only_gvl_precedence",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.A.get() << " " << p.B.get() << " " << p.C.get() << " "
              << p.D.get() << " " << p.E1.get() << " " << p.G.get() << " "
              << p.H.get() << " " << p.K.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("1 1 0 1 9 4 8 6");
    });
  },
);
