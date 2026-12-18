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

const archive = (source: string): StlibArchive => {
  const r = compileStlib([{ source, fileName: "lib.st" }], {
    name: "L130",
    version: "1.0.0",
    namespace: "L130",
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
    expect(r.cppCode).toContain("P = REF(B::X);");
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
});

describe("S21 item 130: an element of a library's ARRAY OF REF_TO alias", () => {
  const lib = archive(`TYPE RFARR : ARRAY[0..1] OF REF_TO INT; END_TYPE
VAR_GLOBAL glrx : RFARR; END_VAR`);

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
});
