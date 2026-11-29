// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Programs that passed the check and failed g++: those refused now, with
 * their message, the forms beside them that stay accepted, and the C++ names
 * of renamed members (internal only: debugger paths and the retain layout
 * keep the ST names).
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions } from "../../src/types.js";

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

function errors(source: string, options: Partial<CompileOptions> = {}) {
  return compile(source, options).errors.map((e) => e.message);
}

function library(name: string, source: string): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

const program = (decls: string, body: string, before = ""): string =>
  `${before}
PROGRAM MAIN
VAR ${decls} END_VAR
${body}
END_PROGRAM`;

describe("variables named like a METHOD", () => {
  it("accepts a variable named like its FB's own METHOD in every mode", () => {
    const source = `FUNCTION_BLOCK FB
VAR Get : INT; END_VAR
METHOD Get : INT
  Get := 1;
END_METHOD
END_FUNCTION_BLOCK`;
    for (const [, options] of MODES) {
      expect(errors(source, options)).toEqual([]);
    }
    expect(compile(source).headerCode).toContain("IEC_INT GET_;");
  });

  it("still refuses a PROGRAM variable named like its METHOD", () => {
    expect(
      errors(
        `PROGRAM P
VAR Get : INT; END_VAR
METHOD Get : INT
  Get := 1;
END_METHOD
END_PROGRAM`,
        { features: ["program_methods"] },
      ),
    ).toContain(
      "Variable 'Get' in PROGRAM 'P' has the same name as method 'Get'",
    );
  });

  it("accepts a METHOD named like a variable the FB inherits, qualifying the variable", () => {
    const result = compile(`FUNCTION_BLOCK A
VAR_OUTPUT Get : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
VAR_OUTPUT o : INT; END_VAR
METHOD Get : INT
  Get := 1;
END_METHOD
o := Get;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : B; x : INT; END_VAR
x := f.Get;
END_PROGRAM
CONFIGURATION Config0
  RESOURCE Res0 ON PLC
    TASK task0(INTERVAL := T#20ms, PRIORITY := 0);
    PROGRAM instance0 WITH task0 : Main;
  END_RESOURCE
END_CONFIGURATION`);
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("O = A::GET;");
    expect(result.cppCode).toContain("F.A::GET");
    // Listed as a hidden base member is
    expect(result.debugMap!.leaves.map((l) => l.path)).toContain(
      "INSTANCE0.F.A::GET",
    );
  });

  it("keeps the ST name in the debugger paths and the retain layout hash", () => {
    const source = (method: string): string => `FUNCTION_BLOCK FB
VAR RETAIN Get : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD ${method} : INT
  ${method} := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
CONFIGURATION Config0
  RESOURCE Res0 ON PLC
    TASK task0(INTERVAL := T#20ms, PRIORITY := 0);
    PROGRAM instance0 WITH task0 : Main;
  END_RESOURCE
END_CONFIGURATION`;
    const renamed = compile(source("Get"), { headerFileName: "generated.hpp" });
    const plain = compile(source("Other"), { headerFileName: "generated.hpp" });
    expect(renamed.errors).toEqual([]);
    expect(plain.errors).toEqual([]);
    const paths = renamed.debugMap!.leaves.map((l) => l.path);
    expect(paths).toContain("INSTANCE0.F.GET");
    expect(paths.some((p) => p.includes("GET_"))).toBe(false);
    expect(renamed.debugTableCpp).toContain(".F.GET_");
    expect(renamed.debugMap!.retainLayoutHash).toBe(
      plain.debugMap!.retainLayoutHash,
    );
  });

  it("keeps a library member's ST name in the manifest and renames it alike in a consumer", () => {
    const lib = library(
      "s16b-unit-renamed",
      `FUNCTION_BLOCK LG
VAR_OUTPUT Get : INT; END_VAR
METHOD Get : INT
  Get := 2;
END_METHOD
END_FUNCTION_BLOCK`,
    );
    const fb = lib.manifest.functionBlocks.find((f) => f.name === "LG")!;
    expect(fb.outputs.map((v) => v.name)).toEqual(["GET"]);
    expect(lib.chunks?.find((c) => c.name === "LG")?.header).toContain(
      "IEC_INT GET_;",
    );
    const result = compile(
      program("f : LG; x : INT; y : INT;", "x := f.Get; y := f.Get();"),
      { libraries: [lib] },
    );
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("F.GET_");
    expect(result.cppCode).toContain("F.GET()");
  });
});

describe("SUPER^() with arguments", () => {
  const base = `FUNCTION_BLOCK B0
VAR_INPUT IN : BOOL; END_VAR
VAR_OUTPUT ET : INT; END_VAR
VAR_IN_OUT IO : INT; END_VAR
END_FUNCTION_BLOCK`;
  const derived = (args: string): string => `${base}
FUNCTION_BLOCK D EXTENDS B0
VAR X : INT; s : STRING; END_VAR
SUPER^(${args});
END_FUNCTION_BLOCK`;

  it("checks the inputs as stores into the base", () => {
    expect(errors(derived("IN := s"))).toEqual([
      "Cannot assign STRING to BOOL",
    ]);
    expect(errors(derived("IN := TRUE, ET => X"))).toEqual([]);
  });

  it("refuses what the call cannot pass", () => {
    expect(errors(derived("TRUE"))).toEqual([
      "SUPER^() takes formal arguments only (name := value, name => variable)",
    ]);
    expect(errors(derived("FOO := 1"))).toEqual([
      "The base 'B0' of 'D' has no input or output named 'FOO'",
    ]);
    expect(errors(derived("IO := X"))).toEqual([
      "SUPER^() cannot bind the VAR_IN_OUT 'IO' of 'B0'",
    ]);
    expect(errors(derived("ET := 1"))).toEqual([
      "'ET' is a VAR_OUTPUT of 'B0': capture it with '=>'",
    ]);
  });
});

describe("initializer elements of another kind", () => {
  const S =
    "TYPE S : STRUCT t : TIME; i : INT; r : REAL; c : STRING(3); END_STRUCT END_TYPE";

  it("refuses kinds that do not convert and values that do not fit, in every mode", () => {
    for (const [, options] of MODES) {
      expect(
        errors(program("s : S := (t := 'abc');", "", S), options),
      ).toContain("Cannot assign STRING to TIME");
      expect(errors(program("s : S := (i := 'x');", "", S), options)).toContain(
        "Cannot assign STRING to INT",
      );
      expect(
        errors(
          program("a : ARRAY[0..0] OF TIME := [D#2020-01-02];", ""),
          options,
        ),
      ).toContain("Cannot assign DATE to TIME");
      expect(
        errors(program("a : ARRAY[0..0] OF INT := [LT#1s];", ""), options).some(
          (m) =>
            /^The value of LT#1s \(1000000000\) does not fit INT$/i.test(m),
        ),
      ).toBe(true);
    }
  });

  it("converts another kind with a warning by default, an error under iec-3 and --strict", () => {
    const source = program(
      "a : ARRAY[0..1] OF TIME := [5, T#1s]; b : ARRAY[0..0] OF LINT := [T#1s]; c : ARRAY[0..0] OF BYTE := [CHAR#'a'];",
      "",
      "TYPE TA : TIME := 5; END_TYPE TYPE TS : STRUCT f : STRING := CHAR#'a'; END_STRUCT END_TYPE",
    );
    const plain = compile(source);
    expect(plain.errors).toEqual([]);
    expect(plain.warnings.map((w) => w.message).sort()).toEqual(
      [
        "Cannot assign CHAR to BYTE without a conversion; use CHAR_TO_BYTE",
        "Cannot assign CHAR to STRING without a conversion; use CHAR_TO_STRING",
        "Cannot assign INT to TA without a conversion; use INT_TO_TIME",
        "Cannot assign INT to TIME without a conversion; use INT_TO_TIME",
        "Cannot assign TIME to LINT without a conversion; use TIME_TO_LINT",
      ].sort(),
    );
    expect(plain.headerCode + plain.cppCode).toContain("TO_LINT");
    for (const options of [{ dialect: "iec-3" }, { strict: true }]) {
      expect(compile(source, options).errors.length).toBeGreaterThan(0);
    }
  });

  it("rounds a number into a DATE down to whole days, with a warning by default", () => {
    const source = program(
      "a : ARRAY[0..0] OF DATE := [86405];",
      "",
      "TYPE S : STRUCT f : DATE := 86405; END_STRUCT END_TYPE",
    );
    const message =
      "Cannot assign INT to DATE without a conversion; use INT_TO_DATE (the value is rounded down to whole days)";
    const plain = compile(source);
    expect(plain.errors).toEqual([]);
    expect(plain.warnings.map((w) => w.message)).toEqual([message, message]);
    for (const options of [{ dialect: "iec-3" }, { strict: true }]) {
      expect(errors(source, options)).toEqual([message, message]);
    }
  });

  it("widens a short date and time form silently and refuses LDATE into DATE", () => {
    for (const [, options] of MODES) {
      const widened = compile(
        program(
          "a : ARRAY[0..0] OF LTIME := [T#1s];",
          "",
          "TYPE TA : LTIME := T#1s; END_TYPE TYPE TB : LDT := DT#2020-01-02-00:00:00; END_TYPE",
        ),
        options,
      );
      expect(widened.errors).toEqual([]);
      expect(widened.warnings).toEqual([]);
      expect(
        errors(
          program(
            "",
            "",
            "TYPE S : STRUCT f : DATE := LDATE#2020-01-02; END_STRUCT END_TYPE",
          ),
          options,
        ),
      ).toEqual(["Cannot assign LDATE to DATE"]);
    }
  });

  it("checks a library FB instance's initializer as a user FB's", () => {
    const result = compile(
      program("t : TON := (PT := 5); u : TON := (PT := 'x');", ""),
      { libraries: discoverStlibs("libs") },
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      "Cannot assign STRING to TIME",
    ]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      "Cannot assign INT to TIME without a conversion; use INT_TO_TIME",
    ]);
  });

  it("accepts the conversions the assignment accepts", () => {
    expect(
      errors(
        program(
          "s : S := (t := T#1s, i := 2, r := 3, c := 'ab'); l : ARRAY[0..0] OF LTIME := [T#2s];",
          "",
          S,
        ),
      ),
    ).toEqual([]);
  });
});

describe("other refusals", () => {
  it("an address as an array index", () => {
    for (const index of ["ADR(x)", "(ADR(x))", "ADR(x) + 1", "REF(x)", "p"]) {
      expect(
        errors(
          program(
            "x : INT; p : POINTER TO INT; a : ARRAY[0..3] OF INT; v : INT;",
            `v := a[${index}];`,
          ),
        ),
      ).toEqual([
        "Array index must be an integer, got an address; convert it explicitly",
      ]);
    }
    expect(
      errors(
        program(
          "x : INT; p : POINTER TO INT; a : ARRAY[0..3] OF INT; v : INT;",
          "v := a[ADR(x) - ADR(x)] + a[p^];",
        ),
      ),
    ).toEqual([]);
  });

  it("an array literal or a call result given to a VAR_INPUT ARRAY[*]", () => {
    const source = (
      arg: string,
    ): string => `TYPE A3 : ARRAY[0..2] OF INT; END_TYPE
FUNCTION SumA : DINT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
END_FUNCTION
FUNCTION Mk : A3
END_FUNCTION
${program("v : DINT; arr : A3;", `v := SumA(${arg});`)}`;
    expect(errors(source("[4, 5]"))).toEqual([
      "'a' is a VAR_INPUT ARRAY[*], a view of the caller's array: it cannot take an array literal; store it in an array variable first",
    ]);
    expect(errors(source("Mk()"))).toEqual([
      "'a' is a VAR_INPUT ARRAY[*], a view of the caller's array: it cannot take a call result; store it in an array variable first",
    ]);
    expect(errors(source("arr"))).toEqual([]);
  });

  it("a REFERENCE TO STRUCT in-out given another STRUCT", () => {
    const source = (
      arg: string,
    ): string => `TYPE S1 : STRUCT a : INT; END_STRUCT END_TYPE
TYPE S2 : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK F
VAR_IN_OUT r : REFERENCE TO S1; END_VAR
END_FUNCTION_BLOCK
${program("f : F; s1 : S1; s2 : S2;", `f(r := ${arg});`)}`;
    expect(errors(source("s2"))).toEqual([
      "VAR_IN_OUT 'r' of type REFERENCE TO S1 cannot refer to a variable of type S2",
    ]);
    expect(errors(source("s1"))).toEqual([]);
  });

  it("a call on a member of a STRUCT the FB inherits that is no instance", () => {
    expect(
      errors(`TYPE SB : STRUCT NF : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK A
VAR s : SB; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
s.NF(2);
END_FUNCTION_BLOCK`),
    ).toEqual([
      "Cannot call 's.NF': it is a member that is not a function block instance, not a method",
    ]);
  });

  it("a store into a member of a property's value", () => {
    const source = (
      store: string,
    ): string => `TYPE ST : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK PB
VAR k : ST; END_VAR
PROPERTY pp : ST
GET
  pp := k;
END_GET
SET
  k := pp;
END_SET
END_PROPERTY
${store}
END_FUNCTION_BLOCK
${program("f : PB; v : ST;", "f.pp := v;")}`;
    const message =
      "Cannot store into a member of the value of PROPERTY 'pp': its getter returns a copy; assign the whole property instead";
    expect(errors(source("pp.x := 1;"))).toEqual([message]);
    expect(errors(source("THIS.pp.x := 1;"))).toEqual([message]);
    expect(errors(source("pp := k;"))).toEqual([]);
  });

  it("a subrange bound naming a library constant", () => {
    const lib = library(
      "s16b-unit-range",
      "VAR_GLOBAL CONSTANT LNN : INT := 5; END_VAR",
    );
    // An archive recording the constant's value: the bound is that value
    expect(
      compile(program("t : INT(0..LNN);", ""), { libraries: [lib] }).errors,
    ).toEqual([]);
    // One without it (an older archive): refused, naming why
    for (const g of lib.manifest.globals ?? []) delete g.value;
    expect(
      compile(program("t : INT(0..LNN);", ""), { libraries: [lib] }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([
      "The bounds of a subrange must be integer constants: 'LNN' is a library constant, which carries no value here",
    ]);
  });

  it("a REF_TO as an array index in every dialect; a user FUNCTION ADR's call is no address", () => {
    const refs = program(
      "a : ARRAY[0..3] OF INT; b : INT; r : REF_TO INT; v : INT;",
      "v := a[REF(b)] + a[r] + a[r^];",
    );
    for (const options of [
      {},
      { dialect: "iec-3" },
      { features: ["-pointer_to"] },
    ]) {
      expect(errors(refs, options)).toEqual([
        "Array index must be an integer, got an address; convert it explicitly",
        "Array index must be an integer, got an address; convert it explicitly",
      ]);
    }
    expect(
      errors(
        program(
          "a : ARRAY[0..3] OF INT; x : INT; p : POINTER TO INT; v : INT;",
          "v := a[ADR(x)] + a[p];",
          "FUNCTION ADR : INT VAR_INPUT q : INT; END_VAR ADR := 1; END_FUNCTION",
        ),
      ),
    ).toEqual([
      "Array index must be an integer, got an address; convert it explicitly",
    ]);
  });

  it("calls the METHOD of an FB that also has a VAR_OUTPUT of its name, on any receiver", () => {
    expect(
      errors(`FUNCTION_BLOCK FB
VAR_OUTPUT X : INT; END_VAR
METHOD X : INT
  X := 7;
END_METHOD
END_FUNCTION_BLOCK
${program("f : FB; pa : POINTER TO FB; arr : ARRAY[0..1] OF FB; v : INT;", "pa := ADR(f); v := pa^.X() + arr[1].X() + f.X() + f.X;")}`),
    ).toEqual([]);
  });

  it("calls the METHOD of a library FB that a library base's variable hides, through a pointer", () => {
    const lib = library(
      "s16b-unit-hidden",
      `FUNCTION_BLOCK FB_A
METHOD Twice : INT
  Twice := 2;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B EXTENDS FB_A
VAR_OUTPUT Twice : INT; END_VAR
END_FUNCTION_BLOCK`,
    );
    const result = compile(
      program(
        "b : FB_B; pb : POINTER TO FB_B; v : INT;",
        "pb := ADR(b); v := pb^.Twice() + b.Twice() + pb^.Twice;",
      ),
      { libraries: [lib] },
    );
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("static_cast<FB_A&>(");
  });

  it("reports SUPER^() refusals in source order, as the arguments are written", () => {
    expect(
      errors(`FUNCTION_BLOCK B0
VAR_INPUT IN : BOOL; END_VAR
VAR_IN_OUT IO : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B0
VAR X : INT; END_VAR
METHOD M
  SUPER^(Foo := 1);
END_METHOD
SUPER^(Bar := 1);
SUPER^(io := X);
END_FUNCTION_BLOCK`),
    ).toEqual([
      "The base 'B0' of 'D' has no input or output named 'Foo'",
      "The base 'B0' of 'D' has no input or output named 'Bar'",
      "SUPER^() cannot bind the VAR_IN_OUT 'io' of 'B0'",
    ]);
  });

  it("an inline VAR_IN_OUT REFERENCE TO ARRAY stays refused (pinned)", () => {
    expect(
      errors(`FUNCTION G : INT
VAR_IN_OUT a : REFERENCE TO ARRAY[0..2] OF INT; END_VAR
END_FUNCTION`),
    ).toEqual([
      "A VAR_IN_OUT cannot be a REFERENCE TO ARRAY in FUNCTION 'G'; declare it VAR_IN_OUT ARRAY[..] OF its element type",
    ]);
  });
});
