// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A store into an element of a library STRUCT's ARRAY field of a library
 * subrange, and into a library subrange whose bounds are expressions (no
 * `subrangeLow`), goes through `iec_subrange_store` with the header's
 * `_MIN` / `_MAX`. A literal inside decimal header bounds is not checked;
 * an archive whose header declares no bounds stays unchecked.
 */

import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const LIBRARY = `TYPE LSRT : INT (0..100); END_TYPE
TYPE LSRX : INT (1 + 1..2 * 5); END_TYPE
TYPE LSRH : INT (16#2..16#A); END_TYPE
TYPE LMI : INT; END_TYPE
TYPE LST : STRUCT
  arr : ARRAY[0..2] OF LSRT; mi : ARRAY[0..1] OF LMI; x : LSRX;
END_STRUCT END_TYPE`;

const library = (headerBounds = true): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "srf",
    version: "1.0.0",
    namespace: "srf",
  });
  expect(lib.errors).toEqual([]);
  const archive = JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
  if (!headerBounds) {
    // An archive from before item 87 records no `subrangeLow` for LSRX
    for (const t of archive.manifest.types ?? []) {
      if (t.name === "LSRX") delete t.subrangeLow;
    }
    for (const c of archive.chunks) {
      c.header = c.header.replace(/^constexpr .*_(MIN|MAX) = .*\n/gm, "");
    }
  }
  return loadStlibArchive(archive);
};

const PROGRAM = `PROGRAM Main
VAR
  ls : LST; e : LSRX; h : LSRH; l : LSRT; ai : ARRAY[0..2] OF INT;
  v : INT := 200; i : INT := 1;
END_VAR
ls.arr[i] := v; ls.mi[i] := v; ls.x := v; e := v;
ls.arr := ai; l := 0; l := 100; h := 5;
END_PROGRAM`;

describe("S20 item 80: library subrange ARRAY fields and expression bounds (codegen)", () => {
  it("checks an ARRAY field's element and an expression-bounded subrange", () => {
    const result = compile(PROGRAM, { libraries: [library()] });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain(
      '= strucpp::iec_subrange_store(V, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "LS.ARR",',
    );
    // An ARRAY field of a plain library alias stays unchecked
    expect(result.cppCode).toMatch(/iec_at\(LS\.MI, [^\n]*, I\) = V;/);
    expect(result.cppCode).toContain(
      'LS.X = strucpp::iec_subrange_store(V, ::strucpp::LSRX_MIN, ::strucpp::LSRX_MAX, "LS.X",',
    );
    expect(result.cppCode).toContain(
      'E = strucpp::iec_subrange_store(V, ::strucpp::LSRX_MIN, ::strucpp::LSRX_MAX, "E",',
    );
    expect(result.cppCode).toContain(
      'LS.ARR = strucpp::iec_subrange_store_each(AI, ::strucpp::LSRT_MIN, ::strucpp::LSRT_MAX, "LS.ARR",',
    );
  });

  it("refuses a literal outside the header's decimal bounds, and checks none inside", () => {
    const result = compile(PROGRAM, { libraries: [library()] });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("    L = 0;");
    expect(result.cppCode).toContain("    L = 100;");
    const refused = compile(PROGRAM.replace("l := 100;", "l := -1;"), {
      libraries: [library()],
    });
    expect(refused.errors.map((e) => e.message)).toEqual([
      "The value -1 is outside the subrange 0..100 of 'l'",
    ]);
    // Bounds the header writes in hex are not read: checked at run time
    expect(result.cppCode).toContain(
      'H = strucpp::iec_subrange_store(5, ::strucpp::LSRH_MIN, ::strucpp::LSRH_MAX, "H",',
    );
  });

  it("leaves the stores unchecked when the header declares no bounds", () => {
    const result = compile(PROGRAM, { libraries: [library(false)] });
    expect(result.errors).toEqual([]);
    // LSRT and LSRH still carry a subrangeLow: checked as item 69 does
    expect(result.cppCode).toContain("LS.X = V;");
    expect(result.cppCode).toContain("E = V;");
    expect(result.cppCode).not.toContain("LSRX_MIN");
  });
});
