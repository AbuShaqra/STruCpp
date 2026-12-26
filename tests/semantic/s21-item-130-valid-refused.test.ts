// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 130: valid code that was refused — a REFERENCE TO CHAR, WCHAR or a
 * STRUCT bound to a variable of an alias of it, REF(SUPER^.x), the inline
 * REF_TO ARRAY[..] OF T form, and an element of a library's ARRAY OF REF_TO
 * alias.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const archive = (source: string, features?: string[]): StlibArchive => {
  const r = compileStlib([{ source, fileName: "lib.st" }], {
    name: "L130",
    version: "1.0.0",
    namespace: "L130",
    ...(features !== undefined ? { features } : {}),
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

describe("S21 item 130: references to CHAR, WCHAR and STRUCT aliases", () => {
  it("binds them through iec_var_at for CHAR and WCHAR and directly for a STRUCT", () => {
    const r = compile(
      `TYPE C1 : CHAR; END_TYPE
TYPE C2 : C1; END_TYPE
TYPE W1 : WCHAR; END_TYPE
TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
TYPE SA : S; END_TYPE
TYPE SA2 : SA; END_TYPE
PROGRAM Main
VAR c1 : C1; c2 : C2; w1 : W1; sa : SA; sa2 : SA2; r1 : REFERENCE TO CHAR; r2 : REFERENCE TO WCHAR; r3 : REFERENCE TO S; END_VAR
r1 REF= c1;
r1 REF= c2;
r2 REF= w1;
r3 REF= sa;
r3 REF= sa2;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("R1.bind(strucpp::iec_var_at(C1_));");
    expect(r.cppCode).toContain("R1.bind(strucpp::iec_var_at(C2_));");
    expect(r.cppCode).toContain("R2.bind(strucpp::iec_var_at(W1_));");
    expect(r.cppCode).toContain("R3.bind(SA_);");
    expect(r.cppCode).toContain("R3.bind(SA2_);");
  });

  it("binds an alias of a library STRUCT", () => {
    const lib = archive(`TYPE LS : STRUCT v : INT; END_STRUCT END_TYPE
TYPE LSA : LS; END_TYPE`);
    const r = compile(
      `PROGRAM Main
VAR lsa : LSA; r : REFERENCE TO LS; END_VAR
r REF= lsa;
r.v := 3;
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [lib] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("R.bind(LSA_);");
  });

  it("binds a library UNION and an empty library STRUCT alias", () => {
    const lib = archive(
      `TYPE LU : UNION a : INT; b : DINT; END_UNION END_TYPE
TYPE LUA : LU; END_TYPE
TYPE ES : STRUCT END_STRUCT END_TYPE
TYPE ESA : ES; END_TYPE`,
      ["+union"],
    );
    const r = compile(
      `PROGRAM Main
VAR lua : LUA; esa : ESA; ru : REFERENCE TO LU; re : REFERENCE TO ES; END_VAR
ru REF= lua;
re REF= esa;
ru.a := 1;
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        libraries: [lib],
        features: ["+union"],
      },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("RU.bind(LUA_);");
    expect(r.cppCode).toContain("RE.bind(ESA_);");
  });

  it("binds SUPER^.member of an alias type and checks its reference shape", () => {
    const source = `TYPE MC : CHAR; END_TYPE
FUNCTION_BLOCK B
VAR x : INT; c : MC; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR p : REF_TO CHAR; q : REF_TO DINT; r : REFERENCE TO CHAR := REF(SUPER^.c); y : CHAR; END_VAR
p := REF(SUPER^.c);
p^ := 'Q';
y := SUPER^.c;
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); END_PROGRAM
`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("P = strucpp::REF(strucpp::iec_var_at(B::C));");
    expect(r.cppCode).toContain(
      "R(IEC_REFERENCE_TO<CHAR_t>(strucpp::iec_var_at(B::C)))",
    );
    expect(
      errorsOf(
        source.replace(
          "p := REF(SUPER^.c);",
          "q := REF(SUPER^.x);\np := REF(SUPER^.c);",
        ),
      ),
    ).toEqual([
      "7: Cannot assign REF_TO INT to REF_TO DINT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });
});

describe("S21 item 130: REF(SUPER^.x)", () => {
  it("parses and takes the base member's reference", () => {
    const source = `FUNCTION_BLOCK B
VAR x : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR p : REF_TO INT; y : INT; END_VAR
p := REF(SUPER^.x);
p^ := 5;
y := p^;
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); END_PROGRAM
`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("P = strucpp::REF(B::X);");
  });

  it("refuses REF of a SUPER member call", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK B
VAR x : INT; END_VAR
METHOD M : INT
M := x;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR p : REF_TO INT; END_VAR
p := REF(SUPER^.M());
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); END_PROGRAM
`),
    ).toEqual([
      "9: A call result cannot be bound to a reference: it is a temporary value; assign the result to a variable first",
    ]);
  });
});

describe("S21 item 130: an inline REF_TO ARRAY[...] OF T", () => {
  it("declares a variable, a TYPE alias, a STRUCT field and inputs", () => {
    const source = `TYPE RA : REF_TO ARRAY[0..2] OF INT; END_TYPE
TYPE S : STRUCT r : REF_TO ARRAY[0..1] OF INT; END_STRUCT END_TYPE
FUNCTION F : INT
VAR_INPUT pa : REF_TO ARRAY[0..1] OF INT; END_VAR
F := pa^[0];
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..2] OF INT; b : ARRAY[0..1] OF INT; r : REF_TO ARRAY[0..1] OF INT; ra : RA; s : S; x : INT; END_VAR
r := REF(b);
r^[1] := 2;
x := r^[1];
ra := REF(a);
ra^[2] := 3;
x := ra^[2];
s.r := REF(b);
s.r^[0] := 4;
x := s.r^[0] + F(REF(b));
END_PROGRAM
`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain(
      "using RA = IEC_REF_TO<Array1D<IEC_INT, 0, 2>>;",
    );
    expect(r.headerCode).toContain("IEC_REF_TO<Array1D<IEC_INT, 0, 1>> R;");
  });

  it("refuses a REF_TO ARRAY[*] clearly", () => {
    expect(
      errorsOf(`PROGRAM Main
VAR r : REF_TO ARRAY[*] OF INT; END_VAR
END_PROGRAM
`),
    ).toEqual([
      "2: REF_TO ARRAY[*] is not supported in PROGRAM 'Main'; declare a VAR_IN_OUT ARRAY[*] instead",
    ]);
  });

  it("checks the array bounds and element of a REF_TO ARRAY reference", () => {
    expect(
      errorsOf(`PROGRAM Main
VAR a : ARRAY[0..2] OF INT; d : ARRAY[0..1] OF DINT; r : REF_TO ARRAY[0..1] OF INT; END_VAR
r := REF(a);
r := REF(d);
END_PROGRAM
`),
    ).toEqual([
      "3: Cannot assign REF_TO ARRAY[0..2] OF INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "4: Cannot assign REF_TO ARRAY[0..1] OF DINT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; g : REF_TO ARRAY[0..1] OF DINT; r : RA; END_VAR
r := REF(a);
r := g;
END_PROGRAM
`),
    ).toEqual([
      "5: Cannot assign REF_TO ARRAY[0..1] OF DINT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only hold a reference to its declared type",
    ]);
  });

  it("checks REF_TO ARRAY inputs and an array given to a VAR_IN_OUT of it", () => {
    expect(
      errorsOf(`FUNCTION F : INT
VAR_INPUT p : REF_TO ARRAY[0..1] OF INT; END_VAR
F := p^[0];
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; b : ARRAY[0..2] OF INT; x : INT; END_VAR
x := F(REF(a));
x := F(REF(b));
x := F(a);
END_PROGRAM
`),
    ).toEqual([
      "8: Cannot assign REF_TO ARRAY[0..2] OF INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "9: Cannot pass an ARRAY to the REF_TO ARRAY[0..1] OF INT input 'p': a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      errorsOf(`FUNCTION_BLOCK FB
VAR_IN_OUT r : REF_TO ARRAY[0..1] OF INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main VAR a : ARRAY[0..1] OF INT; fb : FB; END_VAR
fb(r := a);
END_PROGRAM
`),
    ).toEqual([
      "5: VAR_IN_OUT 'r' of type REF_TO ARRAY[0..1] OF INT cannot refer to a variable of type ARRAY[0..1] OF INT; pass a variable set with REF(...)",
    ]);
  });

  it("compares struct, enum, nested and reference array elements and alias storage", () => {
    expect(
      errorsOf(`TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
TYPE T : STRUCT a : INT; END_STRUCT END_TYPE
TYPE E : (EA, EB); END_TYPE
TYPE MI : INT; END_TYPE
TYPE S10 : STRING(10); END_TYPE
TYPE AA : ARRAY[0..2] OF S; END_TYPE
PROGRAM Main
VAR
  as2 : ARRAY[0..2] OF S; atArr : ARRAY[0..1] OF T; ae : ARRAY[0..2] OF E;
  an : ARRAY[0..2] OF ARRAY[0..1] OF INT; ar : ARRAY[0..2] OF REF_TO INT;
  aa : AA; ami : ARRAY[0..1] OF MI; as10 : ARRAY[0..1] OF S10;
  rs : REF_TO ARRAY[0..1] OF S; rt : REF_TO ARRAY[0..1] OF S;
  re : REF_TO ARRAY[0..1] OF E; rn : REF_TO ARRAY[0..1] OF ARRAY[0..1] OF INT;
  rr : REF_TO ARRAY[0..1] OF REF_TO INT; ri : REF_TO ARRAY[0..1] OF INT;
  rst : REF_TO ARRAY[0..1] OF STRING(10);
END_VAR
rs := REF(as2);
rs := REF(atArr);
re := REF(ae);
rn := REF(an);
rr := REF(ar);
rs := REF(aa);
ri := REF(ami);
rst := REF(as10);
END_PROGRAM
`),
    ).toEqual([
      "17: Cannot assign REF_TO ARRAY[0..2] OF S to REF_TO ARRAY[0..1] OF S: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "18: Cannot assign REF_TO ARRAY[0..1] OF T to REF_TO ARRAY[0..1] OF S: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "19: Cannot assign REF_TO ARRAY[0..2] OF E to REF_TO ARRAY[0..1] OF E: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "20: Cannot assign REF_TO ARRAY[0..2] OF ARRAY[0..1] OF INT to REF_TO ARRAY[0..1] OF ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "21: Cannot assign REF_TO ARRAY[0..2] OF REF_TO INT to REF_TO ARRAY[0..1] OF REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "22: Cannot assign REF_TO ARRAY[0..2] OF S to REF_TO ARRAY[0..1] OF S: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "23: Cannot assign REF_TO ARRAY[0..1] OF MI to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "24: Cannot assign REF_TO ARRAY[0..1] OF S10 to REF_TO ARRAY[0..1] OF STRING(10): a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("accepts canonical elementary and alias spellings of the same array storage", () => {
    expect(
      errorsOf(`TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
TYPE SA : S; END_TYPE
TYPE E : (EA, EB); END_TYPE
TYPE EA2 : E; END_TYPE
TYPE MI : INT; END_TYPE
TYPE MI2 : MI; END_TYPE
TYPE S10 : STRING(10); END_TYPE
TYPE S10B : S10; END_TYPE
TYPE AA : ARRAY[0..1] OF INT; END_TYPE
TYPE AB : ARRAY[0..1] OF AA; END_TYPE
PROGRAM Main
VAR
  a1 : ARRAY[0..1] OF TIME_OF_DAY; r1 : REF_TO ARRAY[0..1] OF TOD;
  a2 : ARRAY[0..1] OF SA; r2 : REF_TO ARRAY[0..1] OF S;
  a3 : ARRAY[0..1] OF EA2; r3 : REF_TO ARRAY[0..1] OF E;
  a4 : ARRAY[0..1] OF MI2; r4 : REF_TO ARRAY[0..1] OF MI;
  a5 : ARRAY[0..1] OF S10B; r5 : REF_TO ARRAY[0..1] OF S10;
  a6 : AB; r6 : REF_TO ARRAY[0..1] OF ARRAY[0..1] OF INT;
  a7 : ARRAY[0..1] OF STRING; r7 : REF_TO ARRAY[0..1] OF STRING(254);
END_VAR
r1 := REF(a1);
r2 := REF(a2);
r3 := REF(a3);
r4 := REF(a4);
r5 := REF(a5);
r6 := REF(a6);
r7 := REF(a7);
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("refuses non-array references assigned to a REF_TO ARRAY", () => {
    expect(
      errorsOf(`TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR arr : ARRAY[0..2] OF INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR r : REF_TO ARRAY[0..1] OF INT; END_VAR
r := REF(THIS^.arr);
r := REF(SUPER^.arr);
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  i : INT; s : S; p : POINTER TO INT; a : ARRAY[0..1] OF INT;
  pa : POINTER TO ARRAY[0..1] OF INT; r : REF_TO ARRAY[0..1] OF INT;
END_VAR
r := REF(i);
r := ADR(i);
r := REF(s);
r := REF(p);
r := pa;
a := a;
END_PROGRAM
`),
    ).toEqual([
      "15: Cannot assign REF_TO INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "16: Cannot assign REF_TO INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "17: Cannot assign REF_TO S to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "18: Cannot assign REF_TO POINTER TO INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "19: Cannot assign POINTER TO ARRAY[0..1] OF INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only hold a reference to its declared type",
      "7: Cannot assign REF_TO ARRAY[0..2] OF INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "8: Cannot assign REF_TO ARRAY[0..2] OF INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("refuses a REF_TO ARRAY variable as an argument, initializer or literal element", () => {
    expect(
      errorsOf(`FUNCTION F : INT
VAR_INPUT x : INT; END_VAR
F := x;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT x : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR ra : REF_TO ARRAY[0..1] OF INT; y : INT; fb : FB; END_VAR
y := F(ra);
fb(x := ra);
END_PROGRAM
`),
    ).toEqual([
      "10: Cannot assign REF_TO ARRAY[0..1] OF INT to INT: dereference the REF_TO ARRAY with ^ first",
      "11: Cannot assign REF_TO ARRAY[0..1] OF INT to INT: dereference the REF_TO ARRAY with ^ first",
    ]);
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
TYPE S : STRUCT x : INT := 1; END_STRUCT END_TYPE
VAR_GLOBAL rr : RA; gg : ARRAY[0..1] OF INT := rr; END_VAR
PROGRAM Main
VAR ra : RA; b : ARRAY[0..1] OF INT := ra; s : S := (x := ra); c : ARRAY[0..1] OF INT; END_VAR
c := [ra, 1];
END_PROGRAM
`),
    ).toEqual([
      "5: Cannot assign REF_TO ARRAY[0..1] OF INT to an ARRAY: dereference the REF_TO ARRAY with ^ first",
      "5: Cannot assign REF_TO ARRAY[0..1] OF INT to INT: dereference the REF_TO ARRAY with ^ first",
      "3: Cannot assign REF_TO ARRAY[0..1] OF INT to an ARRAY: dereference the REF_TO ARRAY with ^ first",
      "6: Cannot assign REF_TO ARRAY[0..1] OF INT to INT: dereference the REF_TO ARRAY with ^ first",
    ]);
  });

  it("refuses using a REF_TO ARRAY variable as a value without ^", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR ra : RA; x : INT; b : ARRAY[0..1] OF INT; END_VAR
x := ra;
b := ra;
END_PROGRAM
`),
    ).toEqual([
      "4: Cannot assign REF_TO ARRAY[0..1] OF INT to INT: dereference the REF_TO ARRAY with ^ first",
      "5: Cannot assign REF_TO ARRAY[0..1] OF INT to ARRAY[0..1] OF INT: write '^' after the pointer to take what it points to",
    ]);
  });

  it("validates a REF_TO ARRAY TYPE alias as an input or VAR_IN_OUT", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : INT
VAR_INPUT p : RA; END_VAR
F := p^[0];
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; b : ARRAY[0..2] OF INT; x : INT; END_VAR
x := F(a);
x := F(REF(b));
END_PROGRAM
`),
    ).toEqual([
      "8: Cannot pass an ARRAY to the REF_TO ARRAY[0..1] OF INT input 'p': a REF_TO takes REF(...), another reference or 0",
      "9: Cannot assign REF_TO ARRAY[0..2] OF INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK FB
VAR_IN_OUT r : RA; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main VAR a : ARRAY[0..1] OF INT; fb : FB; END_VAR
fb(r := a);
END_PROGRAM
`),
    ).toEqual([
      "6: VAR_IN_OUT 'r' of type RA cannot refer to a variable of type ARRAY[0..1] OF INT; pass a variable set with REF(...)",
    ]);
  });

  it("accepts arrays and literals of REF_TO ARRAY aliases", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
TYPE ARR : ARRAY[0..1] OF RA; END_TYPE
TYPE S : STRUCT arr : ARRAY[0..1] OF RA; END_STRUCT END_TYPE
PROGRAM Main
VAR ra : RA; arr : ARR; s : S; a : ARRAY[0..1] OF INT; END_VAR
ra := REF(a);
arr := [ra, ra];
arr[0] := ra;
s.arr := [ra, ra];
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("refuses reference-level aliases used as array elements", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR
  a1 : ARRAY[0..1] OF RA; a2 : ARRAY[0..1] OF ARRAY[0..1] OF INT;
  a3 : ARRAY[0..1] OF PA;
  r1 : REF_TO ARRAY[0..1] OF ARRAY[0..1] OF INT;
  r2 : REF_TO ARRAY[0..1] OF RA;
END_VAR
r1 := REF(a1);
r2 := REF(a2);
r1 := REF(a3);
END_PROGRAM
`),
    ).toEqual([
      "10: Cannot assign REF_TO ARRAY[0..1] OF RA to REF_TO ARRAY[0..1] OF ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "11: Cannot assign REF_TO ARRAY[0..1] OF ARRAY[0..1] OF INT to REF_TO ARRAY[0..1] OF RA: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "12: Cannot assign REF_TO ARRAY[0..1] OF PA to REF_TO ARRAY[0..1] OF ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("accepts elementary and string aliases under a reference element", () => {
    expect(
      errorsOf(`TYPE RI : INT; END_TYPE
TYPE LI : INT; END_TYPE
TYPE S10 : STRING(10); END_TYPE
PROGRAM Main
VAR
  a1 : ARRAY[0..1] OF REF_TO RI; r1 : REF_TO ARRAY[0..1] OF REF_TO INT;
  a2 : ARRAY[0..1] OF POINTER TO LI; r2 : REF_TO ARRAY[0..1] OF POINTER TO INT;
  a3 : ARRAY[0..1] OF REFERENCE TO RI; r3 : REF_TO ARRAY[0..1] OF REFERENCE TO INT;
  a4 : ARRAY[0..1] OF REF_TO S10; r4 : REF_TO ARRAY[0..1] OF REF_TO STRING(10);
  a5 : ARRAY[0..1] OF POINTER TO S10; r5 : REF_TO ARRAY[0..1] OF POINTER TO STRING(10);
END_VAR
r1 := REF(a1);
r2 := REF(a2);
r3 := REF(a3);
r4 := REF(a4);
r5 := REF(a5);
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("refuses a REF_TO ARRAY literal as a call argument", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : INT
VAR_INPUT x : ARRAY[0..1] OF INT; END_VAR
F := x[0];
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT x : ARRAY[0..1] OF INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR ra : RA; y : INT; fb : FB; END_VAR
y := F([ra, 1]);
fb(x := [ra, 1]);
END_PROGRAM
`),
    ).toEqual([
      "11: Cannot assign REF_TO ARRAY[0..1] OF INT to INT: dereference the REF_TO ARRAY with ^ first",
      "12: Cannot assign REF_TO ARRAY[0..1] OF INT to INT: dereference the REF_TO ARRAY with ^ first",
    ]);
  });

  it("refuses a REF_TO ARRAY variable passed to a REF_TO scalar input", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : INT
VAR_INPUT p : REF_TO INT; END_VAR
F := p^;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT p : REF_TO INT; END_VAR
METHOD M : INT
VAR_INPUT q : REF_TO INT; END_VAR
M := q^;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2
VAR_IN_OUT p : REF_TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR ra : RA; y : INT; fb : FB; fb2 : FB2; END_VAR
y := F(ra);
fb(p := ra);
y := fb.M(ra);
fb2(p := ra);
END_PROGRAM
`),
    ).toEqual([
      "18: Cannot assign REF_TO ARRAY[0..1] OF INT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "19: Cannot assign REF_TO ARRAY[0..1] OF INT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "20: Cannot assign REF_TO ARRAY[0..1] OF INT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "21: Cannot assign REF_TO ARRAY[0..1] OF INT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("reports one diagnostic for a REF_TO ARRAY variable at a REFERENCE TO input", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : INT
VAR_INPUT p : REFERENCE TO INT; END_VAR
F := p;
END_FUNCTION
PROGRAM Main
VAR ra : RA; y : INT; END_VAR
y := F(ra);
END_PROGRAM
`),
    ).toEqual([
      "8: REFERENCE TO INT cannot refer to a REF_TO ARRAY[0..1] OF INT variable",
    ]);
  });

  it("accepts nested array literals of a REF_TO ARRAY alias", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
TYPE ARR : ARRAY[0..1] OF ARRAY[0..1] OF RA; END_TYPE
PROGRAM Main
VAR ra : RA; arr : ARR; a : ARRAY[0..1] OF INT; END_VAR
ra := REF(a);
arr := [[ra, ra], [ra, ra]];
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("validates library and SUPER method REF_TO inputs", () => {
    const methodLib = archive(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK LFB
METHOD M : INT
VAR_INPUT p : REF_TO INT; END_VAR
M := p^;
END_METHOD
END_FUNCTION_BLOCK`);
    expect(
      errorsOf(
        `PROGRAM Main
VAR ra : RA; fb : LFB; y : INT; END_VAR
y := fb.M(ra);
END_PROGRAM
`,
        { libraries: [methodLib] },
      ),
    ).toEqual([
      "3: Cannot assign REF_TO ARRAY[0..1] OF INT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
    expect(
      errorsOf(
        `TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK B
METHOD M : INT
VAR_INPUT p : REF_TO INT; END_VAR
M := p^;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR ra : RA; y : INT; END_VAR
y := SUPER^.M(ra);
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); END_PROGRAM
`,
        { features: ["+self_caret"] },
      ),
    ).toEqual([
      "10: Cannot assign REF_TO ARRAY[0..1] OF INT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("refuses array literal arguments to REF_TO inputs", () => {
    expect(
      errorsOf(`FUNCTION F : INT
VAR_INPUT p : REF_TO ARRAY[0..1] OF INT; END_VAR
F := 0;
END_FUNCTION
PROGRAM Main
VAR y : INT; END_VAR
y := F([1, 2]);
END_PROGRAM
`),
    ).toEqual([
      "7: Cannot assign an ARRAY to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
    expect(
      errorsOf(`FUNCTION F : INT
VAR_INPUT p : REF_TO INT; END_VAR
F := 0;
END_FUNCTION
PROGRAM Main
VAR y : INT; END_VAR
y := F([1, 2]);
END_PROGRAM
`),
    ).toEqual([
      "7: Cannot assign an ARRAY to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("reports one diagnostic at a REFERENCE TO ARRAY input", () => {
    expect(
      errorsOf(`FUNCTION F : INT
VAR_INPUT p : REFERENCE TO ARRAY[0..1] OF INT; END_VAR
F := p[0];
END_FUNCTION
PROGRAM Main
VAR ra : REF_TO ARRAY[0..1] OF INT; y : INT; END_VAR
y := F(ra);
END_PROGRAM
`),
    ).toEqual([
      "7: REFERENCE TO ARRAY[0..1] OF INT cannot refer to a REF_TO ARRAY OF INT variable",
    ]);
  });

  it("refuses non-reference literals for REF_TO ARRAY alias elements", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
TYPE ARR : ARRAY[0..1] OF RA; END_TYPE
PROGRAM Main
VAR arr : ARR; END_VAR
arr := [1, 1];
END_PROGRAM
`),
    ).toEqual([
      "5: An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
  });

  it("refuses non-reference variables and constants for REF_TO array elements", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
TYPE ARR : ARRAY[0..1] OF RA; END_TYPE
PROGRAM Main
VAR x : INT; arr : ARR; END_VAR
arr := [x, x];
END_PROGRAM
`),
    ).toEqual([
      "5: An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
TYPE ARR : ARRAY[0..1] OF RA; END_TYPE
VAR_GLOBAL CONSTANT N : INT := 1; END_VAR
PROGRAM Main
VAR arr : ARR; END_VAR
arr := [N, N];
END_PROGRAM
`),
    ).toEqual([
      "6: An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
TYPE ARR : ARRAY[0..1] OF RA; END_TYPE
PROGRAM Main
VAR x : INT; arr : ARR := [x, x]; END_VAR
END_PROGRAM
`),
    ).toEqual([
      "4: An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
      "4: An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
  });

  it("accepts pointer array literals and refuses a REF_TO value in one", () => {
    expect(
      errorsOf(`PROGRAM Main
VAR x : INT; p1, p2 : POINTER TO INT; arr : ARRAY[0..1] OF POINTER TO INT; END_VAR
p1 := ADR(x);
p2 := ADR(x);
arr := [p1, p2];
END_PROGRAM
`),
    ).toEqual([]);
    expect(
      errorsOf(`PROGRAM Main
VAR x : INT; r1 : REF_TO INT; arr : ARRAY[0..1] OF POINTER TO INT; END_VAR
x := 1;
r1 := REF(x);
arr := [r1, r1];
END_PROGRAM
`),
    ).toEqual([
      "5: Cannot assign REF_TO INT to POINTER TO INT: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ]);
    expect(
      errorsOf(`PROGRAM Main
VAR x : INT; arr : ARRAY[0..1] OF POINTER TO INT; END_VAR
arr := [5, 5];
arr := [x, x];
END_PROGRAM
`),
    ).toEqual([
      "3: An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0",
      "4: An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0",
    ]);
    expect(
      errorsOf(`PROGRAM Main
VAR x : INT; r1 : REF_TO INT; arr : ARRAY[0..1] OF POINTER TO INT := [r1, r1]; END_VAR
END_PROGRAM
`),
    ).toEqual([
      "2: Cannot assign REF_TO INT to POINTER TO INT: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
      "2: Cannot assign REF_TO INT to POINTER TO INT: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ]);
    expect(
      errorsOf(`PROGRAM Main
VAR x : INT; arr : ARRAY[0..1] OF POINTER TO INT; p : POINTER TO INT; END_VAR
p := -1;
p := x + 1;
p := INT_TO_DINT(x);
arr := [-1, -1];
arr := [x + 1, x + 1];
arr := [INT_TO_DINT(x), INT_TO_DINT(x)];
END_PROGRAM
`),
    ).toEqual(
      Array.from(
        { length: 6 },
        (_, i) =>
          `${i + 3}: An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0`,
      ),
    );
    expect(
      errorsOf(`PROGRAM Main
VAR x : INT(0..10); p : POINTER TO INT; arr : ARRAY[0..1] OF POINTER TO INT; END_VAR
p := x;
arr := [x, x];
END_PROGRAM
`),
    ).toEqual([
      "3: An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0",
      "4: An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0",
    ]);
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; p, q : PA; arr : ARRAY[0..1] OF PA; END_VAR
p := ADR(a);
q := p;
arr := [p, p];
END_PROGRAM
`),
    ).toEqual([]);
  });

  it("refuses a non-reference function result as a REF_TO array element", () => {
    expect(
      errorsOf(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
TYPE ARR : ARRAY[0..1] OF RA; END_TYPE
FUNCTION F : INT F := 1; END_FUNCTION
PROGRAM Main VAR arr : ARR; END_VAR
arr := [F(), F()];
END_PROGRAM
`),
    ).toEqual([
      "5: Cannot assign INT to REF_TO ARRAY[0..1] OF INT: a REF_TO takes REF(...), another reference or 0",
    ]);
  });

  it("refuses REF and REFERENCE TO array values into pointer-to-array targets", () => {
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; p : PA; END_VAR
p := REF(a);
END_PROGRAM
`),
    ).toEqual([
      "4: Cannot assign REF_TO ARRAY[0..1] OF INT to POINTER TO ARRAY[0..1] OF INT: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ]);
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; p : PA := REF(a); END_VAR
END_PROGRAM
`),
    ).toEqual([
      "3: POINTER TO initializers are not supported; assign 'p' in the body instead",
    ]);
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
TYPE REFPA : REFERENCE TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; x : REFPA; p : PA; END_VAR
x := a;
p := x;
END_PROGRAM
`),
    ).toEqual([
      "6: Cannot assign REFERENCE TO ARRAY[0..1] OF INT to POINTER TO ARRAY[0..1] OF INT: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ]);
  });

  it("refuses global pointer-to-array initializers that are not addresses", () => {
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
VAR_GLOBAL a : ARRAY[0..1] OF INT; p : PA := REF(a); q : PA := 5; END_VAR
PROGRAM Main END_PROGRAM
`),
    ).toEqual([
      "2: POINTER TO initializers are not supported; assign 'p' in the body instead",
      "2: POINTER TO initializers are not supported; assign 'q' in the body instead",
    ]);
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
VAR_GLOBAL a : ARRAY[0..1] OF INT; p : PA := ADR(a); q : PA := 0; END_VAR
PROGRAM Main END_PROGRAM
`),
    ).toEqual([]);
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
VAR_GLOBAL x : INT; p : PA := x + 1; q : PA := -1; r : PA := INT_TO_DINT(x); s : POINTER TO INT := x + 1; END_VAR
PROGRAM Main END_PROGRAM
`),
    ).toEqual([
      "2: POINTER TO initializers are not supported; assign 'p' in the body instead",
      "2: POINTER TO initializers are not supported; assign 'q' in the body instead",
      "2: POINTER TO initializers are not supported; assign 'r' in the body instead",
      "2: POINTER TO initializers are not supported; assign 's' in the body instead",
    ]);
  });

  it("classifies global pointer initializers from function and method returns", () => {
    expect(
      errorsOf(`FUNCTION FRT : REF_TO INT
VAR x : INT; END_VAR
FRT := REF(x);
END_FUNCTION
VAR_GLOBAL p : POINTER TO INT := FRT(); END_VAR
PROGRAM Main END_PROGRAM
`),
    ).toEqual([
      "5: POINTER TO initializers are not supported; assign 'p' in the body instead",
    ]);
    expect(
      errorsOf(`FUNCTION_BLOCK FB
METHOD M : REF_TO INT
VAR x : INT; END_VAR
M := REF(x);
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL f : FB; p : POINTER TO INT := f.M(); END_VAR
PROGRAM Main END_PROGRAM
`),
    ).toEqual([
      "7: POINTER TO initializers are not supported; assign 'p' in the body instead",
    ]);
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION FPA : PA
VAR a : ARRAY[0..1] OF INT; END_VAR
FPA := ADR(a);
END_FUNCTION
VAR_GLOBAL p : PA := FPA(); END_VAR
PROGRAM Main END_PROGRAM
`),
    ).toEqual([]);
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK FB
METHOD M : PA
VAR a : ARRAY[0..1] OF INT; END_VAR
M := ADR(a);
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL f : FB; p : PA := f.M(); END_VAR
PROGRAM Main END_PROGRAM
`),
    ).toEqual([]);
    expect(
      errorsOf(`FUNCTION_BLOCK FB
METHOD M : REF_TO INT
VAR x : INT; END_VAR
M := REF(x);
END_METHOD
END_FUNCTION_BLOCK
TYPE Holder : STRUCT f : FB; END_STRUCT END_TYPE
VAR_GLOBAL st : Holder; p : POINTER TO INT := st.f.M(); END_VAR
PROGRAM Main END_PROGRAM
`),
    ).toEqual([
      "8: POINTER TO initializers are not supported; assign 'p' in the body instead",
    ]);
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK FB
METHOD M : PA
VAR a : ARRAY[0..1] OF INT; END_VAR
M := ADR(a);
END_METHOD
END_FUNCTION_BLOCK
TYPE Holder : STRUCT f : FB; END_STRUCT END_TYPE
VAR_GLOBAL st : Holder; p : PA := st.f.M(); END_VAR
PROGRAM Main END_PROGRAM
`),
    ).toEqual([]);
  });

  it("reports one diagnostic for a REF_TO ARRAY variable at a POINTER TO array input", () => {
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : INT
VAR_INPUT p : PA; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; r : RA; END_VAR
r := REF(a);
F(r);
END_PROGRAM
`),
    ).toEqual([
      "10: Cannot pass REF_TO ARRAY[0..1] OF INT to the POINTER TO input 'p': a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ]);
    expect(
      errorsOf(`TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; r : RA; p : PA := r; END_VAR
r := REF(a);
END_PROGRAM
`),
    ).toEqual([
      "4: POINTER TO initializers are not supported; assign 'p' in the body instead",
    ]);
  });

  it("refuses a misplaced REF_TO ARRAY as a result or an array element", () => {
    expect(
      errorsOf(`FUNCTION F : REF_TO ARRAY[0..1] OF INT
VAR a : ARRAY[0..1] OF INT; END_VAR
F := REF(a);
END_FUNCTION
PROGRAM Main VAR p : REF_TO ARRAY[0..1] OF INT; END_VAR p := F(); END_PROGRAM
`),
    ).toEqual([
      "1: REF_TO ARRAY can only be declared as a variable, an input, a STRUCT member or a TYPE, not as a result or an array element in FUNCTION 'F' return type",
    ]);
    expect(
      errorsOf(`TYPE AA : ARRAY[0..1] OF REF_TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main VAR a : AA; END_VAR END_PROGRAM
`),
    ).toEqual([
      "1: REF_TO ARRAY can only be declared as a variable, an input, a STRUCT member or a TYPE, not as a result or an array element in ARRAY type 'AA'",
    ]);
  });
});

describe("S21 item 130: an element of a library's ARRAY OF REF_TO alias", () => {
  const lib = archive(`TYPE RFARR : ARRAY[0..1] OF REF_TO INT; END_TYPE
VAR_GLOBAL glrx : RFARR; END_VAR
TYPE LC : CHAR; END_TYPE
TYPE RFLC : ARRAY[0..1] OF REF_TO LC; END_TYPE
VAR_GLOBAL glrc : RFLC; END_VAR
TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
TYPE RRS : ARRAY[0..1] OF REFERENCE TO S; END_TYPE
VAR_GLOBAL grrs : RRS; END_VAR
TYPE LI : INT; END_TYPE
TYPE PRS : ARRAY[0..1] OF POINTER TO LI; END_TYPE
VAR_GLOBAL gprs : PRS; END_VAR
TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE`);

  it("stores and reads the element as a REF_TO INT, as it does locally", () => {
    const source = `PROGRAM Main
VAR p : REF_TO INT; x : INT; END_VAR
x := 1;
glrx[0] := REF(x);
p := glrx[0];
p^ := 2;
END_PROGRAM
`;
    expect(errorsOf(source, { libraries: [lib] })).toEqual([]);
  });

  it("type-checks the element against its REF_TO INT type", () => {
    const source = `PROGRAM Main
VAR p : REF_TO DINT; END_VAR
p := glrx[0];
END_PROGRAM
`;
    expect(errorsOf(source, { libraries: [lib] })).toEqual([
      "3: Cannot assign REF_TO INT to REF_TO DINT: a REF_TO can only hold a reference to its declared type",
    ]);
  });

  it("describes REF_TO, REFERENCE TO and POINTER TO elements of library array aliases", () => {
    const source = `PROGRAM Main
VAR c : LC; sc : S; li : LI; pc : REF_TO REF_TO LC; ps : REF_TO S; pp : REF_TO POINTER TO LI; END_VAR
c := 'A';
glrc[0] := REF(c);
pc := REF(glrc[0]);
grrs[0] REF= sc;
ps := REF(grrs[0]);
gprs[0] := ADR(li);
pp := REF(gprs[0]);
END_PROGRAM
`;
    expect(errorsOf(source, { libraries: [lib] })).toEqual([]);
  });

  it("describes a library REF_TO ARRAY alias and checks its array shape", () => {
    const source = `PROGRAM Main
VAR a : ARRAY[0..1] OF INT; ra : RA; x : INT; END_VAR
ra := REF(a);
ra^[0] := 3;
x := ra^[0];
END_PROGRAM
`;
    expect(errorsOf(source, { libraries: [lib] })).toEqual([]);
    expect(
      errorsOf(
        `PROGRAM Main
VAR b : ARRAY[0..2] OF INT; ra : RA; END_VAR
ra := REF(b);
END_PROGRAM
`,
        { libraries: [lib] },
      ),
    ).toEqual([
      "3: Cannot assign REF_TO ARRAY[0..2] OF INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("accepts a library function returning a REF_TO ARRAY alias", () => {
    const fnLib = archive(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : RA
VAR a : ARRAY[0..1] OF INT; END_VAR
a[0] := 7;
F := REF(a);
END_FUNCTION`);
    expect(
      errorsOf(
        `PROGRAM Main
VAR p : RA; x : INT; END_VAR
p := F();
x := p^[0];
END_PROGRAM
`,
        { libraries: [fnLib] },
      ),
    ).toEqual([]);
  });

  it("validates a library REF_TO ARRAY alias input", () => {
    const inLib = archive(`TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION LF : INT
VAR_INPUT p : RA; END_VAR
LF := p^[0];
END_FUNCTION
FUNCTION_BLOCK LFB
VAR_INPUT p : RA; END_VAR
END_FUNCTION_BLOCK`);
    expect(
      errorsOf(
        `PROGRAM Main
VAR a : ARRAY[0..1] OF INT; b : ARRAY[0..2] OF INT; fb : LFB; x : INT; END_VAR
x := LF(a);
x := LF(REF(b));
fb(p := a);
fb(p := REF(b));
END_PROGRAM
`,
        { libraries: [inLib] },
      ),
    ).toEqual([
      "3: Cannot pass an ARRAY to the REF_TO ARRAY[0..1] OF INT input 'p': a REF_TO takes REF(...), another reference or 0",
      "4: Argument 'p' of 'LF' expects REF_TO ARRAY[0..1] OF INT, got REF_TO ARRAY[0..2] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "5: Cannot pass an ARRAY to the REF_TO ARRAY[0..1] OF INT input 'p': a REF_TO takes REF(...), another reference or 0",
      "6: Cannot assign REF_TO ARRAY[0..2] OF INT to REF_TO ARRAY[0..1] OF INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });
});
