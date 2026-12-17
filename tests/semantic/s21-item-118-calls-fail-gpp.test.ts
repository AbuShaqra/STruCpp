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

  it("validates THIS and SUPER member calls and argument names", () => {
    expect(
      compile(
        `${C}FUNCTION_BLOCK FB
VAR c : C; cs : ARRAY[0..1] OF C; x : INT; END_VAR
METHOD M
THIS^.c(bogus := 1);
THIS.cs[0](i := 'abc');
THIS.cs[0](bogus := 1);
THIS.x(1);
THIS.nope(i := 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB; END_VAR f.M(); END_PROGRAM
`,
        { headerFileName: "generated.hpp", features: ["+self_caret"] },
      ).errors.map((e) => e.message),
    ).toEqual([
      "C has no input or output named BOGUS",
      "Cannot assign STRING to INT",
      "C has no input or output named BOGUS",
      "Cannot call 'THIS.x': it is a member that is not a function block instance, not a method",
      "Function block 'FB' has no method 'NOPE'",
    ]);
    expect(
      compile(
        `${C}FUNCTION_BLOCK B
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
METHOD M
SUPER^.nope(1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN VAR d : D; END_VAR d.M(); END_PROGRAM
`,
        { headerFileName: "generated.hpp", features: ["+self_caret"] },
      ).errors.map((e) => e.message),
    ).toEqual(["Function block 'B' has no method 'NOPE'"]);
  });

  it("parses THIS member calls in expressions and calls through a REFERENCE TO member", () => {
    const r = compile(
      `${C}FUNCTION_BLOCK FB
VAR cs : ARRAY[0..1] OF C; pc : POINTER TO C; r : REFERENCE TO C; END_VAR
METHOD M : INT
M := THIS^.cs[0].M();
M := THIS.cs[0].M();
M := THIS^.pc^.M();
THIS^.r(i := 2);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB; END_VAR f.M(); END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+self_caret"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("(*this).CS");
    expect(r.cppCode).toContain("iec_deref((*this).PC");
    expect(r.cppCode).toContain(
      'strucpp::iec_ref(this->R, "r", strucpp::iec_site{"FB.M"',
    );
  });

  it("keeps selectors on THIS/SUPER member-chain call results and checks reference calls", () => {
    const base = `INTERFACE I_C
METHOD Inc : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_C IMPLEMENTS I_C
VAR_OUTPUT n : INT; END_VAR
METHOD Self : I_C
Self := THIS^;
END_METHOD
METHOD Inc : INT
n := n + 1; Inc := n;
END_METHOD
END_FUNCTION_BLOCK
`;
    const r = compile(
      `${base}FUNCTION_BLOCK FB
VAR cs : ARRAY[0..1] OF FB_C; pc : POINTER TO FB_C; END_VAR
VAR_OUTPUT x : INT; END_VAR
METHOD Run
x := THIS^.cs[0].Self().Inc();
x := THIS.cs[1].Self().Inc();
x := THIS^.pc^.Self().Inc();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK B
VAR cb : ARRAY[0..1] OF FB_C; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
METHOD Run
SUPER^.cb[1].Self().Inc();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB; d : D; END_VAR f.Run(); d.Run(); END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+self_caret"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(".SELF()).INC();");
    expect(
      compile(
        `FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR PUBLIC r : REFERENCE TO C; END_VAR
METHOD M
THIS^.r(bogus := 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; r : REFERENCE TO C; END_VAR
f.M();
r(bogus := 1);
END_PROGRAM
`,
        { headerFileName: "generated.hpp", features: ["+self_caret"] },
      )
        .errors.map((e) => e.message)
        .sort(),
    ).toEqual([
      "C has no input or output named BOGUS",
      "C has no input or output named BOGUS",
    ]);
  });
});
