// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a comparison of an unsigned operand of 32 bits or more and a signed
 * one compared unsigned in the C++: with `ud := 14` and `d := -5`, `ud > d`
 * was FALSE. A 32-bit unsigned operand (UDINT, DWORD) beside a signed one now
 * compares by value as LINT, and the standard GT, GE, EQ, LE, LT and NE
 * compare by value in the runtime; both still warn (an error under
 * --strict). A 64-bit unsigned operand (ULINT, LWORD) beside a signed one has
 * no wider type: the operator stays unsigned and warns, and a negative
 * constant there is an error. Every pairing is built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const UNSIGNED = [
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
];
const SIGNED = ["SINT", "INT", "DINT", "LINT"];
const OPERATORS: Array<[string, string, (u: number, s: number) => boolean]> = [
  [">", "GT", (u, s) => u > s],
  [">=", "GE", (u, s) => u >= s],
  ["=", "EQ", (u, s) => u === s],
  ["<=", "LE", (u, s) => u <= s],
  ["<", "LT", (u, s) => u < s],
  ["<>", "NE", (u, s) => u !== s],
];
const bits = (t: string): number =>
  ({ USINT: 8, BYTE: 8, UINT: 16, WORD: 16, UDINT: 32, DWORD: 32 })[t] ?? 64;

/** Every pairing (u = 14, s = -5): its value, and whether it must warn or stay unsigned. */
interface Case {
  expr: string;
  expected: boolean;
  warns: boolean;
  unsigned: boolean;
}
const CASES: Case[] = [];
for (const u of UNSIGNED) {
  for (const s of SIGNED) {
    const mixed = bits(u) >= 32 && (s !== "LINT" || bits(u) === 64);
    for (const [op, fn, value] of OPERATORS) {
      const operatorUnsigned = mixed && bits(u) === 64;
      CASES.push(
        {
          expr: `u_${u} ${op} s_${s}`,
          expected: value(14, -5),
          warns: mixed,
          unsigned: operatorUnsigned,
        },
        {
          expr: `s_${s} ${op} u_${u}`,
          expected: value(-5, 14),
          warns: mixed,
          unsigned: operatorUnsigned,
        },
        {
          expr: `${fn}(u_${u}, s_${s})`,
          expected: value(14, -5),
          warns: mixed,
          unsigned: false,
        },
        {
          expr: `${fn}(s_${s}, u_${u})`,
          expected: value(-5, 14),
          warns: mixed,
          unsigned: false,
        },
      );
    }
  }
}

const sourceOf = (cases: Case[]): string => `PROGRAM Main
VAR ${UNSIGNED.map((u) => `u_${u} : ${u} := 14;`).join(" ")} ${SIGNED.map((s) => `s_${s} : ${s} := -5;`).join(" ")}
  r : ARRAY[0..${cases.length - 1}] OF BOOL; END_VAR
${cases.map((c, k) => `r[${k}] := ${c.expr};`).join("\n")}
END_PROGRAM`;

const at = (body: string, strict = false): string[] => {
  const r = compile(
    `PROGRAM Main
VAR ud : UDINT := 14; d : DINT := -5; u : ULINT := 14; l : LINT := -5; b : BOOL; END_VAR
${body}
END_PROGRAM`,
    { strict },
  );
  return [
    ...r.errors.map((e) => `error ${e.message}`),
    ...r.warnings.map((w) => `warning ${w.message}`),
  ].filter((m) => m.includes("mixes unsigned"));
};

describe("S20 item 55: comparisons of an unsigned and a signed operand", () => {
  it("compares UDINT and DINT by value as LINT, warns, and refuses it under --strict", () => {
    const message =
      "'>' mixes unsigned UDINT and signed DINT: compared by value as LINT; convert one of them";
    expect(at("b := ud > d;")).toEqual([`warning ${message}`]);
    expect(at("b := ud > d;", true)).toEqual([`error ${message}`]);
    const r = compile(`PROGRAM Main
VAR ud : UDINT := 14; d : DINT := -5; b : BOOL; END_VAR
b := ud > d;
END_PROGRAM`);
    expect(r.cppCode).toContain(
      "B = static_cast<LINT_t>(UD) > static_cast<LINT_t>(D);",
    );
  });

  it("warns on the comparison functions, which compare by value", () => {
    const message =
      "GT mixes unsigned UDINT and signed DINT: compared by value; convert one of them";
    expect(at("b := GT(ud, d);")).toEqual([`warning ${message}`]);
    expect(at("b := GT(ud, d);", true)).toEqual([`error ${message}`]);
  });

  it("warns on ULINT and LINT, which stay unsigned, and refuses a negative constant there", () => {
    expect(at("b := u > l;")).toEqual([
      "warning '>' mixes unsigned ULINT and signed LINT: compared as unsigned, a negative value counts as a large ULINT; convert one of them",
    ]);
    expect(at("b := u > -5;")).toEqual([
      "error '>' mixes unsigned ULINT and a negative constant: compared as unsigned, a negative value counts as a large ULINT; convert one of them",
    ]);
    expect(at("b := GT(u, -5);")).toEqual([
      "error GT mixes unsigned ULINT and a negative constant: compared as unsigned, a negative value counts as a large ULINT; convert one of them",
    ]);
    expect(at("b := ud > -5;")).toEqual([
      "warning '>' mixes unsigned UDINT and a negative constant: compared by value as LINT; convert one of them",
    ]);
  });

  it("leaves constants that fit, a wider signed operand and a user FUNCTION GT alone", () => {
    expect(
      at("b := ud > 5; b := ud > 0; b := u > 0; b := ud > l; b := EQ(ud, 5);"),
    ).toEqual([]);
    const r = compile(`FUNCTION GT : BOOL
VAR_INPUT a : UDINT; b : DINT; END_VAR
GT := TRUE;
END_FUNCTION
PROGRAM Main
VAR ud : UDINT := 14; d : DINT := -5; b : BOOL; END_VAR
b := GT(ud, d);
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.filter((w) => w.message.includes("mixes unsigned")),
    ).toEqual([]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-mcmp-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("gives the value except ULINT and LWORD operators, and warns exactly on the mixes", () => {
      const result = compile(sourceOf(CASES), {
        headerFileName: "generated.hpp",
      });
      expect(result.errors).toEqual([]);
      const flagged = new Set(
        result.warnings
          .filter((d) => d.message.includes("mixes unsigned"))
          .map((d) => d.line - 4),
      );
      expect(CASES.filter((_, k) => flagged.has(k)).map((c) => c.expr)).toEqual(
        CASES.filter((c) => c.warns).map((c) => c.expr),
      );
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_mixed_sign_compare",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    for (int k = 0; k < ${CASES.length}; ++k) std::cout << (p.R[k].get() ? 1 : 0) << "\\n";
    return 0;
}
`,
      });
      const values = stdout
        .trim()
        .split("\n")
        .map((v) => v === "1");
      expect(values.length).toBe(CASES.length);
      const wrong = CASES.flatMap((c, k) =>
        values[k] !== c.expected ? [c.expr] : [],
      );
      // UDINT and DINT, DWORD and INT, and the functions on ULINT give the value
      for (const expr of [
        "u_UDINT > s_DINT",
        "u_UDINT >= s_SINT",
        "s_INT < u_DWORD",
        "GT(u_UDINT, s_DINT)",
        "LT(s_LINT, u_ULINT)",
        "NE(u_LWORD, s_LINT)",
      ]) {
        expect(CASES.some((c) => c.expr === expr)).toBe(true);
        expect(wrong).not.toContain(expr);
      }
      // Only the ULINT and LWORD ordering operators beside a signed operand stay wrong
      expect(wrong).toEqual(
        CASES.filter((c) => c.unsigned && !/ (=|<>) /.test(c.expr)).map(
          (c) => c.expr,
        ),
      );
      expect(wrong).toContain("u_ULINT > s_LINT");
    });
  });
});
