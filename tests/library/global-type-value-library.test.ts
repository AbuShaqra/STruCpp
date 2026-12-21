// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Global type/value namespace separation library audit: a library may export a global sharing its
 * own TYPE/FB name; the global records its renamed `cppName`, its chunk uses
 * that name, and consumers resolve type references and values by context.
 */
import { describe, it, expect } from "vitest";
import { compile, compileLibraries, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const LIB = `TYPE E_MODE : (E_IDLE, E_RUN); END_TYPE
FUNCTION_BLOCK FB_PANEL
VAR PUBLIC x : INT := 3; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL
  e_mode : E_MODE;
  fb_panel : FB_PANEL;
END_VAR
FUNCTION LibUse : INT
LibUse := fb_panel.x;
END_FUNCTION`;

const archive = () => {
  const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
    name: "globalnames",
    version: "1.0.0",
    namespace: "globalnames",
  });
  expect(lib.errors).toEqual([]);
  expect(lib.success).toBe(true);
  return lib.archive;
};

describe("Global type/value namespace separation: library global sharing a type/FB name", () => {
  it("records both declarations and the global cppName in the manifest", () => {
    const built = archive();
    expect(built.manifest.types).toEqual([
      expect.objectContaining({ name: "E_MODE", kind: "enum" }),
    ]);
    expect(built.manifest.functionBlocks).toEqual([
      expect.objectContaining({ name: "FB_PANEL" }),
    ]);
    expect(built.manifest.globals).toEqual([
      expect.objectContaining({
        name: "E_MODE",
        cppName: "E_MODE_",
        type: "E_MODE",
      }),
      expect.objectContaining({
        name: "FB_PANEL",
        cppName: "FB_PANEL_",
        type: "FB_PANEL",
      }),
    ]);
    expect(built.formatVersion).toBe(2);
  });

  it("keeps distinct type and inlineGlobal chunks with the emitted C++ names", () => {
    const built = archive();
    const chunks = built.chunks ?? [];
    const typeChunk = chunks.find(
      (c) => c.kind === "type" && c.name === "E_MODE",
    );
    const globalChunk = chunks.find(
      (c) => c.kind === "inlineGlobal" && c.name === "E_MODE",
    );
    expect(typeChunk?.header).toContain("enum class E_MODE");
    expect(globalChunk?.header).toContain(
      "inline IEC_E_MODE E_MODE_{};",
    );
    const fbChunk = chunks.find(
      (c) => c.kind === "functionBlock" && c.name === "FB_PANEL",
    );
    const fbGlobalChunk = chunks.find(
      (c) => c.kind === "inlineGlobal" && c.name === "FB_PANEL",
    );
    expect(fbChunk?.header).toContain("class FB_PANEL {");
    expect(fbGlobalChunk?.header).toContain("inline FB_PANEL FB_PANEL_{};");
  });

  it("loads the archive and resolves both spaces in a consumer", () => {
    const loaded = loadStlibArchive(JSON.parse(JSON.stringify(archive())));
    const result = compile(
      `PROGRAM Main
VAR
  e : E_MODE;
  f : FB_PANEL;
  b : BOOL;
  r : INT;
END_VAR
e := E_MODE#E_RUN;
b := e_mode = E_MODE#E_RUN;
fb_panel.x := 7;
fb_panel();
f := fb_panel;
r := e_mode + fb_panel.x + LibUse();
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [loaded] },
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("inline FB_PANEL FB_PANEL_{};");
    expect(result.cppCode).toContain("FB_PANEL_.X");
    expect(result.cppCode).toContain("FB_PANEL_();");
  });

  it("compiles a dependent library that uses both spaces", () => {
    const consumer = compileStlib(
      [
        {
          source: `FUNCTION ReadUse : INT
VAR e : E_MODE; f : FB_PANEL; END_VAR
e := E_MODE#E_IDLE;
f := fb_panel;
ReadUse := fb_panel.x;
END_FUNCTION`,
          fileName: "use.st",
        },
      ],
      {
        name: "globalnamesuse",
        version: "1.0.0",
        namespace: "globalnamesuse",
        dependencies: [archive()],
      },
    );
    expect(consumer.errors).toEqual([]);
  });

  it("keeps both chunks and global cppNames in a group archive", () => {
    const result = compileLibraries(
      { libraries: [{ name: "LibA", files: ["lib.st"] }] },
      [{ library: "LibA", fileName: "lib.st", source: LIB }],
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const built = result.archives[0]!;
    expect(built.manifest.globals).toEqual([
      expect.objectContaining({ name: "E_MODE", cppName: "E_MODE_" }),
      expect.objectContaining({ name: "FB_PANEL", cppName: "FB_PANEL_" }),
    ]);
    expect(built.chunks?.map((c) => `${c.kind}:${c.name}`)).toEqual([
      "type:E_MODE",
      "inlineGlobal:E_MODE",
      "functionBlock:FB_PANEL",
      "inlineGlobal:FB_PANEL",
      "function:LIBUSE",
    ]);
  });

  it("records target kinds on ambiguous same-name chunk deps", () => {
    const built = compileStlib(
      [
        {
          source: `TYPE T : INT; END_TYPE
FUNCTION Make : T
Make := 1;
END_FUNCTION
VAR_GLOBAL
  t : T := Make();
  b : T := t;
END_VAR`,
          fileName: "order.st",
        },
      ],
      { name: "ord", version: "1.0.0", namespace: "ord" },
    );
    expect(built.errors).toEqual([]);
    const chunks = built.archive.chunks ?? [];
    const t = chunks.find((c) => c.kind === "inlineGlobal" && c.name === "T");
    const b = chunks.find((c) => c.kind === "inlineGlobal" && c.name === "B");
    expect(t?.deps).toContainEqual({
      library: "ord",
      name: "T",
      kind: "type",
    });
    expect(b?.deps).toEqual(
      expect.arrayContaining([
        { library: "ord", name: "T", kind: "type" },
        { library: "ord", name: "T", kind: "inlineGlobal" },
      ]),
    );
  });
});
