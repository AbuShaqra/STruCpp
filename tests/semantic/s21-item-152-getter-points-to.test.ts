// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 152: points-to for property getter return values. A getter whose
 * pointer/reference points outside the constant permits writes, ADR, calls
 * and REF= that item 115 refused conservatively.
 */
import { describe, it, expect } from "vitest";
import { analyzeTestFile, compile, parseTestFile } from "../../src/index.js";

const features = ["fb_property", "self_caret"];
const errors = (source: string): string[] =>
  compile(source, { headerFileName: "generated.hpp", features }).errors.map(
    (e) => e.message,
  );

const BASE = `FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
METHOD inc
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC h : INT := 0; END_VAR
PROPERTY PK : POINTER TO Target
GET PK := gp; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL gp : POINTER TO Target := ADR(gt); END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
VAR q : ULINT; END_VAR
`;

describe("S21 item 152: getter return value points-to", () => {
  it("accepts writes, calls and ADR through an external getter pointer", () => {
    expect(
      errors(`${BASE}
kh.PK^.v := 5;
kh.PK^.inc();
q := ADR(kh.PK^);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("accepts REF= through an external getter pointer", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC r : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
PROPERTY PK : POINTER TO Target
GET PK := gp; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL gp : POINTER TO Target := ADR(gt); END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
VAR x : INT; END_VAR
kh.PK^.r REF= x;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("follows a pointer member and reference member initialised externally", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC p : POINTER TO Target; r : REFERENCE TO Target; END_VAR
PROPERTY PP : POINTER TO Target
GET PP := THIS^.p; END_GET
END_PROPERTY
PROPERTY PR : REFERENCE TO Target
GET PR := THIS^.r; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL gp : POINTER TO Target := ADR(gt); END_VAR
VAR_GLOBAL CONSTANT kh : Holder := (p := gp, r := REF(gt)); END_VAR
PROGRAM Main
kh.PP^.v := 5;
kh.PR.v := 6;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("uses a pointer assigned in a POU body", () => {
    expect(
      errors(`${BASE.replace(
        "VAR_GLOBAL gp : POINTER TO Target := ADR(gt); END_VAR",
        "VAR_GLOBAL gp : POINTER TO Target; END_VAR",
      )}
gp := ADR(gt);
kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("uses a pointer assigned in a FUNCTION_BLOCK method", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
PROPERTY PK : POINTER TO Target
GET PK := gp; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Loader
METHOD set
gp := ADR(gt);
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL gp : POINTER TO Target; END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
VAR l : Loader; END_VAR
l.set();
kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("still refuses a getter pointer to the constant itself or an unknown pointer", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
FUNCTION_BLOCK Holder
VAR PUBLIC p : POINTER TO Target; END_VAR
PROPERTY SELF : POINTER TO Holder
GET SELF := ADR(THIS^); END_GET
END_PROPERTY
PROPERTY MEM : POINTER TO Target
GET MEM := ADR(THIS^.p^); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
kh.SELF^.p := ADR(gt);
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
    expect(
      errors(`${BASE.replace(
        "VAR_GLOBAL gp : POINTER TO Target := ADR(gt); END_VAR",
        "VAR_GLOBAL gp : POINTER TO Target; END_VAR",
      )}
kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
  });

  it("keeps a getter whose path may return the constant refused", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC b : BOOL; t : Target; END_VAR
PROPERTY PK : POINTER TO Target
GET IF b THEN PK := ADR(THIS^.t); ELSE PK := gp; END_IF END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL gp : POINTER TO Target := ADR(gt); END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
  });
  it("merges getter and method member writes with a default initializer", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC p : POINTER TO Target := ADR(gt); t : Target; END_VAR
PROPERTY PK : POINTER TO Target
GET THIS^.p := ADR(THIS^.t); PK := THIS^.p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC p : POINTER TO Target := ADR(gt); t : Target; END_VAR
METHOD setp
THIS^.p := ADR(THIS^.t);
END_METHOD
PROPERTY PK : POINTER TO Target
GET THIS^.setp(); PK := THIS^.p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
  });

  it("follows a nested constant member's own initializer", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC p : POINTER TO Target := ADR(gt); t : Target; END_VAR
PROPERTY PK : POINTER TO Target
GET PK := THIS^.p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
FUNCTION_BLOCK Outer
VAR PUBLIC CONSTANT kh : Holder := (p := ADR(THIS^.t)); END_VAR
VAR t : Target; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT og : Outer; END_VAR
PROGRAM Main
og.kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'og'"]);
  });

  it("follows constant array element initializers", () => {
    const SOURCE = (
      bound: string,
      init: string,
      use: string,
    ): string => `FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC p : POINTER TO Target := ADR(THIS^.t); t : Target; END_VAR
PROPERTY PK : POINTER TO Target
GET PK := THIS^.p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL gp : POINTER TO Target := ADR(gt); END_VAR
VAR_GLOBAL CONSTANT karr : ARRAY[${bound}] OF Holder := ${init}; END_VAR
PROGRAM Main
${use}.PK^.v := 5;
END_PROGRAM`;
    expect(errors(SOURCE("0..1", "[(p := gp), (p := gp)]", "karr[0]"))).toEqual(
      [],
    );
    expect(errors(SOURCE("1..2", "[(p := gp), (p := gp)]", "karr[1]"))).toEqual(
      [],
    );
    expect(
      errors(
        `FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC p : POINTER TO Target := ADR(gt); t : Target; END_VAR
PROPERTY PK : POINTER TO Target
GET PK := THIS^.p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
FUNCTION_BLOCK Outer
VAR PUBLIC CONSTANT karr : ARRAY[1..2] OF Holder := [(p := ADR(THIS^.t)), (p := ADR(THIS^.t))]; END_VAR
VAR t : Target; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT og : Outer; END_VAR
PROGRAM Main
og.karr[1].PK^.v := 5;
END_PROGRAM`,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'og'"]);
  });

  it("follows a local REFERENCE TO and refuses an internal referent", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR t : Target; END_VAR
PROPERTY PK : POINTER TO Target
GET VAR x : REFERENCE TO Target; END_VAR x REF= THIS^.t; PK := ADR(x); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
  });

  it("does not collapse a pointer-to-pointer step before its dereference", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC p : POINTER TO POINTER TO Target; t : Target; END_VAR
PROPERTY PT : POINTER TO Target
GET PT := ADR(THIS^.t); END_GET
END_PROPERTY
PROPERTY PK : POINTER TO Target
GET PK := THIS^.p^; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL gp : POINTER TO Target := ADR(gt); END_VAR
VAR_GLOBAL gpp : POINTER TO POINTER TO Target := ADR(gp); END_VAR
VAR_GLOBAL CONSTANT kh : Holder := (p := gpp); END_VAR
PROGRAM Main
gp := kh.PT;
kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
  });

  it("collects struct-field and local-temp pointer assignments", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
TYPE SC : STRUCT p : POINTER TO Target; END_STRUCT END_TYPE
FUNCTION_BLOCK Holder
VAR PUBLIC s : SC; END_VAR
PROPERTY PK : POINTER TO Target
GET PK := THIS^.s.p; END_GET
END_PROPERTY
METHOD set
THIS^.s.p := ADR(gt);
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL gs : SC; END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
FUNCTION_BLOCK Holder2
PROPERTY PK : POINTER TO Target
GET PK := gs.p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT kh2 : Holder2; END_VAR
PROGRAM Main
VAR h : Holder; lp : POINTER TO Target; gp : POINTER TO Target; END_VAR
h();
h.set();
lp := ADR(gt);
gp := lp;
gs.p := ADR(gt);
kh.PK^.v := 5;
kh2.PK^.v := 5;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("uses test-file SETUP pointer assignments", () => {
    const testErrors = (source: string, test: string): string[] => {
      const src = compile(source, {
        headerFileName: "generated.hpp",
        features,
      });
      expect(src.errors).toEqual([]);
      const parsed = parseTestFile(test, "t.st");
      expect(parsed.errors).toEqual([]);
      return analyzeTestFile(
        parsed.testFile!,
        src.symbolTables!,
        src.ast,
      ).errors.map((e) => e.message);
    };
    const source = (init: string): string => `FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC t : Target; END_VAR
PROPERTY PK : POINTER TO Target
GET PK := gp; END_GET
END_PROPERTY
PROPERTY PT : POINTER TO Target
GET PT := ADR(THIS^.t); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL gp : POINTER TO Target${init}; END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
END_PROGRAM`;
    expect(
      testErrors(
        source(""),
        `SETUP
VAR q : INT; END_VAR
gp := ADR(gt);
END_SETUP
TEST 't'
VAR q : INT; END_VAR
kh.PK^.v := 5;
END_TEST`,
      ),
    ).toEqual([]);
    expect(
      testErrors(
        source(" := ADR(gt)"),
        `SETUP
VAR q : INT; END_VAR
gp := kh.PT;
END_SETUP
TEST 't'
VAR q : INT; END_VAR
kh.PK^.v := 5;
END_TEST`,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
  });
  it("does not fall through a local that shadows a member or global", () => {
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
TYPE SC : STRUCT p : POINTER TO Target; END_STRUCT END_TYPE
FUNCTION_BLOCK Holder
VAR PUBLIC X : SC := (p := ADR(gt)); t : Target; END_VAR
PROPERTY PK : POINTER TO Target
GET
VAR X : SC := (p := ADR(THIS^.t)); END_VAR
PK := X.p;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
    expect(
      errors(`FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
TYPE SC : STRUCT p : POINTER TO Target; END_STRUCT END_TYPE
FUNCTION_BLOCK Holder
VAR t : Target; END_VAR
PROPERTY PK : POINTER TO Target
GET
VAR X : SC; END_VAR
X.p := ADR(THIS^.t);
PK := X.p;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL X : SC := (p := ADR(gt)); END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
kh.PK^.v := 5;
END_PROGRAM`),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
  });

  it("keys test-file points-to data by the source unit too", () => {
    const source = (assign: string): string => `FUNCTION_BLOCK Target
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC p : POINTER TO Target; t : Target; END_VAR
METHOD setp
${assign}
END_METHOD
PROPERTY PK : POINTER TO Target
GET PK := THIS^.p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : Target; END_VAR
VAR_GLOBAL CONSTANT kh : Holder; END_VAR
PROGRAM Main
END_PROGRAM`;
    const external = compile(source("p := ADR(gt);"), {
      headerFileName: "generated.hpp",
      features,
    });
    const internal = compile(source("p := ADR(THIS^.t);"), {
      headerFileName: "generated.hpp",
      features,
    });
    expect(external.errors).toEqual([]);
    expect(internal.errors).toEqual([]);
    const parsed = parseTestFile(
      "TEST 't'\nVAR q : INT; END_VAR\nkh.PK^.v := 5;\nEND_TEST",
      "t.st",
    );
    expect(parsed.errors).toEqual([]);
    expect(
      analyzeTestFile(
        parsed.testFile!,
        external.symbolTables!,
        external.ast,
      ).errors.map((e) => e.message),
    ).toEqual([]);
    expect(
      analyzeTestFile(
        parsed.testFile!,
        internal.symbolTables!,
        internal.ast,
      ).errors.map((e) => e.message),
    ).toEqual(["Cannot assign to CONSTANT variable 'kh'"]);
  });
});
