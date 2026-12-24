// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * LDATE, LTOD and LDT (IEC 61131-3 Ed. 3): their literals, the implicit
 * conversion of DATE, TOD and DT to them, their arithmetic with LTIME and the
 * explicit conversions between the temporal types.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

type Options = Parameters<typeof compile>[1];
const MODES: Array<[string, Options]> = [
  ["no dialect", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["strict", { strict: true }],
];

const program = (body: string): string => `PROGRAM Main
VAR
  ld : LDATE; lt : LTOD; ldv : LDT; d : DATE; t : TOD; dt1 : DT;
  dur : LTIME; tm : TIME; n : LINT; x : BOOL;
END_VAR
${body}
END_PROGRAM
`;
const result = (body: string, options: Options) =>
  compile(program(body), { ...options, headerFileName: "generated.hpp" });
const errors = (body: string, options: Options): string[] =>
  result(body, options).errors.map((e) => e.message);

describe("LDATE, LTOD and LDT", () => {
  for (const [label, options] of MODES) {
    describe(label, () => {
      it("takes every literal spelling", () => {
        const r = result(
          `ld := LDATE#2024-01-15;
ld := LD#2024-1-5;
lt := LTOD#12:30:15.5;
lt := LTIME_OF_DAY#1:2:3;
ldv := LDT#2024-01-15-12:30:00;
ldv := LDATE_AND_TIME#2024-01-16-00:00:00;`,
          options,
        );
        expect(r.errors).toEqual([]);
        expect(r.cppCode).toContain("LD = 19737LL;");
        expect(r.cppCode).toContain("LT = 45015500000000LL;");
        expect(r.cppCode).toContain("LDV = 1705321800000000000LL;");
        expect(r.headerCode).toContain("IEC_LDATE LD;");
        expect(r.headerCode).toContain("IEC_LTOD LT;");
        expect(r.headerCode).toContain("IEC_LDT LDV;");
      });

      it("converts the short forms to the long ones implicitly, not back", () => {
        expect(
          errors("ld := d;\nlt := t;\nldv := dt1;\nx := ldv > dt1;", options),
        ).toEqual([]);
        expect(errors("d := ld;", options)).toEqual([
          "Cannot assign LDATE to DATE",
        ]);
        expect(errors("dt1 := ldv;", options)).toEqual([
          "Cannot assign LDT to DT",
        ]);
      });

      it("gives LTIME for the difference of long instants, and moves them by a duration", () => {
        expect(
          errors(
            "dur := ldv - ldv;\ndur := ldv - dt1;\ndur := lt - lt;\ndur := ld - ld;\nldv := ldv + LT#1h;\nldv := dt1 + LT#1h;\nlt := lt - T#1s;\nld := ld + LT#1d;",
            options,
          ),
        ).toEqual([]);
        // Converted as LTIME_TO_TIME: a warning by default
        expect(errors("tm := ldv - ldv;", options)).toEqual(
          label === "no dialect"
            ? []
            : [
                "Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
              ],
        );
      });

      it("splits and joins long instants in conversions", () => {
        const r = result(
          "ld := LDT_TO_LDATE(ldv);\nlt := LDT_TO_LTOD(ldv);\nldv := LDATE_TO_LDT(ld);\nd := LDATE_TO_DATE(ld);\nldv := DT_TO_LDT(dt1);\nn := LDT_TO_LINT(ldv);\nn := LDATE_TO_LINT(ld);",
          options,
        );
        expect(r.errors).toEqual([]);
        expect(r.cppCode).toContain(
          "LD = TO_LDATE(IEC_LDATE(iec_floor_div(static_cast<int64_t>(LDV), 86400000000000LL)));",
        );
        expect(r.cppCode).toContain(
          "LT = TO_LTOD(IEC_LTOD(TOD_NORMALIZE(static_cast<int64_t>(LDV))));",
        );
        expect(r.cppCode).toContain(
          "LDV = TO_LDT(IEC_LDT(strucpp::iec_mul<int64_t>({static_cast<int64_t>(LD), 86400000000000LL})));",
        );
        expect(r.cppCode).toContain(
          "LDV = TO_LDT(IEC_LDT(iec_long_value(static_cast<DT_t>(DT1))));",
        );
        expect(r.cppCode).toContain("N = TO_LINT(DATE_TO_NS(IEC_LDATE(LD)));");
      });

      it("keeps a variable named like a long type, except under iec-3", () => {
        expect(
          compile(
            "VAR_GLOBAL ldate : INT; END_VAR\nPROGRAM Main\nVAR_EXTERNAL ldate : INT; END_VAR\nVAR ltod : INT; END_VAR\nldate := 1; ltod := ldate;\nEND_PROGRAM\n",
            options,
          ).errors,
        ).toEqual(
          options.dialect === "iec-3"
            ? ["ldate", "ldate", "ltod"].map((name) =>
                expect.objectContaining({
                  message: `Identifier '${name}' is not allowed in IEC 61131-3 Ed. 3: an identifier may not be a keyword; rename it`,
                }),
              )
            : [],
        );
      });
    });
  }
});
