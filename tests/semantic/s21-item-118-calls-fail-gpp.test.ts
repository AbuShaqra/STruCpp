// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 118: calls that failed g++ (`THIS^.c(i := 2)`, `THIS^.cs[0](...)`)
 * and the parse gaps `kps^.fa[1]()`, `kh.pc^()`, `SUPER^.cb[1].M()`.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const C = `FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
M := i;
END_METHOD
o := i;
END_FUNCTION_BLOCK
`;

describe("S21 item 118: calls that failed g++", () => {
  it("generates a mangled member call for THIS^.c and an array element call for THIS^.cs[0]", () => {
    const r = compile(
      `${C}FUNCTION_BLOCK FB
VAR c : C; cs : ARRAY[0..1] OF C; END_VAR
METHOD M
THIS^.c(i := 2);
THIS^.cs[0](i := 3);
THIS.cs[1](i := 4);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB; END_VAR f.M(); END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+self_caret"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("this->C_.I = 2;");
    expect(r.cppCode).toContain("this->C_();");
    expect(r.cppCode).toContain(").CS,");
    expect(r.cppCode).toContain(".I = 3;");
    expect(r.cppCode).toContain(".I = 4;");
  });

  it("parses and compiles calls on pointer and SUPER member chains", () => {
    expect(
      compile(
        `${C}TYPE S : STRUCT fa : ARRAY[0..1] OF C; END_STRUCT END_TYPE
PROGRAM MAIN
VAR kps : POINTER TO S; END_VAR
kps^.fa[1](i := 3);
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      ).errors,
    ).toEqual([]);
    expect(
      compile(
        `${C}FUNCTION_BLOCK H
VAR PUBLIC pc : POINTER TO C; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR kh : H; END_VAR
kh.pc^(i := 4);
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      ).errors,
    ).toEqual([]);
    const superCall = compile(
      `${C}FUNCTION_BLOCK B
VAR cb : ARRAY[0..1] OF C; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
METHOD M : INT
M := SUPER^.cb[1].M();
SUPER^.cb[0].M();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN VAR d : D; END_VAR d(); END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+self_caret"] },
    );
    expect(superCall.errors).toEqual([]);
    expect(superCall.cppCode).toContain("static_cast<B&>(*this).CB");
  });
});
