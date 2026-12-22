// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A library TYPE alias of `REFERENCE TO ARRAY[..] OF T`: the manifest records
 * it, with no C++ of its own, and a consumer writes the inline form for it,
 * accepted and refused where the inline form is.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const BUNDLED = discoverStlibs("libs");
const FEATURES = ["+reference_to", "+ref_assign", "+library_namespaces"];

const LIB = `TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
FUNCTION Sum3 : INT
VAR_INPUT r : RA; END_VAR
Sum3 := r[0] + r[1] + r[2];
END_FUNCTION
`;

function library(): StlibArchive {
  const lib = compileStlib([{ source: LIB, fileName: "lr.st" }], {
    name: "lr",
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: "NSR",
    dependencies: BUNDLED,
    features: FEATURES,
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

const errorsOf = (src: string): string[] =>
  compile(src, {
    libraries: [...BUNDLED, library()],
    features: FEATURES,
  }).errors.map((e) => `${e.line}: ${e.message}`);

describe("library REFERENCE TO ARRAY aliases", () => {
  it("records the alias with its type, and no chunk", () => {
    const a = library();
    expect(a.manifest.types).toEqual([
      {
        name: "RA",
        kind: "alias",
        referenceArray: {
          name: "RA",
          type: expect.any(String),
          arrayDimensions: [{ start: 0, end: 2 }],
          elementTypeName: "INT",
          referenceKind: "reference_to",
        },
      },
    ]);
    expect(a.chunks.map((c) => c.name)).toEqual(["SUM3"]);
  });

  it("lets a consumer declare it, bare and through the namespace", () => {
    expect(
      errorsOf(`PROGRAM Main
VAR arr : ARRAY[0..2] OF INT; ra : RA; rb : NSR.RA; o : INT; END_VAR
ra REF= arr; rb REF= arr;
o := Sum3(ra) + rb[1];
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("refuses it where the inline form is refused", () => {
    expect(
      errorsOf(`FUNCTION Bad : RA
END_FUNCTION
`),
    ).toEqual([
      "1: REFERENCE TO ARRAY can only be declared as a variable, an input, a STRUCT member or a PROPERTY, not as a FUNCTION or METHOD result, an array element or a TYPE in FUNCTION 'Bad' return type",
    ]);
  });

  it("refuses a value bound to it as an input, as to the inline form; a variable binds", () => {
    const msg =
      "REFERENCE TO input 'r' needs a variable to refer to, not an expression";
    expect(
      errorsOf(`TYPE AR : ARRAY[0..2] OF INT; END_TYPE
FUNCTION Inl : INT VAR_INPUT r : REFERENCE TO ARRAY[0..2] OF INT; END_VAR Inl := r[0]; END_FUNCTION
PROGRAM Main
VAR a : AR; p : REF_TO AR; o : INT; END_VAR
o := Sum3(REF(a)) + Inl(REF(a)) + Inl([1, 2, 3]);
p := REF(a); o := Sum3(a) + Inl(p^) + Sum3((a));
END_PROGRAM
`),
    ).toEqual([`5: ${msg}`, `5: ${msg}`, `5: ${msg}`]);
  });

  it("keeps a consumer's own TYPE of the name", () => {
    expect(
      errorsOf(`TYPE RA : INT; END_TYPE
PROGRAM Main VAR r : RA := 3; END_VAR
END_PROGRAM
`),
    ).toEqual([]);
  });
});
