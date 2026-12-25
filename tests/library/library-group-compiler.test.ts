// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Phase 2 multi-library group compile: shared parse/analysis, explicit
 * ownership, sibling namespace lowering and group diagnostics.
 */
import { readFileSync } from "fs";
import { describe, it, expect } from "vitest";
import {
  compile,
  compileLibraries,
  compileLibraryGroup,
  compileStlib,
} from "../../src/index.js";
import type {
  LibraryGroupCompileResult,
  LibraryGroupManifest,
} from "../../src/index.js";
import type { LibraryGroupSourceFile } from "../../src/library/library-group.js";

const FEATURES = { features: ["+library_namespaces"] };
const TWINCAT = (
  JSON.parse(
    readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

function manifest(
  libraries: Array<{ name: string; files: string[]; stNamespace?: string }>,
): LibraryGroupManifest {
  return {
    libraries: libraries.map((library) => ({
      name: library.name,
      version: "1.0.0",
      namespace: library.name.replace(/[^A-Za-z0-9_]/g, "_"),
      stNamespace: library.stNamespace ?? library.name,
      files: library.files,
    })),
  };
}

function sources(
  entries: Array<[string, string, string]>,
): LibraryGroupSourceFile[] {
  return entries.map(([library, fileName, source]) => ({
    library,
    fileName,
    source,
  }));
}

function compileGroup(
  entries: Array<[string, string, string]>,
  manifestLibraries: Array<{
    name: string;
    files: string[];
    stNamespace?: string;
  }>,
): LibraryGroupCompileResult {
  return compileLibraryGroup(
    manifest(manifestLibraries),
    sources(entries),
    FEATURES,
  );
}

describe("compileLibraryGroup shared compilation", () => {
  it("compiles two mutually referencing libraries with sibling namespaces", () => {
    const result = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `TYPE T_A : INT; END_TYPE
FUNCTION F_A : T_A
VAR_INPUT v : LibB.T_B; END_VAR
F_A := LibB.F_B(v);
END_FUNCTION
FUNCTION_BLOCK FB_A
VAR
  fb : LibB.FB_B;
  out : LibA.T_A;
END_VAR
VAR_INPUT v : LibB.T_B; END_VAR
fb(v := v);
out := fb.o;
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
G_B := x;
END_FUNCTION
FUNCTION_BLOCK FB_B
VAR_INPUT v : LibA.T_A; END_VAR
VAR_OUTPUT o : LibB.T_B; END_VAR
o := v;
END_FUNCTION_BLOCK
`,
        ],
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ],
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.compileResult.ast).toBeDefined();
    expect(result.compileResult.headerCode).toContain("T_A");
    expect(result.compileResult.headerCode).toContain("T_B");
    expect(result.compileResult.headerCode).toContain("FB_A");
    expect(result.compileResult.headerCode).toContain("FB_B");
    expect(result.compileResult.headerCode).toContain("F_B");
    expect(result.compileResult.headerCode).toContain("G_B");
  });

  it("compiles a three-library dependency cycle A -> B -> C -> A", () => {
    const result = compileGroup(
      [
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
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
        { name: "LibC", files: ["c.st"] },
      ],
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.compileResult.ast).toBeDefined();
  });

  it("resolves sibling namespaces owner-aware: siblings do not block qualifiers", () => {
    const result = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `FUNCTION A_F : INT
A_F := LibC.C_F();
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE LIBC : INT; END_TYPE
FUNCTION B_F : INT
B_F := 2;
END_FUNCTION
`,
        ],
        [
          "LibC",
          "c.st",
          `FUNCTION C_F : INT
C_F := 1;
END_FUNCTION
`,
        ],
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
        { name: "LibC", files: ["c.st"] },
      ],
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.compileResult.headerCode).toContain("C_F");
  });

  it("hoists identical array-of-arrays element types per owning library", () => {
    const result = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `FUNCTION_BLOCK FB_A
VAR a : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
END_FUNCTION_BLOCK
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION_BLOCK FB_B
VAR b : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
END_FUNCTION_BLOCK
`,
        ],
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ],
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const hoisted = result.compileResult.ast!.types.filter(
      (t) => t.inlineElement !== undefined,
    );
    expect(hoisted).toHaveLength(2);
    expect(new Set(hoisted.map((t) => t.name)).size).toBe(2);
    const owners = new Map(hoisted.map((t) => [t.name, t.libraryOwner]));
    expect([...owners.values()].sort()).toEqual(["LibA", "LibB"]);
    for (const type of hoisted) {
      const owned = result.ownership.declarations.filter(
        (d) =>
          d.kind === "type" && d.name.toUpperCase() === type.name.toUpperCase(),
      );
      expect(owned).toHaveLength(1);
      expect(owned[0]?.library).toBe(type.libraryOwner);
      const chunk = result.chunks.find(
        (c) => c.kind === "type" && c.name === type.name,
      );
      expect(chunk?.library).toBe(type.libraryOwner);
    }
  });

  it("rejects sibling stNamespace collisions and self-qualified collisions with dependencies", () => {
    const siblingCollision = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `FUNCTION A_F : INT
A_F := 1;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION B_F : INT
B_F := 2;
END_FUNCTION
`,
        ],
      ],
      [
        { name: "LibA", stNamespace: "SharedNS", files: ["a.st"] },
        { name: "LibB", stNamespace: "SharedNS", files: ["b.st"] },
      ],
    );
    expect(siblingCollision.success).toBe(false);
    expect(
      siblingCollision.errors.some(
        (e) =>
          e.message.includes("duplicate stNamespace") &&
          e.message.includes("SharedNS") &&
          e.message.includes("LibA"),
      ),
    ).toBe(true);

    const ext = compileStlib(
      [
        {
          source: `FUNCTION EXT_F : INT
EXT_F := 5;
END_FUNCTION
`,
          fileName: "ext.st",
        },
      ],
      {
        name: "ExtLib",
        version: "1.0.0",
        namespace: "ExtLib",
        stNamespace: "NS",
      },
    );
    expect(ext.errors).toEqual([]);
    const depCollision = compileLibraryGroup(
      manifest([{ name: "LibA", stNamespace: "NS", files: ["a.st"] }]),
      sources([
        [
          "LibA",
          "a.st",
          `FUNCTION F_A : INT
F_A := NS.F_A();
END_FUNCTION
`,
        ],
      ]),
      { ...FEATURES, dependencies: [ext.archive] },
    );
    expect(depCollision.success).toBe(false);
    expect(depCollision.errors).toHaveLength(1);
    const collision = depCollision.errors[0]!;
    expect(collision.message).toContain("collides");
    expect(collision.message).toContain("LibA");
    expect(collision.message).toContain("ExtLib");
    expect(collision.file).toBe("a.st");
    expect(collision.library).toBe("LibA");
  });

  it("resolves a unique self-qualified sibling reference beside a dependency", () => {
    const ext = compileStlib(
      [
        {
          source: `FUNCTION EXT_F : INT
EXT_F := 5;
END_FUNCTION
`,
          fileName: "ext.st",
        },
      ],
      {
        name: "ExtLib",
        version: "1.0.0",
        namespace: "ExtLib",
        stNamespace: "ExtNS",
      },
    );
    expect(ext.errors).toEqual([]);
    const result = compileLibraryGroup(
      manifest([{ name: "LibA", stNamespace: "NS_A", files: ["a.st"] }]),
      sources([
        [
          "LibA",
          "a.st",
          `FUNCTION F_A : INT
F_A := 1;
END_FUNCTION
FUNCTION A_WRAP : INT
A_WRAP := NS_A.F_A() + ExtNS.EXT_F();
END_FUNCTION
`,
        ],
      ]),
      { ...FEATURES, dependencies: [ext.archive] },
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.compileResult.headerCode).toContain("A_WRAP");
  });

  it("does not warn on a sibling qualifier colliding with an ambiguous external name", () => {
    const ext = (name: string): ReturnType<typeof compileStlib> =>
      compileStlib(
        [
          {
            source: `FUNCTION LIBC : INT
LIBC := 1;
END_FUNCTION
`,
            fileName: `${name}.st`,
          },
        ],
        {
          name,
          version: "1.0.0",
          namespace: name,
          stNamespace: `ExtNS${name}`,
        },
      );
    const one = ext("Ext1");
    const two = ext("Ext2");
    expect(one.errors).toEqual([]);
    expect(two.errors).toEqual([]);
    const result = compileLibraryGroup(
      manifest([{ name: "LibC", files: ["c.st"] }]),
      sources([
        [
          "LibC",
          "c.st",
          `FUNCTION F_C : INT
F_C := 1;
END_FUNCTION
FUNCTION CALL_C : INT
CALL_C := LibC.F_C();
END_FUNCTION
`,
        ],
      ]),
      { ...FEATURES, dependencies: [one.archive, two.archive] },
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(
      result.warnings.some(
        (w) => w.message.includes("ambiguous") && w.message.includes("LIBC"),
      ),
    ).toBe(false);
  });

  it("refreshes direct compile ownership after codegen with input-default functions", () => {
    const result = compile(
      `VAR_GLOBAL CONSTANT C : INT := 7; END_VAR
FUNCTION F : INT
VAR_INPUT a : INT := C; END_VAR
F := a;
END_FUNCTION
`,
      {
        fileName: "a.st",
        emitChunkMarkers: true,
        cppNamesAsDeclared: true,
        libraryGroup: {
          libraries: [
            {
              name: "LibA",
              version: "1.0.0",
              namespace: "LibA",
              stNamespace: "LibA",
              files: ["a.st"],
            },
          ],
          sourceOwners: [{ fileName: "a.st", library: "LibA" }],
        },
      },
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const ast = result.ast!;
    const inputDefault = ast.functions.find((f) => f.name.startsWith("__DEF_"));
    expect(inputDefault).toBeDefined();
    expect(inputDefault?.libraryOwner).toBe("LibA");
    const ownership = result.libraryOwnership!;
    expect(ownership).toBeDefined();
    const owned = ownership.declarations.find(
      (d) =>
        d.kind === "function" &&
        d.name.toUpperCase() === inputDefault!.name.toUpperCase(),
    );
    expect(owned?.library).toBe("LibA");
    expect(
      ownership.chunks.some(
        (c) =>
          c.kind === "function" &&
          c.name.toUpperCase() === inputDefault!.name.toUpperCase() &&
          c.library === "LibA",
      ),
    ).toBe(true);
    expect(ownership.chunks.every((c) => c.library === "LibA")).toBe(true);
  });

  it("still resolves external archive namespaces beside sibling libraries", () => {
    const ext = compileStlib(
      [
        {
          source: `FUNCTION EXT_F : INT
EXT_F := 5;
END_FUNCTION
`,
          fileName: "ext.st",
        },
      ],
      {
        name: "ExtLib",
        version: "1.0.0",
        namespace: "ExtLib",
        stNamespace: "ExtNS",
      },
    );
    expect(ext.errors).toEqual([]);
    const result = compileLibraryGroup(
      manifest([
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `FUNCTION A_F : INT
A_F := ExtNS.EXT_F() + LibB.B_F();
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION B_F : INT
B_F := 2;
END_FUNCTION
`,
        ],
      ]),
      { ...FEATURES, dependencies: [ext.archive] },
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.compileResult.headerCode).toContain("EXT_F");
    expect(result.compileResult.headerCode).toContain("B_F");
  });

  it("reaches a sibling-qualified name past a POU-local declaration of the name", () => {
    const build = (value: string): ReturnType<typeof compileGroup> =>
      compileGroup(
        [
          [
            "LibA",
            "a.st",
            `FUNCTION A_F : INT
VAR B_F : INT; END_VAR
A_F := ${value};
END_FUNCTION
`,
          ],
          [
            "LibB",
            "b.st",
            `FUNCTION B_F : INT
B_F := 2;
END_FUNCTION
`,
          ],
        ],
        [
          { name: "LibA", files: ["a.st"] },
          { name: "LibB", files: ["b.st"] },
        ],
      );
    expect(build("LibB.B_F() + B_F").errors).toEqual([]);
    const uncalled = build("LibB.B_F");
    expect(uncalled.success).toBe(false);
    expect(uncalled.errors).toMatchObject([
      {
        message: "'B_F' names a function; call it with 'B_F(...)'",
        file: "a.st",
        library: "LibA",
      },
    ]);
  });

  it("resolves sibling enum members and globals through their namespaces", () => {
    const result = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `FUNCTION A_F : INT
VAR
  e : LibB.E_B;
  g : INT;
END_VAR
e := LibB.E_B.Red;
g := LibB.G_B;
A_F := 1;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE E_B : (Red, Blue); END_TYPE
VAR_GLOBAL G_B : INT := 3; END_VAR
`,
        ],
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ],
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.compileResult.headerCode).toContain("G_B");
  });

  it("assigns exactly one owner to every top-level declaration, including hoisted ones", () => {
    const result = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `VAR_GLOBAL G : INT := 1; END_VAR
TYPE Arr2D : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_TYPE
TYPE RA : REFERENCE TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK FB_A
VAR
  state : (Idle, Running);
  level : INT(0..10);
END_VAR
END_FUNCTION_BLOCK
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
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ],
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const ast = result.compileResult.ast!;
    const hoisted = ast.types.filter(
      (t) => t.inline !== undefined || t.inlineElement !== undefined,
    );
    expect(hoisted.length).toBeGreaterThanOrEqual(3);
    for (const type of hoisted) {
      expect(type.libraryOwner).toBe("LibA");
      const owned = result.ownership.declarations.filter(
        (d) =>
          d.kind === "type" && d.name.toUpperCase() === type.name.toUpperCase(),
      );
      expect(owned).toHaveLength(1);
      expect(owned[0]?.library).toBe("LibA");
    }
    const aliases = ast.referenceArrayAliases ?? [];
    expect(aliases.some((t) => t.name === "RA")).toBe(true);
    expect(
      result.ownership.declarations.filter(
        (d) => d.kind === "type" && d.name.toUpperCase() === "RA",
      ),
    ).toHaveLength(1);
    expect(ast.globalVarBlocks[0]?.libraryOwner).toBe("LibA");
    expect(ast.functionBlocks[0]?.libraryOwner).toBe("LibA");
    expect(ast.functions[0]?.libraryOwner).toBe("LibB");
    expect(
      result.ownership.declarations.filter(
        (d) => d.kind === "global" && d.name.toUpperCase() === "G",
      ),
    ).toHaveLength(1);
    expect(
      result.ownership.declarations.find(
        (d) => d.kind === "global" && d.name.toUpperCase() === "G",
      )?.library,
    ).toBe("LibA");
    expect(result.chunks.length).toBeGreaterThan(0);
    for (const chunk of result.chunks) {
      expect(["LibA", "LibB"]).toContain(chunk.library);
      expect(result.ownership.ownerOfChunk(chunk.kind, chunk.name)).toBe(
        chunk.library,
      );
    }
    expect(
      result.chunks.some(
        (c) =>
          c.kind === "type" &&
          c.name.toUpperCase().startsWith("__INLINE_") &&
          c.library === "LibA",
      ),
    ).toBe(true);
    expect(
      result.ownership.declarations.every((d) =>
        ["LibA", "LibB"].includes(d.library),
      ),
    ).toBe(true);
  });

  it("allows a top-level name exported by two libraries under library-scoped C++ names", () => {
    const result = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `FUNCTION Foo : INT
Foo := 1;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `\nFUNCTION Foo : INT
Foo := 2;
END_FUNCTION
`,
        ],
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ],
    );
    expect(result.success).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.compileResult.headerCode).toContain("FOO__LIBA");
    expect(result.compileResult.headerCode).toContain("FOO__LIBB");
  });

  it("keeps reporting semantic diagnostics when two libraries share a name", () => {
    const result = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `FUNCTION Foo : INT
Foo := 1;
END_FUNCTION
FUNCTION Bad : INT
VAR x : MissingType; END_VAR
Bad := NotDeclared;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION Foo : INT
Foo := 2;
END_FUNCTION
FUNCTION BadRef : INT
BadRef := LibMissing.Nope();
END_FUNCTION
`,
        ],
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ],
    );
    expect(result.success).toBe(false);
    expect(
      result.errors.some(
        (e) =>
          e.message.includes("MissingType") ||
          e.message.includes("NotDeclared") ||
          e.message.includes("LibMissing"),
      ),
    ).toBe(true);
    expect(
      result.errors.some((e) => e.message.includes("already exports")),
    ).toBe(false);
  });

  it("allows duplicate top-level globals across libraries under distinct C++ names", () => {
    const result = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `VAR_GLOBAL Shared : INT := 1; END_VAR
`,
        ],
        [
          "LibB",
          "b.st",
          `\nVAR_GLOBAL Shared : INT := 2; END_VAR
`,
        ],
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ],
    );
    expect(result.success).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.compileResult.headerCode).toContain("SHARED__LIBA");
    expect(result.compileResult.headerCode).toContain("SHARED__LIBB");
  });

  it("still refuses duplicate exports within one library with both locations", () => {
    const result = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `FUNCTION Foo : INT
Foo := 1;
END_FUNCTION
FUNCTION Foo : INT
Foo := 2;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION Bar : INT
Bar := 3;
END_FUNCTION
`,
        ],
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
      ],
    );
    expect(result.success).toBe(false);
    const error = result.errors.find((e) =>
      e.message.includes("already exports"),
    );
    expect(error).toBeDefined();
    expect(error?.message).toContain("Library 'LibA' declares 'Foo'");
    expect(error?.file).toBe("a.st");
    expect(error?.library).toBe("LibA");
  });

  it("reports a hard diagnostic when a top-level declaration has no owner", () => {
    const result = compile("FUNCTION F : INT\nF := 1;\nEND_FUNCTION\n", {
      fileName: "unowned.st",
      libraryGroup: {
        libraries: [
          {
            name: "LibA",
            version: "1.0.0",
            namespace: "LibA",
            stNamespace: "LibA",
            files: ["other.st"],
          },
        ],
        sourceOwners: [{ fileName: "other.st", library: "LibA" }],
      },
    });
    expect(result.success).toBe(false);
    expect(result.errors).toHaveLength(1);
    const error = result.errors[0]!;
    expect(error.message).toContain("no owning library");
    expect(error.file).toBe("unowned.st");
    expect(error.line).toBe(1);
    expect(error.column).toBe(1);
  });

  it("attributes a member diagnostic to its file and library without cycle cascades", () => {
    const result = compileGroup(
      [
        [
          "LibA",
          "a.st",
          `TYPE TA : INT; END_TYPE
FUNCTION FA : INT
VAR x : LibB.TB; END_VAR
FA := LibB.FB();
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE TB : INT; END_TYPE
FUNCTION FB : INT
VAR x : MissingType; END_VAR
FB := 1;
END_FUNCTION
`,
        ],
        [
          "LibC",
          "c.st",
          `TYPE TC : INT; END_TYPE
FUNCTION FC : INT
VAR CONSTANT K : INT; x : LibA.TA; y : LibB.TB; END_VAR
FC := 1;
END_FUNCTION
`,
        ],
      ],
      [
        { name: "LibA", files: ["a.st"] },
        { name: "LibB", files: ["b.st"] },
        { name: "LibC", files: ["c.st"] },
      ],
    );
    expect(result.success).toBe(false);
    expect(result.errors).toHaveLength(1);
    const error = result.errors[0]!;
    expect(error.message).toContain("Undefined type 'MissingType'");
    expect(error.file).toBe("b.st");
    expect(error.line).toBe(3);
    expect(error.column).toBeGreaterThan(0);
    expect(error.library).toBe("LibB");
    const warning = result.warnings.find((w) =>
      w.message.includes("CONSTANT variable 'K' has no initializer"),
    );
    expect(warning).toBeDefined();
    expect(warning?.file).toBe("c.st");
    expect(warning?.line).toBe(3);
    expect(warning?.library).toBe("LibC");
  });

  it("looks up a block two libraries declare after the renaming", () => {
    const LIBRARIES = [
      { name: "LibA", files: ["a.st"] },
      { name: "LibB", files: ["b.st"] },
    ];
    const a = `FUNCTION_BLOCK FB_6
VAR w : INT; END_VAR
METHOD add : INT
VAR_INPUT q : INT; END_VAR
add := q;
END_METHOD
w := THIS^.add(q := 1);
w := add(q := 1);
END_FUNCTION_BLOCK
`;
    const b =
      "FUNCTION_BLOCK FB_6\nVAR y : INT; END_VAR\ny := 1;\nEND_FUNCTION_BLOCK\n";
    const result = compileLibraryGroup(
      manifest(LIBRARIES),
      sources([
        ["LibA", "a.st", a],
        ["LibB", "b.st", b],
      ]),
      { features: TWINCAT },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    expect(result.success).toBe(true);
  });

  it("records a METHOD's effects by the block of its own library", () => {
    const a = `FUNCTION_BLOCK Base
VAR w : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_6 EXTENDS Base
METHOD M : INT
w := 1;
M := w;
END_METHOD
END_FUNCTION_BLOCK
`;
    const b =
      "FUNCTION_BLOCK FB_6\nVAR y : INT; END_VAR\ny := 1;\nEND_FUNCTION_BLOCK\n";
    const effects = (entries: Array<[string, string, string]>): unknown[] => {
      const result = compileLibraries(
        manifest(entries.map(([name, file]) => ({ name, files: [file] }))),
        sources(entries),
        { features: TWINCAT },
      );
      expect(result.errors.map((e) => e.message)).toEqual([]);
      const text = JSON.stringify(result.archives);
      return [
        ...text.matchAll(/"name":"M","returnType".*?"effects":(\{[^}]*\})/g),
      ].map((m) => m[1]);
    };
    const alone = effects([["LibA", "a.st", a]]);
    expect(alone).toEqual(['{"instance":true}']);
    expect(
      effects([
        ["LibA", "a.st", a],
        ["LibB", "b.st", b],
      ]),
    ).toEqual(alone);
  });
});
