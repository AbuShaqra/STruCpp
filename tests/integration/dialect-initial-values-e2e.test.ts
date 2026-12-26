// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the dialect features and the access rules in the places a body's checks
 * do not visit: elements of initializers, TYPE defaults, constant expressions,
 * globals and test files. g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf-8",
  ),
) as DialectProfile;

type Options = NonNullable<Parameters<typeof compile>[1]>;
const DEFAULT: Options = {};
const IEC3: Options = { dialect: "iec-3" };
const TC3: Options = { dialectIO: nodeDialectIO, dialect: TWINCAT };

const build = (source: string, options: Options) =>
  compile(source, { headerFileName: "generated.hpp", ...options });
const errorsOf = (source: string, options: Options = DEFAULT): string[] =>
  build(source, options).errors.map((e) => e.message);

let tempDir = "";
let pchPath = "";
let count = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-dialect-init-"));
  pchPath = createPCH(tempDir);
}, 120_000);
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The values of the variables `names` of PROGRAM Main after one cycle. */
const run = (source: string, names: string, options: Options): string => {
  const result = build(source, options);
  expect(result.errors).toEqual([]);
  const shown = names
    .split(" ")
    .map((n) => `(long long)p.${n.toUpperCase()}.get()`)
    .join(` << " " << `);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `dialect_init_${count++}`,
    mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  try { p.run(); } catch (const std::exception& e) { std::cout << e.what(); return 0; }
  std::cout << ${shown};
}
`,
  });
};

const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

describe.skipIf(!hasGpp)("vendor operators and TRUNC in an element", () => {
  it("cuts TRUNC to DINT with trunc_dint only", () => {
    const source = `TYPE S : STRUCT a : LINT; END_STRUCT;
U : STRUCT a : LINT := TRUNC(LREAL#3.0E10); END_STRUCT;
A : ARRAY[0..1] OF LINT := [TRUNC(LREAL#3.0E10), 1]; END_TYPE
FUNCTION_BLOCK FB VAR_INPUT a : LINT; END_VAR END_FUNCTION_BLOCK
${main(
  "l : LREAL := 3.0E10; x : ARRAY[0..1] OF LINT := [TRUNC(l), 2]; s : S := (a := TRUNC(l)); u : U; d : A; f : FB := (a := TRUNC(l)); r1, r2, r3, r4, r5 : LINT;",
  "r1 := x[0]; r2 := s.a; r3 := u.a; r4 := f.a; r5 := d[0];",
)}`;
    expect(run(source, "r1 r2 r3 r4 r5", TC3)).toBe(
      Array(5).fill("2147483647").join(" "),
    );
    expect(run(source, "r1 r2 r3 r4 r5", DEFAULT)).toBe(
      Array(5).fill("30000000000").join(" "),
    );
  }, 60_000);

  it("takes XSIZEOF and __ISVALIDREF in an element, a TYPE default and an argument's list", () => {
    const source = `TYPE ST : STRUCT f : UDINT; END_STRUCT; T : UDINT := XSIZEOF(INT); SB : STRUCT f : BOOL := TRUE; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB VAR_INPUT i : UDINT; END_VAR END_FUNCTION_BLOCK
FUNCTION G : UDINT VAR_INPUT a : ARRAY[0..1] OF UDINT; END_VAR
G := a[0];
END_FUNCTION
${main(
  "x : INT; a : ARRAY[0..1] OF UDINT := [1, XSIZEOF(x)]; s : ST := (f := XSIZEOF(x)); f : FB := (i := XSIZEOF(x)); u : T; g1, r : UDINT; q : REFERENCE TO INT; b : ARRAY[0..1] OF BOOL := [TRUE, __ISVALIDREF(q)]; t : SB := (f := __ISVALIDREF(q)); r1, r2 : BOOL;",
  "r := a[1] * 1000 + s.f * 100 + f.i * 10 + u; g1 := G([XSIZEOF(x), 1]); r1 := b[1]; r2 := t.f;",
)}`;
    expect(run(source, "r g1 r1 r2", TC3)).toBe("2222 2 0 0");
  }, 60_000);

  it("reads an inherited field, not the global it hides, in a STRUCT default", () => {
    const source = `TYPE Rec : STRUCT q : LINT := 4; END_STRUCT; END_TYPE
VAR_GLOBAL CFG : INT := 1; END_VAR
TYPE Base : STRUCT CFG : Rec; END_STRUCT; END_TYPE
TYPE Der EXTENDS Base : STRUCT a : LINT := CFG.q + 1; END_STRUCT; END_TYPE
${main("s : Der; r : LINT;", "r := s.a;")}`;
    expect(run(source, "r", TC3)).toBe("5");
  }, 60_000);
});

const BLOCK = `FUNCTION F1 : INT VAR_INPUT a : INT; END_VAR
F1 := a;
END_FUNCTION
FUNCTION G2 : INT VAR_INPUT a : ARRAY[0..1] OF INT; END_VAR
G2 := a[0];
END_FUNCTION
FUNCTION_BLOCK FA
VAR_INPUT inp : INT; END_VAR
VAR_OUTPUT o : INT := 7; str : STRING; END_VAR
VAR_IN_OUT io : INT; END_VAR
VAR PRIVATE v : INT := 4; END_VAR
VAR w : INT := 5; END_VAR
METHOD PUBLIC M
VAR_OUTPUT q : INT; END_VAR
q := 6;
END_METHOD
METHOD PRIVATE PM : INT
PM := 6;
END_METHOD
END_FUNCTION_BLOCK
TYPE ST : STRUCT m : INT; END_STRUCT; END_TYPE
`;
const PLACES: Array<[string, (value: string) => string]> = [
  ["a plain initial value", (v) => main(`f : FA; x : INT := ${v};`, "")],
  [
    "an array initializer",
    (v) => main(`f : FA; x : ARRAY[0..1] OF INT := [${v}, 1];`, ""),
  ],
  [
    "a structure initializer",
    (v) => main(`f : FA; x : ST := (m := ${v});`, ""),
  ],
  [
    "a list as an argument",
    (v) => main("f : FA; x : INT;", `x := G2([${v}, 1]);`),
  ],
];

describe.each(PLACES)("access and call checks in %s", (_place, program) => {
  it.each([
    ["f.v", "'v' is a PRIVATE variable of FUNCTION_BLOCK 'FA'"],
    ["f.PM()", "Cannot call PRIVATE method 'PM' of 'FA' from outside 'FA'."],
    ["f.nope", "Function block 'FA' has no member 'nope'"],
    ["f.str", "Cannot assign STRING to INT"],
    ["F1('x')", "Cannot assign STRING to INT"],
    ["F1(1, 2)", "F1"],
    ["f.io", "'io' is a VAR_IN_OUT of FUNCTION_BLOCK 'FA'"],
  ])("refuses %s in every set", (value, message) => {
    for (const options of [DEFAULT, IEC3, TC3]) {
      expect(errorsOf(BLOCK + program(value), options)).toEqual([
        expect.stringContaining(message),
      ]);
    }
  });

  it.each([
    ["f.w", "'w' is an internal variable of FUNCTION_BLOCK 'FA'"],
    ["f.inp", "'inp' is a VAR_INPUT of FUNCTION_BLOCK 'FA'"],
    ["f.M()", "METHOD 'M' returns no value"],
  ])("refuses %s under iec-3 only", (value, message) => {
    expect(errorsOf(BLOCK + program(value), IEC3)).toEqual([
      expect.stringContaining(message),
    ]);
    expect(errorsOf(BLOCK + program(value), DEFAULT)).toEqual([]);
    expect(errorsOf(BLOCK + program(value), TC3)).toEqual([]);
  });

  it("takes an output and a call", () => {
    for (const options of [DEFAULT, IEC3, TC3]) {
      expect(errorsOf(BLOCK + program("f.o"), options)).toEqual([]);
      expect(errorsOf(BLOCK + program("F1(3)"), options)).toEqual([]);
    }
  });
});

describe("access checks of a global block and of the block itself", () => {
  it("refuses PRIVATE members of a global block in a global's value", () => {
    const globals = (decl: string) =>
      `${BLOCK}VAR_GLOBAL g : FA; ${decl} END_VAR\n${main("", "")}`;
    expect(errorsOf(globals("x : ARRAY[0..1] OF INT := [g.v, 1];"))).toEqual([
      expect.stringContaining("'v' is a PRIVATE variable"),
    ]);
    expect(errorsOf(globals("x : INT := g.PM();"))).toEqual([
      expect.stringContaining("Cannot call PRIVATE method 'PM'"),
    ]);
  });

  it("refuses a METHOD call in a STRUCT field's default", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK FM
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL g : FM; END_VAR
TYPE D : STRUCT k : INT := g.M(); END_STRUCT; END_TYPE
${main("s : D;", "")}`),
    ).toEqual([expect.stringContaining("is a METHOD call")]);
  });

  it.skipIf(!hasGpp)(
    "takes its own and its base's internals in an element",
    () => {
      const source = `FUNCTION_BLOCK FB0
VAR PROTECTED v : INT := 4; END_VAR
METHOD PROTECTED PM : INT
PM := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA EXTENDS FB0
VAR PRIVATE k : INT := 2; END_VAR
VAR w : ARRAY[0..2] OF INT := [v, SUPER^.PM(), THIS^.k]; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := w[0] * 100 + w[1] * 10 + w[2];
END_FUNCTION_BLOCK
${main("f : FA; r : INT;", "f(); r := f.o;")}`;
      expect(run(source, "r", DEFAULT)).toBe("452");
    },
    60_000,
  );
});

describe("- and NOT of a typed constant", () => {
  const CONSTANTS = `VAR_GLOBAL CONSTANT K : INT := 1; S : SINT := 1; U : UDINT := 5; L : DINT := -U; N : INT := NOT K; END_VAR
TYPE E : DINT (A1 := NOT K, B1); F : LINT (A2 := -U, B2); G : INT (A3 := NOT K); H : LINT (A4 := NOT G#A3, B4 := -UDINT#7); END_TYPE
`;
  const source = `${CONSTANTS}${main(
    "x : ARRAY[L..2] OF INT; y : ARRAY[N..2] OF INT; z : INT(NOT K..5); n1, n2, n3, n4, n5, n6, n7, n8 : LINT; b1, b2 : LINT;",
    "n1 := E#A1; n2 := F#A2; n3 := G#A3; n4 := H#A4; n5 := H#B4; n6 := LOWER_BOUND(x, 1); n7 := LOWER_BOUND(y, 1); n8 := z; b1 := NOT K; b2 := -U;",
  )}`;
  const names = "b1 n1 b2 n2 n3 n4 n5 n6 n7 n8";

  it.skipIf(!hasGpp)(
    "folds as a statement computes, and wraps in the type it is stored in",
    () => {
      expect(run(source, names, TC3)).toBe(
        "65534 65534 -5 -5 -2 1 -7 -5 -2 -2",
      );
      expect(run(source, names, DEFAULT)).toBe("-2 -2 -5 -5 -2 1 -7 -5 -2 -2");
    },
    60_000,
  );

  it.skipIf(!hasGpp)(
    "gives NOT of a SINT 1 the bound, length and range 254 with unsigned_not",
    () => {
      const sizes = `${CONSTANTS}${main(
        "x : ARRAY[0..NOT S] OF INT; t : STRING(NOT S); d : DINT(0..NOT S) := 200; r1, r2, r3 : LINT;",
        "r1 := UPPER_BOUND(x, 1); r2 := SIZEOF(t); r3 := d;",
      )}`;
      expect(run(sizes, "r1 r2 r3", TC3)).toBe("254 255 200");
    },
    60_000,
  );

  it("takes -U of a UDINT as a bound by value", () => {
    const bounds = `${CONSTANTS}${main("x : ARRAY[-U..2] OF INT;", "")}`;
    expect(errorsOf(bounds, TC3)).toEqual([]);
    expect(errorsOf(bounds, DEFAULT)).toEqual([]);
    // 64 bits stay unsigned, as in a statement
    expect(errorsOf(bounds.replace("U : UDINT", "U : ULINT"), DEFAULT)).toEqual(
      [expect.stringContaining("bound 18446744073709551611 is not supported")],
    );
  });

  it("keeps - of an untyped or signed constant", () => {
    const bounds = `PROGRAM Main
VAR CONSTANT I : INT := 5; T : USINT := 3; END_VAR
VAR a : ARRAY[-I..-T] OF INT; b : ARRAY[-7..-1] OF INT; END_VAR
END_PROGRAM
`;
    for (const options of [DEFAULT, IEC3, TC3]) {
      expect(errorsOf(bounds, options)).toEqual([]);
    }
  });
});

const PROPERTY = (type: string): string => `FUNCTION_BLOCK FA
VAR v : LWORD := 5; END_VAR
PROPERTY P : ${type}
GET
P := NULL;
END_GET
END_PROPERTY
PROPERTY Q : LWORD
GET
Q := v;
END_GET
SET
v := Q;
END_SET
END_PROPERTY
METHOD PUBLIC M
Q := NULL;
END_METHOD
END_FUNCTION_BLOCK
`;

describe("NULL stored in a PROPERTY's value", () => {
  it.skipIf(!hasGpp)(
    "is 0 with null_as_number, in the getter and through the setter",
    () => {
      const source = `${PROPERTY("LWORD")}${main("f : FA; a, b, c : LWORD := 7;", "a := f.P; b := f.Q; f.M(); c := f.Q;")}`;
      expect(run(source, "a b c", TC3)).toBe("0 5 0");
    },
    60_000,
  );

  it("is refused without the feature and in a type that holds no address", () => {
    const refusals = (type: string, options: Options) =>
      errorsOf(PROPERTY(type) + main("f : FA;", ""), options);
    expect(refusals("LWORD", DEFAULT)).toEqual([
      "Cannot assign NULL to LWORD",
      "Cannot assign NULL to LWORD",
    ]);
    expect(refusals("INT", TC3)).toEqual(["Cannot assign NULL to INT"]);
    expect(refusals("POINTER TO INT", TC3)).toEqual([]);
  });
});

const INTERFACE = `INTERFACE IA
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS IA
METHOD PUBLIC M : INT
M := 4;
END_METHOD
END_FUNCTION_BLOCK
`;

describe("0 beside an interface in SEL and MUX", () => {
  const source = `${INTERFACE}${main(
    "f : FA; i, j : IA; k : IA := SEL(TRUE, i, 0); r1, r2, r3, r4 : BOOL; r5 : INT;",
    "j := f; i := SEL(TRUE, j, 0); r1 := i = NULL; i := MUX(1, j, 0); r2 := i = NULL; i := SEL(FALSE, SEL(TRUE, 0, j), 0); r3 := i <> NULL; r4 := k = NULL; r5 := i.M();",
  )}`;

  it.skipIf(!hasGpp)(
    "is NULL with interface_zero",
    () => {
      expect(run(source, "r1 r2 r3 r4 r5", TC3)).toBe("1 1 1 1 4");
    },
    60_000,
  );

  it("needs the feature, and no other number stands beside an interface", () => {
    for (const options of [DEFAULT, IEC3]) {
      const errors = errorsOf(source, options);
      expect(errors).toHaveLength(5);
      for (const message of errors) {
        expect(message).toContain(
          "Assigning 0 to interface IA needs the feature interface_zero",
        );
      }
    }
    expect(
      errorsOf(INTERFACE + main("i : IA;", "i := SEL(TRUE, i, 1);"), TC3),
    ).toEqual(["'SEL' mixes IA and INT; a selection takes one type"]);
  });
});

describe("= of two STRUCTs", () => {
  const TYPES = `TYPE SA : STRUCT a : INT; z : STRING := '[&](x) {'; END_STRUCT; SB EXTENDS SA : STRUCT c : INT; END_STRUCT; W : STRUCT s : SA; f : BOOL; END_STRUCT; END_TYPE
`;

  it("refuses a STRUCT and one that extends it, on either side", () => {
    for (const compared of ["t = s", "s <> t"]) {
      expect(
        errorsOf(
          TYPES + main("s : SA; t : SB; r : BOOL;", `r := ${compared};`),
          TC3,
        ),
      ).toEqual([expect.stringContaining("they are different STRUCT types")]);
    }
  });

  it.skipIf(!hasGpp)(
    "builds in the initial value of a global",
    () => {
      const source = `${TYPES}VAR_GLOBAL CONSTANT s, t : SA := (a := 3); b : BOOL := s = t; END_VAR
VAR_GLOBAL u : SA; c : ARRAY[0..1] OF BOOL := [s <> u, s = u]; w : W := (f := s = t); e : INT := SEL(s = t, 4, 5); x : STRING := '[&](x) {'; END_VAR
CONFIGURATION C
VAR_GLOBAL g, h : W; d : BOOL := g = h; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P1 WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL d : BOOL; END_VAR
VAR r1, r2, r3, r4, r5, r7 : BOOL; r6 : INT; END_VAR
r1 := b; r2 := c[0]; r3 := c[1]; r4 := w.f; r5 := d; r6 := e; r7 := x = s.z;
END_PROGRAM
`;
      expect(run(source, "r1 r2 r3 r4 r5 r6 r7", TC3)).toBe("1 1 0 1 1 5 1");
    },
    60_000,
  );
});

describe("features in the globals of a CONFIGURATION and a RESOURCE", () => {
  const program = (
    globals: string,
    resource: string,
  ): string => `CONFIGURATION C
VAR_GLOBAL ${globals} END_VAR
RESOURCE R ON PLC
VAR_GLOBAL ${resource} END_VAR
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P1 WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION
${main("", "")}`;

  it.each([
    ["a : XINT;", "XINT needs the feature platform_types"],
    ["a : ARRAY[0..1] OF PVOID;", "PVOID needs the feature platform_types"],
    [
      "a : UDINT := XSIZEOF(INT);",
      "XSIZEOF needs the feature vendor_operators",
    ],
    [
      "a : STRING := __POUNAME();",
      "__POUNAME needs the feature vendor_operators",
    ],
  ])("asks for the feature of %s", (decl, message) => {
    for (const source of [
      program(decl, "z : INT;"),
      program("z : INT;", decl),
    ]) {
      expect(errorsOf(source, IEC3)).toEqual([
        expect.stringContaining(message),
      ]);
      expect(errorsOf(source, TC3)).toEqual([]);
    }
  });
});

describe.skipIf(!hasGpp)("inline subranges in a test file", () => {
  it("start at their lower bound", () => {
    const { stdout } = runE2ETestPipeline({
      sourceST: `VAR_GLOBAL CONSTANT K : INT := 2; END_VAR
${main("a : INT;", "")}`,
      testST: `SETUP
VAR sa : INT(K..4); sb : ARRAY[0..1] OF INT(2..4); END_VAR
END_SETUP
TEST 'variables'
VAR a, b : INT(1..4); c : DINT(-3..5); d : INT(0..4); e : INT(1..4) := 3; END_VAR
ASSERT_EQ(a, 1); ASSERT_EQ(b, 1); ASSERT_EQ(c, -3); ASSERT_EQ(d, 0); ASSERT_EQ(e, 3);
ASSERT_EQ(sa, 2); ASSERT_EQ(sb[1], 2);
END_TEST
TEST 'elements'
VAR a : ARRAY[0..1] OF INT(5..9); b : ARRAY[0..1] OF ARRAY[0..1] OF INT(5..9); c : ARRAY[0..1] OF INT(5..9) := [6]; END_VAR
ASSERT_EQ(a[1], 5); ASSERT_EQ(b[1][1], 5); ASSERT_EQ(c[0], 6); ASSERT_EQ(c[1], 5);
END_TEST
`,
      compileOptions: { dialectIO: nodeDialectIO, dialect: TWINCAT },
      passSourceAst: true,
      testFeatures: ["+inline_subranges"],
    });
    expect(stdout).toContain("2 tests, 2 passed, 0 failed");
  }, 60_000);
});
