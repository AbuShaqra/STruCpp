// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Global type/value namespace separation: a global variable/instance may share its upper-cased
 * name with a TYPE or FUNCTION_BLOCK; declarations resolve the type and
 * expressions resolve the global.
 */
import { describe, it, expect } from "vitest";
import { resolve } from "node:path";
import { compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";

const PROFILE = resolve(__dirname, "../../dialects/twincat3.json");

const SOURCE = `TYPE E_MODE : (E_IDLE, E_RUN); END_TYPE
TYPE E_MODEARRAY : ARRAY[0..1] OF E_MODE; END_TYPE
FUNCTION_BLOCK FB_PANEL
VAR PUBLIC x : INT := 3; END_VAR
VAR_INPUT add : INT := 1; END_VAR
x := x + add;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Derived EXTENDS FB_PANEL
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_LOGGER
VAR PUBLIC y : INT := 4; END_VAR
METHOD Inc : INT
y := y + 1;
Inc := y;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  e : E_MODE;
  b : BOOL;
  r : INT;
  arr : ARRAY[0..1] OF E_MODE;
  buf : E_MODEARRAY;
  f : FB_PANEL;
  d : FB_Derived;
  g : FB_LOGGER;
END_VAR
e := E_MODE#E_RUN;
e_mode := e;
b := e_mode = E_MODE#E_RUN;
arr[0] := e_mode;
buf[1] := e_mode;
fb_panel.x := 7;
fb_panel(add := 2);
GVL_State.e_mode := E_MODE#E_IDLE;
GVL_Devices.fb_panel(add := 3);
GVL_Devices.fb_logger.Inc();
fb_logger.y := 5;
f := fb_panel;
g := fb_logger;
r := GVL_State.e_mode + GVL_Devices.fb_panel.x + GVL_Devices.fb_logger.y;
END_PROGRAM`;

const GVL_STATE = `VAR_GLOBAL
e_mode : E_MODE;
END_VAR`;
const GVL_DEVICES = `VAR_GLOBAL
fb_panel : FB_PANEL;
fb_logger : FB_LOGGER;
END_VAR`;

const OPTIONS = {
  headerFileName: "generated.hpp",
  fileName: "Main.st",
  features: ["+named_global_lists"],
  additionalSources: [
    {
      fileName: "GVL_State.st",
      source: GVL_STATE,
      globalListName: "GVL_State",
    },
    {
      fileName: "GVL_Devices.st",
      source: GVL_DEVICES,
      globalListName: "GVL_Devices",
    },
  ],
};

describe("Global type/value namespace separation: global variable and type/FB names", () => {
  it("resolves type references and value references for all three patterns", () => {
    const result = compile(SOURCE, OPTIONS);
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain(
      "enum class E_MODE : INT_t { E_IDLE, E_RUN };",
    );
    expect(result.headerCode).toContain(
      "inline IEC_E_MODE E_MODE_{};",
    );
    expect(result.headerCode).toContain("class FB_PANEL {");
    expect(result.headerCode).toContain("class FB_DERIVED : public FB_PANEL");
    expect(result.headerCode).toContain("inline FB_PANEL FB_PANEL_{};");
    expect(result.headerCode).toContain("inline FB_LOGGER FB_LOGGER_{};");
    expect(result.cppCode).toContain("E_MODE_");
    expect(result.cppCode).toContain("FB_PANEL_");
    expect(result.cppCode).toContain("FB_LOGGER_");
    expect(result.cppCode).toContain("FB_PANEL_.X");
    expect(result.cppCode).toContain("FB_LOGGER_.INC()");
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
TYPE E_MODE : (E_IDLE, E_RUN); END_TYPE
FUNCTION MakeTyped : T
MakeTyped := T#Y;
END_FUNCTION
FUNCTION MakeStep : E_MODE
MakeStep := E_MODE#E_RUN;
END_FUNCTION
VAR_GLOBAL
  t : T := MakeTyped();
  e_mode : E_MODE := MakeStep();
  e_size : ULINT := SIZEOF(E_MODE);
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
