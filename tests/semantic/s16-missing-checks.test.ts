// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Missing checks and inconsistencies: each form is diagnosed as its
 * counterpart is, a warning by default where it builds and runs, an error
 * under iec-3 and --strict.
 */
import { describe, it, expect } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

type Diags = { errors: string[]; warnings: string[] };

function diags(source: string, options: Partial<CompileOptions> = {}): Diags {
  const r = compile(source, options);
  const fmt = (e: { line?: number; column?: number; message: string }) =>
    `${e.line}:${e.column}: ${e.message}`;
  return { errors: r.errors.map(fmt), warnings: r.warnings.map(fmt) };
}

const MODES: Record<string, Partial<CompileOptions>> = {
  def: {},
  iec3: { dialect: "iec-3" },
  strict: { strict: true },
};

function library(source: string): StlibArchive {
  const lib = compileStlib([{ source, fileName: "lib.st" }], {
    name: "my-lib",
    version: "1.0.0",
    namespace: "my_lib",
    globalConstants: {},
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

describe("a bit string base or exponent of ** and EXPT (Table 29)", () => {
  const src = main(
    "w : WORD := 3; b : BYTE := 2; d : DINT; lr : LREAL;",
    "d := w ** 2;\nd := EXPT(w, 2);\nlr := EXPT(LREAL#2.0, b);\nd := 2 ** b;",
  );
  const base =
    "3:6: The base of ** is ANY_REAL (IEC 61131-3 Table 29 note f), not WORD: a bit string is not a number; convert it with WORD_TO_DINT, WORD_TO_REAL or the like";
  const expt =
    "4:11: Argument 'IN1' of 'EXPT' expects ANY_REAL, got WORD; a bit string is not a number (the base of EXPT is ANY_REAL, IEC 61131-3 Table 29 note f): convert it with WORD_TO_REAL or WORD_TO_LREAL";
  const in2 =
    "5:23: Argument 'IN2' of 'EXPT' expects ANY_NUM, got BYTE; a bit string is not a number (the exponent of EXPT is ANY_NUM, IEC 61131-3 Table 29): convert it with BYTE_TO_DINT or the like";
  const exponent =
    "6:11: The exponent of ** is ANY_NUM (IEC 61131-3 Table 29), not BYTE: a bit string is not a number; convert it with BYTE_TO_DINT or the like";

  it("warns by default for the operator and the function alike", () => {
    expect(diags(src)).toEqual({
      errors: [],
      warnings: [base, expt, in2, exponent],
    });
  });

  it("refuses both under iec-3 and --strict", () => {
    expect(diags(src, MODES.iec3).errors).toEqual([base, expt, in2, exponent]);
    expect(diags(src, MODES.strict).errors).toEqual(
      expect.arrayContaining([base, expt, in2, exponent]),
    );
  });

  it("takes any number as the exponent, but not a BOOL", () => {
    const d = diags(
      main(
        "i : INT := 3; r : REAL; lr : LREAL;",
        "r := EXPT(REAL#2.0, i);\nlr := EXPT(LREAL#2.0, 0.5);\nlr := EXPT(LREAL#2.0, TRUE);",
      ),
    );
    expect(d.errors).toEqual([
      "5:23: Argument 'IN2' of 'EXPT' expects ANY_NUM, got BOOL",
    ]);
  });
});

describe("a dereference typed by what it reaches", () => {
  it("refuses a value of another kind that does not build", () => {
    const d = diags(
      main(
        "x : INT; p : POINTER TO INT; s : STRING; t : TIME;",
        "p := ADR(x);\ns := p^;\nt := p^;",
      ),
    );
    expect(d.errors).toEqual([
      "4:6: Cannot assign INT to STRING",
      "5:6: Cannot assign INT to TIME",
    ]);
  });

  it("warns, as the plain variable does, where the C++ builds", () => {
    const viaPointer = diags(
      main(
        "x : INT := 300; p : POINTER TO INT; si : SINT; lt : LTIME; pl : POINTER TO LTIME; t : TIME;",
        "p := ADR(x); pl := ADR(lt);\nsi := p^;\nt := pl^;",
      ),
    );
    const plain = diags(
      main(
        "x : INT := 300; si : SINT; lt : LTIME; t : TIME;",
        "\nsi := x;\nt := lt;",
      ),
    );
    expect(viaPointer.errors).toEqual([]);
    expect(viaPointer.warnings).toEqual(plain.warnings);
    expect(viaPointer.warnings).toEqual([
      "4:7: Implicit narrowing conversion from INT to SINT",
      "5:6: Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
    ]);
  });

  it("keeps a dereference that matches its target clean", () => {
    expect(
      diags(
        main(
          "x : INT; p : POINTER TO INT; y : INT; d : DINT;",
          "p := ADR(x);\ny := p^;\nd := p^;",
        ),
      ),
    ).toEqual({ errors: [], warnings: [] });
  });

  it("is an error under --strict where an implicit conversion is", () => {
    expect(
      diags(
        main(
          "x : INT; p : POINTER TO INT; si : SINT;",
          "p := ADR(x);\nsi := p^;",
        ),
        MODES.strict,
      ).errors,
    ).toEqual([
      "4:7: Implicit conversion from INT to SINT is not allowed; use INT_TO_SINT",
    ]);
  });
});

describe("a TYPE alias of REFERENCE TO ARRAY", () => {
  it("is a variable, an input and a STRUCT member as the inline form is", () => {
    expect(
      diags(`TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
TYPE ST : STRUCT r : RA; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT ri : RA; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR arr : ARRAY[0..2] OF INT; ra : RA; s : ST; v : INT; END_VAR
ra REF= arr;
v := ra[1];
END_PROGRAM
`),
    ).toEqual({ errors: [], warnings: [] });
  });

  it("is refused at a use the inline form is refused at", () => {
    const misplaced = (at: string, where: string): string =>
      `${at}: REFERENCE TO ARRAY can only be declared as a variable, an input, a STRUCT member, a PROPERTY or a result, not as an array element or a TYPE in ${where}`;
    expect(
      diags(`TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
TYPE AA : ARRAY[0..1] OF RA; END_TYPE
FUNCTION F : RA
END_FUNCTION
FUNCTION G : INT
VAR_IN_OUT io : RA; END_VAR
G := 0;
END_FUNCTION
PROGRAM Main
VAR b : ARRAY[0..1] OF RA; END_VAR
END_PROGRAM
`).errors,
    ).toEqual([
      misplaced("10:9", "PROGRAM 'Main'"),
      misplaced("3:14", "FUNCTION 'F' return type"),
      "6:17: A VAR_IN_OUT cannot be a REFERENCE TO ARRAY in FUNCTION 'G'; declare it VAR_IN_OUT ARRAY[..] OF its element type",
      misplaced("2:26", "ARRAY type 'AA'"),
    ]);
  });
});

describe("an alias in-out bound to its own base type", () => {
  const src = `TYPE MyInt : INT; END_TYPE
FUNCTION F : INT
VAR_IN_OUT a : MyInt; END_VAR
a := a + 1; F := a;
END_FUNCTION
PROGRAM Main
VAR x : INT; k : INT; END_VAR
k := F(a := x);
END_PROGRAM
`;
  it("warns that it is bound by reference to the variable", () => {
    for (const mode of [MODES.def, MODES.strict]) {
      expect(diags(src, mode)).toEqual({
        errors: [],
        warnings: [
          "8:13: VAR_IN_OUT 'a' of type MYINT is bound to a variable of type INT; INT is the base type of MYINT, so it is bound by reference",
        ],
      });
    }
  });
});

describe("ADR of what a returned pointer reaches", () => {
  const src = `TYPE ST : STRUCT a : INT; b : INT; END_STRUCT; END_TYPE
VAR_GLOBAL g : ST; END_VAR
FUNCTION FP : POINTER TO ST
FP := ADR(g);
END_FUNCTION
FUNCTION FS : ST
FS := g;
END_FUNCTION
PROGRAM Main
VAR p : POINTER TO ST; q : POINTER TO INT; END_VAR
p := ADR(FP()^);
q := ADR(FP()^.b);
q := ADR(FS().a);
END_PROGRAM
`;
  it("is taken; a field of a returned value still is no variable", () => {
    expect(diags(src, { features: ["+call_result_access"] }).errors).toEqual([
      "13:6: ADR() requires a variable reference, not an expression",
    ]);
  });
});

describe("ADVANCE_TIME of a typed enumeration literal beside a test variable of its name", () => {
  it("is the literal, refused as an enumeration (pinned)", () => {
    const src = compile("TYPE E : (a, b); END_TYPE\nPROGRAM P\nEND_PROGRAM\n");
    for (const type of ["INT", "TIME", "DINT"]) {
      const parsed = parseTestFile(
        `TEST 'x'\nVAR e : ${type}; END_VAR\nADVANCE_TIME(E#a);\nEND_TEST\n`,
        "t.st",
      );
      expect(parsed.errors).toEqual([]);
      const r = analyzeTestFile(parsed.testFile!, src.symbolTables!, src.ast);
      expect(
        r.errors.map((e) => `${e.line}:${e.column}: ${e.message}`),
      ).toEqual([
        "3:14: ADVANCE_TIME takes a TIME, an LTIME or a number of nanoseconds (an integer), not E",
      ]);
    }
  });
});

describe("LTIME into TIME through outputs and FB_init", () => {
  const ltime = (at: string): string =>
    `${at}: Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME`;
  const src = `FUNCTION F : INT
VAR_OUTPUT o : LTIME; END_VAR
F := 1;
END_FUNCTION
FUNCTION_BLOCK FBO
VAR_OUTPUT o : LTIME; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBH
VAR_OUTPUT inst : FBO; END_VAR
METHOD M : INT
VAR_OUTPUT o : LTIME; END_VAR
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR t1, t2, t3 : TIME; h : FBH; k : INT; END_VAR
k := F(o => t1);
k := h.M(o => t2);
h.inst(o => t3);
END_PROGRAM
`;
  it("warns by default (converted)", () => {
    expect(diags(src)).toEqual({
      errors: [],
      warnings: [ltime("17:13"), ltime("18:15"), ltime("19:13")],
    });
  });
  it("is an error under iec-3 and --strict", () => {
    for (const mode of [MODES.iec3, MODES.strict]) {
      expect(diags(src, mode).errors).toEqual([
        ltime("17:13"),
        ltime("18:15"),
        ltime("19:13"),
      ]);
    }
  });
  it("warns at an FB_init argument, and checks an input named like a standard function", () => {
    const fbInit = `VAR_GLOBAL CONSTANT KL : LTIME := LTIME#5s; END_VAR
FUNCTION_BLOCK FBI
VAR_OUTPUT t : TIME; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; lt : TIME; END_VAR
t := lt;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : FBI(lt := KL); j : FBI(lt := 'abc'); END_VAR
END_PROGRAM
`;
    const d = diags(fbInit, { features: ["+fb_init"] });
    expect(d.errors).toEqual(["10:38: Cannot assign STRING to TIME"]);
    expect(d.warnings).toEqual([ltime("10:19")]);
    expect(
      diags(fbInit, { features: ["+fb_init"], strict: true }).errors,
    ).toEqual(expect.arrayContaining([ltime("10:19")]));
  });
});

describe("a name that is a user enumeration value and a library FB global", () => {
  const archive = (): StlibArchive =>
    library(`FUNCTION_BLOCK LFB
VAR_INPUT x : INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL GS : LFB; GF : LFB; END_VAR
`);
  it("is the value as a SEL or MUX input stored or compared as the enumeration", () => {
    expect(
      diags(
        `TYPE EU : (GS, GF); END_TYPE
PROGRAM Main
VAR u : EU; b : BOOL; END_VAR
u := SEL(TRUE, GS, GF);
b := SEL(TRUE, GS, GF) = GF;
u := MUX(1, GS, GF);
END_PROGRAM
`,
        { libraries: [archive()] },
      ),
    ).toEqual({ errors: [], warnings: [] });
  });
  it("stays ambiguous beside an elementary library global", () => {
    const lib = library("VAR_GLOBAL GS : INT; GF : INT; END_VAR\n");
    expect(
      diags(
        `TYPE EU : (GS, GF); END_TYPE
PROGRAM Main
VAR b : BOOL; END_VAR
b := SEL(TRUE, GS, GF) = GF;
END_PROGRAM
`,
        { libraries: [lib] },
      ).errors,
    ).toEqual([
      "4:16: 'GS' is both a value of enumeration EU and a library global; write EU#GS for the value",
      "4:20: 'GF' is both a value of enumeration EU and a library global; write EU#GF for the value",
      "4:26: 'GF' is both a value of enumeration EU and a library global; write EU#GF for the value",
    ]);
  });
});

describe("the enum_dot_qualify refusal", () => {
  it("names the value as written, its namespace kept", () => {
    const lib = library("TYPE LCol : (LRed, LGreen); END_TYPE\n");
    expect(
      diags(
        `TYPE eCol : (Red, Green); END_TYPE
PROGRAM Main
VAR c : eCol; l : my_lib.LCol; END_VAR
c := eCol.Green;
l := my_lib.LCol.LGreen;
END_PROGRAM
`,
        {
          libraries: [lib],
          features: ["+library_namespaces", "-enum_dot_qualify"],
        },
      ).errors,
    ).toEqual([
      "4:6: eCol.Green needs the feature enum_dot_qualify; write eCol#Green",
      "5:6: my_lib.LCol.LGreen needs the feature enum_dot_qualify; write LCol#LGreen",
    ]);
  });
});

describe("constants that wrap or fault", () => {
  it("warns on a literal outside a bit string, also through SEL and MUX", () => {
    const d = diags(
      main(
        "b : BYTE; w : WORD; si : SINT := 1; x : BOOL := TRUE;",
        "b := 300;\nw := -1;\nb := 16#FF;\nsi := SEL(x, si, 300);\nsi := MUX(1, si, 300);\nb := NOT 0;",
      ),
    );
    expect(d).toEqual({
      errors: [],
      warnings: [
        "3:6: The constant expression is 300, outside BYTE (0..255): it wraps",
        "4:6: The constant expression is -1, outside WORD (0..65535): it wraps",
        "6:18: The constant expression is 300, outside SINT (-128..127): it wraps",
        "7:18: The constant expression is 300, outside SINT (-128..127): it wraps",
      ],
    });
  });

  it("reports 0 ** -1: a warning by default, an error under iec-3 and --strict", () => {
    const src = `PROGRAM Main
VAR i : INT; d : DINT; r : REAL; END_VAR
VAR CONSTANT k : DINT := 0; END_VAR
i := 0 ** -1;
d := k ** -2;
r := 0.0 ** -1.0;
i := 2 ** -1;
END_PROGRAM
`;
    const msg = (at: string, e: string): string =>
      `${at}: 0 ** ${e} divides by zero (an integer power of 0 to a negative exponent): it faults at run time`;
    expect(diags(src)).toEqual({
      errors: [],
      warnings: [msg("4:6", "-1"), msg("5:6", "-2")],
    });
    expect(diags(src, MODES.iec3).errors).toEqual([
      msg("4:6", "-1"),
      msg("5:6", "-2"),
    ]);
    expect(diags(src, MODES.strict).errors).toEqual([
      msg("4:6", "-1"),
      msg("5:6", "-2"),
    ]);
  });

  it("warns on -1 into UDINT and ULINT by default, in an assignment and an initializer alike", () => {
    const src = main(
      "ul : ULINT := -1; aul : ARRAY[0..1] OF ULINT := [-1, 2]; ud : UDINT;",
      "ud := -1;",
    );
    expect(diags(src)).toEqual({
      errors: [],
      warnings: [
        "2:19: The constant expression is -1, outside ULINT (0..18446744073709551615): it wraps",
        "2:54: The constant expression is -1, outside ULINT (0..18446744073709551615): it wraps",
        "3:7: The constant expression is -1, outside UDINT (0..4294967295): it wraps",
      ],
    });
    expect(diags(src, MODES.iec3).errors).toEqual([
      "2:54: Cannot assign INT to ULINT",
      "2:19: Cannot assign INT to ULINT",
      "3:7: Cannot assign INT to UDINT",
    ]);
  });
});

describe("5 - dt (pinned)", () => {
  it("stays refused: a number and a 32-bit DT have no C++ operator; 5 - ldt warns", () => {
    const d = diags(
      main(
        "dt : DT; ldt : LDT; t : TIME; l2 : LDT;",
        "t := 5 - dt;\nl2 := 5 - ldt;",
      ),
    );
    expect(d.errors).toHaveLength(1);
    expect(d.errors[0]).toMatch(
      /^3:6: Operator '-' does not apply to INT and DT;/,
    );
    expect(d.warnings).toEqual([
      "4:7: INT - LDT subtracts the LDT from a number (in its unit), giving a value of type LDT; refused under iec-3 and --strict",
    ]);
  });
});

describe("SHL and SHR of a signed integer", () => {
  const src = main(
    "si : SINT := -8; d : DINT := -5; i : INT;",
    "i := SHL(si, 2);\nd := SHR(d, 1);\ni := ROL(si, 2);",
  );
  it("warn by default as ROL and ROR do", () => {
    expect(diags(src).warnings).toEqual([
      "3:10: SHL takes a bit string (ANY_BIT, IEC 61131-3 Table 30): the SINT is shifted as a BYTE and read back as a SINT",
      "4:10: SHR takes a bit string (ANY_BIT, IEC 61131-3 Table 30): the DINT is shifted arithmetically (its sign bit is copied in), not as a DWORD",
      "5:10: ROL takes a bit string (ANY_BIT, IEC 61131-3 Table 30): the SINT is rotated as a BYTE",
    ]);
  });
});

describe("initializer elements graded as a scalar initial value is", () => {
  const src = `TYPE ST : STRUCT a : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR CONSTANT kd : DINT := 5; END_VAR
VAR
  ai : ARRAY[0..1] OF INT := [2.7, 3];
  s : ST := (a := 2.7);
  an : ARRAY[0..1] OF INT := [DINT#5, kd];
  i3 : INT := DINT#5;
  ab : ARRAY[0..1] OF BYTE := [300, 1];
END_VAR
END_PROGRAM
`;
  it("narrows with a warning by default", () => {
    expect(diags(src)).toEqual({
      errors: [],
      warnings: [
        "5:31: Implicit narrowing conversion from REAL to INT",
        "6:19: Implicit narrowing conversion from REAL to INT",
        "7:31: Implicit narrowing conversion from DINT to INT",
        "9:32: The constant expression is 300, outside BYTE (0..255): it wraps",
        "8:15: Implicit narrowing conversion from DINT to INT",
      ],
    });
  });
  it("refuses implicit conversions under --strict", () => {
    expect(diags(src, MODES.strict).errors).toEqual([
      "5:31: Implicit conversion from REAL to INT is not allowed; use REAL_TO_INT",
      "6:19: Implicit conversion from REAL to INT is not allowed; use REAL_TO_INT",
      "7:31: Implicit conversion from DINT to INT is not allowed; use DINT_TO_INT",
      "7:39: Implicit conversion from DINT to INT is not allowed; use DINT_TO_INT",
      "8:15: Implicit conversion from DINT to INT is not allowed; use DINT_TO_INT",
    ]);
  });
});

describe("one diagnostic per mistake (review)", () => {
  it("gives the wrap warning only for -1 into a bit string or unsigned integer under --strict", () => {
    const d = diags(
      main(
        "b : BYTE; us : USINT; ui : UINT; si : SINT;",
        "b := -1;\nb := 0 - 1;\nb := -(1);\nus := -1;\nui := -1;\nsi := -129;",
      ),
      MODES.strict,
    );
    expect(d.errors).toEqual([]);
    expect(d.warnings).toEqual([
      "3:6: The constant expression is -1, outside BYTE (0..255): it wraps",
      "4:6: The constant expression is -1, outside BYTE (0..255): it wraps",
      "5:6: The constant expression is -1, outside BYTE (0..255): it wraps",
      "6:7: The constant expression is -1, outside USINT (0..255): it wraps",
      "7:7: The constant expression is -1, outside UINT (0..65535): it wraps",
      "8:7: The constant expression is -129, outside SINT (-128..127): it wraps",
    ]);
  });

  it("refuses -1 into UDINT in an array or STRUCT initializer under --strict without a wrap warning", () => {
    const d = diags(
      `TYPE ST : STRUCT d : UDINT; END_STRUCT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF UDINT := [-1, 1]; s : ST := (d := -1); u : UDINT := -1; END_VAR
END_PROGRAM
`,
      MODES.strict,
    );
    expect(d.errors).toEqual([
      "3:34: Cannot assign INT to UDINT",
      "3:58: Cannot assign INT to UDINT",
      "3:76: Cannot assign INT to UDINT",
    ]);
    expect(d.warnings).toEqual([]);
  });

  it("refuses a bit-string base of ** once, not again as a conversion", () => {
    expect(
      diags(
        main("w : WORD := 3; b : BYTE := 2; k : DINT;", "k := w ** b;"),
        MODES.strict,
      ).errors,
    ).toEqual([
      "3:6: The base of ** is ANY_REAL (IEC 61131-3 Table 29 note f), not WORD: a bit string is not a number; convert it with WORD_TO_DINT, WORD_TO_REAL or the like",
      "3:11: The exponent of ** is ANY_NUM (IEC 61131-3 Table 29), not BYTE: a bit string is not a number; convert it with BYTE_TO_DINT or the like",
    ]);
  });

  it("refuses a negative SEL or MUX input into UDINT under iec-3 and --strict, as u := -1", () => {
    const src = main(
      "u : UDINT; x : BOOL := TRUE;",
      "u := SEL(x, 1, -1);\nu := MUX(0, -2, 1);",
    );
    for (const mode of [MODES.iec3, MODES.strict]) {
      expect(diags(src, mode)).toEqual({
        errors: [
          "3:16: Cannot assign INT to UDINT",
          "4:13: Cannot assign INT to UDINT",
        ],
        warnings: [],
      });
    }
    expect(diags(src).warnings).toEqual([
      "3:16: The constant expression is -1, outside UDINT (0..4294967295): it wraps",
      "4:13: The constant expression is -2, outside UDINT (0..4294967295): it wraps",
    ]);
  });
});

describe("more dereferences typed (review)", () => {
  it("reads through a library POINTER alias to a library STRUCT", () => {
    const lib =
      library(`TYPE LS : STRUCT s : STRING; t : LTIME; END_STRUCT; END_TYPE
TYPE LSP : POINTER TO LS; END_TYPE
VAR_GLOBAL gs : LS; gsp : LSP; END_VAR
`);
    const d = diags(
      main("t : TIME; i : INT;", "gsp := ADR(gs);\nt := gsp^.t;\ni := gsp^.s;"),
      { libraries: [lib] },
    );
    expect(d.errors).toEqual(["5:6: Cannot assign STRING to INT"]);
    expect(d.warnings).toEqual([
      "4:6: Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
    ]);
  });

  it("checks a FUNCTION output captured into a dereference", () => {
    const d = diags(`TYPE ST : STRUCT t : TIME; END_STRUCT; END_TYPE
FUNCTION F : INT
VAR_OUTPUT o : LTIME; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR t : TIME; pt : POINTER TO TIME; s : ST; ps : POINTER TO ST; k : INT; END_VAR
pt := ADR(t); ps := ADR(s);
k := F(o => pt^);
k := F(o => ps^.t);
END_PROGRAM
`);
    expect(d).toEqual({
      errors: [],
      warnings: [
        "9:13: Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "10:13: Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
      ],
    });
  });

  it("refuses an enumeration through a pointer stored as a number, and the reverse", () => {
    const src = `TYPE E : (A, B); END_TYPE
PROGRAM Main
VAR e : E; pe : POINTER TO E; x : INT; pi : POINTER TO INT; i : INT; e2 : E; END_VAR
pe := ADR(e); pi := ADR(x);
i := pe^;
e2 := pi^;
e2 := pe^;
END_PROGRAM
`;
    // The default flavour converts between an enum, an integer and a pointer's value; IEC-3 does not
    expect(diags(src).errors).toEqual([]);
    expect(diags(src, MODES.strict).errors).toEqual([
      "5:6: Cannot assign E to INT",
      "6:7: Cannot assign INT to E",
    ]);
  });

  it("names the conversion in a softened warning", () => {
    expect(
      diags(
        main(
          "lt : LTIME; pl : POINTER TO LTIME; i : INT;",
          "pl := ADR(lt);\ni := pl^;",
        ),
      ).warnings,
    ).toEqual([
      "4:6: Cannot assign LTIME to INT without a conversion; use LTIME_TO_INT",
    ]);
  });
});

describe("SHL and SHR of a known non-negative signed constant (review)", () => {
  it("give no warning; an LWORD is named with its article", () => {
    expect(
      diags(
        main(
          "i : INT; li : LINT := -3; n : INT := 1;",
          "i := SHL(INT#16#2000, 1);\ni := SHR(INT#8, n);\nli := SHR(li, 1);",
        ),
      ).warnings,
    ).toEqual([
      "5:11: SHR takes a bit string (ANY_BIT, IEC 61131-3 Table 30): the LINT is shifted arithmetically (its sign bit is copied in), not as an LWORD",
    ]);
  });
});

describe("dereferences whose raw copy builds but runs wrong (review)", () => {
  it("stay errors: a 32-bit date and time kind into LINT, an LDATE and a number", () => {
    expect(
      diags(
        main(
          "t : TIME; pt : POINTER TO TIME; ld : LDATE; pld : POINTER TO LDATE; li : LINT; i : INT; lt : LTIME; plt : POINTER TO LTIME;",
          "pt := ADR(t); pld := ADR(ld); plt := ADR(lt);\nli := pt^;\ni := pld^;\nld := plt^;\nlt := pt^;",
        ),
      ),
    ).toEqual({
      errors: [
        "4:7: Cannot assign TIME to LINT",
        "5:6: Cannot assign LDATE to INT",
        "6:7: Cannot assign LTIME to LDATE",
      ],
      // TIME into LTIME widens, as for the plain variable
      warnings: [],
    });
  });
});

describe("recheck of the review fixes", () => {
  it("under --strict folds only the bit string into DINT or REAL into the ** base error", () => {
    const d = diags(
      main(
        "w : WORD := 3; b : BYTE := 2; k : DINT; r : REAL; t : TIME; s : STRING; si : SINT; e : INT; dt1 : DATE; li : LINT;",
        "k := w ** b;\nr := w ** b;\nt := w ** 2;\ns := w ** 2;\nsi := w ** 2;\ne := w ** 2.5;\ndt1 := w ** 2;\nli := w ** b;",
      ),
      MODES.strict,
    );
    const second = d.errors.filter(
      (e) => !/The (base|exponent) of \*\*/.test(e),
    );
    expect(second).toEqual([
      "5:6: An integer cannot be used as TIME; write a TIME literal such as T#100ms",
      "6:6: Cannot assign INT to STRING",
      "7:7: Implicit conversion from INT to SINT is not allowed; use INT_TO_SINT",
      "8:6: Implicit conversion from REAL to INT is not allowed; use REAL_TO_INT",
      "9:8: Cannot assign INT to DATE",
      "10:7: Implicit conversion from WORD to LINT is not allowed; use WORD_TO_LINT",
    ]);
    // Each of the eight stores keeps its base error
    expect(d.errors.filter((e) => e.includes("The base of **")).length).toBe(8);
  });

  it("warns on SHL of constants whose folded result is negative, not on a variable N", () => {
    const src = main(
      "i : INT; si : SINT; li : LINT; n : INT := 1;",
      "i := SHL(INT#16#4000, 1);\nsi := SHL(SINT#64, 1);\nli := SHL(LINT#1, 63);\ni := SHL(INT#16#2000, 1);\ni := SHL(INT#2, n);\ni := SHR(INT#8, n);",
    );
    expect(diags(src).warnings).toEqual([
      "3:10: SHL takes a bit string (ANY_BIT, IEC 61131-3 Table 30): the INT is shifted as a WORD and read back as an INT",
      "4:11: SHL takes a bit string (ANY_BIT, IEC 61131-3 Table 30): the SINT is shifted as a BYTE and read back as a SINT",
      "5:11: SHL takes a bit string (ANY_BIT, IEC 61131-3 Table 30): the LINT is shifted as an LWORD and read back as an LINT",
    ]);
  });

  it("checks a nested SEL input into UDINT as a direct one", () => {
    const src = main(
      "u : UDINT; x : BOOL := TRUE;",
      "u := SEL(x, 1, SEL(x, -1, 2));",
    );
    for (const mode of [MODES.iec3, MODES.strict]) {
      expect(diags(src, mode).errors).toEqual([
        "3:23: Cannot assign INT to UDINT",
      ]);
    }
    expect(diags(src)).toEqual({
      errors: [],
      warnings: [
        "3:23: The constant expression is -1, outside UDINT (0..4294967295): it wraps",
      ],
    });
  });

  it("names the conversion of a refused dereference under iec-3 and --strict as the default warning does", () => {
    const src = main(
      "pl : POINTER TO LTIME; lt : LTIME; i : INT;",
      "pl := ADR(lt);\ni := pl^;",
    );
    const message =
      "4:6: Cannot assign LTIME to INT without a conversion; use LTIME_TO_INT";
    expect(diags(src).warnings).toEqual([message]);
    expect(diags(src, MODES.strict).errors).toEqual([message]);
    expect(diags(src, MODES.iec3).errors).toContain(message);
  });
  it("names the conversion of a refused LDATE TYPE default under iec-3 and --strict as the default warning does", () => {
    const src =
      "TYPE TD : DATE := LDATE#2020-01-01; END_TYPE\n" + main("t : TD;", "");
    const message =
      "1:19: Cannot assign LDATE to TD without a conversion; use LDATE_TO_DATE";
    expect(diags(src).warnings).toEqual([message]);
    expect(diags(src, MODES.iec3).errors).toEqual([message]);
    expect(diags(src, MODES.strict).errors).toEqual([message]);
  });
});
