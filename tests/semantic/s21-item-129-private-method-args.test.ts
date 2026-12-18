// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 129: a PRIVATE method called inside an FB call's argument, a
 * property setter's body, and a library PRIVATE method through an ARRAY are
 * refused before g++, while the same calls on the declaring block, inherited
 * PROTECTED calls on self and PUBLIC library methods through an array work.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const BASE = `FUNCTION_BLOCK B
METHOD PRIVATE H : INT
H := 7;
END_METHOD
METHOD PROTECTED Q : INT
Q := 8;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK E
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
`;

const archive = (source: string): StlibArchive => {
  const r = compileStlib([{ source, fileName: "lib.st" }], {
    name: "L129",
    version: "1.0.0",
    namespace: "L129",
  });
  expect(r.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
};

const errorsOf = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => `${e.line}: ${e.message}`,
  );

describe("S21 item 129: PRIVATE methods reached from call arguments and property bodies", () => {
  it("refuses a base PRIVATE method in an FB call argument of a derived block", () => {
    const source = `${BASE}FUNCTION_BLOCK D EXTENDS B
VAR e1 : E; x : INT; END_VAR
e1(i := H());
e1(i := Q());
e1(i := H() + 1);
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); END_PROGRAM
`;
    expect(errorsOf(source)).toEqual([
      "14: Cannot call PRIVATE method 'H' of 'B' from outside 'B'.",
      "16: Cannot call PRIVATE method 'H' of 'B' from outside 'B'.",
    ]);
  });

  it("accepts an own PRIVATE method and an inherited PROTECTED one in an argument", () => {
    const source = `${BASE}FUNCTION_BLOCK Own
VAR e1 : E; END_VAR
METHOD PRIVATE H : INT
H := 1;
END_METHOD
e1(i := H());
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR e1 : E; END_VAR
e1(i := Q());
END_FUNCTION_BLOCK
PROGRAM Main VAR o : Own; d : D; END_VAR o(); d(); END_PROGRAM
`;
    expect(errorsOf(source)).toEqual([]);
  });

  it("refuses a base PRIVATE method in a property getter or setter body", () => {
    const source = `${BASE}FUNCTION_BLOCK D EXTENDS B
VAR_OUTPUT x : INT; END_VAR
PROPERTY P : INT
GET
P := Q();
END_GET
SET
x := H();
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; v : INT; y : INT; END_VAR
d.P := v;
y := d.P;
d();
END_PROGRAM
`;
    expect(errorsOf(source)).toEqual([
      "19: Cannot call PRIVATE method 'H' of 'B' from outside 'B'.",
    ]);
  });

  it("accepts an own PRIVATE method in the block's own property setter", () => {
    const source = `FUNCTION_BLOCK Own
VAR_OUTPUT x : INT; END_VAR
METHOD PRIVATE H : INT
H := 5;
END_METHOD
PROPERTY P : INT
SET
x := H();
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR o : Own; v : INT; END_VAR
o.P := v;
o();
END_PROGRAM
`;
    expect(errorsOf(source)).toEqual([]);
  });
});

describe("S21 item 129: PRIVATE methods through a method call result", () => {
  it("refuses a base PRIVATE method called on a bare method result", () => {
    const source = `FUNCTION_BLOCK B
METHOD PRIVATE H : INT
H := 7;
END_METHOD
METHOD PUBLIC Self : B
Self := THIS;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK E
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR e1 : E; x : INT; END_VAR
x := Self().H();
e1(i := Self().H());
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); END_PROGRAM
`;
    expect(errorsOf(source)).toEqual([
      "14: Cannot call PRIVATE method 'H' of 'B' from outside 'B'.",
      "15: Cannot call PRIVATE method 'H' of 'B' from outside 'B'.",
    ]);
  });
});

describe("S21 item 129: a library PRIVATE method through an ARRAY", () => {
  const lib = archive(`FUNCTION_BLOCK LF
METHOD PRIVATE H : INT
H := 3;
END_METHOD
METHOD PROTECTED G : INT
G := 4;
END_METHOD
METHOD PUBLIC P : INT
P := 5;
END_METHOD
METHOD PUBLIC Self : LF
Self := THIS;
END_METHOD
END_FUNCTION_BLOCK`);

  it("refuses PRIVATE and PROTECTED methods of an array element", () => {
    const source = `PROGRAM Main
VAR a : ARRAY[0..1] OF LF; x : INT; END_VAR
x := a[0].H();
x := a[1].G();
x := a[0].P();
END_PROGRAM
`;
    expect(errorsOf(source, { libraries: [lib] })).toEqual([
      "3: Cannot call PRIVATE method 'H' of 'LF' from outside 'LF'.",
      "4: Cannot call PROTECTED method 'G' of 'LF' from 'PROGRAM'.",
    ]);
  });

  it("refuses them from a derived block on another instance", () => {
    const source = `FUNCTION_BLOCK D EXTENDS LF
VAR a : ARRAY[0..1] OF LF; x : INT; END_VAR
x := a[0].G();
x := a[0].H();
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); END_PROGRAM
`;
    expect(errorsOf(source, { libraries: [lib] })).toEqual([
      "3: Cannot call PROTECTED method 'G' of 'LF' on another instance from 'D'; a derived block calls it on itself only",
      "4: Cannot call PRIVATE method 'H' of 'LF' from outside 'LF'.",
    ]);
  });

  it("refuses an array element's PRIVATE method in an FB call argument", () => {
    const source = `FUNCTION_BLOCK E
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : ARRAY[0..1] OF LF; e1 : E; END_VAR
e1(i := a[0].H());
END_PROGRAM
`;
    expect(errorsOf(source, { libraries: [lib] })).toEqual([
      "6: Cannot call PRIVATE method 'H' of 'LF' from outside 'LF'.",
    ]);
  });

  it("refuses PRIVATE and PROTECTED methods on a library method's result", () => {
    const source = `PROGRAM Main
VAR a : ARRAY[0..1] OF LF; x : INT; END_VAR
x := a[0].Self().H();
x := a[0].Self().G();
x := a[0].Self().P();
END_PROGRAM
`;
    expect(errorsOf(source, { libraries: [lib] })).toEqual([
      "3: Cannot call PRIVATE method 'H' of 'LF' from outside 'LF'.",
      "4: Cannot call PROTECTED method 'G' of 'LF' from 'PROGRAM'.",
    ]);
  });

  it("refuses them on THIS and SUPER method results of a library base", () => {
    const source = `FUNCTION_BLOCK D EXTENDS LF
VAR a : ARRAY[0..1] OF LF; x : INT; END_VAR
x := a[0].Self().H();
x := THIS.Self().H();
x := THIS^.Self().H();
x := SUPER.Self().H();
x := SUPER^.Self().H();
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); END_PROGRAM
`;
    expect(
      errorsOf(source, { libraries: [lib], features: ["+self_caret"] }),
    ).toEqual([
      "3: Cannot call PRIVATE method 'H' of 'LF' from outside 'LF'.",
      "4: Cannot call PRIVATE method 'H' of 'LF' from outside 'LF'.",
      "5: Cannot call PRIVATE method 'H' of 'LF' from outside 'LF'.",
      "6: Cannot call PRIVATE method 'H' of 'LF' from outside 'LF'.",
      "7: Cannot call PRIVATE method 'H' of 'LF' from outside 'LF'.",
    ]);
  });
});
