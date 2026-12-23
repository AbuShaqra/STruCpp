// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: POINTER TO values beside others: pointer results of METHODs and
 * PROPERTYs and integers in SEL and MUX, comparisons with integers, and
 * TO_LWORD of a pointer declared through TYPE aliases.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const DECLARATIONS = `TYPE PI : POINTER TO INT; END_TYPE
TYPE PJ : PI; END_TYPE
INTERFACE I_G
METHOD GetP : POINTER TO INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK G IMPLEMENTS I_G
VAR n : INT := 3; x : REAL; END_VAR
METHOD GetP : POINTER TO INT
GetP := ADR(n);
END_METHOD
METHOD GetA : PJ
GetA := ADR(n);
END_METHOD
METHOD GetR : POINTER TO REAL
GetR := ADR(x);
END_METHOD
METHOD GetI : INT
GetI := n;
END_METHOD
PROPERTY Q : PJ
GET
Q := ADR(n);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION FP : INT
VAR_INPUT p : POINTER TO INT; END_VAR
FP := p^;
END_FUNCTION
`;
const program = (body: string): string => `${DECLARATIONS}PROGRAM Main
VAR
  f : G; ig : I_G; p, t : POINTER TO INT; j : PJ; i : INT := 6;
  c : BOOL := TRUE; g : BOOL; ui : UINT := 7; li : LINT := 9; di : DINT; lw : LWORD;
  r : ARRAY[0..7] OF INT;
END_VAR
t := ADR(i);
${body}
END_PROGRAM
`;
const options = {
  headerFileName: "generated.hpp",
  features: ["+integer_into_pointer", "+property"],
};
const errors = (body: string): string[] =>
  compile(program(body), options).errors.map((e) => e.message);

describe("values beside a POINTER TO", () => {
  it.each([
    ["p := SEL(c, t, f.GetR());", "POINTER TO INT and POINTER TO REAL"],
    ["p := SEL(c, t, di);", "POINTER TO INT and DINT"],
    ["p := SEL(c, t, 1.5);", "POINTER TO INT and REAL"],
  ])("refuses %s", (body, types) => {
    expect(errors(body)).toEqual([
      `'SEL' mixes ${types}; a selection takes one type`,
    ]);
  });

  it("refuses an integer in a selection without `integer_into_pointer`", () => {
    const r = compile(program("p := SEL(c, t, ui);"), {
      ...options,
      features: ["-integer_into_pointer", "+property"],
    });
    expect(r.errors.map((e) => e.message)).toEqual([
      "'SEL' mixes POINTER TO INT and UINT; a selection takes one type",
    ]);
  });

  it("warns once of each integer selected as an address, 0 and 64 bits aside", () => {
    const r = compile(program("p := MUX(1, t, ui, 5, 0, li);"), options);
    expect(
      r.warnings
        .map((w) => w.message)
        .filter((m) => m.includes("stored as an address")),
    ).toEqual([
      expect.stringContaining("An integer (UINT)"),
      expect.stringContaining("An integer constant"),
    ]);
  });
});

const PROGRAMS: Array<[string, string, string]> = [
  [
    "a METHOD's or PROPERTY's pointer in SEL and MUX",
    `ig := f;
p := SEL(c, t, f.GetP()); r[0] := p^; p := SEL(c, t, f.GetA()); r[1] := p^;
p := SEL(c, t, f.Q); r[2] := p^; p := SEL(c, t, ig.GetP()); r[3] := p^;
p := MUX(1, t, f.GetP(), t); r[4] := p^; p := SEL(g, f.GetP(), f.GetA()); r[5] := p^;`,
    "3 3 3 3 3 3 0 0",
  ],
  [
    "an integer beside a pointer in SEL and MUX",
    `p := SEL(g, t, ui); r[0] := p^; p := SEL(c, t, ui); r[1] := SEL(p = 7, 0, 1);
p := MUX(1, li, 5, t); r[2] := SEL(p = 5, 0, 1); p := MUX(0, li, 5, t); r[3] := SEL(p = 9, 0, 1);
p := MUX(9, 5, li, t); r[4] := p^; p := SEL(G := g, IN0 := t, IN1 := 0); r[5] := p^;
r[6] := FP(SEL(g, t, ui)); p := SEL(g, SEL(g, t, ui), 5); r[7] := p^;`,
    "6 1 1 1 6 6 6 6",
  ],
  [
    "a pointer compared with integers",
    `p := t; lw := 5; j := f.Q;
r[0] := SEL(p = 5 OR 5 = p OR p = ui + 1 OR p = 0, 0, 1); r[1] := SEL(p <> 5 AND p <> ui AND p > 5, 0, 1);
r[2] := SEL(p = lw OR p < lw OR lw = p, 0, 1); r[3] := SEL(p <> lw AND lw < p, 0, 1);
r[4] := SEL(f.Q <> 0 AND f.GetA() > 5 AND 5 < f.GetP(), 0, 1); r[5] := SEL(f.Q = f.GetP() AND j = f.Q, 0, 1);`,
    "0 1 0 1 1 1 0 0",
  ],
  [
    "TO_LWORD of a pointer declared by an alias of an alias",
    `j := f.GetA(); lw := TO_LWORD(j); r[0] := SEL(lw = j AND j = lw, 0, 1);
lw := TO_LWORD(f.Q); r[1] := SEL(lw = f.Q, 0, 1); lw := TO_LWORD(f.GetA()); r[2] := SEL(lw = j, 0, 1);
lw := TO_LWORD(f.GetP()); r[3] := SEL(lw = j, 0, 1);`,
    "1 1 1 1 0 0 0 0",
  ],
];

describe.skipIf(!hasGpp)("values beside a POINTER TO (g++)", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ptr-values-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(PROGRAMS.map(([title, body, out], i) => ({ title, body, out, i })))(
    "$title",
    ({ body, out, i }) => {
      const r = compile(program(body), options);
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `pointer_values_${i}`,
        mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 8; i++) std::cout << p.R[i].get() << " ";
  return 0;
}
`,
      });
      expect(stdout.trim()).toBe(out);
    },
  );
});
