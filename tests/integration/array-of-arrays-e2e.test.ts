// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: an array of arrays (`ARRAY[0..2] OF ARRAY[0..1] OF INT`) declared in
 * every place a type is written, read and written as `a[i][j]`, initialized,
 * passed, measured by SIZEOF, range-checked at run time, and exported by a
 * library a program uses. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const PROGRAM = `TYPE T_POINT : STRUCT x : INT; y : INT; END_STRUCT END_TYPE
TYPE T_GRID : ARRAY[1..2] OF ARRAY[0..2] OF INT; END_TYPE
TYPE T_S : STRUCT
  m : ARRAY[0..1] OF ARRAY[0..1] OF INT := [[1,2],[3,4]];
  pts : ARRAY[0..1] OF ARRAY[0..1] OF T_POINT;
END_STRUCT END_TYPE
VAR_GLOBAL
  g : ARRAY[0..1] OF ARRAY[0..2] OF DINT := [[10,11,12],[20,21,22]];
END_VAR
FUNCTION_BLOCK FB_C
VAR_INPUT k : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
VAR m : ARRAY[0..1] OF ARRAY[0..1] OF INT := [2([5,6])]; END_VAR
q := k + m[1][1];
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_H
VAR h : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
METHOD Put : INT
VAR_INPUT vi : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR_OUTPUT vo : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR_IN_OUT vio : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
h := vi; vo := vi; vo[1][1] := 99; vio[0][0] := vio[0][0] + 1; Put := h[1][0];
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F_SUM : DINT
VAR_INPUT a : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR_OUTPUT o : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR_IN_OUT io : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR i, j : INT; END_VAR
FOR i := 0 TO 1 DO FOR j := 0 TO 1 DO F_SUM := F_SUM + a[i][j]; END_FOR; END_FOR;
o := a; o[0][1] := 77; io[1][1] := 55;
END_FUNCTION
FUNCTION F_VLA : DINT
VAR_IN_OUT v : ARRAY[*] OF ARRAY[0..1] OF INT; END_VAR
F_VLA := UPPER_BOUND(v, 1) * 100 + v[UPPER_BOUND(v, 1)][1];
END_FUNCTION
PROGRAM MAIN
VAR
  a : ARRAY[0..2] OF ARRAY[0..1] OF INT := [[1,2],[3,4],[5,6]];
  r : ARRAY[0..2] OF ARRAY[0..1] OF INT := [3([7,8])];
  d3 : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..2] OF SINT := [[[1,2,3],[4,5,6]],[[7,8,9],[10,11,12]]];
  gr : T_GRID := [[1,2,3],[4,5,6]];
  s : T_S;
  fbs : ARRAY[0..1] OF ARRAY[0..1] OF FB_C;
  h : FB_H;
  m2, o2, io2 : ARRAY[0..1] OF ARRAY[0..1] OF INT := [[1,2],[3,4]];
  i : INT := 1;
  n1, n2, n3, n4, n5, n6, n7, n8, n9, n10 : DINT;
END_VAR
VAR_EXTERNAL g : ARRAY[0..1] OF ARRAY[0..2] OF DINT; END_VAR
a[i][1] := 42;
n1 := a[0][0] * 1000 + a[1][1] * 10 + a[2][1];
n2 := r[2][0] * 10 + r[0][1];
n3 := d3[1][0][2] * 100 + d3[0][1][0];
n4 := gr[2][1] * 10 + g[1][2];
s.pts[1][0].x := 8;
n5 := s.m[1][0] * 100 + s.pts[1][0].x;
fbs[1][0](k := 3);
n6 := fbs[1][0].q;
n7 := h.Put(vi := m2, vo => o2, vio := io2) * 1000 + o2[1][1] * 10 + io2[0][0];
n8 := F_SUM(a := m2, o => o2, io := io2) * 100 + o2[0][1];
n9 := F_VLA(a) * 1000 + io2[1][1];
n10 := UDINT_TO_DINT(SIZEOF(a)) * 100 + UDINT_TO_DINT(SIZEOF(d3));
END_PROGRAM
`;

const LIB_A = `TYPE T_LGRID : ARRAY[0..1] OF ARRAY[0..2] OF INT; END_TYPE
TYPE T_LS : STRUCT m : ARRAY[0..1] OF ARRAY[0..1] OF DINT; END_STRUCT END_TYPE
VAR_GLOBAL
  gl : ARRAY[0..1] OF ARRAY[0..1] OF INT := [[1,2],[3,4]];
END_VAR
FUNCTION_BLOCK FB_L
VAR_INPUT k : INT; END_VAR
VAR_OUTPUT q : DINT; END_VAR
VAR m : ARRAY[0..1] OF ARRAY[0..1] OF INT := [[5,6],[7,8]]; END_VAR
q := m[1][0] + k;
END_FUNCTION_BLOCK
FUNCTION F_LSUM : DINT
VAR_IN_OUT io : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR_INPUT g : T_LGRID; END_VAR
F_LSUM := io[0][0] + io[1][1] + g[1][2];
io[0][1] := 70;
END_FUNCTION
`;

const LIB_B = `FUNCTION F_L2 : DINT
VAR_IN_OUT io : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
F_L2 := io[1][0];
END_FUNCTION
`;

const LIB_C = `FUNCTION_BLOCK FB_M
VAR h : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
METHOD Put : INT
VAR_INPUT vi : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
VAR_IN_OUT vio : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
h := vi; vio[0][0] := vio[0][0] + 1; Put := h[1][0];
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F_R3 : ARRAY[0..1] OF ARRAY[0..1] OF INT
F_R3[1][1] := 5;
END_FUNCTION
`;

const USE = `PROGRAM MAIN
VAR
  f : FB_L;
  a : ARRAY[0..1] OF ARRAY[0..1] OF INT := [[10,20],[30,40]];
  g : T_LGRID := [[1,2,3],[4,5,6]];
  s : T_LS;
  n1, n2, n3 : DINT;
END_VAR
f(k := 1);
n1 := f.q;
n2 := F_LSUM(io := a, g := g) * 100 + a[0][1];
s.m[1][1] := 9;
n3 := gl[1][0] * 10 + s.m[1][1] + F_L2(io := a) * 1000;
END_PROGRAM
PROGRAM USE3
VAR
  m : FB_M;
  a : ARRAY[0..1] OF ARRAY[0..1] OF INT := [[10,20],[30,40]];
  b : ARRAY[0..1] OF ARRAY[0..1] OF INT;
  n1 : DINT;
END_VAR
n1 := m.Put(vi := a, vio := a);
b := F_R3();
n1 := n1 * 100 + a[0][0] + b[1][1] * 1000;
END_PROGRAM
`;

const FAULT = `PROGRAM MAIN
VAR a : ARRAY[0..2] OF ARRAY[0..1] OF INT; i : INT := 1; j : INT := 2; END_VAR
a[i][1] := 1;
a[i][j] := 1;
END_PROGRAM
`;

const MODES: Array<[string, Parameters<typeof compile>[1]]> = [
  ["default", {}],
  ["strict", { strict: true }],
  [
    "vendor profile",
    {
      dialect: {
        id: "vendor-a",
        name: "vendor-a",
        extends: "iec-3",
        features: ["pointer_to", "array_of_arrays"],
        semantics: {},
      },
    },
  ],
];

describe.skipIf(!hasGpp)("S20 item 94: arrays of arrays end to end", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-aoa-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(MODES)(
    "builds and runs every declaration site (%s)",
    (name, options) => {
      const r = compile(PROGRAM, {
        ...options,
        headerFileName: "generated.hpp",
      });
      expect(r.errors).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `aoa_${name.replace(/ /g, "_")}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.N1 << " " << (int)p.N2 << " " << (int)p.N3 << " "
            << (int)p.N4 << " " << (int)p.N5 << " " << (int)p.N6 << " "
            << (int)p.N7 << " " << (int)p.N8 << " " << (int)p.N9 << " "
            << (int)p.N10 << std::endl;
  return 0;
}
`,
      });
      expect(out).toBe("1426 78 904 72 308 9 3992 1077 206055 1212");
    },
  );

  it("faults on an inner index out of bounds, naming the line", () => {
    const r = compile(FAULT, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "aoa_fault",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  try { p.run(); } catch (const std::exception& e) { std::cout << e.what(); }
  std::cout << " " << (int)p.A[1][1] << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("Array index out of bounds: 2 in MAIN, line 4 1");
  });

  it("uses arrays of arrays two libraries export", () => {
    const libDir = path.join(tempDir, "libs");
    fs.mkdirSync(libDir, { recursive: true });
    for (const [source, name] of [
      [LIB_A, "laoa"],
      [LIB_B, "l2"],
      [LIB_C, "l3"],
    ] as const) {
      const lib = compileStlib([{ source, fileName: `${name}.st` }], {
        name,
        version: "1.0.0",
        namespace: name,
      });
      expect(lib.errors).toEqual([]);
      fs.writeFileSync(
        path.join(libDir, `${name}.stlib`),
        JSON.stringify(lib.archive),
      );
    }
    const r = compile(USE, {
      libraries: discoverStlibs(libDir),
      headerFileName: "generated.hpp",
    });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "aoa_libs",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  strucpp::Program_USE3 q;
  p.run();
  q.run();
  std::cout << (int)p.N1 << " " << (int)p.N2 << " " << (int)p.N3 << " "
            << (int)q.N1 << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("8 5670 30039 8011");
  });

  it("keeps each POU's and each library's constants apart (review)", () => {
    const libDir = path.join(tempDir, "libs-const");
    fs.mkdirSync(libDir, { recursive: true });
    const lib = compileStlib(
      [
        {
          source: `VAR_GLOBAL CONSTANT N : INT := 2; L : INT := 3; END_VAR
FUNCTION F_L : DINT
VAR_IN_OUT io : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
F_L := UPPER_BOUND(io[0][0], 1);
END_FUNCTION
FUNCTION F_S : DINT
VAR_IN_OUT io : ARRAY[0..1] OF ARRAY[0..1] OF STRING(L); END_VAR
F_S := LEN(io[0][0]);
END_FUNCTION`,
          fileName: "lconst.st",
        },
      ],
      { name: "lconst", version: "1.0.0", namespace: "lconst" },
    );
    expect(lib.errors).toEqual([]);
    fs.writeFileSync(
      path.join(libDir, "lconst.stlib"),
      JSON.stringify(lib.archive),
    );
    const r = compile(
      `VAR_GLOBAL CONSTANT L : INT := 10; END_VAR
FUNCTION_BLOCK FB_A
VAR CONSTANT N : INT := 2; END_VAR
VAR a : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
VAR_OUTPUT u : DINT; END_VAR
a[0][0][2] := 5;
u := UPPER_BOUND(a[0][0], 1);
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B
VAR CONSTANT N : INT := 5; END_VAR
VAR b : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
VAR_OUTPUT u : DINT; END_VAR
b[1][1][5] := 7;
u := UPPER_BOUND(b[0][0], 1) * 10 + b[1][1][5];
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_C
VAR CONSTANT N : INT := 4; L : INT := 6; END_VAR
VAR c : ARRAY[0..1] OF ARRAY[0..1] OF ARRAY[0..N] OF INT;
  s : ARRAY[0..1] OF ARRAY[0..1] OF STRING(L); END_VAR
VAR_OUTPUT u : DINT; END_VAR
c[1][1][4] := 1;
s[0][0] := 'abcdefgh';
u := UPPER_BOUND(c[0][0], 1) * 10 + LEN(s[0][0]);
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR fa : FB_A; fb : FB_B; fc : FB_C;
  t : ARRAY[0..1] OF ARRAY[0..1] OF STRING(L);
  n1, n2, n3, n4 : DINT;
END_VAR
fa(); fb(); fc();
t[0][0] := 'abcdefgh';
n1 := fa.u; n2 := fb.u; n3 := fc.u; n4 := LEN(t[0][0]);
END_PROGRAM`,
      { libraries: discoverStlibs(libDir), headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "aoa_constants",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.N1 << " " << (int)p.N2 << " " << (int)p.N3 << " "
            << (int)p.N4 << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("2 57 46 8");
  });

  it("passes a program's own arrays to a library and assigns between them (second review)", () => {
    const libDir = path.join(tempDir, "libs-io");
    fs.mkdirSync(libDir, { recursive: true });
    const lib = compileStlib(
      [
        {
          source: `VAR_GLOBAL CONSTANT K : INT := 2; END_VAR
VAR_GLOBAL gl : ARRAY[0..1] OF ARRAY[0..K] OF INT := [[1,2,3],[4,5,6]]; END_VAR
FUNCTION_BLOCK FB_IO
VAR_INPUT vi : ARRAY[0..1] OF ARRAY[0..K] OF INT; END_VAR
VAR_IN_OUT vio : ARRAY[0..1] OF ARRAY[0..2] OF INT; END_VAR
VAR_OUTPUT vo : ARRAY[0..1] OF ARRAY[0..2] OF INT; q : DINT; END_VAR
vo := vi; vo[0][0] := 9; vio[1][2] := vio[1][2] + vi[1][1]; q := vi[0][2];
END_FUNCTION_BLOCK`,
          fileName: "lio.st",
        },
      ],
      { name: "lio", version: "1.0.0", namespace: "lio" },
    );
    expect(lib.errors).toEqual([]);
    fs.writeFileSync(
      path.join(libDir, "lio.stlib"),
      JSON.stringify(lib.archive),
    );
    const r = compile(
      `PROGRAM MAIN
VAR
  f : FB_IO;
  a : ARRAY[0..1] OF ARRAY[0..2] OF INT := [[10,20,30],[40,50,60]];
  b : ARRAY[0..1] OF ARRAY[0..2] OF INT;
  c : ARRAY[0..1] OF ARRAY[0..2] OF INT;
  n1, n2, n3 : DINT;
END_VAR
b := gl;
gl := a;
f(vi := a, vio := b);
c := f.vo;
n1 := f.q * 100 + b[1][2];
n2 := c[0][0] * 1000 + c[1][1];
n3 := gl[1][0] * 10 + b[0][0];
END_PROGRAM`,
      { libraries: discoverStlibs(libDir), headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "aoa_lib_io",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.N1 << " " << (int)p.N2 << " " << (int)p.N3 << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("3056 9050 401");
  });

  it("resolves elements in their own scope: inherited, external, across POUs (third review)", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT N : INT := 9; END_VAR
VAR_GLOBAL g : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
FUNCTION_BLOCK Base
VAR CONSTANT N : INT := 2; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR_IN_OUT io : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
VAR_INPUT vi : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
VAR_OUTPUT vo : ARRAY[0..1] OF ARRAY[0..N] OF INT; u : DINT; END_VAR
vo := vi; io[1][2] := vi[1][2] + 1; u := UPPER_BOUND(vo[0], 1);
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR_EXTERNAL g : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
VAR CONSTANT J : INT := 2; END_VAR
VAR x, y, z : ARRAY[0..1] OF ARRAY[0..J] OF INT; d : Derived; n1, n2 : DINT; END_VAR
x[1][2] := 5;
g[1][9] := 4;
d(io := y, vi := x, vo => z);
x := y;
n1 := x[1][2] * 100 + z[1][2] * 10 + d.u;
n2 := g[1][9] * 10 + UPPER_BOUND(g[0], 1);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "aoa_scopes",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.N1 << " " << (int)p.N2 << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("652 49");
  });

  it("matches a VAR_EXTERNAL spelled otherwise than its global (fourth review)", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
VAR_GLOBAL g : ARRAY[0..1] OF ARRAY[0..N] OF INT; h : ARRAY[0..1] OF ARRAY[0..3] OF INT; END_VAR
PROGRAM MAIN
VAR CONSTANT K2 : INT := 3; END_VAR
VAR_EXTERNAL g : ARRAY[0..1] OF ARRAY[0..K2] OF INT; h : ARRAY[0..1] OF ARRAY[0..N] OF INT; END_VAR
VAR n : DINT; END_VAR
g[1][3] := 7; h[1][3] := 8;
n := UPPER_BOUND(g[0], 1) * 1000 + UPPER_BOUND(h[0], 1) * 100 + g[1][3] * 10 + h[1][3];
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "aoa_external",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.N << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("3378");
  });

  it("refuses a library's array of arrays under iec-3", () => {
    const lib = compileStlib([{ source: LIB_B, fileName: "l2.st" }], {
      name: "l2",
      version: "1.0.0",
      namespace: "l2",
      dialect: "iec-3",
    });
    expect(lib.errors.map((e) => e.message)).toEqual([
      "ARRAY[0..1] OF INT as the element type of an ARRAY is not IEC 61131-3 Ed. 3: an element type is a type name; declare it as a TYPE",
    ]);
  });
});
