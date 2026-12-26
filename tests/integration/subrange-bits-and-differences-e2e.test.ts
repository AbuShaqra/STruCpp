// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: AND, OR and XOR of a subrange variable have its base type, and an
 * unsigned difference stored in a subrange is converted to the base type
 * before the check, with the feature unsigned_arithmetic.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT: CompileOptions = {
  dialectIO: nodeDialectIO,
  dialect: JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as DialectProfile,
};

const TYPES = `TYPE SR : INT(-10..10); SA : SR; BIG : INT(0..2000); BA : BIG; UR : UINT(0..2000);
ST : STRUCT f : SR; END_STRUCT; END_TYPE
`;
const POUS = `FUNCTION F : INT VAR_INPUT x : SR; END_VAR F := x; END_FUNCTION
FUNCTION FD : DINT VAR_INPUT x : DINT(-10..10); END_VAR FD := x; END_FUNCTION
FUNCTION FR : SR VAR_INPUT u : UINT; END_VAR FR := u - 5; END_FUNCTION
FUNCTION_BLOCK FB VAR_INPUT x : SR; END_VAR
METHOD PUBLIC M : INT VAR_INPUT y : SR; END_VAR M := y; END_METHOD
PROPERTY PUBLIC P : SR GET P := x; END_GET SET x := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`;
const VARS = `u : UINT := 3; us : USINT := 3; ud : UDINT := 3; w : WORD := 3; cu : UINT(0..100) := 3;
sr : SR; sa : SA; s8 : SINT(-10..10); d32 : DINT(-10..10); l64 : LINT(-10..10); st : ST; ar : ARRAY[0..1] OF SR; b : FB;
a : BIG := 1234; a2 : BIG := 255; ba : BA := 1234; ur : UR := 1234; i : INT := 255; ui : UINT := 255;`;

const program = (types: string, body: string): string => `${types}PROGRAM Main
VAR k : INT; r : LREAL; ${VARS} END_VAR
${body}
END_PROGRAM
`;

const messages = (body: string, options: CompileOptions = {}): string[] =>
  compile(program(TYPES + POUS, body), options).errors.map((e) => e.message);

describe.skipIf(!hasGpp)("subrange bits and differences — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-subrange-diff-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** What each statement list leaves in `r`, or its fault, on an instance of its own. */
  const runCases = (
    cases: readonly string[],
    options: CompileOptions,
    types = TYPES + POUS,
  ): string[] => {
    const body = cases.map((c, i) => `${i + 1}: ${c}`).join("\n");
    const result = compile(program(types, `CASE k OF\n${body}\nEND_CASE;`), {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `subrange_diff_${count++}`,
      mainCode: `
#include <iostream>
int main() {
    for (int k = 1; k <= ${cases.length}; ++k) {
        try { strucpp::Program_MAIN p; p.K = k; p.run(); std::cout << p.R << "|"; }
        catch (const std::exception& e) { std::string t = e.what(); std::cout << t.substr(0, t.find(" stored")) << "|"; }
    }
    return 0;
}`,
    })
      .split("|")
      .slice(0, -1);
  };

  it.each([
    ["default", {}],
    ["twincat", TWINCAT],
  ] as const)("AND, OR and XOR of a subrange are integers (%s)", (_, set) => {
    const cases: [string, string][] = [
      ["r := ABS(a AND 255);", "210"],
      ["r := ABS(255 AND a);", "210"],
      ["r := ABS(a AND a2);", "210"],
      ["r := ABS(ba AND 255);", "210"],
      ["r := ABS(ur AND 255);", "210"],
      ["r := ABS(a AND i);", "210"],
      ["r := ABS(a AND ui);", "210"],
      ["r := ABS(a OR a2);", "1279"],
      ["r := ABS(a XOR ur);", "0"],
      ["r := MAX(a AND 255, 3);", "210"],
      ["r := (a AND 255) + 1;", "211"],
      ["a := a AND 255; r := a;", "210"],
    ];
    expect(
      runCases(
        cases.map(([c]) => c),
        set,
      ),
    ).toEqual(cases.map(([, v]) => v));
  });

  it("an unsigned difference is converted to the subrange's base type", () => {
    const cases: [string, string][] = [
      ["sr := u - 5; r := sr;", "-2"],
      ["sa := (u - 5) * 2 + 1; r := sa;", "-3"],
      ["sr := w - 5; r := sr;", "-2"],
      ["sr := cu - 5; r := sr;", "-2"],
      ["sr := us - 5; r := sr;", "-2"],
      ["s8 := us - 5; r := s8;", "-2"],
      ["d32 := ud - 5; r := d32;", "-2"],
      ["d32 := SUB(ud, 5); r := d32;", "-2"],
      ["d32 := ADD(SUB(ud, 5), 1); r := d32;", "-1"],
      ["sr := SUB(u, 5); r := sr;", "-2"],
      ["st.f := u - 5; r := st.f;", "-2"],
      ["ar[1] := u - 5; r := ar[1];", "-2"],
      ["ar := [u - 5, 1]; r := ar[0];", "-2"],
      ["r := F(u - 5);", "-2"],
      ["r := F(x := SUB(u, 5));", "-2"],
      ["r := FD(ud - 5);", "-2"],
      ["r := FR(3);", "-2"],
      ["b(x := u - 5); r := b.x;", "-2"],
      ["r := b.M(u - 5);", "-2"],
      ["b.P := u - 5; r := b.P;", "-2"],
      ["sr := u - 50;", "Value -47 outside -10..10"],
      ["s8 := us - 50;", "Value -47 outside -10..10"],
      ["d32 := ud - 50;", "Value -47 outside -10..10"],
      ["r := F(u - 50);", "Value -47 outside -10..10"],
      // 32 bits unsigned in the wider LINT, as in a plain LINT
      ["l64 := u - 5;", "Value 4294967294 outside -10..10"],
    ];
    expect(
      runCases(
        cases.map(([c]) => c),
        TWINCAT,
      ),
    ).toEqual(cases.map(([, v]) => v));
  });

  it("a difference handed on by a selection is converted too", () => {
    const cases: [string, string][] = [
      ["r := F(MAX(us - 5, us - 6));", "-2"],
      ["sr := MAX(us - 5, us - 6); r := sr;", "-2"],
      ["sr := SEL(TRUE, us, us - 5); r := sr;", "-2"],
      ["sr := SEL(TRUE, u, u - 5); r := sr;", "-2"],
      ["r := F(SEL(TRUE, u, u - 5));", "-2"],
      ["b(x := SEL(TRUE, us, us - 5)); r := b.x;", "-2"],
      ["sr := MOVE(u - 5); r := sr;", "-2"],
      ["sr := MUX(1, u, (u - 5)); r := sr;", "-2"],
      ["sr := SEL(FALSE, u, u - 5); r := sr;", "3"],
      ["sr := SEL(TRUE, u, u - 50);", "Value -47 outside -10..10"],
    ];
    expect(
      runCases(
        cases.map(([c]) => c),
        TWINCAT,
      ),
    ).toEqual(cases.map(([, v]) => v));
  });

  it("without unsigned_arithmetic a difference stays checked by value", () => {
    expect(
      runCases(
        ["sr := u - 5; r := sr;", "d32 := ud - 5;", "sr := ud - 5;"],
        {},
      ),
    ).toEqual([
      "-2",
      "Value 4294967294 outside -10..10",
      "Value 4294967294 outside -10..10",
    ]);
  });

  it("a library's subrange takes a difference too", () => {
    const lib = compileStlib([{ source: TYPES + POUS, fileName: "l.st" }], {
      name: "l",
      version: "1.0.0",
      namespace: "strucpp",
      ...TWINCAT,
    });
    expect(lib.errors).toEqual([]);
    expect(
      runCases(
        ["sr := u - 5; r := sr;", "r := F(u - 5);", "sr := u - 50;"],
        { ...TWINCAT, libraries: [lib.archive] },
        "",
      ),
    ).toEqual(["-2", "-2", "Value -47 outside -10..10"]);
  });
});

describe("refusals beside a subrange", () => {
  const wider = (from: string, to: string): string =>
    `Cannot convert ${from} to ${to}(-10..10): a difference of ${from} may not fit; convert it with ${from}_TO_${to}`;
  it.each([
    ["sr := ud - 5;", "UDINT", "INT"],
    ["sr := SUB(ud, 5);", "UDINT", "INT"],
    ["sr := (ud - 5) / 2;", "UDINT", "INT"],
    ["s8 := u - 5;", "UINT", "SINT"],
    ["r := F(ud - 5);", "UDINT", "INT"],
    ["b(x := ud - 5);", "UDINT", "INT"],
    ["r := b.M(ud - 5);", "UDINT", "INT"],
    ["b.P := ud - 5;", "UDINT", "INT"],
  ])("%s: the difference is wider than the base type", (body, from, to) => {
    expect(messages(body, TWINCAT)).toEqual([wider(from, to)]);
    expect(messages(body)).toEqual([]);
  });

  it("a wider difference is refused in a subrange of an unsigned type too", () => {
    expect(messages("ur := ud - 5;", TWINCAT)).toEqual([
      "Cannot convert UDINT to UINT(0..2000): a difference of UDINT may not fit; convert it with UDINT_TO_UINT",
    ]);
  });

  it("a wider difference handed on by a selection is refused", () => {
    expect(messages("sr := MAX(ud - 5, ud - 6);", TWINCAT)).toEqual([
      wider("UDINT", "INT"),
    ]);
  });

  it("a converted difference is taken", () => {
    expect(messages("sr := UDINT_TO_INT(ud - 5);", TWINCAT)).toEqual([]);
  });

  it("a condition of integer bits is refused as that of an INT is", () => {
    expect(messages("IF a AND 255 THEN r := 1; END_IF")).toEqual([
      "Condition must be a boolean or bit type, got INT",
    ]);
  });
});
