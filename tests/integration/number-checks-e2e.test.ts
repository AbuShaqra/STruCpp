// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Checks of numbers: bit operators on a REAL, LTIME arguments, subrange bounds
 * in parentheses, untyped constants of functions, and literals of dates,
 * durations and REALs that do not exist or do not fit.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const SETS: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", { features: TWINCAT }],
];

const program = (vars: string, body = "", units = ""): string =>
  `${units}\nPROGRAM Main VAR ${vars} END_VAR ${body} END_PROGRAM\n`;

const messages = (
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } => {
  const result = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
  });
  return {
    errors: result.errors.map((e) => e.message),
    warnings: result.warnings.map((e) => e.message),
  };
};

/** The only error of `source` in every set matches `text`. */
const refusedEverywhere = (source: string, text: RegExp): void => {
  for (const [name, options] of SETS) {
    const { errors } = messages(source, options);
    expect(errors, `${name}: ${source}`).toHaveLength(1);
    expect(errors[0], `${name}: ${source}`).toMatch(text);
  }
};

/** `source` gives neither an error nor a warning in any set. */
const cleanEverywhere = (source: string): void => {
  for (const [name, options] of SETS) {
    expect(messages(source, options), `${name}: ${source}`).toEqual({
      errors: [],
      warnings: [],
    });
  }
};

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-number-checks-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir !== "") fs.rmSync(tempDir, { recursive: true, force: true });
});

let runs = 0;
/** The elements of `r`, an ARRAY[0..count-1] OF LINT or ULINT, after one scan. */
const values = (
  source: string,
  count: number,
  options: Partial<CompileOptions> = {},
): string[] => {
  const result = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
  });
  expect(result.errors.map((e) => e.message)).toEqual([]);
  const prints = Array.from(
    { length: count },
    (_, i) => `std::cout << p.R[${i}].get() << "\\n";`,
  ).join(" ");
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); ${prints} }`,
    testName: `number_checks_${runs++}`,
  }).split(/\r?\n/);
};

describe("bit operators on a REAL", () => {
  it("refuses AND, OR and XOR", () => {
    for (const [vars, body] of [
      ["r : DWORD; a : REAL; w : DWORD;", "r := a AND w;"],
      ["r : BOOL; a : REAL; b : BOOL;", "r := a AND b;"],
      ["w : DWORD;", "w := w OR 1.5;"],
      ["r : REAL; a : REAL;", "r := a XOR 3;"],
      ["r : BOOL; a : A;", "r := a XOR a;"],
      ["r : DWORD := 1.5 AND 3;", ""],
      ["r : ARRAY[0..0] OF DWORD := [1.5 AND 3];", ""],
    ] as const) {
      refusedEverywhere(
        program(vars, body, "TYPE A : LREAL; END_TYPE"),
        /^Operator '(AND|OR|XOR)' does not apply to .*; AND, OR and XOR take bit strings or BOOL, no REAL or LREAL$/,
      );
    }
  });

  it("refuses NOT", () => {
    for (const [vars, body] of [
      ["r : REAL; a : REAL;", "r := NOT a;"],
      ["r : BOOL; a : A;", "r := NOT a;"],
      ["r : BOOL;", "r := NOT 1.5;"],
      ["r : BOOL; a : LREAL;", "IF NOT a THEN r := TRUE; END_IF"],
      ["r : DWORD := NOT 1.5;", ""],
      ["r : ARRAY[0..0] OF BOOL := [NOT 1.5];", ""],
      ["s : S;", ""],
    ] as const) {
      const type = vars.startsWith("s : S")
        ? "TYPE S : STRUCT f : BOOL := NOT 1.5; END_STRUCT END_TYPE"
        : "TYPE A : LREAL; END_TYPE";
      refusedEverywhere(
        program(vars, body, type),
        /^Operator 'NOT' does not apply to \w+; NOT takes a bit string or BOOL$/,
      );
    }
  });

  it("keeps comparisons of REALs and integer powers", () => {
    cleanEverywhere(
      program(
        "r : BOOL; a : REAL; w : DWORD;",
        "r := NOT (a > 1.0) AND a < 2.0; w := w OR 2 ** 3;",
      ),
    );
  });

  it.runIf(hasGpp)("computes an integer power as an operand", () => {
    expect(
      values(
        program(
          "r : ARRAY[0..4] OF ULINT; w : DWORD := 1; l : LWORD := 1; i : INT := 2; c : DWORD := K OR 2 ** 3;",
          `r[0] := w OR 2 ** 31; r[1] := 2 ** 40 OR l; r[2] := w XOR i ** 2 + 1;
           IF (i ** 2 AND 4) = 4 THEN r[3] := 1; END_IF r[4] := c;`,
          "VAR_GLOBAL CONSTANT K : DWORD := 1; END_VAR",
        ),
        5,
      ),
    ).toEqual(["2147483649", "1099511627777", "4", "1", "9"]);
  });
});

describe("subrange bounds with parentheses", () => {
  it.runIf(hasGpp)("takes them in every declaration", () => {
    const units = `
VAR_GLOBAL CONSTANT K : ARRAY[0..1] OF INT := [6, 7]; END_VAR
TYPE S1 : INT(MAX(1, 2)..5); S2 : INT(-(1 + 1)..5); S3 : INT((1 + 1)..(2 + 3)) := 4; END_TYPE
TYPE T : STRUCT f : INT((3 + 4)..9); END_STRUCT END_TYPE
FUNCTION F : INT VAR_INPUT x : INT((1 + 1)..5); END_VAR F := x; END_FUNCTION`;
    expect(
      values(
        program(
          `r : ARRAY[0..7] OF LINT; a : S1; b : S2; c : S3; d : T; e : INT((1 + 1)..5);
           f1 : ARRAY[0..1] OF INT(MIN(8, 9)..(10)); g : INT(((3))..4) := 4; h : INT(-(1)..(1));`,
          `r[0] := a; r[1] := b; r[2] := c; r[3] := d.f; r[4] := e; r[5] := f1[1]; r[6] := g; r[7] := h + F(3);`,
          units,
        ),
        8,
        { features: ["+inline_subranges"] },
      ),
    ).toEqual(["2", "-2", "4", "7", "2", "8", "4", "2"]);
  });

  it("still tells a typed enumeration from a subrange", () => {
    cleanEverywhere(
      program(
        "e : E;",
        "e := E#k2;",
        "TYPE E : (k1 := (1 + 1), k2 := 5); END_TYPE",
      ),
    );
  });
});

describe("an LTIME passed to a TIME input", () => {
  const units = `
TYPE A : TIME; END_TYPE
FUNCTION F : TIME VAR_INPUT x : TIME; y : A; END_VAR F := x + y; END_FUNCTION
FUNCTION_BLOCK FB VAR_INPUT x : TIME; END_VAR VAR_OUTPUT y : TIME; END_VAR
  METHOD PUBLIC M : TIME VAR_INPUT x : TIME; END_VAR M := x; END_METHOD
  y := x; END_FUNCTION_BLOCK`;
  it.runIf(hasGpp)("is converted", () => {
    expect(
      values(
        program(
          "r : ARRAY[0..5] OF LINT; l : LTIME := LTIME#3s; f1 : FB;",
          `r[0] := TIME_TO_LINT(F(LTIME#5s, LTIME#1s));
           r[1] := TIME_TO_LINT(F(y := LTIME#5s, x := T#1s));
           r[2] := TIME_TO_LINT(F((LTIME#5s), l));
           r[3] := TIME_TO_LINT(F(l + LTIME#1s, LTIME#1s * 2));
           f1(x := LTIME#7s); r[4] := TIME_TO_LINT(f1.y);
           r[5] := TIME_TO_LINT(f1.M(LTIME#8s));`,
          units,
        ),
        6,
      ),
    ).toEqual(["6000", "6000", "8000", "6000", "7000", "8000"]);
  });

  it("warns once per argument, and is an error under iec-3", () => {
    const source = program("t : TIME;", "t := F(LTIME#5s, T#1s);", units);
    expect(messages(source)).toEqual({
      errors: [],
      warnings: [
        "Cannot pass LTIME to an input of type TIME without a conversion; use LTIME_TO_TIME",
      ],
    });
    expect(messages(source, { dialect: "iec-3" }).errors).toEqual([
      "Cannot assign LTIME to TIME",
    ]);
  });
});

describe("untyped constants of MOD and of numeric functions", () => {
  it("fit every type that holds their value", () => {
    for (const value of [
      "5 MOD 3",
      "MAX(5, 6)",
      "MIN(5, 6)",
      "ABS(-5)",
      "ADD(1, 2, 3)",
      "SUB(IN2 := 1, IN1 := 4)",
      "MUL(2, 3)",
      "DIV(7, 2)",
      "MOD(5, 3)",
      "MOVE(5)",
      "LIMIT(1, 9, 3)",
      "MAX(MIN(5, 6), 6 MOD 4) + 1",
    ]) {
      for (const type of ["USINT", "UINT", "UDINT", "ULINT", "DWORD"]) {
        cleanEverywhere(
          program(`r : ${type}; c : ${type} := ${value};`, `r := ${value};`),
        );
      }
      cleanEverywhere(
        program(
          "r : UDINT;",
          `r := F(${value});`,
          "FUNCTION F : UDINT VAR_INPUT x : UDINT; END_VAR F := x; END_FUNCTION",
        ),
      );
    }
  });

  it("warn where they do not fit, and a negative one is refused under iec-3", () => {
    expect(messages(program("r : USINT;", "r := MAX(300, 2);"))).toEqual({
      errors: [],
      warnings: [
        "The constant expression is 300, outside USINT (0..255): it wraps",
      ],
    });
    const negative = program("r : UDINT;", "r := SUB(1, 2);");
    expect(messages(negative)).toEqual({
      errors: [],
      warnings: [
        "The constant expression is -1, outside UDINT (0..4294967295): it wraps",
      ],
    });
    expect(messages(negative, { dialect: "iec-3" }).errors).toEqual([
      "Cannot assign INT to UDINT",
    ]);
  });

  it("keep the type of a typed or named operand", () => {
    for (const value of ["ADD(INT#1, 2)", "MAX(i, 5)", "INT#5 MOD 3"]) {
      refusedEverywhere(
        program("r : UDINT; i : INT;", `r := ${value};`),
        /^Cannot assign INT to UDINT$/,
      );
    }
  });

  it.runIf(hasGpp)("are exact past DINT", () => {
    const cases: Array<[string, string]> = [
      ["18446744073709551615 MOD 10", "5"],
      ["2 ** 64 - 1", "18446744073709551615"],
      ["2 ** 70 / 2 ** 60", "1024"],
      ["ADD(2147483647, 1)", "2147483648"],
      ["ADD(4294967290, 1)", "4294967291"],
      ["MAX(5, 9223372036854775808) - 1", "9223372036854775807"],
      ["MUL(65536, 65536) MOD 7", "4"],
      ["MAX(MUL(100000, 100000), 5)", "10000000000"],
      ["LIMIT(0, 5000000000, 4000000000)", "4000000000"],
      ["c", "10000000000"],
    ];
    expect(
      values(
        program(
          `r : ARRAY[0..${cases.length - 1}] OF ULINT; c : ULINT := MUL(100000, 100000);`,
          cases.map(([value], i) => `r[${i}] := ${value};`).join(" "),
        ),
        cases.length,
      ),
    ).toEqual(cases.map(([, value]) => value));
  });

  it.runIf(hasGpp)("keep a power real where it is stored in an LREAL", () => {
    expect(
      values(
        program(
          "r : ARRAY[0..2] OF BOOL; l : LREAL;",
          `l := MAX(2 ** 40 / 3, 1); r[0] := l > 366503875925.1;
           l := MIN(MAX(2 ** 40 / 3, 1), 2 ** 50); r[1] := l > 366503875925.1;
           l := ADD(2 ** 70, 1); r[2] := l > 1.0E21;`,
        ),
        3,
      ),
    ).toEqual(["1", "1", "1"]);
  });
});

/** `literal` as a statement, an initial value, an ARRAY element, a STRUCT default and a TYPE default. */
const places = (type: string, literal: string): string[] => [
  program(`r : ${type};`, `r := ${literal};`),
  program(`r : ${type} := ${literal};`),
  program(`r : ARRAY[0..0] OF ${type} := [${literal}];`),
  program(
    "r : S;",
    "",
    `TYPE S : STRUCT f : ${type} := ${literal}; END_STRUCT END_TYPE`,
  ),
  program("r : A;", "", `TYPE A : ${type} := ${literal}; END_TYPE`),
];

describe("dates and times that do not exist", () => {
  it("are refused", () => {
    for (const [type, literal] of [
      ["DATE", "D#2024-02-30"],
      ["DATE", "D#2023-02-29"],
      ["DATE", "D#2100-02-29"],
      ["DATE", "D#2024-13-01"],
      ["DATE", "D#2024-00-10"],
      ["DATE", "D#2024-04-31"],
      ["DATE", "D#2024-04-00"],
      ["LDATE", "LDATE#2024-02-30"],
      ["TOD", "TOD#01:99:00"],
      ["TOD", "TOD#01:00:60"],
      ["LTOD", "LTOD#99:00:00"],
      ["LTOD", "LTOD#24:00:00"],
      ["DT", "DT#2024-01-01-24:00:00"],
      ["DT", "DT#2024-02-30-00:00:00"],
      ["LDT", "LDT#2024-02-20-00:61:00"],
    ] as const) {
      for (const source of places(type, literal)) {
        refusedEverywhere(source, /literal '.*' does not exist: /);
      }
    }
  });

  it("are told from those that do", () => {
    for (const [type, literal] of [
      ["DATE", "D#2024-2-29"],
      ["DATE", "D#2000-02-29"],
      ["LDATE", "LDATE#1900-12-31"],
      ["TOD", "TOD#23:59:59.999"],
      ["LTOD", "LTOD#23:59:59.999999999"],
      ["DT", "DT#2024-12-31-23:59:59"],
      ["LDT", "LDT#2024-02-29-00:00"],
    ] as const) {
      cleanEverywhere(program(`r : ${type};`, `r := ${literal};`));
    }
  });
});

describe("units of a duration", () => {
  it("come from the largest down, each once, a fraction last", () => {
    for (const units of ["1s1s", "1s1h", "1ms1s", "4ms13d"]) {
      for (const [type, prefix] of [
        ["TIME", "T#"],
        ["LTIME", "LTIME#-"],
      ] as const) {
        for (const source of places(type, `${prefix}${units}`)) {
          refusedEverywhere(
            source,
            /: its units come in the order d, h, m, s, ms, us, ns, each once$/,
          );
        }
      }
    }
    const fractions = program("r : TIME;", "r := T#1.5h30m;");
    expect(messages(fractions)).toEqual({ errors: [], warnings: [] });
    expect(messages(fractions, { dialect: "iec-3" }).errors).toEqual([
      "Duration literal 'T#1.5H30M': a fraction before the last unit needs the feature duration_unit_fractions",
    ]);
    for (const literal of [
      "T#25h_15m",
      "T#1D2h3m4s5ms",
      "t#1h30.5m",
      "T#90m",
    ]) {
      cleanEverywhere(program("r : TIME;", `r := ${literal};`));
    }
    cleanEverywhere(program("r : LTIME;", "r := LTIME#-1d2h_3m4s5ms6us7.0ns;"));
  });

  it("overflow in the first one only", () => {
    const source = program("r : TIME;", "r := T#1h90m;");
    const text =
      "Duration literal 'T#1H90M': 90m is 1h or more; only the first unit may overflow";
    expect(messages(source)).toEqual({ errors: [], warnings: [text] });
    expect(messages(source, { dialect: "iec-3" }).errors).toEqual([text]);
  });
});

describe("REAL literals past their range", () => {
  it("are refused when typed", () => {
    for (const literal of ["REAL#1.0E39", "REAL#-3.5E38", "LREAL#1.0E309"]) {
      for (const source of places("LREAL", literal)) {
        refusedEverywhere(
          source,
          /^Typed literal '.*' is outside the range of L?REAL$/,
        );
      }
    }
  });

  it("warn when stored in a REAL", () => {
    for (const literal of ["3.5E38", "-1.0E300", "(1.0E39)"]) {
      for (const [name, options] of SETS) {
        for (const source of [
          ...places("REAL", literal),
          program(
            "r : REAL;",
            `r := F(${literal});`,
            "FUNCTION F : REAL VAR_INPUT x : REAL; END_VAR F := x; END_FUNCTION",
          ),
        ]) {
          const { errors, warnings } = messages(source, options);
          expect(errors, `${name}: ${source}`).toEqual([]);
          expect(warnings, `${name}: ${source}`).toEqual([
            expect.stringMatching(
              /^The constant .* is outside REAL \(up to 3\.4028235E38\): it becomes infinite$/,
            ),
          ]);
        }
      }
    }
  });

  it("are told from those that fit", () => {
    cleanEverywhere(
      program(
        "r : REAL; l : LREAL; b : BOOL;",
        "r := 3.4028235E38; r := 1.0E-60; r := REAL#-3.4028235E38; l := 1.0E300; l := LREAL#1.7E308; b := r < 1.0E300;",
      ),
    );
  });
});
