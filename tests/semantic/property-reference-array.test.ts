// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * A PROPERTY may return REFERENCE TO ARRAY: its getter returns the reference
 * wrapper, elements and whole arrays are read and written through it, an
 * interface prototype dispatches to the instance, an alias lowers to the
 * inline form, and REF_TO ARRAY or misplaced forms stay refused.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const errorsOf = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

const FB = `FUNCTION_BLOCK FB
VAR PUBLIC arr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET
  P REF= arr;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;

const INTERFACE = `INTERFACE I
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET END_GET
END_PROPERTY
END_INTERFACE
`;

describe("PROPERTY returning REFERENCE TO ARRAY", () => {
  it("reads, writes, indexes, copies and takes addresses through an FB property", () => {
    expect(
      errorsOf(`${FB}
PROGRAM Main
VAR fb : FB; a : ARRAY[0..2] OF INT; r : INT; p : POINTER TO ARRAY[0..2] OF INT;
  rf : REF_TO ARRAY[0..2] OF INT; END_VAR
r := fb.P[1];
fb.P[2] := 9;
fb.P := a;
a := fb.P;
p := ADR(fb.P);
rf := REF(fb.P);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("lowering replaces a REFERENCE TO ARRAY alias in a property type", () => {
    const r = compile(
      `TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
FUNCTION_BLOCK FB
VAR PUBLIC arr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROPERTY P : RA
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; r : INT; END_VAR
fb.P[1] := 7;
r := fb.P[1];
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("IEC_REFERENCE_TO<Array1D");
  });

  it("works in a multi-dimensional array and an array of arrays", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK Multi
VAR PUBLIC arr : ARRAY[0..1, 0..2] OF INT := [1, 2, 3, 4, 5, 6]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..1, 0..2] OF INT
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Nested
VAR PUBLIC arr : ARRAY[0..1] OF ARRAY[0..2] OF INT := [[1, 2, 3], [4, 5, 6]]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..1] OF ARRAY[0..2] OF INT
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR m : Multi; n : Nested; r : INT; END_VAR
m.P[1, 2] := 9;
n.P[1][1] := 8;
r := m.P[1, 2] + n.P[1][1];
END_PROGRAM`),
    ).toEqual([]);
  });

  it("reads and writes members of array elements and through an alias type", () => {
    expect(
      errorsOf(`TYPE S : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR PUBLIC arr : ARRAY[0..1] OF S := [(x := 4), (x := 5)]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..1] OF S
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; r : INT; END_VAR
r := fb.P[1].x;
fb.P[0].x := 9;
r := r + fb.P[0].x;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("writes through a GET-only property only with reference_property_writes", () => {
    const write = `${FB}PROGRAM Main VAR fb : FB; END_VAR fb.P[1] := 7; END_PROGRAM`;
    expect(errorsOf(write)).toEqual([]);
    expect(
      errorsOf(write, { features: ["-reference_property_writes"] }),
    ).toEqual(["Property 'P' of 'FB' is read-only (no SET accessor)."]);
  });

  it("is declared and dispatched through an interface with the property feature", () => {
    expect(
      errorsOf(
        `${INTERFACE}
${FB.replace("FUNCTION_BLOCK FB", "FUNCTION_BLOCK FB IMPLEMENTS I")}
PROGRAM Main
VAR fb : FB; itf : I; r : INT; END_VAR
itf := fb;
r := itf.P[1];
itf.P[2] := 8;
r := r + itf.P[2];
END_PROGRAM`,
        { features: ["+property"] },
      ),
    ).toEqual([]);
    expect(
      errorsOf(`${INTERFACE}
${FB}
PROGRAM Main VAR fb : FB; END_VAR END_PROGRAM`),
    ).toEqual(["PROPERTY in an INTERFACE needs the feature property"]);
    expect(
      errorsOf(
        `${INTERFACE}
${FB.replace("FUNCTION_BLOCK FB", "FUNCTION_BLOCK FB IMPLEMENTS I")}
PROGRAM Main VAR fb : FB; itf : I; END_VAR itf := fb; itf.P[1] := 2; END_PROGRAM`,
        { features: ["+property", "-reference_property_writes"] },
      ),
    ).toEqual([
      "Property 'P' of INTERFACE 'I' has no SET accessor; it cannot be written through the interface.",
    ]);
  });

  it("honours interface inheritance and class inheritance", () => {
    expect(
      errorsOf(
        `INTERFACE I0
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET END_GET
END_PROPERTY
END_INTERFACE
INTERFACE I1 EXTENDS I0
END_INTERFACE
FUNCTION_BLOCK Base
VAR PUBLIC arr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base IMPLEMENTS I1
METHOD Bump
  P[1] := P[1] + 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; itf : I1; r : INT; END_VAR
d.Bump();
itf := d;
itf.P[2] := 4;
r := itf.P[1] + d.P[2];
END_PROGRAM`,
        { features: ["+property"] },
      ),
    ).toEqual([]);
  });

  it("binds a whole array to a REFERENCE TO ARRAY input and a VAR_IN_OUT", () => {
    expect(
      errorsOf(`${FB}
FUNCTION F : INT
VAR_INPUT p : REFERENCE TO ARRAY[0..2] OF INT; END_VAR
F := p[0] + p[1];
END_FUNCTION
FUNCTION G : INT
VAR_IN_OUT a : ARRAY[0..2] OF INT; END_VAR
a[1] := a[1] + 10;
G := a[1];
END_FUNCTION
PROGRAM Main
VAR fb : FB; r : INT; END_VAR
r := F(fb.P) + G(fb.P);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("binds the variable of REF= for the SET of a REFERENCE TO ARRAY property", () => {
    const r = compile(
      `FUNCTION_BLOCK FB
VAR PUBLIC arr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET P REF= arr; END_GET
SET arr := P; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; a : ARRAY[0..2] OF INT := [7, 8, 9]; END_VAR
fb.P REF= a;
fb.P := a;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toMatch(/\.bind\([^;]*\bA\b[^;]*\); FB_\.set_P\(/);
    expect(r.cppCode).toMatch(/FB_\.get_P\(\)[^;]* = /);
  });

  it("checks whole-array bounds and element compatibility through a property", () => {
    expect(
      errorsOf(`${FB}
PROGRAM Main
VAR fb : FB; other : ARRAY[0..3] OF INT; END_VAR
fb.P := other;
other := fb.P;
END_PROGRAM`),
    ).toEqual([
      "Cannot store ARRAY[0..3] OF INT in a variable of type ARRAY[0..2] OF INT; the bounds differ",
      "Cannot store ARRAY[0..2] OF INT in a variable of type ARRAY[0..3] OF INT; the bounds differ",
    ]);
    expect(
      errorsOf(`${FB}
FUNCTION F : INT
VAR_INPUT x : REFERENCE TO ARRAY[0..3] OF INT; END_VAR
F := x[0];
END_FUNCTION
FUNCTION G : INT
VAR_INPUT x : ARRAY[0..3] OF INT; END_VAR
G := x[0];
END_FUNCTION
PROGRAM Main
VAR fb : FB; r : INT; END_VAR
r := F(fb.P);
r := G(fb.P);
fb.P := 5;
r := fb.P;
END_PROGRAM`),
    ).toEqual([
      "REFERENCE TO ARRAY[0..3] OF INT cannot refer to an ARRAY[0..2] OF INT variable",
      "Cannot store ARRAY[0..2] OF INT in input 'x' of type ARRAY[0..3] OF INT; the bounds differ",
      "Cannot assign a single value to an array",
      "Cannot assign an array to a single value",
    ]);
    const narrowing = compile(
      `${FB}
PROGRAM Main
VAR fb : FB; d : ARRAY[0..2] OF DINT; END_VAR
fb.P := d;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(narrowing.errors).toEqual([]);
    expect(narrowing.warnings.map((e) => e.message)).toEqual([
      "Implicit narrowing conversion of each element: ARRAY[0..2] OF DINT stored in a variable of type ARRAY[0..2] OF INT",
    ]);
    expect(
      errorsOf(`${FB}
PROGRAM Main
VAR fb : FB; a : ARRAY[0..2] OF INT; r : INT; END_VAR
fb.P := a;
a := fb.P;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("keeps REF_TO ARRAY, ARRAY[*] and misplaced forms refused", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK FB
PROPERTY P : REF_TO ARRAY[0..2] OF INT
GET END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main END_PROGRAM`),
    ).toEqual([
      "REF_TO ARRAY can only be declared as a variable, an input, a STRUCT member or a TYPE, not as a result or an array element in PROPERTY 'P' of 'FB'",
    ]);
    expect(
      errorsOf(`FUNCTION_BLOCK FB
PROPERTY P : REFERENCE TO ARRAY[*] OF INT
GET END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main END_PROGRAM`),
    ).toEqual([
      "REFERENCE TO ARRAY[*] is not supported in PROPERTY 'P' of 'FB'; declare a VAR_IN_OUT ARRAY[*] instead",
    ]);
    expect(
      errorsOf(`FUNCTION_BLOCK FB
PROPERTY P : REFERENCE TO ARRAY[0..2] OF REFERENCE TO INT
GET END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main END_PROGRAM`),
    ).toEqual([
      "REFERENCE TO cannot be combined with other reference levels in PROPERTY 'P' of 'FB'",
    ]);
    expect(
      errorsOf(`TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
FUNCTION_BLOCK FB
PROPERTY P : RA
GET END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION Bad : RA
END_FUNCTION
PROGRAM Main END_PROGRAM`),
    ).toEqual([
      "REFERENCE TO ARRAY can only be declared as a variable, an input, a STRUCT member or a PROPERTY, not as a FUNCTION or METHOD result, an array element or a TYPE in FUNCTION 'Bad' return type",
    ]);
    expect(
      errorsOf(`TYPE VA : ARRAY[*] OF INT; END_TYPE
FUNCTION_BLOCK FB
PROPERTY P : REFERENCE TO VA
GET END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main END_PROGRAM`),
    ).toEqual([
      "REFERENCE TO ARRAY[*] is not supported in PROPERTY 'P' of 'FB'; declare a VAR_IN_OUT ARRAY[*] instead",
    ]);
    expect(
      errorsOf(`TYPE RT : REF_TO ARRAY[0..2] OF INT; END_TYPE
FUNCTION_BLOCK FB
VAR arr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROPERTY P : RT
GET P := REF(arr); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main END_PROGRAM`),
    ).toEqual([
      "REF_TO ARRAY can only be declared as a variable, an input, a STRUCT member or a TYPE, not as a result or an array element in PROPERTY 'P' of 'FB'",
    ]);
  });

  it("gates the property on its existing features", () => {
    expect(
      errorsOf(`${FB}PROGRAM Main END_PROGRAM`, {
        features: ["-fb_property"],
      }),
    ).toEqual(["PROPERTY in a FUNCTION_BLOCK needs the feature fb_property"]);
    expect(
      errorsOf(
        `FUNCTION_BLOCK FB
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main END_PROGRAM`,
        { features: ["-reference_to"] },
      ),
    ).toEqual(["REFERENCE TO needs the feature reference_to"]);
  });

  it("round-trips an FB and interface property through a library archive", () => {
    const built = compileStlib(
      [
        {
          fileName: "L.st",
          source: `TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
INTERFACE I
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK LFB IMPLEMENTS I
VAR PUBLIC arr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROPERTY P : RA
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK`,
        },
      ],
      {
        name: "L",
        version: "1.0.0",
        namespace: "l",
        features: ["+property"],
      },
    );
    expect(built.errors).toEqual([]);
    const archive = built.archive as StlibArchive;
    const prop = archive.manifest.functionBlocks?.[0]?.properties?.[0];
    expect(prop?.type.referenceKind).toBe("reference_to");
    expect(prop?.type.arrayDimensions).toEqual([{ start: 0, end: 2 }]);
    expect(
      archive.manifest.interfaces?.[0]?.properties?.[0]?.type,
    ).toMatchObject({
      referenceKind: "reference_to",
      arrayDimensions: [{ start: 0, end: 2 }],
    });
    expect(
      errorsOf(
        `FUNCTION_BLOCK SFB IMPLEMENTS I
VAR PUBLIC arr : ARRAY[0..2] OF INT := [4, 5, 6]; END_VAR
PROPERTY P : REFERENCE TO ARRAY[0..2] OF INT
GET P REF= arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : LFB; s : SFB; itf : I; r : INT; END_VAR
fb.P[1] := 7;
itf := s;
itf.P[2] := 8;
r := fb.P[1] + itf.P[2];
END_PROGRAM`,
        { features: ["+property"], libraries: [archive] },
      ),
    ).toEqual([]);
  });
});
