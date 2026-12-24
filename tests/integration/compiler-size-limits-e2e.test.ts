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

describe("a chain of 8000 operators compiles", () => {
  const cases: Array<[string, string]> = [
    ["AND of BOOLs", program("k, y : BOOL;", `y := ${chain("k", "AND")};`)],
    [
      "OR_ELSE of comparisons",
      program("k : INT; y : BOOL;", `y := ${chain("k = 1", "OR_ELSE")};`),
    ],
    ["OR of WORDs", program("k, y : WORD;", `y := ${chain("k", "OR")};`)],
    ["a sum of DINTs", program("k, y : DINT;", `y := ${chain("k", "+")};`)],
    ["REAL differences", program("k, y : REAL;", `y := ${chain("k", "-")};`)],
    ["MOD", program("k, y : DINT;", `y := ${chain("k", "MOD")};`)],
    ["a TIME sum", program("k, y : TIME;", `y := ${chain("k", "+")};`)],
    [
      "a converted sum",
      program("k : DINT; y : INT;", `y := DINT_TO_INT(${chain("k", "+")});`),
    ],
    ["a negated sum", program("k : DINT;", `k := -(${chain("k", "+")});`)],
    ["a NOT", program("k : BOOL;", `k := NOT (${chain("k", "AND")});`)],
    [
      "conditions",
      program(
        "k : BOOL; i : DINT;",
        `IF ${chain("k", "AND")} THEN k := FALSE; END_IF;
WHILE ${chain("i", "+")} > 3 DO EXIT; END_WHILE;`,
      ),
    ],
    [
      "a CASE selector and label",
      program(
        "k : DINT;",
        `CASE ${chain("k", "+")} OF ${chain("1", "+")}: k := 1; END_CASE;`,
      ),
    ],
    [
      "an initial value",
      program(`k : DINT := ${chain("1", "+")};`, "k := k + 1;"),
    ],
    [
      "constants and type defaults",
      `VAR_GLOBAL CONSTANT K : DINT := 1; L : DINT := ${chain("K", "+")}; END_VAR
TYPE S : STRUCT a : DINT := ${chain("K", "+")}; b : BOOL := ${chain("TRUE", "AND")}; END_STRUCT; END_TYPE
TYPE E : (A := ${chain("1", "+")}, B); END_TYPE
${program("s : S; e : E; a : ARRAY[0..L] OF INT;", "s.a := L; a[L] := 1;")}`,
    ],
    [
      "a METHOD, a PROPERTY and a FUNCTION",
      `FUNCTION_BLOCK FB
VAR x : DINT; END_VAR
METHOD M : DINT M := ${chain("x", "+")}; END_METHOD
PROPERTY P : DINT GET P := ${chain("x", "-")}; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION F : BOOL VAR_INPUT x : BOOL; END_VAR F := ${chain("x", "XOR")}; END_FUNCTION
${program("f1 : FB; x : DINT;", "x := f1.M() + f1.P;")}`,
    ],
    [
      "references",
      program(
        "x : DINT; r : REF_TO DINT;",
        `r := REF(x); x := ${chain("r^", "+")};`,
      ),
    ],
  ];
  it.each(cases)("%s", (_, source) => {
    expect(errorsOf(source)).toEqual([]);
  });

  it("orders 1000 calls that write a global", () => {
    const source = `VAR_GLOBAL g : DINT; END_VAR
FUNCTION F : DINT
VAR_EXTERNAL g : DINT; END_VAR
g := g + 1; F := g;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR x : DINT; END_VAR
x := g + ${chain("F()", "+", 1000)};
END_PROGRAM
`;
    expect(errorsOf(source)).toEqual([]);
  });

  it("refuses a wrong operand at its end by name", () => {
    expect(
      errorsOf(program("k : DINT;", `k := ${chain("k", "+")} + nope;`)),
    ).toEqual(["Undeclared variable 'nope'"]);
  });
});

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
      .split(/\r?\n/);
  };

  it("operators and calls", () => {
    const source = `VAR_GLOBAL CONSTANT K : LINT := 9007199254740993${" + 1 - 1".repeat(30)}; END_VAR
FUNCTION FB1 : BOOL VAR k : BOOL := TRUE; END_VAR FB1 := ${chain("k", "AND", 600)} AND NOT k; END_FUNCTION
FUNCTION FW1 : WORD VAR k : WORD := 5; END_VAR FW1 := ${chain("k", "XOR", 601)}; END_FUNCTION
FUNCTION FD1 : DINT VAR k : DINT := 1; END_VAR FD1 := 1000 - ${chain("k", "-", 300)}; END_FUNCTION
FUNCTION FK1 : LINT VAR_EXTERNAL CONSTANT K : LINT; END_VAR FK1 := K; END_FUNCTION
TYPE S : STRUCT a : DINT := ${chain("2", "-", 500)}; END_STRUCT; END_TYPE
FUNCTION FS1 : DINT VAR s1 : S; END_VAR FS1 := s1.a; END_FUNCTION
FUNCTION_BLOCK FB
VAR v : DINT := 1; END_VAR
${Array.from({ length: 1000 }, (_, i) => `METHOD M${i} : DINT ${i === 999 ? "v := 7; M999 := 1" : `M${i} := M${i + 1}() + 1`}; END_METHOD`).join("\n")}
METHOD Both : DINT Both := v * 10000 + M0(); END_METHOD
END_FUNCTION_BLOCK
FUNCTION FM1 : DINT VAR f : FB; END_VAR FM1 := f.Both(); END_FUNCTION
${program("y : INT;", "y := 1;")}`;
    expect(
      run("size_ops", source, [
        "FB1()",
        "FW1()",
        "FD1()",
        "FK1()",
        "FS1()",
        "FM1()",
      ]),
    ).toEqual(["0", "5", "700", "9007199254740993", "-996", "11000"]);
  });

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
      ["INT", "-32768", ["30000..40000"], 9],
      ["INT", "32767", ["30000..40000"], 1],
      ["INT", "-25535", ["30000..40000"], 9],
      ["SINT", "-128", ["0..200000"], 9],
      ["SINT", "127", ["0..200000"], 1],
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
