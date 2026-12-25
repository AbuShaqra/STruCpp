// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Members read through a REFERENCE TO an alias of a STRUCT, an ARRAY, a
 * POINTER TO or `__SYSTEM.AnyType`: the type is that of the member.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

/** The values of `print` after one cycle of the PROGRAM MAIN of `source`; no message may come. */
function run(
  source: string,
  print: string[],
  options: Partial<CompileOptions> = {},
): string {
  const r = compile(source, {
    headerFileName: "generated.hpp",
    ...TWINCAT_PROFILE,
    ...options,
  });
  expect([...r.errors, ...r.warnings].map((m) => m.message)).toEqual([]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ref-alias-"));
  try {
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: createPCH(dir),
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  ${print.map((p) => `std::cout << +m.${p}.get() << " ";`).join("\n  ")}
}`,
      testName: "ref_alias",
    }).trim();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const F_X = `FUNCTION F_X : UDINT
VAR_INPUT p : __XWORD; END_VAR
F_X := SEL(p <> 0, 0, 1);
END_FUNCTION
`;

const TYPES = `TYPE S_I : STRUCT q : POINTER TO INT; END_STRUCT; END_TYPE
TYPE T_I : S_I; END_TYPE
TYPE S_P : STRUCT
  pB : POINTER TO BYTE; f : REAL; i : T_I; e : ARRAY[1..2] OF POINTER TO BYTE;
END_STRUCT; END_TYPE
TYPE T_P : S_P; END_TYPE
`;

describe.skipIf(!hasGpp)("a REFERENCE TO an alias", () => {
  it("of __SYSTEM.AnyType: its pValue is an address", () => {
    const out = run(
      `TYPE T_Any : __SYSTEM.AnyType; END_TYPE
TYPE T_Any2 : T_Any; END_TYPE
${F_X}FUNCTION F_Y : UDINT
VAR_INPUT r : REFERENCE TO T_Any; r2 : REFERENCE TO T_Any2; END_VAR
VAR w : __XWORD; b : POINTER TO BYTE; END_VAR
F_X(r.pValue);
w := r.pValue; b := r.pValue;
F_Y := F_X(r.pValue) + F_X(p := r2.pValue) + F_X(w) + F_X(b);
END_FUNCTION
PROGRAM MAIN
VAR a : T_Any; b : T_Any2; x, y : UDINT; n : BYTE; END_VAR
y := F_Y(a, b);
a.pValue := ADR(n); b.pValue := ADR(n);
x := F_Y(a, b);
END_PROGRAM`,
      ["X", "Y"],
    );
    expect(out).toBe("4 0");
  }, 120000);

  it("of a STRUCT, an ARRAY, a POINTER TO and a STRING", () => {
    const out = run(
      `${TYPES}TYPE T_Arr : ARRAY[1..2] OF T_P; END_TYPE
TYPE T_Arr2 : T_Arr; END_TYPE
TYPE T_Ptr : POINTER TO INT; END_TYPE
TYPE T_Str : STRING(4); END_TYPE
${F_X}FUNCTION_BLOCK FB
VAR_INPUT
  r : REFERENCE TO T_P; ra : REFERENCE TO T_Arr2;
  rp : REFERENCE TO T_Ptr; rs : REFERENCE TO T_Str;
END_VAR
VAR_OUTPUT n : UDINT; k, m : INT; c : BYTE; END_VAR
VAR w : __XWORD; b : POINTER TO BYTE; END_VAR
n := F_X(r.pB) + F_X(r.e[1]) + F_X(r.i.q) + F_X(ra[1].pB) + F_X(rp);
w := r.pB; w := r.pB + 1; b := r.pB; b := r.e[1] + 1;
k := r.i.q^; m := rp[0] + rp^; c := rs[1]; r.f := 3;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR
  a : T_P; ar : T_Arr2; i : INT := 7; y : BYTE; p : T_Ptr; s : T_Str := 'abcd'; f : FB;
  x : UDINT; k, m : INT; c : BYTE;
END_VAR
a.pB := ADR(y); a.e[1] := ADR(y); a.i.q := ADR(i); ar[1].pB := ADR(y); p := ADR(i);
f(r := a, ra := ar, rp := p, rs := s, n => x, k => k, m => m, c => c);
END_PROGRAM`,
      ["X", "K", "M", "C", "A.F"],
    );
    expect(out).toBe("5 7 14 98 3");
  }, 120000);

  it("of a POINTER TO: differences, both levels and an ANY input", () => {
    const out = run(
      `TYPE S_I : STRUCT q : POINTER TO INT; n : INT; END_STRUCT; END_TYPE
TYPE T_I : S_I; END_TYPE
TYPE T_P : POINTER TO INT; END_TYPE
TYPE T_P2 : T_P; END_TYPE
TYPE T_PP : POINTER TO POINTER TO INT; END_TYPE
FUNCTION F : __XWORD
VAR_INPUT r : REFERENCE TO T_I; rp : T_P; r2 : REFERENCE TO T_P; END_VAR
VAR t : T_P2; p : POINTER TO INT; END_VAR
t := rp; p := rp; t := t + 2;
F := (rp - r.q) + 100 * (r2 - r.q) + 10000 * (t - p);
END_FUNCTION
FUNCTION G : INT
VAR_INPUT r : REFERENCE TO T_PP; END_VAR
VAR p : POINTER TO INT; END_VAR
p := r^; G := r^^ + p^;
END_FUNCTION
FUNCTION FA : DINT VAR_INPUT a : ANY; END_VAR FA := a.diSize; END_FUNCTION
FUNCTION H : DINT
VAR_INPUT rs : REFERENCE TO POINTER TO S_I; rp : REFERENCE TO T_P; END_VAR
H := FA(rs^.n) + 10 * FA(rp^) + 100 * FA(rs^);
END_FUNCTION
PROGRAM MAIN
VAR
  s : T_I; a : ARRAY[0..3] OF INT := [5, 6, 7, 8]; p : POINTER TO INT; pp : T_PP;
  ps : POINTER TO S_I; x : __XWORD; y : INT; z : DINT;
END_VAR
s.q := ADR(a[0]); p := ADR(a[2]); x := F(s, p, p);
pp := ADR(p); y := G(pp); ps := ADR(s); z := H(ps, p);
END_PROGRAM`,
      ["X", "Y", "Z"],
    );
    expect(out).toBe("20404 14 1622");
  }, 120000);

  it("a compiled library declares", () => {
    const lib = compileStlib([{ source: TYPES, fileName: "l.st" }], {
      name: "lt",
      version: "1.0.0",
      namespace: "LT",
      ...TWINCAT_PROFILE,
    });
    expect(lib.errors).toEqual([]);
    const out = run(
      `${F_X}FUNCTION F_Y : UDINT
VAR_INPUT r : REFERENCE TO T_P; END_VAR
F_Y := F_X(r.pB) + F_X(r.e[1]) + F_X(r.i.q);
END_FUNCTION
PROGRAM MAIN
VAR a : T_P; x : UDINT; i : INT; y : BYTE; END_VAR
a.pB := ADR(y); a.e[1] := ADR(y); a.i.q := ADR(i);
x := F_Y(a);
END_PROGRAM`,
      ["X"],
      { libraries: [lib.archive] },
    );
    expect(out).toBe("3");
  }, 120000);
});
