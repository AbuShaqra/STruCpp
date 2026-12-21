// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Global type/value namespace separation backend: a global sharing a TYPE/FB name is emitted
 * under a trailing-underscore C++ name, including beside runtime collisions.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

describe("Global type/value namespace separation: C++ names of globals sharing a TYPE/FB name", () => {
  it("renames enum, FB and FB-instance globals without touching the types", () => {
    const result = compile(
      `TYPE E_MODE : (E_IDLE, E_RUN); END_TYPE
FUNCTION_BLOCK FB_PANEL
VAR PUBLIC x : INT := 3; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_LOGGER
VAR PUBLIC y : INT := 4; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL
  e_mode : E_MODE;
  fb_panel : FB_PANEL;
  fb_logger : FB_LOGGER;
END_VAR
PROGRAM Main
VAR r : INT; END_VAR
r := e_mode + fb_panel.x + fb_logger.y;
fb_panel();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain(
      "enum class E_MODE : INT_t { E_IDLE, E_RUN };",
    );
    expect(result.headerCode).toContain(
      "inline IEC_E_MODE E_MODE_{};",
    );
    expect(result.headerCode).toContain("class FB_PANEL {");
    expect(result.headerCode).toContain("inline FB_PANEL FB_PANEL_{};");
    expect(result.headerCode).toContain("class FB_LOGGER {");
    expect(result.headerCode).toContain("inline FB_LOGGER FB_LOGGER_{};");
    expect(result.cppCode).toContain("R = ");
    expect(result.cppCode).toContain("E_MODE_");
    expect(result.cppCode).toContain("FB_PANEL_.X");
    expect(result.cppCode).toContain("FB_LOGGER_.Y");
    expect(result.cppCode).toContain("FB_PANEL_();");
  });

  it("keeps runtime-colliding TYPE and global names distinct", () => {
    const result = compile(
      `FUNCTION_BLOCK Sub
VAR_OUTPUT q : INT; END_VAR
q := 9;
END_FUNCTION_BLOCK
VAR_GLOBAL sub : Sub; END_VAR
PROGRAM Main
VAR f : Sub; r : INT; END_VAR
f := sub;
f();
r := sub.q;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("class SUB_ {");
    expect(result.headerCode).toContain("inline SUB_ SUB__{};");
    expect(result.cppCode).toContain("SUB__");
    expect(result.cppCode).toContain("SUB__.Q");
  });
});
