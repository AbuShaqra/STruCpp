// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Operands of standard functions and CASE selectors: a label outside the type a selector is computed in, and
 * computed, aliased or constant arguments of the functions that take one type.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const TWINCAT: Options = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};
const IEC3: Options = { dialect: "iec-3" };
const SETS: ReadonlyArray<readonly [string, Options]> = [
  ["default", {}],
  ["TwinCAT", TWINCAT],
  ["iec-3", IEC3],
];

const check = (source: string, options: Options = {}, library?: string) => {
  const libraries = [];
  if (library !== undefined) {
    const lib = compileStlib([{ source: library, fileName: "l.st" }], {
      name: "L",
      version: "1.0.0",
      namespace: "lns",
      ...options,
    });
    expect(lib.errors.map((e) => e.message)).toEqual([]);
    libraries.push(lib.archive);
  }
  const r = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
    ...(libraries.length > 0 ? { libraries } : {}),
  });
  return {
    ...r,
    messages: r.errors.map((e) => e.message),
    warned: r.warnings.map((w) => w.message),
  };
};

/** `[statement storing into r, expected value]`: `r` is copied to a variable of its own after each. */
type Case = readonly [statement: string, expected: string];

describe.skipIf(!hasGpp)("operands of functions and selectors (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-fo-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** Runs `cases` in one program whose result variable has the type `type`; the values as text. */
  const run = (
    type: string,
    variables: string,
    cases: ReadonlyArray<Case>,
    options: Options = {},
    {
      types = "",
      library,
      precision = 10,
    }: { types?: string; library?: string; precision?: number } = {},
  ): void => {
    const names = cases.map((_, i) => `R${i}`);
    const r = check(
      `${types}
PROGRAM Main
VAR r : ${type}; ${names.map((n) => `${n} : ${type};`).join(" ")}
${variables} END_VAR
${cases.map(([statement], i) => `${statement} R${i} := r;`).join("\n")}
END_PROGRAM
`,
      options,
      library,
    );
    expect(r.messages).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `fo_${count++}`,
      mainCode: `#include <iostream>
#include <iomanip>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  ${names.map((n) => `std::cout << std::setprecision(${precision}) << +p.${n}.get() << "\\n";`).join("\n  ")}
}
`,
    });
    expect(
      out
        .trim()
        .split("\n")
        .map((value, i) => `${cases[i]![0]} -> ${value}`),
    ).toEqual(cases.map(([s, e]) => `${s} -> ${e}`));
  };

  const VARS = `ud : UDINT; ud7 : UDINT := 7; big : UDINT := 4294967295; u : UINT; one : UINT := 1; us : USINT;
ul : ULINT := 18446744073709551615; d : DINT := -1; s : SINT := -100; w : BYTE := 200; dw : DWORD := 16#FFFFFFFF;`;
  const label = (selector: string, labels: string, matches: boolean): Case => [
    `CASE ${selector} OF ${labels}: r := 1; ELSE r := 2; END_CASE;`,
    matches ? "1" : "2",
  ];

  it.each(SETS)(
    "a CASE label outside the selector's computed type never matches (%s)",
    (_, options) => {
      run(
        "INT",
        VARS,
        [
          label("ud + u", "4294967296", false),
          label("ud * u", "-4294967296", false),
          label("MUX(0, u, 7) * ud", "4294967296", false),
          label("ud", "4294967296", false),
          label("MAX(u, 3)", "4294967299", false),
          label("us + us", "4294967296", false),
          label("dw AND 16#0", "4294967296", false),
          label("d + 2", "4294967297", false),
          label("ud7 + u", "4294967296..4294967306", false),
          label("ud7 + u", "4294967303, 8..4294967303", false),
          label("ud7", "5..5000000000", true),
          label("w + 100", "0..44", false),
          label("w + 100", "256..300", true),
          label("us + 5", "261..270", false),
          // Values the selector does take
          label("us - 1", "-1", true),
          label("w + 100", "300", true),
          label("ud + 5000000001", "5000000001", true),
          label("ud + 4294967295", "4294967295", true),
          label("ul - 1", "18446744073709551614", true),
          label("d", "16#FFFFFFFF", true),
          label("dw", "16#FFFFFFFF", true),
          label("d * 1", "-1..0", true),
        ],
        options,
      );
    },
    60_000,
  );

  it.each([
    ["default", {}, false],
    ["iec-3", IEC3, false],
    // TwinCAT compares a constant of the selector's width bit by bit
    ["TwinCAT", TWINCAT, true],
  ] as ReadonlyArray<readonly [string, Options, boolean]>)(
    "a negative CASE label of an unsigned selector (%s)",
    (_, options, matches) => {
      run(
        "INT",
        VARS,
        [
          label("ud - 1", "-1", matches),
          label("big", "-1", matches),
          label("ul + 0", "-1", matches),
          label("big + u", "-5..10", matches),
          label("ud7 + u", "-5..10", true),
        ],
        options,
      );
    },
    60_000,
  );

  it("drops the label in a CASE lowered to comparisons, and beside a library's types", () => {
    run(
      "INT",
      VARS,
      [
        label("ud7 + 0", "-5..2, 4294967303", false),
        [
          "CASE ud7 + 0 OF -5..2: r := 3; 4294967303: r := 4; K: r := 1; -1..1: r := 5; ELSE r := 2; END_CASE;",
          "1",
        ],
        [
          "CASE ud7 + 0 OF 9..4000000000: r := 3; 4294967303: r := 4; 4294967296..4294967309: r := 5; ELSE r := 2; END_CASE;",
          "2",
        ],
      ],
      {},
      { types: "VAR_GLOBAL CONSTANT K : UDINT := 7; END_VAR" },
    );
    run(
      "INT",
      "a : AU; b : SU;",
      [
        label("a", "4294967296", false),
        label("b", "4294967296", false),
        label("b + a", "4294967296", false),
      ],
      {},
      {
        library:
          "TYPE AU : UDINT; END_TYPE\nTYPE SU : UDINT(0..4000000000); END_TYPE",
      },
    );
  }, 60_000);

  it.each(SETS)(
    "REAL_TO_x and LREAL_TO_x of an integer convert the REAL of it (%s)",
    (_, options) => {
      run(
        "LINT",
        "i : INT := -5; k : INT := 300; ls : AL := -5; sub : SL := -3; big : DINT := 16777217; t : TIME; g : USINT := REAL_TO_USINT(300);",
        [
          ["r := REAL_TO_USINT(i);", "0"],
          ["r := REAL_TO_USINT(k);", "255"],
          ["r := REAL_TO_USINT(k + 1);", "255"],
          ["r := REAL_TO_UDINT(i);", "0"],
          ["r := LREAL_TO_SINT(k);", "127"],
          ["r := LREAL_TO_USINT(300);", "255"],
          ["r := REAL_TO_USINT(F(k));", "255"],
          ["r := REAL_TO_USINT(ls) + REAL_TO_USINT(sub);", "0"],
          ["r := g;", "255"],
          ["r := REAL_TO_INT(i);", "-5"],
          // A REAL has 24 bits, an LREAL 53
          ["r := REAL_TO_DINT(big);", "16777216"],
          ["r := LREAL_TO_DINT(big);", "16777217"],
          ["t := REAL_TO_TIME(5); r := TIME_TO_DINT(t);", "5"],
          // From an integer type the value still wraps
          ["r := INT_TO_USINT(k);", "44"],
        ],
        options,
        {
          types:
            "FUNCTION F : INT VAR_INPUT a : INT; END_VAR F := a; END_FUNCTION",
          library: "TYPE AL : INT; END_TYPE\nTYPE SL : INT(-10..10); END_TYPE",
        },
      );
    },
    60_000,
  );

  /** Expressions of one type with their values, x = 4: each is held in another C++ type. */
  const forms = (
    type: string,
    one: string,
  ): ReadonlyArray<[string, number]> => [
    ["x", 4],
    [`x + ${one}`, 5],
    ["-x", -4],
    [`SEL(b, ${one}, x)`, 4],
    [`${type}#7 + ${one}`, 8],
    [`x / ${one}`, 4],
    [`TO_${type}(k)`, 6],
    [`F${type}(x)`, 4],
    ["ABS(x)", 4],
    [`MAX(x, ${one})`, 4],
    [`ADD(x, ${one})`, 5],
    ["x ** 2", 16],
    ["a[1]", 3],
  ];

  it.each(
    (["REAL", "LREAL", "DINT", "LINT"] as const).flatMap((type) =>
      SETS.map(([name, options]) => [type, name, options] as const),
    ),
  )(
    "ADD, SUB, MUL and DIV of two computed %s arguments (%s)",
    (type, _, options) => {
      const real = type.endsWith("REAL");
      const all = forms(type, real ? "1.0" : "1");
      const cases = all.flatMap(([a, x]) =>
        all.flatMap(([b, y]): Case[] => [
          [`r := ADD(${a}, ${b});`, String(x + y)],
          [`r := SUB(${a}, ${b});`, String(x - y)],
          [`r := MUL(${a}, ${b});`, String(x * y)],
          [
            `r := DIV(${b}, ${a});`,
            String(
              real ? Number((y / x).toPrecision(5)) : Math.trunc(y / x) + 0,
            ),
          ],
        ]),
      );
      run(
        type,
        `b : BOOL := TRUE; k : INT := 6; x : ${type} := 4; a : ARRAY[0..1] OF ${type} := [2, 3];`,
        cases,
        options,
        {
          types: `FUNCTION F${type} : ${type} VAR_INPUT v : ${type}; END_VAR F${type} := v; END_FUNCTION`,
          precision: 5,
        },
      );
    },
    120_000,
  );

  it.each(SETS)(
    "other mixed arguments of these functions (%s)",
    (_, options) => {
      run(
        "LREAL",
        "x : REAL := 3.0; y : REAL := 1.0; k : INT := 6; l : LINT := 5; d : DINT := 50000;",
        [
          ["r := ADD(x, x * 2.0, 1.0, TO_REAL(k));", "16"],
          ["r := MUL(DIV(12.0, MUL(y, x)), x - 1.0, y / 2.0);", "4"],
          ["r := SUB(MUL(x, x), SQRT(x * x) + 2.0);", "4"],
          // A power of integers is exact in the type of the function
          ["r := ADD(l, TO_LINT(d) ** 2);", "2500000005"],
          ["r := MOD(l ** 3, 4);", "1"],
          ["r := ADD(d ** 2, 1);", "-1794967295"],
        ],
        options,
      );
    },
    60_000,
  );

  it.each(SETS)(
    "comparison functions with a computed 64-bit constant (%s)",
    (_, options) => {
      run(
        "BOOL",
        "b : BOOL; ul : ULINT := 5; lw : LWORD := 7; l : LINT := 3; lt : LTIME := LTIME#1s;",
        [
          ["r := GT(ul + 1, 18446744073709551614 MOD ul);", "1"],
          ["r := EQ(18446744073709551615 OR lw, SHL(lw, 1));", "0"],
          ["r := EQ(18446744073709551615 OR lw, 18446744073709551615);", "1"],
          ["r := LT(l + 1, 9223372036854775807 - l);", "1"],
          ["r := GE(SEL(b, lt, LTIME#2s), lt);", "1"],
          ["r := NE(l ** 2, 9);", "0"],
        ],
        options,
      );
    },
    60_000,
  );

  const NAMED = `TYPE AU : UDINT; END_TYPE
TYPE AA : AU; END_TYPE
TYPE SD : DINT(-54..60); END_TYPE
TYPE AS : SINT; END_TYPE
TYPE AR : REAL; END_TYPE
TYPE AB : WORD; END_TYPE
`;

  it.each(
    SETS.flatMap(([name, options]) =>
      [true, false].map((library) => [name, options, library] as const),
    ),
  )(
    "arguments of an alias or subrange (%s), of a library: %3$s",
    (_, options, library) => {
      run(
        "LREAL",
        `u : UDINT := 3; a : AU := 5; sd : SD := 2; d : DINT := 3; s : AS := -9; aa : AA := 5; ar : AR := 1.5;
w : WORD := 9; ab : AB := 13; x : REAL := 2.0;`,
        [
          ["r := MUL(u, a);", "15"],
          ["r := ADD(sd, d);", "5"],
          ["r := SUB(d, sd + 1);", "0"],
          ["r := MUL(s, d);", "-27"],
          ["r := MOD(aa, u);", "2"],
          ["r := DIV(a + 1, a);", "1"],
          ["r := WORD_TO_INT(AND(w, ab));", "9"],
          ["r := WORD_TO_INT(ROL(ab, 1));", "26"],
          ["r := MUL(ar, x);", "3"],
          ["r := ADD(MUL(ar, 5.0), ar + 1.0);", "10"],
        ],
        options,
        library ? { library: NAMED } : { types: NAMED },
      );
    },
    60_000,
  );

  it.each([false, true])(
    "a FUNCTION's, METHOD's or PROPERTY's own result (types of a library: %s)",
    (library) => {
      const named = `TYPE SS : SINT(-90..100); END_TYPE
TYPE SDD : DINT(0..1000); END_TYPE
TYPE S : STRUCT a : INT; END_STRUCT; END_TYPE
`;
      const pous = `FUNCTION F1 : SS VAR_INPUT i : INT; END_VAR F1 := 5; F1 := MOD(F1, i); END_FUNCTION
FUNCTION F2 : S VAR_INPUT p : S; END_VAR
F2 := p; IF F2 = F2 AND F2 = p THEN F2.a := 5; END_IF; IF F2 <> p THEN F2.a := F2.a + 1; END_IF;
END_FUNCTION
FUNCTION F3 : SDD F3 := 3; F3 := ROL(F3, 1); F3 := ADD(F3, F3); END_FUNCTION
FUNCTION_BLOCK FB
VAR s : S; END_VAR
METHOD PUBLIC M : SS M := 5; M := MOD(M, 3); END_METHOD
METHOD PUBLIC N : S N.a := 7; IF N = s THEN N.a := 1; END_IF; END_METHOD
PROPERTY PUBLIC P : SDD GET P := 3; P := ROL(P, 1); P := ADD(P, P); END_GET END_PROPERTY
PROPERTY PUBLIC Q : S GET Q := s; IF Q = s THEN Q.a := 4; END_IF; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;
      run(
        "LINT",
        "s, t : S; fb : FB;",
        [
          ["r := F1(3);", "2"],
          ["t := F2(s); r := t.a;", "6"],
          ["r := F3();", "12"],
          ["r := fb.M();", "2"],
          ["t := fb.N(); r := t.a;", "7"],
          ["r := fb.P;", "12"],
          ["t := fb.Q; r := t.a;", "4"],
        ],
        {},
        library ? { library: named, types: pous } : { types: named + pous },
      );
    },
    60_000,
  );

  it.each(SETS)(
    "shifts and rotations of a selection with an untyped constant (%s)",
    (_, options) => {
      run(
        "LWORD",
        "b : BOOL := TRUE; bb : BYTE := 1; ab : AB := 1; w : WORD := 1; dw : DWORD := 2; n : INT := 1;",
        [
          ["r := ROL(SEL(b, bb, 254), 1);", "253"],
          ["r := ROR(SEL(b, bb, 254), n);", "127"],
          ["r := ROR((SEL(NOT b, bb, 254)), 1);", "128"],
          ["r := ROL(MUX(1, bb, 3), 1);", "6"],
          ["r := ROL(MUX(0, ab, 3), 9);", "2"],
          ["r := ROL(MAX(bb, 129), 1);", "3"],
          ["r := ROR(LIMIT(0, w, 8), 1);", "32768"],
          ["r := ROR(IN := SEL(b, w, 3), N := 1);", "32769"],
          ["r := ROR(SEL(FALSE, dw, 7), 2);", "2147483648"],
          ["r := SHL(SEL(b, bb, 254), 1);", "252"],
          ["r := SHR(SEL(b, bb, 254), 1);", "127"],
          ["r := F(1);", "6"],
        ],
        options,
        {
          types: `TYPE AB : BYTE; END_TYPE
FUNCTION F : BYTE VAR_INPUT x : BYTE; END_VAR F := ROL(SEL(x > 1, 3, x), 1); END_FUNCTION`,
        },
      );
    },
    60_000,
  );

  const UNSIGNED = `TYPE AU : UINT; END_TYPE
TYPE AUS : USINT; END_TYPE
TYPE RU : UINT(0..100); END_TYPE
`;

  it.each(
    [...SETS, ["strict", { strict: true }] as const].flatMap(
      ([name, options]) =>
        [true, false].map((library) => [name, library, options] as const),
    ),
  )(
    "an untyped constant beside an alias or subrange of an unsigned type (%s, library: %s)",
    (_, library, options) => {
      run(
        "UDINT",
        "a : AU := 5; q : RU := 6; x : AUS := 4; us : USINT := 4; i : INT;",
        [
          ["r := 9 - a;", "4"],
          ["r := (9 - a) * a;", "20"],
          ["r := 300 / a;", "60"],
          ["r := 9 - q;", "3"],
          ["r := x + 1;", "5"],
          ["r := 7 - x;", "3"],
          ["r := us + 300;", "304"],
          ["r := us / 300;", "0"],
          ["r := 296 + x;", "300"],
          ["i := x + 300; r := INT_TO_UDINT(i);", "304"],
          ["i := (us + 300) + us; r := INT_TO_UDINT(i);", "308"],
        ],
        options,
        library ? { library: UNSIGNED } : { types: UNSIGNED },
      );
    },
    60_000,
  );

  it.each(SETS)(
    "an alias or subrange of a short integer as a length or position (%s)",
    (_, options) => {
      const types = `TYPE AS : SINT; END_TYPE
TYPE AU : USINT; END_TYPE
TYPE SS : SINT(0..5); END_TYPE
`;
      const cases: Case[] = [
        ["t := LEFT(s, n);", "2"],
        ["t := RIGHT(s, u);", "3"],
        ["t := MID(s, one, n);", "1"],
        ["t := INSERT(s, 'x', n);", "6"],
        ["t := DELETE(s, one, n);", "4"],
        ["t := REPLACE(s, 'x', u, one);", "3"],
        ["t := LEFT(L := u + 1, IN := s);", "4"],
      ].map(([store, length]) => [`${store} r := LEN(t);`, length!] as const);
      for (const place of [{ library: types }, { types }]) {
        run(
          "INT",
          "s : STRING := 'abcde'; t : STRING; n : AS := 2; u : AU := 3; one : SS := 1;",
          cases,
          options,
          place,
        );
      }
    },
    60_000,
  );

  it.each(SETS)(
    "a flat list for each element that is a two-dimensional ARRAY (%s)",
    (_, options) => {
      const types = `TYPE A2 : ARRAY[0..1, 0..1] OF INT; END_TYPE
TYPE A3 : ARRAY[0..1, 0..1, 0..1] OF INT; END_TYPE
TYPE AA : ARRAY[0..1] OF A2; END_TYPE
TYPE AAA : ARRAY[0..1] OF AA; END_TYPE
TYPE AD : ARRAY[0..1] OF A2 := [[1, 2, 3, 4], [5, 6, 7, 8]]; END_TYPE
TYPE S : STRUCT f : AA := [[1, 2, 3, 4], [5, 6, 7, 8]]; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_INPUT x : A2; END_VAR
F := x[0, 0] * 1000 + x[0, 1] * 100 + x[1, 0] * 10 + x[1, 1];
END_FUNCTION
FUNCTION G : INT VAR_INPUT x : AA := [[1, 2, 3, 4], [5, 6, 7, 8]]; END_VAR G := F(x[1]); END_FUNCTION
`;
      const cases: Case[] = [
        ["r := F(b[0]);", "1234"],
        ["r := F(b[1]);", "5678"],
        ["r := F(d[1]);", "5678"],
        ["r := F(s.f[1]);", "5678"],
        ["r := F(part[0]);", "1200"],
        ["r := F(part[1]);", "5000"],
        ["r := F(mixed[0]);", "1234"],
        ["r := F(mixed[1]);", "5678"],
        ["r := F(rep[1]);", "1111"],
        ["r := F(deep[0][1]);", "5678"],
        ["r := c[1][0, 1, 1];", "12"],
        ["v := [[4, 3, 2, 1], [8, 7, 6, 5]]; r := F(v[1]);", "8765"],
        ["r := G();", "5678"],
        ["r := G([[0, 0, 0, 0], [4, 3, 2, 1]]);", "4321"],
      ];
      for (const place of [{ library: types }, { types }]) {
        run(
          "INT",
          `b : AA := [[1, 2, 3, 4], [5, 6, 7, 8]]; d : AD; s : S; part : AA := [[1, 2], [5]]; v : AA;
mixed : AA := [[[1, 2], [3, 4]], [5, 6, 7, 8]]; rep : AA := [2([4(1)])];
deep : AAA := [[[1, 2, 3, 4], [5, 6, 7, 8]]]; c : ARRAY[0..1] OF A3 := [[1, 2, 3, 4, 5, 6, 7, 8], [9, 10, 11, 12]];`,
          cases,
          options,
          place,
        );
      }
    },
    60_000,
  );
});

describe("refusals beside these forms", () => {
  const TYPES = `TYPE A2 : ARRAY[0..1, 0..1] OF INT; END_TYPE
TYPE AU : UINT; END_TYPE
TYPE AD : DINT; END_TYPE
`;
  it.each([
    [
      "b : ARRAY[0..1] OF A2 := [[1, 2, 3, 4, 5], [5, 6, 7, 8]];",
      "",
      "Initializer for 'b' has 5 values but the array holds 4. The extra values would be discarded.",
    ],
    [
      "b : ARRAY[0..1, 0..1, 0..1] OF INT := [[1, 2, 3, 4], [5, 6, 7, 8]];",
      "",
      "Initializer for 'b' stops nesting at level 2, but 2 dimensions remain. Nest one level per dimension, or write the whole array as a single flat list.",
    ],
    ["a : AU; ud : UDINT;", "ud := -1 + a;", "Cannot assign INT to UDINT"],
    [
      "x : TIME; t : STRING;",
      "t := LEFT(t, x);",
      "Argument 'L' of 'LEFT' expects INT, got TIME",
    ],
  ])("%s %s", (variables, statement, message) => {
    const r = check(
      `${TYPES}PROGRAM Main VAR ${variables} END_VAR\n${statement}\nEND_PROGRAM\n`,
    );
    expect(r.messages).toEqual([message]);
  });

  it("warns for the alias of a DINT as a length", () => {
    const r = check(
      `${TYPES}PROGRAM Main VAR n : AD; t : STRING; END_VAR t := LEFT(t, n); END_PROGRAM\n`,
    );
    expect(r.messages).toEqual([]);
    expect(r.warned).toEqual([
      "Argument 'L' of 'LEFT' expects INT, got AD (narrowing)",
    ]);
  });
});

describe("CASE labels outside a computed selector's type", () => {
  it("warns as for a variable", () => {
    const r = check(`PROGRAM Main
VAR ud : UDINT; r : INT; END_VAR
CASE ud + 1 OF 4294967296: r := 1; 7..4294967300: r := 2; END_CASE;
CASE ud OF -1: r := 1; END_CASE;
END_PROGRAM
`);
    expect(r.messages).toEqual([]);
    expect(r.warned.sort()).toEqual([
      "CASE label -1 is outside UDINT, the type of the selector: it never matches",
      "CASE label 4294967296 is outside UDINT, the type of the selector: it never matches",
      "CASE range bound 4294967300 is outside UDINT, the type of the selector",
    ]);
  });
});
