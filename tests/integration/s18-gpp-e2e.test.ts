// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: forms that passed the check and then failed g++, built and run with
 * g++ in default mode and under --strict where they compile there: a global
 * FB instance `ge` with an FB_init, a member renamed onto a METHOD's name
 * (also from a library), an interface call to a METHOD named like an
 * interface on the way, ANY_REAL functions of an integer, SEL and MUX of a
 * date or time and its long form, `p^` bound to a VAR_IN_OUT by reference,
 * and a parameter named like a type its FUNCTION uses.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");
const FEATURES = ["+fb_init", "+self_caret"];

/** A library archive compiled from `source`, as a consumer loads it. */
function library(source: string, name: string, ns: string): StlibArchive {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: ns,
    dependencies: BUNDLED,
    features: FEATURES,
  });
  expect(r.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
}

describe.skipIf(!hasGpp)("S18 forms that failed g++ — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s18b-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Runs Main once and prints `values` (C++ expressions on `p`). */
  const run = (
    source: string,
    values: string[],
    options: Partial<CompileOptions> = {},
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...libraries],
      features: [...FEATURES, "+library_namespaces"],
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s18b_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${values.join(` << " " << `)} << std::endl;
    return 0;
}
`,
    });
  };
  const ints = (names: string[]): string[] =>
    names.map((m) => `(long long)p.${m}`);
  const BOTH: Array<[string, Partial<CompileOptions>]> = [
    ["default", {}],
    ["--strict", { strict: true }],
  ];

  it.each(BOTH)(
    "runs the FB_init of a global `ge` and a member `ge` (%s)",
    (_m, o) => {
      const out = run(
        `FUNCTION_BLOCK FB
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
o := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2
VAR ge : FB; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ge.o + 1;
END_FUNCTION_BLOCK
VAR_GLOBAL ge : FB; END_VAR
PROGRAM Main
VAR R1, R2 : DINT; f : FB2; END_VAR
f();
R1 := ge.o; R2 := f.o;
END_PROGRAM
`,
        ints(["R1", "R2"]),
        o,
      );
      expect(out).toBe("5 6");
    },
  );

  it.each(BOTH)(
    "calls METHODs whose names renamed members take (%s)",
    (_m, o) => {
      const lib = library(
        `FUNCTION_BLOCK FBL
VAR start : INT := 1; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Start : INT
Start := 4;
END_METHOD
METHOD start_ : INT
start_ := 3 + start;
END_METHOD
o := start_() + Start();
END_FUNCTION_BLOCK
`,
        "s18b_lib",
        "LH",
      );
      const out = run(
        `FUNCTION_BLOCK FB
VAR start : INT := 1; start_ : INT := 2; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Start : INT
Start := start_ * 10;
END_METHOD
METHOD start__ : INT
start__ := 3 + start;
END_METHOD
o := start__() + THIS^.start__();
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2 EXTENDS FB
METHOD start__ : INT
start__ := 30 + SUPER^.start__();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB3 EXTENDS LH.FBL
END_FUNCTION_BLOCK
PROGRAM Main
VAR R1, R2, R3, R4, R5 : DINT; f : FB; g : FB2; l : LH.FBL; h : FB3; END_VAR
f(); l();
R1 := f.o; R2 := f.Start(); R3 := g.start__(); R4 := l.o + l.start_(); R5 := h.start_();
END_PROGRAM
`,
        ints(["R1", "R2", "R3", "R4", "R5"]),
        o,
        [lib],
      );
      expect(out).toBe("8 20 34 12 4");
    },
  );

  it.each(BOTH)(
    "calls a METHOD an interface on the way is named like (%s)",
    (_m, o) => {
      const out = run(
        `INTERFACE I_B
METHOD I_X : INT END_METHOD
METHOD I_Y : INT END_METHOD
END_INTERFACE
INTERFACE I_X EXTENDS I_B
END_INTERFACE
INTERFACE I_Y EXTENDS I_X
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I_Y
VAR_OUTPUT n : INT; END_VAR
METHOD I_X : INT
  n := n + 1; I_X := 5;
END_METHOD
METHOD I_Y : INT
  I_Y := 7;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR A, B, C : INT; f : FB; i : I_Y; j : I_X; END_VAR
i := f; j := f;
i.I_X();
A := i.I_X() + j.I_X(); B := i.I_Y() + j.I_Y(); C := f.n;
END_PROGRAM
`,
        ints(["A", "B", "C"]),
        o,
      );
      expect(out).toBe("10 14 3");
    },
  );

  it("passes an integer to the ANY_REAL functions as an LREAL", () => {
    const out = run(
      `PROGRAM Main
VAR R : ARRAY[0..11] OF LREAL; i : INT := 16; d : DINT := 1; li : LINT; END_VAR
R[0] := SQRT(i); R[1] := LN(d); R[2] := LOG(i); R[3] := EXP(d);
R[4] := SIN(d); R[5] := COS(d); R[6] := TAN(d); R[7] := ASIN(d);
R[8] := ACOS(d); R[9] := ATAN(d); R[10] := ROUND(i); R[11] := SQRT(i + 9);
li := TRUNC(i);
END_PROGRAM
`,
      [
        ...Array.from({ length: 12 }, (_, k) => `(double)p.R[${k}]`),
        "(long long)p.LI",
      ],
    );
    const v = out.split(" ").map(Number);
    const want = [
      4,
      0,
      Math.log10(16),
      Math.E,
      Math.sin(1),
      Math.cos(1),
      Math.tan(1),
      Math.PI / 2,
      0,
      Math.PI / 4,
      16,
      5,
      16,
    ];
    want.forEach((w, k) => expect(v[k]).toBeCloseTo(w, 5));
  });

  it.each(BOTH)(
    "selects between a date or time and its long form (%s)",
    (m, o) => {
      const out = run(
        `PROGRAM Main
VAR R1, R2, R3, R4 : LINT; t : TIME := T#1ms; lt : LTIME := LTIME#2ms; r : LTIME;
  d : DATE := D#1970-01-02; ld : LDATE; td : TOD := TOD#00:00:01; ltd : LTOD := LTOD#00:00:02;
  rd : LDATE; rt : LTOD; END_VAR
r := SEL(TRUE, t, lt); R1 := LTIME_TO_LINT(r);
r := MUX(0, t, lt); R2 := LTIME_TO_LINT(r);
rd := SEL(FALSE, d, ld); R3 := LDATE_TO_LINT(rd);
rt := MUX(1, ltd, td); R4 := LTOD_TO_LINT(rt);
END_PROGRAM
`,
        ints(["R1", "R2", "R3", "R4"]),
        o,
      );
      expect(m).toBeDefined();
      expect(out).toBe("2000000 1000000 86400000000000 1000000000");
    },
  );

  it("stores an LTIME selection into a TIME converted, with the warning", () => {
    const out = run(
      `PROGRAM Main
VAR R1 : DINT; t : TIME := T#1ms; lt : LTIME := LTIME#2ms; END_VAR
t := SEL(TRUE, t, lt); R1 := TIME_TO_DINT(t);
END_PROGRAM
`,
      ints(["R1"]),
    );
    expect(out).toBe("2");
  });

  // Each `p^` form beside the same statement on plain variables: one result
  it.each(BOTH)(
    "binds `p^` to a VAR_IN_OUT as the plain variable is bound (%s)",
    (_m, o) => {
      const program = (b: Record<string, string>): string => `
TYPE S : STRUCT a : INT := 1; p : POINTER TO DINT; END_STRUCT; END_TYPE
FUNCTION F_IO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; F_IO := x;
END_FUNCTION
FUNCTION F_D : DINT
VAR_IN_OUT x : DINT; END_VAR
x := x * 2; F_D := x;
END_FUNCTION
FUNCTION F_R : LREAL
VAR_IN_OUT x : LREAL; END_VAR
x := x + 0.5; F_R := x;
END_FUNCTION
FUNCTION F_STR : INT
VAR_IN_OUT x : STRING(10); END_VAR
x := CONCAT(x, 'b'); F_STR := LEN(x);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT x : INT; END_VAR
x := x + 100;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FM
METHOD M : DINT
VAR_IN_OUT t : TIME; b : BOOL; END_VAR
t := t + T#1ms; b := NOT b; M := TIME_TO_DINT(t);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR R1, R2, R3, R4, R5, R7, R8, R9 : DINT; R6 : LREAL; v : INT := 5; d : DINT := 7; r : LREAL := 1.0;
  s : S; str : STRING(10) := 'a'; t : TIME := T#5ms; b : BOOL;
  pi : POINTER TO INT; ps : POINTER TO S; pr : POINTER TO LREAL; pstr : POINTER TO STRING(10);
  pt : POINTER TO TIME; pb : POINTER TO BOOL; fb : FB; fm : FM; END_VAR
pi := ADR(v); ps := ADR(s); s.p := ADR(d); pr := ADR(r); pstr := ADR(str); pt := ADR(t); pb := ADR(b);
R1 := F_IO(${b.v});
fb(x := ${b.v});
R2 := v;
R3 := F_D(${b.d1}) + F_D(${b.d2});
R4 := d;
R5 := F_STR(${b.str}) * 10 + LEN(str);
R6 := F_R(${b.r}) + r;
R7 := fm.M(${b.t}, ${b.b});
R8 := TIME_TO_DINT(t); R9 := BOOL_TO_DINT(b);
END_PROGRAM
`;
      const names = [
        ...ints(["R1", "R2", "R3", "R4", "R5"]),
        "(double)p.R6",
        ...ints(["R7", "R8", "R9"]),
      ];
      const pointers = run(
        program({
          v: "pi^",
          d1: "s.p^",
          d2: "ps^.p^",
          str: "pstr^",
          r: "pr^",
          t: "pt^",
          b: "pb^",
        }),
        names,
        o,
      );
      const plain = run(
        program({
          v: "v",
          d1: "d",
          d2: "d",
          str: "str",
          r: "r",
          t: "t",
          b: "b",
        }),
        names,
        o,
      );
      expect(pointers).toBe(plain);
      expect(pointers).toBe("6 106 42 28 22 3 6 6 1");
    },
  );

  it("counts an LTIME, LTOD or LDT FOR bound by its raw value by default", () => {
    const out = run(
      `PROGRAM Main
VAR R1, R2, R3 : DINT; l : LINT; i : INT; t : LTIME := LTIME#5ns; s : LTIME := LTIME#2ns;
  td : LTOD := LTOD#00:00:00; END_VAR
FOR l := 0 TO t DO R1 := R1 + 1; END_FOR;
FOR i := 0 TO 10 BY s DO R2 := R2 + 1; END_FOR;
FOR l := td TO 3 DO R3 := R3 + 1; END_FOR;
END_PROGRAM
`,
      ints(["R1", "R2", "R3"]),
    );
    expect(out).toBe("6 6 4");
  });

  it.each(BOTH)(
    "binds `p^` of an enumeration to a VAR_IN_OUT (%s)",
    (_m, o) => {
      const out = run(
        `TYPE E : (A, B, C); END_TYPE
FUNCTION F : INT
VAR_IN_OUT x : E; END_VAR
x := C; F := 1;
END_FUNCTION
PROGRAM Main
VAR R1, R2 : DINT; v : E; p : POINTER TO E; END_VAR
p := ADR(v);
R1 := F(p^); R2 := TO_DINT(v);
END_PROGRAM
`,
        ints(["R1", "R2"]),
        o,
      );
      expect(out).toBe("1 2");
    },
  );

  it.each(BOTH)(
    "renames a parameter named like a type its POU uses (%s)",
    (_m, o) => {
      const out = run(
        `TYPE P : STRUCT v : INT := 3; END_STRUCT; END_TYPE
FUNCTION F : INT
VAR_INPUT p : ARRAY[0..1] OF P; END_VAR
VAR q : P; END_VAR
F := p[0].v + q.v;
END_FUNCTION
FUNCTION G : P
VAR_INPUT p : INT; END_VAR
G.v := p;
END_FUNCTION
FUNCTION H : INT
VAR_IN_OUT p : ARRAY[0..1] OF P; END_VAR
VAR q : P; END_VAR
p[1].v := 9; H := q.v;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD M : INT
VAR_INPUT p : ARRAY[0..1] OF P; END_VAR
VAR q : P; END_VAR
M := p[1].v * q.v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR R1, R2, R3, R4 : DINT; a : ARRAY[0..1] OF P; fb : FB; r : P; END_VAR
R1 := F(a); r := G(p := 7); R2 := r.v; R3 := fb.M(p := a); R4 := H(a) + a[1].v;
END_PROGRAM
`,
        ints(["R1", "R2", "R3", "R4"]),
        o,
      );
      expect(out).toBe("6 7 9 12");
    },
  );
});
