// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * HPR Venice Phase B2 backend: a global sharing a TYPE/FB name is emitted
 * under a trailing-underscore C++ name, including beside runtime collisions.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

describe("HPR B2: C++ names of globals sharing a TYPE/FB name", () => {
  it("renames enum, FB and FB-instance globals without touching the types", () => {
    const result = compile(
      `TYPE E_step_init : (E_IDLE, E_RUN); END_TYPE
FUNCTION_BLOCK FB_HMI
VAR PUBLIC x : INT := 3; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_LogToFile
VAR PUBLIC y : INT := 4; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL
  e_step_init : E_step_init;
  fb_hmi : FB_HMI;
  fb_logToFile : FB_LogToFile;
END_VAR
PROGRAM Main
VAR r : INT; END_VAR
r := e_step_init + fb_hmi.x + fb_logToFile.y;
fb_hmi();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain(
      "enum class E_STEP_INIT : INT_t { E_IDLE, E_RUN };",
    );
    expect(result.headerCode).toContain(
      "inline IEC_E_STEP_INIT E_STEP_INIT_{};",
    );
    expect(result.headerCode).toContain("class FB_HMI {");
    expect(result.headerCode).toContain("inline FB_HMI FB_HMI_{};");
    expect(result.headerCode).toContain("class FB_LOGTOFILE {");
    expect(result.headerCode).toContain("inline FB_LOGTOFILE FB_LOGTOFILE_{};");
    expect(result.cppCode).toContain("R = ");
    expect(result.cppCode).toContain("E_STEP_INIT_");
    expect(result.cppCode).toContain("FB_HMI_.X");
    expect(result.cppCode).toContain("FB_LOGTOFILE_.Y");
    expect(result.cppCode).toContain("FB_HMI_();");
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
