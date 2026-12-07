// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `p^` of a POINTER TO or REF_TO variable typed by its pointee in operands,
 * arguments, comparisons and stores, and the standard comparison and
 * selection functions of a date or time beside a number.
 */
import { describe, it, expect } from "vitest";
import * as path from "path";
import { compile, compileStlib, type CompileOptions } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";

type Diags = { errors: string[]; warnings: string[] };

function diags(source: string, options: Partial<CompileOptions> = {}): Diags {
  const r = compile(source, options);
  const fmt = (e: { line?: number; column?: number; message: string }) =>
    `${e.line}:${e.column}: ${e.message}`;
  return { errors: r.errors.map(fmt), warnings: r.warnings.map(fmt) };
}

const MODES: Record<string, Partial<CompileOptions>> = {
  def: {},
  iec3: { dialect: "iec-3", features: ["+pointer_to"] },
  strict: { strict: true },
};

const SOFT =
  " (through a pointer dereference; refused under iec-3 and --strict)";
const RAW =
  "; it compares the raw values (in their units); refused under iec-3 and --strict";

describe("p^ typed by its pointee", () => {
  const src = `TYPE PIA : POINTER TO INT; END_TYPE
PROGRAM Main
VAR x : INT := 3; s : STRING := '12'; t : TIME := T#3ms; r : REAL := 2.7; b : BOOL; k : DINT;
  pi : POINTER TO INT; ps : POINTER TO STRING; pia : PIA; rfi : REF_TO INT; END_VAR
pi := ADR(x); ps := ADR(s); pia := ADR(x); rfi := REF(x);
b := pi^ = s;
k := LEN(pi^);
b := pi^ > t;
pi^ := s;
pi^ := t;
pi^ := r;
rfi^ := r;
pia^ := s;
k := LEN(ps^);
END_PROGRAM
`;
  const errors = [
    "6:6: Cannot compare INT with STRING; a STRING compares only with a STRING",
    "7:10: Argument 'IN' of 'LEN' expects ANY_STRING, got INT",
    "8:6: Cannot compare INT with TIME; a date or time compares only with a date or time of its own kind",
    "9:8: Cannot assign STRING to INT",
    "10:8: Cannot assign TIME to INT",
    "13:9: Cannot assign STRING to INT",
  ];

  it("refuses a STRING or TIME against an INT pointee; REAL into it narrows, as into a variable", () => {
    expect(diags(src, MODES.def)).toEqual({
      errors,
      warnings: [
        "11:8: Implicit narrowing conversion from REAL to INT",
        "12:9: Implicit narrowing conversion from REAL to INT",
      ],
    });
  });

  it("refuses the narrowing too under --strict", () => {
    const strict = diags(src, MODES.strict);
    expect(strict.errors).toEqual([
      ...errors.slice(0, 5),
      "11:8: Implicit conversion from REAL to INT is not allowed; use REAL_TO_INT",
      "12:9: Implicit conversion from REAL to INT is not allowed; use REAL_TO_INT",
      errors[5],
    ]);
    expect(strict.warnings).toEqual([]);
  });

  it("types the pointee of an alias as its base, as `p^` did not keep the alias", () => {
    const r = compile(
      `TYPE AI : INT; END_TYPE
PROGRAM Main
VAR ya : AI := 4; pa : POINTER TO AI; R : LREAL; s : STRING; END_VAR
pa := ADR(ya);
R := pa^ * 2.5;
s := pa^;
END_PROGRAM
`,
      {},
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign INT to STRING",
    ]);
  });
});

describe("a typed p^ where its C++ built while untyped", () => {
  const src = `PROGRAM Main
VAR x : INT := 3; lt : LTIME; t : TIME; k : LINT; r : LREAL;
  pi : POINTER TO INT; plt : POINTER TO LTIME; pt : POINTER TO TIME; END_VAR
pi := ADR(x); plt := ADR(lt); pt := ADR(t);
pi^ := lt;
IF pi^ THEN k := 1; END_IF;
x := plt^;
r := pt^ MOD 3;
k := ABS(plt^);
pi^ := t;
END_PROGRAM
`;

  it("warns by default, the plain conversion warning kept", () => {
    expect(diags(src, MODES.def)).toEqual({
      errors: ["10:8: Cannot assign TIME to INT"],
      warnings: [
        `5:8: Cannot assign LTIME to INT${SOFT}`,
        `6:4: Condition must be a boolean or bit type, got INT${SOFT}`,
        "7:6: Cannot assign LTIME to INT without a conversion; use LTIME_TO_INT",
        `8:6: Cannot assign TIME to LREAL${SOFT}`,
        `9:10: Argument 'IN' of 'ABS' expects ANY_NUM, got LTIME${SOFT}`,
        `9:6: Cannot assign LTIME to LINT${SOFT}`,
      ],
    });
  });

  it("refuses them under iec-3 and --strict", () => {
    for (const mode of [MODES.iec3, MODES.strict]) {
      expect(diags(src, mode)).toEqual({
        errors: [
          "5:8: Cannot assign LTIME to INT",
          "6:4: Condition must be a boolean or bit type, got INT",
          "7:6: Cannot assign LTIME to INT without a conversion; use LTIME_TO_INT",
          "8:6: Cannot assign TIME to LREAL",
          "9:10: Argument 'IN' of 'ABS' expects ANY_NUM, got LTIME",
          "9:6: Cannot assign LTIME to LINT",
          "10:8: Cannot assign TIME to INT",
        ],
        warnings: [],
      });
    }
  });

  it("keeps a STRING into a BOOL pointee an error (it stored the address's truth)", () => {
    const r = compile(
      `PROGRAM Main
VAR b : BOOL; pb : POINTER TO BOOL; END_VAR
pb := ADR(b);
pb^ := 'abc';
END_PROGRAM
`,
      {},
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign STRING to BOOL",
    ]);
  });
});

describe("an error the statement had with p^ untyped", () => {
  const program = (stmt: string): string => `FUNCTION_BLOCK FI
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := a;
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 1; w : WORD; k : INT; lt : LTIME := LTIME#2ms; r : REAL; OUTR : LREAL;
  arr : ARRAY[0..3] OF INT; pi : POINTER TO INT; plt : POINTER TO LTIME; fi : FI; END_VAR
pi := ADR(x); plt := ADR(lt);
${stmt}
END_PROGRAM
`;
  const cases: [string, string[]][] = [
    ["arr[pi^] := lt;", ["10:13: Cannot assign LTIME to INT"]],
    ["x := MAX(lt, pi^);", ["10:6: Cannot assign LTIME to INT"]],
    ["w := SEL(pi^ > 0, lt, lt);", ["10:6: Cannot assign LTIME to WORD"]],
    [
      "IF SEL(pi^ > 0, r, r) THEN k := 1; END_IF;",
      ["10:4: Condition must be a boolean or bit type, got REAL"],
    ],
    [
      "CASE SEL(pi^ > 0, lt, lt) OF 1: k := 1; END_CASE;",
      ["10:6: CASE selector must be an integer, bit, or enum type, got LTIME"],
    ],
    [
      "OUTR := ABS(lt) + pi^;",
      ["10:13: Argument 'IN' of 'ABS' expects ANY_NUM, got LTIME"],
    ],
    [
      "OUTR := SHL(lt, pi^);",
      [
        "10:13: Argument 'IN' of 'SHL' expects ANY_BIT, got LTIME",
        "10:9: Cannot assign LTIME to LREAL",
      ],
    ],
    ["fi(a := 7, o => plt^);", ["10:17: Cannot assign INT to LTIME"]],
  ];

  for (const [stmt, errors] of cases) {
    it(`stays an error in every mode: ${stmt}`, () => {
      expect(diags(program(stmt), MODES.def).errors).toEqual(errors);
      for (const mode of [MODES.iec3, MODES.strict]) {
        expect(diags(program(stmt), mode).errors).not.toEqual([]);
      }
    });
  }

  it("still softens what only the typed p^ refuses", () => {
    expect(diags(program("pi^ := lt;"), MODES.def)).toEqual({
      errors: [],
      warnings: [`10:8: Cannot assign LTIME to INT${SOFT}`],
    });
  });
});

describe("an address offset beside a typed 64-bit pointee", () => {
  const src = `PROGRAM Main
VAR x : INT := 3; lt : LTIME := LTIME#2ms; plt : POINTER TO LTIME; pi : POINTER TO INT; k : INT; k2 : INT; END_VAR
plt := ADR(lt); pi := ADR(x);
k := ADR(x) - ADR(x) + 0 * plt^;
k2 := ADR(x) - ADR(x) + 0 * pi^;
END_PROGRAM
`;
  const message =
    "4:6: __XWORD gives a 64-bit address, which INT cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT";

  it("warns by default (its C++ ran with p^ untyped)", () => {
    expect(diags(src, MODES.def)).toEqual({
      errors: [],
      warnings: [`${message}${SOFT}`],
    });
  });

  it("refuses it under iec-3 and --strict", () => {
    for (const mode of [MODES.iec3, MODES.strict]) {
      expect(diags(src, mode)).toEqual({ errors: [message], warnings: [] });
    }
  });
});

describe("an __XWORD store beside a typed p^: an offset warns, an address stays refused", () => {
  const program = (stmt: string): string => `PROGRAM Main
VAR x : INT := 3; y : INT := 4; lt : LTIME := LTIME#2ms; lw : LWORD := 5;
  k : INT; w : WORD; d : DINT; si : SINT; ud : UDINT; b : BYTE; dw : DWORD;
  pi : POINTER TO INT; plt : POINTER TO LTIME; plw : POINTER TO LWORD; END_VAR
pi := ADR(x); plt := ADR(lt); plw := ADR(lw);
${stmt}
END_PROGRAM
`;
  const xword = (narrow: string): string =>
    `6:1: __XWORD gives a 64-bit address, which ${narrow} cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT`;
  const at = (col: number, narrow: string): string =>
    xword(narrow).replace("6:1:", `6:${col}:`);

  // An address difference plus a typed value: it ran with p^ untyped
  const offsets: [string, string][] = [
    ["k := ADR(x) - ADR(x) + 0 * plt^;", at(6, "INT")],
    ["d := ADR(x) - ADR(x) + 0 * plt^;", at(6, "DINT")],
    ["si := ADR(y) - ADR(x) + 0 * plt^;", at(7, "SINT")],
    ["k := ADR(x) - ADR(y) + plt^;", at(6, "INT")],
    ["k := ADR(x) - ADR(y) - plt^;", at(6, "INT")],
    ["w := ADR(x) - ADR(y) + 0 * plt^;", at(6, "WORD")],
    ["ud := ADR(x) - ADR(x) + 0 * plt^;", at(7, "UDINT")],
    ["b := ADR(x) - ADR(x) + 0 * plt^;", at(6, "BYTE")],
    ["dw := ADR(x) - ADR(x) + 0 * plt^;", at(7, "DWORD")],
  ];
  for (const [stmt, message] of offsets) {
    it(`warns by default, refuses under iec-3 and --strict: ${stmt}`, () => {
      expect(diags(program(stmt), MODES.def)).toEqual({
        errors: [],
        warnings: [`${message}${SOFT}`],
      });
      for (const mode of [MODES.iec3, MODES.strict]) {
        expect(diags(program(stmt), mode)).toEqual({
          errors: [message],
          warnings: [],
        });
      }
    });
  }

  // An address (a pointer plus an offset), or what development refused
  const refused: [string, string][] = [
    ["k := plt + 0 * pi^;", at(6, "INT")],
    ["k := plt + pi^;", at(6, "INT")],
    ["k := pi + 0 * pi^;", at(6, "INT")],
    ["w := plt + 0 * pi^;", at(6, "WORD")],
    ["k := SEL(pi^ > 0, plt + 1, plt + 1);", at(6, "INT")],
    ["k := SEL(pi^ > 0, ADR(x) - ADR(y) + 0 * lt, 1);", at(6, "INT")],
    ["k := ADR(x) - ADR(y) + plt;", at(6, "INT")],
  ];
  for (const [stmt, message] of refused) {
    it(`stays an error in every mode: ${stmt}`, () => {
      for (const mode of Object.values(MODES)) {
        const r = diags(program(stmt), mode);
        expect(r.errors).toEqual([message]);
        expect(r.warnings).toEqual([]);
      }
    });
  }
});

describe("comparison and selection functions of a date or time beside a number", () => {
  const src = `PROGRAM Main
VAR x : INT := 3; li : LINT := 6; lt : LTIME; t : TIME; d : DATE; b : BOOL; r : LREAL;
  pi : POINTER TO INT; END_VAR
pi := ADR(x);
b := GT(x, t);
r := MAX(t, x);
r := SEL(b, x, t);
b := GT(lt, d);
b := GT(pi^, t, x);
r := MUX(0, x, t);
b := EQ(li, lt);
r := LIMIT(li, lt, li);
b := GT(t, lt);
END_PROGRAM
`;
  const errors = [
    "5:6: GT cannot compare INT with TIME",
    "6:6: MAX cannot compare TIME with INT",
    "7:6: SEL cannot select between INT and TIME",
    "8:6: GT cannot compare LTIME with DATE",
    "9:6: GT cannot compare INT with TIME",
    "10:6: MUX cannot select between INT and TIME",
  ];

  it("refuses a 32-bit form (no C++ overload); an L form beside a number warns", () => {
    expect(diags(src, MODES.def)).toEqual({
      errors,
      warnings: [
        `11:6: EQ cannot compare LINT with LTIME${RAW}`,
        `12:6: LIMIT cannot compare LINT with LTIME${RAW}`,
      ],
    });
  });

  it("refuses the L forms under iec-3 and --strict", () => {
    for (const mode of [MODES.iec3, MODES.strict]) {
      expect(diags(src, mode)).toEqual({
        errors: [
          ...errors,
          "11:6: EQ cannot compare LINT with LTIME",
          "12:6: LIMIT cannot compare LINT with LTIME",
        ],
        warnings: [],
      });
    }
  });

  it("leaves a user FUNCTION named like one alone", () => {
    const r = compile(
      `FUNCTION GT : BOOL
VAR_INPUT a : INT; b : TIME; END_VAR
GT := TRUE;
END_FUNCTION
PROGRAM Main
VAR x : INT; t : TIME; b : BOOL; END_VAR
b := GT(x, t);
END_PROGRAM
`,
      {},
    );
    expect(r.errors.map((e) => e.message)).not.toContain(
      "GT cannot compare INT with TIME",
    );
  });

  it("leaves a library FUNCTION named like one alone", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION GT : BOOL
VAR_INPUT a : TIME; b : INT; END_VAR
GT := TIME_TO_INT(a) > b;
END_FUNCTION
FUNCTION MUX : INT
VAR_INPUT k : INT; a : TIME; b : INT; END_VAR
MUX := b;
END_FUNCTION
`,
          fileName: "l.st",
        },
      ],
      { name: "mylib", version: "1.0.0", namespace: "mylib" },
    );
    expect(lib.errors).toEqual([]);
    const src = `PROGRAM Main
VAR t : TIME := T#3ms; x : INT := 2; b1 : BOOL; k : INT; END_VAR
b1 := GT(t, x);
k := MUX(0, t, x);
END_PROGRAM
`;
    const bundled = discoverStlibs(path.resolve(__dirname, "../../libs"));
    for (const libraries of [[lib.archive], [...bundled, lib.archive]]) {
      for (const mode of Object.values(MODES)) {
        const r = compile(src, { ...mode, libraries });
        expect(r.errors).toEqual([]);
        expect(r.warnings).toEqual([]);
      }
    }
  });

  it("leaves an FB instance named like one alone", () => {
    const src = `FUNCTION_BLOCK FBX
VAR_INPUT a : TIME; b : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := TIME_TO_INT(a) + b;
END_FUNCTION_BLOCK
PROGRAM Main
VAR t : TIME := T#3ms; x : INT := 2; MAX : FBX; k : INT; END_VAR
MAX(a := t, b := x);
MAX(t, x);
k := MAX.o;
END_PROGRAM
`;
    for (const mode of Object.values(MODES)) {
      expect(diags(src, mode)).toEqual({ errors: [], warnings: [] });
    }
  });
});
