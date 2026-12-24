// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 155: a REFERENCE TO member behind a property is followed in codegen
 * and constant analysis, including aliases, arrays and shared bindings.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const features = ["fb_property", "self_caret", "reference_to", "property"];

const BASE = `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
METHOD inc
v := v + 1;
END_METHOD
METHOD two
VAR_INPUT a : INT; b : INT; END_VAR
v := a * 100 + b;
END_METHOD
METHOD dflt
VAR_INPUT a : INT := 7; END_VAR
v := a * 10 + 1;
END_METHOD
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF SG; END_TYPE
TYPE PB : POINTER TO SG; END_TYPE
TYPE RSG : REFERENCE TO SG; END_TYPE
TYPE RARR : REFERENCE TO ARR; END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : SG; arr : ARR; END_VAR
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
PROPERTY PBP : PB
GET PBP := ADR(THIS^.s); END_GET
END_PROPERTY
PROPERTY PR : RSG
GET PR REF= THIS^.s; END_GET
END_PROPERTY
PROPERTY PAR : ARR
GET PAR := THIS^.arr; END_GET
END_PROPERTY
PROPERTY PRR : RARR
GET PRR REF= THIS^.arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;

const errors = (
  source: string,
  more: string[] = [],
  libraries: ReturnType<typeof compileStlib>["archive"][] = [],
): string[] =>
  compile(source, {
    headerFileName: "generated.hpp",
    features: [...features, ...more],
    libraries,
  }).errors.map((e) => e.message);

describe("S21 item 155: reference member behind a property", () => {
  it("emits the dereferenced reference member for a call and field write", () => {
    const source = (constant: string): string => `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
METHOD inc
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : SG; END_VAR
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL ${constant} kc : D${constant === "CONSTANT" ? " := (s := (r := REF(gext)))" : ""}; END_VAR
PROGRAM Main
VAR out : INT; END_VAR
${constant === "CONSTANT" ? "" : "kc.s.r REF= gext;"}
kc.PK^.r.inc();
kc.PK^.r.v := 20;
out := kc.PK^.r.v;
END_PROGRAM
`;
    for (const constant of ["", "CONSTANT"]) {
      const r = compile(source(constant), {
        headerFileName: "generated.hpp",
        features,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      expect(r.cppCode).toContain("strucpp::iec_ref(");
      expect(r.cppCode).toContain(".INC();");
      expect(r.cppCode).not.toMatch(/\.R\.INC\(\)/);
    }
  });

  it("binds named and default method arguments through the reference member", () => {
    for (const constant of ["", "CONSTANT"]) {
      const r = compile(
        `${BASE}VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL ${constant} kc : D${constant === "CONSTANT" ? " := (s := (r := REF(gext)))" : ""}; END_VAR
PROGRAM Main
VAR out : INT; END_VAR
${constant === "CONSTANT" ? "" : "kc.s.r REF= gext;"}
kc.PK^.r.two(b := 2, a := 1);
kc.PK^.r.dflt();
out := kc.PK^.r.v;
END_PROGRAM`,
        { headerFileName: "generated.hpp", features },
      );
      expect(r.errors.map((e) => e.message)).toEqual([]);
      expect(r.cppCode).toContain(".TWO(1, 2);");
      expect(r.cppCode).toContain(".DFLT(7);");
    }
  });

  it("follows pointer and reference aliases for non-final member access", () => {
    const r = compile(
      `${BASE}VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (s := (r := REF(gext)), arr := [(r := REF(gext)), (r := REF(gext))]); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kc.PBP^.r.inc();
kc.PBP^.r.v := 2;
kc.PR.r.v := 3;
out := kc.PBP^.r.v + kc.PR.r.v;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("KC.get_PBP()");
    expect(r.cppCode).toContain("KC.get_PR()");
    expect(r.cppCode).toContain(".INC");
    expect(r.cppCode).toContain(".V = 2;");
    expect(r.cppCode).toContain(".V = 3;");
  });

  it("emits subscripted array-typed properties and alias properties", () => {
    const r = compile(
      `${BASE}VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (s := (r := REF(gext)), arr := [(r := REF(gext)), (r := REF(gext))]); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kc.PAR[0].r.inc();
kc.PAR[0].r.v := 30;
kc.PRR[0].r.v := 40;
out := kc.PAR[0].r.v + kc.PRR[0].r.v;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("KC.get_PAR()");
    expect(r.cppCode).toContain("KC.get_PRR()");
    expect(r.cppCode).toContain("iec_at(");
    expect(r.cppCode).not.toMatch(/KC\.PAR\b|KC\.PRR\b/);
  });

  it("accepts constant library and interface receivers through property references", () => {
    const library = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF SG; END_TYPE
TYPE PARR : POINTER TO ARR; END_TYPE
TYPE RARR : REFERENCE TO ARR; END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : SG; arr : ARR; END_VAR
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
PROPERTY PRR : RARR
GET PRR REF= THIS^.arr; END_GET
END_PROPERTY
PROPERTY PARRP : PARR
GET PARRP := ADR(THIS^.arr); END_GET
END_PROPERTY
END_FUNCTION_BLOCK`,
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L", features },
    );
    expect(library.errors).toEqual([]);
    expect(
      errors(
        `VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (s := (r := REF(gext)), arr := [(r := REF(gext)), (r := REF(gext))]); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kc.PK^.r.v := 20;
kc.PRR[0].r.v := 21;
kc.PARRP^[0].r.v := 22;
out := kc.PK^.r.v + kc.PRR[0].r.v + kc.PARRP^[0].r.v;
END_PROGRAM`,
        [],
        [library.archive],
      ),
    ).toEqual([]);
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
INTERFACE I
PROPERTY PK : POINTER TO SG
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK D IMPLEMENTS I
VAR PUBLIC s : SG; END_VAR
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; gd : D; END_VAR
VAR_GLOBAL CONSTANT kit : I := gd; END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kit.PK^.r.v := 20;
out := kit.PK^.r.v;
END_PROGRAM`,
      ),
    ).toEqual([]);
  });

  it("accepts ADR, assignment and REF through a constant property", () => {
    const source = (
      path: string,
    ): string => `${BASE}VAR_GLOBAL gext : B; gext2 : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (s := (r := REF(gext))); END_VAR
PROGRAM Main
VAR p : POINTER TO B; q : ULINT; pr : REF_TO B; END_VAR
q := ADR(${path});
${path} := gext2;
pr := REF(${path});
p := REF(${path});
END_PROGRAM`;
    const expected = [
      "Cannot assign REF_TO B to POINTER TO B: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ];
    expect(errors(source("kc.PK^.r"))).toEqual(expected);
    expect(errors(source("kc.s.r"))).toEqual(expected);
    const refLink = (
      path: string,
    ): string => `TYPE SI : STRUCT r : REFERENCE TO INT; END_STRUCT END_TYPE
FUNCTION_BLOCK D2
VAR PUBLIC s : SI; END_VAR
PROPERTY PK : POINTER TO SI
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gi : INT; END_VAR
VAR_GLOBAL CONSTANT kid : D2 := (s := (r := REF(gi))); END_VAR
PROGRAM Main
VAR pr : REF_TO INT; END_VAR
pr := REF_LINK(${path});
END_PROGRAM`;
    expect(errors(refLink("kid.PK^.r"))).toEqual([]);
    expect(errors(refLink("kid.s.r"))).toEqual([]);
  });

  it("accepts REF= and REF type shapes through nonconstant property references", () => {
    const source = (
      path: string,
    ): string => `${BASE}VAR_GLOBAL gext : B; gext2 : B; gd : D; END_VAR
PROGRAM Main
VAR p : POINTER TO B; pr : REF_TO B; END_VAR
${path} REF= gext2;
p := REF(${path});
pr := REF(${path});
END_PROGRAM`;
    const expected = [
      "Cannot assign REF_TO B to POINTER TO B: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ];
    expect(errors(source("gd.PK^.r"))).toEqual(expected);
    expect(errors(source("gd.PR.r"))).toEqual(expected);
    expect(errors(source("gd.s.r"))).toEqual(expected);
  });

  it("accepts array elements of REFERENCE TO behind a property on a constant", () => {
    const source = (path: string): string => `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
METHOD inc
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
TYPE SARR : STRUCT a : ARRAY[0..2] OF REFERENCE TO B; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : SARR; END_VAR
PROPERTY PK : POINTER TO SARR
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (s := (a := [REF(gext), REF(gext), REF(gext)])); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
${path}.inc();
${path}.v := 20;
out := ${path}.v;
END_PROGRAM`;
    expect(errors(source("kc.PK^.a[0]"))).toEqual([]);
    expect(errors(source("kc.s.a[0]"))).toEqual([]);
  });

  it("locks a shared reference member reached behind a property", () => {
    const source = `TYPE TB : STRUCT v : INT; END_STRUCT END_TYPE
TYPE TS : STRUCT r : REFERENCE TO TB; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : TS; END_VAR
PROPERTY PK : POINTER TO TS
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : TB; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : TB; END_VAR
VAR fb : D; x : INT; END_VAR
fb.s.r REF= g;
fb.PK^.r.v := 7;
x := fb.PK^.r.v + g.v;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g : TB; END_VAR
VAR x : INT; END_VAR
x := g.v;
END_PROGRAM`;
    const r = compile(source, {
      headerFileName: "generated.hpp",
      features,
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain(
      "strucpp::iec_ref_lock((*strucpp::iec_deref(FB.get_PK()",
    );
    expect(
      r.warnings?.some((w) =>
        w.message.includes("accesses through the result are not serialized"),
      ) ?? false,
    ).toBe(false);
  });

  it("locks a shared reference member behind a REFERENCE TO property", () => {
    const r = compile(
      `TYPE TB : STRUCT v : INT; END_STRUCT END_TYPE
TYPE TS : STRUCT r : REFERENCE TO TB; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : TS; END_VAR
PROPERTY PR : REFERENCE TO TS
GET PR REF= THIS^.s; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : TB; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : TB; END_VAR
VAR fb : D; x : INT; END_VAR
fb.s.r REF= g;
fb.PR.r.v := 7;
x := fb.PR.r.v + g.v;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g : TB; END_VAR
VAR x : INT; END_VAR
x := g.v;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain('strucpp::iec_ref_lock(FB.get_PR(), "fb.PR"');
    expect(r.cppCode).toContain('"fb.PR.R"');
    expect(
      r.warnings?.some((w) =>
        w.message.includes("accesses through the result are not serialized"),
      ) ?? false,
    ).toBe(false);
  });

  it("locks a scalar reference member reached behind a property", () => {
    const r = compile(
      `TYPE TS : STRUCT r : REFERENCE TO INT; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : TS; END_VAR
PROPERTY PK : POINTER TO TS
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : INT; g2 : INT; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : INT; END_VAR
VAR fb : D; x : INT; END_VAR
fb.s.r REF= g;
fb.PK^.r := 7;
x := fb.PK^.r + g;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g2 : INT; END_VAR
VAR x : INT; END_VAR
x := g2;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain(
      "strucpp::iec_ref_store((*strucpp::iec_deref(FB.get_PK()",
    );
    expect(r.cppCode).toContain(
      "strucpp::iec_ref_read((*strucpp::iec_deref(FB.get_PK()",
    );
    expect(
      r.warnings?.some((w) =>
        w.message.includes("accesses through the result are not serialized"),
      ) ?? false,
    ).toBe(false);
  });

  it("emits bound array elements for a constant ARRAY OF REFERENCE TO", () => {
    const r = compile(
      `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
METHOD inc
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
TYPE SARR : STRUCT a : ARRAY[0..2] OF REFERENCE TO B; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : SARR; END_VAR
PROPERTY PK : POINTER TO SARR
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D := (s := (a := [REF(gext), REF(gext), REF(gext)])); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kc.PK^.a[0].inc();
kc.PK^.a[0].v := 20;
kc.s.a[0].inc();
kc.s.a[0].v := 21;
out := kc.PK^.a[0].v + kc.s.a[0].v;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain(
      "v1.A = {strucpp::ref_bind(GEXT), strucpp::ref_bind(GEXT), strucpp::ref_bind(GEXT)};",
    );
    expect(r.cppCode).toContain("strucpp::iec_at(KC.S.A");
    expect(r.cppCode).toContain("strucpp::iec_ref(");
  });

  it("refuses stores into array value properties but allows reference paths", () => {
    const source = (body: string): string => `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; v : INT; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF SG; END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC arr : ARR; END_VAR
PROPERTY PAR : ARR
GET PAR := THIS^.arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; gd : D; END_VAR
PROGRAM Main
VAR out, i : INT; END_VAR
${body}
END_PROGRAM`;
    const message =
      "Cannot store into a member of the value of PROPERTY 'PAR': its getter returns a copy; assign the whole property instead";
    expect(errors(source("gd.PAR[0].v := 30; out := gd.arr[0].v;"))).toEqual([
      message,
    ]);
    expect(errors(source("gd.PAR[0].r REF= gext; out := gext.v;"))).toEqual([
      message,
    ]);
    expect(errors(source("gd.PAR[0].r.v := 30; out := gext.v;"))).toEqual([]);
    const calls = `FUNCTION_BLOCK B
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK M
METHOD m
VAR_IN_OUT x : INT; END_VAR
x := x + 1;
END_METHOD
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; v : INT; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF SG; END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC arr : ARR; END_VAR
PROPERTY PAR : ARR
GET PAR := THIS^.arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR gd : D; b : B; m : M; out : INT; END_VAR
b(o => gd.PAR[0].v);
m.m(gd.PAR[0].v);
END_PROGRAM`;
    expect(errors(calls)).toEqual([
      message,
      "VAR_IN_OUT 'x' must be bound to a variable, not a member of the value of PROPERTY 'PAR': its getter returns a copy",
    ]);
  });

  it("binds standalone, named and library array-of-reference initializers", () => {
    const library = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE LBRB : REFERENCE TO B; END_TYPE
TYPE SARR : STRUCT a : ARRAY[0..1] OF REFERENCE TO B; END_STRUCT END_TYPE
TYPE SARRB : STRUCT a : ARRAY[0..1] OF LBRB; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC sab : SARR; sabb : SARRB; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L", features },
    );
    expect(library.errors).toEqual([]);
    const r = compile(
      `TYPE RB : REFERENCE TO B; END_TYPE
TYPE ARRB : ARRAY[0..1] OF RB; END_TYPE
FUNCTION_BLOCK DC
VAR PUBLIC ab : ARRB; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT ca : ARRAY[0..1] OF REFERENCE TO B := [REF(gext), REF(gext)]; END_VAR
VAR_GLOBAL CONSTANT cb : ARRB := [REF(gext), REF(gext)]; END_VAR
VAR_GLOBAL CONSTANT cd : DC := (ab := [REF(gext), REF(gext)]); END_VAR
VAR_GLOBAL CONSTANT ks : SARR := (a := [REF(gext), REF(gext)]); END_VAR
VAR_GLOBAL CONSTANT kc : D := (sab := (a := [REF(gext), REF(gext)]), sabb := (a := [REF(gext), REF(gext)])); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
ca[0].v := 1;
cb[0].v := 2;
cd.ab[0].v := 3;
ks.a[0].v := 4;
kc.sab.a[0].v := 5;
kc.sabb.a[0].v := 6;
out := gext.v;
END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        features,
        libraries: [library.archive],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain(
      "const inline Array1D<IEC_REFERENCE_TO<B>, 0, 1> CA = {strucpp::ref_bind(GEXT), strucpp::ref_bind(GEXT)};",
    );
    expect(r.headerCode).toContain(
      "const inline ARRB CB = {strucpp::ref_bind(GEXT), strucpp::ref_bind(GEXT)};",
    );
    expect(r.headerCode).toContain(
      "v1.A = {strucpp::ref_bind(GEXT), strucpp::ref_bind(GEXT)};",
    );
    expect(r.headerCode).not.toMatch(/REF\(GEXT\)/);
  });

  it("resolves library value-property stores and reference-property REF=", () => {
    const library = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; v : INT; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF SG; END_TYPE
TYPE RARR : REFERENCE TO ARR; END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC arr : ARR; s : SG; END_VAR
PROPERTY PAR : ARR
GET PAR := THIS^.arr; END_GET
END_PROPERTY
PROPERTY PS : SG
GET PS := THIS^.s; END_GET
END_PROPERTY
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
PROPERTY PRR : RARR
GET PRR REF= THIS^.arr; END_GET
END_PROPERTY
END_FUNCTION_BLOCK`,
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L", features },
    );
    expect(library.errors).toEqual([]);
    const message = (property: string): string =>
      `Cannot store into a member of the value of PROPERTY '${property}': its getter returns a copy; assign the whole property instead`;
    expect(
      errors(
        `VAR_GLOBAL gext : B; gd : D; END_VAR
PROGRAM Main
VAR out : INT; END_VAR
gd.PAR[0].v := 30;
gd.PS.v := 30;
out := gd.arr[0].v;
END_PROGRAM`,
        [],
        [library.archive],
      ),
    ).toEqual([message("PAR"), message("PS")]);
    expect(
      errors(
        `VAR_GLOBAL gext : B; gd : D; END_VAR
PROGRAM Main
VAR out : INT; END_VAR
gd.PK^.r REF= gext;
gd.PRR[0].r REF= gext;
out := gext.v;
END_PROGRAM`,
        [],
        [library.archive],
      ),
    ).toEqual([]);
  });

  it("locks a reference member behind a REFERENCE TO FB property", () => {
    const r = compile(
      `TYPE TB : STRUCT v : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR PUBLIC r : REFERENCE TO TB; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D
VAR PUBLIC b : B; END_VAR
PROPERTY PRB : REFERENCE TO B
GET PRB REF= THIS^.b; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : TB; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : TB; END_VAR
VAR fb : D; x : INT; END_VAR
fb.b.r REF= g;
fb.PRB.r.v := 7;
x := fb.PRB.r.v + g.v;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g : TB; END_VAR
VAR x : INT; END_VAR
x := g.v;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain(
      "strucpp::iec_ref_lock(strucpp::iec_ref(FB.get_PRB()",
    );
    expect(
      r.warnings?.some((w) =>
        w.message.includes("accesses through the result are not serialized"),
      ) ?? false,
    ).toBe(false);
  });

  it("refuses positional outputs and in-out bindings through value properties", () => {
    const source = (body: string): string => `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; v : INT; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF SG; END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC arr : ARR; s : SG; END_VAR
PROPERTY PAR : ARR
GET PAR := THIS^.arr; END_GET
END_PROPERTY
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
PROPERTY PR : REFERENCE TO SG
GET PR REF= THIS^.s; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK M
METHOD outm
VAR_OUTPUT o : INT; END_VAR
o := 42;
END_METHOD
METHOD inoutm
VAR_IN_OUT x : ARR; END_VAR
x[0].v := 9;
END_METHOD
METHOD inoutr
VAR_IN_OUT x : REFERENCE TO B; other : B; END_VAR
x REF= other;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_OUTPUT o : INT; END_VAR
o := 7;
F := 1;
END_FUNCTION
PROGRAM Main VAR gd : D; m : M; b2 : B; y : INT; out : INT; END_VAR
${body}
END_PROGRAM`;
    const message =
      "Cannot store into a member of the value of PROPERTY 'PAR': its getter returns a copy; assign the whole property instead";
    expect(errors(source("m.outm(gd.PAR[0].v); y := F(gd.PAR[0].v);"))).toEqual(
      [message, message],
    );
    const inOut = (what: string): string =>
      `VAR_IN_OUT 'x' must be bound to a variable, not ${what}the value of PROPERTY 'PAR': its getter returns a copy`;
    expect(errors(source("m.inoutm(gd.PAR);"))).toEqual([inOut("")]);
    expect(errors(source("m.inoutr(gd.PAR[0].r, b2);"))).toEqual([
      inOut("a member of "),
    ]);
    expect(errors(source("m.outm(o => gd.PAR);"))).toEqual([
      "Property 'PAR' of 'D' is read-only (no SET accessor).",
    ]);
    const mismatch =
      "VAR_IN_OUT 'x' of type REAL is bound to a variable of type INT; it is passed by copy-in / copy-out, not by reference";
    const mismatchSource = (
      body: string,
    ): string => `TYPE SG : STRUCT r : REFERENCE TO INT; v : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : SG; END_VAR
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
PROPERTY PR : REFERENCE TO SG
GET PR REF= THIS^.s; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK M
METHOD m
VAR_IN_OUT x : REAL; END_VAR
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR gd : D; m : M; END_VAR
${body}
END_PROGRAM`;
    const direct = compile(mismatchSource("m.m(gd.s.v);"), {
      headerFileName: "generated.hpp",
      features,
    });
    const property = compile(mismatchSource("m.m(gd.PK^.v); m.m(gd.PR.v);"), {
      headerFileName: "generated.hpp",
      features,
    });
    expect(direct.warnings?.filter((w) => w.message === mismatch).length).toBe(
      1,
    );
    expect(
      property.warnings?.filter((w) => w.message === mismatch).length,
    ).toBe(2);
  });

  it("rewrites bare property roots with dereference or subscript in codegen", () => {
    const r = compile(
      `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
TYPE ARR : ARRAY[0..1] OF SG; END_TYPE
FUNCTION_BLOCK D
VAR arr : ARR; s : SG; END_VAR
PROPERTY PK : POINTER TO SG
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
PROPERTY PAR : ARR
GET PAR := THIS^.arr; END_GET
END_PROPERTY
METHOD m
PK^.r.v := 1;
PAR[0].r.v := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR
d();
d.m();
END_PROGRAM`,
      { headerFileName: "generated.hpp", features },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("(*this).get_PK()");
    expect(r.cppCode).toContain("(*this).get_PAR()");
    expect(r.cppCode).not.toContain("iec_deref(PK");
    expect(r.cppCode).not.toContain("iec_at(PAR");
  });

  it("locks a shared reference member through a bare property root", () => {
    const r = compile(
      `TYPE TB : STRUCT v : INT; END_STRUCT END_TYPE
TYPE TS : STRUCT r : REFERENCE TO TB; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC s : TS; END_VAR
VAR_EXTERNAL g : TB; END_VAR
PROPERTY PK : POINTER TO TS
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
METHOD m
s.r REF= g;
PK^.r.v := 7;
END_METHOD
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : TB; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : TB; END_VAR
VAR fb : D; x : INT; END_VAR
fb.m();
x := g.v;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("strucpp::iec_ref_lock");
    expect(r.cppCode).toContain("get_PK()");
  });

  it("refuses array-of-reference defaults in STRUCT fields", () => {
    const message =
      "REFERENCE TO initializers are not supported in a STRUCT; assign 'S.a' in the body instead";
    const base = `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR`;
    expect(
      errors(
        `${base}
TYPE S : STRUCT a : ARRAY[0..1] OF REFERENCE TO B := [REF(gext), REF(gext)]; END_STRUCT END_TYPE`,
      ),
    ).toEqual([message]);
    expect(
      errors(
        `${base}
TYPE RB : REFERENCE TO B; END_TYPE
TYPE ARRB : ARRAY[0..1] OF RB; END_TYPE
TYPE S : STRUCT a : ARRB := [REF(gext), REF(gext)]; END_STRUCT END_TYPE`,
      ),
    ).toEqual([message]);
    expect(
      errors(
        `${base}
TYPE RB : REFERENCE TO B; END_TYPE
TYPE S : STRUCT a : ARRAY[0..1] OF RB := [REF(gext), REF(gext)]; END_STRUCT END_TYPE`,
      ),
    ).toEqual([message]);
  });

  it("keeps direct and property array-of-reference-alias checks consistent", () => {
    const source = (body: string): string => `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
METHOD inc
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
TYPE RB : REFERENCE TO B; END_TYPE
TYPE ARRB : ARRAY[0..1] OF RB; END_TYPE
TYPE SA : STRUCT a : ARRAY[0..1] OF REFERENCE TO B; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC ab : ARRB; sa : SA; END_VAR
PROPERTY PAB : ARRB
GET PAB := THIS^.ab; END_GET
END_PROPERTY
PROPERTY PK : POINTER TO SA
GET PK := ADR(THIS^.sa); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; gd : D; END_VAR
VAR_GLOBAL CONSTANT kc : D := (sa := (a := [REF(gext), REF(gext)])); END_VAR
PROGRAM Main
VAR out : INT; END_VAR
${body}
END_PROGRAM`;
    expect(
      errors(source("gd.ab[0].inc(); gd.PAB[0].inc(); out := gext.v;")),
    ).toEqual([]);
    expect(errors(source("out := kc.sa.a[0]; out := kc.PK^.a[0];"))).toEqual([
      "Cannot assign B to INT",
      "Cannot assign B to INT",
    ]);
  });
});
