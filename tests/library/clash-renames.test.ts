// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 92: two libraries declaring one FUNCTION, FUNCTION_BLOCK or TYPE
 * name, each needed by the program (feature library_namespaces). The second
 * library's declaration is renamed `X__NS` in its manifest and C++, and in
 * the chunks of the libraries depending on it; the first keeps its name, so a
 * bare name is unchanged. What cannot be renamed is refused, as before.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import {
  clashRenamedName,
  clashRenameRefusal,
  declaredSpelling,
  renameClashingDeclarations,
  respellClashRenames,
} from "../../src/library/clash-renames.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { discoverStlibs } from "../../src/node/library-loader.js";

const BUNDLED = discoverStlibs("libs");

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: name,
    dependencies,
  });
  expect(r.errors).toEqual([]);
  return r.archive;
};

const decls = (k: number): string => `TYPE R_X : INT(0..${k * 10}); END_TYPE
TYPE E_X : (RED := ${k}, GREEN); END_TYPE
FUNCTION_BLOCK FB_X
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + ${k};
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_D EXTENDS FB_X
END_FUNCTION_BLOCK
FUNCTION F_X : INT
VAR_INPUT i : INT; END_VAR
VAR r : R_X; e : E_X; END_VAR
F_X := i + ${k};
END_FUNCTION
FUNCTION G_X : INT
VAR_INPUT i : INT; END_VAR
G_X := F_X(i);
END_FUNCTION
`;

const LA = library("LA", decls(1));
const LB = library("LB", decls(2));
const ON = { features: ["+library_namespaces"] };
const program = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;
const messages = (r: ReturnType<typeof compile>): string[] =>
  r.errors.map((e) => e.message);

describe("renameClashingDeclarations", () => {
  it("hands every archive back unchanged with nothing to rename", () => {
    const r = renameClashingDeclarations([LA, LB], new Map());
    expect(r.errors).toEqual([]);
    expect(r.archives[0]).toBe(LA);
    expect(r.archives[1]).toBe(LB);
  });

  it("renames a declaration in the manifest, the chunks and their C++", () => {
    const r = renameClashingDeclarations(
      [LA, LB],
      new Map([["LB", new Set(["FB_X", "R_X", "F_X"])]]),
    );
    expect(r.errors).toEqual([]);
    expect(r.archives[0]).toBe(LA);
    const b = r.archives[1]!;
    expect(b.manifest.functionBlocks.map((f) => f.name)).toEqual([
      "FB_X__LB",
      "FB_D",
    ]);
    // The block extending it, and a local of its type, name the new name
    expect(b.manifest.functionBlocks[1]!.extends).toBe("FB_X__LB");
    expect(b.manifest.functions.map((f) => f.name)).toEqual(["F_X__LB", "G_X"]);
    expect(b.manifest.types.map((t) => t.name)).toEqual(["R_X__LB", "E_X"]);
    const chunk = (name: string) => b.chunks.find((c) => c.name === name)!;
    expect(chunk("FB_X__LB").header).toMatch(/class FB_X__LB \{/);
    expect(chunk("FB_D").header).toMatch(/class FB_D : public FB_X__LB/);
    expect(chunk("R_X__LB").header).toMatch(/R_X__LB_MIN = 0/);
    expect(chunk("R_X__LB").header).toMatch(/using IEC_R_X__LB = /);
    expect(chunk("G_X").cpp).toMatch(/F_X__LB\(I\)/);
    expect(chunk("G_X").deps).toEqual([{ library: "LB", name: "F_X__LB" }]);
    // What is not renamed keeps its name: the function's result, the enumeration
    expect(chunk("F_X__LB").cpp).toMatch(/F_X_result/);
    expect(chunk("E_X").header).toMatch(/enum class E_X /);
    // The input archive is not changed
    expect(LB.manifest.functionBlocks[0]!.name).toBe("FB_X");
  });

  it("renames the references of a library depending on the renamed one", () => {
    const LC = library(
      "LC",
      "FUNCTION H : INT VAR_INPUT i : INT; END_VAR VAR f : FB_X; END_VAR f(i := i); H := f.o + F_X(i); END_FUNCTION",
      [LB],
    );
    const r = renameClashingDeclarations(
      [LA, LB, LC],
      new Map([["LB", new Set(["FB_X", "F_X"])]]),
    );
    expect(r.errors).toEqual([]);
    const h = r.archives[2]!.chunks.find((c) => c.name === "H")!;
    expect(h.cpp).toMatch(/FB_X__LB F;/);
    expect(h.cpp).toMatch(/F_X__LB\(I\)/);
    expect(h.deps).toEqual(
      expect.arrayContaining([
        { library: "LB", name: "FB_X__LB" },
        { library: "LB", name: "F_X__LB" },
      ]),
    );
  });

  it("refuses a library needing two libraries' declarations of one name", () => {
    const LD = { ...LA, manifest: { ...LA.manifest, name: "LD" } };
    LD.chunks = [
      {
        name: "H",
        kind: "function",
        header: "IEC_INT H();",
        cpp: "IEC_INT H() { return F_X(1); }",
        deps: [
          { library: "LA", name: "F_X" },
          { library: "LB", name: "F_X" },
        ],
      },
    ];
    const r = renameClashingDeclarations(
      [LA, LB, LD],
      new Map([["LB", new Set(["F_X"])]]),
    );
    expect(r.errors).toEqual([
      "Library 'LD' needs the 'F_X' of library 'LA' and of library 'LB': a library needing two libraries' declarations of one name is not supported",
    ]);
  });

  it("keeps a member named like a renamed declaration", () => {
    const LM = library(
      "LM",
      "FUNCTION_BLOCK FB_X VAR_OUTPUT o : INT; END_VAR o := 1; END_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_M VAR_INPUT FB_X : INT; END_VAR END_FUNCTION_BLOCK",
    );
    const r = renameClashingDeclarations(
      [LA, LM],
      new Map([["LM", new Set(["FB_X"])]]),
    );
    expect(r.errors).toEqual([]);
    const chunk = (name: string) =>
      r.archives[1]!.chunks.find((c) => c.name === name)!;
    expect(chunk("FB_X__LM").header).toMatch(/class FB_X__LM \{/);
    expect(chunk("FB_M").header).toMatch(/IEC_INT FB_X;/);
  });

  it("refuses a block using a TYPE beside an inherited member of its C++ name", () => {
    const S = library(
      "LS",
      "FUNCTION_BLOCK FB_BASE VAR_OUTPUT T_X : INT; END_VAR END_FUNCTION_BLOCK",
    );
    const T = library(
      "LT",
      "TYPE T_X : STRUCT a : INT; END_STRUCT; END_TYPE\nFUNCTION_BLOCK FB_D EXTENDS FB_BASE VAR t : T_X; END_VAR END_FUNCTION_BLOCK",
      [S],
    );
    const r = renameClashingDeclarations(
      [S, T],
      new Map([["LT", new Set(["T_X"])]]),
    );
    expect(r.errors).toEqual([
      "Library 'LT' has a member named 'T_X', like the 'T_X' of library 'LT' that is renamed beside another library's: not supported",
    ]);
  });

  it("names what cannot be renamed", () => {
    const LG = library(
      "LG",
      "VAR_GLOBAL N : INT := 1; END_VAR\nINTERFACE I_X METHOD M : INT END_METHOD END_INTERFACE",
    );
    expect(clashRenameRefusal(LG, "N", [LG])).toBeUndefined();
    expect(clashRenameRefusal(LG, "I_X", [LG])).toBeUndefined();
    expect(clashRenameRefusal(LB, "FB_X", [LB])).toBeUndefined();
    expect(clashRenameRefusal(LB, "NOPE", [LB])).toBe(
      "not a declaration of the library",
    );
    const own = {
      ...LG,
      manifest: {
        ...LG.manifest,
        interfaces: [{ name: "I_X", cppName: "I_X", methods: [] }],
      },
    };
    expect(clashRenameRefusal(own, "I_X", [own])).toBe(
      "emitted under a C++ name of its own",
    );
    expect(clashRenamedName("fb_x", "my-lib")).toBe("FB_X__MY_LIB");
  });
});

describe("a name two libraries declare, each needed (library_namespaces on)", () => {
  it("builds the second library's through its namespace; a bare name is the first's", () => {
    const r = compile(
      program(
        "a : LA.FB_X; b : LB.FB_X; c : FB_X; d : LB.FB_D; e : LB.E_X := LB.E_X#GREEN; r : LB.R_X; x : INT;",
        "a(i := 1); b(i := 1); c(i := 1); d(i := 1); x := LA.F_X(1) + LB.F_X(1) + F_X(1) + LB.G_X(1);",
      ),
      { libraries: [LA, LB], ...ON },
    );
    expect(messages(r)).toEqual([]);
    expect(r.headerCode).toMatch(/FB_X A;/);
    expect(r.headerCode).toMatch(/FB_X__LB B;/);
    expect(r.headerCode).toMatch(/FB_X C;/);
    expect(r.headerCode).toMatch(/FB_D__LB D;/);
    expect(r.headerCode).toMatch(/class FB_D__LB : public FB_X__LB/);
    expect(r.headerCode).toMatch(/IEC_E_X__LB E/);
    expect(r.headerCode).toMatch(/R_X__LB R\{0\};/);
    expect(r.cppCode).toMatch(/F_X\(1\) \+ F_X__LB\(1\)|F_X__LB\(1\)/);
    // Each library's G_X calls its own F_X
    expect(r.cppCode).toMatch(/G_X_result = F_X__LB\(I\);/);
  });

  it("renames a declaration the program needs only through another of its library", () => {
    const r = compile(program("x : INT;", "x := LA.F_X(1) + LB.G_X(1);"), {
      libraries: [LA, LB],
      ...ON,
    });
    expect(messages(r)).toEqual([]);
    expect(r.cppCode).toMatch(/IEC_INT F_X\(IEC_INT I\)/);
    expect(r.cppCode).toMatch(/IEC_INT F_X__LB\(IEC_INT I\)/);
    expect(r.cppCode).toMatch(/G_X_result = F_X__LB\(I\);/);
  });

  it("shows a renamed declaration as written in a diagnostic", () => {
    const r = compile(program("b : LB.FB_X; x : INT;", "x := b.nope;"), {
      libraries: [LA, LB],
      ...ON,
    });
    expect(messages(r).join("\n")).toMatch(/LB\.FB_X/);
    expect(messages(r).join("\n")).not.toMatch(/FB_X__LB/);
  });

  it("builds a global and an INTERFACE two libraries declare", () => {
    const G1 = library(
      "G1",
      "VAR_GLOBAL N : INT := 1; END_VAR\nINTERFACE I_X METHOD M : INT END_METHOD END_INTERFACE",
    );
    const G2 = library(
      "G2",
      "VAR_GLOBAL N : INT := 2; END_VAR\nINTERFACE I_X METHOD M : INT END_METHOD END_INTERFACE",
    );
    const r = compile(program("x : INT; i : G2.I_X;", "x := G2.N;"), {
      libraries: [G1, G2],
      ...ON,
    });
    expect(messages(r)).toEqual([]);
    expect(r.cppCode).toMatch(/X = N__G2;/);
    expect(r.headerCode).toMatch(/IEC_ITF<I_X__G2> I;/);
  });

  it("is still refused without the feature", () => {
    expect(
      messages(
        compile(program("x : INT;", "x := 1;"), { libraries: [LA, LB] }),
      ),
    ).toContain(
      "'FB_X' is declared by the libraries 'LA' and 'LB': two libraries cannot declare one name unless the feature library_namespaces is on. Rename it in one of them, or load only one",
    );
  });

  it("compiles a program needing no pair byte for byte as without the other library", () => {
    const LU = library(
      "LU",
      "FUNCTION F_X : INT VAR_INPUT i : INT; END_VAR F_X := i + 7; END_FUNCTION\nFUNCTION U : INT VAR_INPUT i : INT; END_VAR U := F_X(i); END_FUNCTION",
    );
    for (const [body, alone] of [
      ["x := LA.F_X(1) + LA.G_X(2);", [LA]],
      ["x := LU.U(1);", [LU]],
    ] as const) {
      const both = compile(program("x : INT;", body), {
        libraries: [LA, LU],
        ...ON,
      });
      const one = compile(program("x : INT;", body), {
        libraries: [...alone],
        ...ON,
      });
      expect(messages(both)).toEqual([]);
      expect(both.headerCode).toBe(one.headerCode);
      expect(both.cppCode).toBe(one.cppCode);
      expect(both.cppCode).not.toMatch(/__LU/);
    }
  });
});

describe("what a rename leaves alone (review of item 92)", () => {
  it("keeps a sibling named like a derived name: F beside F_MAX", () => {
    const A = library(
      "RA",
      "FUNCTION F : INT VAR_INPUT i : INT; END_VAR F := i + 1; END_FUNCTION",
    );
    const B = library(
      "RB",
      "FUNCTION F : INT VAR_INPUT i : INT; END_VAR F := i + 2; END_FUNCTION\nFUNCTION F_MAX : INT VAR_INPUT i : INT; END_VAR F_MAX := F(i) * 10; END_FUNCTION",
    );
    const r = compile(
      program(
        "a : INT; b : INT; c : INT;",
        "a := RA.F(1); b := RB.F(1); c := RB.F_MAX(1);",
      ),
      { libraries: [A, B], ...ON },
    );
    expect(messages(r)).toEqual([]);
    expect(r.cppCode).toMatch(/IEC_INT F_MAX\(IEC_INT I\)/);
    expect(r.cppCode).toMatch(/F_MAX_result = .*F__RB\(I\)/);
    expect(r.cppCode).toMatch(/C = F_MAX\(1\);/);
  });

  it("keeps a member of another library's STRUCT named like the renamed declaration", () => {
    const S = library(
      "LS",
      "TYPE S : STRUCT F : INT := 5; END_STRUCT; END_TYPE",
    );
    const A = library(
      "RA",
      "FUNCTION F : INT VAR_INPUT i : INT; END_VAR F := i + 1; END_FUNCTION",
    );
    const B = library(
      "RB",
      "FUNCTION F : INT VAR_INPUT i : INT; END_VAR F := i + 2; END_FUNCTION\nFUNCTION H : INT VAR s : S; END_VAR H := F(s.F); END_FUNCTION",
      [S],
    );
    const r = compile(
      program(
        "a : INT; b : INT; c : INT;",
        "a := RA.F(1); b := RB.F(1); c := RB.H();",
      ),
      { libraries: [S, A, B], ...ON },
    );
    expect(messages(r)).toEqual([]);
    expect(r.cppCode).toMatch(/F__RB\(S_?\.F\)/);
  });

  it("keeps a bundled block's member named like the renamed declaration: TON's Q", () => {
    const A = library("RA", "FUNCTION Q : INT Q := 1; END_FUNCTION", BUNDLED);
    const B = library(
      "RB",
      "FUNCTION Q : INT Q := 2; END_FUNCTION\nFUNCTION H : BOOL VAR t : TON; END_VAR t(IN := TRUE, PT := T#1s); H := t.Q AND Q() = 2; END_FUNCTION",
      BUNDLED,
    );
    const r = compile(
      program(
        "a : INT; b : INT; c : BOOL;",
        "a := RA.Q(); b := RB.Q(); c := RB.H();",
      ),
      {
        libraries: [...BUNDLED, A, B],
        ...ON,
      },
    );
    expect(messages(r)).toEqual([]);
    expect(r.cppCode).toMatch(/T\.Q\b/);
    expect(r.cppCode).not.toMatch(/\.Q__RB/);
    expect(r.cppCode).toMatch(/Q__RB\(\)/);
  });

  it("keeps another library's member a block inherits, named like the renamed declaration", () => {
    const S = library(
      "LS",
      "FUNCTION_BLOCK FB_BASE VAR_OUTPUT F : INT; END_VAR END_FUNCTION_BLOCK",
    );
    const A = library("RA", "FUNCTION F : INT F := 1; END_FUNCTION");
    const B = library(
      "RB",
      "FUNCTION F : INT F := 2; END_FUNCTION\nFUNCTION_BLOCK FB_D EXTENDS FB_BASE END_FUNCTION_BLOCK",
      [S],
    );
    const r = compile(
      program("a : INT; b : INT;", "a := RA.F(); b := RB.F();"),
      {
        libraries: [S, A, B],
        ...ON,
      },
    );
    expect(messages(r)).toEqual([]);
    expect(r.cppCode).toMatch(/B = F__RB\(\);/);
  });

  it("records, compiling a library, another library's declaration past the first one's by its C++ name", () => {
    const A = library("RA", "FUNCTION F : INT F := 1; END_FUNCTION");
    const B = library("RB", "FUNCTION F : INT F := 2; END_FUNCTION");
    const r = compileStlib(
      [
        {
          source: "FUNCTION K : INT K := RA.F() * 10 + RB.F(); END_FUNCTION",
          fileName: "LC.st",
        },
      ],
      {
        name: "LC",
        version: "1.0.0",
        namespace: "strucpp",
        stNamespace: "LC",
        dependencies: [A, B],
        features: ["+library_namespaces"],
      },
    );
    expect(r.errors).toEqual([]);
    expect(r.archive.chunks[0]!.deps).toEqual([
      { library: "RA", name: "F" },
      { library: "RB", name: "F__RB" },
    ]);
    expect(r.archive.formatVersion).toBe(5);
  });

  it("shows a renamed declaration as its library spells it", () => {
    const A = library(
      "RA",
      "FUNCTION_BLOCK Fb_Mixed VAR_OUTPUT o : INT; END_VAR END_FUNCTION_BLOCK",
    );
    const B = library(
      "RB",
      "FUNCTION_BLOCK Fb_Mixed VAR_OUTPUT o : INT; END_VAR END_FUNCTION_BLOCK",
    );
    const r = compile(program("b : RB.Fb_Mixed; x : INT;", "x := b.nope;"), {
      libraries: [A, B],
      ...ON,
    });
    expect(messages(r).join("\n")).toMatch(/RB\.Fb_Mixed/);
  });
});

describe("the sources read to show a renamed declaration", () => {
  /** `LA` counting the reads of a source's text. */
  const counted = (): { archive: StlibArchive; reads: () => number } => {
    let reads = 0;
    const sources = (LA.sources ?? []).map((file) => ({
      ...file,
      get source(): string {
        reads++;
        return file.source;
      },
    }));
    return { archive: { ...LA, sources }, reads: () => reads };
  };
  const renames = new Map([["LA", new Set(["FB_X", "F_X", "G_X", "E_X"])]]);
  const shown = (archive: StlibArchive, texts: string[]): string[] => {
    const diagnostics = texts.map((message) => ({
      message,
      line: 1,
      column: 1,
      severity: "error" as const,
    }));
    respellClashRenames(diagnostics, renames, [archive]);
    return diagnostics.map((d) => d.message);
  };

  it("are left alone without a message that holds a renamed name", () => {
    const { archive, reads } = counted();
    expect(shown(archive, [])).toEqual([]);
    expect(shown(archive, ["Undeclared variable 'y'"])).toEqual([
      "Undeclared variable 'y'",
    ]);
    expect(reads()).toBe(0);
  });

  it("are read once for every message and name", () => {
    const { archive, reads } = counted();
    const names = ["FB_X", "F_X", "G_X", "FB_X"];
    expect(
      shown(
        archive,
        names.map((name) => `'${clashRenamedName(name, "LA")}' is wrong`),
      ),
    ).toEqual(names.map((name) => `'LA.${name}' is wrong`));
    expect(reads()).toBe(archive.sources?.length);
  });
});

describe("second review of item 92", () => {
  it("renames a class named before `::` after `.`, keeps a member, and looks on the line only", () => {
    const B = { ...LB, chunks: LB.chunks.map((c) => ({ ...c })) };
    const g = B.chunks.find((c) => c.name === "G_X")!;
    g.cpp =
      "void G() {\n    INST.FB_X::FB_INIT(false, false, 3);\n    S.FB_X = 1;\n    P->FB_X = 2;\n    A.\n    FB_X Q;\n}";
    g.deps = [{ library: "LB", name: "FB_X" }];
    const r = renameClashingDeclarations(
      [LA, B],
      new Map([["LB", new Set(["FB_X"])]]),
    );
    const cpp = r.archives[1]!.chunks.find((c) => c.name === "G_X")!.cpp;
    expect(cpp).toContain("INST.FB_X__LB::FB_INIT(false, false, 3);");
    expect(cpp).toContain("S.FB_X = 1;");
    expect(cpp).toContain("P->FB_X = 2;");
    expect(cpp).toContain("A.\n    FB_X__LB Q;");
  });

  it("refuses before analysis a declaration whose new name another library declares", () => {
    const A = library(
      "RA",
      "FUNCTION f_x : INT VAR_INPUT i : INT; END_VAR f_x := i + 1; END_FUNCTION",
    );
    const B = library(
      "RB",
      "FUNCTION f_x : INT VAR_INPUT i : INT; END_VAR f_x := i + 2; END_FUNCTION",
    );
    const C = library(
      "RC",
      "FUNCTION f_x__rb : INT f_x__rb := 5; END_FUNCTION",
    );
    const r = compile(
      program(
        "a : INT; b : INT; c : INT;",
        "a := RA.f_x(0); b := RB.f_x(0); c := RC.f_x__rb();",
      ),
      { libraries: [A, B, C], ...ON },
    );
    expect(messages(r)).toEqual([
      "'RB.f_x' names the 'f_x' of library RB, which needs a C++ name of its own beside library RA's, but library RC declares the name it would take",
    ]);
  });

  it("compiles a library that needs both, one only through what it calls", () => {
    const A = library("RA", "FUNCTION F_X : INT F_X := 1; END_FUNCTION");
    const B = library(
      "RB",
      "FUNCTION F_X : INT F_X := 2; END_FUNCTION\nFUNCTION G : INT G := F_X(); END_FUNCTION",
    );
    const r = compileStlib(
      [
        {
          source: "FUNCTION H : INT H := F_X() * 1000 + G(); END_FUNCTION",
          fileName: "LD.st",
        },
      ],
      {
        name: "LD",
        version: "1.0.0",
        namespace: "strucpp",
        stNamespace: "LD",
        dependencies: [A, B],
        features: ["+library_namespaces"],
      },
    );
    expect(r.errors).toEqual([]);
    expect(r.archive.chunks[0]!.deps).toEqual([
      { library: "RA", name: "F_X" },
      { library: "RB", name: "G" },
    ]);
  });

  it("spells a declaration as its sources do: modifiers, a later type of a block, past comments", () => {
    const L = library(
      "SP",
      `(* FUNCTION_BLOCK FB_ONE in a comment *)
// TYPE e_two : INT; END_TYPE
FUNCTION_BLOCK FINAL Fb_One END_FUNCTION_BLOCK
TYPE St_A : STRUCT a : INT; END_STRUCT; E_Two : (Red, Green); END_TYPE
`,
    );
    expect(declaredSpelling(L, "FB_ONE")).toBe("Fb_One");
    expect(declaredSpelling(L, "E_TWO")).toBe("E_Two");
    expect(declaredSpelling(L, "ST_A")).toBe("St_A");
  });
});
