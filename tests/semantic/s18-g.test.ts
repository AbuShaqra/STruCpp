// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch G: a comparison-width constant in the function forms, a subrange
 * operand, REF of a global REFERENCE TO, a pointer narrowing warning, the FB
 * init pointer-read wording, and library parameter/STRUCT spellings.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

const G1 = `PROGRAM MAIN
VAR
  b1, b2, b3, b4, b5, b6, b7 : BOOL;
  lw : LWORD := 16#10000000000;
  li : LINT := 1099511627776;
END_VAR
b1 := EQ(SHL(1, 40), lw);
b2 := GT(SHL(1, 40), li - 1);
b3 := EQ(MAX(SHL(1, 40), li), li);
b4 := EQ(MIN(SHL(1, 40) + 1, li), li);
b5 := EQ(LIMIT(0, SHL(1, 40), li + 1), li);
b6 := EQ(SEL(TRUE, li, SHL(1, 40)), li);
b7 := EQ(MUX(0, li, SHL(1, 40)), li);
END_PROGRAM`;

describe("G1/G2: comparison width in operator and function forms", () => {
  it.each(MODES)("adds no diagnostic (%s)", (_m, options) => {
    const operator = compile(
      `PROGRAM MAIN
VAR b1, b2 : BOOL; lw : LWORD := 16#10000000000; li : LINT := 1099511627776; END_VAR
b1 := SHL(1, 40) = lw;
b2 := SHL(1, 40) > li - 1;
END_PROGRAM`,
      options,
    );
    expect(operator.errors).toEqual([]);
    expect(compile(G1, options).errors).toEqual([]);
    expect(
      compile(
        `TYPE S : DINT(0..2000000); END_TYPE
PROGRAM MAIN
VAR s : S := 1048576; b : BOOL; END_VAR
b := ROL(1, 20) = s;
END_PROGRAM`,
        options,
      ).errors,
    ).toEqual([]);
  });

  it("shifts a compared constant in the wider operand's width", () => {
    const cpp = compile(G1).cppCode;
    expect(cpp).toContain("SHL(static_cast<LWORD_t>(1), 40)");
  });

  it("widens an untyped selection nested in a comparison", () => {
    const cpp = compile(
      `PROGRAM MAIN
VAR b : BOOL; li : LINT := 1099511627776; END_VAR
b := EQ(MAX(SHL(1, 40), 1), li);
END_PROGRAM`,
    ).cppCode;
    expect(cpp).toContain("MAX(SHL(static_cast<LWORD_t>(1), 40)");
  });
});

describe("G3: REF of a global REFERENCE TO", () => {
  it.each(MODES)("is accepted (%s)", (_m, options) => {
    const r = compile(
      `VAR_GLOBAL
  i : INT;
  r : REFERENCE TO INT;
END_VAR
PROGRAM MAIN
VAR p : REF_TO INT; out : INT; END_VAR
r REF= i;
p := REF(r);
out := 0;
END_PROGRAM`,
      { ...options, features: ["+ref_assign", "+reference_to"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("strucpp::REF(strucpp::iec_ref(");
  });

  it("takes the referent of an alias of REFERENCE TO", () => {
    const r = compile(
      `TYPE MR : REFERENCE TO INT; END_TYPE
VAR_GLOBAL
  gi : INT;
  r : MR;
END_VAR
PROGRAM MAIN
VAR p : REF_TO INT; q : POINTER TO INT; END_VAR
p := REF(r);
q := ADR(r);
END_PROGRAM`,
      { features: ["+ref_assign", "+reference_to"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("strucpp::REF(strucpp::iec_ref(");
    expect(r.cppCode).toContain("= strucpp::iec_ref_address(");
  });

  it("takes the referent of a local alias of REFERENCE TO", () => {
    const r = compile(
      `TYPE MR : REFERENCE TO INT; END_TYPE
PROGRAM MAIN
VAR gi : INT; r : MR; p : REF_TO INT; END_VAR
r REF= gi;
p := REF(r);
END_PROGRAM`,
      { features: ["+ref_assign", "+reference_to"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("strucpp::REF(strucpp::iec_ref(");
  });

  it("keeps a REF_TO alias's level in REF(), as the inline spelling does", () => {
    const src = (target: string): string => `TYPE PR : REF_TO INT; END_TYPE
PROGRAM MAIN
VAR i : INT; r : PR; p : ${target}; END_VAR
r := REF(i);
p := REF(r);
END_PROGRAM`;
    expect(
      compile(src("REF_TO REF_TO INT"), {
        features: ["+ref_assign", "+reference_to"],
      }).errors,
    ).toEqual([]);
    expect(
      compile(src("REF_TO INT"), {
        features: ["+ref_assign", "+reference_to"],
      }).errors.map((e) => e.message),
    ).toEqual([
      "Cannot assign REF_TO REF_TO INT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("is transparent in REF= and a REFERENCE TO input", () => {
    const r = compile(
      `TYPE MR : REFERENCE TO INT; END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT x : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR i : INT; r, r2 : MR; fb : FB; END_VAR
r REF= i;
r REF= r2;
fb(x := r);
END_PROGRAM`,
      { features: ["+ref_assign", "+reference_to"] },
    );
    expect(r.errors).toEqual([]);
  });

  it("keeps a STRING length through an alias of REFERENCE TO", () => {
    const r = compile(
      `TYPE MS : REFERENCE TO STRING(20); END_TYPE
PROGRAM MAIN
VAR a : STRING(20); r, r2 : MS; p20 : REF_TO STRING(20); p : REF_TO STRING; END_VAR
r REF= a;
r2 REF= a;
r REF= r2;
p20 := REF(r);
p := REF(r);
END_PROGRAM`,
      { features: ["+ref_assign", "+reference_to"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign REF_TO STRING(20) to REF_TO STRING: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("refuses an aliased REFERENCE TO stored into a REF_TO", () => {
    const r = compile(
      `TYPE MR : REFERENCE TO INT; END_TYPE
VAR_GLOBAL gi : INT; r : MR; END_VAR
PROGRAM MAIN
VAR p : REF_TO INT; END_VAR
p := r;
END_PROGRAM`,
      { features: ["+ref_assign", "+reference_to"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
  });

  it("refuses REF of an aliased REFERENCE TO as another target", () => {
    const r = compile(
      `TYPE MR : REFERENCE TO INT; END_TYPE
VAR_GLOBAL gi : INT; r : MR; END_VAR
PROGRAM MAIN
VAR p : REF_TO DINT; END_VAR
p := REF(r);
END_PROGRAM`,
      { features: ["+ref_assign", "+reference_to"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign REF_TO INT to REF_TO DINT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });
});

describe("G4: a REAL through a dereferenced pointer into DINT", () => {
  it("warns the same as the plain member", () => {
    const src = (
      access: string,
    ): string => `TYPE S : STRUCT di : DINT; r : REAL; END_STRUCT END_TYPE
PROGRAM MAIN
VAR s : S; ps : POINTER TO S; x : DINT; END_VAR
ps := ADR(s);
x := ${access};
END_PROGRAM`;
    expect(compile(src("s.di + s.r")).warnings.map((w) => w.message)).toEqual([
      "Implicit narrowing conversion from REAL to DINT",
    ]);
    expect(
      compile(src("ps^.di + ps^.r")).warnings.map((w) => w.message),
    ).toEqual(["Implicit narrowing conversion from REAL to DINT"]);
  });

  it("warns for a pointer member and for an alias pointee", () => {
    const warnings = (body: string): string[] =>
      compile(
        `TYPE S : STRUCT di : DINT; r : REAL; END_STRUCT END_TYPE
TYPE H : STRUCT ps : POINTER TO S; END_STRUCT END_TYPE
TYPE SA : S; END_TYPE
PROGRAM MAIN
VAR h : H; s : S; p : POINTER TO SA; x : DINT; END_VAR
h.ps := ADR(s);
p := ADR(s);
x := ${body};
END_PROGRAM`,
      ).warnings.map((w) => w.message);
    expect(warnings("h.ps^.di + h.ps^.r")).toEqual([
      "Implicit narrowing conversion from REAL to DINT",
    ]);
    expect(warnings("p^.di + p^.r")).toEqual([
      "Implicit narrowing conversion from REAL to DINT",
    ]);
  });
});

describe("G5: an FB_init read through a pointer", () => {
  it("says it may read through a pointer, before the later store", () => {
    const r = compile(
      `FUNCTION_BLOCK Reader
VAR p : POINTER TO INT; n : INT; END_VAR
VAR_EXTERNAL
  arr : ARRAY[0..1] OF INT;
END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
p := ADR(arr[0]);
n := p^;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Writer
VAR_EXTERNAL
  arr : ARRAY[0..1] OF INT;
END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
arr[0] := 5;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM P
VAR rd : Reader; w : Writer; END_VAR
END_PROGRAM
VAR_GLOBAL
  arr : ARRAY[0..1] OF INT;
END_VAR`,
      { features: ["+fb_init"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "The FB_init of 'P.rd' may read 'arr' through a pointer or reference (or a type it cannot resolve) before the FB_init of 'P.w', declared after it, stores into it: the read may be stale",
    ]);
  });
});

describe("G6/G8: library spellings and a renamed library field", () => {
  const lib = compileStlib(
    [
      {
        fileName: "g.st",
        source: `TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
TYPE T : STRUCT b : INT; END_STRUCT END_TYPE
FUNCTION F : INT
VAR_INPUT
  p : S;
END_VAR
F := 1;
END_FUNCTION
TYPE S3 : STRUCT x : INT; END_STRUCT END_TYPE
TYPE ST : STRUCT
  a : S3;
  s3 : STRING(3);
END_STRUCT END_TYPE`,
      },
    ],
    {
      name: "glib",
      version: "1.0.0",
      namespace: "glib",
      features: ["+struct_extends"],
    },
  );

  it("keeps the declared spelling of FUNCTION, FB and METHOD parameters", () => {
    const l = compileStlib(
      [
        {
          fileName: "m.st",
          source: `FUNCTION_BLOCK FB
VAR_INPUT inp : INT; END_VAR
METHOD M : INT
VAR_IN_OUT io : INT; END_VAR
M := io;
END_METHOD
END_FUNCTION_BLOCK`,
        },
      ],
      { name: "m", version: "1.0.0", namespace: "m" },
    );
    expect(l.errors).toEqual([]);
    const fb = l.archive.manifest.functionBlocks[0]!;
    expect(fb.inputs[0]!.name).toBe("inp");
    expect(fb.methods![0]!.parameters[0]!.name).toBe("io");
  });

  it("names a library parameter as the archive spells it", () => {
    expect(lib.archive.manifest.functions[0]!.parameters[0]!.name).toBe("p");
    const r = compile(
      `PROGRAM P
VAR t : T; r : INT; END_VAR
r := F(t);
END_PROGRAM`,
      { libraries: [lib.archive] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign T to parameter 'p' of type S",
    ]);
  });

  it("extends a library STRUCT with a renamed field", () => {
    const r = compile(
      `TYPE B EXTENDS ST : STRUCT b : INT; END_STRUCT END_TYPE
PROGRAM MAIN
VAR x : B; out : INT; END_VAR
x.b := 1; x.s3 := 'abc'; out := x.b;
END_PROGRAM`,
      { libraries: [lib.archive], features: ["+struct_extends"] },
    );
    expect(r.errors).toEqual([]);
  });
});
