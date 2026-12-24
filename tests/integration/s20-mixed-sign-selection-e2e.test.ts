// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: MIN, MAX and LIMIT of an unsigned operand of 32 bits or more, or a bit
 * string, beside a signed one no wider compare unsigned in the C++: with
 * `ud := 14` and `d := -5`, `MAX(ud, d)` gave 4294967291. The values are
 * unchanged; such a call now warns (an error under --strict), and a negative
 * constant beside a 64-bit unsigned operand, always wrong, is an error. Every
 * pairing is built and run: a diagnostic is reported where the value is wrong,
 * and only there.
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

/** Every pairing, each with the value it should give (u = 14, s = -5). */
const CASES: Array<{ expr: string; expected: number }> = [];
for (const u of UNSIGNED) {
  for (const s of SIGNED) {
    CASES.push(
      { expr: `MAX(u_${u}, s_${s})`, expected: 14 },
      { expr: `MIN(u_${u}, s_${s})`, expected: -5 },
      { expr: `LIMIT(s_${s}, u_${u}, 20)`, expected: 14 },
      { expr: `MAX(s_${s}, u_${u})`, expected: 14 },
    );
  }
  CASES.push(
    { expr: `MAX(u_${u}, -5)`, expected: 14 },
    { expr: `MIN(u_${u}, -5)`, expected: -5 },
    { expr: `LIMIT(-5, u_${u}, 20)`, expected: 14 },
  );
}

const sourceOf = (cases: typeof CASES): string => `PROGRAM Main
VAR ${UNSIGNED.map((u) => `u_${u} : ${u} := 14;`).join(" ")} ${SIGNED.map((s) => `s_${s} : ${s} := -5;`).join(" ")}
  r : ARRAY[0..${cases.length - 1}] OF LINT; END_VAR
${cases.map((c, k) => `r[${k}] := ${c.expr};`).join("\n")}
END_PROGRAM`;

const at = (body: string, strict = false): string[] => {
  const r = compile(
    `PROGRAM Main
VAR ud : UDINT := 14; d : DINT := -5; u : ULINT := 14; l : LINT := -5; x : LINT; END_VAR
${body}
END_PROGRAM`,
    { strict },
  );
  return [
    ...r.errors.map((e) => `error ${e.message}`),
    ...r.warnings.map((w) => `warning ${w.message}`),
  ].filter((m) => m.includes("as unsigned"));
};

describe("S20 item 46: MIN, MAX and LIMIT of an unsigned and a signed operand", () => {
  it("warns on a signed variable, and refuses it under --strict", () => {
    const message =
      "MAX compares UDINT and DINT as unsigned: a negative value counts as a large UDINT; convert one of them";
    expect(at("x := MAX(ud, d);")).toEqual([`warning ${message}`]);
    expect(at("x := MAX(ud, d);", true)).toEqual([`error ${message}`]);
  });

  it("refuses a negative constant beside a 64-bit unsigned operand", () => {
    expect(at("x := LIMIT(-5, u, 20);")).toEqual([
      "error LIMIT compares ULINT and a negative constant as unsigned: a negative value counts as a large ULINT; convert one of them",
    ]);
    expect(at("x := MAX(ud, -5);")).toEqual([]);
  });

  it("leaves a wider signed operand and a user FUNCTION MAX alone", () => {
    expect(at("x := MAX(ud, l);")).toEqual([]);
    const r = compile(`FUNCTION MAX : LINT
VAR_INPUT a : UDINT; b : DINT; END_VAR
MAX := a;
END_FUNCTION
PROGRAM Main
VAR ud : UDINT := 14; d : DINT := -5; x : LINT; END_VAR
x := MAX(ud, d);
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => w.message.includes("as unsigned"))).toEqual(
      [],
    );
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-msign-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("reports exactly the pairings whose value is wrong", () => {
      // The refused ones: a negative constant beside ULINT or LWORD, by MAX, MIN and LIMIT
      const refused = new Set(
        compile(sourceOf(CASES)).errors.map((e) => e.line - 4),
      );
      expect(CASES.filter((_, k) => refused.has(k)).map((c) => c.expr)).toEqual(
        [
          "MAX(u_ULINT, -5)",
          "MIN(u_ULINT, -5)",
          "LIMIT(-5, u_ULINT, 20)",
          "MAX(u_LWORD, -5)",
          "MIN(u_LWORD, -5)",
          "LIMIT(-5, u_LWORD, 20)",
        ],
      );
      // The rest is built and run: a warning where the value is wrong, and only there
      const cases = CASES.filter((_, k) => !refused.has(k));
      const result = compile(sourceOf(cases), {
        headerFileName: "generated.hpp",
      });
      expect(result.errors).toEqual([]);
      const flagged = new Set(
        result.warnings
          .filter((d) => d.message.includes("as unsigned"))
          .map((d) => d.line - 4),
      );
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_mixed_sign",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    for (int k = 0; k < ${cases.length}; ++k) std::cout << (long long)p.R[k].get() << "\\n";
    return 0;
}
`,
      });
      const values = stdout.trim().split("\n").map(Number);
      const wrong = cases.flatMap((c, k) =>
        values[k] !== c.expected ? [c.expr] : [],
      );
      expect(wrong.length).toBe(60);
      expect(cases.filter((_, k) => flagged.has(k)).map((c) => c.expr)).toEqual(
        wrong,
      );
    });
  });
});
