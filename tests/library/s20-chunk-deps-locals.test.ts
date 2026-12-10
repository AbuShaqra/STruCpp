// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 100: a library chunk's dependencies leave out a name the code
 * declares itself. A block's member (its own or inherited, from this library
 * or a dependency's), a FUNCTION's or METHOD's local, a METHOD's result
 * variable or a property hides a library declaration of that name, so a read
 * of it is no dependency on that declaration. A VAR_EXTERNAL still names the
 * global, and a METHOD's local hides nothing in another METHOD. A call by a
 * local's name hides the FUNCTION only when the local is a block instance,
 * and a block's METHOD name hides no global (review of item 100: the
 * compiler resolves both to the library's declaration).
 */
import { describe, it, expect } from "vitest";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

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

const depsOf = (archive: StlibArchive, chunk: string): string[] =>
  (archive.chunks ?? [])
    .find((c) => c.name.toUpperCase() === chunk.toUpperCase())!
    .deps.map((d) => `${d.library}:${d.name}`);

const NAMES = `FUNCTION G_S : INT
VAR_INPUT x : INT; END_VAR
G_S := x;
END_FUNCTION
VAR_GLOBAL g_V : INT := 1; END_VAR
`;

describe("S20 item 100: chunk dependencies leave out the code's own names", () => {
  it("a block's input read by its body", () => {
    const a = library(
      "LD",
      NAMES +
        `FUNCTION_BLOCK FB_Q
VAR_INPUT G_S : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := G_S;
END_FUNCTION_BLOCK
`,
    );
    expect(depsOf(a, "FB_Q")).toEqual([]);
  });

  it("a FUNCTION's local and a block instance it calls", () => {
    const a = library(
      "LD",
      NAMES +
        `FUNCTION_BLOCK FB_T
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR g_V : INT; G_S : FB_T; END_VAR
G_S();
g_V := G_S.o;
F := g_V;
END_FUNCTION
`,
    );
    expect(depsOf(a, "F")).toEqual(["LD:FB_T"]);
  });

  it("a METHOD's local, result variable and parameter, scoped to that METHOD", () => {
    const a = library(
      "LD",
      NAMES +
        `FUNCTION_BLOCK FB_M
METHOD G_S : INT
VAR_INPUT x : INT; END_VAR
G_S := x;
END_METHOD
METHOD M1 : INT
VAR g_V : INT; END_VAR
g_V := 2;
M1 := g_V;
END_METHOD
METHOD M2 : INT
M2 := g_V;
END_METHOD
END_FUNCTION_BLOCK
`,
    );
    // M2 reads the global, which M1's local hides only in M1
    expect(depsOf(a, "FB_M")).toEqual(["LD:G_V"]);
  });

  it("keeps a VAR_EXTERNAL's global and a call of the library's FUNCTION", () => {
    const a = library(
      "LD",
      NAMES +
        `FUNCTION_BLOCK FB_E
VAR_EXTERNAL g_V : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := G_S(g_V);
END_FUNCTION_BLOCK
`,
    );
    expect(depsOf(a, "FB_E")).toEqual(["LD:G_S", "LD:G_V"]);
  });

  it("an inherited member, from this library and from a dependency's block", () => {
    const base = library(
      "LB",
      `FUNCTION_BLOCK FB_B
VAR_INPUT G_S : INT; END_VAR
END_FUNCTION_BLOCK
`,
    );
    const a = library(
      "LD",
      NAMES +
        `FUNCTION_BLOCK FB_K
VAR_INPUT g_V : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_L EXTENDS FB_K
VAR_OUTPUT o : INT; END_VAR
o := g_V;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_D EXTENDS FB_B
VAR_OUTPUT o : INT; END_VAR
o := G_S;
END_FUNCTION_BLOCK
`,
      [base],
    );
    expect(depsOf(a, "FB_L")).toEqual(["LD:FB_K"]);
    expect(depsOf(a, "FB_D")).toEqual(["LB:FB_B"]);
  });

  it("keeps a FUNCTION called by the name of a local that is no block instance", () => {
    const a = library(
      "LD",
      NAMES +
        `FUNCTION_BLOCK FB_C
VAR_INPUT G_S : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR G_S : INT; END_VAR
M := G_S(3);
END_METHOD
o := G_S(2);
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR G_S : INT; END_VAR
F := G_S(3);
END_FUNCTION
`,
    );
    expect(depsOf(a, "FB_C")).toEqual(["LD:G_S"]);
    expect(depsOf(a, "F")).toEqual(["LD:G_S"]);
  });

  it("keeps a global read by the name of a METHOD, own or inherited", () => {
    const a = library(
      "LD",
      NAMES +
        `FUNCTION_BLOCK FB_0
METHOD PRIVATE g_V : INT
g_V := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_1
VAR_OUTPUT o : INT; END_VAR
METHOD g_V : INT
g_V := 7;
END_METHOD
o := g_V;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_2 EXTENDS FB_0
VAR_OUTPUT o : INT; END_VAR
o := g_V;
END_FUNCTION_BLOCK
`,
    );
    expect(depsOf(a, "FB_1")).toEqual(["LD:G_V"]);
    expect(depsOf(a, "FB_2")).toEqual(["LD:FB_0", "LD:G_V"]);
  });

  it("a METHOD's local hides the block's instance of its name, either way", () => {
    const a = library(
      "LD",
      NAMES +
        `FUNCTION_BLOCK FB_T
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_I
VAR G_S : FB_T; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR G_S : INT; END_VAR
M := G_S(3);
END_METHOD
o := M();
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_J
VAR_INPUT G_S : INT; END_VAR
METHOD M : INT
VAR G_S : FB_T; END_VAR
G_S();
M := G_S.o;
END_METHOD
END_FUNCTION_BLOCK
`,
    );
    // FB_I's METHOD calls the FUNCTION; FB_J's invokes its own instance
    expect(depsOf(a, "FB_I")).toEqual(["LD:FB_T", "LD:G_S"]);
    expect(depsOf(a, "FB_J")).toEqual(["LD:FB_T"]);
  });
});
