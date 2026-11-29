// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Library features: a STRUCT base named through its library's namespace
 * (`TYPE S EXTENDS NS.ST`) is that library STRUCT.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

describe("TYPE S EXTENDS NS.ST", () => {
  const lib = compileStlib(
    [
      {
        source: "TYPE SB : STRUCT a : INT := 2; END_STRUCT; END_TYPE",
        fileName: "lns.st",
      },
    ],
    { name: "lns", version: "1.0.0", namespace: "strucpp" },
  );
  const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
  const errors = (base: string): string[] =>
    compile(
      `TYPE SD EXTENDS ${base} : STRUCT b : INT := 3; END_STRUCT; END_TYPE
PROGRAM P
VAR s : SD; END_VAR
END_PROGRAM`,
      {
        libraries: [archive],
        features: ["+library_namespaces", "+struct_extends"],
      },
    ).errors.map((e) => e.message);

  it("parses and names the library STRUCT, as the bare name does", () => {
    expect(lib.errors).toEqual([]);
    expect(errors("LNS.SB")).toEqual(errors("SB"));
    expect(errors("LNS.SB")).toEqual([
      "STRUCT 'SD' cannot extend 'SB', a STRUCT from a library: the base must be declared in the compiled sources",
    ]);
  });

  it("a namespace that declares no such STRUCT is named", () => {
    expect(errors("LNS.SX")).toEqual([
      "Library lns (namespace 'lns') declares no 'SX'",
    ]);
  });
});
