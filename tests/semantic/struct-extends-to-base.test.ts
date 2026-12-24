// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * A derived STRUCT stored or passed where its base STRUCT is expected is
 * copied member-wise into the base type; base-to-derived and unrelated
 * STRUCTs stay refused, directly and through aliases, source or library.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

type Options = Parameters<typeof compile>[1];

const MODES: Array<[string, Options]> = [
  ["default", { features: ["+struct_extends"] }],
  ["iec-3", { dialect: "iec-3", features: ["+struct_extends"] }],
  ["strict", { strict: true, features: ["+struct_extends"] }],
];

const TYPES = `TYPE
  ST_A : STRUCT a1 : INT := 7; a2 : BOOL; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b1 : INT := 3; END_STRUCT;
  ST_C EXTENDS ST_B : STRUCT c1 : INT := 5; END_STRUCT;
END_TYPE
FUNCTION F_IN : INT VAR_INPUT x : ST_A; END_VAR F_IN := x.a1; END_FUNCTION
FUNCTION F_B : INT VAR_INPUT x : ST_B; END_VAR F_B := x.b1; END_FUNCTION
FUNCTION F_IO : INT VAR_IN_OUT x : ST_A; END_VAR F_IO := x.a1; END_FUNCTION
FUNCTION_BLOCK FB_U
VAR_INPUT x : ST_A; END_VAR
METHOD PUBLIC M : INT VAR_INPUT y : ST_A; END_VAR M := y.a1; END_METHOD
END_FUNCTION_BLOCK
`;

function errorsOf(source: string, options: Options): string[] {
  return compile(source, {
    headerFileName: "generated.hpp",
    ...options,
  }).errors.map((e) => e.message);
}

describe("a derived STRUCT is copied into its base STRUCT", () => {
  for (const [label, options] of MODES) {
    it(`accepts assignment and passing to base inputs and in-outs (${label})`, () => {
      const r = compile(
        `${TYPES}PROGRAM Main
VAR a : ST_A; b : ST_B; bb : ST_B; c : ST_C; i : INT; fb : FB_U; END_VAR
a := b;
a := c;
bb := c;
i := F_IN(x := b);
i := F_IO(x := b);
i := F_IN(c);
fb(x := b);
i := fb.M(y := c);
END_PROGRAM
`,
        { headerFileName: "generated.hpp", ...options },
      );
      expect(
        r.errors.map((e) => e.message),
        label,
      ).toEqual([]);
      expect(
        r.warnings.map((e) => e.message),
        label,
      ).toEqual([]);
      expect(r.cppCode).toMatch(/\.A1 = __sbc_src\d+\.A1/);
      expect(r.cppCode).toMatch(/\.B1 = __sbc_src\d+\.B1/);
    });

    it(`accepts initializers, array literals, struct fields and FB init arguments (${label})`, () => {
      const r = compile(
        `TYPE
  ST_A : STRUCT a1 : INT; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b1 : INT; END_STRUCT;
  ST_S : STRUCT x : ST_A; END_STRUCT;
END_TYPE
FUNCTION_BLOCK FB_U VAR_INPUT x : ST_A; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR b : ST_B; a : ST_A := b; arr : ARRAY[0..0] OF ST_A := [b];
    s : ST_S := (x := b); fb : FB_U := (x := b); END_VAR
END_PROGRAM
`,
        { headerFileName: "generated.hpp", ...options },
      );
      expect(
        r.errors.map((e) => e.message),
        label,
      ).toEqual([]);
      expect(r.cppCode).toMatch(/__sbc_src\d+/);
    });

    it(`keeps base-to-derived and unrelated STRUCTs refused (${label})`, () => {
      const relation =
        "a structured variable is assignment-compatible only with the same type (ST_B EXTENDS ST_A)";
      expect(
        errorsOf(
          `${TYPES}PROGRAM Main
VAR a : ST_A; b : ST_B; i : INT; END_VAR
b := a;
i := F_B(x := a);
END_PROGRAM
`,
          options,
        ),
        label,
      ).toEqual([
        `Cannot assign ST_A to ST_B: ${relation}`,
        `Cannot assign ST_A to parameter 'x' of type ST_B: ${relation}`,
      ]);
    });
  }

  it("refuses base-to-derived and unrelated STRUCT initializers and arguments", () => {
    const relation =
      "a structured variable is assignment-compatible only with the same type (ST_B EXTENDS ST_A)";
    const r = compile(
      `${TYPES}TYPE ST_X : STRUCT a1 : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR a : ST_A; b : ST_B; x : ST_X; END_VAR
b := a;
x := b;
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+struct_extends"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      `Cannot assign ST_A to ST_B: ${relation}`,
      "Cannot assign ST_B to ST_X",
    ]);
    const init = compile(
      `${TYPES}PROGRAM Main
VAR a : ST_A; b : ST_B := a; END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+struct_extends"] },
    );
    expect(init.errors.map((e) => e.message)).toEqual([
      `Cannot assign ST_A to ST_B: ${relation}`,
    ]);
  });

  it("copies aliases of a derived STRUCT and refuses the reverse", () => {
    const r = compile(
      `TYPE
  ST_A : STRUCT a : INT; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT; END_STRUCT;
  AB : ST_A;
  AD : ST_B;
END_TYPE
FUNCTION F : INT VAR_INPUT p : AB; END_VAR F := p.a; END_FUNCTION
PROGRAM Main
VAR ab : AB; ad : AD; x : INT; END_VAR
ab := ad;
x := F(ad);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+struct_extends"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const reverse = compile(
      `TYPE
  ST_A : STRUCT a : INT; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT; END_STRUCT;
  AB : ST_A;
  AD : ST_B;
END_TYPE
PROGRAM Main VAR ab : AB; ad : AD; END_VAR ad := ab; END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+struct_extends"] },
    );
    expect(reverse.errors.map((e) => e.message)).toEqual([
      "Cannot assign AB to AD: a structured variable is assignment-compatible only with the same type (ST_B EXTENDS ST_A)",
    ]);
  });

  it("copies derived outputs into base capture targets and SUPER^ arguments", () => {
    const r = compile(
      `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
  ST_S : STRUCT f : ST_A; END_STRUCT;
END_TYPE
FUNCTION_BLOCK FB_O
VAR_OUTPUT o : ST_B; END_VAR
ACTION ActCopy o.a := 3; END_ACTION
END_FUNCTION_BLOCK
FUNCTION F_OUT : INT
VAR_OUTPUT o : ST_B; END_VAR
o.a := 4; F_OUT := 1;
END_FUNCTION
FUNCTION_BLOCK B0
VAR_INPUT x : ST_A; END_VAR
VAR_OUTPUT o : ST_B; END_VAR
o.a := 9;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B0
VAR b : ST_B := (a := 5, b := 6); a : ST_A; END_VAR
SUPER^(x := b, o => a);
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB_O; x : ST_A; arr : ARRAY[0..0] OF ST_A; s : ST_S; i : INT; d : D; END_VAR
fb(o => x);
fb.ActCopy(o => arr[0]);
i := F_OUT(o => s.f);
d();
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+struct_extends"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.warnings.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toMatch(/__sbc_src\d+/);
  });

  it("copies base structs through action, shared-global and library in-outs", () => {
    const r = compile(
      `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
END_TYPE
FUNCTION_BLOCK FB_ACT
VAR_IN_OUT x : ST_A; END_VAR
ACTION AddTen x.a := x.a + 10; END_ACTION
END_FUNCTION_BLOCK
FUNCTION F_IO : INT VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 1; F_IO := x.a; END_FUNCTION
FUNCTION_BLOCK FB_IO VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 2; END_FUNCTION_BLOCK
PROGRAM Main
VAR b : ST_B := (a := 5, b := 6); fb : FB_ACT; fi : FB_IO; i : INT; END_VAR
fb.AddTen(x := b);
i := F_IO(b);
fi(b);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+struct_extends"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.warnings.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toMatch(/__sbc_src\d+/);
    expect(r.cppCode).toMatch(/__sbb_dst\d+/);

    const shared = compile(
      `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
END_TYPE
FUNCTION F_IO : INT VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 1; F_IO := x.a; END_FUNCTION
FUNCTION_BLOCK FB_IO VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 2; END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : ST_B := (a := 5, b := 6); END_VAR
RESOURCE Res ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL g : ST_B; END_VAR
VAR fi : FB_IO; i : INT; END_VAR
i := F_IO(g);
fi(g);
END_PROGRAM
`,
      {
        fileName: "main.st",
        headerFileName: "generated.hpp",
        features: ["+struct_extends"],
      },
    );
    expect(shared.errors.map((e) => e.message)).toEqual([]);
    expect(shared.cppCode).toMatch(/with_lock/);
    expect(shared.cppCode).toMatch(/__sbb_dst\d+/);
  });

  it("copies base fields back through a shared REFERENCE TO member in-out", () => {
    const r = compile(
      `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
  TGS : STRUCT r : REFERENCE TO ST_B; END_STRUCT;
END_TYPE
FUNCTION F_IO : INT VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 10; F_IO := x.a; END_FUNCTION
FUNCTION_BLOCK FB_IO VAR_IN_OUT x : ST_A; END_VAR x.a := x.a + 10; END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : ST_B := (a := 5, b := 6); gs : TGS; END_VAR
RESOURCE Res ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL g : ST_B; gs : TGS; END_VAR
VAR fb : FB_IO; i : INT; END_VAR
gs.r REF= g;
i := F_IO(x := gs.r);
fb(x := gs.r);
END_PROGRAM
`,
      {
        fileName: "main.st",
        headerFileName: "generated.hpp",
        features: ["+struct_extends"],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toMatch(/iec_ref_lock/);
    expect(r.cppCode).toMatch(/__sbb_dst\d+/);
  });

  it("validates configuration global initializers with struct copies", () => {
    const base = `TYPE
  ST_A : STRUCT a : INT := 1; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b : INT := 2; END_STRUCT;
  ST_S : STRUCT f : ST_A; END_STRUCT;
  ST_X : STRUCT a : INT := 1; END_STRUCT;
END_TYPE
PROGRAM Main END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL
  GB2 : ST_B := (a := 4, b := 5);
  GA2 : ST_A := GB2;
  AR2 : ARRAY[0..0] OF ST_A := [GB2];
  S2 : ST_S := (f := GB2);
`;
    const tail = `END_VAR
RESOURCE Res ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION`;
    const ok = compile(`${base}${tail}`, {
      fileName: "main.st",
      headerFileName: "generated.hpp",
      features: ["+struct_extends"],
    });
    expect(ok.errors.map((e) => e.message)).toEqual([]);
    expect(ok.headerCode).toMatch(/__sbc_src\d+/);
    const bad = compile(
      `${base}  SB : ST_B := GA2;
  BX : ST_B := (a := 1, b := 2);
  XX : ST_X := BX;
${tail}`,
      {
        fileName: "main.st",
        headerFileName: "generated.hpp",
        features: ["+struct_extends"],
      },
    );
    expect(bad.errors.map((e) => e.message)).toEqual([
      "Cannot assign ST_A to ST_B: a structured variable is assignment-compatible only with the same type (ST_B EXTENDS ST_A)",
      "Cannot assign ST_B to ST_X",
    ]);
  });

  it("follows local aliases of library aliases through assignments and EXTENDS", () => {
    const built = compileStlib(
      [
        {
          source: `TYPE LB : STRUCT z : INT := 11; END_STRUCT; END_TYPE
TYPE LS EXTENDS LB : STRUCT a : INT := 3; END_STRUCT; END_TYPE
TYPE ALB : LB; END_TYPE
TYPE ALS : LS; END_TYPE
FUNCTION LF_IO : INT VAR_IN_OUT p : LB; END_VAR p.z := p.z + 1; LF_IO := p.z; END_FUNCTION`,
          fileName: "L.st",
        },
      ],
      {
        name: "L",
        version: "1.0.0",
        namespace: "l",
        features: ["+struct_extends"],
      },
    );
    expect(built.success, JSON.stringify(built.errors)).toBe(true);
    const ok = compile(
      `TYPE
  MALB : ALB;
  MALS : ALS;
  MS EXTENDS LS : STRUCT c : INT := 7; END_STRUCT;
  DA EXTENDS MALB : STRUCT d : INT := 1; END_STRUCT;
END_TYPE
PROGRAM Main
VAR m : MS; lb : LB; alb : ALB; malb : MALB; mals : MALS; als : ALS; da : DA; i : INT; END_VAR
malb := m;
malb := als;
mals := m;
lb := da;
alb := da;
malb := da;
i := LF_IO(p := m);
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        libraries: [built.archive!],
        features: ["+struct_extends"],
      },
    );
    expect(ok.errors.map((e) => e.message)).toEqual([]);
    expect(ok.cppCode).toMatch(/__sbc_src\d+/);
    expect(ok.headerCode).toContain("struct STRUCPP_MAY_ALIAS DA {");
  });

  it("copies source and library derived STRUCTs into library bases", () => {
    const built = compileStlib(
      [
        {
          source: `TYPE LB : STRUCT z : INT := 11; END_STRUCT; END_TYPE
TYPE LS EXTENDS LB : STRUCT a : INT := 3; END_STRUCT; END_TYPE
FUNCTION LF : INT VAR_INPUT p : LB; END_VAR LF := p.z; END_FUNCTION`,
          fileName: "L.st",
        },
      ],
      {
        name: "L",
        version: "1.0.0",
        namespace: "l",
        features: ["+struct_extends"],
      },
    );
    expect(built.success, JSON.stringify(built.errors)).toBe(true);
    const source = `TYPE MS EXTENDS LS : STRUCT c : INT := 7; END_STRUCT; END_TYPE
PROGRAM Main
VAR m : MS; ls : LS; lb : LB; r : DINT; END_VAR
lb := m;
lb := ls;
r := LF(p := m);
END_PROGRAM`;
    const ok = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [built.archive!],
      features: ["+struct_extends"],
    });
    expect(ok.errors.map((e) => e.message)).toEqual([]);
    expect(ok.cppCode).toMatch(/__sbc_src\d+/);
    const reverse = compile(
      `TYPE MS EXTENDS LS : STRUCT c : INT := 7; END_STRUCT; END_TYPE
PROGRAM Main
VAR ms : MS; ls : LS; END_VAR
ms := ls;
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        libraries: [built.archive!],
        features: ["+struct_extends"],
      },
    );
    expect(reverse.errors.map((e) => e.message)).toEqual([
      "Cannot assign LS to MS: a structured variable is assignment-compatible only with the same type (MS EXTENDS LS)",
    ]);
  });
});
