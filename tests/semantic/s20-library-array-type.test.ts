// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 104: a library's named ARRAY TYPE is known as an array by a
 * consumer. Its element is typed (`gl[0]`), its bounds are compared
 * (`gl := b`), and `REF` of an array is not taken for a `REF_TO` of its
 * element.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const built = compileStlib(
  [
    {
      source: `TYPE GA : ARRAY[0..1] OF INT; END_TYPE
TYPE GAA : GA; END_TYPE
TYPE GAA2 : ARRAY[0..1] OF GA; END_TYPE
TYPE M2 : ARRAY[0..1, 0..1] OF INT; END_TYPE
TYPE LS : ARRAY[0..1] OF STRING(5); END_TYPE
TYPE LST : STRUCT f : GA; END_STRUCT END_TYPE
TYPE ITEM : STRUCT v : INT; END_STRUCT END_TYPE
TYPE SA : ARRAY[0..1] OF ITEM; END_TYPE
TYPE SB : ARRAY[0..2] OF ITEM; END_TYPE
TYPE SR : INT(0..10); END_TYPE
TYPE ASR : ARRAY[0..1] OF SR; END_TYPE
TYPE A2LIB : ARRAY[0..1] OF ASR; END_TYPE
VAR_GLOBAL
  gl : GA;
  gls : LS;
END_VAR
`,
      fileName: "lib.st",
    },
  ],
  { name: "libg", version: "1.0.0", namespace: "libg" },
);
if (!built.success) throw new Error("library build failed");
const LIB = [built.archive] as StlibArchive[];

const errors = (source: string): string[] =>
  compile(source, { libraries: LIB }).errors.map((e) => e.message);

describe("S20 item 104: a library's named ARRAY TYPE", () => {
  it("types an element of a library global", () => {
    expect(
      errors(`PROGRAM Main
VAR y : STRING(10); END_VAR
  y := gl[0];
END_PROGRAM`),
    ).toContain("Cannot assign INT to STRING");
  });

  it("compares the bounds of a library ARRAY store", () => {
    expect(
      errors(`PROGRAM Main
VAR b : ARRAY[0..2] OF INT; END_VAR
  gl := b;
END_PROGRAM`),
    ).toContain(
      "Cannot store ARRAY[0..2] OF INT in a variable of type ARRAY[0..1] OF INT; the bounds differ",
    );
  });

  it("does not take REF of an ARRAY for a REF_TO of its element", () => {
    expect(
      errors(`PROGRAM Main
VAR
  aa : ARRAY[0..1] OF GA;
  rss : REF_TO INT;
END_VAR
  rss := REF(aa);
END_PROGRAM`),
    ).toContain(
      "Cannot assign a REF_TO of an ARRAY to REF_TO INT: a REF_TO of an ARRAY is not a REF_TO of its element",
    );
  });

  it("keeps element access, an array copy and a same-array REF", () => {
    expect(
      errors(`PROGRAM Main
VAR
  x, y : INT;
  a : GA;
  aa : GAA;
  r : REF_TO GA;
  b : ARRAY[0..1] OF INT;
END_VAR
  gl[0] := 3;
  gl[1] := 4;
  a := gl;
  aa[0] := 1;
  r := REF(a);
  r := REF(gl);
  y := r^[0] + r^[1];
  b := gl;
  x := b[0];
END_PROGRAM`),
    ).toEqual([]);
  });

  it("treats a library ARRAY as an array in stores and results", () => {
    const found = errors(`PROGRAM Main
VAR y : INT; z : GA; END_VAR
  y := gl;
  gl := 5;
  z := gl;
END_PROGRAM
FUNCTION FBAD : INT
  FBAD := gl;
END_FUNCTION`);
    expect(found).toContain("Cannot assign an array to a single value");
    expect(found).toContain("Cannot assign a single value to an array");
    expect(
      found.filter((m) => m === "Cannot assign an array to a single value"),
    ).toHaveLength(2);
  });

  it("checks the rank and bounds of a library ARRAY", () => {
    const found = errors(`PROGRAM Main
VAR a : GA; m : M2; x : INT; END_VAR
  x := a[0, 1];
  x := m[0];
  x := LOWER_BOUND(gl, 2);
END_PROGRAM`);
    expect(found).toContain(
      "'a' has 1 dimension but is indexed with 2 indices.",
    );
    expect(found).toContain(
      "'m' has 2 dimensions but is indexed with 1 index.",
    );
    expect(found).toContain("LOWER_BOUND has no dimension 2: the array has 1");
  });

  it("checks a library ARRAY initializer", () => {
    expect(
      errors(`PROGRAM Main
VAR a : GA := [1, 2, 3]; END_VAR
END_PROGRAM`),
    ).toContain(
      "Initializer for 'a' has 3 values but the array holds 2. The extra values would be discarded.",
    );
  });

  it("checks REF of a member or element library ARRAY", () => {
    const found = errors(`TYPE ST : STRUCT f : GA; END_STRUCT END_TYPE
PROGRAM Main
VAR
  s : ST;
  aa : ARRAY[0..1] OF GA;
  r : REF_TO GA;
  ri : REF_TO INT;
  rr : REF_TO REF_TO INT;
  b : ARRAY[0..2] OF INT;
END_VAR
  r := REF(aa[0]);
  ri := REF(aa[0]);
  ri := REF(s.f);
  r := REF(b);
  rr := REF(aa[0]);
END_PROGRAM`);
    expect(
      found.filter(
        (m) =>
          m ===
          "Cannot assign a REF_TO of an ARRAY to REF_TO INT: a REF_TO of an ARRAY is not a REF_TO of its element",
      ),
    ).toHaveLength(2);
    expect(found).toContain(
      "Cannot assign a REF_TO of an ARRAY to REF_TO GA: the ARRAY types differ",
    );
    expect(found).toContain(
      "Cannot assign a REF_TO of an ARRAY to REF_TO REF_TO INT: a REF_TO of an ARRAY is not a REF_TO of its element",
    );
  });

  it("refuses alias and subrange element arrays, held as other C++ elements", () => {
    expect(
      errors(`TYPE MI : INT; END_TYPE
TYPE SR : INT(0..10); END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF MI; s : ARRAY[0..1] OF SR; r : REF_TO GA; END_VAR
  r := REF(a);
  r := REF(s);
END_PROGRAM`),
    ).toEqual(
      ["MI", "SR"].map(
        (element) =>
          `Cannot assign REF_TO ARRAY[0..1] OF ${element} to REF_TO GA: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type`,
      ),
    );
  });

  it("refuses REF of a consumer alias of a library ARRAY", () => {
    expect(
      errors(`TYPE MYGA : GA; END_TYPE
PROGRAM Main
VAR x : MYGA; ri : REF_TO INT; END_VAR
  ri := REF(x);
END_PROGRAM`),
    ).toContain(
      "Cannot assign a REF_TO of an ARRAY to REF_TO INT: a REF_TO of an ARRAY is not a REF_TO of its element",
    );
  });

  it("refuses a value or address for a library ARRAY input", () => {
    const found = errors(`FUNCTION FARR : INT
VAR_INPUT x : GA; END_VAR
  FARR := x[0];
END_FUNCTION
PROGRAM Main
VAR vi : INT; q : INT; END_VAR
  q := FARR(5);
  q := FARR(vi);
  q := FARR(ADR(vi));
END_PROGRAM`);
    expect(
      found.filter(
        (m) =>
          m ===
          "Cannot pass a value of type INT to input 'x', which takes an ARRAY",
      ),
    ).toHaveLength(2);
    expect(found).toContain(
      "Cannot pass an address to input 'x', which takes an ARRAY",
    );
  });

  it("checks REF of a THIS member and the rank of a library global or field", () => {
    const found = errors(`FUNCTION_BLOCK FB2
VAR arr : GA; r : REF_TO INT; END_VAR
  r := REF(THIS.arr);
END_FUNCTION_BLOCK
PROGRAM Main
VAR st : LST; q : INT; END_VAR
  q := gl[0, 1];
  q := st.f[0, 1];
END_PROGRAM`);
    expect(found).toContain(
      "Cannot assign a REF_TO of an ARRAY to REF_TO INT: a REF_TO of an ARRAY is not a REF_TO of its element",
    );
    expect(
      found.filter((m) => m.endsWith("but is indexed with 2 indices.")),
    ).toHaveLength(2);
  });

  it("checks a STRING element's length in a REF", () => {
    expect(
      errors(`PROGRAM Main
VAR a : ARRAY[0..1] OF STRING(10); r : REF_TO LS; END_VAR
  r := REF(a);
END_PROGRAM`),
    ).toContain(
      "Cannot assign a REF_TO of an ARRAY to REF_TO LS: the ARRAY types differ",
    );
  });

  it("compares the bounds of an ARRAY whose element is a STRUCT", () => {
    const found = errors(`PROGRAM Main
VAR r : REF_TO SA; a : SA; b : SB; END_VAR
  r := REF(a);
  r := REF(b);
END_PROGRAM`);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(
      "Cannot assign a REF_TO of ARRAY 'SB' to REF_TO SA: the ARRAY types differ",
    );
  });

  it("checks a library STRING-array element in a REF", () => {
    const found = errors(`PROGRAM Main
VAR r5 : REF_TO STRING(5); r10 : REF_TO STRING(10); END_VAR
  r5 := REF(gls[0]);
  r10 := REF(gls[0]);
END_PROGRAM`);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("REF_TO STRING");
  });

  it("compares equal-bounds ARRAY elements that are composite", () => {
    const found = errors(`PROGRAM Main
VAR r : REF_TO GAA2; s : REF_TO SA; b : ARRAY[0..1] OF INT; END_VAR
  r := REF(gl);
  s := REF(b);
END_PROGRAM`);
    expect(found).toHaveLength(2);
    expect(
      found.filter((m) => m.endsWith("the ARRAY types differ")),
    ).toHaveLength(2);
  });

  it("accepts a mixed library/local nested subrange element", () => {
    const source = `TYPE SR2 : INT(0..10); END_TYPE
TYPE ASR2 : ARRAY[0..1] OF SR2; END_TYPE
TYPE A2LOC : ARRAY[0..1] OF ASR2; END_TYPE
PROGRAM Main
VAR r : REF_TO A2LIB; a : A2LOC; q : REF_TO A2LOC; l : A2LIB; END_VAR
  r := REF(a);
  q := REF(l);
END_PROGRAM`;
    expect(errors(source)).toEqual([]);
  });
});
