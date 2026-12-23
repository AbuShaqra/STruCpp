// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 59: a VAR_IN_OUT REFERENCE TO T aliases the caller's REFERENCE TO
 * T itself (the C++ parameter is the reference), so a REF= in the callee
 * rebinds it. The argument was emitted as its target and failed g++. A
 * POINTER TO or REF_TO argument, and a FUNCTION_BLOCK or STRUCT of another
 * type (a derived one included), are refused; a T variable still binds a
 * temporary reference to it.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const CALLEES = `FUNCTION_BLOCK FBase
VAR_OUTPUT q : DINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBase
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_IN_OUT io : REFERENCE TO DINT; END_VAR
io := io + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
METHOD M : DINT
VAR_IN_OUT mv : REFERENCE TO DINT; END_VAR
M := mv;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Fn : DINT
VAR_IN_OUT v : REFERENCE TO DINT; END_VAR
Fn := v;
END_FUNCTION
FUNCTION Fref : DINT
VAR_IN_OUT v : REFERENCE TO FBase; END_VAR
Fref := v.q;
END_FUNCTION
`;

const program = (vars: string, body: string): string =>
  `${CALLEES}PROGRAM MAIN
VAR f : FB; h : H; x : DINT; n : DINT; ${vars} END_VAR
${body}
END_PROGRAM`;

const errors = (source: string): string[] =>
  compile(source).errors.map((e) => e.message);

describe("S20 item 59: REFERENCE TO given to a VAR_IN_OUT REFERENCE TO", () => {
  it("binds the reference itself for an FB, a function and a method", () => {
    const r = compile(
      program(
        "lr : REFERENCE TO DINT;",
        "lr REF= x; f(io := lr); n := Fn(v := lr); n := h.M(mv := lr);",
      ),
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("F.IO.bind(LR);");
    expect(r.cppCode).toContain("N = FN(LR);");
    expect(r.cppCode).toContain("N = H_.M(LR);");
  });

  it("binds a CONFIGURATION global reference's storage, as a shared global's in-out", () => {
    const r = compile(`${CALLEES}CONFIGURATION C
VAR_GLOBAL g : DINT; gr : REFERENCE TO DINT; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM a WITH T1 : MAIN;
PROGRAM b WITH T2 : P2;
END_RESOURCE
END_CONFIGURATION
PROGRAM MAIN
VAR_EXTERNAL g : DINT; gr : REFERENCE TO DINT; END_VAR
VAR f : FB; n : DINT; END_VAR
gr REF= g;
f(io := gr);
n := Fn(v := gr);
END_PROGRAM
PROGRAM P2
VAR_EXTERNAL g : DINT; END_VAR
g := g + 1;
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("F.IO.bind(GR->value);");
    expect(r.cppCode).toContain("N = FN(GR->value);");
    const warned = r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("refers to the shared global 'gr'"));
    expect(warned).toHaveLength(2);
  });

  it("binds a member reference itself", () => {
    const r =
      compile(`TYPE SR : STRUCT r : REFERENCE TO DINT; END_STRUCT END_TYPE
${program("s : SR;", "s.r REF= x; n := Fn(v := s.r); f(io := s.r);")}`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("N = FN(S.R);");
    expect(r.cppCode).toContain("F.IO.bind(S.R);");
  });

  it("keeps a variable of the target type bound through a temporary reference", () => {
    const r = compile(program("", "f(io := x); n := Fn(v := x);"));
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("decltype(F.IO)::value_type __io_0(X);");
    expect(r.cppCode).toMatch(/IEC_REFERENCE_TO<DINT_t> (__gio_\d+)\(X\);/);
  });

  it("refuses a POINTER TO, a REF_TO and another FUNCTION_BLOCK type", () => {
    expect(
      errors(
        program(
          "pr : REF_TO DINT; pp : POINTER TO DINT; d : FDer; rd : REFERENCE TO FDer;",
          "rd REF= d; n := Fn(v := pr); n := Fn(v := pp); n := Fref(v := rd); n := Fref(v := d);",
        ),
      ),
    ).toEqual([
      "VAR_IN_OUT 'v' of type REFERENCE TO DINT cannot be bound to 'pr', a REF_TO: pass the variable it points to",
      "VAR_IN_OUT 'v' of type REFERENCE TO DINT cannot be bound to 'pp', a POINTER TO: pass the variable it points to",
      "VAR_IN_OUT 'v' of type REFERENCE TO FBASE cannot be bound to 'rd', of type REFERENCE TO FDER: it refers only to a FBASE",
      "VAR_IN_OUT 'v' of type REFERENCE TO FBASE cannot be bound to 'd', of type FDER: it refers only to a FBASE",
    ]);
  });

  it("accepts a REFERENCE TO of the FUNCTION_BLOCK type itself", () => {
    const r = compile(
      program(
        "b : FBase; rb : REFERENCE TO FBase;",
        "rb REF= b; n := Fref(v := rb);",
      ),
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("N = FREF(RB);");
  });

  it("checks and binds a library METHOD's REFERENCE TO in-out", () => {
    const built = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LFB
METHOD LM : DINT
VAR_IN_OUT mv : REFERENCE TO DINT; END_VAR
LM := mv;
END_METHOD
END_FUNCTION_BLOCK`,
          fileName: "l.st",
        },
      ],
      { name: "l59", version: "1.0.0", namespace: "l59" },
    );
    expect(built.errors).toEqual([]);
    const lib: StlibArchive = loadStlibArchive(
      JSON.parse(JSON.stringify(built.archive)),
    );
    const source = (body: string): string => `PROGRAM MAIN
VAR f : LFB; x : DINT; lr : REFERENCE TO DINT; pr : REF_TO DINT; n : DINT; END_VAR
lr REF= x;
${body}
END_PROGRAM`;
    const r = compile(source("n := f.LM(mv := lr); n := f.LM(mv := x);"), {
      libraries: [lib],
    });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("N = F.LM(LR);");
    expect(r.cppCode).toMatch(/IEC_REFERENCE_TO<DINT_t> (__gio_\d+)\(X\);/);
    expect(
      compile(source("n := f.LM(mv := pr);"), { libraries: [lib] }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([
      "VAR_IN_OUT 'mv' of type REFERENCE TO DINT cannot be bound to 'pr', a REF_TO: pass the variable it points to",
    ]);
  });
});
