// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * HPR Venice Phase B2 library audit: a library may export a global sharing its
 * own TYPE/FB name; the global records its renamed `cppName`, its chunk uses
 * that name, and consumers resolve type references and values by context.
 */
import { describe, it, expect } from "vitest";
import { compile, compileLibraries, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const LIB = `TYPE E_step_init : (E_IDLE, E_RUN); END_TYPE
FUNCTION_BLOCK FB_HMI
VAR PUBLIC x : INT := 3; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL
  e_step_init : E_step_init;
  fb_hmi : FB_HMI;
END_VAR
FUNCTION LibUse : INT
LibUse := fb_hmi.x;
END_FUNCTION`;

const archive = () => {
  const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
    name: "hprb2",
    version: "1.0.0",
    namespace: "hprb2",
  });
  expect(lib.errors).toEqual([]);
  expect(lib.success).toBe(true);
  return lib.archive;
};

describe("HPR B2: library global sharing a type/FB name", () => {
  it("records both declarations and the global cppName in the manifest", () => {
    const built = archive();
    expect(built.manifest.types).toEqual([
      expect.objectContaining({ name: "E_STEP_INIT", kind: "enum" }),
    ]);
    expect(built.manifest.functionBlocks).toEqual([
      expect.objectContaining({ name: "FB_HMI" }),
    ]);
    expect(built.manifest.globals).toEqual([
      expect.objectContaining({
        name: "E_STEP_INIT",
        cppName: "E_STEP_INIT_",
        type: "E_STEP_INIT",
      }),
      expect.objectContaining({
        name: "FB_HMI",
        cppName: "FB_HMI_",
        type: "FB_HMI",
      }),
    ]);
    expect(built.formatVersion).toBe(2);
  });

  it("keeps distinct type and inlineGlobal chunks with the emitted C++ names", () => {
    const built = archive();
    const chunks = built.chunks ?? [];
    const typeChunk = chunks.find(
      (c) => c.kind === "type" && c.name === "E_STEP_INIT",
    );
    const globalChunk = chunks.find(
      (c) => c.kind === "inlineGlobal" && c.name === "E_STEP_INIT",
    );
    expect(typeChunk?.header).toContain("enum class E_STEP_INIT");
    expect(globalChunk?.header).toContain(
      "inline IEC_E_STEP_INIT E_STEP_INIT_{};",
    );
    const fbChunk = chunks.find(
      (c) => c.kind === "functionBlock" && c.name === "FB_HMI",
    );
    const fbGlobalChunk = chunks.find(
      (c) => c.kind === "inlineGlobal" && c.name === "FB_HMI",
    );
    expect(fbChunk?.header).toContain("class FB_HMI {");
    expect(fbGlobalChunk?.header).toContain("inline FB_HMI FB_HMI_{};");
  });

  it("loads the archive and resolves both spaces in a consumer", () => {
    const loaded = loadStlibArchive(JSON.parse(JSON.stringify(archive())));
    const result = compile(
      `PROGRAM Main
VAR
  e : E_step_init;
  f : FB_HMI;
  b : BOOL;
  r : INT;
END_VAR
e := E_step_init#E_RUN;
b := e_step_init = E_step_init#E_RUN;
fb_hmi.x := 7;
fb_hmi();
f := fb_hmi;
r := e_step_init + fb_hmi.x + LibUse();
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [loaded] },
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("inline FB_HMI FB_HMI_{};");
    expect(result.cppCode).toContain("FB_HMI_.X");
    expect(result.cppCode).toContain("FB_HMI_();");
  });

  it("compiles a dependent library that uses both spaces", () => {
    const consumer = compileStlib(
      [
        {
          source: `FUNCTION ReadUse : INT
VAR e : E_step_init; f : FB_HMI; END_VAR
e := E_step_init#E_IDLE;
f := fb_hmi;
ReadUse := fb_hmi.x;
END_FUNCTION`,
          fileName: "use.st",
        },
      ],
      {
        name: "hprb2use",
        version: "1.0.0",
        namespace: "hprb2use",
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
      expect.objectContaining({ name: "E_STEP_INIT", cppName: "E_STEP_INIT_" }),
      expect.objectContaining({ name: "FB_HMI", cppName: "FB_HMI_" }),
    ]);
    expect(built.chunks?.map((c) => `${c.kind}:${c.name}`)).toEqual([
      "type:E_STEP_INIT",
      "inlineGlobal:E_STEP_INIT",
      "functionBlock:FB_HMI",
      "inlineGlobal:FB_HMI",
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
