// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: two group archives that share FUNCTION, FUNCTION_BLOCK, TYPE,
 * INTERFACE and global names load side by side through the loader, the
 * generated C++ builds with g++ (no duplicate symbols) and runs, in either
 * archive order and each archive alone.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile,
  compileLibraries,
  loadStlibFromString,
} from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const ON = { features: ["+library_namespaces"] };

describe.skipIf(!hasGpp)("shared group declarations — g++ e2e", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-shared-decl-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const group = () =>
    compileLibraries(
      {
        libraries: [
          { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
          { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
        ],
      },
      [
        {
          library: "LibA",
          fileName: "a.st",
          source: `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Shared IMPLEMENTS I_Shared
METHOD M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL G_Shared : INT := 7; END_VAR
FUNCTION F_Shared : INT
F_Shared := 10;
END_FUNCTION
FUNCTION H_A : INT
H_A := Nsb.F_Shared() + 1;
END_FUNCTION
`,
        },
        {
          library: "LibB",
          fileName: "b.st",
          source: `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Shared IMPLEMENTS I_Shared
METHOD M : INT M := 2; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL G_Shared : INT := 9; END_VAR
FUNCTION F_Shared : INT
F_Shared := 20;
END_FUNCTION
FUNCTION H_B : INT
H_B := Nsa.F_Shared() + 2;
END_FUNCTION
`,
        },
      ],
      ON,
    );

  const run = (
    archives: StlibArchive[],
    program: string,
    testName: string,
  ): string => {
    const compiled = compile(program, { libraries: archives, ...ON });
    expect(compiled.errors).toEqual([]);
    expect(compiled.success).toBe(true);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: compiled.headerCode,
      cppCode: compiled.cppCode,
      testName,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
    }).trim();
  };

  const PROGRAM = `PROGRAM Main
VAR
  ta : Nsa.T_Shared;
  tb : Nsb.T_Shared;
  fa : Nsa.FB_Shared;
  fb : Nsb.FB_Shared;
  ia : Nsa.I_Shared;
  ib : Nsb.I_Shared;
  r : INT;
END_VAR
ta.v := Nsa.G_Shared;
tb.v := Nsb.G_Shared + G_Shared;
fa();
fb();
ia := fa;
ib := fb;
r := Nsa.F_Shared() + Nsb.F_Shared() + F_Shared()
   + fa.M() + fb.M() + ta.v + tb.v + Nsa.H_A() + Nsb.H_B();
END_PROGRAM
`;

  it("loads both archives in either order, builds and runs with no duplicate symbols", () => {
    const result = group();
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const loaded = [a, b].map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const first = loaded[0]!;
    const second = loaded[1]!;
    // LibA first: bare F_Shared = 10, bare G_Shared = 7.
    expect(run([first, second], PROGRAM, "shared_group_ab")).toBe("99");
    // LibB first: bare F_Shared = 20, bare G_Shared = 9.
    expect(run([second, first], PROGRAM, "shared_group_ba")).toBe("111");
  });

  it("works with each archive loaded alone", () => {
    const result = group();
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const alone = (archive: StlibArchive, ns: string, value: string) => {
      const loaded = loadStlibFromString(
        JSON.stringify(archive),
        archive.manifest.name,
      );
      const program = `PROGRAM Main
VAR t : ${ns}.T_Shared; fb : ${ns}.FB_Shared; i : ${ns}.I_Shared; r : INT; END_VAR
t.v := ${ns}.G_Shared;
fb();
i := fb;
r := t.v + fb.M() + ${ns}.F_Shared() + F_Shared();
END_PROGRAM
`;
      expect(run([loaded], program, `shared_group_${ns}`)).toBe(value);
    };
    // 7 + 1 + 10 + 10 = 28
    alone(a, "Nsa", "28");
    // 9 + 2 + 20 + 20 = 51
    alone(b, "Nsb", "51");
  });

  it("a test build with both archives keeps one declaration per name and compiles", () => {
    const result = group();
    expect(result.errors).toEqual([]);
    const compiled = compile(
      `PROGRAM Main
VAR r : INT; END_VAR
r := Nsa.F_Shared() + Nsb.F_Shared() + F_Shared();
END_PROGRAM
`,
      { libraries: result.archives, isTestBuild: true, ...ON },
    );
    expect(compiled.errors).toEqual([]);
    expect(compiled.success).toBe(true);
    expect(compiled.headerCode).toContain("F_SHARED__NSA");
    expect(compiled.headerCode).toContain("F_SHARED__NSB");
  });

  it("builds and runs shared aliases, enum aliases, EXTENDS, IMPLEMENTS and same-name global/type in both orders", () => {
    const result = compileLibraries(
      {
        libraries: [
          { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
          { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
        ],
      },
      [
        {
          library: "LibA",
          fileName: "a.st",
          source: `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
TYPE T_Alias : T_Shared; END_TYPE
TYPE E_Shared : (Red, Green); END_TYPE
TYPE E_Alias : E_Shared; END_TYPE
INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Shared IMPLEMENTS I_Shared
METHOD M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Child EXTENDS FB_Shared
VAR_OUTPUT p : INT; END_VAR
p := 11;
END_FUNCTION_BLOCK
VAR_GLOBAL T_Shared : INT := 7; END_VAR
VAR_GLOBAL CONSTANT G_Len : INT := 4; END_VAR
FUNCTION Make : T_Alias
VAR t : T_Alias; END_VAR
t.v := 3;
Make := t;
END_FUNCTION
FUNCTION UseE : E_Alias
UseE := E_Shared#Green;
END_FUNCTION
FUNCTION Size_A : INT
VAR s : STRING(G_Len); END_VAR
Size_A := SIZEOF(T_Shared) + SIZEOF(s);
END_FUNCTION
`,
        },
        {
          library: "LibB",
          fileName: "b.st",
          source: `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
TYPE T_Alias : T_Shared; END_TYPE
TYPE E_Shared : (Red, Green); END_TYPE
TYPE E_Alias : E_Shared; END_TYPE
INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Shared IMPLEMENTS I_Shared
METHOD M : INT M := 2; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Child EXTENDS FB_Shared
VAR_OUTPUT p : INT; END_VAR
p := 22;
END_FUNCTION_BLOCK
VAR_GLOBAL T_Shared : INT := 9; END_VAR
VAR_GLOBAL CONSTANT G_Len : INT := 6; END_VAR
FUNCTION Make : T_Alias
VAR t : T_Alias; END_VAR
t.v := 4;
Make := t;
END_FUNCTION
FUNCTION UseE : E_Alias
UseE := E_Shared#Red;
END_FUNCTION
FUNCTION Size_B : INT
VAR s : STRING(G_Len); END_VAR
Size_B := SIZEOF(T_Shared) + SIZEOF(s);
END_FUNCTION
`,
        },
      ],
      { features: ["+library_namespaces", "+vendor_operators"] },
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const loaded = [a, b].map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const program = `FUNCTION_BLOCK X EXTENDS Nsb.FB_Shared
VAR_OUTPUT p : INT; END_VAR
p := 5;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Y IMPLEMENTS I_Shared
METHOD M : INT M := 6; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  t : Nsa.T_Alias;
  e : Nsb.E_Alias;
  fb : Nsb.FB_Child;
  x : X;
  y : Y;
  i : I_Shared;
  j : Nsb.I_Shared;
  b : Nsb.FB_Shared;
  b2 : Nsb.FB_Shared;
  r : INT;
END_VAR
t := Nsa.Make();
e := Nsb.UseE();
fb();
x();
i := y;
j := fb;
b2 := b;
r := t.v + Nsa.T_Shared + Nsb.T_Shared + fb.M() + x.M() + x.p + i.M() + j.M()
   + Nsa.Size_A() + Nsb.Size_B();
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const compiled = compile(program, { libraries, ...ON });
      expect(compiled.errors).toEqual([]);
      expect(compiled.success).toBe(true);
      expect(compiled.headerCode).toContain(
        "class FB_CHILD__NSB : public FB_SHARED__NSB",
      );
      expect(compiled.headerCode).toContain("class X : public FB_SHARED__NSB");
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: compiled.headerCode,
        cppCode: compiled.cppCode,
        testName: "shared_decl_regressions",
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
      }).trim();
      // Fixed runtime values plus SIZEOF/STRING sizes, the same in both load
      // orders.
      expect(out).toBe("52");
    }
  });

  it("measures shared types with same-name globals in consumer SIZEOF in both orders", () => {
    const result = compileLibraries(
      {
        libraries: [
          { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
          { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
        ],
      },
      [
        {
          library: "LibA",
          fileName: "a.st",
          source: `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL T_Shared : INT := 7; END_VAR
`,
        },
        {
          library: "LibB",
          fileName: "b.st",
          source: `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL T_Shared : INT := 9; END_VAR
`,
        },
      ],
      ON,
    );
    expect(result.errors).toEqual([]);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const program = `PROGRAM Main
VAR r : INT; END_VAR
r := SIZEOF(Nsa.T_Shared) + SIZEOF(Nsb.T_Shared) + SIZEOF(T_Shared);
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const compiled = compile(program, {
        libraries,
        ...ON,
        features: ["+library_namespaces", "+vendor_operators"],
      });
      expect(compiled.errors).toEqual([]);
      expect(compiled.success).toBe(true);
      expect(compiled.cppCode).toContain(
        "iec_size_of_type<::strucpp::T_SHARED__NSA>",
      );
      expect(compiled.cppCode).toContain(
        "iec_size_of_type<::strucpp::T_SHARED__NSB>",
      );
      expect(compiled.cppCode).not.toContain("IEC_SIZEOF(T_SHARED__NS");
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: compiled.headerCode,
        cppCode: compiled.cppCode,
        testName: "sizeof_shared_types",
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
      }).trim();
      expect(out).toBe("6");
    }
  });

  it("runs inherited FB member shadowing and enum dot literals beside same-name globals in both orders", () => {
    const result = compileLibraries(
      {
        libraries: [
          { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
          { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
        ],
      },
      [
        {
          library: "LibA",
          fileName: "a.st",
          source: `TYPE E_Shared : (Red, Green); END_TYPE
VAR_GLOBAL E_Shared : INT := 7; END_VAR
VAR_GLOBAL G_Shared : INT := 5; END_VAR
FUNCTION M : INT
M := 100;
END_FUNCTION
FUNCTION_BLOCK FB_Base
VAR G_Shared : INT := 3; END_VAR
METHOD M : INT
M := 4;
END_METHOD
END_FUNCTION_BLOCK
`,
        },
        {
          library: "LibB",
          fileName: "b.st",
          source: `TYPE E_Shared : (Red, Green); END_TYPE
VAR_GLOBAL E_Shared : INT := 9; END_VAR
VAR_GLOBAL G_Shared : INT := 6; END_VAR
FUNCTION M : INT
M := 200;
END_FUNCTION
FUNCTION_BLOCK FB_Base
VAR G_Shared : INT := 30; END_VAR
METHOD M : INT
M := 40;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Child EXTENDS Nsa.FB_Base
VAR_OUTPUT o : INT; END_VAR
o := G_Shared + M();
END_FUNCTION_BLOCK
FUNCTION UseE : E_Shared
UseE := E_Shared.Green;
END_FUNCTION
`,
        },
      ],
      ON,
    );
    expect(result.errors).toEqual([]);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const program = `TYPE S : STRUCT
  e : E_Shared := E_Shared.Green;
END_STRUCT; END_TYPE
PROGRAM Main
VAR
  c : Nsb.FB_Child;
  s : S;
  e : Nsa.E_Shared;
  b1 : BOOL;
  b2 : BOOL;
  r : INT;
END_VAR
c();
e := Nsa.E_Shared.Green;
b1 := Nsa.E_Shared.Green = Nsa.E_Shared#Green;
b2 := (E_Shared.Red = E_Shared#Red) AND (s.e = E_Shared.Green);
IF b1 AND b2 THEN
  r := c.o + Nsb.UseE();
ELSE
  r := -1;
END_IF
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const compiled = compile(program, { libraries, ...ON });
      expect(compiled.errors).toEqual([]);
      expect(compiled.success).toBe(true);
      expect(compiled.cppCode).toContain("G_SHARED");
      expect(compiled.cppCode).toContain("M()");
      expect(compiled.cppCode).toContain("E_SHARED__NSA::GREEN");
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: compiled.headerCode,
        cppCode: compiled.cppCode,
        testName: "inherited_enum_dot",
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
      }).trim();
      // c.o = inherited 3 + 4; Nsb.UseE() = 1 -> 8.
      expect(out).toBe("8");
    }
  });
  it("runs shared REFERENCE TO ARRAY aliases qualified and bare, in both orders and alone", () => {
    const OPTS = {
      features: ["+reference_to", "+ref_assign", "+library_namespaces"],
    };
    const source = (end: number) =>
      `TYPE RA : REFERENCE TO ARRAY[0..${end}] OF INT; END_TYPE
`;
    const result = compileLibraries(
      {
        libraries: [
          { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
          { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
        ],
      },
      [
        { library: "LibA", fileName: "a.st", source: source(2) },
        { library: "LibB", fileName: "b.st", source: source(3) },
      ],
      OPTS,
    );
    expect(result.errors).toEqual([]);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const both = `PROGRAM Main
VAR
  a2 : ARRAY[0..2] OF INT;
  a3 : ARRAY[0..3] OF INT;
  ra : Nsa.RA;
  rb : Nsb.RA;
  r : INT;
END_VAR
a2[1] := 2;
a2[2] := 3;
a3[1] := 4;
a3[3] := 7;
ra REF= a2;
rb REF= a3;
r := ra[1] + ra[2] + rb[1] + rb[3];
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const compiled = compile(both, { libraries, ...OPTS });
      expect(compiled.errors).toEqual([]);
      expect(compiled.success).toBe(true);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: compiled.headerCode,
        cppCode: compiled.cppCode,
        testName: "shared_ref_array_alias",
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
      }).trim();
      expect(out).toBe("16");
    }
    for (const archive of loaded) {
      const ns = archive.manifest.stNamespace!;
      const end = ns === "Nsa" ? 2 : 3;
      const one = `PROGRAM Main
VAR
  a : ARRAY[0..${end}] OF INT;
  ra : ${ns}.RA;
  rb : RA;
  r : INT;
END_VAR
a[1] := 5;
a[${end}] := ${end + 10};
ra REF= a;
rb REF= a;
r := ra[1] + rb[${end}];
END_PROGRAM
`;
      const compiled = compile(one, { libraries: [archive], ...OPTS });
      expect(compiled.errors).toEqual([]);
      expect(compiled.success).toBe(true);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: compiled.headerCode,
        cppCode: compiled.cppCode,
        testName: `shared_ref_array_alias_${ns}`,
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
      }).trim();
      expect(out).toBe(String(5 + end + 10));
    }
  });

  it("runs consumer ARRAY bounds on shared and ordinary library constants in both orders and alone", () => {
    const group = compileLibraries(
      {
        libraries: [
          { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
          { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
        ],
      },
      [
        {
          library: "LibA",
          fileName: "a.st",
          source: "VAR_GLOBAL CONSTANT N_Len : INT := 3; END_VAR",
        },
        {
          library: "LibB",
          fileName: "b.st",
          source: "VAR_GLOBAL CONSTANT N_Len : INT := 4; END_VAR",
        },
      ],
      ON,
    );
    expect(group.errors).toEqual([]);
    const loaded = group.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const normal = compileLibraries(
      {
        libraries: [{ name: "Solo", stNamespace: "Nst", files: ["solo.st"] }],
      },
      [
        {
          library: "Solo",
          fileName: "solo.st",
          source: "VAR_GLOBAL CONSTANT M_Len : INT := 6; END_VAR",
        },
      ],
      ON,
    );
    expect(normal.errors).toEqual([]);
    const solo = loadStlibFromString(
      JSON.stringify(normal.archives[0]),
      normal.archives[0]!.manifest.name,
    );
    const both = `PROGRAM Main
VAR
  xa : ARRAY[0..Nsa.N_Len] OF INT;
  xb : ARRAY[0..Nsb.N_Len] OF INT;
  xm : ARRAY[0..Nst.M_Len] OF INT;
  r : INT;
END_VAR
xa[3] := 5;
xb[4] := 6;
xm[6] := 7;
r := xa[3] + xb[4] + xm[6];
END_PROGRAM
`;
    for (const libraries of [[...loaded, solo], [solo, ...loaded].reverse()]) {
      const compiled = compile(both, { libraries, ...ON });
      expect(compiled.errors).toEqual([]);
      expect(compiled.success).toBe(true);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: compiled.headerCode,
        cppCode: compiled.cppCode,
        testName: "shared_const_bounds",
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
      }).trim();
      expect(out).toBe("18");
    }
    for (const [archive, ns, end] of [
      [loaded[0]!, "Nsa", 3],
      [loaded[1]!, "Nsb", 4],
      [solo, "Nst", 6],
    ] as const) {
      const one = `PROGRAM Main
VAR
  x : ARRAY[0..${ns}.${ns === "Nst" ? "M_Len" : "N_Len"}] OF INT;
  y : ARRAY[0..${ns === "Nst" ? "M_Len" : "N_Len"}] OF INT;
  r : INT;
END_VAR
x[${end}] := 2;
y[${end}] := 3;
r := x[${end}] + y[${end}];
END_PROGRAM
`;
      const compiled = compile(one, { libraries: [archive], ...ON });
      expect(compiled.errors).toEqual([]);
      expect(compiled.success).toBe(true);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: compiled.headerCode,
        cppCode: compiled.cppCode,
        testName: `shared_const_bounds_${ns}`,
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
      }).trim();
      expect(out).toBe("5");
    }
  });

  it("runs top-level ACTION bodies with owner member shadowing in both orders", () => {
    const OPTS = {
      features: ["+library_namespaces", "+st_actions"],
    };
    const source = (
      value: number,
    ) => `VAR_GLOBAL G_Shared : INT := ${value}; END_VAR
FUNCTION_BLOCK FB_Owner
VAR_OUTPUT G_Shared : INT := ${value - 4}; END_VAR
END_FUNCTION_BLOCK
ACTION FB_Owner.Act
G_Shared := G_Shared * 3 + 1;
END_ACTION
`;
    const result = compileLibraries(
      {
        libraries: [
          { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
          { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
        ],
      },
      [
        { library: "LibA", fileName: "a.st", source: source(5) },
        { library: "LibB", fileName: "b.st", source: source(6) },
      ],
      OPTS,
    );
    expect(result.errors).toEqual([]);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const program = `PROGRAM Main
VAR oa : Nsa.FB_Owner; ob : Nsb.FB_Owner; r : INT; END_VAR
oa();
ob();
oa.Act();
ob.Act();
r := oa.G_Shared + ob.G_Shared + Nsa.G_Shared + Nsb.G_Shared;
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const compiled = compile(program, { libraries, ...OPTS });
      expect(compiled.errors).toEqual([]);
      expect(compiled.success).toBe(true);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: compiled.headerCode,
        cppCode: compiled.cppCode,
        testName: "shared_action_owner_shadow",
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
      }).trim();
      // A member 1->4, B member 2->7; shared globals 5+6 -> 22.
      expect(out).toBe("22");
    }
  });
});
