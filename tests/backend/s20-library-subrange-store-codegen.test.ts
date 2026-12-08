// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A program's store into a library subrange variable goes through
 * `iec_subrange_store` with the library type's `_MIN` / `_MAX`, as a store
 * into its own subrange does; a library alias of a plain type and an archive
 * with no `subrangeLow` and no header bounds stay unchecked.
 */

import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const LIBRARY = `TYPE LSRT : INT (0..100); END_TYPE
TYPE LSRA : LSRT; END_TYPE
TYPE LMI : INT; END_TYPE
FUNCTION_BLOCK LFB
VAR_INPUT i : LSRT; END_VAR
END_FUNCTION_BLOCK`;

const library = (strip = false): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "srs",
    version: "1.0.0",
    namespace: "srs",
  });
  expect(lib.errors).toEqual([]);
  const archive = JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
  if (strip) {
    for (const t of archive.manifest.types ?? []) delete t.subrangeLow;
    for (const c of archive.chunks) {
      c.header = c.header.replace(/^constexpr .*_(MIN|MAX) = .*\n/gm, "");
    }
  }
  return loadStlibArchive(archive);
};

const PROGRAM = `FUNCTION_BLOCK PFB
VAR_INPUT i : LSRA; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  a : LSRA; m : LMI; arr : ARRAY[0..1] OF LSRT; ai : ARRAY[0..1] OF INT;
  v : INT := 200;
END_VAR
a := v; m := v; arr := ai;
END_PROGRAM`;

describe("S20 item 69: library subrange stores (codegen)", () => {
  it("checks a store into a library subrange, its alias and an ARRAY OF it", () => {
    const result = compile(PROGRAM, { libraries: [library()] });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain(
      'A = strucpp::iec_subrange_store(V, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "A",',
    );
    expect(result.cppCode).toContain("M = V;");
    expect(result.cppCode).toContain(
      'ARR = strucpp::iec_subrange_store_each(AI, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "ARR",',
    );
    // A program FB's input of a library subrange is checked on entry
    expect(result.cppCode).toContain(
      'I = strucpp::iec_subrange_store(I, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "I",',
    );
  });

  it("leaves the stores unchecked when the archive records no bounds", () => {
    const result = compile(PROGRAM, { libraries: [library(true)] });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("A = V;");
    expect(result.cppCode).not.toContain("LSRT_MIN");
  });
});
