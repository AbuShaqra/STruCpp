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
import { compile } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf-8",
  ),
) as DialectProfile;

type Options = NonNullable<Parameters<typeof compile>[1]>;
const DEFAULT: Options = {};
const IEC3: Options = { dialect: "iec-3" };
const TC3: Options = { dialect: TWINCAT };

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
      expect(run(source, names, DEFAULT)).toBe(
        "-2 -2 4294967291 4294967291 -2 1 4294967289 -5 -2 -2",
      );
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

  it("takes -U of a UDINT as a bound with signed_negation only", () => {
    const bounds = `${CONSTANTS}${main("x : ARRAY[-U..2] OF INT;", "")}`;
    expect(errorsOf(bounds, TC3)).toEqual([]);
    expect(errorsOf(bounds, DEFAULT)).toEqual([
      "The upper bound 2 of an ARRAY dimension is below its lower bound 4294967291",
    ]);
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
