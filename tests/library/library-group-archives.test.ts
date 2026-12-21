// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Phase 3–4 multi-library group compilation: per-library manifests, chunks,
 * chunk dependencies, archive dependency metadata and per-library global
 * FB_init chunks.
 */
import { describe, it, expect } from "vitest";
import {
  compile,
  compileLibraries,
  compileStlib,
  loadStlibFromString,
} from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { LibraryGroupSourceFile } from "../../src/library/library-group.js";

const FEATURES = { features: ["+library_namespaces"] };

function manifest(
  libraries: Array<{
    name: string;
    files: string[];
    version?: string;
    namespace?: string;
    stNamespace?: string;
  }>,
) {
  return {
    libraries: libraries.map((library) => ({
      name: library.name,
      files: library.files,
      ...(library.version !== undefined ? { version: library.version } : {}),
      ...(library.namespace !== undefined
        ? { namespace: library.namespace }
        : {}),
      ...(library.stNamespace !== undefined
        ? { stNamespace: library.stNamespace }
        : {}),
    })),
  };
}

function sources(
  entries: Array<
    [string, string, string, { category?: string; documentation?: string }?]
  >,
): LibraryGroupSourceFile[] {
  return entries.map(([library, fileName, source, meta]) => ({
    library,
    fileName,
    source,
    ...(meta?.category !== undefined ? { category: meta.category } : {}),
    ...(meta?.documentation !== undefined
      ? { documentation: meta.documentation }
      : {}),
  }));
}

const chunkNames = (archive: StlibArchive): string[] =>
  (archive.chunks ?? []).map((chunk) => chunk.name);

const depsOf = (archive: StlibArchive, chunk: string) =>
  (archive.chunks ?? []).find((c) => c.name === chunk)?.deps ?? [];

describe("compileLibraries archive partitioning", () => {
  it("partitions a two-library mutual cycle into isolated archives", () => {
    const result = compileLibraries(
      manifest([
        {
          name: "LibA",
          version: "2.1.0",
          namespace: "ns_a",
          stNamespace: "LibA",
          files: ["a.st"],
        },
        {
          name: "LibB",
          version: "3.0.0",
          namespace: "ns_b",
          stNamespace: "LibB",
          files: ["b.st"],
        },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE T_A : INT; END_TYPE
FUNCTION F_A : T_A
VAR_INPUT v : LibB.T_B; END_VAR
F_A := LibB.F_B(v);
END_FUNCTION
FUNCTION_BLOCK FB_A
VAR_INPUT v : LibB.T_B; END_VAR
VAR_OUTPUT o : T_A; END_VAR
o := v;
END_FUNCTION_BLOCK
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE T_B : INT; END_TYPE
FUNCTION F_B : T_B
VAR_INPUT v : LibA.T_A; END_VAR
F_B := v;
END_FUNCTION
FUNCTION G_B : LibA.T_A
VAR_INPUT v : LibB.T_B; END_VAR
VAR fb : LibA.FB_A; x : LibA.T_A; END_VAR
x := LibA.F_A(v);
fb(v := v);
G_B := fb.o;
END_FUNCTION
FUNCTION_BLOCK FB_B
VAR_INPUT v : LibA.T_A; END_VAR
VAR_OUTPUT o : LibB.T_B; END_VAR
o := v;
END_FUNCTION_BLOCK
`,
        ],
      ]),
      FEATURES,
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.archives.map((a) => a.manifest.name)).toEqual([
      "LibA",
      "LibB",
    ]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.manifest.sourceFiles).toEqual(["a.st"]);
    expect(b.manifest.sourceFiles).toEqual(["b.st"]);
    expect(a.manifest.version).toBe("2.1.0");
    expect(b.manifest.version).toBe("3.0.0");
    expect(a.manifest.namespace).toBe("ns_a");
    expect(b.manifest.namespace).toBe("ns_b");
    expect(a.manifest.stNamespace).toBe("LibA");
    expect(b.manifest.stNamespace).toBe("LibB");
    expect(a.manifest.functions.map((f) => f.name)).toEqual(["F_A"]);
    expect(b.manifest.functions.map((f) => f.name).sort()).toEqual([
      "F_B",
      "G_B",
    ]);
    expect(a.manifest.functionBlocks.map((f) => f.name)).toEqual(["FB_A"]);
    expect(b.manifest.functionBlocks.map((f) => f.name)).toEqual(["FB_B"]);
    expect(a.manifest.types.map((t) => t.name)).toEqual(["T_A"]);
    expect(b.manifest.types.map((t) => t.name)).toEqual(["T_B"]);
    expect(a.manifest.headers).toEqual([]);
    expect(b.manifest.headers).toEqual([]);
    expect(a.dependencies).toEqual([{ name: "LibB", version: "3.0.0" }]);
    expect(b.dependencies).toEqual([{ name: "LibA", version: "2.1.0" }]);

    expect(new Set(chunkNames(a))).toEqual(new Set(["T_A", "F_A", "FB_A"]));
    expect(new Set(chunkNames(b))).toEqual(
      new Set(["T_B", "F_B", "G_B", "FB_B"]),
    );
    for (const chunk of a.chunks ?? []) {
      expect(chunk.header + chunk.cpp).not.toMatch(
        /\b(class|struct|enum)\s+(F_B|FB_B|T_B)\b|^[A-Z_]+ F_B\(/m,
      );
    }
    for (const chunk of b.chunks ?? []) {
      expect(chunk.header + chunk.cpp).not.toMatch(
        /\b(class|struct|enum)\s+(F_A|FB_A|T_A)\b|^[A-Z_]+ F_A\(/m,
      );
    }

    // Cross-library deps use the owning member archive's name.
    expect(depsOf(a, "F_A")).toContainEqual({ library: "LibB", name: "T_B" });
    expect(depsOf(a, "F_A")).toContainEqual({ library: "LibB", name: "F_B" });
    expect(depsOf(a, "FB_A")).toContainEqual({ library: "LibB", name: "T_B" });
    expect(depsOf(a, "FB_A")).toContainEqual({ library: "LibA", name: "T_A" });
    expect(depsOf(b, "F_B")).toContainEqual({ library: "LibA", name: "T_A" });
    expect(depsOf(b, "G_B")).toContainEqual({ library: "LibA", name: "F_A" });
    expect(depsOf(b, "G_B")).toContainEqual({ library: "LibA", name: "FB_A" });
    expect(depsOf(b, "G_B")).toContainEqual({ library: "LibB", name: "T_B" });
  });

  it("isolates a three-library dependency cycle into three archives", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
        { name: "LibC", files: ["c.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE TA : INT; END_TYPE
FUNCTION FA : INT
VAR x : LibB.TB; END_VAR
FA := LibB.FB() + LibC.FC();
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE TB : INT; END_TYPE
FUNCTION FB : INT
VAR x : LibC.TC; END_VAR
FB := LibC.FC();
END_FUNCTION
`,
        ],
        [
          "LibC",
          "c.st",
          `TYPE TC : INT; END_TYPE
FUNCTION FC : INT
VAR x : LibA.TA; y : LibB.TB; END_VAR
FC := 1;
END_FUNCTION
`,
        ],
      ]),
      FEATURES,
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.archives.map((a) => a.manifest.name)).toEqual([
      "LibA",
      "LibB",
      "LibC",
    ]);
    const byName = new Map(
      result.archives.map((archive) => [archive.manifest.name, archive]),
    );
    expect(new Set(chunkNames(byName.get("LibA")!))).toEqual(
      new Set(["TA", "FA"]),
    );
    expect(new Set(chunkNames(byName.get("LibB")!))).toEqual(
      new Set(["TB", "FB"]),
    );
    expect(new Set(chunkNames(byName.get("LibC")!))).toEqual(
      new Set(["TC", "FC"]),
    );
    expect(depsOf(byName.get("LibA")!, "FA")).toEqual(
      expect.arrayContaining([
        { library: "LibB", name: "TB" },
        { library: "LibB", name: "FB" },
        { library: "LibC", name: "FC" },
      ]),
    );
    expect(depsOf(byName.get("LibB")!, "FB")).toEqual(
      expect.arrayContaining([
        { library: "LibC", name: "TC" },
        { library: "LibC", name: "FC" },
      ]),
    );
    expect(depsOf(byName.get("LibC")!, "FC")).toEqual(
      expect.arrayContaining([
        { library: "LibA", name: "TA" },
        { library: "LibB", name: "TB" },
      ]),
    );
    expect(byName.get("LibA")!.dependencies).toEqual([
      { name: "LibB", version: "1.0.0" },
      { name: "LibC", version: "1.0.0" },
    ]);
    expect(byName.get("LibB")!.dependencies).toEqual([
      { name: "LibC", version: "1.0.0" },
    ]);
    expect(byName.get("LibC")!.dependencies).toEqual([
      { name: "LibA", version: "1.0.0" },
      { name: "LibB", version: "1.0.0" },
    ]);
  });

  it("splits per-library global FB_init chunks and manifest metadata", () => {
    const fb = (name: string) => `FUNCTION_BLOCK ${name}
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
${name} := TRUE;
END_METHOD
END_FUNCTION_BLOCK
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", `${fb("FB_A")}VAR_GLOBAL GA : FB_A; END_VAR\n`],
        ["LibB", "b.st", `${fb("FB_B")}VAR_GLOBAL GB : FB_B; END_VAR\n`],
      ]),
      { features: ["+fb_init"] },
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const initA = a.chunks?.find((c) => c.name === "__FB_INIT_GLOBALS_LibA");
    const initB = b.chunks?.find((c) => c.name === "__FB_INIT_GLOBALS_LibB");
    expect(initA).toBeDefined();
    expect(initB).toBeDefined();
    expect(a.chunks?.some((c) => c.name === "__FB_INIT_GLOBALS_LibB")).toBe(
      false,
    );
    expect(b.chunks?.some((c) => c.name === "__FB_INIT_GLOBALS_LibA")).toBe(
      false,
    );
    expect(initA?.header).toContain("inline void __FB_INIT_GLOBALS_LibA()");
    expect(initA?.header).toContain("GA.");
    expect(initA?.header).not.toContain("GB");
    expect(initB?.header).toContain("inline void __FB_INIT_GLOBALS_LibB()");
    expect(initB?.header).toContain("GB.");
    expect(initB?.header).not.toContain("GA");
    expect(initA?.deps).toContainEqual({ library: "LibA", name: "GA" });
    expect(initA?.deps.some((d) => d.library === "LibB")).toBe(false);
    expect(initB?.deps).toContainEqual({ library: "LibB", name: "GB" });
    expect(initB?.deps.some((d) => d.library === "LibA")).toBe(false);
    expect(a.manifest.globals).toEqual([
      { name: "GA", type: "FB_A", fbInit: true },
    ]);
    expect(b.manifest.globals).toEqual([
      { name: "GB", type: "FB_B", fbInit: true },
    ]);
    const allChunkNames = result.archives.flatMap(chunkNames);
    expect(
      allChunkNames.filter((n) => n.startsWith("__FB_INIT_GLOBALS_")),
    ).toHaveLength(2);
  });

  it("assigns hoisted inline-array types and inline enums/subranges to their owners", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `FUNCTION_BLOCK FB_A
VAR
  arr : ARRAY[0..1] OF ARRAY[0..1] OF INT;
  state : (Idle, Running);
  level : INT(0..10);
END_VAR
END_FUNCTION_BLOCK
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION_BLOCK FB_B
VAR
  arr : ARRAY[0..1] OF ARRAY[0..1] OF INT;
  state : (Idle, Running);
END_VAR
END_FUNCTION_BLOCK
`,
        ],
      ]),
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const hoistedA = a.manifest.types.filter((t) =>
      t.name.startsWith("__INLINE_ELEMENT_"),
    );
    const hoistedB = b.manifest.types.filter((t) =>
      t.name.startsWith("__INLINE_ELEMENT_"),
    );
    expect(hoistedA.length).toBeGreaterThan(0);
    expect(hoistedB.length).toBeGreaterThan(0);
    expect(new Set(hoistedA.map((t) => t.name))).not.toEqual(
      new Set(hoistedB.map((t) => t.name)),
    );
    for (const t of hoistedA) {
      expect(chunkNames(a)).toContain(t.name);
      expect(chunkNames(b)).not.toContain(t.name);
    }
    for (const t of hoistedB) {
      expect(chunkNames(b)).toContain(t.name);
      expect(chunkNames(a)).not.toContain(t.name);
    }
    expect(
      (a.chunks ?? []).every(
        (c) =>
          !c.header.includes(hoistedB[0]!.name) &&
          !c.cpp.includes(hoistedB[0]!.name),
      ),
    ).toBe(true);
    expect(
      a.manifest.types.some((t) => t.kind === "enum") &&
        a.manifest.types.some(
          (t) => t.kind === "alias" || t.baseType === "INT",
        ),
    ).toBe(true);
    const enumA = a.manifest.types.find((t) => t.kind === "enum")!;
    expect(chunkNames(a)).toContain(enumA.name);
    expect(chunkNames(b)).not.toContain(enumA.name);
  });

  it("assigns interfaces, programs, actions and input-default chunks to owners", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `INTERFACE I_A
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_A IMPLEMENTS I_A
VAR n : INT; END_VAR
METHOD M : INT
M := n;
END_METHOD
ACTION Act
n := 2;
END_ACTION
END_FUNCTION_BLOCK
PROGRAM PRG_A
VAR x : INT; END_VAR
x := 1;
END_PROGRAM
VAR_GLOBAL CONSTANT C_A : INT := 7; END_VAR
FUNCTION F_DEF : INT
VAR_INPUT a : INT := C_A; END_VAR
F_DEF := a;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION F_B : INT
F_B := 2;
END_FUNCTION
`,
        ],
      ]),
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.manifest.interfaces?.map((i) => i.name)).toEqual(["I_A"]);
    expect(b.manifest.interfaces).toBeUndefined();
    expect(
      (a.chunks ?? []).some(
        (c) => c.kind === "functionBlock" && c.name === "Program_PRG_A",
      ),
    ).toBe(true);
    expect((b.chunks ?? []).some((c) => c.name === "Program_PRG_A")).toBe(
      false,
    );
    const fbA = a.chunks?.find((c) => c.name === "FB_A");
    expect(fbA?.header).toContain("ACT");
    expect(fbA?.cpp).toContain("ACT");
    const inputDefaultNames = (a.chunks ?? [])
      .filter((c) => c.kind === "function" && c.name.startsWith("__DEF_"))
      .map((c) => c.name);
    expect(inputDefaultNames.length).toBeGreaterThan(0);
    expect(chunkNames(b).some((n) => n.startsWith("__DEF_"))).toBe(false);
    for (const name of inputDefaultNames) {
      expect(chunkNames(b)).not.toContain(name);
      expect(a.manifest.functions.some((f) => f.name === name)).toBe(true);
      expect(b.manifest.functions.some((f) => f.name === name)).toBe(false);
    }
    expect(a.manifest.functions.map((f) => f.name)).toContain("F_DEF");
    expect(b.manifest.functions.map((f) => f.name)).toEqual(["F_B"]);
  });

  it("uses formatVersion 2 for a non-default global cppName and keeps it per library", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `VAR_GLOBAL SQRT : INT := 1; SQRT_ : INT := 2; END_VAR
FUNCTION F_A : INT
F_A := SQRT + SQRT_;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION F_B : INT
F_B := 2;
END_FUNCTION
`,
        ],
      ]),
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.formatVersion).toBe(2);
    expect(b.formatVersion).toBe(1);
    expect(a.manifest.globals?.find((g) => g.name === "SQRT")?.cppName).toBe(
      "SQRT__",
    );
    expect(a.manifest.globals?.find((g) => g.name === "SQRT_")?.cppName).toBe(
      undefined,
    );
  });

  it("returns no archives on compilation failure and attributes the library", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", "FUNCTION F_A : INT\nF_A := 1;\nEND_FUNCTION\n"],
        [
          "LibB",
          "b.st",
          "FUNCTION F_B : INT\nVAR x : MissingType; END_VAR\nF_B := 1;\nEND_FUNCTION\n",
        ],
      ]),
    );
    expect(result.success).toBe(false);
    expect(result.archives).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.file).toBe("b.st");
    expect(result.errors[0]?.library).toBe("LibB");
  });

  it("keeps external dependency edges at their archive names", () => {
    const ext = compileStlib(
      [
        {
          fileName: "ext.st",
          source: `FUNCTION EXT_F : INT
EXT_F := 5;
END_FUNCTION
`,
        },
      ],
      {
        name: "ExtLib",
        version: "2.4.0",
        namespace: "ExtLib",
        stNamespace: "ExtNS",
      },
    );
    expect(ext.errors).toEqual([]);
    const unused = compileStlib(
      [
        {
          fileName: "unused.st",
          source: "FUNCTION UNUSED_F : INT\nUNUSED_F := 1;\nEND_FUNCTION\n",
        },
      ],
      {
        name: "UnusedExt",
        version: "9.9.9",
        namespace: "UnusedExt",
        stNamespace: "UnusedNS",
      },
    );
    expect(unused.errors).toEqual([]);
    const result = compileLibraries(
      manifest([{ name: "LibA", files: ["a.st"] }]),
      sources([
        [
          "LibA",
          "a.st",
          `FUNCTION A_F : INT
A_F := ExtNS.EXT_F();
END_FUNCTION
`,
        ],
      ]),
      { ...FEATURES, dependencies: [ext.archive, unused.archive] },
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const archive = result.archives[0]!;
    expect(archive.dependencies).toEqual([
      { name: "ExtLib", version: "2.4.0" },
    ]);
    expect(depsOf(archive, "A_F")).toContainEqual({
      library: "ExtLib",
      name: "EXT_F",
    });
  });

  it("records runtime-collision cppNames in manifests and chunk names", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE LT : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK SUB
VAR_INPUT x : LT; END_VAR
END_FUNCTION_BLOCK
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION USE_A : INT
VAR v : LibA.LT; b : LibA.SUB; END_VAR
USE_A := v.a;
END_FUNCTION
`,
        ],
      ]),
      FEATURES,
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.manifest.types.find((t) => t.name === "LT")?.cppName).toBe(
      "LT__L",
    );
    expect(
      a.manifest.functionBlocks.find((f) => f.name === "SUB")?.cppName,
    ).toBe("SUB__L");
    expect(chunkNames(a)).toEqual(expect.arrayContaining(["LT__L", "SUB__L"]));
    expect(chunkNames(a)).not.toContain("LT");
    expect(depsOf(b, "USE_A")).toContainEqual({
      library: "LibA",
      name: "LT__L",
    });
    expect(depsOf(b, "USE_A")).toContainEqual({
      library: "LibA",
      name: "SUB__L",
    });
    const subChunk = a.chunks?.find((c) => c.name === "SUB__L");
    expect(subChunk?.header).toContain("class SUB__L");
    expect(subChunk?.header).toContain("LT__L");
  });

  it("refuses a PROGRAM chunk colliding with a user Program_* function block", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `PROGRAM PRG
VAR x : INT; END_VAR
x := 1;
END_PROGRAM
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION_BLOCK Program_PRG
END_FUNCTION_BLOCK
`,
        ],
      ]),
    );
    expect(result.success).toBe(false);
    expect(result.archives).toEqual([]);
    expect(result.errors).toHaveLength(1);
    const error = result.errors[0]!;
    expect(error.message).toContain("Program_PRG");
    expect(error.message).toContain("PROGRAM_PRG");
    expect(error.message).toContain("LibA");
    expect(error.message).toContain("LibB");
    expect(["LibA", "LibB"]).toContain(error.library);
  });

  it("keeps chunk deps for a real function block named Program_*", () => {
    const result = compileLibraries(
      manifest([{ name: "LibA", files: ["a.st"] }]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE T_FOO : INT; END_TYPE
FUNCTION_BLOCK Program_Foo
VAR_INPUT x : T_FOO; END_VAR
END_FUNCTION_BLOCK
`,
        ],
      ]),
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const archive = result.archives[0]!;
    const fbChunk = archive.chunks?.find(
      (c) => c.kind === "functionBlock" && c.name === "PROGRAM_FOO",
    );
    expect(fbChunk).toBeDefined();
    expect(fbChunk?.deps).toContainEqual({
      library: "LibA",
      name: "T_FOO",
    });
    expect(archive.manifest.functionBlocks.map((f) => f.name)).toEqual([
      "PROGRAM_FOO",
    ]);
  });

  it("refuses a user function colliding with a synthesized global FB_init chunk", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `FUNCTION_BLOCK FB_A
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInitCopyCode : BOOL; END_VAR
FB_A := TRUE;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL GA : FB_A; END_VAR
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION __FB_INIT_GLOBALS_LibA : INT
__FB_INIT_GLOBALS_LibA := 1;
END_FUNCTION
`,
        ],
      ]),
      { features: ["+fb_init"] },
    );
    expect(result.success).toBe(false);
    expect(result.archives).toEqual([]);
    expect(result.errors).toHaveLength(1);
    const error = result.errors[0]!;
    expect(error.message).toBe(
      "Emitted chunk key 'function:__FB_INIT_GLOBALS_LIBA' " +
        "(function '__FB_INIT_GLOBALS_LibA' of library 'LibB') " +
        "collides case-insensitively with 'function:__FB_INIT_GLOBALS_LibA' " +
        "(synthesized global FB_init function of library 'LibA') " +
        "in a multi-library group compile",
    );
    expect(error.line).toBe(1);
    expect(error.column).toBe(1);
    expect(error.file).toBe("b.st");
    expect(error.library).toBe("LibB");
  });

  it("refuses STRUCT BIT members in group mode with library attribution", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", "FUNCTION F_A : INT\nF_A := 1;\nEND_FUNCTION\n"],
        [
          "LibB",
          "b.st",
          `TYPE BITS : STRUCT
  flag : BIT;
END_STRUCT; END_TYPE
FUNCTION F_B : INT
F_B := 2;
END_FUNCTION
`,
        ],
      ]),
      { features: ["+bit_type"] },
    );
    expect(result.success).toBe(false);
    expect(result.archives).toEqual([]);
    expect(result.errors).toHaveLength(1);
    const error = result.errors[0]!;
    expect(error.message).toBe(
      "STRUCT 'BITS' has BIT members: a library cannot export BIT members yet",
    );
    expect(error.library).toBe("LibB");
    expect(error.file).toBe("b.st");
  });

  it("keeps per-library sources, categories, documentation and archive fields", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          "FUNCTION F_A : INT\nF_A := 1;\nEND_FUNCTION\n",
          { category: "CatA", documentation: "Doc A" },
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION F_B : INT
VAR_INPUT a : ANY_INT; END_VAR
F_B := 1;
END_FUNCTION
`,
          { category: "CatB", documentation: "Doc B" },
        ],
      ]),
      {
        globalConstants: { K: 7 },
        pragmaDefines: { FEAT: "1" },
        features: ["+conditional_pragmas", "+string_default_80"],
      },
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.sources).toEqual([
      { fileName: "a.st", source: expect.any(String), category: "CatA" },
    ]);
    expect(b.sources).toEqual([
      { fileName: "b.st", source: expect.any(String), category: "CatB" },
    ]);
    expect(a.manifest.functions[0]?.category).toBe("CatA");
    expect(a.manifest.functions[0]?.documentation).toBe("Doc A");
    expect(b.manifest.functions[0]?.category).toBe("CatB");
    expect(b.manifest.functions[0]?.documentation).toBe("Doc B");
    expect(a.manifest.sourceFiles).toEqual(["a.st"]);
    expect(b.manifest.sourceFiles).toEqual(["b.st"]);
    expect(a.globalConstants).toEqual({ K: 7 });
    expect(b.globalConstants).toEqual({ K: 7 });
    expect(a.pragmaDefines).toEqual({ FEAT: "1" });
    expect(b.pragmaDefines).toEqual({ FEAT: "1" });
    expect(a.manifest.stringDefaultLength).toBe(80);
    expect(b.manifest.stringDefaultLength).toBe(80);
    expect(a.formatVersion).toBe(1);
    expect(b.formatVersion).toBe(3);

    const noSource = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", "FUNCTION F_A : INT\nF_A := 1;\nEND_FUNCTION\n"],
        ["LibB", "b.st", "FUNCTION F_B : INT\nF_B := 2;\nEND_FUNCTION\n"],
      ]),
      { noSource: true },
    );
    expect(noSource.success).toBe(true);
    expect(
      noSource.archives.every((archive) => archive.sources === undefined),
    ).toBe(true);
  });

  it("omits unused group members and same-library-only dependencies", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
        { name: "LibUnused", files: ["u.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE T_A : INT; END_TYPE
FUNCTION F_A : T_A
F_A := 1;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION F_B : INT
VAR x : LibA.T_A; END_VAR
F_B := LibA.F_A();
END_FUNCTION
`,
        ],
        ["LibUnused", "u.st", "FUNCTION F_U : INT\nF_U := 3;\nEND_FUNCTION\n"],
      ]),
      FEATURES,
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const byName = new Map(
      result.archives.map((archive) => [archive.manifest.name, archive]),
    );
    expect(byName.get("LibA")!.dependencies).toEqual([]);
    expect(byName.get("LibB")!.dependencies).toEqual([
      { name: "LibA", version: "1.0.0" },
    ]);
    expect(byName.get("LibUnused")!.dependencies).toEqual([]);
    for (const archive of result.archives) {
      expect(
        archive.dependencies.some(
          (dep) =>
            dep.name.toUpperCase() === archive.manifest.name.toUpperCase(),
        ),
      ).toBe(false);
    }
  });

  it("keeps the first case-variant external archive in dependency metadata", () => {
    const first = compileStlib(
      [
        {
          fileName: "first.st",
          source: "FUNCTION EXT_F : INT\nEXT_F := 5;\nEND_FUNCTION\n",
        },
      ],
      {
        name: "ExtLib",
        version: "2.4.0",
        namespace: "ext_lib",
        stNamespace: "ExtNS",
      },
    );
    const second = compileStlib(
      [
        {
          fileName: "second.st",
          source: "FUNCTION EXT_F : INT\nEXT_F := 9;\nEND_FUNCTION\n",
        },
      ],
      {
        name: "extlib",
        version: "9.0.0",
        namespace: "ext_lib_second",
        stNamespace: "ExtNS2",
      },
    );
    expect(first.errors).toEqual([]);
    expect(second.errors).toEqual([]);
    const result = compileLibraries(
      manifest([{ name: "LibA", files: ["a.st"] }]),
      sources([
        [
          "LibA",
          "a.st",
          `FUNCTION A_F : INT
A_F := ExtNS.EXT_F();
END_FUNCTION
`,
        ],
      ]),
      { ...FEATURES, dependencies: [first.archive, second.archive] },
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const archive = result.archives[0]!;
    expect(depsOf(archive, "A_F")).toContainEqual({
      library: "ExtLib",
      name: "EXT_F",
    });
    expect(depsOf(archive, "A_F").some((dep) => dep.library === "extlib")).toBe(
      false,
    );
    expect(archive.dependencies).toEqual([
      { name: "ExtLib", version: "2.4.0" },
    ]);
  });

  it("sorts dependencies case-insensitively and derives the same metadata in any manifest order", () => {
    const entries: Array<[string, string, string]> = [
      [
        "LibA",
        "a.st",
        `TYPE TA : INT; END_TYPE
FUNCTION FA : INT
VAR z : LibZ.TZ; m : LibM.TM; END_VAR
FA := LibM.FM() + LibZ.FZ();
END_FUNCTION
`,
      ],
      [
        "LibM",
        "m.st",
        `TYPE TM : INT; END_TYPE
FUNCTION FM : INT
VAR z : LibZ.TZ; END_VAR
FM := LibZ.FZ();
END_FUNCTION
`,
      ],
      [
        "LibZ",
        "z.st",
        `TYPE TZ : INT; END_TYPE
FUNCTION FZ : INT
FZ := 1;
END_FUNCTION
`,
      ],
      ["LibUnused", "u.st", "FUNCTION FU : INT\nFU := 4;\nEND_FUNCTION\n"],
    ];
    const filesByLibrary: Record<string, string> = {
      LibA: "a.st",
      LibM: "m.st",
      LibZ: "z.st",
      LibUnused: "u.st",
    };
    const compileOrder = (order: string[]) => {
      const result = compileLibraries(
        manifest(
          order.map((name) => ({ name, files: [filesByLibrary[name]!] })),
        ),
        sources(entries),
        FEATURES,
      );
      expect(result.errors).toEqual([]);
      expect(result.success).toBe(true);
      return Object.fromEntries(
        result.archives.map((archive) => [
          archive.manifest.name,
          archive.dependencies,
        ]),
      );
    };
    const expected = {
      LibA: [
        { name: "LibM", version: "1.0.0" },
        { name: "LibZ", version: "1.0.0" },
      ],
      LibM: [{ name: "LibZ", version: "1.0.0" }],
      LibZ: [],
      LibUnused: [],
    };
    expect(compileOrder(["LibA", "LibM", "LibZ", "LibUnused"])).toEqual(
      expected,
    );
    expect(compileOrder(["LibUnused", "LibZ", "LibM", "LibA"])).toEqual(
      expected,
    );
  });

  it("reports unknown chunk dependency libraries as hard diagnostics", () => {
    const base = compileStlib(
      [
        {
          fileName: "base.st",
          source: "TYPE ST_BASE : STRUCT x : INT; END_STRUCT END_TYPE\n",
        },
      ],
      {
        name: "ExtBase",
        version: "4.2.0",
        namespace: "ExtBase",
        stNamespace: "ExtBase",
      },
    );
    expect(base.errors).toEqual([]);
    const external = JSON.parse(JSON.stringify(base.archive)) as StlibArchive;
    const baseChunk = external.chunks.find((chunk) => chunk.name === "ST_BASE");
    expect(baseChunk).toBeDefined();
    baseChunk!.deps.push({ library: "GhostLib", name: "GHOST" });
    const result = compileLibraries(
      manifest([{ name: "LibA", files: ["a.st"] }]),
      sources([
        [
          "LibA",
          "a.st",
          "TYPE ST_CHILD EXTENDS ST_BASE : STRUCT y : INT; END_STRUCT END_TYPE\n",
        ],
      ]),
      {
        features: ["+library_namespaces", "+struct_extends"],
        dependencies: [external],
      },
    );
    expect(result.success).toBe(false);
    expect(result.archives).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.message).toBe(
      "Library 'LibA' chunk 'ST_CHILD' depends on unknown library 'GhostLib' in a multi-library group compile",
    );
    expect(result.errors[0]?.library).toBe("LibA");
  });

  it("loads mutually cyclic archives through the loader path and resolves both directions", () => {
    const result = compileLibraries(
      manifest([
        {
          name: "LibA",
          version: "2.1.0",
          namespace: "ns_a",
          stNamespace: "LibA",
          files: ["a.st"],
        },
        {
          name: "LibB",
          version: "3.0.0",
          namespace: "ns_b",
          stNamespace: "LibB",
          files: ["b.st"],
        },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE T_A : INT; END_TYPE
FUNCTION F_A : T_A
VAR_INPUT v : LibB.T_B; END_VAR
F_A := LibB.F_B(v);
END_FUNCTION
FUNCTION_BLOCK FB_A
VAR_INPUT v : LibB.T_B; END_VAR
VAR_OUTPUT o : T_A; END_VAR
o := v;
END_FUNCTION_BLOCK
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE T_B : INT; END_TYPE
FUNCTION F_B : T_B
VAR_INPUT v : LibA.T_A; END_VAR
F_B := v;
END_FUNCTION
FUNCTION G_B : LibA.T_A
VAR_INPUT v : LibB.T_B; END_VAR
VAR fb : LibA.FB_A; x : LibA.T_A; END_VAR
x := LibA.F_A(v);
fb(v := v);
G_B := fb.o;
END_FUNCTION
FUNCTION_BLOCK FB_B
VAR_INPUT v : LibA.T_A; END_VAR
VAR_OUTPUT o : LibB.T_B; END_VAR
o := v;
END_FUNCTION_BLOCK
`,
        ],
      ]),
      FEATURES,
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    expect(loaded.map((archive) => archive.dependencies)).toEqual([
      [{ name: "LibB", version: "3.0.0" }],
      [{ name: "LibA", version: "2.1.0" }],
    ]);
    const program = `PROGRAM Main
VAR
  a : LibA.T_A;
  b : LibB.T_B;
  fa : LibA.FB_A;
  fb : LibB.FB_B;
  r : INT;
END_VAR
a := LibA.F_A(LibB.F_B(5));
b := LibB.G_B(7);
fa(v := b);
fb(v := a);
r := fa.o + fb.o;
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const compiled = compile(program, {
        libraries,
        features: FEATURES.features,
      });
      expect(compiled.errors).toEqual([]);
      expect(compiled.success).toBe(true);
      expect(compiled.headerCode).toContain("F_A");
      expect(compiled.headerCode).toContain("G_B");
      expect(compiled.headerCode).toContain("FB_A");
      expect(compiled.headerCode).toContain("FB_B");
    }
  });

  it("loads three-way cyclic archives through the loader path in any order", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
        { name: "LibC", files: ["c.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE TA : INT; END_TYPE
FUNCTION FA : INT
VAR x : LibB.TB; END_VAR
FA := LibB.FB() + LibC.FC();
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE TB : INT; END_TYPE
FUNCTION FB : INT
VAR x : LibC.TC; END_VAR
FB := LibC.FC();
END_FUNCTION
`,
        ],
        [
          "LibC",
          "c.st",
          `TYPE TC : INT; END_TYPE
FUNCTION FC : INT
VAR x : LibA.TA; y : LibB.TB; END_VAR
FC := 1;
END_FUNCTION
`,
        ],
      ]),
      FEATURES,
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.archives.map((archive) => archive.dependencies)).toEqual([
      [
        { name: "LibB", version: "1.0.0" },
        { name: "LibC", version: "1.0.0" },
      ],
      [{ name: "LibC", version: "1.0.0" }],
      [
        { name: "LibA", version: "1.0.0" },
        { name: "LibB", version: "1.0.0" },
      ],
    ]);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const program = `PROGRAM Main
VAR
  a : LibA.TA;
  b : LibB.TB;
  c : LibC.TC;
  r : INT;
END_VAR
a := LibA.FA();
b := LibB.FB();
c := LibC.FC();
r := a + b + c;
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const compiled = compile(program, {
        libraries,
        features: FEATURES.features,
      });
      expect(compiled.errors).toEqual([]);
      expect(compiled.success).toBe(true);
      expect(compiled.headerCode).toContain("FA");
      expect(compiled.headerCode).toContain("FB");
      expect(compiled.headerCode).toContain("FC");
    }
  });

  it("refuses native sources clearly in group mode", () => {
    const result = compileLibraries(
      manifest([{ name: "LibA", files: ["a.cpp"] }]),
      sources([["LibA", "a.cpp", 'extern "C" {}']]),
    );
    expect(result.success).toBe(false);
    expect(result.archives).toEqual([]);
    expect(result.errors[0]?.message).toContain(
      "native source file 'a.cpp' of library 'LibA' is not supported",
    );
  });
});
