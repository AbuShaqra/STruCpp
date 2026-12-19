// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 157: declarations from a TwinCAT project that failed the compiler:
 * `AT %Q*` / `AT %I*` wildcard locations; a PROPERTY named like its STRUCT
 * type; an enumeration value assigned to a variable of its base type; and a
 * lowered property getter returning REFERENCE TO warned as a REFERENCE TO
 * output.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib, parse } from "../../src/index.js";

const errorsOf = (source: string): string[] =>
  compile(source, { headerFileName: "generated.hpp" }).errors.map(
    (e) => e.message,
  );

describe("S21 item 157: toolkit declarations", () => {
  it("parses AT %Q* and AT %I* wildcard locations as unlocated", () => {
    const source = `VAR_GLOBAL
  wOutput0 AT %Q*    : ARRAY[2..7] OF UINT;
  wOutput1 AT %Q*    : ARRAY[0..7] OF UINT;
END_VAR
PROGRAM Main
VAR
  x AT %Q* : ARRAY[2..7] OF UINT;
  b AT %I* : BOOL;
  c : BOOL AT %IW*;
END_VAR
x[2] := 1;
b := TRUE;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL
  gq AT %Q* : ARRAY[0..1] OF UINT;
END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`;
    expect(parse(source).errors).toEqual([]);
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.headerCode).toContain("// AT %Q*");
    expect(r.headerCode).toContain("locatedVarsCount = 0");
  });

  it("lets a PROPERTY named like its STRUCT type shadow the type", () => {
    const r = compile(
      `TYPE ST_AXIS_FLAGS : STRUCT
  x : INT;
END_STRUCT
END_TYPE
FUNCTION_BLOCK FB
VAR st : ST_AXIS_FLAGS; END_VAR
PROPERTY ST_AXIS_FLAGS : REFERENCE TO ST_AXIS_FLAGS
GET
  ST_AXIS_FLAGS REF= st;
END_GET
END_PROPERTY
METHOD M_Clear_Flags : BOOL
  ST_AXIS_FLAGS.x := 1;
  M_Clear_Flags := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("this->get_ST_AXIS_FLAGS()");
  });

  it("assigns an enumeration value to a variable of its base type only", () => {
    const source = (target: string): string => `TYPE E_Run_State : UINT (
  nIdle := 0,
  nRun := 1
);
END_TYPE
TYPE ST_AXIS_OUT : STRUCT
  wState : ${target};
END_STRUCT
END_TYPE
FUNCTION_BLOCK FB
VAR d : ST_AXIS_OUT; END_VAR
METHOD M_Run : BOOL
  d.wState := E_Run_State.nRun;
  M_Run := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`;
    const r = compile(source("UINT"), { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "static_cast<UINT_t>(static_cast<E_RUN_STATE>(E_RUN_STATE::NRUN))",
    );
    expect(errorsOf(source("DINT"))).toEqual([]);
    expect(
      compile(source("DINT"), { strict: true }).errors.map((e) => e.message),
    ).toEqual(["Cannot assign E_Run_State to DINT"]);
    // Refused under the IEC profile and --strict
    expect(
      compile(source("UINT"), { dialect: "iec-3" }).errors.map(
        (e) => e.message,
      ),
    ).toContain("Cannot assign E_Run_State to UINT");
    expect(
      compile(source("UINT"), { strict: true }).errors.map((e) => e.message),
    ).toEqual(["Cannot assign E_Run_State to UINT"]);
    // An enum variable or array element casts through the enum class
    const vars = compile(
      `TYPE E : UINT (a := 0, b := 1); END_TYPE
PROGRAM Main
VAR u : UINT; v : E; arr : ARRAY[0..1] OF E; END_VAR
v := E.b;
u := v;
u := arr[0];
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(vars.errors).toEqual([]);
    expect(vars.cppCode).toContain("static_cast<UINT_t>(static_cast<E>(V))");
  });

  it("still refuses a METHOD or property named like a STRUCT type", () => {
    expect(
      errorsOf(`TYPE M : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
METHOD M
  M.x := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`),
    ).toEqual([
      "Cannot access members of type 'M' directly — declare a variable of type 'M' first.",
    ]);
    expect(
      errorsOf(`TYPE P : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
PROPERTY P : BOOL
GET
  P.x := 1;
  P := TRUE;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`),
    ).toEqual([
      "Cannot access members of type 'P' directly — declare a variable of type 'P' first.",
    ]);
  });

  it("allows a STRUCT property named like its type and unwraps reference aliases", () => {
    const byValue = compile(
      `TYPE ST_X : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR st : ST_X; r : INT; END_VAR
PROPERTY ST_X : ST_X
GET ST_X := st; END_GET
END_PROPERTY
METHOD M : INT
  r := ST_X.x;
  M := r;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(byValue.errors).toEqual([]);
    expect(byValue.cppCode).toContain("this->get_ST_X().X");
    const aliasRef = compile(
      `TYPE ST_X : STRUCT x : INT; END_STRUCT END_TYPE
TYPE RST_X : REFERENCE TO ST_X; END_TYPE
FUNCTION_BLOCK FB
VAR st : ST_X; r : INT; END_VAR
PROPERTY ST_X : RST_X
GET ST_X REF= st; END_GET
END_PROPERTY
METHOD M : INT
  ST_X.x := 2;
  r := ST_X.x;
  M := r;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(aliasRef.errors).toEqual([]);
    expect(aliasRef.cppCode).toContain('iec_ref(this->get_ST_X(), "ST_X",');
    // An inherited FB member of a type-named FB property is reached
    const inherited = compile(
      `FUNCTION_BLOCK BaseFB
VAR a : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK DerFB EXTENDS BaseFB
VAR b : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR d : DerFB; r : INT; END_VAR
PROPERTY DerFB : DerFB
GET DerFB := d; END_GET
END_PROPERTY
METHOD M : INT
  r := DerFB.a;
  M := r;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(inherited.errors).toEqual([]);
    expect(inherited.cppCode).toContain("this->get_DERFB().A");
    // A library STRUCT property checks its recorded fields
    const lib = compileStlib(
      [
        {
          source: `TYPE LibS : STRUCT y : INT; END_STRUCT END_TYPE
TYPE LibR : REFERENCE TO LibS; END_TYPE
TYPE LibRA : LibR; END_TYPE
FUNCTION_BLOCK LibInner
PROPERTY Val : INT
GET Val := 3; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION FL : INT
FL := 1;
END_FUNCTION
`,
          fileName: "l.st",
        },
      ],
      { name: "libs", version: "1.0.0", namespace: "libs" },
    );
    expect(lib.errors).toEqual([]);
    const libSource = (field: string): string => `FUNCTION_BLOCK FB
VAR s : LibS; r : INT; END_VAR
PROPERTY LibS : LibS
GET LibS := s; END_GET
END_PROPERTY
METHOD M : INT
  r := LibS.${field};
  M := r;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM
`;
    expect(
      compile(libSource("y"), { libraries: [lib.archive] }).errors,
    ).toEqual([]);
    expect(
      compile(libSource("nope"), { libraries: [lib.archive] }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([
      "Cannot access members of type 'LibS' directly — declare a variable of type 'LibS' first.",
    ]);
    // A library alias of REFERENCE TO and a library FB's PROPERTY resolve too
    const libRef = (type: string): string => `FUNCTION_BLOCK FB
VAR s : LibR; r : INT; END_VAR
PROPERTY ${type} : ${type}
GET ${type} REF= s; END_GET
END_PROPERTY
METHOD M : INT
  r := ${type}.y;
  M := r;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM
`;
    for (const type of ["LibR", "LibRA"]) {
      const r = compile(libRef(type), {
        libraries: [lib.archive],
        headerFileName: "generated.hpp",
      });
      expect(r.errors).toEqual([]);
      expect(r.cppCode).toContain("iec_ref(this->get_" + type.toUpperCase());
    }
    const libFb = compile(
      `FUNCTION_BLOCK FB
VAR inst : LibInner; r : INT; END_VAR
PROPERTY LibInner : LibInner
GET LibInner := inst; END_GET
END_PROPERTY
METHOD M : INT
  r := LibInner.Val;
  M := r;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM
`,
      { libraries: [lib.archive], headerFileName: "generated.hpp" },
    );
    expect(libFb.errors).toEqual([]);
    expect(libFb.cppCode).toContain("this->get_LIBINNER().get_VAL()");
    // A REFERENCE TO property whose target lacks the member is still refused
    expect(
      errorsOf(`TYPE P : STRUCT x : INT; END_STRUCT END_TYPE
TYPE ST_O : STRUCT y : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR o : ST_O; END_VAR
PROPERTY P : REFERENCE TO ST_O
GET P REF= o; END_GET
END_PROPERTY
METHOD M : BOOL
  P.x := 1;
  M := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM
`),
    ).toEqual([
      "Cannot access members of type 'P' directly — declare a variable of type 'P' first.",
    ]);
  });

  it("does not warn on a lowered getter of a REFERENCE TO property", () => {
    const r = compile(
      `TYPE ST_SENSOR_FRAME : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK AxisControl
VAR st : ST_SENSOR_FRAME; END_VAR
PROPERTY ST_AXIS_OUT : REFERENCE TO ST_SENSOR_FRAME
GET
  VAR t : ST_SENSOR_FRAME; END_VAR
  t.x := 1;
  ST_AXIS_OUT REF= st;
END_GET
END_PROPERTY
METHOD M_Read : INT
  ST_AXIS_OUT.x := 5;
  M_Read := ST_AXIS_OUT.x;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : AxisControl; END_VAR
f();
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    // A real METHOD's REFERENCE TO output still warns
    const real = compile(
      `FUNCTION_BLOCK H
METHOD MR : INT
VAR_OUTPUT o : REFERENCE TO DINT; END_VAR
MR := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : H; END_VAR
h();
END_PROGRAM
`,
    );
    expect(real.warnings.map((w) => w.message)).toEqual([
      "VAR_OUTPUT 'o' of 'H.MR' is a REFERENCE TO, which an output cannot be; declare it REF_TO or POINTER TO",
    ]);
  });
});
