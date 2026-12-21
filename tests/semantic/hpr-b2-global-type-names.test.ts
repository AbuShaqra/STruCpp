// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * HPR Venice Phase B2: a global variable/instance may share its upper-cased
 * name with a TYPE or FUNCTION_BLOCK; declarations resolve the type and
 * expressions resolve the global.
 */
import { describe, it, expect } from "vitest";
import { resolve } from "node:path";
import { compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";

const PROFILE = resolve(__dirname, "../../dialects/twincat3.json");

const SOURCE = `TYPE E_step_init : (E_IDLE, E_RUN); END_TYPE
TYPE E_step_array : ARRAY[0..1] OF E_step_init; END_TYPE
FUNCTION_BLOCK FB_HMI
VAR PUBLIC x : INT := 3; END_VAR
VAR_INPUT add : INT := 1; END_VAR
x := x + add;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Derived EXTENDS FB_HMI
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_LogToFile
VAR PUBLIC y : INT := 4; END_VAR
METHOD Inc : INT
y := y + 1;
Inc := y;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  e : E_step_init;
  b : BOOL;
  r : INT;
  arr : ARRAY[0..1] OF E_step_init;
  buf : E_step_array;
  f : FB_HMI;
  d : FB_Derived;
  g : FB_LogToFile;
END_VAR
e := E_step_init#E_RUN;
e_step_init := e;
b := e_step_init = E_step_init#E_RUN;
arr[0] := e_step_init;
buf[1] := e_step_init;
fb_hmi.x := 7;
fb_hmi(add := 2);
GVL_Mode.e_step_init := E_step_init#E_IDLE;
GVL_System.fb_hmi(3);
GVL_System.fb_logToFile.Inc();
fb_logToFile.y := 5;
f := fb_hmi;
g := fb_logToFile;
r := GVL_Mode.e_step_init + GVL_System.fb_hmi.x + GVL_System.fb_logToFile.y;
END_PROGRAM`;

const GVL_MODE = `VAR_GLOBAL
e_step_init : E_step_init;
END_VAR`;
const GVL_SYSTEM = `VAR_GLOBAL
fb_hmi : FB_HMI;
fb_logToFile : FB_LogToFile;
END_VAR`;

const OPTIONS = {
  headerFileName: "generated.hpp",
  fileName: "Main.st",
  features: ["+named_global_lists"],
  additionalSources: [
    {
      fileName: "GVL_Mode.st",
      source: GVL_MODE,
      globalListName: "GVL_Mode",
    },
    {
      fileName: "GVL_System.st",
      source: GVL_SYSTEM,
      globalListName: "GVL_System",
    },
  ],
};

describe("HPR B2: global variable and type/FB names", () => {
  it("resolves type references and value references for all three patterns", () => {
    const result = compile(SOURCE, OPTIONS);
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain(
      "enum class E_STEP_INIT : INT_t { E_IDLE, E_RUN };",
    );
    expect(result.headerCode).toContain(
      "inline IEC_E_STEP_INIT E_STEP_INIT_{};",
    );
    expect(result.headerCode).toContain("class FB_HMI {");
    expect(result.headerCode).toContain("class FB_DERIVED : public FB_HMI");
    expect(result.headerCode).toContain("inline FB_HMI FB_HMI_{};");
    expect(result.headerCode).toContain("inline FB_LOGTOFILE FB_LOGTOFILE_{};");
    expect(result.cppCode).toContain("E_STEP_INIT_");
    expect(result.cppCode).toContain("FB_HMI_");
    expect(result.cppCode).toContain("FB_LOGTOFILE_");
    expect(result.cppCode).toContain("FB_HMI_.X");
    expect(result.cppCode).toContain("FB_LOGTOFILE_.INC()");
  });

  it("accepts the same names under the TwinCAT profile", () => {
    const result = compile(SOURCE, {
      ...OPTIONS,
      dialectFiles: [PROFILE],
      dialectIO: nodeDialectIO,
    });
    expect(result.errors).toEqual([]);
  });

  it("keeps duplicate global variables as an error", () => {
    const result = compile(
      `VAR_GLOBAL g : INT; g : INT; END_VAR
PROGRAM Main END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      "Symbol 'g' already defined in scope 'global'",
    ]);
  });

  it("does not treat typed literals or SIZEOF(type) as global reads", () => {
    const result = compile(
      `TYPE T : (X, Y); END_TYPE
TYPE E_step_init : (E_IDLE, E_RUN); END_TYPE
FUNCTION MakeTyped : T
MakeTyped := T#Y;
END_FUNCTION
FUNCTION MakeStep : E_step_init
MakeStep := E_step_init#E_RUN;
END_FUNCTION
VAR_GLOBAL
  t : T := MakeTyped();
  e_step_init : E_step_init := MakeStep();
  e_size : ULINT := SIZEOF(E_step_init);
END_VAR
PROGRAM Main
VAR
  r : T;
  s : ULINT;
END_VAR
r := t;
s := e_size;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
  });

  it("does not treat type-qualified enum members as global reads", () => {
    const result = compile(
      `TYPE T : (X, Y); END_TYPE
FUNCTION MakeDot : T
MakeDot := T.X;
END_FUNCTION
VAR_GLOBAL t : T := MakeDot(); END_VAR
PROGRAM Main
VAR r : T; END_VAR
r := t;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
  });
});
