// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a named constant has the value its declared type holds, in subranges,
 * bounds, CASE and FOR; and the standard functions, conversions and loops that
 * read constants and mixed number types. Built and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const IEC3: Partial<CompileOptions> = { dialect: "iec-3" };

const check = (
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, options);
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
};

let tempDir = "";
let pchPath = "";
let count = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-constant-types-"));
  pchPath = createPCH(tempDir);
}, 120_000);

afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The variables `names` of PROGRAM Main after one scan, or the fault it ends with. */
const run = (
  source: string,
  names: string[],
  options: Partial<CompileOptions> = {},
): string => {
  const r = compile(source, options);
  expect(r.errors).toEqual([]);
  const shown = names
    .map((n) => `<< " " << +strucpp::iec_unwrap(p.${n.toUpperCase()})`)
    .join(" ");
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `ct${count++}`,
    mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  try { p.run(); } catch (const std::exception& e) { std::cout << "fault: " << e.what(); return 0; }
  std::cout ${shown};
}`,
  });
};

describe("a named constant has the value of its declared type", () => {
  const TYPES = `TYPE Q : INT (-10..10); S3 : SINT (-5..5); D5 : DINT (0..100000);
  B100 : INT (0..100); U : UDINT (0..4294967295); Al : INT;
  ST : STRUCT a : S3 := 0; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT W : INT := 16#FFFF; A1 : Al := 16#FFFE; X2 : INT := W; Y : INT := W - 1;
  H : UDINT := 4294967295; N : WORD := -1; B : BYTE := 300; S : SINT := 16#FF; END_VAR
FUNCTION F : INT VAR_INPUT x : S3; END_VAR F := x; END_FUNCTION
FUNCTION_BLOCK FB
VAR CONSTANT L : SINT := 16#FD; END_VAR
VAR s1 : Q := L; o : INT; END_VAR
METHOD PUBLIC M : INT
VAR CONSTANT V : INT := 16#FFF7; END_VAR
VAR q : Q; END_VAR
q := V; M := q;
END_METHOD
o := s1;
END_FUNCTION_BLOCK
`;

  it.skipIf(!hasGpp)("in stores, arguments and initial values", () => {
    expect(
      run(
        `${TYPES}PROGRAM Main
VAR q1, q2, q3, q4 : Q; d : D5; b1 : B100; u1 : U; f1, o, m, s2, e : INT;
  fb1 : FB; st1 : ST := (a := S); ar : ARRAY[0..1] OF S3 := [S, 2]; END_VAR
q1 := W; q2 := A1; q3 := X2; q4 := Y; d := N; b1 := B; u1 := H + 1; f1 := F(S);
fb1(); o := fb1.o; m := fb1.M(); s2 := st1.a; e := ar[0];
END_PROGRAM`,
        // prettier-ignore
        ["q1", "q2", "q3", "q4", "d", "b1", "u1", "f1", "o", "m", "s2", "e"],
      ),
    ).toBe("-1 -2 -1 -2 65535 44 0 -1 -3 -9 -1 -1");
  });

  it.skipIf(!hasGpp)(
    "in CASE labels, FOR and bounds, without a warning",
    () => {
      const source = `TYPE Q2 : INT (W..5); END_TYPE
VAR_GLOBAL CONSTANT W : INT := 16#FFFF; END_VAR
PROGRAM Main
VAR i, n, m : INT; k : INT := -1; z : Q2; ar : ARRAY[W..1] OF INT; r : INT; END_VAR
CASE k OF W: m := 5; END_CASE
FOR i := 0 TO W BY W DO n := n + 1; END_FOR
z := W; ar[-1] := 3; r := ar[W] + z;
END_PROGRAM`;
      expect(check(source)).toEqual({ errors: [], warnings: [] });
      expect(run(source, ["m", "n", "r"])).toBe("5 2 2");
    },
  );

  it("still refuses a value outside the subrange", () => {
    const { errors } =
      check(`TYPE Q : INT (-10..10); QL : DINT (0..100); END_TYPE
VAR_GLOBAL CONSTANT W : INT := 16#FFFF; US : USINT := 200; K : INT := 11; R : REAL := 50; END_VAR
PROGRAM Main
VAR q1 : Q; q2 : QL; END_VAR
q1 := K; q1 := W - 10; q2 := US + 100; q1 := -K; q1 := 16#FFFF; q2 := W; q1 := R;
END_PROGRAM`);
    expect(errors).toEqual(
      ["11", "-11", "300", "-11", "65535", "-1", "50"].map((v, i) =>
        i === 2 || i === 5
          ? `The value ${v} is outside the subrange 0..100 of 'q2'`
          : `The value ${v} is outside the subrange -10..10 of 'q1'`,
      ),
    );
  });
});
