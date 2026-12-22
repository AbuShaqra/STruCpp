// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * E2E for a PROPERTY returning REFERENCE TO ARRAY: reads, writes, indexing,
 * whole-array assignment, ADR/REF, call binding, interface dispatch, aliases,
 * a library property and a SET accessor.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)(
  "PROPERTY returning REFERENCE TO ARRAY - g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-prop-arr-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs FB property reads, writes, indexing, whole arrays and calls", () => {
      const r = compile(
        `TYPE S : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR PUBLIC arr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBS
VAR PUBLIC arr : ARRAY[0..1] OF S := [(x := 4), (x := 5)]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..1] OF S
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION Sum3 : INT
VAR_INPUT p : REFERENCE TO ARRAY[0..2] OF INT; END_VAR
Sum3 := p[0] + p[1] + p[2];
END_FUNCTION
FUNCTION Bump : INT
VAR_IN_OUT a : ARRAY[0..2] OF INT; END_VAR
a[2] := a[2] + 1;
Bump := a[2];
END_FUNCTION
PROGRAM Main
VAR
  fb : FB; fs : FBS; a : ARRAY[0..2] OF INT := [10, 20, 30];
  b : ARRAY[0..2] OF INT; p : POINTER TO ARRAY[0..2] OF INT;
  rf : REF_TO ARRAY[0..2] OF INT;
  r1, r2, r3, r4, r5, r6, r7, r8, r9, r10 : INT;
END_VAR
r1 := fb.P[1];
fb.P[2] := 9;
r2 := fb.P[2];
fb.P := a;
r3 := fb.P[1];
b := fb.P;
r4 := Sum3(fb.P);
fb.P := b;
r5 := Bump(fb.P);
r6 := fb.arr[2];
p := ADR(fb.P);
rf := REF(fb.P);
p^[0] := 7;
rf^[1] := 8;
r7 := fb.arr[0] * 10 + fb.arr[1];
r8 := fs.P[1].x;
fs.P[0].x := 9;
r9 := fs.P[0].x;
r10 := r1 + r2;
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "prop_ref_array_basic",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R1) << " " << TO_DINT(m.R2) << " "
              << TO_DINT(m.R3) << " " << TO_DINT(m.R4) << " "
              << TO_DINT(m.R5) << " " << TO_DINT(m.R6) << " "
              << TO_DINT(m.R7) << " " << TO_DINT(m.R8) << " "
              << TO_DINT(m.R9) << " " << TO_DINT(m.R10) << std::endl;
    return 0;
}
`,
      });
      // r1=2, r2=9, r3=20, r4=60, r5=31, r6=31, r7=78, r8=5, r9=9, r10=11
      expect(stdout).toBe("2 9 20 60 31 31 78 5 9 11");
    });

    it("runs an alias property, multi-dimensional and array-of-arrays properties", () => {
      const r = compile(
        `TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
FUNCTION_BLOCK FB
VAR PUBLIC arr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROPERTY P : RA
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Multi
VAR PUBLIC arr : ARRAY[0..1, 0..2] OF INT := [1, 2, 3, 4, 5, 6]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..1, 0..2] OF INT
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Nested
VAR PUBLIC arr : ARRAY[0..1] OF ARRAY[0..2] OF INT := [[1, 2, 3], [4, 5, 6]]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..1] OF ARRAY[0..2] OF INT
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; m : Multi; n : Nested; r1, r2, r3 : INT; END_VAR
fb.P[1] := 7;
r1 := fb.P[1];
m.P[1, 2] := 9;
r2 := m.P[1, 2];
n.P[1][1] := 8;
r3 := n.P[0][1] * 10 + n.P[1][1];
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "prop_ref_array_alias_multi",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R1) << " " << TO_DINT(m.R2) << " "
              << TO_DINT(m.R3) << std::endl;
    return 0;
}
`,
      });
      // r1=7, r2=9, r3=28
      expect(stdout).toBe("7 9 28");
    });

    it("runs interface dispatch, inheritance and the SET accessor", () => {
      const r = compile(
        `INTERFACE I
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Base
VAR PUBLIC arr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base IMPLEMENTS I
METHOD Bump
  P[1] := P[1] + 10;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK SetterFB
VAR PUBLIC arr : ARRAY[0..2] OF INT := [1, 2, 3]; v : INT := 0; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET P REF= arr; END_GET
SET arr := P; END_SET
END_PROPERTY
PROPERTY N : REFERENCE TO INT
GET N REF= v; END_GET
SET v := N; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; itf : I; sfb : SetterFB; a : ARRAY[0..2] OF INT := [7, 8, 9];
  r1, r2, r3, r4, r5, r6 : INT; END_VAR
d.Bump();
itf := d;
itf.P[2] := 4;
r1 := d.P[1];
r2 := d.P[2];
r3 := itf.P[1] * 10 + itf.P[2];
sfb.P := a;
r4 := sfb.P[2];
sfb.P[1] := 3;
r5 := sfb.arr[1];
sfb.N := 4;
sfb.N.0 := TRUE;
r6 := sfb.v;
END_PROGRAM
`,
        { headerFileName: "generated.hpp", features: ["+property"] },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "prop_ref_array_iface_set",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R1) << " " << TO_DINT(m.R2) << " "
              << TO_DINT(m.R3) << " " << TO_DINT(m.R4) << " "
              << TO_DINT(m.R5) << " " << TO_DINT(m.R6) << std::endl;
    return 0;
}
`,
      });
      // r1=12, r2=4, r3=124, r4=9, r5=3, r6=5
      expect(stdout).toBe("12 4 124 9 3 5");
    });

    it("runs a library FB and interface property", () => {
      const built = compileStlib(
        [
          {
            fileName: "L.st",
            source: `TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
TYPE A : ARRAY[0..2] OF INT; END_TYPE
INTERFACE I
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK LFB IMPLEMENTS I
VAR PUBLIC arr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROPERTY P : RA
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK LFB2
VAR PUBLIC arr : A := [4, 5, 6]; END_VAR
PROPERTY P : REFERENCE TO A
GET P REF= arr; END_GET
SET arr := P; END_SET
END_PROPERTY
END_FUNCTION_BLOCK`,
          },
        ],
        {
          name: "L",
          version: "1.0.0",
          namespace: "l",
          features: ["+property"],
        },
      );
      expect(built.errors).toEqual([]);
      const r = compile(
        `PROGRAM Main
VAR fb : LFB; fb2 : LFB2; itf : I; a : ARRAY[0..2] OF INT := [7, 8, 9];
  r1, r2, r3, r4 : INT; END_VAR
fb.P[1] := 7;
r1 := fb.P[1];
itf := fb;
itf.P[2] := 8;
r2 := fb.arr[2];
r3 := itf.P[0] * 100 + itf.P[1] * 10 + itf.P[2];
fb2.P := a;
r4 := fb2.P[1];
END_PROGRAM
`,
        {
          headerFileName: "generated.hpp",
          features: ["+property"],
          libraries: [built.archive!],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "prop_ref_array_library",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R1) << " " << TO_DINT(m.R2) << " "
              << TO_DINT(m.R3) << " " << TO_DINT(m.R4) << std::endl;
    return 0;
}
`,
      });
      // r1=7, r2=8, r3=178, r4=8
      expect(stdout).toBe("7 8 178 8");
    });

    it("evaluates the indexed object of a property bit write once", () => {
      const r = compile(
        `VAR_GLOBAL cnt : INT := 0; END_VAR
FUNCTION Next : INT
cnt := cnt + 1;
Next := cnt - 1;
END_FUNCTION
FUNCTION_BLOCK ES
VAR PUBLIC v : INT := 0; END_VAR
PROPERTY P : REFERENCE TO INT
GET P REF= v; END_GET
SET v := P; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR es : ARRAY[0..1] OF ES; r1, r2, r3 : INT; END_VAR
es[Next()].P.0 := TRUE;
r1 := cnt;
r2 := es[0].v;
r3 := es[1].v;
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        timeout: 15000,
        testName: "prop_bit_write_once",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << TO_DINT(m.R1) << " " << TO_DINT(m.R2) << " "
              << TO_DINT(m.R3) << std::endl;
    return 0;
}
`,
      });
      // r1=1 (one Next() call), r2=1 (bit 0 set), r3=0
      expect(stdout).toBe("1 1 0");
    });
  },
);
