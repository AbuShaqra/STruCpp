// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: enumerations and subranges as members, copies, addresses and initial
 * values, from the sources and from libraries. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features;

type Set3 = "default" | "iec-3" | "twincat";
const options = (set: Set3): { dialect?: string; features?: string[] } =>
  set === "default"
    ? {}
    : set === "iec-3"
      ? { dialect: "iec-3" }
      : { dialect: "iec-3", features: TWINCAT };

const library = (
  name: string,
  source: string,
  set: Set3,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
    dependencies,
    ...options(set),
  });
  expect(lib.errors).toEqual([]);
  return lib.archive;
};

const build = (
  source: string,
  set: Set3 = "default",
  libraries: StlibArchive[] = [],
): ReturnType<typeof compile> =>
  compile(source, {
    headerFileName: "generated.hpp",
    libraries,
    ...options(set),
  });

const errorsOf = (
  source: string,
  set: Set3 = "default",
  libraries: StlibArchive[] = [],
): string =>
  build(source, set, libraries)
    .errors.map((e) => e.message)
    .join("\n");

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enumvalues-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The value of Main's `r` after one scan, or the message of its fault. */
const run = (
  source: string,
  set: Set3 = "default",
  libraries: StlibArchive[] = [],
): string => {
  const result = build(source, set, libraries);
  expect(result.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `enum_values_${count++}`,
    mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  try { strucpp::Program_MAIN p; p.run(); std::cout << (long long)p.R.get(); }
  catch (const std::exception& e) { std::cout << "fault: " << e.what(); }
  return 0;
}
`,
  });
};

const BASE = `TYPE E : (Aa, Bb, Cc); END_TYPE
TYPE AE : E; END_TYPE
TYPE ST : STRUCT q : INT; k : E; END_STRUCT END_TYPE
FUNCTION FE : INT VAR_INPUT x : E; END_VAR FE := TO_INT(x); END_FUNCTION
FUNCTION_BLOCK B
VAR_INPUT mi : E; END_VAR
VAR_OUTPUT m : E := Bb; a : AE := Bb; s : ST; il : (Aut, Man); END_VAR
VAR ml : E; END_VAR
END_FUNCTION_BLOCK
`;
const derived = (body: string, members = ""): string => `
FUNCTION_BLOCK D EXTENDS B
VAR_OUTPUT r : INT; END_VAR
VAR ev : E; w : ARRAY[0..2] OF INT := [10, 20, 30]; END_VAR
${members}
${body}
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; r : INT; END_VAR d(); r := d.r; END_PROGRAM`;

describe("an enumeration inherited from a library block", () => {
  const RUNS: Array<[string, string, string, string]> = [
    ["assigned", "", "m := E#Cc; r := TO_INT(m);", "2"],
    ["input and VAR", "", "mi := Cc; ml := mi; r := TO_INT(ml);", "2"],
    ["read", "", "ev := m; r := TO_INT(ev);", "1"],
    ["of an alias", "", "a := Cc; ev := a; m := a; r := TO_INT(m);", "2"],
    ["in CASE", "", "CASE m OF Aa: r := 1; Bb: r := 2; END_CASE", "2"],
    ["as an argument", "", "r := FE(m);", "1"],
    ["as an index and integer", "", "m := 2; r := w[m] + m;", "32"],
    ["inline", "", "il := Man; r := TO_INT(il);", "1"],
    [
      "in a METHOD",
      "METHOD PUBLIC M1 : INT m := Cc; M1 := FE(m); END_METHOD",
      "r := M1();",
      "2",
    ],
    ["in an ACTION", "ACTION A1 m := Cc; r := FE(m); END_ACTION", "A1();", "2"],
  ];
  it.skipIf(!hasGpp).each(RUNS)("%s", (_name, members, body, value) => {
    const la = library("LA", BASE, "default");
    expect(run(derived(body, members), "default", [la])).toBe(value);
  });

  it.skipIf(!hasGpp)("through a second library's block", () => {
    const la = library("LA", BASE, "twincat");
    const lb = library(
      "LB",
      "FUNCTION_BLOCK C1 EXTENDS B VAR_OUTPUT c : INT; END_VAR m := Cc; c := FE(m); END_FUNCTION_BLOCK",
      "twincat",
      [la],
    );
    const source = `FUNCTION_BLOCK D EXTENDS C1 SUPER^(); m := Bb; c := c * 10 + FE(m); END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; r : INT; END_VAR d(); r := d.c; END_PROGRAM`;
    expect(run(source, "twincat", [la, lb])).toBe("21");
  });

  it.skipIf(!hasGpp)("beside a TYPE of its name in the sources", () => {
    const la = library("LA", BASE, "twincat");
    const source = `TYPE E : (Qq, Zz); END_TYPE
FUNCTION_BLOCK D EXTENDS B VAR_OUTPUT r : INT; END_VAR VAR e2 : E; END_VAR
m := Cc; e2 := Zz; r := TO_INT(m) * 10 + TO_INT(e2);
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; r : INT; END_VAR d(); r := d.r; END_PROGRAM`;
    expect(run(source, "twincat", [la])).toBe("21");
  });

  it.each(["default", "iec-3", "twincat"] as const)(
    "refuses another type, %s",
    (set) => {
      const la = library("LA", BASE, set);
      const errors = errorsOf(derived("m := 1.5; s := 4;"), set, [la]);
      expect(errors).toMatch(/Cannot assign (L?REAL|1\.5) to E/);
      expect(errors).toContain("Cannot assign INT to ST");
    },
  );
});

const POINTERS = `TYPE E : INT (Aa, Bb, Cc); END_TYPE
FUNCTION F : INT VAR_INPUT x : POINTER TO E; END_VAR F := TO_INT(x^); END_FUNCTION
PROGRAM Main
VAR p, q : POINTER TO E; n : INT := 1; d : LINT; w : ARRAY[0..2] OF E := [Aa, Cc, Bb]; r : INT; END_VAR
p := ADR(w[0]); q := ADR(w[2]);
`;

describe.skipIf(!hasGpp)("arithmetic on a POINTER TO an enumeration", () => {
  const RUNS: Array<[string, string]> = [
    ["p := p + 2; r := TO_INT(p^);", "2"],
    ["p := 2 + p; r := TO_INT(p^);", "2"],
    ["p := p + n * 2; r := TO_INT(p^);", "2"],
    ["p := p + SIZEOF(E); r := TO_INT(p^);", "2"],
    ["q := q - 2; r := TO_INT(q^);", "2"],
    ["r := F(p + 2);", "2"],
    ["d := q - p; r := LINT_TO_INT(d);", "4"],
    ["IF p + 4 = q THEN r := 3; END_IF", "3"],
  ];
  it.each(RUNS)("%s", (body, value) => {
    expect(run(`${POINTERS}${body}\nEND_PROGRAM`)).toBe(value);
  });

  it("also of a strict one, whose values still take none", () => {
    const strict = `{attribute 'strict'}\n${POINTERS}`;
    expect(
      run(`${strict}p := p + 2; r := TO_INT(p^);\nEND_PROGRAM`, "twincat"),
    ).toBe("2");
    expect(errorsOf(`${strict}r := p^ + 2;\nEND_PROGRAM`, "twincat")).toContain(
      "with {attribute 'strict'} an enumeration takes no arithmetic",
    );
  });
});

describe("a value reached through a variable of the enumeration", () => {
  const TYPES = `TYPE E : (Aa, Bb, Cc); END_TYPE
TYPE AE : E; END_TYPE
TYPE ST : STRUCT f : E; END_STRUCT END_TYPE
`;
  const main = (vars: string, body: string): string =>
    `PROGRAM Main VAR r : INT; ${vars} END_VAR ${body} END_PROGRAM`;
  const REFUSED: Array<[string, string]> = [
    ["x : E;", "x.Bb := Cc;"],
    ["x : E;", "r := TO_INT(x.Bb);"],
    ["x : AE;", "r := TO_INT(x.Bb);"],
    ["x : ST;", "r := TO_INT(x.f.Bb);"],
    ["x : ARRAY[0..1] OF E;", "x[0].Bb := Cc;"],
    ["x : E; p : POINTER TO E;", "p := ADR(x); r := TO_INT(p^.Bb);"],
    ["x : E; y : E := x.Bb;", ""],
  ];
  it.each(REFUSED)("%s %s", (vars, body) => {
    const message =
      "A variable of the enumeration 'E' has no member 'Bb': write E#";
    expect(errorsOf(TYPES + main(vars, body))).toContain(message);
    const la = library("LA", TYPES, "twincat");
    expect(errorsOf(main(vars, body), "twincat", [la])).toContain(message);
  });

  it("names no value for another member, nor the type of an inline one", () => {
    expect(errorsOf(TYPES + main("x : E;", "x.Zz := Cc;"))).toBe(
      "A variable of the enumeration 'E' has no member 'Zz'",
    );
    expect(errorsOf(main("x : (Q1, Q2);", "x := x.Q2;"))).toBe(
      "A variable of an enumeration has no member 'Q2': write Q2 for the value",
    );
    expect(
      errorsOf(`TYPE S : INT(1..5); END_TYPE\n${main("x : S;", "r := x.q;")}`),
    ).toBe("A value of type 'S' has no member 'q'");
  });

  it("refuses a store into a value beside a variable of the type's name", () => {
    expect(errorsOf(TYPES + main("e : E;", "e.Aa := Bb;"))).toBe(
      "'e.Aa' is an enumeration value and cannot be assigned",
    );
  });

  it.skipIf(!hasGpp)("reads that value", () => {
    expect(run(TYPES + main("e : E;", "e := E.Bb; r := TO_INT(E.Cc);"))).toBe(
      "2",
    );
  });
});

const RANGES = `TYPE S : INT(1..5); END_TYPE
TYPE AS : S; END_TYPE
TYPE ST : STRUCT s : S; q : INT; END_STRUCT END_TYPE
TYPE W : ARRAY[0..1] OF S; END_TYPE
VAR_GLOBAL CONSTANT K9 : INT := 9; K2 : INT := 2; END_VAR
FUNCTION FO : INT VAR_OUTPUT o : INT; END_VAR o := 40; FO := 1; END_FUNCTION
FUNCTION FIO : INT VAR_IN_OUT e : INT; END_VAR e := e + 50; FIO := 1; END_FUNCTION
FUNCTION F9 : INT F9 := 9; END_FUNCTION
FUNCTION FL : INT VAR_INPUT i : INT; END_VAR VAR s : S := i; END_VAR FL := s; END_FUNCTION
FUNCTION FS : INT VAR_INPUT i : INT; END_VAR VAR t : ST := (s := i); END_VAR FS := t.s; END_FUNCTION
FUNCTION FA : INT VAR_INPUT i : INT; END_VAR VAR w : W := [1, i]; END_VAR FA := w[1]; END_FUNCTION
FUNCTION_BLOCK B
VAR n : INT; END_VAR
VAR_OUTPUT c : INT; END_VAR
METHOD PUBLIC M : INT VAR_OUTPUT o : INT; END_VAR o := 40; END_METHOD
METHOD PUBLIC MIO : INT VAR_IN_OUT io : INT; END_VAR io := 40; END_METHOD
PROPERTY PUBLIC P : S SET n := P; END_SET END_PROPERTY
c := n;
END_FUNCTION_BLOCK
FUNCTION_BLOCK BI
METHOD PUBLIC MI : INT VAR_INST k : S := F9(); END_VAR MI := k; END_METHOD
END_FUNCTION_BLOCK
`;
const ranged = (vars: string, body: string): string =>
  `PROGRAM Main VAR r : INT; ${vars} END_VAR ${body} END_PROGRAM`;

describe("a store outside a subrange", () => {
  // VARs, body, the fault
  const FAULTS: Array<[string, string, string]> = [
    ["x : S;", "FO(o => x);", "40 outside 1..5 stored in X in MAIN"],
    ["x : AS;", "r := FO(o => x);", "40 outside 1..5 stored in X in MAIN"],
    ["t : ST;", "FO(o => t.s);", "40 outside 1..5 stored in T.S in MAIN"],
    ["x : S; f : B;", "f.M(o => x);", "40 outside 1..5 stored in X in MAIN"],
    ["x : S;", "FIO(e := x);", "51 outside 1..5 stored in X in MAIN"],
    ["x : S; f : B;", "f.MIO(io := x);", "40 outside 1..5 stored in X in MAIN"],
    ["x : S := F9();", "r := x;", "9 outside 1..5 stored in X in MAIN"],
    ["i : INT := 9; x : S := i;", ";", "9 outside 1..5 stored in X in MAIN"],
    ["", "r := FL(9);", "9 outside 1..5 stored in S in FL"],
    ["", "r := FS(9);", "9 outside 1..5 stored in T.S in FS"],
    ["", "r := FA(9);", "9 outside 1..5 stored in W in FA"],
    ["f : BI;", "r := f.MI();", "9 outside 1..5 stored in K in BI.MI"],
    ["f : B; i : INT := 12;", "f.P := i;", "12 outside 1..5 stored in P in B"],
  ];
  it.skipIf(!hasGpp).each(FAULTS)("%s %s", (vars, body, fault) => {
    const out = run(RANGES + ranged(vars, body));
    expect(out).toContain(`fault: Value ${fault}`);
    const la = library("LA", RANGES, "default");
    expect(run(ranged(vars, body), "default", [la])).toContain(
      `fault: Value ${fault}`,
    );
  });

  it.skipIf(!hasGpp)("does not fault inside it", () => {
    const source = ranged(
      "i : INT := 4; x : S := i; y : S := K2 * 2; f : B; t : ST := (s := i);",
      "f.P := i; f(); FIO(e := i); r := x + y + f.c + t.s + FL(3) + FA(2);",
    );
    expect(run(RANGES + source)).toBe("21");
  });

  // VARs, body, the message
  const REFUSED: Array<[string, string, string]> = [
    ["x : S := 9;", "", "The initial value 9 of 'x' is outside its subrange"],
    ["x : S := 3 + 4;", "", "The initial value 7 of 'x' is outside"],
    ["x : S := 40 / 2;", "", "The initial value 20 of 'x' is outside"],
    ["x : AS := K9;", "", "The initial value 9 of 'x' is outside"],
    ["t : ST := (s := 9);", "", "The initial value 9 of 't.s' is outside"],
    ["a : W := [2, 7];", "", "The initial value 7 of 'a' is outside"],
    [
      "a : ARRAY[0..1] OF ST := [(s := 2), (s := K9)];",
      "",
      "The initial value 9 of 'a.s' is outside",
    ],
    ["x : S;", "x := 9;", "The value 9 is outside the subrange 1..5 of 'x'"],
    ["x : S;", "x := K9;", "The value 9 is outside the subrange 1..5 of 'x'"],
    ["t : ST;", "t.s := 0;", "The value 0 is outside the subrange 1..5 of"],
    ["f : B;", "f.P := 12;", "The value 12 is outside the subrange 1..5 of"],
  ];
  it.each(REFUSED)("refuses the constant: %s %s", (vars, body, message) => {
    for (const set of ["default", "twincat"] as const) {
      const quiet = (text: string): string => text.toLowerCase();
      const own = errorsOf(RANGES + ranged(vars, body), set);
      expect(quiet(own)).toContain(quiet(message));
      const la = library("LA", RANGES, set);
      expect(quiet(errorsOf(ranged(vars, body), set, [la]))).toContain(
        quiet(message),
      );
    }
  });

  it("refuses an ARRAY OF INT output or in/out bound to an ARRAY OF a subrange", () => {
    const arrays = `TYPE SA : INT(1..5); END_TYPE
FUNCTION FOA : INT VAR_OUTPUT o : ARRAY[0..1] OF INT; END_VAR o[1] := 40; FOA := 1; END_FUNCTION
FUNCTION FIA : INT VAR_IN_OUT o : ARRAY[0..1] OF INT; END_VAR o[1] := 40; FIA := 1; END_FUNCTION
FUNCTION FIS : INT VAR_IN_OUT o : ARRAY[0..1] OF SA; END_VAR FIS := o[1]; END_FUNCTION
`;
    const la = library("LA", arrays, "default");
    for (const [element, call, message] of [
      [
        "SA",
        "FOA(o => w)",
        "OF INT cannot be bound to a variable of type ARRAY[0..1] OF SA",
      ],
      [
        "SA",
        "FIA(o := w)",
        "OF INT cannot be bound to a variable of type ARRAY[0..1] OF SA",
      ],
      [
        "INT",
        "FIS(o := w)",
        "OF SA cannot be bound to a variable of type ARRAY[0..1] OF INT",
      ],
    ] as const) {
      const source = ranged(`w : ARRAY[0..1] OF ${element};`, `r := ${call};`);
      expect(errorsOf(arrays + source)).toContain(message);
      expect(errorsOf(source, "default", [la])).toContain(message);
    }
  });

  it("refuses it under iec-3, and one of an expression-bounded subrange", () => {
    const source = `TYPE XR : INT(1 + 1..2 * 5); END_TYPE\n`;
    expect(errorsOf(source + ranged("x : XR := 11;", ""), "iec-3")).toBe(
      "The initial value 11 of 'x' is outside its subrange 2..10",
    );
    expect(errorsOf(source + ranged("x : XR;", "x := 1;"), "iec-3")).toBe(
      "The value 1 is outside the subrange 2..10 of 'x'",
    );
  });

  it.skipIf(!hasGpp)("reads a constant a variable of its name hides", () => {
    const vars = "K9 : INT := 3; x : S := K9;";
    expect(run(RANGES + ranged(vars, "r := x;"))).toBe("3");
  });
});

const HIDDEN = `TYPE E : (A, B, C); END_TYPE
TYPE S : INT(1..5); END_TYPE
TYPE ST : STRUCT k : E; END_STRUCT END_TYPE
FUNCTION F : E F := B; END_FUNCTION
FUNCTION FI : INT VAR_INPUT x : E; END_VAR FI := TO_INT(x); END_FUNCTION
FUNCTION G : INT G := 7; END_FUNCTION
FUNCTION_BLOCK FB VAR_OUTPUT m : E := B; END_VAR END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("a variable named as a library's declaration", () => {
  // Name, sources before the program, VARs, body, r
  const RUNS: Array<[string, string, string, string, string]> = [
    [
      "an INT",
      "",
      "e : INT := 1; x : LA.E := LA.E.B;",
      "r := SEL(x = LA.E.B, 0, 5) + e;",
      "6",
    ],
    [
      "LA.E#B",
      "",
      "e : INT; x : LA.E := LA.E#B;",
      "r := SEL(x = LA.E#B, 0, 5);",
      "5",
    ],
    [
      "of the type itself",
      "",
      "e : E := E.B;",
      "r := SEL(e = LA.E.B, 0, 5);",
      "5",
    ],
    [
      "a FUNCTION's result",
      "",
      "e : INT; x : LA.E;",
      "x := LA.F(); r := SEL(x = LA.E.B, 0, 5) + FI(LA.E.C);",
      "7",
    ],
    [
      "blocks and STRUCTs",
      "",
      "e : INT; f1 : FB; q : LA.ST;",
      "f1(); q.k := LA.E.B; r := SEL(f1.m = q.k, 0, 5);",
      "5",
    ],
    [
      "in another POU",
      "FUNCTION H : E VAR e : INT; END_VAR e := 1; H := LA.E.C; END_FUNCTION",
      "x : E;",
      "x := H(); r := TO_INT(x);",
      "2",
    ],
    [
      "types of the sources",
      "TYPE MS : STRUCT f : E := E.C; END_STRUCT END_TYPE\nTYPE AE : E; END_TYPE",
      "e : INT; q : MS; a1 : AE := LA.E.B;",
      "r := TO_INT(q.f) * 10 + TO_INT(a1);",
      "21",
    ],
    [
      "a STRUCT's own member B",
      "TYPE SX : STRUCT B : INT; END_STRUCT END_TYPE",
      "e : SX;",
      "e.B := 4; r := e.B + TO_INT(LA.E.B);",
      "5",
    ],
    [
      "a FUNCTION also called bare",
      "FUNCTION K : INT K := G(); END_FUNCTION",
      "g : INT := 3;",
      "r := LA.G() * 10 + K() + g;",
      "80",
    ],
    ["a subrange", "", "s : LA.S := 3; x : LA.S;", "x := 4; r := s + x;", "7"],
  ];
  it.each(RUNS)("%s", (_name, before, vars, body, value) => {
    const la = library("LA", HIDDEN, "twincat");
    const source = `${before}\nPROGRAM Main VAR r : INT; ${vars} END_VAR ${body} END_PROGRAM`;
    expect(run(source, "twincat", [la])).toBe(value);
  });
});
