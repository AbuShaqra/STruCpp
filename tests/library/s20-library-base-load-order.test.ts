// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 101: a library block's base is resolved in the library its archive
 * records, not through the global scope, where another loaded library that
 * declares the same name can win by load order.
 */
import { describe, it, expect } from "vitest";
import {
  libraryBaseLibraries,
  loadLibraryManifest,
  loadStlibArchive,
  registerLibrarySymbols,
} from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { SymbolTables } from "../../src/semantic/symbol-table.js";

const manifest = (
  name: string,
  functionBlocks: Array<{
    name: string;
    inputs?: Array<{ name: string; type: string }>;
    extends?: string;
    cppName?: string;
  }>,
) =>
  loadLibraryManifest({
    name,
    version: "1.0.0",
    namespace: name,
    functions: [],
    functionBlocks: functionBlocks.map((fb) => ({
      inputs: fb.inputs ?? [],
      outputs: [],
      inouts: [],
      ...fb,
    })),
    types: [],
    headers: [],
    isBuiltin: false,
  });

/** lib_n2 (loaded first) declares FB_K; lib_n3 declares FB_D3 EXTENDS lib_n1's FB_K. */
const n1 = manifest("lib_n1", [
  { name: "FB_K", inputs: [{ name: "F_S", type: "INT" }] },
]);
const n2 = manifest("lib_n2", [
  { name: "FB_K", inputs: [{ name: "OTHER", type: "INT" }] },
]);
const n3 = manifest("lib_n3", [{ name: "FB_D3", extends: "FB_K" }]);

const register = (bases?: ReadonlyMap<string, string>): SymbolTables => {
  const tables = new SymbolTables();
  registerLibrarySymbols(n2, tables);
  registerLibrarySymbols(n3, tables, new Set(), bases);
  registerLibrarySymbols(n1, tables);
  return tables;
};

describe("S20 item 101: a library base found by load order", () => {
  it("resolves the base in the library the extending archive records", () => {
    const tables = register(new Map([["FB_D3", "lib_n1"]]));
    // The bare name is still the first loaded library's block.
    expect(tables.lookupFunctionBlock("FB_K")?.libraryName).toBe("lib_n2");

    const d3 = tables.lookupFunctionBlock("FB_D3");
    expect(d3).toBeDefined();
    const base = tables.lookupFunctionBlockBase(d3!);
    expect(base?.libraryName).toBe("lib_n1");
    expect(base?.inputs.map((i) => i.name.toUpperCase())).toEqual(["F_S"]);

    expect(
      tables.libraryFunctionBlockChain(d3!).map((fb) => fb.libraryName),
    ).toEqual(["lib_n3", "lib_n1"]);
  });

  it("without the recorded library, falls back to the global symbol", () => {
    const tables = register();
    const d3 = tables.lookupFunctionBlock("FB_D3");
    expect(tables.lookupFunctionBlockBase(d3!)?.libraryName).toBe("lib_n2");
  });

  it("registers a block whose name another library already took", () => {
    const tables = register(new Map([["FB_D3", "lib_n1"]]));
    expect(tables.lookupLibraryFunctionBlock("lib_n1", "FB_K")).toBeDefined();
    expect(tables.lookupLibraryFunctionBlock("lib_n2", "FB_K")).toBe(
      tables.lookupFunctionBlock("FB_K"),
    );
  });

  it("follows a three-level chain across libraries", () => {
    const n0 = manifest("lib_n0", [{ name: "FB_K0" }]);
    const n1 = manifest("lib_n1", [{ name: "FB_K", extends: "FB_K0" }]);
    const n2 = manifest("lib_n2", [{ name: "FB_K0" }]);
    const n3 = manifest("lib_n3", [{ name: "FB_D3", extends: "FB_K" }]);
    const tables = new SymbolTables();
    // lib_n2's FB_K0 wins the bare name; lib_n1's base is lib_n0's.
    registerLibrarySymbols(n2, tables);
    registerLibrarySymbols(n0, tables);
    registerLibrarySymbols(
      n1,
      tables,
      new Set(),
      new Map([["FB_K", "lib_n0"]]),
    );
    registerLibrarySymbols(
      n3,
      tables,
      new Set(),
      new Map([["FB_D3", "lib_n1"]]),
    );
    const d3 = tables.lookupFunctionBlock("FB_D3");
    const chain = tables.libraryFunctionBlockChain(d3!);
    expect(chain.map((fb) => fb.name)).toEqual(["FB_D3", "FB_K", "FB_K0"]);
    expect(chain.map((fb) => fb.libraryName)).toEqual([
      "lib_n3",
      "lib_n1",
      "lib_n0",
    ]);
    expect(tables.lookupFunctionBlock("FB_K0")?.libraryName).toBe("lib_n2");
  });

  it("resolves a base recorded under its C++ name", () => {
    const abs = manifest("lib_abs", [
      { name: "ABS", extends: "FB_BASE", cppName: "ABS__L" },
    ]);
    const owner = manifest("lib_owner", [{ name: "FB_BASE" }]);
    const n3 = manifest("lib_n3", [{ name: "FB_D3", extends: "ABS__L" }]);
    const tables = new SymbolTables();
    registerLibrarySymbols(
      abs,
      tables,
      new Set(),
      new Map([["ABS", "lib_owner"]]),
    );
    registerLibrarySymbols(owner, tables);
    registerLibrarySymbols(
      n3,
      tables,
      new Set(),
      new Map([["FB_D3", "lib_abs"]]),
    );
    const d3 = tables.lookupFunctionBlock("FB_D3");
    const base = tables.lookupFunctionBlockBase(d3!);
    expect(base?.name).toBe("ABS");
    expect(base?.cppName).toBe("ABS__L");
    expect(tables.lookupLibraryFunctionBlock("lib_abs", "ABS__L")).toBe(base);
    expect(tables.libraryFunctionBlockChain(d3!).map((fb) => fb.name)).toEqual([
      "FB_D3",
      "ABS",
      "FB_BASE",
    ]);
  });
});

/** A synthetic archive: blocks with no members, and the chunks/deps given. */
function archive(
  name: string,
  blocks: Array<{ name: string; extends?: string; cppName?: string }>,
  options: {
    chunks?: StlibArchive["chunks"];
    dependencies?: string[];
    deps?: Record<string, StlibArchive["chunks"][number]["deps"]>;
  } = {},
): StlibArchive {
  return loadStlibArchive({
    formatVersion: 1,
    manifest: {
      name,
      version: "1.0.0",
      namespace: name,
      parameterShapes: true,
      stringLengthsRecorded: true,
      functions: [],
      functionBlocks: blocks.map((fb) => ({
        ...fb,
        inputs: [],
        outputs: [],
        inouts: [],
        methods: [],
        properties: [],
        locals: [],
      })),
      types: [],
      headers: [],
      isBuiltin: false,
    },
    chunks:
      options.chunks ??
      blocks.map((fb) => {
        const emitted = (fb.cppName ?? fb.name).toUpperCase();
        return {
          name: emitted,
          kind: "functionBlock" as const,
          header: "",
          cpp: "",
          deps: options.deps?.[emitted] ?? [],
        };
      }),
    dependencies: (options.dependencies ?? []).map((d) => ({
      name: d,
      version: "1.0.0",
    })),
  });
}

const byName = (...archives: StlibArchive[]): Map<string, StlibArchive> =>
  new Map(archives.map((a) => [a.manifest.name, a] as const));

describe("S20 item 101: libraryBaseLibraries", () => {
  it("finds a base the archive declares itself", () => {
    const lib = archive("lib_self", [
      { name: "FB_BASE" },
      { name: "FB_DER", extends: "FB_BASE" },
    ]);
    expect(libraryBaseLibraries(lib, byName(lib)).get("FB_DER")).toBe(
      "lib_self",
    );
  });

  it("follows the base's chunk dependency before load order", () => {
    const n1 = archive("lib_n1", [{ name: "FB_K" }]);
    const n2 = archive("lib_n2", [{ name: "FB_K" }]);
    const n3 = archive("lib_n3", [{ name: "FB_D3", extends: "FB_K" }], {
      // lib_n2 is the nearer dependency and declares the name too: only the
      // chunk dependency can pick lib_n1.
      dependencies: ["lib_n2", "lib_n1"],
      deps: { FB_D3: [{ library: "lib_n1", name: "FB_K" }] },
    });
    // lib_n2 is loaded first: its FB_K wins the bare name, not the base.
    const owners = libraryBaseLibraries(n3, byName(n2, n3, n1));
    expect(owners.get("FB_D3")).toBe("lib_n1");
  });

  it("falls back to the recorded dependencies without a chunk", () => {
    const n1 = archive("lib_n1", [{ name: "FB_K" }]);
    const n2 = archive("lib_n2", [{ name: "FB_K" }]);
    const n3 = archive("lib_n3", [{ name: "FB_D3", extends: "FB_K" }], {
      chunks: [],
      dependencies: ["lib_n1"],
    });
    expect(libraryBaseLibraries(n3, byName(n2, n3, n1)).get("FB_D3")).toBe(
      "lib_n1",
    );
  });

  it("follows a transitive dependency", () => {
    const n1 = archive("lib_n1", [{ name: "FB_K" }]);
    const mid = archive("lib_mid", [], {
      chunks: [],
      dependencies: ["lib_n1"],
    });
    const n3 = archive("lib_n3", [{ name: "FB_D3", extends: "FB_K" }], {
      chunks: [],
      dependencies: ["lib_mid"],
    });
    expect(libraryBaseLibraries(n3, byName(mid, n3, n1)).get("FB_D3")).toBe(
      "lib_n1",
    );
  });

  it("leaves out a base no loaded library declares", () => {
    const n2 = archive("lib_n2", [{ name: "FB_K" }]);
    const n3 = archive("lib_n3", [{ name: "FB_D3", extends: "FB_MISSING" }], {
      chunks: [],
      dependencies: ["lib_n2"],
    });
    expect(libraryBaseLibraries(n3, byName(n2, n3)).has("FB_D3")).toBe(false);
  });

  it("keys the owner by the C++ name a renamed block is recorded under", () => {
    const owner = archive("lib_owner", [{ name: "FB_BASE" }]);
    const shadow = archive("lib_shadow", [{ name: "FB_BASE" }]);
    const n1 = archive(
      "lib_n1",
      [{ name: "ABS", extends: "FB_BASE", cppName: "ABS__L" }],
      {
        dependencies: ["lib_owner"],
        deps: { ABS__L: [{ library: "lib_owner", name: "FB_BASE" }] },
      },
    );
    const owners = libraryBaseLibraries(n1, byName(shadow, n1, owner));
    expect(owners.get("ABS")).toBe("lib_owner");
    expect(owners.get("ABS__L")).toBe("lib_owner");
  });
});
