// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: values and refusals of standard functions, and of the operators they
 * are built as: the typed time functions of Table 35 and CONCAT_DATE_TOD.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../dialects/twincat3.json"),
    "utf8",
  ),
) as DialectProfile;

const SETS: readonly (readonly [string, Partial<CompileOptions>])[] = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["twincat3", { dialectIO: nodeDialectIO, dialect: TWINCAT }],
];

/** The messages of a body in PROGRAM Main with the variables of `vars`. */
function messages(
  vars: string,
  body: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } {
  const r = compile(
    `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`,
    options,
  );
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
}

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-stdvalues-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir !== "") fs.rmSync(tempDir, { recursive: true, force: true });
});

let runs = 0;
/** Run PROGRAM Main once and give R[1..n], or the fault's text. */
function run(
  source: string,
  n: number,
  options: Partial<CompileOptions> = {},
  flags?: string[],
): string[] {
  const result = compile(source, {
    ...options,
    headerFileName: "generated.hpp",
  });
  expect(result.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `stdvalues_${++runs}`,
    ...(flags !== undefined ? { extraFlags: flags } : {}),
    mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    try {
        p.run();
        for (int i = 1; i <= ${n}; ++i) std::cout << strucpp::iec_unwrap(p.R[i]) << "|";
    } catch (const std::exception& e) { std::cout << e.what() << "|"; }
    std::cout << std::endl;
    return 0;
}
`,
  })
    .trim()
    .split("|")
    .slice(0, -1);
}

const TIMES =
  "l : LTIME := LTIME#5s; t : TIME := T#5s; i : INT := 2; b : BOOL; s : STRING; td : TOD; d : DATE; r : TIME; rl : LTIME; dtv : DT; n : DINT; x : LREAL;";

describe("typed time functions — checks", () => {
  for (const [body, error] of [
    [
      "r := ADD_TIME(IN1 := t, XX := t);",
      "'ADD_TIME' takes two inputs, IN1 : TIME and IN2 : TIME (IEC 61131-3 Table 35)",
    ],
    [
      "r := ADD_TIME(t);",
      "'ADD_TIME' takes two inputs, IN1 : TIME and IN2 : TIME (IEC 61131-3 Table 35)",
    ],
    [
      "rl := SUB_LTIME(l, l, l);",
      "'SUB_LTIME' takes two inputs, IN1 : LTIME and IN2 : LTIME (IEC 61131-3 Table 35)",
    ],
    [
      "r := MUL_TIME();",
      "'MUL_TIME' takes two inputs, IN1 : TIME and IN2 : a number (IEC 61131-3 Table 35)",
    ],
    [
      "r := ADD_TIME(t, i);",
      "Argument 'IN2' of 'ADD_TIME' expects TIME, got INT",
    ],
    [
      "r := ADD_TIME(td, t);",
      "Argument 'IN1' of 'ADD_TIME' expects TIME, got TOD",
    ],
    [
      "r := MUL_TIME(t, s);",
      "Argument 'IN2' of 'MUL_TIME' expects ANY_NUM, got STRING",
    ],
    [
      "r := MUL_TIME(t, b);",
      "Argument 'IN2' of 'MUL_TIME' expects ANY_NUM, got BOOL",
    ],
    [
      "r := DIV_TIME(l, 2);",
      "Argument 'IN1' of 'DIV_TIME' expects TIME, got LTIME",
    ],
    [
      "rl := MUL_LTIME(l, t);",
      "MUL_LTIME takes a duration and a number: got LTIME and TIME",
    ],
    ["i := ADD_TIME(t, t);", "Cannot assign TIME to INT"],
    ["s := ADD_TIME(t, t);", "Cannot assign TIME to STRING"],
    ["x := ADD_LTIME(l, l);", "Cannot assign LTIME to LREAL"],
    ["n := MUL_LTIME(l, 2);", "Cannot assign LTIME to DINT"],
    [
      "dtv := CONCAT_DATE_TOD(d);",
      "'CONCAT_DATE_TOD' takes two inputs, DATE_IN : DATE and TOD_IN : TOD (IEC 61131-3 Table 36)",
    ],
    [
      "dtv := CONCAT_DATE_TOD(IN1 := d, IN2 := t);",
      "Argument 'IN2' of 'CONCAT_DATE_TOD' expects TOD, got TIME",
    ],
  ] as const) {
    it(`refuses ${body}`, () => {
      for (const [, options] of SETS) {
        expect(messages(TIMES, body, options).errors).toEqual([error]);
      }
    });
  }
});

const TIME_PROGRAM = `
FUNCTION_BLOCK F
METHOD PUBLIC G : TIME VAR_INPUT v : TIME; END_VAR G := SUB_TIME(IN2 := T#1s, IN1 := v); END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  r : ARRAY[1..18] OF LINT; l : LTIME := LTIME#5s; t : TIME := T#5s; i : INT := 2; p : REF_TO TIME;
  s : STRING; f : F; td : TOD := TOD#01:00:00; d : DATE := D#2020-01-02; dtv : DT; x : REAL := 2.5;
END_VAR
r[1] := TIME_TO_LINT(SUB_TIME(IN2 := T#2s, IN1 := T#5s));
r[2] := LTIME_TO_LINT(ADD_LTIME(l, LTIME#1s));
r[3] := LTIME_TO_LINT(SUB_LTIME(LTIME#1s, l));
r[4] := LTIME_TO_LINT(ADD_LTIME(l, t));
r[5] := LTIME_TO_LINT(ADD_LTIME(t, T#1s));
r[6] := LTIME_TO_LINT(MUL_LTIME(t, 2));
r[7] := LTIME_TO_LINT(DIV_LTIME(IN2 := i, IN1 := l));
r[8] := LTIME_TO_LINT(ADD_LTIME(l, l) + t);
IF ADD_LTIME(l, l) > t THEN r[9] := 1; END_IF;
s := TO_STRING(ADD_TIME(t, t));
IF s = 'T#10s' THEN r[10] := 1; END_IF;
r[11] := TO_LINT(ADD_TIME(t, t));
r[12] := TIME_TO_LINT(DIV_TIME(IN2 := x, IN1 := t));
p := REF(t);
r[13] := TIME_TO_LINT(ADD_TIME(p^, MUL_TIME(p^, i)));
r[14] := TIME_TO_LINT(f.G(T#3s));
dtv := CONCAT_DATE_TOD(TOD_IN := td, DATE_IN := d);
r[15] := DT_TO_LINT(dtv);
r[16] := LTIME_TO_LINT(DIV_LTIME(LTIME#1s, x));
t := ADD_TIME(EN := FALSE, IN1 := t, IN2 := t);
r[17] := TIME_TO_LINT(t);
r[18] := LTIME_TO_LINT(DIV_LTIME(LTIME#-9223372036854775808ns, i - 3));
END_PROGRAM
`;

describe.skipIf(!hasGpp)("typed time functions — values", () => {
  for (const [name, options] of SETS) {
    it(`gives the operators' values (${name})`, () => {
      expect(run(TIME_PROGRAM, 18, options)).toEqual([
        "3000",
        "6000000000",
        "-4000000000",
        "10000000000",
        "6000000000",
        "10000000000",
        "2500000000",
        "15000000000",
        "1",
        "1",
        "10000",
        "2000",
        "15000",
        "2000",
        "1577926800",
        "400000000",
        "5000",
        "-9223372036854775808",
      ]);
    });
  }

  it("faults on a zero divisor of DIV_LTIME", () => {
    for (const divisor of ["z", "x"]) {
      expect(
        run(
          `PROGRAM Main\nVAR r : ARRAY[1..1] OF LINT; l : LTIME := LTIME#5s; z : INT; x : REAL; END_VAR\nl := DIV_LTIME(l, ${divisor});\nEND_PROGRAM\n`,
          1,
        ),
      ).toEqual(["Division by zero in MAIN, line 3"]);
    }
  });
});

const LITERAL_PROGRAM = `
VAR_GLOBAL CONSTANT C : LTIME := -LTIME#-5s; END_VAR
PROGRAM Main
VAR r : ARRAY[1..12] OF LINT; l : LTIME; i : INT := -1; END_VAR
r[1] := LTIME_TO_LINT(MAX(LTIME#1s, LTIME#2s));
r[2] := LTIME_TO_LINT(MIN(LTIME#1s, LTIME#2s, LTIME#-3s));
r[3] := LTIME_TO_LINT(LIMIT(LTIME#1s, LTIME#5s, LTIME#3s));
IF GT(LTIME#2s, LTIME#1s) THEN r[4] := 1; END_IF;
r[5] := LDATE_TO_LINT(MAX(LDATE#1970-01-02, LDATE#1970-01-03));
r[6] := LTOD_TO_LINT(MIN(LTOD#00:00:01, LTOD#00:00:02));
r[7] := LDT_TO_LINT(MAX(LDT#1970-01-01-00:00:01, LDT#1969-01-01-00:00:00));
l := -LTIME#-5s;
r[8] := LTIME_TO_LINT(l + -LTIME#-5s);
r[9] := LTIME_TO_LINT(-(-LTIME#-5s));
r[10] := LTIME_TO_LINT(C);
r[11] := LTIME_TO_LINT(LTIME#-9223372036854775808ns / i);
r[12] := LTIME_TO_LINT(-LTIME#-9223372036854775807ns);
END_PROGRAM
`;

describe.skipIf(!hasGpp)("long date and time literals", () => {
  for (const [name, options] of SETS) {
    it(`compares and negates them (${name})`, () => {
      expect(run(LITERAL_PROGRAM, 12, options)).toEqual([
        "2000000000",
        "-3000000000",
        "3000000000",
        "1",
        "172800000000000",
        "1000000000",
        "1000000000",
        "10000000000",
        "-5000000000",
        "5000000000",
        "-9223372036854775808",
        "9223372036854775807",
      ]);
    });
  }
});

const INITIAL_PROGRAM = `
VAR_GLOBAL CONSTANT K : TIME := T#4s; N : INT := 2; END_VAR
TYPE
  S : STRUCT
    a : TIME := ADD(T#1s, T#2s); b : TIME := MUL(K, N); c : TOD := ADD_TOD_TIME(TOD#01:00:00, T#2s);
    d : LTIME := ADD(T#1s, T#2s); e : LTIME := MAX(LTIME#1s, LTIME#2s); f : TIME := SEL(TRUE, T#1s, SUB(K, T#1s));
    g : DINT := TIME_TO_DINT(DIV(T#3s, 2));
  END_STRUCT;
  D : TIME := MUL(T#1s, 3);
END_TYPE
FUNCTION_BLOCK F
VAR_INPUT p : TIME; END_VAR
VAR_OUTPUT o : TIME; END_VAR
METHOD PUBLIC M : TIME VAR a : ARRAY[0..1] OF TIME := [2(MUL(T#1s, 2))]; END_VAR M := a[1]; END_METHOD
o := p;
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  r : ARRAY[1..12] OF LINT; q : S; v : D; w : S := (a := SUB(T#3s, T#1s));
  a : ARRAY[0..2] OF TIME := [2(ADD(T#1s, T#2s)), DIV(T#1s, 4)]; f : F := (p := ADD(T#5s, T#2s));
END_VAR
r[1] := TIME_TO_LINT(q.a); r[2] := TIME_TO_LINT(q.b); r[3] := TOD_TO_LINT(q.c);
r[4] := LTIME_TO_LINT(q.d); r[5] := LTIME_TO_LINT(q.e); r[6] := TIME_TO_LINT(q.f);
r[7] := q.g; r[8] := TIME_TO_LINT(v); r[9] := TIME_TO_LINT(w.a);
r[10] := TIME_TO_LINT(a[1] + a[2]); f(); r[11] := TIME_TO_LINT(f.o); r[12] := TIME_TO_LINT(f.M());
END_PROGRAM
`;

describe("duration arithmetic functions in initial values", () => {
  for (const [name, options] of SETS) {
    it.skipIf(!hasGpp)(`gives a statement's values (${name})`, () => {
      expect(run(INITIAL_PROGRAM, 12, options)).toEqual([
        "3000",
        "8000",
        "3602000",
        "3000000000",
        "2000000000",
        "3000",
        "1500",
        "3000",
        "2000",
        "3250",
        "7000",
        "2000",
      ]);
    });
  }

  it("refuses wrong arguments there", () => {
    const errors = (type: string): string[] =>
      compile(`TYPE ${type} END_TYPE\nPROGRAM Main END_PROGRAM\n`).errors.map(
        (e) => e.message,
      );
    expect(errors("S : STRUCT a : TIME := ADD(T#1s, 5); END_STRUCT;")).toEqual([
      "'ADD' has no IEC 61131-3 Table 35 row for TIME and INT; with a date or time it takes TIME + TIME, TOD + TIME or DT + TIME (or their long forms)",
    ]);
    expect(errors("D : TIME := ADD_TIME(T#1s);")).toEqual([
      "'ADD_TIME' takes two inputs, IN1 : TIME and IN2 : TIME (IEC 61131-3 Table 35)",
    ]);
  });
});

describe.skipIf(!hasGpp)("CASE labels with a power", () => {
  it("match the integer power's value", () => {
    const source = `
VAR_GLOBAL CONSTANT K : INT := 2; END_VAR
TYPE SR : INT(0..9); END_TYPE
PROGRAM Main
VAR r : ARRAY[1..6] OF LINT; i : INT; n : INT := -1; four : INT := 4; w : WORD; s : SR; l : LINT := 1099511627776; END_VAR
CASE i OF 2 ** -1: r[1] := 1; ELSE r[1] := 2; END_CASE;
CASE n OF (-1) ** -3: r[2] := 1; ELSE r[2] := 2; END_CASE;
CASE four OF 2 ** -1 .. 2 ** 2: r[3] := 1; ELSE r[3] := 2; END_CASE;
CASE w OF K ** -1: r[4] := 1; ELSE r[4] := 2; END_CASE;
CASE s OF 7, 2 ** -1: r[5] := 1; ELSE r[5] := 2; END_CASE;
CASE l OF 2 ** 40: r[6] := 1; ELSE r[6] := 2; END_CASE;
END_PROGRAM
`;
    for (const [, options] of SETS) {
      expect(run(source, 6, options)).toEqual(["1", "1", "1", "1", "1", "1"]);
    }
  });
});

const MUX_VARS =
  "d : DINT := 65536; l : LINT := 4294967297; ud : UDINT := 1; ul : ULINT := 18446744073709551615; ui : UINT := 65535; m : DINT := -1;";

describe("MUX selector", () => {
  it("takes every integer type without a warning", () => {
    for (const [, options] of [
      ...SETS,
      ["strict", { strict: true }] as const,
    ]) {
      for (const k of ["d", "l", "ud", "ul", "ui", "LINT#1"]) {
        expect(
          messages(`${MUX_VARS} r : INT;`, `r := MUX(${k}, 10, 20);`, options),
        ).toEqual({ errors: [], warnings: [] });
      }
    }
  });

  it.skipIf(!hasGpp)(
    "is taken whole: out of range gives the last input",
    () => {
      const source = `
TYPE LONG : DINT; SR : DINT(0..100000); S : STRUCT a : INT := MUX(DINT#65536, 10, 20, 30); END_STRUCT; END_TYPE
PROGRAM Main
VAR r : ARRAY[1..12] OF LINT; ${MUX_VARS} a : LONG := 65536; s : SR := 65537; q : S; t : TIME; END_VAR
r[1] := MUX(d, 10, 20, 30); r[2] := MUX(l, 10, 20, 30); r[3] := MUX(ud, 10, 20, 30);
r[4] := MUX(ul, 10, 20, 30); r[5] := MUX(ui, 10, 20, 30); r[6] := MUX(m, 10, 20, 30);
r[7] := MUX(IN1 := 20, K := ud, IN0 := 10); r[8] := MUX(65536, 10, 20, 30); r[9] := MUX(a, 10, 20, 30);
r[10] := MUX(s, 10, 20, 30); r[11] := q.a; t := MUX(d, T#1s, T#2s); r[12] := TIME_TO_LINT(t);
END_PROGRAM
`;
      for (const [, options] of SETS) {
        expect(run(source, 12, options)).toEqual(
          "30 30 20 30 30 30 20 30 30 30 30 2000".split(" "),
        );
      }
    },
  );
});

const SIGNS =
  "d : DINT := -7; ud : UDINT := 3; l : LINT := -7; ul : ULINT := 3; dw : DWORD := 3; lw : LWORD := 3; i : INT := -7;";

const DIVISION_PROGRAM = `
TYPE SD : DINT(-10..10); SU : UDINT(0..10);
  S : STRUCT a : LINT := DINT#-7 / UDINT#3; b : LINT := MOD(DINT#-7, UDINT#3); END_STRUCT;
END_TYPE
VAR_GLOBAL CONSTANT K : LINT := DINT#-7 / UDINT#3; END_VAR
FUNCTION G : LINT VAR_INPUT a : DINT; b : UDINT; END_VAR G := a / b; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[1..26] OF LINT; ${SIGNS} sd : SD := -7; su : SU := 3; q : S; big : UDINT := 4000000000; one : DINT := 1;
  a : ARRAY[0..1] OF LINT := [2(DINT#-7 MOD UDINT#3)]; p : REF_TO UDINT; s : STRING; END_VAR
r[1] := d / ud; r[2] := d MOD ud; r[3] := DIV(d, ud); r[4] := MOD(d, ud); r[5] := i / ud;
r[6] := d / dw; r[7] := ud / d; r[8] := ud / -1; r[9] := -7 / ud; r[10] := (1 - 8) / ud;
r[11] := DIV(-7, ud); r[12] := DIV(IN2 := ud, IN1 := d); r[13] := DIV(sd, su); r[14] := sd / su;
r[15] := big / one + 1; r[16] := one + (d / ud) * 2; r[17] := ABS(ud / -1); r[18] := MAX(ud / -1, -5);
r[19] := q.a; r[20] := q.b; r[21] := K; r[22] := a[1]; r[23] := G(-7, 3);
p := REF(ud); r[24] := d / p^; s := TO_STRING(d / ud); IF s = '-2' THEN r[25] := 1; END_IF; r[26] := -(d / ud);
END_PROGRAM
`;

describe("division of a signed and an unsigned integer", () => {
  for (const [name, options] of SETS) {
    // TwinCAT: signed in 32 bits, unsigned beside a negative constant
    const [division, big] =
      options.dialect === TWINCAT
        ? ["0 1431655763 1431655763 1431655763", "-294967295 -3 0 4294967291"]
        : ["-3 -2 -2 -2", "4000000001 -3 3 -3"];
    it.skipIf(!hasGpp)(`goes by sign for 32 bits (${name})`, () => {
      expect(run(DIVISION_PROGRAM, 26, options)).toEqual(
        `-2 -1 -2 -1 -2 -2 0 ${division} -2 -2 -2 ${big} -2 -1 -2 -1 -2 -2 1 2`.split(
          " ",
        ),
      );
    });
  }

  it.skipIf(!hasGpp)("is signed for 64 bits", () => {
    const body = `r[1] := l / ul; r[2] := DIV(l, ul); r[3] := l MOD ul; r[4] := MOD(l, ul); r[5] := l / lw; r[6] := ul / -1;`;
    expect(
      run(
        `PROGRAM Main\nVAR r : ARRAY[1..6] OF LINT; ${SIGNS} END_VAR\n${body}\nEND_PROGRAM\n`,
        6,
      ),
    ).toEqual(["-2", "-2", "-1", "-1", "-2", "-3"]);
  });

  it("warns for 64 bits, an error under iec-3 and --strict", () => {
    for (const [body, message] of [
      [
        "l := l / ul;",
        "'/' mixes unsigned ULINT and signed LINT: the result is a LINT; convert one of them",
      ],
      [
        "l := MOD(l, ul);",
        "MOD mixes unsigned ULINT and signed LINT: the result is a LINT; convert one of them",
      ],
      [
        "ul := ul / -1;",
        "'/' mixes unsigned ULINT and a negative constant: the result is a LINT; convert one of them",
      ],
    ] as const) {
      for (const options of [
        { dialect: undefined },
        { dialectIO: nodeDialectIO, dialect: TWINCAT },
      ]) {
        expect(messages(SIGNS, body, options)).toEqual({
          errors: [],
          warnings: [
            options.dialect === undefined
              ? message
              : message.replace(
                  "the result is a LINT",
                  "divided as LINT, not by value",
                ),
          ],
        });
      }
      for (const options of [{ dialect: "iec-3" }, { strict: true }]) {
        expect(messages(SIGNS, body, options).errors).toEqual([message]);
      }
    }
  });

  it("says nothing where the division is exact as written", () => {
    for (const body of [
      "d := d / ud;",
      "ud := ud / 5;",
      "ul := ul / DINT#2;",
      "l := l / ud;",
      "ul := ul MOD 7;",
    ]) {
      expect(messages(SIGNS, body, { strict: true })).toEqual({
        errors: [],
        warnings: [],
      });
    }
  });
});

describe.skipIf(!hasGpp)("NEG of an integer", () => {
  it("is the unary minus", () => {
    const source = `
TYPE SR : USINT(0..200); S : STRUCT a : INT := NEG(USINT#200); END_STRUCT; END_TYPE
PROGRAM Main
VAR r : ARRAY[1..12] OF LINT; u : USINT := 200; ui : UINT := 60000; w : WORD := 3; i : INT := -32768;
  sr : SR := 5; q : S; m : LINT := LINT#-9223372036854775808; b : USINT; s : STRING; END_VAR
r[1] := NEG(u); r[2] := NEG(IN := ui); r[3] := NEG(w); r[4] := NEG(i); r[5] := NEG(sr); r[6] := q.a;
r[7] := NEG(m); b := NEG(u); r[8] := b; r[9] := NEG(u) + 1; r[10] := NEG(NEG(u));
r[11] := ABS(NEG(u)) + ABS(-u);
s := TO_STRING(NEG(u)); IF s = '-200' THEN r[12] := 1; END_IF;
END_PROGRAM
`;
    for (const [, options] of SETS) {
      expect(run(source, 12, options)).toEqual(
        "-200 -60000 -3 32768 -5 -200 -9223372036854775808 56 -199 200 400 1".split(
          " ",
        ),
      );
    }
  });
});

describe.skipIf(!hasGpp)(
  "long durations and REAL conversions past their range",
  () => {
    it("wrap without undefined behaviour", () => {
      const source = `
TYPE S : STRUCT a : LTIME := LTIME#106751d * 3; END_STRUCT; END_TYPE
PROGRAM Main
VAR r : ARRAY[1..18] OF LINT; l : LTIME := LTIME#106751d; m : LTIME := LTIME#-9223372036854775808ns; i : INT := 3;
  x : LREAL := 1.0E30; y : REAL := -1.0E30; z : LREAL := -5.5; a : LDT := LDT#2262-04-11-00:00:00; d : LDATE := LDATE#2262-04-11; q : S; END_VAR
r[1] := LTIME_TO_LINT(l * 3); r[2] := LTIME_TO_LINT(i * l); r[3] := LTIME_TO_LINT(MUL_LTIME(l, i));
r[4] := LTIME_TO_LINT(ADD_LTIME(l, l)); r[5] := LTIME_TO_LINT(-m); r[6] := LTIME_TO_LINT(l * 3 + l);
r[7] := LTIME_TO_LINT(a - LDT#1700-01-01-00:00:00); r[8] := LTIME_TO_LINT(d - LDATE#1700-01-01);
r[9] := LTIME_TO_LINT(MUL_LTIME(l, x)); r[10] := TIME_TO_LINT(LREAL_TO_TIME(x)); r[11] := LTIME_TO_LINT(LREAL_TO_LTIME(x));
r[12] := TIME_TO_LINT(REAL_TO_TIME(y)); r[13] := LTIME_TO_LINT(TO_LTIME(z)); r[14] := DT_TO_LINT(LREAL_TO_DT(x));
r[15] := DATE_TO_LINT(LREAL_TO_DATE(x)); r[16] := TIME_TO_LINT(LREAL_TO_TIME(1500.7)); r[17] := LTIME_TO_LINT(q.a);
r[18] := TIME_TO_LINT(LREAL_TO_TIME(z));
END_PROGRAM
`;
      expect(
        run(source, 18, {}, [
          "-fsanitize=undefined,float-cast-overflow",
          "-fno-sanitize-recover=all",
        ]),
      ).toEqual([
        "9223115126290448384",
        "9223115126290448384",
        "9223115126290448384",
        "-171273709551616",
        "-9223372036854775808",
        "-342547419103232",
        "-703121673709551616",
        "-703121673709551616",
        "0",
        "0",
        "5076964154930102272",
        "0",
        "-5",
        "0",
        "0",
        "1500",
        "9223115126290448384",
        "4294967291",
      ]);
    });
  },
);
