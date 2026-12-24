// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Long programs: a chain of thousands of operators, a chain of METHODs or
 * FUNCTIONs each calling the next, and a CASE range of any width.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TERMS = 8000;
const chain = (term: string, operator: string, terms = TERMS): string =>
  Array.from({ length: terms }, () => term).join(` ${operator} `);
const program = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;
const errorsOf = (source: string): string[] =>
  compile(source, { headerFileName: "generated.hpp" }).errors.map(
    (e) => e.message,
  );

describe("a chain of 1000 calls compiles", () => {
  const N = 1000;
  const each = (text: (i: number, last: boolean) => string): string =>
    Array.from({ length: N }, (_, i) => text(i, i === N - 1)).join("\n");
  it("METHODs", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK FB
VAR v : DINT; END_VAR
${each((i, last) => `METHOD M${i} : DINT M${i} := ${last ? "v" : `M${i + 1}() + 1`}; END_METHOD`)}
END_FUNCTION_BLOCK
${program("f : FB; r : DINT;", "r := f.M0();")}`),
    ).toEqual([]);
  });
  it("PROPERTYs", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK FB
VAR v : DINT; END_VAR
${each((i, last) => `PROPERTY P${i} : DINT GET P${i} := ${last ? "v" : `P${i + 1} + 1`}; END_GET END_PROPERTY`)}
END_FUNCTION_BLOCK
${program("f : FB; r : DINT;", "r := f.P0;")}`),
    ).toEqual([]);
  });
  it("FUNCTIONs, the last calling the first", () => {
    expect(
      errorsOf(`${each((i) => `FUNCTION F${i} : DINT VAR_INPUT d : DINT; END_VAR IF d > 0 THEN F${i} := F${(i + 1) % N}(d - 1); END_IF; END_FUNCTION`)}
${program("r : DINT;", "r := F0(5);")}`),
    ).toEqual([]);
  });
});

describe("a CASE range of any width", () => {
  it("is compared by its bounds", () => {
    const r = compile(
      program(
        "x : LINT; y : INT;",
        "CASE x OF 0..9007199254740991: y := 1; ELSE y := 2; END_CASE;",
      ),
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).not.toContain("case ");
  });
  it("warns of a label a wide range already matches", () => {
    const r = compile(
      program(
        "x : DINT; y : INT;",
        "CASE x OF 0..200000: y := 1; 7: y := 2; 5..-5: y := 3; 199999..300000: y := 4; END_CASE;",
      ),
    );
    const warnings = r.warnings.map((w) => w.message);
    expect(warnings).toContain(
      "The CASE label 7 repeats a value of another label: its statements never run",
    );
    expect(warnings).toContain(
      "The CASE range repeats a value of another label, 199999 among them: its statements for it never run",
    );
  });
});

describe.skipIf(!hasGpp)("long programs give their values", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-size-limits-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (testName: string, source: string, calls: string[]): string[] => {
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  using namespace strucpp;
${calls.map((c) => `  std::cout << static_cast<int64_t>(${c}) << "\\n";`).join("\n")}
  return 0;
}
`,
    })
      .trim()
      .split("\n");
  };

  it("CASE ranges", () => {
    const tests: Array<
      [type: string, value: string, labels: string[], n: number]
    > = [
      ["LINT", "9007199254740991", ["0..9007199254740991"], 1],
      ["LINT", "9007199254740992", ["0..9007199254740991"], 9],
      ["LINT", "-3", ["0..9007199254740991", "-5..-2, -9"], 2],
      ["DINT", "7", ["7", "0..200000"], 1],
      ["DINT", "7", ["0..200000", "7"], 1],
      ["DINT", "200001", ["0..200000", "200001"], 2],
      ["UDINT", "4294967295", ["5", "3000000000..4294967295"], 2],
      ["ULINT", "18446744073709551615", ["1..9007199254740991"], 9],
      ["INT", "-32768", ["30000..40000"], 1],
      ["INT", "-25535", ["30000..40000"], 9],
      ["SINT", "-128", ["0..200000"], 1],
      ["WORD", "16#FF", ["16#100..16#FFFF"], 9],
      ["WCHAR", '"b"', ['"$0041".."$9FFF"'], 1],
    ];
    const source =
      tests
        .map(
          ([type, value, labels], i) => `FUNCTION F${i} : INT
VAR x : ${type} := ${value}; i : INT; END_VAR
FOR i := 1 TO 3 DO
  CASE x OF
${labels.map((l, k) => `    ${l}: F${i} := ${k + 1}; EXIT;`).join("\n")}
  ELSE F${i} := 9;
  END_CASE;
END_FOR;
END_FUNCTION
`,
        )
        .join("") + program("y : INT;", "y := 1;");
    expect(
      run(
        "size_case",
        source,
        tests.map((_, i) => `F${i}()`),
      ),
    ).toEqual(tests.map(([, , , n]) => String(n)));
  });
});
