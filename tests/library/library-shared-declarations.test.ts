// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Multi-library group compilation with shared top-level declaration names:
 * each library keeps its own ST declaration and archive manifest entry, runs
 * under a library-scoped C++ name, and loads side by side through its
 * namespace or by bare name (first loaded).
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

const ON = { features: ["+library_namespaces"] };

const manifest = (
  libraries: Array<{
    name: string;
    stNamespace?: string;
    files?: string[];
  }>,
) => ({
  libraries: libraries.map((library) => ({
    name: library.name,
    ...(library.stNamespace !== undefined
      ? { stNamespace: library.stNamespace }
      : {}),
    files: library.files ?? [`${library.name.toLowerCase()}.st`],
  })),
});

const sources = (
  entries: Array<[string, string, string]>,
): LibraryGroupSourceFile[] =>
  entries.map(([library, fileName, source]) => ({
    library,
    fileName,
    source,
  }));

const errorsOf = (r: { errors: Array<{ message: string }> }): string[] =>
  r.errors.map((e) => e.message);

describe("multi-library shared declaration names", () => {
  it("isolates duplicated FUNCTIONs, manifests, chunks and cyclic dependencies", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["lba.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["lbb.st"] },
      ]),
      sources([
        [
          "LibA",
          "lba.st",
          `FUNCTION F_Shared : INT
F_Shared := 10 + Nsb.F_Shared();
END_FUNCTION
FUNCTION H_A : INT
H_A := Nsb.F_Shared();
END_FUNCTION
`,
        ],
        [
          "LibB",
          "lbb.st",
          `FUNCTION F_Shared : INT
F_Shared := 20;
END_FUNCTION
FUNCTION H_B : INT
H_B := Nsa.F_Shared();
END_FUNCTION
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.manifest.name).toBe("LibA");
    expect(b.manifest.name).toBe("LibB");
    expect(a.manifest.stNamespace).toBe("Nsa");
    expect(b.manifest.stNamespace).toBe("Nsb");
    expect(a.manifest.sourceFiles).toEqual(["lba.st"]);
    expect(b.manifest.sourceFiles).toEqual(["lbb.st"]);
    expect(
      a.manifest.functions.find((f) => f.name === "F_SHARED"),
    ).toMatchObject({
      cppName: "F_SHARED__NSA",
    });
    expect(
      b.manifest.functions.find((f) => f.name === "F_SHARED"),
    ).toMatchObject({
      cppName: "F_SHARED__NSB",
    });
    expect(a.chunks.map((c) => c.name).sort()).toEqual([
      "F_SHARED__NSA",
      "H_A",
    ]);
    expect(b.chunks.map((c) => c.name).sort()).toEqual([
      "F_SHARED__NSB",
      "H_B",
    ]);
    const fa = a.chunks.find((c) => c.name === "F_SHARED__NSA")!;
    const hb = b.chunks.find((c) => c.name === "H_B")!;
    expect(fa.cpp).toContain("F_SHARED__NSB()");
    expect(fa.cpp).toContain("F_SHARED__NSA_result");
    expect(hb.cpp).toContain("F_SHARED__NSA()");
    expect(fa.deps).toContainEqual({ library: "LibB", name: "F_SHARED__NSB" });
    expect(hb.deps).toContainEqual({ library: "LibA", name: "F_SHARED__NSA" });
    expect(a.dependencies).toEqual([{ name: "LibB", version: "1.0.0" }]);
    expect(b.dependencies).toEqual([{ name: "LibA", version: "1.0.0" }]);
  });

  it("resolves qualified names per library and bare names by load order", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["lba.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["lbb.st"] },
      ]),
      sources([
        [
          "LibA",
          "lba.st",
          `FUNCTION F_Shared : INT
F_Shared := 10;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "lbb.st",
          `FUNCTION F_Shared : INT
F_Shared := 20;
END_FUNCTION
FUNCTION G_Shared : INT
G_Shared := F_Shared();
END_FUNCTION
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    // LibB's bare call resolves its own declaration, not LibA's.
    expect(b.chunks.find((c) => c.name === "G_SHARED")?.cpp).toContain(
      "F_SHARED__NSB()",
    );
    const program = `PROGRAM Main
VAR r : INT; END_VAR
r := Nsa.F_Shared() + Nsb.F_Shared() + F_Shared();
END_PROGRAM
`;
    const forward = compile(program, { libraries: [a, b], ...ON });
    expect(errorsOf(forward)).toEqual([]);
    expect(forward.success).toBe(true);
    expect(forward.warnings.some((w) => w.message.includes("ambiguous"))).toBe(
      true,
    );
    expect(forward.warnings[0]?.message).toContain(
      "takes the declaration of 'LibA', the first loaded",
    );
    expect(forward.warnings[0]?.message).toContain("Nsa.F_Shared");
    expect(forward.warnings[0]?.message).toContain("Nsb.F_Shared");
    expect(forward.cppCode).toContain("F_SHARED__NSA()");
    expect(forward.cppCode).toContain("F_SHARED__NSB()");

    const reverse = compile(program, { libraries: [b, a], ...ON });
    expect(errorsOf(reverse)).toEqual([]);
    expect(reverse.success).toBe(true);
    expect(reverse.warnings[0]?.message).toContain(
      "takes the declaration of 'LibB', the first loaded",
    );
    // The last call of the program is the bare one: LibB first.
    expect(reverse.cppCode).toMatch(
      /R = strucpp::iec_add<DINT_t>\(\{strucpp::iec_add<DINT_t>\(\{F_SHARED__NSA\(\), F_SHARED__NSB\(\)\}\), F_SHARED__NSB\(\)\}\)/,
    );
  });

  it("each archive works alone through its own namespace and bare name", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          "FUNCTION F_Shared : INT F_Shared := 10; END_FUNCTION",
        ],
        [
          "LibB",
          "b.st",
          "FUNCTION F_Shared : INT F_Shared := 20; END_FUNCTION",
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    for (const archive of result.archives) {
      const ns = archive.manifest.stNamespace!;
      for (const call of ["F_Shared()", `${ns}.F_Shared()`]) {
        const r = compile(
          `PROGRAM Main VAR r : INT; END_VAR r := ${call}; END_PROGRAM`,
          { libraries: [archive], ...ON },
        );
        expect(errorsOf(r)).toEqual([]);
        expect(r.success).toBe(true);
        expect(r.cppCode).toContain(`F_SHARED__${ns.toUpperCase()}()`);
      }
    }
  });

  it("isolates duplicated TYPE, FUNCTION_BLOCK, INTERFACE and global declarations", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
INTERFACE I_Shared METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FB_Shared IMPLEMENTS I_Shared
METHOD M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL G_Shared : INT := 7; END_VAR
FUNCTION Use_A : INT
VAR t : T_Shared; fb : FB_Shared; END_VAR
t.v := G_Shared;
fb();
Use_A := t.v + fb.M() + Nsb.G_Shared + Nsb.F_Shared();
END_FUNCTION
FUNCTION F_Shared : INT F_Shared := 1; END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE T_Shared : STRUCT v : INT; w : INT; END_STRUCT; END_TYPE
INTERFACE I_Shared METHOD M : INT VAR_INPUT onlyB : INT; END_VAR END_METHOD END_INTERFACE
FUNCTION_BLOCK FB_Shared IMPLEMENTS I_Shared
METHOD M : INT VAR_INPUT onlyB : INT; END_VAR M := 2; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL G_Shared : INT := 9; END_VAR
FUNCTION Use_B : INT
VAR t : T_Shared; fb : FB_Shared; END_VAR
t.v := G_Shared;
fb();
Use_B := t.v + fb.M() + Nsa.G_Shared + Nsa.F_Shared();
END_FUNCTION
FUNCTION F_Shared : INT F_Shared := 2; END_FUNCTION
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.manifest.types.find((t) => t.name === "T_SHARED")?.cppName).toBe(
      "T_SHARED__NSA",
    );
    expect(b.manifest.types.find((t) => t.name === "T_SHARED")?.cppName).toBe(
      "T_SHARED__NSB",
    );
    expect(
      a.manifest.functionBlocks.find((f) => f.name === "FB_SHARED")?.cppName,
    ).toBe("FB_SHARED__NSA");
    expect(
      b.manifest.functionBlocks.find((f) => f.name === "FB_SHARED")?.cppName,
    ).toBe("FB_SHARED__NSB");
    expect(
      a.manifest.interfaces?.find((i) => i.name === "I_SHARED")?.cppName,
    ).toBe("I_SHARED__NSA");
    expect(
      b.manifest.interfaces?.find((i) => i.name === "I_SHARED")?.cppName,
    ).toBe("I_SHARED__NSB");
    expect(
      a.manifest.globals?.find((g) => g.name === "G_SHARED"),
    ).toMatchObject({ cppName: "G_SHARED__NSA" });
    expect(
      b.manifest.globals?.find((g) => g.name === "G_SHARED"),
    ).toMatchObject({ cppName: "G_SHARED__NSB" });
    expect(a.chunks.map((c) => c.name)).toEqual(
      expect.arrayContaining([
        "T_SHARED__NSA",
        "FB_SHARED__NSA",
        "I_SHARED__NSA",
        "G_SHARED__NSA",
        "F_SHARED__NSA",
      ]),
    );
    expect(b.chunks.map((c) => c.name)).toEqual(
      expect.arrayContaining([
        "T_SHARED__NSB",
        "FB_SHARED__NSB",
        "I_SHARED__NSB",
        "G_SHARED__NSB",
        "F_SHARED__NSB",
      ]),
    );

    const program = `PROGRAM Main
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
tb.v := Nsb.G_Shared;
fa();
fb();
ia := fa;
ib := fb;
r := ta.v + tb.v + fa.M() + fb.M() + Nsa.F_Shared() + Nsb.F_Shared();
END_PROGRAM
`;
    for (const libraries of [
      [a, b],
      [b, a],
    ]) {
      const r = compile(program, { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
      expect(r.headerCode).toContain("T_SHARED__NSA");
      expect(r.headerCode).toContain("T_SHARED__NSB");
      expect(r.headerCode).toContain("FB_SHARED__NSA");
      expect(r.headerCode).toContain("FB_SHARED__NSB");
      expect(r.headerCode).toContain("G_SHARED__NSA");
      expect(r.headerCode).toContain("G_SHARED__NSB");
      expect(r.cppCode).not.toContain("SHARED__NSA__NSB");
    }

    const reverseProgram = `PROGRAM Main
VAR
  t : T_Shared;
  fb : FB_Shared;
  i : I_Shared;
  r : INT;
END_VAR
t.v := G_Shared;
fb();
i := fb;
r := t.v + fb.M() + G_Shared + F_Shared();
END_PROGRAM
`;
    const reverse = compile(reverseProgram, { libraries: [b, a], ...ON });
    expect(errorsOf(reverse)).toEqual([]);
    expect(reverse.success).toBe(true);
    expect(reverse.headerCode).toContain("T_SHARED__NSB");
    expect(reverse.cppCode).toContain("G_SHARED__NSB");
    expect(reverse.cppCode).toContain("F_SHARED__NSB()");
    const warnings = reverse.warnings.map((w) => w.message).join("\n");
    for (const name of [
      "T_Shared",
      "FB_Shared",
      "I_Shared",
      "G_Shared",
      "F_Shared",
    ]) {
      expect(warnings).toContain(
        `'${name}' is ambiguous: the libraries 'LibB' and 'LibA' declare it`,
      );
      expect(warnings).toContain(`Nsb.${name}`);
      expect(warnings).toContain(`Nsa.${name}`);
    }
  });

  it("isolates duplicated enumeration TYPE declarations", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE E_Shared : (Red, Green); END_TYPE
FUNCTION F_A : E_Shared
F_A := E_Shared#Green;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE E_Shared : (Red, Green, OnlyB); END_TYPE
FUNCTION F_B : E_Shared
F_B := E_Shared#Red;
END_FUNCTION
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.manifest.types.find((t) => t.name === "E_SHARED")).toMatchObject({
      kind: "enum",
      cppName: "E_SHARED__NSA",
    });
    expect(b.manifest.types.find((t) => t.name === "E_SHARED")).toMatchObject({
      kind: "enum",
      cppName: "E_SHARED__NSB",
    });
    const program = `PROGRAM Main
VAR a : Nsa.E_Shared; b : Nsb.E_Shared; r : BOOL; END_VAR
a := Nsa.E_Shared#Green;
b := Nsb.E_Shared#Red;
r := Nsa.F_A() = Nsa.E_Shared#Green;
END_PROGRAM
`;
    for (const libraries of [
      [a, b],
      [b, a],
    ]) {
      const r = compile(program, { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
      expect(r.cppCode).toContain("E_SHARED__NSA::GREEN");
      expect(r.cppCode).toContain("E_SHARED__NSB::RED");
    }
  });

  it("each duplicated archive alone resolves its own declarations", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB_Shared
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_FUNCTION_BLOCK
VAR_GLOBAL G_Shared : INT := 7; END_VAR
FUNCTION F_Shared : INT F_Shared := 1; END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB_Shared
VAR_OUTPUT o : INT; END_VAR
o := 2;
END_FUNCTION_BLOCK
VAR_GLOBAL G_Shared : INT := 9; END_VAR
FUNCTION F_Shared : INT F_Shared := 2; END_FUNCTION
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    for (const archive of result.archives) {
      const ns = archive.manifest.stNamespace!;
      const r = compile(
        `PROGRAM Main
VAR t : ${ns}.T_Shared; fb : ${ns}.FB_Shared; r : INT; END_VAR
t.v := ${ns}.G_Shared;
fb();
r := t.v + fb.o + ${ns}.F_Shared();
END_PROGRAM
`,
        { libraries: [archive], ...ON },
      );
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
    }
  });

  it("keeps strict duplicate detection within one library", () => {
    const result = compileLibraries(
      manifest([{ name: "LibA", files: ["a.st", "b.st"] }, { name: "LibB" }]),
      sources([
        ["LibA", "a.st", "FUNCTION Dup : INT Dup := 1; END_FUNCTION"],
        ["LibA", "b.st", "FUNCTION Dup : INT Dup := 2; END_FUNCTION"],
        ["LibB", "libb.st", "FUNCTION Other : INT Other := 3; END_FUNCTION"],
      ]),
      ON,
    );
    expect(result.success).toBe(false);
    expect(result.archives).toEqual([]);
    expect(
      result.errors.some(
        (e) =>
          e.library === "LibA" &&
          e.file === "b.st" &&
          e.message.includes("already exports") &&
          e.message.includes("a.st"),
      ),
    ).toBe(true);
  });

  it("preserves single-library archive output when names are not shared", () => {
    const lib = compileStlib(
      [
        {
          fileName: "one.st",
          source: "FUNCTION Only : INT Only := 1; END_FUNCTION",
        },
      ],
      {
        name: "Solo",
        version: "1.0.0",
        namespace: "solo",
        stNamespace: "Solo",
        ...ON,
      },
    );
    expect(lib.errors).toEqual([]);
    expect(lib.archive.manifest.functions[0]).toMatchObject({ name: "ONLY" });
    expect(lib.archive.manifest.functions[0]?.cppName).toBeUndefined();
    expect(lib.archive.chunks[0]?.name).toBe("ONLY");
  });

  it("registers the second-loaded shared FUNCTION_BLOCK cppName alias in both load orders", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `FUNCTION_BLOCK FB_Shared
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_FUNCTION_BLOCK
`,
        ],
        [
          "LibB",
          "b.st",
          `FUNCTION_BLOCK FB_Shared
VAR_OUTPUT o : INT; END_VAR
o := 2;
END_FUNCTION_BLOCK
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const program = `FUNCTION_BLOCK X EXTENDS Nsb.FB_Shared
VAR_OUTPUT p : INT; END_VAR
p := 3;
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : X; b : Nsb.FB_Shared; b2 : Nsb.FB_Shared; r : INT; END_VAR
x();
b2 := b;
r := x.o + b2.o + x.p;
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const r = compile(program, { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
      expect(r.headerCode).toContain("class X : public FB_SHARED__NSB");
    }
  });

  it("resolves shared alias, enum alias and extends manifest references in both load orders", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
TYPE T_Alias : T_Shared; END_TYPE
TYPE E_Shared : (Red, Green); END_TYPE
TYPE E_Alias : E_Shared; END_TYPE
FUNCTION_BLOCK FB_Shared
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Child EXTENDS FB_Shared
VAR_OUTPUT p : INT; END_VAR
p := 11;
END_FUNCTION_BLOCK
FUNCTION Make : T_Alias
VAR t : T_Alias; END_VAR
t.v := 3;
Make := t;
END_FUNCTION
FUNCTION UseE : E_Alias
UseE := E_Shared#Green;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE T_Shared : STRUCT v : INT; w : INT; END_STRUCT; END_TYPE
TYPE T_Alias : T_Shared; END_TYPE
TYPE E_Shared : (Red, Green, OnlyB); END_TYPE
TYPE E_Alias : E_Shared; END_TYPE
FUNCTION_BLOCK FB_Shared
VAR_OUTPUT o : INT; END_VAR
o := 2;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Child EXTENDS FB_Shared
VAR_OUTPUT p : INT; END_VAR
p := 22;
END_FUNCTION_BLOCK
FUNCTION Make : T_Alias
VAR t : T_Alias; END_VAR
t.v := 4;
Make := t;
END_FUNCTION
FUNCTION UseE : E_Alias
UseE := E_Shared#Red;
END_FUNCTION
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const program = `PROGRAM Main
VAR
  ta : Nsa.T_Alias;
  tb : Nsb.T_Alias;
  ea : Nsa.E_Alias;
  eb : Nsb.E_Alias;
  fb : Nsb.FB_Child;
  r : INT;
END_VAR
ta := Nsa.Make();
tb := Nsb.Make();
ea := Nsa.UseE();
eb := Nsb.UseE();
fb();
r := ta.v + tb.v + fb.o + fb.p;
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const r = compile(program, { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
      expect(r.cppCode).toContain("T_ALIAS__NSA");
      expect(r.cppCode).toContain("E_ALIAS__NSB");
      expect(r.headerCode).toContain(
        "class FB_CHILD__NSB : public FB_SHARED__NSB",
      );
    }
  });

  it("rejects distinct shared interfaces in both orders and accepts source IMPLEMENTS via the bare alias", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
`,
        ],
        [
          "LibB",
          "b.st",
          `INTERFACE I_Shared
METHOD M : INT
END_METHOD
METHOD OnlyB : INT
END_METHOD
END_INTERFACE
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const distinct = `PROGRAM Main
VAR ia : Nsa.I_Shared; ib : Nsb.I_Shared; END_VAR
ia := ib;
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const r = compile(distinct, { libraries, ...ON });
      expect(r.success).toBe(false);
      expect(r.errors.some((e) => e.message.includes("does not extend"))).toBe(
        true,
      );
    }
    const source = `FUNCTION_BLOCK X IMPLEMENTS I_Shared
METHOD M : INT
M := 4;
END_METHOD
METHOD OnlyB : INT
OnlyB := 5;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : I_Shared; x : X; r : INT; END_VAR
i := x;
r := i.M();
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const r = compile(source, { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
      expect(r.cppCode).toContain("M()");
    }
    const qualifiedWrong = `FUNCTION_BLOCK X IMPLEMENTS Nsb.I_Shared
METHOD M : INT
M := 4;
END_METHOD
METHOD OnlyB : INT
OnlyB := 5;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : Nsa.I_Shared; x : X; END_VAR
i := x;
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const r = compile(qualifiedWrong, { libraries, ...ON });
      expect(r.success).toBe(false);
      expect(
        r.errors.some((e) => e.message.includes("does not implement")),
      ).toBe(true);
    }
  });

  it("rewrites shared type references in SIZEOF/XSIZEOF and STRING length constants", () => {
    const OPTS = {
      features: ["+library_namespaces", "+vendor_operators"],
    };
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
TYPE E_Shared : (Red, Green); END_TYPE
VAR_GLOBAL CONSTANT G_Len : INT := 4; END_VAR
FUNCTION Size_A : INT
VAR x : STRING(G_Len); END_VAR
Size_A := SIZEOF(T_Shared) + SIZEOF(E_Shared) + XSIZEOF(x);
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE T_Shared : STRUCT v : INT; w : INT; END_STRUCT; END_TYPE
TYPE E_Shared : (Red, Green, OnlyB); END_TYPE
VAR_GLOBAL CONSTANT G_Len : INT := 6; END_VAR
FUNCTION Size_B : INT
VAR x : STRING(G_Len); END_VAR
Size_B := SIZEOF(T_Shared) + SIZEOF(E_Shared) + XSIZEOF(x);
END_FUNCTION
`,
        ],
      ]),
      OPTS,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.chunks.find((c) => c.name === "SIZE_A")?.cpp).toContain(
      "T_SHARED__NSA",
    );
    expect(a.chunks.find((c) => c.name === "SIZE_A")?.cpp).toContain(
      "E_SHARED__NSA",
    );
    expect(b.chunks.find((c) => c.name === "SIZE_B")?.cpp).toContain(
      "T_SHARED__NSB",
    );
    expect(b.chunks.find((c) => c.name === "SIZE_B")?.cpp).not.toContain(
      "G_LEN)",
    );
    for (const libraries of [
      [a, b],
      [b, a],
    ]) {
      const r = compile(
        `PROGRAM Main VAR r : INT; END_VAR r := Nsa.Size_A() + Nsb.Size_B(); END_PROGRAM`,
        { libraries, ...OPTS },
      );
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
    }
  });

  it("selects shared TYPE and global cppName by reference context in both load orders", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL T_Shared : INT := 7; END_VAR
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL T_Shared : INT := 9; END_VAR
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.manifest.types.find((t) => t.name === "T_SHARED")?.cppName).toBe(
      "T_SHARED__NSA",
    );
    expect(
      a.manifest.globals?.find((g) => g.name === "T_SHARED")?.cppName,
    ).toBe("T_SHARED__NSA_");
    const program = `PROGRAM Main
VAR t : Nsa.T_Shared; r : INT; END_VAR
t.v := Nsa.T_Shared;
r := t.v + Nsb.T_Shared;
END_PROGRAM
`;
    for (const libraries of [
      [a, b],
      [b, a],
    ]) {
      const r = compile(program, { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
      expect(r.headerCode).toContain("inline IEC_INT T_SHARED__NSA_ = 7");
      expect(r.headerCode).toContain("inline IEC_INT T_SHARED__NSB_ = 9");
      expect(r.cppCode).toContain("T_SHARED__NSA_");
      expect(r.cppCode).toContain("T_SHARED__NSB_");
    }
  });

  it("keeps refusing cross-library PROGRAM and CONFIGURATION duplicates", () => {
    for (const source of [
      "PROGRAM PRG_Shared END_PROGRAM",
      "CONFIGURATION Cfg_Shared END_CONFIGURATION",
    ]) {
      const result = compileLibraries(
        manifest([
          { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
          { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
        ]),
        sources([
          ["LibA", "a.st", source],
          ["LibB", "b.st", source],
        ]),
        ON,
      );
      expect(result.success).toBe(false);
      expect(result.archives).toEqual([]);
      expect(
        result.errors.some(
          (e) =>
            e.library === "LibB" &&
            e.message.includes("already exported by library 'LibA'"),
        ),
      ).toBe(true);
    }
  });

  it("resolves type-context VariableExpressions before same-name globals in group sources", () => {
    const source = (suffix: string) => `TYPE E_Shared : (Red, Green); END_TYPE
TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL E_Shared : INT := 7; END_VAR
VAR_GLOBAL T_Shared : INT := 9; END_VAR
FUNCTION UseE_${suffix} : E_Shared
UseE_${suffix} := E_Shared#Green;
END_FUNCTION
FUNCTION UseT_${suffix} : INT
VAR t : T_Shared; END_VAR
t.v := T_Shared;
UseT_${suffix} := t.v + SIZEOF(T_Shared);
END_FUNCTION
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source("A")],
        ["LibB", "b.st", source("B")],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.chunks.find((c) => c.name === "USEE_A")?.cpp).toContain(
      "E_SHARED__NSA::GREEN",
    );
    expect(a.chunks.find((c) => c.name === "USEE_A")?.cpp).not.toContain(
      "E_SHARED__NSA_::GREEN",
    );
    const useT = a.chunks.find((c) => c.name === "USET_A")?.cpp ?? "";
    expect(useT).toContain("T_SHARED__NSA_");
    expect(useT).toContain("T_SHARED__NSA");
    expect(useT).not.toContain("IEC_SIZEOF(T_SHARED__NSA_)");
    const program = `PROGRAM Main VAR r : INT; END_VAR
r := Nsa.UseE_A() + Nsb.UseT_B();
END_PROGRAM
`;
    for (const libraries of [
      [a, b],
      [b, a],
    ]) {
      const r = compile(program, { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
    }
  });

  it("measures shared types in consumer SIZEOF/XSIZEOF despite a same-name global", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL T_Shared : INT := 7; END_VAR
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL T_Shared : INT := 9; END_VAR
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const OPTS = {
      features: ["+library_namespaces", "+vendor_operators"],
    };
    const cases: Array<[string, string, string]> = [
      ["SIZEOF(Nsa.T_Shared)", "T_SHARED__NSA", "first"],
      ["SIZEOF(Nsb.T_Shared)", "T_SHARED__NSB", "second"],
      ["SIZEOF(T_Shared)", "T_SHARED__NSA", "first"],
      ["XSIZEOF(Nsb.T_Shared)", "T_SHARED__NSB", "second"],
    ];
    for (const [expr, typeName] of cases) {
      for (const libraries of [
        [a, b],
        [b, a],
      ]) {
        const bare = /^(?:X?SIZEOF)\(T_/.test(expr);
        const expectedType = bare
          ? `T_SHARED__${libraries[0]!.manifest.stNamespace!.toUpperCase()}`
          : typeName;
        const r = compile(
          `PROGRAM Main VAR r : INT; END_VAR r := ${expr}; END_PROGRAM`,
          { libraries, ...OPTS },
        );
        expect(errorsOf(r)).toEqual([]);
        expect(r.success).toBe(true);
        expect(r.cppCode).toContain(
          `iec_size_of_type<::strucpp::${expectedType}>`,
        );
        expect(r.cppCode).not.toContain("IEC_SIZEOF(T_SHARED__NS");
      }
    }
  });

  it("keeps first-loaded legacy interfaces when mixed with shared-cppName archives", () => {
    const legacy = compileStlib(
      [
        {
          fileName: "legacy.st",
          source: `INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
`,
        },
      ],
      {
        name: "Legacy",
        version: "1.0.0",
        namespace: "leg",
        stNamespace: "Nsl",
        ...ON,
      },
    );
    expect(legacy.errors).toEqual([]);
    expect(legacy.archive.manifest.interfaces?.[0]?.cppName).toBeUndefined();
    const group = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
`,
        ],
        [
          "LibB",
          "b.st",
          `INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
`,
        ],
      ]),
      ON,
    );
    expect(group.errors).toEqual([]);
    const sharedA = group.archives[0]!;
    expect(sharedA.manifest.interfaces?.[0]?.cppName).toBe("I_SHARED__NSA");
    const legacySource = `FUNCTION_BLOCK FB_L IMPLEMENTS I_Shared
METHOD M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : Nsl.I_Shared; x : FB_L; END_VAR
x();
i := x;
END_PROGRAM
`;
    const legacyFirst = [
      loadStlibFromString(
        JSON.stringify(legacy.archive),
        legacy.archive.manifest.name,
      ),
      loadStlibFromString(JSON.stringify(sharedA), sharedA.manifest.name),
    ];
    const ok = compile(legacySource, { libraries: legacyFirst, ...ON });
    expect(errorsOf(ok)).toEqual([]);
    expect(ok.success).toBe(true);
    // The shared archive's bare alias must not overwrite the legacy interface.
    const distinct = `FUNCTION_BLOCK FB_L IMPLEMENTS I_Shared
METHOD M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : Nsa.I_Shared; x : FB_L; END_VAR
i := x;
END_PROGRAM
`;
    const bad = compile(distinct, { libraries: legacyFirst, ...ON });
    expect(bad.success).toBe(false);
    expect(
      bad.errors.some((e) => e.message.includes("does not implement")),
    ).toBe(true);

    const sharedFirst = [...legacyFirst].reverse();
    const sharedSource = `FUNCTION_BLOCK FB_S IMPLEMENTS I_Shared
METHOD M : INT M := 2; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : Nsa.I_Shared; x : FB_S; END_VAR
x();
i := x;
END_PROGRAM
`;
    const okReverse = compile(sharedSource, { libraries: sharedFirst, ...ON });
    expect(errorsOf(okReverse)).toEqual([]);
    expect(okReverse.success).toBe(true);
  });

  it("shadows shared names with inherited source and library-base FB members", () => {
    const source = (
      suffix: string,
      extra: string,
    ) => `VAR_GLOBAL G_Shared : INT := 5; END_VAR
FUNCTION M_Shared : INT
M_Shared := 100;
END_FUNCTION
FUNCTION P_Shared : INT
P_Shared := 100;
END_FUNCTION
FUNCTION Act : INT
Act := 100;
END_FUNCTION
FUNCTION_BLOCK FB_Base_${suffix}
VAR G_Shared : INT := 1; END_VAR
VAR r : INT; END_VAR
METHOD M_Shared : INT
M_Shared := 7;
END_METHOD
PROPERTY P_Shared : INT
GET
P_Shared := 8;
END_GET
END_PROPERTY
ACTION Act
G_Shared := 2;
END_ACTION
r := G_Shared + M_Shared();
END_FUNCTION_BLOCK
${extra}
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source("A", "")],
        [
          "LibB",
          "b.st",
          source(
            "B",
            `FUNCTION_BLOCK FB_Child EXTENDS Nsa.FB_Base_A
VAR r : INT; END_VAR
r := G_Shared + M_Shared() + P_Shared;
Act();
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_ChildOwn EXTENDS FB_Base_B
VAR r : INT; END_VAR
r := G_Shared + M_Shared() + P_Shared;
Act();
END_FUNCTION_BLOCK
`,
          ),
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    for (const name of ["FB_CHILD", "FB_CHILDOWN"]) {
      const cpp = b.chunks.find((c) => c.name === name)?.cpp ?? "";
      expect(cpp).toContain("G_SHARED");
      expect(cpp).toContain("M_SHARED()");
      expect(cpp).toContain("get_P_SHARED()");
      expect(cpp).toContain("ACT()");
      expect(cpp).not.toContain("G_SHARED__NSB");
      expect(cpp).not.toContain("M_SHARED__NSB");
      expect(cpp).not.toContain("ACT__NSB");
    }
    // Also a shared base declared in LibA is shadowed from LibB's derived FB.
    expect(a.chunks.some((c) => c.name === "FB_BASE_A")).toBe(true);

    // A library base from an external archive shadows in the same way.
    const dep = compileStlib(
      [
        {
          fileName: "dep.st",
          source: `FUNCTION_BLOCK FB_Base
VAR X_Shared : INT := 3; END_VAR
METHOD M_Shared : INT
M_Shared := 4;
END_METHOD
END_FUNCTION_BLOCK
`,
        },
      ],
      {
        name: "Dep",
        version: "1.0.0",
        namespace: "dep",
        stNamespace: "Dep",
        ...ON,
      },
    );
    expect(dep.errors).toEqual([]);
    const withDep = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `VAR_GLOBAL X_Shared : INT := 5; END_VAR
FUNCTION M_Shared : INT
M_Shared := 100;
END_FUNCTION
`,
        ],
        [
          "LibB",
          "b.st",
          `VAR_GLOBAL X_Shared : INT := 6; END_VAR
FUNCTION M_Shared : INT
M_Shared := 200;
END_FUNCTION
FUNCTION_BLOCK Child EXTENDS Dep.FB_Base
VAR r : INT; END_VAR
r := X_Shared + M_Shared();
END_FUNCTION_BLOCK
`,
        ],
      ]),
      { ...ON, dependencies: [dep.archive] },
    );
    expect(withDep.errors).toEqual([]);
    const child = withDep.archives[1]?.chunks.find(
      (c) => c.name === "CHILD",
    )?.cpp;
    expect(child).toContain("X_SHARED");
    expect(child).toContain("M_SHARED()");
    expect(child).not.toContain("X_SHARED__NSB");
    expect(child).not.toContain("M_SHARED__NSB");
  });

  it("keeps a local CONSTANT name in STRING lengths across function, FB, method, property and struct types", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `VAR_GLOBAL CONSTANT G_Len : INT := 4; END_VAR
TYPE T_Str : STRUCT s : STRING(G_Len); END_STRUCT; END_TYPE
FUNCTION Fn : INT
VAR CONSTANT G_Len : INT := 10; s : STRING(G_Len); END_VAR
Fn := SIZEOF(s);
END_FUNCTION
FUNCTION_BLOCK FB_Str
VAR CONSTANT G_Len : INT := 11; s : STRING(G_Len); END_VAR
METHOD M : INT
VAR CONSTANT G_Len : INT := 12; t : STRING(G_Len); END_VAR
M := SIZEOF(t);
END_METHOD
PROPERTY P : INT
GET
VAR CONSTANT G_Len : INT := 13; u : STRING(G_Len); END_VAR
P := SIZEOF(u);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`,
        ],
        [
          "LibB",
          "b.st",
          `VAR_GLOBAL CONSTANT G_Len : INT := 5; END_VAR
TYPE T_Str : STRUCT s : STRING(G_Len); END_STRUCT; END_TYPE
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.chunks.find((c) => c.name === "T_STR__NSA")?.header).toContain(
      "IECStringVar<4>",
    );
    expect(b.chunks.find((c) => c.name === "T_STR__NSB")?.header).toContain(
      "IECStringVar<5>",
    );
    expect(a.chunks.find((c) => c.name === "FN")?.cpp).toContain(
      "IECStringVar<10>",
    );
    const aText = a.chunks.map((c) => `${c.header}\n${c.cpp}`).join("\n");
    expect(aText).toContain("IECStringVar<11>");
    expect(aText).toContain("IECStringVar<12>");
    expect(aText).toContain("IECStringVar<13>");
    expect(aText).not.toContain("IECStringVar<G_LEN__NSA>");
  });

  it("rewrites shared global constants in ARRAY bounds throughout type references", () => {
    const OPTS = { features: ["+library_namespaces", "+inline_array_result"] };
    const source = (
      suffix: string,
      n: number,
    ) => `VAR_GLOBAL CONSTANT N_Len : INT := ${n}; END_VAR
TYPE T_Arr_${suffix} : STRUCT a : ARRAY[0..N_Len] OF INT; END_STRUCT; END_TYPE
FUNCTION Fn_${suffix} : ARRAY[0..N_Len] OF INT
VAR a : ARRAY[0..N_Len] OF INT; END_VAR
Fn_${suffix} := a;
END_FUNCTION
FUNCTION_BLOCK FB_Arr_${suffix}
VAR a : ARRAY[0..N_Len] OF INT; END_VAR
METHOD M : INT
VAR b : ARRAY[0..N_Len] OF INT; END_VAR
M := SIZEOF(b);
END_METHOD
PROPERTY P : INT
GET
VAR c : ARRAY[0..N_Len] OF INT; END_VAR
P := SIZEOF(c);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source("A", 3)],
        ["LibB", "b.st", source("B", 4)],
      ]),
      OPTS,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const aText = a.chunks.map((c) => `${c.header}\n${c.cpp}`).join("\n");
    const bText = b.chunks.map((c) => `${c.header}\n${c.cpp}`).join("\n");
    expect(aText).toContain("Array1D<IEC_INT, 0, 3>");
    expect(bText).toContain("Array1D<IEC_INT, 0, 4>");
    expect(aText).toContain("N_LEN__NSA");
    expect(bText).toContain("N_LEN__NSB");
  });

  it("resolves enum dot literals beside same-name globals in group sources and consumers", () => {
    const source = `TYPE E_Shared : (Red, Green); END_TYPE
VAR_GLOBAL E_Shared : INT := 7; END_VAR
FUNCTION UseE : E_Shared
UseE := E_Shared.Green;
END_FUNCTION
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source],
        ["LibB", "b.st", source],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.chunks.find((c) => c.name === "USEE__NSA")?.cpp).toContain(
      "E_SHARED__NSA::GREEN",
    );
    expect(b.chunks.find((c) => c.name === "USEE__NSB")?.cpp).toContain(
      "E_SHARED__NSB::GREEN",
    );
    const program = (expr: string) => `PROGRAM Main
VAR e : Nsa.E_Shared; r : BOOL; END_VAR
e := Nsa.E_Shared#Green;
r := ${expr} = Nsa.E_Shared#Green;
END_PROGRAM
`;
    for (const [expr, expected] of [
      ["Nsa.E_Shared.Green", "E_SHARED__NSA::GREEN"],
      ["Nsb.E_Shared.Green", "E_SHARED__NSB::GREEN"],
      ["E_Shared.Red", "E_SHARED__"],
    ] as const) {
      for (const libraries of [
        [a, b],
        [b, a],
      ]) {
        const r = compile(program(expr), { libraries, ...ON });
        expect(errorsOf(r)).toEqual([]);
        expect(r.success).toBe(true);
        expect(r.cppCode).toContain(expected);
        expect(r.cppCode).not.toContain("E_SHARED__NSA_");
      }
    }
    const bareFirstLoaded = (libraries: StlibArchive[]) => {
      const r = compile(program("E_Shared.Red"), { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      const expected = libraries[0]!.manifest.stNamespace!.toUpperCase();
      expect(r.cppCode).toContain(`E_SHARED__${expected}::RED`);
    };
    bareFirstLoaded([a, b]);
    bareFirstLoaded([b, a]);
  });

  it("keeps global struct field access when a shared type and global share a name", () => {
    const source = `TYPE T_Shared : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL T_Shared : T_Shared; END_VAR
FUNCTION ReadV : INT
ReadV := T_Shared.v + 1;
END_FUNCTION
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source],
        ["LibB", "b.st", source],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const a = result.archives[0]!;
    const cpp = a.chunks.find((c) => c.name === "READV__NSA")?.cpp ?? "";
    expect(cpp).toContain("T_SHARED__NSA_");
    expect(cpp).toContain(".V");
  });

  it("accepts bare interface aliases in SIZEOF global and STRUCT default validation", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
`,
        ],
        [
          "LibB",
          "b.st",
          `INTERFACE I_Shared
METHOD M : INT
VAR_INPUT onlyB : INT; END_VAR
END_METHOD
END_INTERFACE
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const program = `TYPE ST : STRUCT n : ULINT := SIZEOF(I_Shared); END_STRUCT; END_TYPE
VAR_GLOBAL g : ULINT := SIZEOF(I_Shared); END_VAR
PROGRAM Main
VAR r : ULINT; s : ST; END_VAR
r := g + s.n;
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const r = compile(program, { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
      const expected = libraries[0]!.manifest.stNamespace!.toUpperCase();
      expect(r.cppCode + r.headerCode).toContain(`I_SHARED__${expected}`);
    }
  });

  it("prefixes a leading digit in the default stNamespace and rejects invalid explicit values", () => {
    const leadingDigit = compileStlib(
      [
        {
          fileName: "f.st",
          source: `FUNCTION F : INT
F := 1;
END_FUNCTION
`,
        },
      ],
      {
        name: "123Lib",
        version: "1.0.0",
        namespace: "lib",
        ...ON,
      },
    );
    expect(leadingDigit.errors).toEqual([]);
    expect(leadingDigit.archive.manifest.stNamespace).toBe("_123Lib");
    const invalid = compileStlib(
      [
        {
          fileName: "f.st",
          source: `FUNCTION F : INT
F := 1;
END_FUNCTION
`,
        },
      ],
      {
        name: "Lib",
        version: "1.0.0",
        namespace: "lib",
        stNamespace: "My-Lib",
        ...ON,
      },
    );
    expect(invalid.success).toBe(false);
    expect(invalid.errors[0]?.message).toContain("Invalid stNamespace");
    expect(invalid.errors[0]?.message).toContain("identifier");
  });

  it("scopes property types and SET locals independently of GET locals", () => {
    const source = (
      suffix: string,
      global: number,
      getter: number,
      setter: number,
    ) => `VAR_GLOBAL CONSTANT G_Len : INT := ${global}; END_VAR
FUNCTION_BLOCK FB_Prop
PROPERTY P : STRING(G_Len)
GET
VAR CONSTANT G_Len : INT := ${getter}; u : STRING(G_Len); END_VAR
P := u;
END_GET
SET
VAR CONSTANT G_Len : INT := ${setter}; u : STRING(G_Len); END_VAR
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source("A", 4, 13, 14)],
        ["LibB", "b.st", source("B", 5, 23, 24)],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const aFb = a.chunks.find((c) => c.name === "FB_PROP__NSA");
    const bFb = b.chunks.find((c) => c.name === "FB_PROP__NSB");
    expect(aFb?.header).toContain("IECStringVar<4>");
    expect(aFb?.cpp).toContain("IECStringVar<13>");
    expect(aFb?.cpp).toContain("IECStringVar<14>");
    expect(bFb?.header).toContain("IECStringVar<5>");
    expect(bFb?.cpp).toContain("IECStringVar<23>");
    expect(bFb?.cpp).toContain("IECStringVar<24>");
    expect(aFb?.cpp).not.toContain("IECStringVar<G_LEN");
  });

  it("rewrites shared globals referenced through METHOD VAR_EXTERNAL declarations", () => {
    const source = (
      suffix: string,
      value: number,
    ) => `VAR_GLOBAL G_Shared : INT := ${value}; END_VAR
FUNCTION_BLOCK FB_Ext_${suffix}
METHOD M : INT
VAR_EXTERNAL G_Shared : INT; END_VAR
M := G_Shared;
END_METHOD
END_FUNCTION_BLOCK
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source("A", 5)],
        ["LibB", "b.st", source("B", 6)],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const aCpp = a.chunks.find((c) => c.name === "FB_EXT_A")?.cpp ?? "";
    const bCpp = b.chunks.find((c) => c.name === "FB_EXT_B")?.cpp ?? "";
    expect(aCpp).toContain("G_SHARED__NSA");
    expect(bCpp).toContain("G_SHARED__NSB");
    expect(aCpp).not.toContain("= G_SHARED;");
    expect(bCpp).not.toContain("= G_SHARED;");
  });

  it("shadows shared names with inherited top-level actions on shared base FBs in both orders", () => {
    const source = `FUNCTION Act : INT
Act := 100;
END_FUNCTION
FUNCTION_BLOCK FB_Base
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
ACTION FB_Base.Act
o := 7;
END_ACTION
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `${source}
FUNCTION_BLOCK FB_ChildA EXTENDS Nsb.FB_Base
VAR_OUTPUT r : INT; END_VAR
Act();
r := o;
END_FUNCTION_BLOCK
`,
        ],
        [
          "LibB",
          "b.st",
          `${source}
FUNCTION_BLOCK FB_ChildB EXTENDS Nsa.FB_Base
VAR_OUTPUT r : INT; END_VAR
Act();
r := o;
END_FUNCTION_BLOCK
`,
        ],
      ]),
      { features: ["+library_namespaces", "+st_actions"] },
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    for (const [archive, name] of [
      [a, "FB_CHILDA"],
      [b, "FB_CHILDB"],
    ] as const) {
      const cpp = archive.chunks.find((c) => c.name === name)?.cpp ?? "";
      expect(cpp).toContain("ACT();");
      expect(cpp).not.toContain("ACT__NS");
    }
    const program = `PROGRAM Main
VAR ca : Nsa.FB_ChildA; cb : Nsb.FB_ChildB; r : INT; END_VAR
ca();
cb();
r := ca.r + cb.r;
END_PROGRAM
`;
    for (const libraries of [
      [a, b],
      [b, a],
    ]) {
      const r = compile(program, {
        libraries,
        features: ["+library_namespaces", "+st_actions"],
      });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
    }
  });

  it("keeps struct field names out of field type/STRING length shadowing but shadows initializers", () => {
    const source = (
      global: number,
    ) => `VAR_GLOBAL CONSTANT G_Len : INT := ${global}; END_VAR
TYPE S : STRUCT
  G_Len : INT;
  s : STRING(G_Len);
  x : INT := G_Len;
END_STRUCT; END_TYPE
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source(4)],
        ["LibB", "b.st", source(5)],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const aHeader = a.chunks.find((c) => c.name === "S__NSA")?.header ?? "";
    const bHeader = b.chunks.find((c) => c.name === "S__NSB")?.header ?? "";
    expect(aHeader).toContain("IECStringVar<4>");
    expect(bHeader).toContain("IECStringVar<5>");
    expect(aHeader).toContain("IEC_INT X = G_LEN;");
    expect(bHeader).toContain("IEC_INT X = G_LEN;");
  });

  it("rewrites typed enum literals even when a local or member shadows the type name", () => {
    const source = `TYPE E_Shared : (Red, Green); END_TYPE
FUNCTION UseLit : E_Shared
VAR E_Shared : INT; END_VAR
E_Shared := 1;
UseLit := E_Shared#Green;
END_FUNCTION
FUNCTION_BLOCK FB_Lit
VAR E_Shared : INT; s : E_Shared; END_VAR
METHOD M : E_Shared
M := E_Shared#Green;
END_METHOD
END_FUNCTION_BLOCK
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source],
        ["LibB", "b.st", source.replace("Green)", "Green, OnlyB)")],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.chunks.find((c) => c.name === "USELIT__NSA")?.cpp).toContain(
      "E_SHARED__NSA::GREEN",
    );
    expect(b.chunks.find((c) => c.name === "USELIT__NSB")?.cpp).toContain(
      "E_SHARED__NSB::GREEN",
    );
    const aFb = a.chunks.find((c) => c.name === "FB_LIT__NSA")?.cpp ?? "";
    expect(aFb).toContain("E_SHARED__NSA::GREEN");
  });

  it("folds bare enum-dot literal struct defaults beside same-name library globals in both orders", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `TYPE E_Shared : (Red, Green); END_TYPE
VAR_GLOBAL E_Shared : INT := 7; END_VAR
`,
        ],
        [
          "LibB",
          "b.st",
          `TYPE E_Shared : (Red, Green); END_TYPE
VAR_GLOBAL E_Shared : INT := 9; END_VAR
`,
        ],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const source = `TYPE S : STRUCT
  e : E_Shared := E_Shared.Green;
END_STRUCT; END_TYPE
PROGRAM Main
VAR s : S; r : BOOL; END_VAR
r := s.e = Nsa.E_Shared#Green;
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const r = compile(source, { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
      const expected = libraries[0]!.manifest.stNamespace!.toUpperCase();
      expect(r.cppCode + r.headerCode).toContain(
        `E_SHARED__${expected}::GREEN`,
      );
    }
  });

  it("shadows shared names in top-level ACTION bodies on FB, inherited, library-base and PROGRAM owners", () => {
    const dep = compileStlib(
      [
        {
          fileName: "dep.st",
          source: `FUNCTION_BLOCK FB_Base
VAR X_Shared : INT := 3; END_VAR
METHOD M_Shared : INT
M_Shared := 4;
END_METHOD
END_FUNCTION_BLOCK
`,
        },
      ],
      {
        name: "Dep",
        version: "1.0.0",
        namespace: "dep",
        stNamespace: "Dep",
        ...ON,
      },
    );
    expect(dep.errors).toEqual([]);
    const source = (suffix: string) => `VAR_GLOBAL G_Shared : INT := 5; END_VAR
FUNCTION M_Shared : INT
M_Shared := 100;
END_FUNCTION
FUNCTION_BLOCK FB_Owner
VAR_OUTPUT o : INT; END_VAR
VAR G_Shared : INT := 1; END_VAR
METHOD M_Shared : INT
M_Shared := 7;
END_METHOD
END_FUNCTION_BLOCK
ACTION FB_Owner.Act
G_Shared := M_Shared();
o := G_Shared;
END_ACTION
FUNCTION_BLOCK FB_Base_${suffix}
VAR G_Shared : INT := 2; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Der_${suffix} EXTENDS FB_Base_${suffix}
END_FUNCTION_BLOCK
ACTION FB_Der_${suffix}.ActInherited
G_Shared := 3;
END_ACTION
FUNCTION_BLOCK FB_Dep_${suffix} EXTENDS Dep.FB_Base
END_FUNCTION_BLOCK
ACTION FB_Dep_${suffix}.ActDep
X_Shared := M_Shared();
END_ACTION
PROGRAM PRG_${suffix}
VAR G_Shared : INT := 4; END_VAR
END_PROGRAM
ACTION PRG_${suffix}.ActPrg
G_Shared := 6;
END_ACTION
`;
    const ACTIONS = {
      ...ON,
      features: ["+library_namespaces", "+st_actions"],
      dependencies: [dep.archive],
    };
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source("A")],
        ["LibB", "b.st", source("B")],
      ]),
      ACTIONS,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const cppOf = (archive: StlibArchive, name: string): string =>
      archive.chunks.find((c) => c.name === name)?.cpp ?? "";
    const ownerA = cppOf(a, "FB_OWNER__NSA");
    expect(ownerA).toContain("G_SHARED");
    expect(ownerA).toContain("M_SHARED()");
    expect(ownerA).not.toContain("G_SHARED__NSA");
    expect(ownerA).not.toContain("M_SHARED__NSA");
    for (const [archive, suffix] of [
      [a, "A"],
      [b, "B"],
    ] as const) {
      const ns = suffix === "A" ? "NSA" : "NSB";
      const derived = cppOf(archive, `FB_DER_${suffix}`);
      expect(derived).toContain("G_SHARED");
      expect(derived).not.toContain(`G_SHARED__${ns}`);
      const depAction = cppOf(archive, `FB_DEP_${suffix}`);
      expect(depAction).toContain("X_SHARED");
      expect(depAction).toContain("M_SHARED()");
      expect(depAction).not.toContain(`X_SHARED__${ns}`);
      expect(depAction).not.toContain(`M_SHARED__${ns}`);
      const program = cppOf(archive, `Program_PRG_${suffix}`);
      expect(program).toContain("G_SHARED");
      expect(program).not.toContain(`G_SHARED__${ns}`);
    }
    const program = `PROGRAM Main
VAR oa : Nsa.FB_Owner; ob : Nsb.FB_Owner; r : INT; END_VAR
oa();
ob();
r := oa.o + ob.o;
END_PROGRAM
`;
    for (const libraries of [
      [a, b],
      [b, a],
    ]) {
      const r = compile(program, { libraries, ...ACTIONS });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
    }
  });

  it("does not leak another library's top-level ACTION name into a shared FB shadow set", () => {
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `VAR_GLOBAL G_Shared : INT := 5; END_VAR
FUNCTION_BLOCK FB_Shared
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_FUNCTION_BLOCK
ACTION FB_Shared.G_Shared
o := 2;
END_ACTION
`,
        ],
        [
          "LibB",
          "b.st",
          `VAR_GLOBAL G_Shared : INT := 6; END_VAR
FUNCTION_BLOCK FB_Shared
VAR_OUTPUT o : INT; END_VAR
o := G_Shared;
END_FUNCTION_BLOCK
`,
        ],
      ]),
      { ...ON, features: ["+library_namespaces", "+st_actions"] },
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const aFb = a.chunks.find((c) => c.name === "FB_SHARED__NSA")?.cpp ?? "";
    expect(aFb).toContain("G_SHARED()");
    const bFb = b.chunks.find((c) => c.name === "FB_SHARED__NSB")?.cpp ?? "";
    expect(bFb).toContain("G_SHARED__NSB");
    expect(bFb).not.toContain("G_SHARED()");
    const program = `PROGRAM Main
VAR oa : Nsa.FB_Shared; ob : Nsb.FB_Shared; r : INT; END_VAR
oa();
ob();
r := oa.o + ob.o;
END_PROGRAM
`;
    for (const libraries of [
      [a, b],
      [b, a],
    ]) {
      const r = compile(program, {
        libraries,
        features: ["+library_namespaces", "+st_actions"],
      });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
    }
  });

  it("qualifies shared REFERENCE TO ARRAY aliases in consumers and keeps bare first-loaded", () => {
    const OPTS = {
      features: ["+reference_to", "+ref_assign", "+library_namespaces"],
    };
    const source = (end: number) =>
      `TYPE RA : REFERENCE TO ARRAY[0..${end}] OF INT; END_TYPE
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source(2)],
        ["LibB", "b.st", source(3)],
      ]),
      OPTS,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    expect(a.manifest.types.find((t) => t.name === "RA")?.cppName).toBe(
      "RA__NSA",
    );
    expect(b.manifest.types.find((t) => t.name === "RA")?.cppName).toBe(
      "RA__NSB",
    );
    const loaded = [a, b].map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const qualified = `PROGRAM Main
VAR a2 : ARRAY[0..2] OF INT; a3 : ARRAY[0..3] OF INT;
ra : Nsa.RA; rb : Nsb.RA; o : INT; END_VAR
ra REF= a2;
rb REF= a3;
o := ra[1] + rb[2];
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const r = compile(qualified, { libraries, ...OPTS });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
      const firstEnd = libraries[0]!.manifest.stNamespace === "Nsa" ? 2 : 3;
      const mismatch = firstEnd === 2 ? 3 : 2;
      const bare = compile(
        `PROGRAM Main VAR a : ARRAY[0..${mismatch}] OF INT; r : RA; END_VAR r REF= a; END_PROGRAM`,
        { libraries, ...OPTS },
      );
      expect(bare.errors.some((e) => e.message.includes("cannot refer"))).toBe(
        true,
      );
    }
    for (const archive of loaded) {
      const ns = archive.manifest.stNamespace!;
      const end = ns === "Nsa" ? 2 : 3;
      const r = compile(
        `PROGRAM Main
VAR a : ARRAY[0..${end}] OF INT; ra : ${ns}.RA; rb : RA; o : INT; END_VAR
ra REF= a;
rb REF= a;
o := ra[1] + rb[1];
END_PROGRAM
`,
        { libraries: [archive], ...OPTS },
      );
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
    }
  });

  it("resolves qualified shared and ordinary constants in consumer ARRAY bounds in both orders", () => {
    const group = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", "VAR_GLOBAL CONSTANT N_Len : INT := 3; END_VAR"],
        ["LibB", "b.st", "VAR_GLOBAL CONSTANT N_Len : INT := 4; END_VAR"],
      ]),
      ON,
    );
    expect(group.errors).toEqual([]);
    const loaded = group.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const normal = compileStlib(
      [
        {
          fileName: "solo.st",
          source: "VAR_GLOBAL CONSTANT M_Len : INT := 6; END_VAR",
        },
      ],
      {
        name: "Solo",
        version: "1.0.0",
        namespace: "solo",
        stNamespace: "Nst",
        ...ON,
      },
    );
    expect(normal.errors).toEqual([]);
    expect(normal.archive.manifest.globals?.[0]?.cppName).toBeUndefined();
    const solo = loadStlibFromString(
      JSON.stringify(normal.archive),
      normal.archive.manifest.name,
    );
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const r = compile(
        `PROGRAM Main
VAR
  xa : ARRAY[0..Nsa.N_Len] OF INT;
  xb : ARRAY[0..Nsb.N_Len] OF INT;
  xm : ARRAY[0..Nst.M_Len] OF INT;
END_VAR
END_PROGRAM
`,
        { libraries: [...libraries, solo], ...ON },
      );
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
      expect(r.headerCode).toContain("Array1D<IEC_INT, 0, 3>");
      expect(r.headerCode).toContain("Array1D<IEC_INT, 0, 4>");
      expect(r.headerCode).toContain("Array1D<IEC_INT, 0, 6>");
      const initialOf = (name: string): number | undefined => {
        const symbol = r.symbolTables?.globalScope.lookup(name);
        if (symbol?.kind !== "variable") return undefined;
        const initial = symbol.declaration.initialValue;
        return initial?.kind === "LiteralExpression"
          ? initial.value
          : undefined;
      };
      expect(initialOf("N_LEN__NSA")).toBe(3);
      expect(initialOf("N_LEN__NSB")).toBe(4);
      expect(initialOf("M_LEN")).toBe(6);
      expect(initialOf("N_LEN")).toBeUndefined();
    }
    for (const [archive, ns, end] of [
      [loaded[0]!, "Nsa", 3],
      [loaded[1]!, "Nsb", 4],
    ] as const) {
      const r = compile(
        `PROGRAM Main
VAR x : ARRAY[0..${ns}.N_Len] OF INT; y : ARRAY[0..N_Len] OF INT; END_VAR
END_PROGRAM
`,
        { libraries: [archive], ...ON },
      );
      expect(errorsOf(r)).toEqual([]);
      expect(r.headerCode).toContain(`Array1D<IEC_INT, 0, ${end}>`);
    }
    const soloOnly = compile(
      `PROGRAM Main
VAR x : ARRAY[0..Nst.M_Len] OF INT; y : ARRAY[0..M_Len] OF INT; END_VAR
END_PROGRAM
`,
      { libraries: [solo], ...ON },
    );
    expect(errorsOf(soloOnly)).toEqual([]);
    expect(soloOnly.headerCode).toContain("Array1D<IEC_INT, 0, 6>");
  });

  it("lowers qualified sibling shared constants in local, field and TYPE ARRAY bounds beside an own declaration", () => {
    const source = (suffix: string, otherNs: string, value: number) => `
VAR_GLOBAL CONSTANT N_Len : INT := ${value}; END_VAR
TYPE T_Arr_${suffix} : ARRAY[0..${otherNs}.N_Len] OF INT; END_TYPE
TYPE S_Arr_${suffix} : STRUCT
  f : ARRAY[0..${otherNs}.N_Len] OF INT;
END_STRUCT; END_TYPE
FUNCTION_BLOCK FB_Arr_${suffix}
VAR v : ARRAY[0..${otherNs}.N_Len] OF INT; END_VAR
END_FUNCTION_BLOCK
`;
    const result = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        ["LibA", "a.st", source("A", "Nsb", 3)],
        ["LibB", "b.st", source("B", "Nsa", 4)],
      ]),
      ON,
    );
    expect(result.errors).toEqual([]);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const textOf = (archive: StlibArchive, name: string): string => {
      const chunk = archive.chunks.find((c) => c.name === name);
      return `${chunk?.header ?? ""}
${chunk?.cpp ?? ""}`;
    };
    expect(textOf(a, "T_ARR_A")).toContain("Array1D<IEC_INT, 0, 4>");
    expect(textOf(a, "S_ARR_A")).toContain("Array1D<IEC_INT, 0, 4>");
    expect(textOf(a, "FB_ARR_A")).toContain("Array1D<IEC_INT, 0, 4>");
    expect(textOf(b, "T_ARR_B")).toContain("Array1D<IEC_INT, 0, 3>");
    expect(textOf(b, "S_ARR_B")).toContain("Array1D<IEC_INT, 0, 3>");
    expect(textOf(b, "FB_ARR_B")).toContain("Array1D<IEC_INT, 0, 3>");
    const loaded = [a, b].map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const consumer = `PROGRAM Main
VAR
  ta : Nsa.T_Arr_A; tb : Nsb.T_Arr_B;
  sa : Nsa.S_Arr_A; sb : Nsb.S_Arr_B;
  fa : Nsa.FB_Arr_A; fb : Nsb.FB_Arr_B;
END_VAR
END_PROGRAM
`;
    for (const libraries of [loaded, [...loaded].reverse()]) {
      const r = compile(consumer, { libraries, ...ON });
      expect(errorsOf(r)).toEqual([]);
      expect(r.success).toBe(true);
    }
  });

  it("records the legacy archive loaded after a shared archive as a qualification limit", () => {
    const legacy = compileStlib(
      [
        {
          fileName: "legacy.st",
          source: `INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
`,
        },
      ],
      {
        name: "Legacy",
        version: "1.0.0",
        namespace: "leg",
        stNamespace: "Nsl",
        ...ON,
      },
    );
    const group = compileLibraries(
      manifest([
        { name: "LibA", stNamespace: "Nsa", files: ["a.st"] },
        { name: "LibB", stNamespace: "Nsb", files: ["b.st"] },
      ]),
      sources([
        [
          "LibA",
          "a.st",
          `INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
`,
        ],
        [
          "LibB",
          "b.st",
          `INTERFACE I_Shared
METHOD M : INT
END_METHOD
END_INTERFACE
`,
        ],
      ]),
      ON,
    );
    expect(group.errors).toEqual([]);
    const sharedFirst = [
      loadStlibFromString(
        JSON.stringify(group.archives[0]),
        group.archives[0]!.manifest.name,
      ),
      loadStlibFromString(
        JSON.stringify(legacy.archive),
        legacy.archive.manifest.name,
      ),
    ];
    const source = `PROGRAM Main
VAR i : Nsl.I_Shared; END_VAR
END_PROGRAM
`;
    const r = compile(source, { libraries: sharedFirst, ...ON });
    expect(r.success).toBe(false);
    expect(
      r.errors.some(
        (e) =>
          e.message.includes("also declares 'I_Shared' and its one is used") &&
          e.message.includes("cannot be qualified"),
      ),
    ).toBe(true);
  });
});
