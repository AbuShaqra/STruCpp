// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A METHOD named like a block or interface that has it: its C++ name along
 * the chain, the name a library records for consumers, the forms that keep
 * their C++ unchanged, and the blocks refused because a library METHOD keeps
 * its name.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions } from "../../src/types.js";
import {
  MethodRenaming,
  type MethodOwner,
} from "../../src/semantic/method-mangling.js";

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

function library(name: string, source: string): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

const LIB_KEEPS = `INTERFACE I_M
METHOD FB_C : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_P
METHOD FB_D : INT
  FB_D := 4;
END_METHOD
END_FUNCTION_BLOCK
`;

describe("MethodRenaming", () => {
  const owner = (
    name: string,
    methods: string[],
    bases: string[] = [],
    library = false,
  ): MethodOwner => ({
    name,
    library,
    methods: methods.map((m) => ({ name: m })),
    bases,
  });

  it("renames a METHOD of a block's own name, everywhere and only that name", () => {
    const r = new MethodRenaming(
      [
        owner("FB_X", ["FB_X", "Go"]),
        owner("FB_Y", ["FB_X"], ["FB_X"]),
        owner("FB_A", ["FB_B"]),
        owner("FB_B", []),
      ],
      () => undefined,
    );
    expect([...r.renamed]).toEqual(["FB_X"]);
    expect(r.cppName("FB_X", "fb_x", "FB_X")).toBe("FB_X_");
    expect(r.cppName("FB_Y", "FB_X", "FB_X")).toBe("FB_X_");
    expect(r.cppName(undefined, "FB_X", "FB_X")).toBe("FB_X_");
    expect(r.cppName("FB_X", "Go", "Go")).toBe("Go");
    // Named like a base or an unrelated block: C++ builds it as it is
    expect(r.cppName("FB_A", "FB_B", "FB_B")).toBe("FB_B");
    expect(r.conflicts()).toEqual([]);
  });

  it("an inherited METHOD named like the derived block is renamed", () => {
    const r = new MethodRenaming(
      [owner("FB_Z", ["FB_Y"]), owner("FB_Y", [], ["FB_Z"])],
      () => undefined,
    );
    expect(r.cppName("FB_Z", "FB_Y", "FB_Y")).toBe("FB_Y_");
  });

  it("a library METHOD keeps the name its archive records, and so do its overrides", () => {
    const lib: MethodOwner = {
      name: "FB_L",
      library: true,
      methods: [{ name: "FB_L", cppName: "FB_L_" }, { name: "M" }],
      bases: [],
    };
    const r = new MethodRenaming(
      [owner("FB_Q", ["FB_L", "M"], ["LA.FB_L"]), owner("M", ["M"])],
      (upper) => (upper === "FB_L" ? lib : undefined),
      ["FB_L"],
    );
    expect(r.cppName("FB_Q", "FB_L", "FB_L")).toBe("FB_L_");
    expect(r.cppName("FB_L", "FB_L", "FB_L")).toBe("FB_L_");
    // M is renamed here, but FB_Q's comes from the library, which keeps it
    expect(r.cppName("FB_Q", "M", "M")).toBe("M");
    expect(r.cppName("M", "M", "M")).toBe("M_");
    expect(r.conflicts()).toEqual([]);
  });
});

describe("a METHOD named like its block", () => {
  it.each(MODES)("is accepted and renamed in C++ only (%s)", (_mode, mode) => {
    const r = compile(
      `FUNCTION_BLOCK FB_X
VAR_OUTPUT o : INT; END_VAR
METHOD FB_X : INT
  FB_X := 1;
END_METHOD
o := FB_X();
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB_X; a : INT; END_VAR
a := f.FB_X();
END_PROGRAM`,
      { ...mode, headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("virtual IEC_INT FB_X_();");
    expect(r.cppCode).toContain("IEC_INT FB_X::FB_X_() {");
    expect(r.cppCode).toContain("F.FB_X_()");
    // The result variable and the fault name keep the name as written
    expect(r.cppCode).toContain("FB_X_result");
    expect(r.cppCode).not.toContain("FB_X_::");
  });

  it("leaves a METHOD named like a base or another block as it was", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_X
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_A EXTENDS FB_X
METHOD FB_X : INT
  FB_X := 7;
END_METHOD
METHOD FB_Q : INT
  FB_Q := 3;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Q
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB_A; a : INT; END_VAR
a := f.FB_X() + f.FB_Q();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).not.toMatch(/FB_[XQ]_\(/);
    expect(r.cppCode).toMatch(/F\.FB_X\(\)/);
    expect(r.cppCode).toMatch(/F\.FB_Q\(\)/);
  });

  it("a library records the C++ name of its renamed METHODs, interfaces included", () => {
    const lib = library(
      "librec",
      `INTERFACE I_L
METHOD FB_L : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_L IMPLEMENTS I_L
METHOD FB_L : INT
  FB_L := 1;
END_METHOD
METHOD Other : INT
  Other := 2;
END_METHOD
END_FUNCTION_BLOCK
`,
    );
    const fb = lib.manifest.functionBlocks.find((f) => f.name === "FB_L");
    expect(fb?.methods?.map((m) => [m.name, m.cppName])).toEqual([
      ["FB_L", "FB_L_"],
      ["OTHER", undefined],
    ]);
    expect(lib.manifest.interfaces?.[0]?.methods[0]?.cppName).toBe("FB_L_");
    const r = compile(
      `PROGRAM MAIN
VAR f : FB_L; a : INT; END_VAR
a := f.FB_L() + f.Other();
END_PROGRAM`,
      { libraries: [lib] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("F.FB_L_()");
    expect(r.cppCode).toContain("F.OTHER()");
  });

  describe.each(MODES)(
    "refused where a library METHOD keeps its name (%s)",
    (_m, mode) => {
      const lib = library("libkeeps", LIB_KEEPS);
      const errs = (source: string): string[] =>
        compile(source, { ...mode, libraries: [lib] }).errors.map(
          (e) => e.message,
        );

      it("a block implementing a library interface METHOD of its own name", () => {
        expect(
          errs(`FUNCTION_BLOCK FB_C IMPLEMENTS I_M
METHOD FB_C : INT
  FB_C := 3;
END_METHOD
END_FUNCTION_BLOCK`),
        ).toEqual([
          "'FB_C' cannot have METHOD 'FB_C' of library 'I_M': a METHOD named like its block is renamed in C++, and the library's keeps its name",
        ]);
      });

      it("a block inheriting a library METHOD of its own name", () => {
        expect(
          errs(`FUNCTION_BLOCK FB_D EXTENDS FB_P
END_FUNCTION_BLOCK`),
        ).toEqual([
          "'FB_D' cannot have METHOD 'FB_D' of library 'FB_P': a METHOD named like its block is renamed in C++, and the library's keeps its name",
        ]);
      });

      it("a block whose METHOD would get the library's name and this compilation's", () => {
        expect(
          errs(`INTERFACE I_D
METHOD FB_D : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_D IMPLEMENTS I_D
METHOD FB_D : INT
  FB_D := 2;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_E EXTENDS FB_P IMPLEMENTS I_D
END_FUNCTION_BLOCK`),
        ).toEqual([
          "METHOD 'FB_D' of 'FB_E' cannot keep the C++ name of library 'FB_P': a block named 'FB_D' has a METHOD of its name, so this compilation renames it",
        ]);
      });

      it("a library METHOD named like another block of this compilation stays accepted", () => {
        expect(
          errs(`FUNCTION_BLOCK FB_D
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_S EXTENDS FB_P
METHOD FB_D : INT
  FB_D := 5;
END_METHOD
END_FUNCTION_BLOCK`),
        ).toEqual([]);
      });
    },
  );
});
