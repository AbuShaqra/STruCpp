// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Names shared by variables, functions and enumeration values, CASE ranges
 * past the selector's type, and pointers through references and MOVE.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;
const DEFAULT: Options = {};
const IEC3: Options = { dialect: "iec-3" };
const TWINCAT: Options = {
  features: (
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};

const errorsOf = (source: string, options: Options): string[] =>
  compile(source, options).errors.map((e) => e.message);

const warningsOf = (source: string, options: Options): string[] =>
  compile(source, options).warnings.map((w) => w.message);

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-names-ranges-"));
  if (hasGpp) pchPath = createPCH(tempDir);
});
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

/** The first `n` elements of the INT array `r` of Main after one run. */
const run = (
  source: string,
  n: number,
  options: Options,
  extraFlags: string[] = [],
): number[] => {
  const result = compile(source, options);
  expect(result.errors.map((e) => e.message)).toEqual([]);
  const out = compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `names_${count++}`,
    extraFlags,
    mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < ${n}; ++i) std::cout << static_cast<int>(p.R[i].get()) << " "; }`,
  });
  return out.trim().split(/\s+/).map(Number);
};

describe("a CASE range past the selector's type", () => {
  // [selector, labels, whether the range matches]
  const cases: ReadonlyArray<readonly [string, string, boolean]> = [
    ["si", "40..300", true],
    ["si", "INT#40..INT#300", true],
    ["si", "40..K", true],
    ["(si)", "40..300", true],
    ["si", "40..70000", true],
    ["si", "16#28..16#12C", true],
    ["si", "200..300", false],
    ["si", "101..300", false],
    ["neg", "40..300", false],
    ["neg", "-300..-1", true],
    ["neg", "-INT#200..100", true],
    ["sr1", "40..300", true],
    ["al1", "40..300", true],
    ["b", "40..300", true],
    ["us", "-5..120", true],
    ["us", "-5..99", false],
    ["ud", "-5..5", true],
    ["d", "-5..5000000000", true],
    ["i", "0..40000", true],
    ["i", "-40000..-1", false],
  ];
  const source = `TYPE SR : SINT(-100..100); AL : SINT; END_TYPE
PROGRAM Main
VAR CONSTANT K : INT := 300; END_VAR
VAR r : ARRAY[0..29] OF INT; si : SINT := 100; neg : SINT := -100; sr1 : SR := 100; al1 : AL := 100; b : BYTE := 100;
us : USINT := 100; ud : UDINT := 3; d : DINT := -3; i : INT := 30000; END_VAR
${cases.map(([s, l], n) => `CASE ${s} OF ${l}: r[${n}] := 1; ELSE r[${n}] := 2; END_CASE`).join("\n")}
END_PROGRAM`;

  it.skipIf(!hasGpp).each([
    ["the default set", DEFAULT],
    ["the TwinCAT set", TWINCAT],
    ["iec-3", IEC3],
  ] as const)("goes by value in %s", (_, options) => {
    const found = run(source, cases.length, options);
    expect(cases.map(([s, l], n) => `${s} ${l} ${found[n]}`)).toEqual(
      cases.map(([s, l, matches]) => `${s} ${l} ${matches ? 1 : 2}`),
    );
  });

  it.skipIf(!hasGpp)("repeats no label at the type's other end", () => {
    const source = `PROGRAM Main VAR b : BYTE := 4; r : ARRAY[0..0] OF INT; END_VAR
CASE b OF 250..260: r[0] := 1; 4: r[0] := 2; END_CASE END_PROGRAM`;
    expect(run(source, 1, DEFAULT)).toEqual([2]);
    expect(warningsOf(source, DEFAULT).join()).not.toContain("repeats");
  });

  it("lists no value past the type's end, and keeps the warning", () => {
    const result = compile(`PROGRAM Main VAR si : SINT; n : INT; END_VAR
CASE si OF 126..300: n := 1; END_CASE END_PROGRAM`);
    expect(result.cppCode.match(/case -?\d+:/g)).toEqual([
      "case 126:",
      "case 127:",
    ]);
    expect(result.warnings.map((w) => w.message)).toContainEqual(
      expect.stringMatching(/CASE range bound 300 is outside SINT/),
    );
  });
});

describe("a value two inline enumerations of one POU share", () => {
  const later = (source: string, options: Options): string[] =>
    warningsOf(source, options).filter((m) => m.includes("TwinCAT takes"));
  const program = (body: string, vars = ""): string => `PROGRAM Main
VAR e1 : (aa, w1, zz); e2 : (aa, m1, m2, m3, zz); i : INT; r : ARRAY[0..3] OF INT; ${vars} END_VAR
${body}
END_PROGRAM`;

  it.each([
    "e1 := zz;",
    "e1 := (zz);",
    "IF e1 = zz THEN i := 1; END_IF",
    "CASE e1 OF zz: i := 1; END_CASE",
  ])("warns of TwinCAT's other number: %s", (body) => {
    expect(later(program(body), TWINCAT)).toEqual([
      expect.stringMatching(
        /^'zz' is 2 here, as in the inline enumeration of 'Main\.e1'; TwinCAT takes 4, its number in the inline enumeration of 'Main\.e2'/,
      ),
    ]);
    expect(later(program(body), DEFAULT)).toEqual([]);
    expect(later(program(body), IEC3)).toEqual([]);
  });

  it("does not warn where the number is the same or the enumeration the last", () => {
    expect(later(program("e1 := aa; e2 := zz; e1 := w1;"), TWINCAT)).toEqual(
      [],
    );
  });

  it("warns in a METHOD unless its own enumeration has the value", () => {
    const block = (vars: string): string => `FUNCTION_BLOCK FB
VAR f1 : (bb, zz); f2 : (cc, c2, zz); END_VAR
METHOD M : INT ${vars} f1 := zz; END_METHOD
END_FUNCTION_BLOCK`;
    expect(later(block(""), TWINCAT)).toHaveLength(1);
    expect(later(block("VAR m1 : (zz, dd); END_VAR"), TWINCAT)).toEqual([]);
  });

  it("refuses the bare value without an enumeration beside it", () => {
    expect(errorsOf(program("i := zz;"), TWINCAT)).toEqual([
      expect.stringMatching(/^Ambiguous enum member 'zz'/),
    ]);
  });

  it.skipIf(!hasGpp)("keeps the number of the variable's enumeration", () => {
    const source = program(
      `e1 := zz; r[0] := e1; e2 := zz; r[1] := e2; CASE e1 OF zz: r[2] := 1; END_CASE IF e1 = zz THEN r[3] := 1; END_IF`,
    );
    expect(run(source, 4, TWINCAT)).toEqual([2, 4, 1, 1]);
  });
});
