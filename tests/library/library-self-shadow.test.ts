// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A library being compiled that declares its own copy of a dependency
 * archive's declaration: its own declaration wins inside the library. A program
 * shadowing a used dependency chunk keeps the two apart, or is refused without
 * library_namespaces.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const ON = { features: ["+library_namespaces"] };

function dependencyLibrary() {
  const dep = compileStlib(
    [
      {
        fileName: "dep.st",
        source: `INTERFACE I_Base
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Base IMPLEMENTS I_Base
METHOD M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION F_Use : INT
VAR b : FB_Base; END_VAR
F_Use := b.M();
END_FUNCTION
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
  expect(dep.success).toBe(true);
  return dep.archive;
}

const OWN_SOURCE = `INTERFACE I_Base
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION F_Own : INT
F_Own := F_Use() + 100;
END_FUNCTION
`;

describe("library compile self-declaration shadowing", () => {
  it("lets a library compile its own I_Base and use a dependency chunk that depends on I_Base", () => {
    const dep = dependencyLibrary();
    const own = compileStlib([{ fileName: "own.st", source: OWN_SOURCE }], {
      name: "Own",
      version: "1.0.0",
      namespace: "own",
      stNamespace: "Own",
      dependencies: [dep],
      ...ON,
    });
    expect(own.errors).toEqual([]);
    expect(own.warnings ?? []).toEqual([]);
    expect(own.success).toBe(true);
    expect(own.archive.manifest.interfaces?.map((i) => i.name)).toEqual([
      "I_BASE",
    ]);
    expect(own.archive.chunks.map((c) => c.name).sort()).toEqual([
      "F_OWN",
      "I_BASE",
    ]);
    expect(
      own.archive.chunks.find((c) => c.name === "F_OWN")?.deps,
    ).toContainEqual({ library: "Dep", name: "F_USE" });
  });

  it("keeps a program's INTERFACE apart from the one a dependency chunk uses", () => {
    const dep = dependencyLibrary();
    const source = `INTERFACE I_Base
METHOD M : INT
END_METHOD
END_INTERFACE
PROGRAM Main
VAR r : INT; END_VAR
r := F_Use();
END_PROGRAM
`;
    const both = compile(source, { libraries: [dep], ...ON });
    expect(both.errors).toEqual([]);
    expect(both.headerCode).toMatch(/class FB_BASE : public I_BASE__DEP/);
    const program = compile(source, { libraries: [dep] });
    expect(program.success).toBe(false);
    expect(
      program.errors.some(
        (e) =>
          e.message.includes(
            "'I_BASE' is declared here and also by library 'Dep'",
          ) ||
          e.message.includes(
            "'I_Base' is declared here and also by library 'Dep'",
          ),
      ),
    ).toBe(true);
  });
});
