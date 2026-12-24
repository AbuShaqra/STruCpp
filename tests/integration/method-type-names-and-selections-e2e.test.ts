// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a METHOD or ACTION named like a type its class uses; SEL and MUX of an
 * ARRAY a call returns beside a value; MAX, MIN and LIMIT of a signed operand
 * before a bit string; and the values of deeply nested accesses.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../dialects/twincat3.json"),
    "utf8",
  ),
) as DialectProfile;

const SETS: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", { dialect: TWINCAT }],
];

const library = (source: string): StlibArchive => {
  const built = compileStlib([{ source, fileName: "L.st" }], {
    name: "L",
    version: "1.0.0",
    namespace: "l",
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
};

const errorsOf = (source: string, options: Partial<CompileOptions> = {}) =>
  compile(source, options).errors.map((e) => e.message);

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-method-types-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

let runs = 0;
/** The first `count` values of `r` after one cycle. */
const run = (
  source: string,
  count: number,
  options: Partial<CompileOptions> = {},
): string => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `method_types_${runs++}`,
    mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (long long)p.R[i].get() << " ";
}
`,
  }).trim();
};

/** Blocks and interfaces whose METHODs or ACTIONs are named like a type they use. */
const NAMED = `TYPE A : INT; S : STRUCT n : INT; END_STRUCT; V : ARRAY[0..2] OF INT; END_TYPE
FUNCTION_BLOCK K VAR_OUTPUT n : INT := 3; END_VAR END_FUNCTION_BLOCK
INTERFACE I METHOD A : INT VAR_INPUT q : A; END_VAR END_METHOD END_INTERFACE
INTERFACE J EXTENDS I END_INTERFACE
FUNCTION_BLOCK F1 IMPLEMENTS J
VAR a_ : A := 1; END_VAR
METHOD PUBLIC A : INT VAR_INPUT q : A; END_VAR A := q + a_; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK F2 EXTENDS F1
VAR z : A := 6; END_VAR
METHOD PUBLIC OVERRIDE A : INT VAR_INPUT q : A; END_VAR A := z + SUPER.A(q); END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK F3
VAR x : S; y : V; k1 : K; END_VAR
VAR_OUTPUT o : A; END_VAR
METHOD PUBLIC S : INT VAR t : S; END_VAR t.n := 4; x := t; S := x.n; END_METHOD
METHOD PUBLIC V : INT y[1] := 5; V := y[1]; END_METHOD
METHOD PUBLIC K : INT K := k1.n; END_METHOD
PROPERTY PUBLIC P : A GET P := o; END_GET END_PROPERTY
ACTION A: o := 9; END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK F4 METHOD PUBLIC A : INT A := 8; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK F5 EXTENDS F4
VAR z : A := 2; END_VAR
METHOD PUBLIC T : INT T := z + THIS.A(); END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..11] OF DINT; f1 : F1; f2 : F2; f3 : F3; f5 : F5; i : I; j : J; w : A := 1; END_VAR
ACTION A: w := w + 1; END_ACTION
i := f1; r[0] := i.A(8); j := f2; r[1] := j.A(q := 8); r[2] := f2.A(1);
r[3] := f3.S(); r[4] := f3.V(); r[5] := f3.K(); f3.A(); r[6] := f3.o; r[7] := f3.P;
r[8] := f5.T(); r[9] := f5.A(); A(); r[10] := w;
END_PROGRAM
`;

describe("a METHOD named like a type its class uses", () => {
  it.skipIf(!hasGpp).each(SETS)("builds and runs, %s", (name, options) => {
    // iec-3 has no PROPERTY and ACTION, and no name that ends in an underscore
    const iec3 = NAMED.replace(/PROPERTY PUBLIC[^]*?END_ACTION/, "")
      .replace("ACTION A: w := w + 1; END_ACTION", "")
      .replace("f3.A(); r[6] := f3.o; r[7] := f3.P;", "")
      .replace("A(); r[10] := w;", "")
      .replaceAll("a_", "a1");
    const source = {
      default: NAMED,
      "iec-3": iec3,
      TwinCAT: NAMED.replace("THIS.A", "THIS^.A"),
    }[name]!;
    expect(run(source, 11, options)).toBe(
      name === "iec-3" ? "9 15 8 4 5 3 0 0 10 8 0" : "9 15 8 4 5 3 9 9 10 8 2",
    );
  });

  it.skipIf(!hasGpp)("keeps one C++ name from a library on", () => {
    const lib = library(`TYPE LA : INT; END_TYPE
INTERFACE LI METHOD LA : INT VAR_INPUT q : LA; END_VAR END_METHOD END_INTERFACE
FUNCTION_BLOCK LF IMPLEMENTS LI
METHOD PUBLIC LA : INT VAR_INPUT q : LA; END_VAR LA := q; END_METHOD
END_FUNCTION_BLOCK
`);
    const source = `FUNCTION_BLOCK G EXTENDS LF
VAR z : LA := 6; END_VAR
METHOD PUBLIC OVERRIDE LA : INT VAR_INPUT q : LA; END_VAR LA := z + SUPER.LA(q); END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK H IMPLEMENTS LI
METHOD PUBLIC LA : INT VAR_INPUT q : LA; END_VAR LA := q * 2; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; f : LF; g : G; h : H; i : LI; END_VAR
r[0] := f.LA(1); i := g; r[1] := i.LA(1); i := h; r[2] := i.LA(4); r[3] := g.LA(2);
END_PROGRAM
`;
    expect(run(source, 4, { libraries: [lib] })).toBe("1 7 8 8");
  });

  it("is refused where a library's METHOD would hide a type used here", () => {
    const lib = library(
      "FUNCTION_BLOCK LF METHOD PUBLIC A : INT A := 1; END_METHOD END_FUNCTION_BLOCK\n",
    );
    const source = (vars: string): string => `TYPE A : INT; END_TYPE
FUNCTION_BLOCK G EXTENDS LF ${vars} END_FUNCTION_BLOCK
PROGRAM Main VAR g1 : G; n : A; END_VAR n := g1.A(); END_PROGRAM
`;
    expect(
      errorsOf(source("VAR z : A; END_VAR"), { libraries: [lib] }),
    ).toEqual([
      "METHOD 'A' of library 'LF' hides the type of its name, which 'G' uses, in C++; rename the type, or use it outside 'G'",
    ]);
    expect(errorsOf(source(""), { libraries: [lib] })).toEqual([]);
  });
});

const ARRAYS = `TYPE T2 : ARRAY[0..1] OF INT; END_TYPE
FUNCTION FA : ARRAY[0..1] OF INT FA[0] := 5; FA[1] := 6; END_FUNCTION
FUNCTION FT : T2 FT[0] := 7; END_FUNCTION
FUNCTION F3 : ARRAY[0..2] OF INT F3[0] := 5; END_FUNCTION
FUNCTION FI : INT FI := 3; END_FUNCTION
FUNCTION_BLOCK K
METHOD PUBLIC MA : ARRAY[0..1] OF INT MA[0] := 9; END_METHOD
PROPERTY PUBLIC PA : T2 GET PA[0] := 2; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;
const selecting = (body: string): string => `${ARRAYS}PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; a, a2 : ARRAY[0..1] OF INT; t : T2; i : INT; g : BOOL; k1 : K; END_VAR
${body}
END_PROGRAM
`;

describe("SEL and MUX of an ARRAY a call returns", () => {
  const mixes = (fn: string, what: string): string =>
    `'${fn}' mixes an ARRAY with ${what}; a selection of an ARRAY takes ARRAYs of its declared type only`;

  it.each([
    "a := SEL(TRUE, FA(), 1);",
    "a := SEL(TRUE, 1, FA());",
    "a := SEL(TRUE, FA(), i);",
    "a := SEL(TRUE, a, i + 1);",
    "a := SEL(TRUE, a, FI());",
    "a := SEL(TRUE, a, NOT g);",
    "a := SEL(TRUE, a, ABS(i));",
    "a := SEL(TRUE, k1.MA(), 1);",
    "t := SEL(TRUE, k1.PA, 1);",
    "t := SEL(TRUE, FT(), 1);",
    "a := SEL(TRUE, MOVE(a), 1);",
    "a := SEL(TRUE, a, SEL(TRUE, 1, 2));",
    "a := SEL(TRUE, SEL(g, a, a2), 1);",
  ])("refuses %s", (body) => {
    for (const [, options] of SETS) {
      expect(errorsOf(selecting(body), options)).toContain(
        mixes("SEL", "a value"),
      );
    }
  });

  it("refuses MUX, and ARRAYs of other bounds", () => {
    expect(errorsOf(selecting("a := MUX(1, FA(), a, 2);"))).toEqual([
      mixes("MUX", "a value"),
    ]);
    expect(errorsOf(selecting("a := SEL(TRUE, FA(), F3());"))).toEqual([
      mixes("SEL", "an ARRAY of other bounds or element type"),
    ]);
  });

  it.skipIf(!hasGpp)("selects ARRAYs of one type", () => {
    const body = `a := SEL(TRUE, a, FA()); r[0] := a[1];
a := MUX(1, a, k1.MA()); r[1] := a[0];
t := SEL(TRUE, FT(), k1.PA); r[2] := t[0];
a := SEL(FALSE, FA(), SEL(g, a, a2)); r[3] := a[0];
a := SEL(TRUE, a2, MOVE(FA())); r[4] := a[0];
i := SEL(TRUE, 1, FI()); r[5] := i;`;
    expect(run(selecting(body), 6)).toBe("6 9 2 5 5 3");
  });
});

describe("MAX, MIN and LIMIT of a signed operand before a bit string", () => {
  const VARS = `VAR r : ARRAY[0..11] OF LINT; i : INT := 1; n : INT := -1; w : WORD := 40000; s : SINT := -5; b : BYTE := 200;
  d : DINT := 7; dw : DWORD := 3000000000; l : LINT := 5; lw : LWORD; lr : LREAL; END_VAR`;
  const program = (body: string): string =>
    `PROGRAM Main ${VARS}\n${body}\nEND_PROGRAM\n`;

  it.skipIf(!hasGpp).each(SETS)("compares by value, %s", (name, options) => {
    const body = `r[0] := MAX(i, w); r[1] := MIN(n, w); r[2] := LIMIT(i, w, w); r[3] := MAX(s, b);
r[4] := MAX(n, i, w); r[5] := MAX(i, w, b); r[6] := MAX(i, w) + 1; w := MAX(i, w); r[7] := w;
r[8] := MAX(i, w, 100000); lr := MAX(i, w, 2.5); r[9] := LREAL_TO_LINT(lr);
r[10] := MAX(d, dw); r[11] := MAX(d, dw, i);`;
    // With same_width_comparison DINT and DWORD are compared as DINT
    const wide = name === "TwinCAT" ? "7 7" : "3000000000 3000000000";
    expect(run(program(body), 12, options)).toBe(
      `40000 -1 40000 200 40000 40000 40001 40000 100000 40000 ${wide}`,
    );
  });

  it("warns where no type holds both", () => {
    const { errors, warnings } = compile(program("l := MAX(l, lw);"));
    expect(errors).toEqual([]);
    expect(warnings.map((w) => w.message)).toContain(
      "MAX compares LWORD and LINT as signed: a LWORD of 2^63 or more counts as negative; convert one of them",
    );
  });
});

describe.skipIf(!hasGpp)("deeply nested accesses and calls", () => {
  it("give their values", () => {
    const nested = (open: string, close: string, seed: string): string =>
      open.repeat(30) + seed + close.repeat(30);
    const source = `TYPE H : STRUCT m : ARRAY[0..3] OF INT := [1, 2, 3, 0]; END_STRUCT END_TYPE
FUNCTION_BLOCK C VAR n : INT; END_VAR
METHOD PUBLIC Next : INT n := n + 1; Next := 0; END_METHOD
METHOD PUBLIC Count : INT Count := n; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; a : ARRAY[0..3] OF INT := [1, 2, 3, 0]; h : H; c1 : C; END_VAR
r[0] := ${nested("a[", "]", "0")};
r[1] := ${nested("h.m[", "]", "1")};
r[2] := ${nested("DINT_TO_INT(INT_TO_DINT(", "))", "7")};
r[3] := ${nested("ADD(1, ", ")", "3")};
r[4] := ${nested("a[", "]", "c1.Next()")};
r[5] := c1.Count();
END_PROGRAM
`;
    // 30 steps of 0 -> 1 -> 2 -> 3 -> 0; the innermost index is read once
    expect(run(source, 6)).toBe("2 3 7 33 2 1");
  });
});
