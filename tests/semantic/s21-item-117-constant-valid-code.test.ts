// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 117: valid code around constants that the root check refused: a
 * write or REF= source through a reference held in a constant, `kp^ := 1`
 * through a constant pointer, a call through a VAR_IN_OUT FB member of a
 * constant, a VAR_EXTERNAL of a library global, and a METHOD's PROPERTY named
 * like a global constant.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const errors = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

describe("S21 item 117: constant valid code", () => {
  it("accepts a write and a REF= source through a reference in a constant", () => {
    expect(
      errors(`FUNCTION_BLOCK H
VAR_INPUT d : INT; rc : REFERENCE TO INT; END_VAR
d := d;
END_FUNCTION_BLOCK
FUNCTION_BLOCK G
VAR CONSTANT kh : H := (d := 1); END_VAR
kh.rc := 3;
END_FUNCTION_BLOCK
PROGRAM MAIN VAR g : G; END_VAR g(); END_PROGRAM
`),
    ).toEqual([]);
    expect(
      errors(`TYPE S : STRUCT i : INT; END_STRUCT END_TYPE
TYPE SR : STRUCT rc : REFERENCE TO S; n : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK G
VAR CONSTANT ks : SR := (n := 1); END_VAR
ks.rc.i := 5;
END_FUNCTION_BLOCK
PROGRAM MAIN VAR g : G; END_VAR g(); END_PROGRAM
`),
    ).toEqual([]);
    expect(
      errors(`FUNCTION_BLOCK H
VAR_INPUT d : INT; END_VAR
VAR_OUTPUT rc : REFERENCE TO INT; END_VAR
d := d;
END_FUNCTION_BLOCK
FUNCTION_BLOCK G
VAR CONSTANT kh : H := (d := 1); END_VAR
VAR r : REFERENCE TO INT; END_VAR
r REF= kh.rc;
END_FUNCTION_BLOCK
PROGRAM MAIN VAR g : G; END_VAR g(); END_PROGRAM
`),
    ).toEqual([]);
  });

  it("accepts VAR_IN_OUT through a reference or pointer in a constant", () => {
    const inc = `FUNCTION Inc : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; Inc := x;
END_FUNCTION
`;
    expect(
      errors(`${inc}VAR_GLOBAL gv : INT; END_VAR
PROGRAM P
VAR CONSTANT kp : POINTER TO INT := ADR(gv); END_VAR
VAR o : INT; END_VAR
o := Inc(kp^);
END_PROGRAM
`),
    ).toEqual([]);
    expect(
      errors(`${inc}TYPE S : STRUCT i : INT; END_STRUCT END_TYPE
TYPE SR : STRUCT rc : REFERENCE TO S; n : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK G
VAR CONSTANT ks : SR := (n := 1); END_VAR
VAR o : INT; END_VAR
o := Inc(ks.rc.i);
END_FUNCTION_BLOCK
PROGRAM MAIN VAR g : G; END_VAR g(); END_PROGRAM
`),
    ).toEqual([]);
    expect(
      errors(`${inc}PROGRAM P
VAR z : INT := 0; END_VAR
VAR CONSTANT kr : REFERENCE TO INT REF= z; END_VAR
VAR o : INT; END_VAR
o := Inc(kr);
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("still refuses to bind a property of a constant instance", () => {
    const h = `FUNCTION_BLOCK H
VAR_INPUT d : INT; END_VAR
VAR v : INT; END_VAR
PROPERTY P : INT
GET P := v; END_GET
SET v := P; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`;
    expect(
      errors(`${h}PROGRAM MAIN
VAR CONSTANT kh : H := (d := 1); END_VAR
VAR p : POINTER TO INT; r : REFERENCE TO INT; END_VAR
p := ADR(kh.P);
r REF= kh.P;
END_PROGRAM
`),
    ).toEqual([
      "ADR() needs a variable, not the value PROPERTY 'P' gives: its getter returns a copy; assign it to a variable first",
      "REF= cannot be bound to the constant 'kh'",
    ]);
    expect(
      errors(`FUNCTION Inc : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; Inc := x;
END_FUNCTION
${h}PROGRAM MAIN
VAR CONSTANT kh : H := (d := 1); END_VAR
VAR v : INT; END_VAR
v := Inc(kh.P);
END_PROGRAM
`),
    ).toEqual([
      "VAR_IN_OUT 'x' must be bound to a variable, not the constant 'kh'",
    ]);
    expect(
      errors(`FUNCTION_BLOCK FO
VAR_OUTPUT q : INT; END_VAR
q := 1;
END_FUNCTION_BLOCK
${h}PROGRAM MAIN
VAR CONSTANT kh : H := (d := 1); END_VAR
VAR f : FO; END_VAR
f(q => kh.P);
END_PROGRAM
`),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
  });

  it("accepts a write through a constant pointer", () => {
    expect(
      errors(`VAR_GLOBAL gv : INT := 0; END_VAR
PROGRAM P
VAR CONSTANT kp : POINTER TO INT := ADR(gv); END_VAR
kp^ := 1;
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("refuses a call through a VAR_IN_OUT FB member as that access, not as a constant's", () => {
    expect(
      errors(`FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK B
VAR_INPUT d : INT; END_VAR
VAR_IN_OUT bio : C; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK G
VAR CONSTANT kb : B := (d := 1); END_VAR
kb.bio();
END_FUNCTION_BLOCK
PROGRAM MAIN VAR g : G; END_VAR g(); END_PROGRAM
`),
    ).toEqual([
      "'bio' is a VAR_IN_OUT of FUNCTION_BLOCK 'B'; from outside it is bound in the call, not accessed through the instance",
    ]);
  });

  it("takes a METHOD's PROPERTY before a global constant of its name", () => {
    const source = (
      statement: string,
    ): string => `VAR_GLOBAL CONSTANT P : INT := 6; END_VAR
FUNCTION Inc : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; Inc := x;
END_FUNCTION
FUNCTION_BLOCK FB
VAR v : INT; END_VAR
PROPERTY P : INT
GET P := v; END_GET
SET v := P; END_SET
END_PROPERTY
METHOD M
v := P;
P := 3;
${statement}
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB; END_VAR f(); END_PROGRAM
`;
    expect(errors(source(""))).toEqual([]);
    // Its getter returns a copy: no variable for a VAR_IN_OUT
    expect(errors(source("v := Inc(P);"))).toHaveLength(1);
    expect(
      errors(source("v := Inc(P);").replace(/^VAR_GLOBAL.*\n/, "")),
    ).toHaveLength(1);
  });

  it("accepts a VAR_EXTERNAL of a library global and checks its type and constness", () => {
    const lib = compileStlib(
      [
        {
          source: `VAR_GLOBAL CONSTANT LK : INT := 7; END_VAR
VAR_GLOBAL LV : INT := 9; END_VAR`,
          fileName: "g.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    );
    expect(lib.errors).toEqual([]);
    const libraries = [
      loadStlibArchive(JSON.parse(JSON.stringify(lib.archive))),
    ];
    expect(
      errors(
        `PROGRAM MAIN
VAR_EXTERNAL CONSTANT LK : INT; END_VAR
VAR_EXTERNAL LV : INT; END_VAR
VAR x : INT; END_VAR
x := LK + LV;
LV := 2;
END_PROGRAM
`,
        { libraries },
      ),
    ).toEqual([]);
    expect(
      errors(
        `PROGRAM MAIN
VAR_EXTERNAL LK : INT; END_VAR
VAR x : INT; END_VAR
x := LK;
END_PROGRAM
`,
        { libraries },
      ),
    ).toEqual([
      "VAR_EXTERNAL 'LK' names the VAR_GLOBAL CONSTANT 'LK': declare it VAR_EXTERNAL CONSTANT",
    ]);
    expect(
      errors(
        `PROGRAM MAIN
VAR_EXTERNAL LK : DINT; END_VAR
VAR x : DINT; END_VAR
x := LK;
END_PROGRAM
`,
        { libraries },
      ),
    ).toEqual([
      "Type mismatch for VAR_EXTERNAL 'LK' in program 'MAIN': expected 'INT' but found 'DINT'",
    ]);
  });
});
