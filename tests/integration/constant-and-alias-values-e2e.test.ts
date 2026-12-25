// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Values stored where their type differs from the target's: constants chosen by SEL, MUX and LIMIT,
 * and a date or time in an alias of its long form.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { analyzeTestFile, compile, parseTestFile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Parameters<typeof compile>[1];

const IEC3: Options = { dialect: "iec-3" };
const STRICT: Options = { strict: true };

const check = (source: string, options: Options = {}) => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  return {
    ...r,
    messages: r.errors.map((e) => e.message),
    warned: r.warnings.map((w) => w.message),
  };
};

const COLORS = "TYPE CO : (red, green, blue); END_TYPE\n";

/** Every place a value of type `type` is stored in or passed to: declarations before the program, its variables, its body. */
const places = (
  type: string,
  value: string,
): Record<string, readonly [string, string, string]> => ({
  statement: ["", `c : ${type};`, `c := ${value};`],
  element: ["", `c : ARRAY[0..1] OF ${type};`, `c[1] := ${value};`],
  initial: ["", `c : ${type} := ${value};`, ";"],
  global: [`VAR_GLOBAL g : ${type} := ${value}; END_VAR`, "", ";"],
  argument: [
    `FUNCTION F : INT VAR_INPUT x : ${type}; END_VAR F := 1; END_FUNCTION`,
    "i : INT;",
    `i := F(${value});`,
  ],
  "block input": [
    `FUNCTION_BLOCK FB VAR_INPUT x : ${type}; END_VAR END_FUNCTION_BLOCK`,
    "f : FB;",
    `f(x := ${value});`,
  ],
  result: [
    `FUNCTION F : ${type} F := ${value}; END_FUNCTION`,
    `c : ${type};`,
    "c := F();",
  ],
  alias: [`TYPE AL : ${type}; END_TYPE`, "c : AL;", `c := ${value};`],
});

const program = ([before, vars, body]: readonly [string, string, string]) =>
  `${COLORS}${before}\nPROGRAM Main VAR b : BOOL; ${vars} END_VAR ${body} END_PROGRAM\n`;

describe("constants chosen by SEL, MUX and LIMIT", () => {
  for (const type of ["TIME", "DATE", "TOD", "DT", "STRING"]) {
    it(`refuses numbers for a ${type}, as the number itself`, () => {
      for (const [value, from] of [
        ["SEL(b, 1, 2)", "INT"],
        ["MUX(1, 1, 2)", "INT"],
        ["SEL(b, SEL(b, 1, 2), 3)", "INT"],
        ["LIMIT(1.5, 2.0, 3.0)", "REAL"],
      ] as const) {
        const own = value.replace(/\bb\b/g, "TRUE");
        for (const [place, parts] of Object.entries(places(type, own))) {
          const { messages } = check(program(parts));
          expect(messages, `${place}: ${value}`).toEqual([
            `Cannot assign ${from} to ${type}`,
          ]);
        }
      }
    });
  }

  it("refuses a REAL for an enumeration, and an integer under iec-3 and --strict", () => {
    const statement = (value: string) =>
      program(places("CO", value).statement!);
    for (const options of [{}, IEC3, STRICT]) {
      expect(
        check(statement("LIMIT(0.5, 1.0, 2.0)"), options).messages,
      ).toEqual(["Cannot assign REAL to CO"]);
    }
    for (const options of [IEC3, STRICT]) {
      expect(check(statement("SEL(b, 1, 2)"), options).messages).toEqual([
        "Cannot assign INT to CO",
      ]);
    }
  });

  it("refuses the comparison with a time or string", () => {
    for (const type of ["TIME", "STRING"]) {
      const { messages } = check(
        program(["", `c : ${type};`, "b := c = SEL(b, 1, 2);"]),
      );
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain(`Cannot compare ${type} with INT`);
    }
  });

  it("adapts to every number and bit string without a message", () => {
    const source = `PROGRAM Main VAR x : BOOL; a : UDINT; c : WORD; r : REAL; l : LINT; q : BOOL; END_VAR
a := SEL(x, 1, 4000000000); c := MUX(1, 1, 16#FFFF); r := SEL(x, 1, 7); l := LIMIT(1, 5000000000, 6000000000); q := SEL(x, 0, 1);
END_PROGRAM`;
    for (const options of [{}, IEC3]) {
      const r = check(source, options);
      expect([...r.messages, ...r.warned]).toEqual([]);
    }
  });
});

describe("a FUNCTION called without a required input", () => {
  const F1 =
    "FUNCTION F1 : INT VAR_INPUT a : INT; b : INT := 2; END_VAR F1 := a; END_FUNCTION\n";
  const MISSING = "'F1' is missing required input: A";
  const initials: Record<string, (value: string) => string> = {
    ...Object.fromEntries(
      ["initial", "global"].map((place) => [
        place,
        (value: string) => program(places("INT", value)[place]!),
      ]),
    ),
    expression: (v) =>
      `PROGRAM Main VAR x : INT := 1 + ABS(${v}); END_VAR ; END_PROGRAM`,
    element: (v) =>
      `PROGRAM Main VAR x : ARRAY[0..1] OF INT := [${v}, 1]; END_VAR ; END_PROGRAM`,
    "block input": (v) =>
      `FUNCTION_BLOCK G VAR_INPUT a : INT; END_VAR END_FUNCTION_BLOCK PROGRAM Main VAR x : G := (a := ${v}); END_VAR ; END_PROGRAM`,
    "input default": (v) =>
      `FUNCTION H : INT VAR_INPUT x : INT := ${v}; END_VAR H := x; END_FUNCTION`,
    "METHOD variable": (v) =>
      `FUNCTION_BLOCK G METHOD PUBLIC Q VAR x : INT := ${v}; END_VAR ; END_METHOD END_FUNCTION_BLOCK`,
    "TYPE default": (v) =>
      `TYPE AL : INT := ${v}; END_TYPE PROGRAM Main VAR x : AL; END_VAR ; END_PROGRAM`,
  };

  it("is an error in every initial value, as in a body", () => {
    for (const [place, source] of Object.entries(initials)) {
      for (const options of [{}, IEC3, STRICT]) {
        // iec-3 takes an incomplete list with names
        const calls = options === IEC3 ? ["F1()"] : ["F1()", "F1(b := 1)"];
        for (const call of calls) {
          expect(check(F1 + source(call), options).messages, place).toContain(
            MISSING,
          );
        }
      }
      expect(check(F1 + source("F1(3)")).messages, place).toEqual([]);
      expect(check(F1 + source("F1(a := 3)")).messages, place).toEqual([]);
    }
  });

  it("names a wrong argument only once", () => {
    expect(check(F1 + initials.initial!("F1(zz := 1)")).messages).toEqual([
      "Function 'F1' has no parameter named 'zz'",
    ]);
  });

  it("is none where a METHOD of the block has the name", () => {
    expect(
      check(
        `${F1}FUNCTION_BLOCK B VAR x : INT := F1(); END_VAR METHOD PUBLIC F1 : INT F1 := 4; END_METHOD END_FUNCTION_BLOCK`,
      ).messages,
    ).toEqual([]);
  });
});

describe("an element of an initial value that reads a member", () => {
  const TYPES = `TYPE S : STRUCT i : INT; d : DINT := 3; r : REAL := 40000.5; END_STRUCT; AI : INT; END_TYPE
FUNCTION_BLOCK FO VAR_INPUT a : INT; END_VAR VAR_OUTPUT o : DINT := 3; END_VAR METHOD PUBLIC M : DINT M := 5; END_METHOD END_FUNCTION_BLOCK
`;
  const main = (vars: string) =>
    `${TYPES}PROGRAM Main VAR f : FO; s : S; ad : ARRAY[0..1] OF DINT; q : DINT; pd : REF_TO DINT := REF(q); ${vars} END_VAR ; END_PROGRAM`;
  const NARROW = "Implicit narrowing conversion from DINT to INT";

  it("is graded as the same initial value of a variable", () => {
    for (const read of ["f.o", "(f.o)", "s.d", "ad[0]", "pd^", "f.M()"]) {
      for (const vars of [
        `x : INT := ${read};`,
        `x : ARRAY[0..1] OF INT := [${read}, 1];`,
        `x : ARRAY[0..1] OF INT := [2(${read})];`,
        `x : ARRAY[0..0] OF AI := [${read}];`,
        `x : S := (i := ${read});`,
        `x : FO := (a := ${read});`,
      ]) {
        const { messages, warned } = check(main(vars));
        expect(messages, vars).toEqual([]);
        expect(warned, vars).toEqual([NARROW]);
        expect(check(main(vars), STRICT).messages, vars).toHaveLength(1);
      }
      expect(
        check(main(`x : ARRAY[0..0] OF DINT := [${read}];`)).warned,
      ).toEqual([]);
    }
  });
});

describe("an ARRAY element of a list given for an ARRAY[*] input", () => {
  const listed = (list: string) =>
    `TYPE AR : ARRAY[0..1] OF INT; A3 : ARRAY[0..2] OF INT; AD : ARRAY[0..1] OF DINT; ST : STRUCT q : INT; END_STRUCT; END_TYPE
FUNCTION FR : INT VAR_INPUT a : ARRAY[*] OF AR; END_VAR FR := a[1][1]; END_FUNCTION
PROGRAM Main VAR a : AR; a3 : A3; ad : AD; s : ST; p : REF_TO AR := REF(a); i : INT; r : INT; END_VAR r := FR(${list}); END_PROGRAM`;

  it("takes only an ARRAY of its type", () => {
    for (const [value, message] of [
      ["i", "Cannot assign a single value to an array"],
      ["5", "Cannot assign a single value to an array"],
      ["s", "Cannot assign a structure to an array"],
      [
        "p",
        "Cannot assign REF_TO AR to AR: write '^' after the pointer to take what it points to",
      ],
      [
        "a3",
        "Cannot store ARRAY[0..2] OF INT in input 'a' of type ARRAY[0..1] OF INT; the bounds differ",
      ],
    ] as const) {
      expect(check(listed(`[a, ${value}]`)).messages, value).toEqual([message]);
    }
    expect(check(listed("[a, ad]"))).toMatchObject({
      messages: [],
      warned: [
        "Implicit narrowing conversion of each element: ARRAY[0..1] OF DINT stored in input 'a' of type ARRAY[0..1] OF INT",
      ],
    });
  });
});

describe("a constant LDATE no LDT holds", () => {
  const RANGE =
    "is outside the LDT range (LDT#1677-09-21-00:12:43.145224192 to LDT#2262-04-11-23:47:16.854775807): it wraps";

  it("is warned about where it is converted", () => {
    const warned = (value: string, options: Options = {}) =>
      check(
        `VAR_GLOBAL CONSTANT GD : LDATE := LDATE#9999-12-31; G2 : LDATE := GD; END_VAR
PROGRAM Main VAR CONSTANT LC : LDATE := (LD#1600-01-01); END_VAR VAR a : LDT := ${value}; l : ARRAY[0..0] OF LDT := [${value}]; v : LDATE; END_VAR a := ${value}; END_PROGRAM`,
        options,
      ).warned;
    for (const options of [{}, IEC3, STRICT]) {
      expect(warned("LDATE_TO_LDT(LDATE#9999-12-31)", options)).toEqual(
        Array<string>(3).fill(`LDATE#9999-12-31 ${RANGE}`),
      );
    }
    for (const [value, literal] of [
      ["LDATE_TO_LDT(LDATE#2262-04-12)", "LDATE#2262-04-12"],
      ["TO_LDT(GD)", "LDATE#9999-12-31"],
      ["LDATE_TO_LDT(G2)", "LDATE#9999-12-31"],
      ["LDATE_TO_LDT(LC)", "LD#1600-01-01"],
    ] as const) {
      expect(warned(value), value).toEqual(
        Array<string>(3).fill(`${literal} ${RANGE}`),
      );
    }
    for (const value of [
      "LDATE_TO_LDT(LDATE#2262-04-11)",
      "LDATE_TO_LDT(LDATE#1677-09-22)",
      "TO_LDT(D#2020-01-01)",
    ]) {
      expect(warned(value), value).toEqual([]);
    }
  });
});

describe("a TEST's FUNCTION call without a required input", () => {
  it("is an error in a VAR's initial value", () => {
    const pou = compile(
      "FUNCTION F1 : INT VAR_INPUT a : INT; END_VAR F1 := a; END_FUNCTION",
    );
    const { testFile } = parseTestFile(
      "TEST 'c'\nVAR r : INT := F1();\nq : INT := F1(zz := 1); END_VAR\nr := F1(4);\nASSERT_EQ(r, F1(a := 2));\nEND_TEST\n",
      "t.st",
    );
    expect(
      analyzeTestFile(testFile!, pou.symbolTables!, pou.ast)
        .errors.map((e) => `${e.line}: ${e.message}`)
        .sort(),
    ).toEqual([
      "2: 'F1' is missing required input: A",
      "3: Function 'F1' has no parameter named 'zz'",
    ]);
  });
});

describe.skipIf(!hasGpp)("stored values (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-cav-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** The numbers the program Main has in `names` after one cycle. */
  const run = (
    source: string,
    names: readonly string[],
    options: Options = {},
  ): string[] => {
    const r = check(source, options);
    expect(r.messages).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `cav_${count++}`,
      mainCode: `#include <iostream>
#include <iomanip>
template<typename T> void show(const T& v) { std::cout << std::setprecision(17) << +v << "\\n"; }
int main() {
  strucpp::Program_MAIN p; p.run();
  ${names.map((n) => `show(static_cast<strucpp::iec_underlying_type_t<decltype(p.${n.toUpperCase()})>>(p.${n.toUpperCase()}));`).join("\n  ")}
}`,
    })
      .trim()
      .split("\n");
  };

  it("stores an integer chosen by SEL, MUX or LIMIT in an enumeration in every place", () => {
    const cases = Object.entries(places("CO", "SEL(TRUE, 1, 2)"));
    for (const [place, parts] of cases) {
      const vars = `${parts[1]} r : INT;`;
      const read = /^c : ARRAY/.test(parts[1])
        ? "r := c[1];"
        : parts[1].startsWith("c :")
          ? "r := c;"
          : place === "block input"
            ? "r := f.x;"
            : place === "global"
              ? "r := g;"
              : "r := 2 * i;";
      const externals =
        place === "global" ? "END_VAR VAR_EXTERNAL g : CO; " : "";
      expect(
        run(
          program([parts[0], `${vars} ${externals}`, `${parts[2]} ${read}`]),
          ["r"],
        ),
        place,
      ).toEqual(["2"]);
    }
  });

  it("widens a TIME, DATE, TOD or DT stored in an alias of its long form", () => {
    const names = ["t", "d", "o", "m", "e", "s", "f", "g", "h", "k", "n", "u"];
    const source = `TYPE QT : LTIME; QD : LDATE; QO : LTOD; QM : LDT; SQ : STRUCT q : QM; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT DD : DATE := D#2020-01-01; END_VAR
FUNCTION F : QM VAR_INPUT i : QM; END_VAR F := i; END_FUNCTION
FUNCTION G : QM G := CONCAT_DATE_TOD(DD, TOD#10:00:00); END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT i : QM; END_VAR VAR_OUTPUT o : DT := DT#2020-01-01-10:00:00; END_VAR
METHOD PUBLIC M : QM VAR_INPUT i : QM; END_VAR M := i; END_METHOD
PROPERTY PUBLIC P : QM GET P := DT#2020-01-01-10:00:00; END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR
  t1 : TIME := T#1s; d1 : DATE := D#2020-01-01; o1 : TOD := TOD#10:00:00; m1 : DT := DT#2020-01-01-10:00:00; b : FB;
  t : QT; d : QD; o : QO; m : QM; a : ARRAY[0..1] OF QM; e : LDT; st : SQ; s : LDT; f : QM; g : QM; h : QM; k : QM; n : QT;
  u : QM := CONCAT_DATE_TOD(DD, TOD#10:00:00);
END_VAR
t := t1 + t1; d := d1; o := o1; m := CONCAT_DATE_TOD(DD, TOD#10:00:00);
a[1] := m1; e := a[1]; st.q := m1; s := st.q; f := F(m1); g := G();
b(i := m1, o => h); IF b.i = h THEN k := b.M(i := m1); END_IF; IF k = b.P THEN k := b.o; END_IF;
n := MAX(t, t1);
END_PROGRAM`;
    const dt = "1577872800000000000";
    expect(run(source, names)).toEqual([
      "2000000000",
      "18262",
      "36000000000000",
      ...Array<string>(7).fill(dt),
      "2000000000",
      dt,
    ]);
  });

  it("casts a constant in parentheses in a STRUCT's default to the field's type", () => {
    const source = `VAR_GLOBAL CONSTANT IC : INT := 1; RC : REAL := 40000.5; END_VAR
${COLORS}TYPE AI : INT;
S : STRUCT f : CO := (IC); g : ARRAY[0..1] OF CO := [((IC)), 2]; h : CO := ((IC + 1)); k : AI := (RC); t : TIME := (IC); END_STRUCT;
T : STRUCT s : S := (f := (IC)); END_STRUCT; END_TYPE
PROGRAM Main VAR x : S; y : T; a : INT; b : INT; c : INT; d : INT; e : INT; g : DINT; END_VAR
a := x.f; b := x.g[0]; c := x.h; d := y.s.f; e := x.k; g := TIME_TO_DINT(x.t);
END_PROGRAM`;
    expect(run(source, ["a", "b", "c", "d", "e", "g"])).toEqual([
      "1",
      "1",
      "2",
      "1",
      "32767",
      "1",
    ]);
    expect(check(source, IEC3).messages).toContain("Cannot assign INT to CO");
  });

  it("warns that a constant past LINT wraps beside a signed operand, and takes it beside an unsigned one", () => {
    const wraps = (value: string, options: Options = {}) =>
      check(
        `PROGRAM Main VAR l : LINT; i : INT; u : UINT; ul : ULINT; r : LREAL; b : BOOL; END_VAR b := ${value} > 0; END_PROGRAM`,
        options,
      ).warned;
    const K = "9223372036854775808";
    const warning = `The constant expression is ${K}, outside LINT (-9223372036854775808..9223372036854775807): it wraps`;
    for (const value of [
      `MAX(l, ${K})`,
      `MIN(${K}, l)`,
      `LIMIT(0, l, ${K})`,
      `MAX(i, ${K})`,
      `ADD(l, ${K})`,
      `SUB(l, ${K})`,
      `MUL(l, (9223372036854775807 + 1))`,
      `(l + ${K})`,
      `(l - ${K})`,
      `(l * ${K})`,
    ]) {
      for (const options of [{}, IEC3, STRICT]) {
        expect(wraps(value, options), value).toEqual([warning]);
      }
    }
    for (const value of [
      "MAX(l, 9223372036854775807)",
      "MAX(l, 16#8000000000000000)",
      `MAX(u, ${K})`,
      `MAX(ul, ${K})`,
      `MAX(r, ${K})`,
      `(ul + ${K})`,
    ]) {
      expect(wraps(value), value).toEqual([]);
    }
    expect(
      run(
        `PROGRAM Main VAR u : UINT := 5; i : INT := 5; a : ULINT; b : ULINT; c : LINT; END_VAR
a := MIN(u, ${K}); b := MAX(u, ${K}); c := MIN(i, ${K}); END_PROGRAM`,
        ["a", "b", "c"],
      ),
    ).toEqual(["5", K, `-${K}`]);
  });

  it("truncates and saturates a REAL in an initial value of an integer, an alias and an element", () => {
    expect(
      run(
        `TYPE S : STRUCT r : REAL := 40000.5; END_STRUCT; AI : INT; END_TYPE
PROGRAM Main VAR s : S; r : REAL := 40000.5; v : ARRAY[0..0] OF INT := [s.r]; w : ARRAY[0..0] OF AI := [r];
c : AI := s.r; d : AI := r; e : INT := s.r; a : INT; b : INT; END_VAR a := v[0]; b := w[0]; END_PROGRAM`,
        ["a", "b", "c", "d", "e"],
      ),
    ).toEqual(Array<string>(5).fill("32767"));
  });

  it("passes ARRAYs in a list to an ARRAY[*] OF ARRAY input", () => {
    expect(
      run(
        `TYPE AR : ARRAY[0..1] OF INT; ST : STRUCT z : AR := [5, 6]; END_STRUCT; END_TYPE
FUNCTION FR : INT VAR_INPUT a : ARRAY[*] OF AR; END_VAR FR := a[0][1] * 10 + a[1][1]; END_FUNCTION
FUNCTION FL : INT VAR_INPUT a : ARRAY[*] OF ARRAY[0..1] OF INT; END_VAR FL := a[0][1] * 10 + a[1][1]; END_FUNCTION
FUNCTION FC : AR FC[1] := 9; END_FUNCTION
FUNCTION_BLOCK BL METHOD PUBLIC M : INT VAR_INPUT a : ARRAY[*] OF AR; END_VAR M := a[0][1] * 10 + a[1][1]; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR a1 : AR := [1, 2]; a2 : AR := [3, 4]; s : ST; p : REF_TO AR := REF(a2); n : BL; l : ARRAY[0..1] OF INT := [7, 8];
a : INT; b : INT; c : INT; d : INT; e : INT; END_VAR
a := FR([a1, a2]); b := FL([a1, a2]); c := n.M([a1, s.z]); d := FR([FC(), p^]); e := FR([l, [1, 3]]);
END_PROGRAM`,
        ["a", "b", "c", "d", "e"],
      ),
    ).toEqual(["24", "24", "26", "94", "83"]);
  });
});
