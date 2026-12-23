// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The width a conversion takes a calculation in, the type two values of mixed
 * sign are compared in, constants in STRUCT defaults, the operands of S= and
 * R=, and stores that mix a value with a pointer to it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);
const without = (id: string): string[] =>
  FEATURES.filter((f) => f !== `+${id}`);

const TYPES = `TYPE AI : INT; END_TYPE
TYPE SR : INT(-32768..32767); END_TYPE
TYPE E2 : (A, B); END_TYPE
VAR_GLOBAL CONSTANT
  KS : SK := (a := 4, m := [5, 6]); KA : ARRAY[1..3] OF INT := [7, 8, 9]; K1 : DINT := 5;
END_VAR
TYPE SK : STRUCT a : INT; m : ARRAY[0..1] OF INT; END_STRUCT END_TYPE
TYPE SD : STRUCT
  x : INT := KS.a; y : INT := KS.m[1]; z : LINT := KA[2] + 1; K1 : DINT := K1; e2 : UDINT := SIZEOF(E2);
END_STRUCT END_TYPE
TYPE ST : STRUCT a : INT; n : POINTER TO ST; END_STRUCT END_TYPE
TYPE AR : ARRAY[0..1] OF INT; END_TYPE
TYPE PS : POINTER TO ST; END_TYPE
TYPE HS : STRUCT v : ST; p : POINTER TO ST; m : ARRAY[0..1] OF ST; END_STRUCT END_TYPE
FUNCTION_BLOCK FB1
VAR a : INT := 4; END_VAR
METHOD PUBLIC G : POINTER TO ST END_METHOD
METHOD PUBLIC V : ST V.a := 6; END_METHOD
METHOD PUBLIC Q : INT Q := a; END_METHOD
METHOD PUBLIC Self : FB1 Self := THIS; END_METHOD
END_FUNCTION_BLOCK
FUNCTION FP1 : POINTER TO ST END_FUNCTION
FUNCTION FV : ST FV.a := 7; END_FUNCTION
`;

const main = (variables: string, body: string): string => `${TYPES}PROGRAM Main
VAR r : ARRAY[0..30] OF DINT; ${variables} END_VAR
${body}
END_PROGRAM
`;

const CALC = `i1 : INT := 30000; i2 : INT := 30000; i3 : INT := 2; u1 : UINT := 40000; u2 : UINT := 40001;
a : USINT := 200; c : USINT := 100; d1 : DINT := 2000000000; d2 : DINT := 2000000000; m : INT := -32768;
n : SINT := 127; al : AI := 30000; sr : SR := 30000;`;

/** What TwinCAT's code gives for a calculation inside a conversion. */
const CONVERSIONS: Array<[string, number]> = [
  ["INT_TO_DINT(i1 + i2)", -5536],
  ["TO_DINT(i1 + i2)", -5536],
  ["INT_TO_DINT(i1 * i3 / i3)", 30000],
  ["INT_TO_DINT(a + c)", 300],
  ["TO_DINT(a + c)", 44],
  ["INT_TO_DINT(i1 + a + i1)", -5336],
  ["TO_DINT(i1 + a + i1)", -5336],
  ["TO_DINT(i1 + u1)", 4464],
  ["LINT_TO_DINT(TO_LINT(i1 + i2))", -5536],
  ["LINT_TO_DINT(TO_LINT(d1 + d2) / 1000)", -294967],
  ["LINT_TO_DINT(DINT_TO_LINT(d1 * i3) / 1000)", -294967],
  ["UDINT_TO_DINT(TO_UDINT(u1 - u2))", 65535],
  ["LREAL_TO_DINT(TO_LREAL(i1 + i2))", 60000],
  ["LREAL_TO_DINT(INT_TO_LREAL(i1 + i2))", 60000],
  ["TO_DINT(-m)", -32768],
  ["TO_DINT(i1 + 5000)", -30536],
  ["TO_DINT(a + 100)", 44],
  ["DWORD_TO_DINT(INT_TO_DWORD(i1 + i2))", -5536],
  ["INT_TO_DINT((i1 + i2))", -5536],
  ["INT_TO_DINT(al + i2)", -5536],
  ["TO_DINT(al + al)", -5536],
  ["TO_DINT(sr + sr)", -5536],
  ["INT_TO_DINT(MAX(i1 + i2, 1))", -5536],
  ["LEN(INT_TO_STRING(i1 + i2))", 5],
  ["BOOL_TO_INT(INT_TO_BOOL(i1 + i2 + i3 + 5534))", 1],
];

const COMPARE = `d1 : DINT := -8; ud : UDINT := 4294967288; i1 : INT := -8; u1 : UINT := 65528; l1 : LINT := -8;
ul : ULINT := 18446744073709551608; dw : DWORD := 16#FFFFFFF8; z : UDINT := 5; ds : DINT := 5;`;

/** The condition, its value in TwinCAT, its value by the numbers. */
const COMPARISONS: Array<[string, number, number]> = [
  ["d1 = ud", 1, 0],
  ["d1 < z", 1, 1],
  ["z > d1", 1, 1],
  ["i1 < u1", 1, 1],
  ["i1 = u1", 0, 0],
  ["l1 < ul", 0, 1],
  ["l1 = ul", 1, 0],
  ["d1 < dw", 0, 1],
  ["z > -1", 0, 1],
  ["ud = -8", 1, 0],
  ["u1 > -1", 0, 1],
  ["l1 < ud", 1, 1],
  ["d1 < ul", 0, 1],
  ["(d1 + ds) < z", 1, 1],
  ["MAX(d1, z) > 0", 1, 1],
];

const POINTERS = `x : ST; q : POINTER TO ST; ps : PS; a1 : AR; f1 : FB1; pf : POINTER TO FB1; pa : POINTER TO AR; r1 : REF_TO ST;
rf : REFERENCE TO ST; h : HS; ap : ARRAY[0..1] OF POINTER TO ST; b1 : ARRAY[0..1] OF INT; pb : POINTER TO ARRAY[0..1] OF INT;`;

const CARET = "write '^' after the pointer to take what it points to";
const ADR = "take the variable's address with ADR(...)";

const MIXED: Array<[string, string]> = [
  ["x := q;", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["x := ps;", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["a1 := pa;", `Cannot assign POINTER TO AR to AR: ${CARET}`],
  ["q := x;", `Cannot assign ST to POINTER TO ST: ${ADR}`],
  ["ps := x;", `Cannot assign ST to POINTER TO ST: ${ADR}`],
  ["x := r1;", `Cannot assign REF_TO ST to ST: ${CARET}`],
  [
    "r1 := x;",
    `Cannot assign ST to REF_TO ST: take the variable's address with REF(...)`,
  ],
  ["rf := q;", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["q := rf;", `Cannot assign ST to POINTER TO ST: ${ADR}`],
  ["f1 := pf;", `Cannot assign POINTER TO FB1 to FB1: ${CARET}`],
  ["pf := f1;", `Cannot assign FB1 to POINTER TO FB1: ${ADR}`],
  ["x := FP1();", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["q := FV();", `Cannot assign ST to POINTER TO ST: ${ADR}`],
  ["x := f1.G();", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["q := f1.V();", `Cannot assign ST to POINTER TO ST: ${ADR}`],
  ["h.v := q;", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["h.v := h.p;", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["h.p := h.v;", `Cannot assign ST to POINTER TO ST: ${ADR}`],
  ["h.m[1] := q;", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["x := ap[1];", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["ap[1] := x;", `Cannot assign ST to POINTER TO ST: ${ADR}`],
  [
    "b1 := pb;",
    `Cannot assign POINTER TO ARRAY[0..1] OF INT to ARRAY[0..1] OF INT: ${CARET}`,
  ],
  [
    "pb := b1;",
    `Cannot assign ARRAY[0..1] OF INT to POINTER TO ARRAY[0..1] OF INT: ${ADR}`,
  ],
  ["q^ := q;", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["q^.n := x;", `Cannot assign ST to POINTER TO ST: ${ADR}`],
  ["x := x.n;", `Cannot assign POINTER TO ST to ST: ${CARET}`],
];

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("values of calculations", () => {
  let dir: string;
  let pch: string;
  let runs = 0;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-calculations-"));
    pch = createPCH(dir);
  }, 120_000);

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** The first `count` elements of `r` after one cycle. */
  const run = (
    variables: string,
    body: string,
    count: number,
    features: string[] = FEATURES,
  ): number[] => {
    const { headerCode, cppCode, errors } = compile(main(variables, body), {
      headerFileName: "generated.hpp",
      features,
    });
    expect(errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      testName: `calculation_${runs++}`,
      headerCode,
      cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (int32_t)p.R[i] << " ";
}
`,
    });
    return out.trim().split(" ").map(Number);
  };

  it("cuts a calculation to the width its conversion takes", () => {
    const body = CONVERSIONS.map(([c], i) => `r[${i}] := ${c};`).join("\n");
    const got = run(CALC, body, CONVERSIONS.length);
    expect(CONVERSIONS.map(([c], i) => [c, got[i]])).toEqual(CONVERSIONS);
  });

  it.each([
    ["in the operands' width with same_width_comparison", 1, FEATURES],
    ["by value without it", 2, without("same_width_comparison")],
  ] as const)("compares mixed signs %s", (_name, column, features) => {
    const body = COMPARISONS.map(
      ([c], i) => `IF ${c} THEN r[${i}] := 1; END_IF`,
    ).join("\n");
    const got = run(COMPARE, body, COMPARISONS.length, [...features]);
    expect(COMPARISONS.map(([c], i) => [c, got[i]])).toEqual(
      COMPARISONS.map((row) => [row[0], row[column]]),
    );
  });

  it("matches a NOT of 16 and 32 bits against CASE ranges and labels", () => {
    expect(
      run(
        "i : INT := 7; d : DINT := 7;",
        `CASE NOT i OF -10..-5: r[0] := 1; END_CASE CASE NOT d OF -10..-5: r[1] := 1; END_CASE
CASE NOT i OF -8: r[2] := 1; END_CASE CASE NOT d OF -8: r[3] := 1; END_CASE
CASE NOT i OF 65528: r[4] := 1; END_CASE`,
        5,
      ),
    ).toEqual([0, 1, 0, 1, 1]);
  });

  it.each([
    ["under TwinCAT", FEATURES],
    ["by default", ["+null_as_number"]],
  ])("ends a loop whose bound has the other sign, %s", (_name, features) => {
    expect(
      run(
        "i : INT; ud : UDINT; ul : ULINT; k : UDINT; d : DINT := -1; j : DINT;",
        `FOR i := 2 TO ud BY -1 DO r[0] := r[0] + 1; END_FOR
FOR i := 2 TO ul BY -1 DO r[1] := r[1] + 1; END_FOR
FOR i := 2 TO UDINT#0 BY -1 DO r[2] := r[2] + 1; END_FOR
FOR k := 0 TO d DO r[3] := r[3] + 1; IF r[3] > 5 THEN EXIT; END_IF END_FOR
FOR j := -2 TO ud DO r[4] := r[4] + 1; END_FOR
FOR k := 0 TO 3 DO r[5] := r[5] + 1; END_FOR`,
        6,
        features,
      ),
    ).toEqual([3, 3, 3, 0, 3, 4]);
  });

  it("reads members of constants in STRUCT defaults", () => {
    expect(
      run(
        "d : SD;",
        "r[0] := d.x; r[1] := d.y; r[2] := LINT_TO_DINT(d.z); r[3] := d.K1; r[4] := UDINT_TO_DINT(d.e2);",
        5,
      ),
    ).toEqual([4, 6, 9, 5, 2]);
  });

  it("sets and resets BOOLs and bits", () => {
    expect(
      run("w : WORD; b : BOOL;", "b S= 1; w.3 S= b; w.4 R= b; r[0] := w;", 1),
    ).toEqual([8]);
  });

  it("stores values and addresses of one type", () => {
    expect(
      run(
        POINTERS,
        `x.a := 3; q := ADR(x); ps := q; x := q^; h.p := q; r1 := REF(x); x := r1^; r[0] := x.a;
a1[1] := 5; pa := ADR(a1); a1 := pa^; r[1] := a1[1]; pf := ADR(f1); r[2] := f1.Self().Q();
rf REF= x; rf := h.p^; ap[1] := q; h.m[1] := ap[1]^; r[3] := h.m[1].a;
b1 := a1; pb := ADR(b1); b1 := pb^; r[4] := b1[1]; x := FV(); r[5] := q^.a; q := FP1(); IF q = 0 THEN r[6] := 1; END_IF`,
        7,
      ),
    ).toEqual([3, 5, 4, 3, 5, 7, 1]);
  });
});

describe("refusals of these values", () => {
  const errors = (
    variables: string,
    body: string,
    options: Parameters<typeof compile>[1] = { features: FEATURES },
  ): string[] =>
    compile(main(variables, body), options).errors.map((e) => e.message);

  it.each(MIXED)("%s", (body, message) => {
    expect(errors(POINTERS, body)).toEqual([message]);
  });

  it.each([
    ["w S= TRUE;", "S= takes a BOOL, got WORD"],
    ["i S= b;", "S= takes a BOOL, got INT"],
    ["b S= i;", "S= takes a BOOL, got INT"],
    ["b R= w;", "R= takes a BOOL, got WORD"],
    ["b S= 2;", "S= takes a BOOL, got INT"],
    ["b S= FP1;", "'FP1' names a function; call it with 'FP1(...)'"],
  ])("%s", (body, message) => {
    expect(errors("w : WORD; i : INT; b : BOOL;", body)).toEqual([message]);
  });

  it.each([
    ["x : ST := q;", "POINTER TO ST to ST: write '^' after the pointer"],
    [
      "h2 : HS := (v := q);",
      "POINTER TO ST to ST: write '^' after the pointer",
    ],
  ])("the initial value %s", (declaration, message) => {
    expect(errors(`q : POINTER TO ST; ${declaration}`, "")).toEqual([
      expect.stringContaining(`Cannot assign ${message}`),
    ]);
  });

  it.each([
    ["r[0] := TK(x);", "Cannot assign ST to POINTER TO ST"],
    ["pst := stt;", "to POINTER TO STRING"],
    ["if1 := pf;", "Cannot assign POINTER TO FB1 to IF1"],
    ["pi1 := if1;", "Cannot assign IF1 to POINTER TO IF1"],
    ["if1 := pi1;", "Cannot assign POINTER TO IF1 to IF1"],
    ["pv := a1;", "Cannot assign an array to a single value"],
    ["x := FV;", "'FV' names a function; call it with 'FV(...)'"],
  ])("%s of a pointer and what it points to", (body, message) => {
    const source = `INTERFACE IF1 END_INTERFACE
FUNCTION TK : INT VAR_INPUT p : POINTER TO ST; END_VAR TK := 1; END_FUNCTION
${main("x : ST; a1 : AR; pf : POINTER TO FB1; pst : POINTER TO STRING; stt : STRING; if1 : IF1; pi1 : POINTER TO IF1; pv : PVOID;", body)}`;
    expect(
      compile(source, { features: FEATURES }).errors.map((e) => e.message),
    ).toEqual([expect.stringContaining(message)]);
  });

  it("an element outside a constant's bounds in a STRUCT default", () => {
    const result = compile(
      `VAR_GLOBAL CONSTANT KA : ARRAY[1..3] OF INT := [7, 8, 9]; END_VAR
TYPE SD : STRUCT z : INT := KA[4]; END_STRUCT END_TYPE
PROGRAM Main VAR d : SD; END_VAR END_PROGRAM`,
      { features: FEATURES },
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      expect.stringContaining("The default of STRUCT field 'SD.z'"),
    ]);
  });

  it("warns how a comparison of mixed signs is made", () => {
    const warnings = (features: string[]): string[] =>
      compile(
        "PROGRAM Main VAR d : DINT; u : UDINT; b : BOOL; END_VAR b := d < u; END_PROGRAM",
        { features },
      ).warnings.map((w) => w.message);
    expect(warnings(FEATURES)).toEqual([
      expect.stringContaining("compared as DINT, not by value"),
    ]);
    expect(warnings(without("same_width_comparison"))).toEqual([
      expect.stringContaining("compared by value"),
    ]);
  });

  it("refuses a comparison of mixed signs under iec-3", () => {
    const result = compile(
      "PROGRAM Main VAR d : DINT; u : UDINT; b : BOOL; END_VAR b := d < u; END_PROGRAM",
      { dialect: "iec-3" },
    );
    expect(result.errors).toHaveLength(1);
  });
});
