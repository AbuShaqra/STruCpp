// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 137: an enumeration value of one library hides another
 * library's TYPE of the same name. Libraries A (`..., Float`) and B
 * (`TYPE FLOAT : LREAL`), in either order, let a program and a third library
 * use FLOAT as a type and Float as a value. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
    dependencies,
  });
  expect(lib.errors).toEqual([]);
  return lib.archive!;
};

const A = "TYPE E_Mode : (Off, Float); END_TYPE\n";
const B =
  "TYPE FLOAT : LREAL; END_TYPE\nFUNCTION_BLOCK FB_T\nVAR_INPUT A : FLOAT; END_VAR END_FUNCTION_BLOCK\n";
const C = `VAR_GLOBAL gFloat : FLOAT := 2.5; END_VAR
FUNCTION FC : FLOAT
VAR a : FLOAT; END_VAR
a := gFloat;
FC := a;
END_FUNCTION
`;

const PROGRAM = `TYPE H : STRUCT f : FLOAT; END_STRUCT END_TYPE
PROGRAM MAIN
VAR
  a : FLOAT := 1.5;
  m : E_Mode := Float;
  h : H;
  f : FB_T;
END_VAR
a := a + 1;
IF m = Float THEN a := a + 10; END_IF
h.f := a;
f(A := h.f);
END_PROGRAM
`;

describe("S21 item 137: a library's enum value and another's TYPE of its name", () => {
  const A_LIB = () => library("la", A);
  const B_LIB = () => library("lb", B);

  it("compiles a program in either library order", () => {
    for (const libs of [
      [A_LIB(), B_LIB()],
      [B_LIB(), A_LIB()],
    ]) {
      const r = compile(PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: libs,
      });
      expect(r.errors).toEqual([]);
      // The alias, not the enum value, is the type
      expect(r.headerCode).toContain("FLOAT");
    }
  });

  it("records the type's library in a third library's chunk", () => {
    const a = A_LIB();
    const b = B_LIB();
    const g = library("lg", "VAR_GLOBAL Float : INT := 3; END_VAR");
    for (const deps of [
      [a, g, b],
      [b, g, a],
    ]) {
      const lib = compileStlib(
        [
          {
            source: `TYPE TC : STRUCT f : FLOAT; END_STRUCT END_TYPE
FUNCTION FC : INT
VAR e : E_Mode; END_VAR
e := Float;
FC := 1;
END_FUNCTION`,
            fileName: "lc.st",
          },
        ],
        {
          name: "lc",
          version: "1.0.0",
          namespace: "lc",
          dependencies: deps,
          features: ["library_namespaces"],
        },
      );
      expect(lib.errors).toEqual([]);
      const chunk = lib.archive?.chunks?.find(
        (c) => c.name.toUpperCase() === "TC",
      );
      expect(chunk?.deps).toContainEqual({ library: "lb", name: "FLOAT" });
    }
  });

  it("lowers SIZEOF of the type in either order", () => {
    const program = `PROGRAM MAIN
VAR x : FLOAT := 1.5; m : E_Mode := Float; n : ULINT; END_VAR
n := SIZEOF(FLOAT);
END_PROGRAM
`;
    for (const libs of [
      [A_LIB(), B_LIB()],
      [B_LIB(), A_LIB()],
    ]) {
      const r = compile(program, {
        headerFileName: "generated.hpp",
        libraries: libs,
      });
      expect(r.errors).toEqual([]);
      expect(r.cppCode).toContain("iec_size_of_type");
      expect(r.cppCode).not.toMatch(/IEC_SIZEOF\(/);
    }
  });

  it("keeps the type when a global of the name is also loaded", () => {
    const program = `PROGRAM MAIN
VAR x : FLOAT := 1.5; m : E_Mode := Float; END_VAR
x := x + 1.0;
END_PROGRAM
`;
    const g = library("lg", "VAR_GLOBAL Float : INT := 3; END_VAR");
    const r = compile(program, {
      headerFileName: "generated.hpp",
      libraries: [A_LIB(), g, B_LIB()],
      features: ["library_namespaces"],
    });
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("using FLOAT");
    expect(r.headerCode).not.toMatch(/IEC_INT FLOAT\s*[={]/);
  });

  it("keeps a library's SIZEOF dependency on a type", () => {
    const lib = compileStlib(
      [
        {
          source: `TYPE AL : LREAL; END_TYPE
FUNCTION FS : ULINT
VAR n : ULINT; END_VAR
n := SIZEOF(AL);
FS := n;
END_FUNCTION`,
          fileName: "ll.st",
        },
      ],
      { name: "ll", version: "1.0.0", namespace: "ll" },
    );
    expect(lib.errors).toEqual([]);
    const chunk = lib.archive?.chunks?.find((c) => c.name === "FS");
    expect(chunk?.deps).toContainEqual({ library: "ll", name: "AL" });
  });

  it("keeps a global a field reads when an enum member shares its name", () => {
    const e = library("le", "TYPE E : (Off, G); END_TYPE");
    const g = library(
      "lgs",
      "TYPE ST : STRUCT f : INT; END_STRUCT END_TYPE\nVAR_GLOBAL G : ST; END_VAR",
    );
    const program = `PROGRAM MAIN
VAR x : INT; END_VAR
x := G.f;
END_PROGRAM
`;
    for (const libs of [
      [e, g],
      [g, e],
    ]) {
      const r = compile(program, {
        headerFileName: "generated.hpp",
        libraries: libs,
      });
      expect(r.errors).toEqual([]);
      expect(r.headerCode).toContain("ST");
    }
    const third = compileStlib(
      [
        {
          source: `FUNCTION FC : INT
VAR x : INT; END_VAR
x := G.f;
FC := x;
END_FUNCTION`,
          fileName: "lc2.st",
        },
      ],
      {
        name: "lc2",
        version: "1.0.0",
        namespace: "lc2",
        dependencies: [e, g],
      },
    );
    expect(third.errors).toEqual([]);
    expect(
      third.archive?.chunks?.find((c) => c.name === "FC")?.deps,
    ).toContainEqual({ library: "lgs", name: "G" });
  });

  it("keeps a library's own global a dependency's enum member shadows", () => {
    const e = library("le2", "TYPE E : (Off, G); END_TYPE");
    const lib = compileStlib(
      [
        {
          source: `VAR_GLOBAL G : INT := 5; END_VAR
FUNCTION FC : INT
VAR x : INT; END_VAR
x := G;
FC := x;
END_FUNCTION`,
          fileName: "lc3.st",
        },
      ],
      {
        name: "lc3",
        version: "1.0.0",
        namespace: "lc3",
        dependencies: [e],
      },
    );
    expect(lib.errors).toEqual([]);
    expect(
      lib.archive?.chunks?.find((c) => c.name === "FC")?.deps,
    ).toContainEqual({ library: "lc3", name: "G" });
  });

  it("keeps a global an ADR reads when an enum member shares its name", () => {
    const e = library("le3", "TYPE E : (Off, Float); END_TYPE");
    const g = library("lgi3", "VAR_GLOBAL Float : INT := 7; END_VAR");
    const r = compile(
      `PROGRAM MAIN
VAR p : POINTER TO INT; END_VAR
p := ADR(Float);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [e, g] },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toMatch(/FLOAT/);
  });

  it("seeds SIZEOF through the type when a global shares its name", () => {
    const e = library("le4", "TYPE E : (Off, Float); END_TYPE");
    const g = library("lgi4", "VAR_GLOBAL Float : INT := 3; END_VAR");
    const t = library("lt4", "TYPE FLOAT : LREAL; END_TYPE");
    const r = compile(
      `PROGRAM MAIN
VAR n : ULINT; END_VAR
n := SIZEOF(FLOAT);
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        libraries: [e, g, t],
        features: ["library_namespaces"],
      },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("using FLOAT");
    expect(r.cppCode).toContain("iec_size_of_type");
  });

  it("keeps a library FUNCTION of the name hiding the type", () => {
    const fn = library("lf", "FUNCTION FX : INT\nFX := 7;\nEND_FUNCTION");
    const type = library("lt", "TYPE FX : INT; END_TYPE");
    const program = `PROGRAM MAIN
VAR x : FX; y : INT; END_VAR
y := FX();
END_PROGRAM
`;
    const r = compile(program, {
      headerFileName: "generated.hpp",
      libraries: [fn, type],
      features: ["library_namespaces"],
    });
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) => e.message.includes("Undefined type 'FX'")),
    ).toBe(true);
  });

  it("compiles a third library against either order", () => {
    const a = A_LIB();
    const b = B_LIB();
    for (const deps of [
      [a, b],
      [b, a],
    ]) {
      const lib = compileStlib([{ source: C, fileName: "lc.st" }], {
        name: "lc",
        version: "1.0.0",
        namespace: "lc",
        dependencies: deps,
        features: ["library_namespaces"],
      });
      expect(lib.errors).toEqual([]);
      expect(lib.success).toBe(true);
    }
  });

  it("still resolves FLOAT with only the type's library", () => {
    const r = compile(PROGRAM, {
      headerFileName: "generated.hpp",
      libraries: [B_LIB()],
    });
    // FLOAT itself still resolves; the program's other names need A
    const errors = (r.errors ?? []).filter((e) => e.severity === "error");
    expect(errors.some((e) => e.message.includes("E_Mode"))).toBe(true);
    expect(
      errors.some((e) => e.message.includes("Undefined type 'FLOAT'")),
    ).toBe(false);
  });

  it("refuses the type once user code declares the value's name", () => {
    const program = `VAR_GLOBAL Float : INT := 3; END_VAR
PROGRAM MAIN
VAR x : FLOAT := 1.5; END_VAR
x := x + 1.0;
END_PROGRAM
`;
    for (const libs of [
      [A_LIB(), B_LIB()],
      [B_LIB(), A_LIB()],
    ]) {
      const r = compile(program, {
        headerFileName: "generated.hpp",
        libraries: libs,
      });
      expect(r.success).toBe(false);
      expect(
        r.errors?.some((e) => e.message.includes("Undefined type 'FLOAT'")),
      ).toBe(true);
    }
  });

  it("keeps a hidden FUNCTION_BLOCK's member visibility", () => {
    const fb = `PROGRAM MAIN
VAR x : X; z : INT; END_VAR
x();
z := x.Q;
END_PROGRAM
`;
    const a2 = library("la2", "TYPE E : (X); END_TYPE");
    const b2 = library(
      "lb2",
      `FUNCTION_BLOCK X
VAR_INPUT I : INT := 1; END_VAR
VAR_OUTPUT O : INT := 2; END_VAR
VAR PRIVATE P : INT := 3; END_VAR
VAR Q : INT := 5; END_VAR
END_FUNCTION_BLOCK
`,
    );
    for (const libs of [
      [a2, b2],
      [b2, a2],
    ]) {
      const r = compile(fb, {
        headerFileName: "generated.hpp",
        libraries: libs,
      });
      expect(r.success).toBe(false);
      expect(
        r.errors?.some((e) => e.message.includes("internal variable")),
      ).toBe(true);
    }
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let dir: string;
    let pchPath: string;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-137-"));
      pchPath = createPCH(dir);
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    it("runs the alias and the enum value in either order", () => {
      const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << (double)p.A << " " << (double)p.F.A << std::endl;
    return 0;
}
`;
      for (const libs of [
        [A_LIB(), B_LIB()],
        [B_LIB(), A_LIB()],
      ]) {
        const r = compile(PROGRAM, {
          headerFileName: "generated.hpp",
          libraries: libs,
        });
        expect(r.errors).toEqual([]);
        const out = compileAndRunStandalone({
          tempDir: dir,
          pchPath,
          headerCode: r.headerCode!,
          cppCode: r.cppCode!,
          testName: "s21_137",
          mainCode: main,
        });
        // 1.5 + 1 + 10 reaches the input of the block too
        expect(out).toBe("12.5 12.5");
      }
    });
  });
});
