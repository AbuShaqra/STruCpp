// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: PROPERTYs given in initial values (order of globals, elements of arrays
 * and nested blocks, structured values), and names shared by a type, a method,
 * a function and a global.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const PROFILE = JSON.parse(
  fs.readFileSync(
    path.join(import.meta.dirname, "../../dialects/twincat3.json"),
    "utf8",
  ),
) as { features: string[] };
const OPTIONS = {
  headerFileName: "generated.hpp",
  features: PROFILE.features.map((f) => `+${f.replace(/^\+/, "")}`),
};

/** [name, source, variables of Main to print, their values] */
const CASES: Array<[string, string, string[], string]> = [
  [
    "a METHOD, ACTION or inherited METHOD named like a TYPE is called bare",
    `TYPE State : (S1, S2); END_TYPE
FUNCTION_BLOCK FX
VAR_OUTPUT o : INT; END_VAR
METHOD State : INT
State := 4; o := o + 1;
END_METHOD
METHOD Go : INT
State();
Go := State();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FY EXTENDS FX
METHOD Go2 : INT
Go2 := State();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FX; g : FY; a, b, d : INT; END_VAR
a := f.Go(); b := g.Go2(); State();
ACTION State:
d := 9;
END_ACTION
END_PROGRAM
`,
    ["A", "B", "D"],
    "4 4 9",
  ],
  [
    "a standard function in a STRUCT default beside a global of its name",
    `VAR_GLOBAL MAX : INT := 5; END_VAR
VAR_GLOBAL CONSTANT LIMIT : INT := 5; END_VAR
TYPE Q : STRUCT a : INT := MAX(1,2); b : INT := LIMIT(1,7,3); END_STRUCT END_TYPE
PROGRAM Main
VAR s : Q; a, b : INT; END_VAR
a := s.a; b := s.b;
END_PROGRAM
`,
    ["A", "B"],
    "2 3",
  ],
  [
    "a global whose SET reads a later global is created after it",
    `FUNCTION_BLOCK FZ
VAR z : INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL f : FX := (Pr := 1); h : FZ := (z := 9); ar : ARRAY[0..1] OF FX := [(Pr := 2), (Pr := 3)]; END_VAR
FUNCTION_BLOCK FX
VAR n : INT; END_VAR
PROPERTY Pr : INT
GET
Pr := n;
END_GET
SET
n := Pr + h.z * 100;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR a, b, d : INT; END_VAR
a := f.n; b := ar[0].n; d := ar[1].n;
END_PROGRAM
`,
    ["A", "B", "D"],
    "901 902 903",
  ],
  [
    "a global whose SET writes a later global is created after it",
    `FUNCTION_BLOCK FZ
VAR z : INT; END_VAR
END_FUNCTION_BLOCK
TYPE SF : STRUCT f : FX := (Pr := 1); END_STRUCT END_TYPE
VAR_GLOBAL f : SF; h : FZ := (z := 9); END_VAR
FUNCTION_BLOCK FX
PROPERTY Pr : INT
GET
Pr := 0;
END_GET
SET
h.z := 77;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : INT; END_VAR
a := h.z;
END_PROGRAM
`,
    ["A"],
    "77",
  ],
  [
    "a SET runs on the array element or nested block itself, not on a copy",
    `FUNCTION_BLOCK FX
VAR n : INT; q : POINTER TO INT; END_VAR
PROPERTY Pr : INT
GET
Pr := n;
END_GET
SET
n := Pr; q := ADR(n);
END_SET
END_PROPERTY
METHOD Ok : BOOL
Ok := q = ADR(n);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FO
VAR inner : FX; k : INT; END_VAR
END_FUNCTION_BLOCK
TYPE S2 : STRUCT g : FX; w : ARRAY[0..1] OF FX; END_STRUCT END_TYPE
TYPE AF : ARRAY[1..2] OF FX; END_TYPE
VAR_GLOBAL ga : ARRAY[0..1] OF FX := [(Pr := 1), (Pr := 2)]; gd : ARRAY[0..1, 0..2] OF FX := [[(Pr := 1), (Pr := 2), (Pr := 3)], [(Pr := 4), (Pr := 5), (Pr := 6)]]; END_VAR
PROGRAM Main
VAR x : INT := 8; a : ARRAY[0..2] OF FX := [2((Pr := 1)), (Pr := x)]; o : FO := (inner := (Pr := 3), k := 4); b : S2 := (g := (Pr := 5), w := [(Pr := 6), (Pr := 7)]);
aa : ARRAY[0..1] OF AF := [[(Pr := 1), (Pr := 2)], [(Pr := 3), (Pr := 4)]]; t : AF := [(Pr := 1), (Pr := 9)]; p : ARRAY[0..2] OF FX := [(Pr := 1)];
r1, r2, r3, r4, r5, r6, r7 : BOOL; s1 : DINT; END_VAR
r1 := a[0].Ok() AND a[1].Ok() AND a[2].Ok(); r2 := o.inner.Ok(); r3 := b.g.Ok() AND b.w[0].Ok() AND b.w[1].Ok();
r4 := ga[0].Ok() AND ga[1].Ok(); r5 := gd[0,0].Ok() AND gd[1,2].Ok() AND gd[0,2].Ok(); r6 := aa[0][1].Ok() AND aa[1][2].Ok(); r7 := t[1].Ok() AND t[2].Ok() AND p[0].Ok();
s1 := a[2].n + o.inner.n * 10 + o.k * 100 + b.w[1].n * 1000 + gd[1,1].n * 10000 + aa[1][2].n * 100000 + t[2].n * 1000000 + (gd[0,2].n - 3) * 7;
END_PROGRAM
`,
    ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "S1"],
    "1 1 1 1 1 1 1 9457438",
  ],
  [
    "a PROPERTY takes a STRUCT with a field named like its type",
    `TYPE Mode : (B0, B1); END_TYPE
INTERFACE I_A
METHOD Id : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS I_A
METHOD Id : INT
Id := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FP
VAR n : INT; END_VAR
PROPERTY Pr : INT
GET
Pr := n;
END_GET
SET
n := Pr;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE SM : STRUCT Mode : Mode; END_STRUCT END_TYPE
FUNCTION_BLOCK FQ
VAR v : SM; END_VAR
PROPERTY Pf : SM
GET
Pf := v;
END_GET
SET
v := Pf;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 6; i0 : FI; f : FQ := (Pf := (Mode := Mode.B1));  a : INT; END_VAR
a := TO_INT(f.v.Mode);
END_PROGRAM
`,
    ["A"],
    "1",
  ],
  [
    "the same in the default of a STRUCT field",
    `TYPE Mode : (B0, B1); END_TYPE
INTERFACE I_A
METHOD Id : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS I_A
METHOD Id : INT
Id := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FP
VAR n : INT; END_VAR
PROPERTY Pr : INT
GET
Pr := n;
END_GET
SET
n := Pr;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE SM : STRUCT Mode : Mode; END_STRUCT END_TYPE
FUNCTION_BLOCK FQ
VAR v : SM; END_VAR
PROPERTY Pf : SM
GET
Pf := v;
END_GET
SET
v := Pf;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE TQ : STRUCT q : FQ := (Pf := (Mode := Mode.B1)); END_STRUCT END_TYPE
PROGRAM Main
VAR x : INT := 6; i0 : FI; f : FQ := (Pf := (Mode := Mode.B1)); t : TQ; a : INT; END_VAR
a := TO_INT(f.v.Mode) + TO_INT(t.q.v.Mode);
END_PROGRAM
`,
    ["A"],
    "2",
  ],
  [
    "a PROPERTY takes a STRUCT with BIT fields",
    `TYPE Mode : (B0, B1); END_TYPE
INTERFACE I_A
METHOD Id : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS I_A
METHOD Id : INT
Id := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FP
VAR n : INT; END_VAR
PROPERTY Pr : INT
GET
Pr := n;
END_GET
SET
n := Pr;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE SM : STRUCT b0 : BIT; b1 : BIT; END_STRUCT END_TYPE
FUNCTION_BLOCK FQ
VAR v : SM; END_VAR
PROPERTY Pf : SM
GET
Pf := v;
END_GET
SET
v := Pf;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE TQ : STRUCT q : FQ := (Pf := (b1 := TRUE)); END_STRUCT END_TYPE
PROGRAM Main
VAR x : INT := 6; i0 : FI; f : FQ := (Pf := (b1 := TRUE)); t : TQ; a : INT; END_VAR
a := SEL(f.v.b1, 0, 5) + SEL(f.v.b0, 0, 5) + SEL(t.q.v.b1, 0, 10);
END_PROGRAM
`,
    ["A"],
    "15",
  ],
  [
    "a PROPERTY takes a STRUCT with a REFERENCE TO field",
    `TYPE Mode : (B0, B1); END_TYPE
INTERFACE I_A
METHOD Id : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS I_A
METHOD Id : INT
Id := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FP
VAR n : INT; END_VAR
PROPERTY Pr : INT
GET
Pr := n;
END_GET
SET
n := Pr;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE SM : STRUCT p : REFERENCE TO INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FQ
VAR v : SM; END_VAR
PROPERTY Pf : SM
GET
Pf := v;
END_GET
SET
v := Pf;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 6; i0 : FI; f : FQ := (Pf := (p := REF(x)));  a : INT; END_VAR
a := f.v.p;
END_PROGRAM
`,
    ["A"],
    "6",
  ],
  [
    "a PROPERTY takes an ARRAY of such a STRUCT",
    `TYPE Mode : (B0, B1); END_TYPE
INTERFACE I_A
METHOD Id : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS I_A
METHOD Id : INT
Id := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FP
VAR n : INT; END_VAR
PROPERTY Pr : INT
GET
Pr := n;
END_GET
SET
n := Pr;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE SM : STRUCT Mode : Mode; END_STRUCT END_TYPE
TYPE AM : ARRAY[0..1] OF SM; END_TYPE
FUNCTION_BLOCK FQ
VAR v : AM; END_VAR
PROPERTY Pf : AM
GET
Pf := v;
END_GET
SET
v := Pf;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 6; i0 : FI; f : FQ := (Pf := [(Mode := Mode.B1), (Mode := Mode.B1)]);  a : INT; END_VAR
a := TO_INT(f.v[1].Mode);
END_PROGRAM
`,
    ["A"],
    "1",
  ],
  [
    "a PROPERTY takes an ARRAY of INTERFACE",
    `TYPE Mode : (B0, B1); END_TYPE
INTERFACE I_A
METHOD Id : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS I_A
METHOD Id : INT
Id := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FP
VAR n : INT; END_VAR
PROPERTY Pr : INT
GET
Pr := n;
END_GET
SET
n := Pr;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE AI : ARRAY[0..1] OF I_A; END_TYPE
FUNCTION_BLOCK FQ
VAR v : AI; END_VAR
PROPERTY Pf : AI
GET
Pf := v;
END_GET
SET
v := Pf;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 6; i0 : FI; f : FQ := (Pf := [i0, i0]);  a : INT; END_VAR
a := f.v[1].Id();
END_PROGRAM
`,
    ["A"],
    "7",
  ],
  [
    "a PROPERTY takes a block whose value names a PROPERTY",
    `TYPE Mode : (B0, B1); END_TYPE
INTERFACE I_A
METHOD Id : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS I_A
METHOD Id : INT
Id := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FP
VAR n : INT; END_VAR
PROPERTY Pr : INT
GET
Pr := n;
END_GET
SET
n := Pr;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FQ
VAR v : FP; END_VAR
PROPERTY Pf : FP
GET
Pf := v;
END_GET
SET
v := Pf;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 6; i0 : FI; f : FQ := (Pf := (Pr := 6));  a : INT; END_VAR
a := f.v.n;
END_PROGRAM
`,
    ["A"],
    "6",
  ],
  [
    "a STRUCT inherits a default of a renamed enumeration",
    `TYPE ENUM : (N0, N1, N2); END_TYPE
TYPE Q : STRUCT e0 : ENUM := ENUM.N1; e1 : ENUM := ENUM#N2; END_STRUCT END_TYPE
TYPE R2 EXTENDS Q : STRUCT z : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR r : R2; q1 : Q; a : INT; END_VAR
a := TO_INT(r.e0) + TO_INT(r.e1) * 10 + TO_INT(q1.e0) * 100;
END_PROGRAM
`,
    ["A"],
    "121",
  ],
  [
    "a subrange bound reads a constant",
    `VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE Q : INT(0..K+1); END_TYPE
PROGRAM Main
VAR q1 : Q; a : INT; END_VAR
a := q1;
END_PROGRAM
`,
    ["A"],
    "0",
  ],
];

it("refuses a constant called in a subrange bound", () => {
  const source = `VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE Q : INT(0..K(2)); END_TYPE
PROGRAM Main
VAR q1 : Q; END_VAR
END_PROGRAM
`;
  expect(compile(source, OPTIONS).errors.map((e) => e.message)).toEqual([
    "The bounds of a subrange must be integer constants: 'K(...)' is not a constant",
  ]);
});

describe.skipIf(!hasGpp)("initial values and shared names (g++)", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-prop-init-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(CASES)("%s", (name, source, variables, values) => {
    const r = compile(source, OPTIONS);
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: name.replace(/\W+/g, "_").slice(0, 40),
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${variables.map((v) => `(long long)p.${v}.get()`).join(' << " " << ')};
  return 0;
}
`,
    });
    expect(stdout.trim()).toBe(values);
  });
});
