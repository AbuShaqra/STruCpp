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
METHOD PUBLIC FB_D : INT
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

  it("renames a METHOD a block declares under its own name, along its slot only", () => {
    const r = new MethodRenaming(
      [
        owner("FB_X", ["FB_X", "Go"]),
        owner("FB_Y", ["FB_X"], ["FB_X"]),
        owner("FB_A", ["FB_B", "FB_X"]),
        owner("FB_B", []),
      ],
      () => undefined,
    );
    expect([...r.renamed]).toEqual(["FB_X"]);
    expect(r.cppName("FB_X", "fb_x", "FB_X")).toBe("FB_X_");
    expect(r.cppName("FB_Y", "FB_X", "FB_X")).toBe("FB_X_");
    expect(r.cppName(undefined, "FB_X", "FB_X")).toBe("FB_X_");
    expect(r.cppName("FB_X", "Go", "Go")).toBe("Go");
    // Another slot of the name, and a METHOD named like a base or another block
    expect(r.cppName("FB_A", "FB_X", "FB_X")).toBe("FB_X");
    expect(r.cppName("FB_A", "FB_B", "FB_B")).toBe("FB_B");
    expect(r.conflicts()).toEqual([]);
  });

  it("takes a name no declaration has", () => {
    const r = new MethodRenaming(
      [owner("FB_X", ["FB_X"])],
      () => undefined,
      () => new Set(["FB_X_", "FB_X__"]),
    );
    expect(r.cppName("FB_X", "FB_X", "FB_X")).toBe("FB_X___");
  });

  it("an inherited METHOD named like the derived block keeps its name", () => {
    const r = new MethodRenaming(
      [owner("FB_Z", ["FB_Y"]), owner("FB_Y", [], ["FB_Z"])],
      () => undefined,
    );
    expect([...r.renamed]).toEqual([]);
    expect(r.cppName("FB_Y", "FB_Y", "FB_Y")).toBe("FB_Y");
  });

  it("an interface slot is renamed for every implementer", () => {
    const r = new MethodRenaming(
      [
        owner("I_X", ["FB_X"]),
        owner("FB_X", ["FB_X"], ["I_X"]),
        owner("FB_W", ["FB_X"], ["I_X"]),
      ],
      () => undefined,
    );
    expect(r.cppName("I_X", "FB_X", "FB_X")).toBe("FB_X_");
    expect(r.cppName("FB_W", "FB_X", "FB_X")).toBe("FB_X_");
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
METHOD PUBLIC FB_X : INT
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
METHOD PUBLIC FB_X : INT
  FB_X := 7;
END_METHOD
METHOD PUBLIC FB_Q : INT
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
METHOD PUBLIC FB_L : INT
  FB_L := 1;
END_METHOD
METHOD PUBLIC Other : INT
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
METHOD PUBLIC FB_C : INT
  FB_C := 3;
END_METHOD
END_FUNCTION_BLOCK`),
        ).toEqual([
          "METHOD 'FB_C' of 'FB_C' is named like its block, which C++ cannot build, and cannot be renamed: a library's 'I_M' declares it under that name",
        ]);
      });

      it("a block overriding a library METHOD of its own name", () => {
        expect(
          errs(`FUNCTION_BLOCK FB_D EXTENDS FB_P
METHOD PUBLIC OVERRIDE FB_D : INT
  FB_D := 3;
END_METHOD
END_FUNCTION_BLOCK`),
        ).toEqual([
          "METHOD 'FB_D' of 'FB_D' is named like its block, which C++ cannot build, and cannot be renamed: 'FB_P' of library libkeeps declares it under that name",
        ]);
      });

      it("a block only inheriting a library METHOD of its own name stays accepted", () => {
        expect(
          errs(`FUNCTION_BLOCK FB_D EXTENDS FB_P
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR d : FB_D; a : INT; END_VAR
a := d.FB_D();
END_PROGRAM`),
        ).toEqual([]);
      });

      it("a library METHOD named like another block of this compilation stays accepted", () => {
        expect(
          errs(`FUNCTION_BLOCK FB_D
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_S EXTENDS FB_P
METHOD PUBLIC OVERRIDE FB_D : INT
  FB_D := 5;
END_METHOD
END_FUNCTION_BLOCK`),
        ).toEqual([]);
      });
    },
  );
});

describe.each(MODES)(
  "a block named like a runtime function keeps a library METHOD of its name (%s)",
  (_m, mode) => {
    // Its class is emitted as LIMIT_, so LIMIT() is no constructor
    const lib = library(
      "lib13",
      `INTERFACE I_L
METHOD LIMIT : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_P
METHOD PUBLIC LIMIT : INT
  LIMIT := 1;
END_METHOD
END_FUNCTION_BLOCK
`,
    );
    const errs = (source: string): string[] =>
      compile(source, { ...mode, libraries: [lib] }).errors.map(
        (e) => e.message,
      );

    it("implementing a library interface METHOD", () => {
      expect(
        errs(`FUNCTION_BLOCK LIMIT IMPLEMENTS I_L
METHOD PUBLIC LIMIT : INT
  LIMIT := 7;
END_METHOD
END_FUNCTION_BLOCK`),
      ).toEqual([]);
    });

    it("overriding a library METHOD", () => {
      expect(
        errs(`FUNCTION_BLOCK LIMIT EXTENDS FB_P
METHOD PUBLIC OVERRIDE LIMIT : INT
  LIMIT := 7;
END_METHOD
END_FUNCTION_BLOCK`),
      ).toEqual([]);
    });
  },
);
