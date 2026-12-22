// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * PROGRAM VAR_IN_OUT bound by named and positional call arguments under
 * program_methods: type-checked, passed by reference and captured outputs
 * keep the FB call rules.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";

const ON = { features: ["+program_methods"] };

const SRC = `TYPE ST : STRUCT x : INT; END_STRUCT END_TYPE
TYPE ST2 : STRUCT y : INT; END_STRUCT END_TYPE
PROGRAM P
VAR_IN_OUT state : ST; arr : ARRAY[0..1] OF INT; a, b : INT; END_VAR
VAR_OUTPUT done : BOOL; END_VAR
state.x := state.x + 1;
arr[0] := a;
done := b > 0;
END_PROGRAM
PROGRAM MAIN
VAR g : ST; o : ST2; arr : ARRAY[0..1] OF INT; a, b : INT; ok : BOOL;
  d : DINT; END_VAR
VAR CONSTANT cn : INT := 1; END_VAR
`;

const BODY_LINE = SRC.split("\n").length;
const at = (e: { line: number; column: number; message: string }): string =>
  `${e.line}:${e.column}: ${e.message}`;

function diagnostics(
  body: string,
  options: Parameters<typeof compile>[1] = {},
) {
  const r = compile(`${SRC}${body}\nEND_PROGRAM\n`, {
    headerFileName: "generated.hpp",
    ...options,
  });
  return {
    errors: r.errors.map(at),
    warnings: r.warnings.map(at),
    cpp: r.cppCode,
  };
}

describe("PROGRAM VAR_IN_OUT call arguments", () => {
  it("binds named and positional in-outs by reference and keeps output captures", () => {
    const named = diagnostics("P(state := g, arr := arr, a := a, b := b);", ON);
    expect(named.errors).toEqual([]);
    expect(named.warnings).toEqual([]);
    expect(named.cpp).toContain("__program_P.STATE.bind(G);");
    expect(named.cpp).toContain("__program_P.ARR.bind(ARR);");
    expect(named.cpp).toContain("__program_P.A.bind(A);");

    const capture = diagnostics(
      "P(state := g, arr := arr, a := a, b := b, done => ok);",
      ON,
    );
    expect(capture.errors).toEqual([]);
    expect(capture.cpp).toContain("OK = __program_P.DONE;");

    const positional = diagnostics("P(g, arr, a, b);", ON);
    expect(positional.errors).toEqual([]);
    expect(positional.cpp).toContain("__program_P.STATE.bind(G);");
  });

  it("type-checks an in-out argument and refuses constants and expressions", () => {
    expect(
      diagnostics("P(state := o, arr := arr, a := a, b := b);", ON).errors,
    ).toEqual([
      `${BODY_LINE}:12: Cannot assign ST2 to parameter 'state' of type ST`,
    ]);
    expect(
      diagnostics("P(state := g, arr := arr, a := a, b := cn);", ON).errors,
    ).toEqual([
      `${BODY_LINE}:40: VAR_IN_OUT 'b' must be bound to a variable, not the constant 'cn'`,
    ]);
    expect(
      diagnostics("P(state := g, arr := arr, a := a, b := 5);", ON).errors,
    ).toEqual([
      `${BODY_LINE}:40: VAR_IN_OUT 'b' must be bound to a variable, not a literal`,
    ]);
    expect(
      diagnostics("P(state := g, arr := arr, a := d, b := b);", ON).errors,
    ).toEqual([]);
    expect(
      diagnostics("P(state := g, arr := arr, a := d, b := b);", ON).warnings,
    ).toEqual([
      `${BODY_LINE}:32: VAR_IN_OUT 'a' of type INT is bound to a variable of type DINT; it is passed by copy-in / copy-out, not by reference`,
    ]);
  });

  it("omits an in-out with the FB call warning rule", () => {
    const omitted = diagnostics("P(state := g, arr := arr, a := a);", ON);
    expect(omitted.errors).toEqual([]);
    expect(omitted.warnings).toEqual([
      `${BODY_LINE}:1: VAR_IN_OUT 'b' is not assigned in this call; the call keeps the binding of the previous call`,
    ]);
  });

  it("refuses a call to the program without program_methods", () => {
    expect(
      diagnostics("P(state := g, arr := arr, a := a, b := b);", {
        dialect: "iec-3",
      }).errors,
    ).toEqual([
      `${BODY_LINE}:1: a call of PROGRAM P from another POU needs the feature program_methods`,
    ]);
  });
});

const INSTANCE_SRC = `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
  io := io + x;
  o := io;
END_PROGRAM
PROGRAM R
VAR_INPUT r : REFERENCE TO INT; x : INT; END_VAR
END_PROGRAM
PROGRAM MAIN
VAR p : P; r : R; g : INT := 1; d : DINT := 2; ok : INT; END_VAR
VAR CONSTANT cn : INT := 4; END_VAR
`;

const INSTANCE_LINE = INSTANCE_SRC.split("\n").length;

describe("PROGRAM-typed variable call arguments", () => {
  function run(body: string, options: Parameters<typeof compile>[1] = {}) {
    const r = compile(`${INSTANCE_SRC}${body}\nEND_PROGRAM\n`, {
      headerFileName: "generated.hpp",
      ...options,
    });
    return {
      errors: r.errors.map(at),
      warnings: r.warnings.map(at),
      cpp: r.cppCode,
    };
  }

  it("binds mixed named and positional arguments to free slots by reference", () => {
    const r = run("p(x := 3, g, o => ok); r(x := 1, g);");
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.cpp).toContain(".IO.bind(G);");
    expect(r.cpp).toContain("OK = ");
  });

  it("refuses a literal, constant or wrongly typed positional in-out", () => {
    expect(run("p(x := 3, 5);").errors).toEqual([
      `${INSTANCE_LINE}:11: VAR_IN_OUT 'io' must be bound to a variable, not a literal`,
    ]);
    expect(run("p(x := 3, cn);").errors).toEqual([
      `${INSTANCE_LINE}:11: VAR_IN_OUT 'io' must be bound to a variable, not the constant 'cn'`,
    ]);
    const wrong = run("p(x := 3, d);");
    expect(wrong.errors).toEqual([]);
    expect(wrong.warnings).toEqual([
      `${INSTANCE_LINE}:11: VAR_IN_OUT 'io' of type INT is bound to a variable of type DINT; it is passed by copy-in / copy-out, not by reference`,
    ]);
  });

  it("checks a REFERENCE TO input in a mixed named and positional call", () => {
    expect(run("r(x := 1, 5);").errors).toEqual([
      `${INSTANCE_LINE}:11: REFERENCE TO input 'R' needs a variable to refer to, not an expression`,
    ]);
  });
});

const CALL_SRC = `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT a : INT; END_VAR
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
END_PROGRAM
FUNCTION_BLOCK Base
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR PUBLIC q : P; END_VAR
METHOD M
VAR v : INT := 2; END_VAR
  THIS.q(a := 1, v);
  SUPER.p(a := 1, v);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p : P; h : FB; fbs : ARRAY[0..1] OF FB; rb : REFERENCE TO FB;
  g : INT := 1; x : INT; END_VAR
`;

const CALL_LINE = CALL_SRC.split("\n").length;

function runCall(body: string) {
  const r = compile(`${CALL_SRC}${body}\nEND_PROGRAM\n`, {
    headerFileName: "generated.hpp",
  });
  return {
    errors: r.errors.map(at),
    warnings: r.warnings.map(at),
    cpp: r.cppCode,
  };
}

function runInMethod(call: string) {
  const src = `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT a : INT; END_VAR
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
END_PROGRAM
FUNCTION_BLOCK Base
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR PUBLIC q : P; END_VAR
METHOD M
VAR v : INT := 2; END_VAR
  ${call}
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
END_PROGRAM
`;
  const r = compile(src, { headerFileName: "generated.hpp" });
  return {
    errors: r.errors.map(at),
    warnings: r.warnings.map(at),
    line: src.split("\n").findIndex((l) => l.includes(call)) + 1,
  };
}

describe("PROGRAM call positional slots with VAR_IN_OUT and VAR_INPUT CONSTANT", () => {
  it("binds a positional argument to VAR_IN_OUT before a later CONSTANT input", () => {
    const r = runCall(
      "p(a := 1, g); h.p(a := 1, g); fbs[0].p(a := 1, g); rb.p(a := 1, g);",
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("still refuses a positional or named write to VAR_INPUT CONSTANT", () => {
    for (const [call, receiver] of [
      ["p(a := 1, g, 5);", "p"],
      ["h.p(a := 1, g, 5);", "h.p"],
      ["fbs[0].p(a := 1, g, 5);", "fbs[...].p"],
      ["rb.p(a := 1, g, 5);", "rb.p"],
      ["p(kc := 4);", "p"],
    ]) {
      const messages = runCall(call).errors.map((m) =>
        m.replace(/^\d+:\d+: /, ""),
      );
      expect(messages, call).toEqual([
        `Cannot assign to CONSTANT variable '${receiver}.kc'`,
      ]);
    }
  });

  it("refuses external access to a program-typed variable's VAR_IN_OUT", () => {
    const err = `'io' is a VAR_IN_OUT of PROGRAM 'P'; from outside it is bound in the call, not accessed through the instance`;
    expect(runCall("p.io := 5;").errors).toEqual([`${CALL_LINE}:1: ${err}`]);
    expect(runCall("x := p.io;").errors).toEqual([`${CALL_LINE}:6: ${err}`]);
    expect(runCall("x := h.p.io;").errors.some((e) => e.endsWith(err))).toBe(
      true,
    );
  });

  it("refuses external VAR_IN_OUT access through every test-file path", () => {
    const source = `TYPE ST : STRUCT
  p : P;
  rparr : ARRAY[0..1] OF POINTER TO P;
END_STRUCT END_TYPE
PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR x : INT; END_VAR
END_PROGRAM
FUNCTION_BLOCK FB
VAR PUBLIC p : P; END_VAR
VAR PUBLIC pp : P; END_VAR
VAR PUBLIC s : ST; END_VAR
VAR PUBLIC ptr : POINTER TO P; END_VAR
VAR PUBLIC rf : REF_TO P; END_VAR
VAR PUBLIC rparr : ARRAY[0..1] OF POINTER TO P; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
END_PROGRAM
`;
    const compiled = compile(source, { headerFileName: "generated.hpp" });
    expect(compiled.errors).toEqual([]);
    const parsed = parseTestFile(
      `TEST 'a'
VAR
  p : P; h : FB; fbs : ARRAY[0..1] OF FB; rb : REFERENCE TO FB;
  parr : ARRAY[0..1] OF P; rfp : REF_TO P; pp : POINTER TO P;
  parrPtr : ARRAY[0..1] OF POINTER TO P; ps : POINTER TO ST;
  s : ST; x : INT;
END_VAR
p.io := 5;
x := p.io;
h.pp.io := 5;
x := h.pp.io;
fbs[0].p.io := 5;
rb.p.io := 5;
parr[0].io := 5;
x := parr[0].io;
P.io := 5;
x := P.io;
x := rfp^.io;
rfp^.io := 5;
x := pp^.io;
pp^.io := 5;
x := h.s.p.io;
x := s.p.io;
x := h.ptr^.io;
h.ptr^.io := 5;
x := h.rf^.io;
h.rf^.io := 5;
x := rb.ptr^.io;
rb.ptr^.io := 5;
x := parrPtr[0]^.io;
parrPtr[0]^.io := 5;
x := s.rparr[0]^.io;
x := h.rparr[0]^.io;
x := ps^.rparr[0]^.io;
END_TEST`,
      "t.test.st",
      {},
    );
    expect(parsed.errors).toEqual([]);
    const messages = analyzeTestFile(
      parsed.testFile!,
      compiled.symbolTables!,
      compiled.ast,
    ).errors.map((e) => e.message);
    const msg = `'io' is a VAR_IN_OUT of PROGRAM 'P'; from outside it is bound in the call, not accessed through the instance`;
    expect(messages).toEqual(Array.from({ length: 27 }, () => msg));
  });

  it("type-checks THIS, SUPER, member, array and reference program-typed calls", () => {
    const lit = "VAR_IN_OUT 'io' must be bound to a variable, not a literal";
    for (const [call, line] of [
      ["THIS.q(a := 1, 5);", runInMethod("THIS.q(a := 1, 5);").line],
      ["SUPER.p(a := 1, 5);", runInMethod("SUPER.p(a := 1, 5);").line],
      ["h.p(a := 1, 5);", CALL_LINE],
      ["fbs[0].p(a := 1, 5);", CALL_LINE],
      ["rb.p(a := 1, 5);", CALL_LINE],
    ] as Array<[string, number]>) {
      const r =
        call.startsWith("THIS") || call.startsWith("SUPER")
          ? runInMethod(call)
          : runCall(call);
      expect(r.errors.join("\n"), call).toContain(`${line}:`);
      expect(
        r.errors.some((e) => e.includes(lit)),
        call,
      ).toBe(true);
    }
    const omittedKeep = (r: { warnings: string[]; line: number }): string[] =>
      r.warnings
        .filter(
          (w) =>
            w.includes("VAR_IN_OUT 'io' is not assigned in this call") &&
            w.endsWith(
              "VAR_IN_OUT 'io' is not assigned in this call; the call keeps the binding of the previous call",
            ),
        )
        .map((w) => w.split(": ")[0]!);
    expect(omittedKeep(runInMethod("THIS.q(a := 1);"))).toEqual([
      `${runInMethod("THIS.q(a := 1);").line}:3`,
    ]);
    expect(omittedKeep(runInMethod("SUPER.p(a := 1);"))).toEqual([
      `${runInMethod("SUPER.p(a := 1);").line}:3`,
    ]);
    expect(
      omittedKeep({ ...runCall("h.p(a := 1);"), line: CALL_LINE }),
    ).toEqual([`${CALL_LINE}:1`]);
    expect(
      omittedKeep({ ...runCall("fbs[0].p(a := 1);"), line: CALL_LINE }),
    ).toEqual([`${CALL_LINE}:1`]);
    expect(
      omittedKeep({ ...runCall("rb.p(a := 1);"), line: CALL_LINE }),
    ).toEqual([`${CALL_LINE}:1`]);
  });
});

const VALUE_SRC = `PROGRAM P
VAR_INPUT x : INT := 1; END_VAR
END_PROGRAM
FUNCTION_BLOCK Base
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR PUBLIC q : P; END_VAR
METHOD M
VAR loc : P; r : INT; END_VAR
  r := loc(x := 1);
  r := THIS.q(x := 1);
  r := SUPER.p(x := 1);
  r := SUPER^.p(x := 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p : P; rp : REFERENCE TO P; h : FB; fbs : ARRAY[0..1] OF FB;
  rb : REFERENCE TO FB; r : INT; b : BOOL; END_VAR
r := p(x := 1);
r := rp();
r := h.p(x := 1);
r := fbs[0].p(x := 1);
r := rb.p(x := 1);
IF h.p(x := 1) THEN b := TRUE; END_IF;
END_PROGRAM
`;

describe("PROGRAM member calls in value and condition contexts", () => {
  it("refuses value contexts across THIS, SUPER, member, array and reference paths", () => {
    const r = compile(VALUE_SRC, { headerFileName: "generated.hpp" });
    const expected = "PROGRAM P has no result: call it as a statement";
    expect(r.errors.map((e) => e.message)).toEqual(
      Array.from({ length: 10 }, () => expected),
    );
  });

  it("keeps statement calls working on the same paths", () => {
    const r = compile(
      `PROGRAM P
VAR_INPUT x : INT := 1; END_VAR
END_PROGRAM
FUNCTION_BLOCK Base
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR PUBLIC q : P; END_VAR
METHOD M
  VAR loc : P; END_VAR
  loc(x := 1);
  THIS.q(x := 1);
  SUPER.p(x := 1);
  SUPER^.p(x := 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p : P; rp : REFERENCE TO P; h : FB;
  fbs : ARRAY[0..1] OF FB; rb : REFERENCE TO FB; END_VAR
p(x := 1);
rp();
h.p(x := 1);
fbs[0].p(x := 1);
rb.p(x := 1);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
  });
});

const CALL_ARGS_SRC = `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
END_PROGRAM
FUNCTION_BLOCK Base
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR PUBLIC q : P; END_VAR
METHOD M
VAR g : INT; END_VAR
  THIS.q(x := 1, g, zz := 9);
  SUPER.p(x := 1, g, 7);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p : P; g : INT; h : FB; fbs : ARRAY[0..1] OF FB;
  rb : REFERENCE TO FB; END_VAR
p(x := 1, g, zz := 9);
p(x := 1, g, 7);
h.p(x := 1, g, zz := 9);
fbs[0].p(x := 1, g, zz := 9);
rb.p(x := 1, g, zz := 9);
END_PROGRAM
`;

describe("PROGRAM call argument names and arity", () => {
  it("refuses unknown named arguments and extra positional arguments on program calls", () => {
    const r = compile(CALL_ARGS_SRC, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([
      "PROGRAM P has no VAR_INPUT or VAR_IN_OUT 'ZZ'",
      "too many arguments in the call of PROGRAM P",
      "PROGRAM P has no VAR_INPUT or VAR_IN_OUT 'ZZ'",
      "PROGRAM P has no VAR_INPUT or VAR_IN_OUT 'ZZ'",
      "PROGRAM P has no VAR_INPUT or VAR_IN_OUT 'ZZ'",
      "PROGRAM P has no VAR_INPUT or VAR_IN_OUT 'ZZ'",
      "too many arguments in the call of PROGRAM P",
    ]);
  });

  it("accepts valid named, positional, in-out and output forms", () => {
    const r = compile(
      `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
END_PROGRAM
FUNCTION_BLOCK Base
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR PUBLIC q : P; END_VAR
METHOD M
VAR g : INT; END_VAR
  THIS.q(x := 1, g);
  SUPER.p(g, x := 1, o => g);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p : P; g : INT; h : FB; out : INT; END_VAR
p(x := 1, g, o => out);
h.p(g, x := 1);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
  });

  it("refuses a program body call through an FB VAR_OUTPUT member", () => {
    const r = compile(
      `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT x : INT; END_VAR
END_PROGRAM
FUNCTION_BLOCK FB
VAR_OUTPUT p : P; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR h : FB; g : INT; END_VAR
h.p(x := 1, g);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'P' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written",
    ]);
  });
});

const METHOD_CHAIN_PTR_SRC = `PROGRAM P
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT pOut : POINTER TO INT; END_VAR
END_PROGRAM
FUNCTION_BLOCK Inner
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR PUBLIC inner : Inner; END_VAR
METHOD M
VAR w : DINT; g : INT; END_VAR
  THIS.inner.p(pOut => w);
  THIS.inner.p(x := ADR(g));
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR fbs : ARRAY[0..1] OF FB; pfb : POINTER TO FB; w : DINT; g : INT;
  h : FB; END_VAR
fbs[0].inner.p(pOut => w);
pfb^.inner.p(pOut => w);
fbs[0].inner.p(x := ADR(g));
pfb^.inner.p(x := ADR(g));
END_PROGRAM
`;

const OUT_PTR = `The output 'pOut' gives a 64-bit address, which DINT cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT`;
const ADR_INT = `ADR gives a 64-bit address, which INT cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT`;

describe("Method-chain PROGRAM call address checks and member write paths", () => {
  it("checks ADR inputs and POINTER outputs for method-chain program calls", () => {
    const r = compile(METHOD_CHAIN_PTR_SRC, {
      headerFileName: "generated.hpp",
    });
    expect(r.errors.map((e) => e.message)).toEqual([
      OUT_PTR,
      OUT_PTR,
      ADR_INT,
      ADR_INT,
      OUT_PTR,
      ADR_INT,
    ]);
  });

  it("refuses calls through nested FB VAR_OUTPUT members and array elements", () => {
    const r = compile(
      `TYPE ST : STRUCT p : P; END_STRUCT END_TYPE
PROGRAM P
VAR_INPUT x : INT; END_VAR
END_PROGRAM
FUNCTION_BLOCK Inner
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_OUTPUT s : ST; END_VAR
VAR_OUTPUT inner : Inner; END_VAR
VAR_OUTPUT arr : ARRAY[0..1] OF P; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR h : FB; END_VAR
h.s.p(x := 1);
h.inner.p(x := 1);
h.arr[0](x := 1);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'s' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written",
      "'INNER' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written",
      "'arr' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written",
    ]);
  });

  it("still allows program calls through FB VAR_INPUT and PUBLIC members", () => {
    const r = compile(
      `PROGRAM P
VAR_INPUT x : INT; END_VAR
END_PROGRAM
FUNCTION_BLOCK FBIn
VAR_INPUT p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBPub
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR fbIn : FBIn; fbPub : FBPub; END_VAR
fbIn.p(x := 1);
fbPub.p(x := 1);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
  });

  it("claims omitted named slots before positional arguments in program calls", () => {
    const r = compile(
      `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT a : INT; END_VAR
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
END_PROGRAM
PROGRAM MAIN
VAR p : P; g : INT := 1; END_VAR
p(io := , g);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "VAR_IN_OUT 'io' is not assigned in this call; the call keeps the binding of the previous call",
    ]);
    expect(r.cppCode).toContain("P_.A = G;");
    expect(r.cppCode).not.toContain("P_.IO.bind(G)");

    const bare = compile(
      `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT a : INT; END_VAR
END_PROGRAM
PROGRAM MAIN
VAR g : INT; END_VAR
P(io := , 5);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+program_methods"] },
    );
    expect(bare.errors).toEqual([]);
    expect(bare.errors.some((e) => e.message.includes("VAR_IN_OUT 'io'"))).toBe(
      false,
    );
  });
});

describe("Omitted named argument slots across call paths", () => {
  it("claims omitted program input slots before positional CONSTANT inputs", () => {
    const r = compile(
      `PROGRAM P1
VAR_INPUT a : INT; END_VAR
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
END_PROGRAM
PROGRAM P2
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
VAR_INPUT x : INT; END_VAR
END_PROGRAM
FUNCTION_BLOCK Inner
VAR PUBLIC p1 : P1; p2 : P2; END_VAR
METHOD M
VAR g : INT := 1; END_VAR
  THIS.p1(a := , 5);
  THIS.p2(kc := , g);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR PUBLIC inner : Inner; END_VAR
VAR PUBLIC arr : ARRAY[0..1] OF P1; END_VAR
METHOD M
VAR g : INT := 1; END_VAR
  THIS.inner.p1(a := , 5);
  THIS.inner.p2(kc := , g);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p1 : P1; p2 : P2; h : FB; g : INT := 1; END_VAR
p1(a := , g);
h.inner.p1(a := , 5);
h.arr[0](a := , 5);
p2(kc := , g);
h.inner.p2(kc := , g);
h.M();
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign to CONSTANT variable 'p1.kc'",
      "Cannot assign to CONSTANT variable 'h.inner.p1.kc'",
      "Cannot assign to CONSTANT variable 'h.arr[..].kc'",
      "Cannot assign to CONSTANT variable 'THIS.p1.kc'",
      "Cannot assign to CONSTANT variable 'THIS.inner.p1.kc'",
    ]);

    const ok = compile(
      `PROGRAM P2
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
VAR_INPUT x : INT; END_VAR
END_PROGRAM
FUNCTION_BLOCK Inner
VAR PUBLIC p2 : P2; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Outer
VAR PUBLIC inner : Inner; END_VAR
METHOD M
VAR g : INT := 1; END_VAR
  THIS.inner.p2(kc := , g);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p2 : P2; h : Inner; o : Outer; g : INT := 1; END_VAR
p2(kc := , g);
h.p2(kc := , g);
o.M();
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(ok.errors).toEqual([]);
    expect(ok.cppCode).toContain("P2_.X = G;");
    expect(ok.cppCode).toContain("H.P2_.X = G;");
    expect(ok.cppCode).toContain("this->INNER_.P2_.X = G;");

    const bareBad = compile(
      `PROGRAM P
VAR_INPUT a : INT; END_VAR
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
END_PROGRAM
PROGRAM MAIN
P(a := , 5);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+program_methods"] },
    );
    expect(bareBad.errors.map((e) => e.message)).toEqual([
      "Cannot assign to CONSTANT variable 'P.kc'",
    ]);

    const bareGood = compile(
      `PROGRAM P
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
VAR_INPUT x : INT; END_VAR
END_PROGRAM
PROGRAM MAIN
P(kc := , 5);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+program_methods"] },
    );
    expect(bareGood.errors).toEqual([]);
    expect(bareGood.cppCode).toContain("__program_P.X = 5;");
  });

  it("accepts omitted named VAR_OUTPUT arguments with := across call paths and refuses values", () => {
    const source = (value: string): string => `PROGRAM P
VAR_INPUT a : INT := 1; END_VAR
VAR_OUTPUT o : INT; END_VAR
END_PROGRAM
FUNCTION_BLOCK Inner
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR PUBLIC inner : Inner; END_VAR
VAR PUBLIC arr : ARRAY[0..1] OF P; END_VAR
METHOD M
  THIS.inner.p(a := 1, o := ${value});
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK B
VAR_INPUT a : INT := 1; END_VAR
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT a : INT := 1; END_VAR
VAR_OUTPUT o : INT; END_VAR
F := a;
END_FUNCTION
FUNCTION_BLOCK M
METHOD mm : INT
VAR_INPUT a : INT := 1; END_VAR
VAR_OUTPUT o : INT; END_VAR
mm := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p : P; h : FB; blk : B; m : M; x : INT; END_VAR
p(a := 1, o := ${value});
h.inner.p(a := 1, o := ${value});
h.arr[0](a := 1, o := ${value});
blk(a := 1, o := ${value});
x := F(a := 1, o := ${value});
x := m.mm(a := 1, o := ${value});
h.M();
END_PROGRAM
`;
    const r = compile(source(""), { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const refused = compile(source("5"), { headerFileName: "generated.hpp" });
    expect(refused.errors.map((e) => e.message)).toEqual(
      Array.from(
        { length: 7 },
        () => "'o' is a VAR_OUTPUT: capture it with '=>'",
      ),
    );

    const bare = (value: string): string => `PROGRAM P
VAR_INPUT a : INT := 1; END_VAR
VAR_OUTPUT o : INT; END_VAR
END_PROGRAM
PROGRAM MAIN
P(a := 1, o := ${value});
END_PROGRAM
`;
    expect(
      compile(bare(""), {
        headerFileName: "generated.hpp",
        features: ["+program_methods"],
      }).errors,
    ).toEqual([]);
    expect(
      compile(bare("5"), {
        headerFileName: "generated.hpp",
        features: ["+program_methods"],
      }).errors.map((e) => e.message),
    ).toEqual(["'o' is a VAR_OUTPUT of PROGRAM 'P': capture it with '=>'"]);
  });

  it("binds omitted FB, function and method input slots to the next free parameter", () => {
    const r = compile(
      `FUNCTION Fn1 : INT
VAR_INPUT a : INT := 1; b : STRING; END_VAR
Fn1 := 0;
END_FUNCTION
FUNCTION Fn2 : INT
VAR_INPUT a : INT := 1; b : INT := 2; END_VAR
Fn2 := a * 10 + b;
END_FUNCTION
FUNCTION_BLOCK FB1
VAR_INPUT a : INT; b : STRING; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2
VAR_INPUT a : STRING := 'x'; b : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBConst
VAR_INPUT a : INT; END_VAR
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK M
METHOD mm1 : INT
VAR_INPUT a : INT := 1; b : STRING; END_VAR
mm1 := 0;
END_METHOD
METHOD mm2 : INT
VAR_INPUT a : INT := 1; b : INT := 2; END_VAR
mm2 := a * 10 + b;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR fb1 : FB1; fb2 : FB2; fbc : FBConst; m : M; x : INT; END_VAR
fb1(a := , 5);
fb2(a := , 5);
fbc(a := , 5);
x := Fn1(a := , 5);
x := Fn2(a := , 7);
x := m.mm1(a := , 5);
x := m.mm2(a := , 7);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign INT to STRING",
      "Cannot assign INT to STRING",
      "Cannot assign INT to STRING",
    ]);

    const ok = compile(
      `FUNCTION Fn2 : INT
VAR_INPUT a : INT := 1; b : INT := 2; END_VAR
Fn2 := a * 10 + b;
END_FUNCTION
FUNCTION_BLOCK FB2
VAR_INPUT a : STRING := 'x'; b : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBConst
VAR_INPUT a : INT; END_VAR
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK M
METHOD mm2 : INT
VAR_INPUT a : INT := 1; b : INT := 2; END_VAR
mm2 := a * 10 + b;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR fb2 : FB2; fbc : FBConst; m : M; x : INT; END_VAR
fb2(a := , 5);
fbc(a := , 5);
x := Fn2(a := , 7);
x := m.mm2(a := , 7);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(ok.errors).toEqual([]);
    expect(ok.cppCode).toContain("FB2_.B = 5;");
    expect(ok.cppCode).toContain("FBC.KC = 5;");
    expect(ok.cppCode).toContain("FN2(1, 7)");
    expect(ok.cppCode).toContain("M_.MM2(1, 7)");
  });

  it("keeps omitted THIS and SUPER program member calls bound to the next input", () => {
    const r = compile(
      `PROGRAM P
VAR_IN_OUT io : INT; END_VAR
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
  o := a;
END_PROGRAM
FUNCTION_BLOCK Base
VAR PUBLIC p : P; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR PUBLIC q : P; END_VAR
METHOD M
VAR g : INT := 7; END_VAR
  THIS.q(io := , g);
  SUPER.p(io := , g);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR h : FB; END_VAR
h.M();
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("this->Q.A = G;");
    expect(r.cppCode).toContain("BASE::P_.A = G;");
    expect(r.cppCode).not.toContain("Q.IO.bind(G)");
    expect(r.cppCode).not.toContain("P_.IO.bind(G)");
  });

  it("captures a bare program call's POINTER output as an address", () => {
    const r = compile(
      `PROGRAM P
VAR_OUTPUT pOut : POINTER TO INT; END_VAR
END_PROGRAM
PROGRAM MAIN
VAR w : DINT; pw : POINTER TO INT; END_VAR
P(pOut => w);
P(pOut => pw);
END_PROGRAM
`,
      { headerFileName: "generated.hpp", features: ["+program_methods"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([OUT_PTR]);
  });
});
