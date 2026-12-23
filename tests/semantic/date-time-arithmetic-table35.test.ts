// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Date and time arithmetic follows IEC 61131-3 Table 35: TIME +/- TIME, an
 * instant +/- a TIME, TIME + an instant, the difference of two instants of
 * one kind, TIME * or / a number, TIME / TIME and TIME, TOD or DT MOD a TIME.
 * Any other form with a DATE, TOD or DT operand, and a number +/- a TIME,
 * DATE, TOD or DT, is refused in every mode; a number +/- an L form and TOD
 * or DT MOD a number only under iec-3 and --strict. A number times a TIME is
 * a TIME in either order.
 */
import { describe, it, expect } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";

const TWINCAT3: DialectProfile = {
  id: "twincat3",
  name: "twincat3",
  extends: "iec-3",
  features: [
    "pointer_to",
    "reference_to",
    "ref_assign",
    "conditional_pragmas",
    "vendor_operators",
  ],
  semantics: {},
};

const VARS = `t : TIME := T#1s; lt : LTIME; d : DATE; tdv : TOD; dm : DT;
ld : LDATE; ltdv : LTOD; ldv : LDT; n : DINT := 2; r : REAL := 2.0;
u : UDINT; b : BOOL;`;

const errors = (body: string, opts: Partial<CompileOptions> = {}): string[] =>
  compile(
    `PROGRAM P\nVAR\n${VARS}\nEND_VAR\n${body}\nEND_PROGRAM\n`,
    opts,
  ).errors.map((e) => `${e.line}:${e.column}: ${e.message}`);

const FORMS =
  "date and time arithmetic is TIME + or - TIME, DATE, TOD or DT + or - TIME, " +
  "TIME + DATE, TOD or DT, DT - DT, TOD - TOD or DATE - DATE (a TIME), " +
  "TIME * or / a number, TIME / TIME and TIME, TOD or DT MOD TIME " +
  "(an L form counts as its short one)";

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["no dialect", {}],
  ["a vendor profile", { dialect: TWINCAT3 }],
  ["iec-3", { dialect: "iec-3" }],
  ["strict", { strict: true }],
];

/** Each refused statement and the operand types its message names. */
const REFUSED: Array<[string, string, string, string]> = [
  ["dm := dm + dm;", "+", "DT", "DT"],
  ["dm := DT#2020-01-01-00:00:00 + DT#2020-01-01-00:00:00;", "+", "DT", "DT"],
  ["tdv := tdv + tdv;", "+", "TOD", "TOD"],
  ["d := d + d;", "+", "DATE", "DATE"],
  ["t := t - dm;", "-", "TIME", "DT"],
  ["t := T#1s - D#2020-01-01;", "-", "TIME", "DATE"],
  ["t := dm - tdv;", "-", "DT", "TOD"],
  ["dm := dm * 2;", "*", "DT", "INT"],
  ["tdv := tdv * n;", "*", "TOD", "DINT"],
  ["dm := 2 * dm;", "*", "INT", "DT"],
  ["d := d / 2;", "/", "DATE", "INT"],
  ["tdv := tdv / r;", "/", "TOD", "REAL"],
  ["u := dm / dm;", "/", "DT", "DT"],
  ["d := d MOD d;", "MOD", "DATE", "DATE"],
  ["ldv := ldv + ldv;", "+", "LDT", "LDT"],
  ["ltdv := ltdv * 2;", "*", "LTOD", "INT"],
  ["lt := lt - ld;", "-", "LTIME", "LDATE"],
  ["lt := lt * lt;", "*", "LTIME", "LTIME"],
];

describe("date and time arithmetic outside Table 35", () => {
  for (const [label, opts] of MODES) {
    it(`refuses each form naming the allowed ones (${label})`, () => {
      const got = errors(REFUSED.map((f) => f[0]).join("\n"), opts);
      expect(got).toEqual(
        REFUSED.map(
          ([stmt, op, l, r], i) =>
            `${7 + i}:${stmt.indexOf(":=") + 4}: Operator '${op}' does not apply to ${l} and ${r}; ${FORMS}`,
        ),
      );
    });

    it(`accepts the Table 35 forms (${label})`, () => {
      expect(
        errors(
          `t := t + T#1s; t := t - T#1s; t := T#2s - t;
dm := dm + t; dm := dm - t; dm := t + dm; tdv := tdv + t; tdv := tdv - t; tdv := t + tdv;
d := d + T#1d; d := d - T#1d; d := T#1d + d;
t := dm - dm; t := tdv - tdv; t := d - d; t := DT#2020-01-02-00:00:00 - dm;
ldv := ldv + lt; ldv := dm + lt; lt := ldv - dm; lt := ld - ld; ld := ld - t; ltdv := ltdv + lt;
t := t * 2; t := t * r; t := t / n; t := t / 2.0; u := TIME_TO_UDINT(t / t);
lt := lt * n; lt := lt / 4;
t := t MOD T#300ms; tdv := tdv MOD T#1h; dm := dm MOD T#1h; t := t MOD n;
t := t + SEL(b, T#1s, T#2s);`,
          opts,
        ),
      ).toEqual([]);
    });
  }

  it("types a number times a TIME as a TIME, in either order", () => {
    for (const [, opts] of MODES) {
      expect(
        errors(
          "t := T#5s - n * T#1s;\nt := n * T#1s;\nt := t + n * T#1s;\nt := n * T#1s + T#1s;\nlt := n * lt;\nt := r * t;",
          opts,
        ),
      ).toEqual([]);
    }
  });

  for (const [label, opts] of MODES) {
    it(`refuses a number +/- a TIME, DATE, TOD or DT (${label})`, () => {
      expect(
        errors(
          "t := t + 100;\nt := t - n;\nt := n + t;\nt := 5 - t;\nd := d + 1;\ndm := dm - 1;\ntdv := tdv + n;",
          opts,
        ),
      ).toEqual([
        `7:6: Operator '+' does not apply to TIME and INT; ${FORMS}`,
        `8:6: Operator '-' does not apply to TIME and DINT; ${FORMS}`,
        `9:6: Operator '+' does not apply to DINT and TIME; ${FORMS}`,
        `10:6: Operator '-' does not apply to INT and TIME; ${FORMS}`,
        `11:6: Operator '+' does not apply to DATE and INT; ${FORMS}`,
        `12:7: Operator '-' does not apply to DT and INT; ${FORMS}`,
        `13:8: Operator '+' does not apply to TOD and DINT; ${FORMS}`,
      ]);
    });
  }

  const LONG_NUMBER_FORMS =
    "ld := ld + 1;\nlt := lt - n;\nltdv := ltdv + 1;\nldv := ldv - 1;\ntdv := tdv MOD 300;";

  it("accepts a number +/- an L form and TOD MOD a number by default", () => {
    expect(errors(LONG_NUMBER_FORMS)).toEqual([]);
    expect(errors(LONG_NUMBER_FORMS, { dialect: TWINCAT3 })).toEqual([]);
  });

  for (const [label, opts] of MODES.slice(2)) {
    it(`refuses a number +/- an L form and TOD MOD a number (${label})`, () => {
      expect(errors(LONG_NUMBER_FORMS, opts)).toEqual([
        `7:7: Operator '+' does not apply to LDATE and INT; ${FORMS}`,
        `8:7: Operator '-' does not apply to LTIME and DINT; ${FORMS}`,
        `9:9: Operator '+' does not apply to LTOD and INT; ${FORMS}`,
        `10:8: Operator '-' does not apply to LDT and INT; ${FORMS}`,
        `11:8: Operator 'MOD' does not apply to TOD and INT; ${FORMS}`,
      ]);
    });
  }
});
