// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Numbers keep their value: inside the initial value of an ARRAY, STRUCT, function block or TYPE, stored
 * from a REAL, divided by -1, compared with a constant past LINT, and at the end of a FOR loop.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const CONSTANTS = `VAR_GLOBAL CONSTANT
  U1 : UINT := 1; U3 : UINT := 3; W1 : REAL := 1.1; IC : INT := 5; NC : INT := -5; BC : BOOL := TRUE; TC : TIME := T#1s;
END_VAR
`;

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const check = (source: string, options: Parameters<typeof compile>[1] = {}) => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  return {
    ...r,
    messages: r.errors.map((e) => e.message),
    warned: r.warnings.map((w) => w.message),
  };
};

/** Every place an initial value can hold an element, each read into the program's variable `r<n>`. */
function places(cases: ReadonlyArray<readonly [type: string, value: string]>) {
  const types: string[] = [];
  const decls: string[] = [];
  const body: string[] = [];
  const names: string[] = [];
  cases.forEach(([type, value], i) => {
    types.push(
      `TYPE TS${i} : STRUCT f : ${type} := ${value}; g : ARRAY[0..1] OF ${type} := [2(${value})]; END_STRUCT END_TYPE`,
      `TYPE TP${i} : STRUCT f : ${type}; END_STRUCT END_TYPE`,
      `TYPE TA${i} : ${type}; END_TYPE`,
      `TYPE TD${i} : ${type} := ${value}; END_TYPE`,
      `FUNCTION_BLOCK FB${i} VAR_INPUT f : ${type}; END_VAR END_FUNCTION_BLOCK`,
    );
    decls.push(
      `s${i} : TS${i}; a${i} : ARRAY[0..1] OF ${type} := [${value}, ${value}]; p${i} : TP${i} := (f := ${value});`,
      `b${i} : FB${i} := (f := ${value}); d${i} : TD${i}; l${i} : TA${i} := ${value}; v${i} : ${type} := ${value};`,
    );
    const reads = [
      `s${i}.f`,
      `s${i}.g[1]`,
      `a${i}[1]`,
      `p${i}.f`,
      `b${i}.f`,
      `d${i}`,
      `l${i}`,
      `v${i}`,
      value,
    ];
    reads.forEach((read, k) => {
      const name = `R${i}_${k}`;
      decls.push(`${name} : ${type};`);
      body.push(`${name} := ${read};`);
      names.push(name);
    });
  });
  return {
    source: `${CONSTANTS}${types.join("\n")}\nPROGRAM Main VAR\n${decls.join("\n")}\nEND_VAR\n${body.join("\n")}\nEND_PROGRAM\n`,
    names,
  };
}

describe.skipIf(!hasGpp)("values of numbers (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-nv-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** The variables `names` of the program Main after one cycle, or the fault it ended with. */
  const run = (
    source: string,
    names: readonly string[],
    options: Parameters<typeof compile>[1] = {},
  ): string[] => {
    const r = check(source, options);
    expect(r.messages).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `nv_${count++}`,
      mainCode: `#include <iostream>
#include <iomanip>
template<typename T> void show(const T& v) {
  if constexpr (std::is_same_v<T, bool>) std::cout << (v ? "TRUE" : "FALSE");
  else if constexpr (std::is_arithmetic_v<T>) std::cout << std::setprecision(17) << +v;
  else std::cout << v.raw;
  std::cout << "\\n";
}
int main() {
  strucpp::Program_MAIN p;
  try { p.run(); } catch (const std::exception& e) { std::cout << e.what() << "\\n"; return 0; }
${names.map((n) => `  show(strucpp::iec_unwrap(p.${n.toUpperCase()}));`).join("\n")}
}
`,
    })
      .trim()
      .split("\n");
  };

  it("gives an initial value inside another the value a statement gives", () => {
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      ["LWORD", "LWORD#16#FFFF000000000001", "18446462598732840961"],
      ["ULINT", "ULINT#16#FFFFFFFFFFFFFFFF", "18446744073709551615"],
      ["LINT", "LINT#16#20000000000001", "9007199254740993"],
      ["LINT", "UDINT#1 - UDINT#2", "4294967295"],
      ["ULINT", "UDINT#4294967295 * UDINT#2", "4294967294"],
      ["BOOL", "UDINT#1 - UDINT#2 < 0", "FALSE"],
      ["LREAL", "REAL#0.1", "0.10000000149011612"],
      ["LTIME", "LTIME#1s * REAL#0.1", "100000001"],
      ["DINT", "ADD(SINT#100, SINT#100)", "200"],
      ["DINT", "(MUL(INT#1000, INT#1000))", "1000000"],
      ["DINT", "ABS(U1 - U3)", "2"],
      ["DINT", "MAX(U1 - U3, 5)", "5"],
      ["LREAL", "EXPT(W1, 2)", "1.2100000381469727"],
      ["TIME", "T#5s + LTIME#5s", "10000"],
      ["LTIME", "TC * 2", "2000000000"],
      ["INT", "-INT#-5", "5"],
      ["REAL", "-REAL#-1.5", "1.5"],
      ["DINT", "TRUNC(IC)", "5"],
      ["LINT", "LTIME_TO_LINT(TC)", "1000000000"],
    ];
    const { source, names } = places(cases.map(([t, v]) => [t, v]));
    const out = run(source, names);
    cases.forEach(([type, value, want], i) => {
      expect({ type, value, got: out.slice(i * 9, i * 9 + 9) }).toEqual({
        type,
        value,
        got: Array<string>(9).fill(want),
      });
    });
  }, 180_000);

  it("computes the initial value of a subrange, an input and a global in the same type", () => {
    expect(
      run(
        `TYPE S : INT(0..300) := ADD(SINT#100, SINT#100); END_TYPE
VAR_GLOBAL g : ARRAY[0..0] OF DINT := [ADD(SINT#100, SINT#100)]; END_VAR
FUNCTION F : DINT
VAR_INPUT a : DINT := ADD(SINT#100, SINT#100); b : ARRAY[0..0] OF DINT := [ADD(SINT#100, SINT#100)]; END_VAR
F := a + b[0];
END_FUNCTION
PROGRAM Main VAR
s : S; t : INT(0..300) := ADD(SINT#100, SINT#100); u : ARRAY[0..0] OF S := [ADD(SINT#100, SINT#100)];
r0 : INT; r1 : INT; r2 : INT; r3 : DINT; r4 : DINT;
END_VAR
r0 := s; r1 := t; r2 := u[0]; r3 := F(); r4 := g[0];
END_PROGRAM
`,
        ["r0", "r1", "r2", "r3", "r4"],
      ),
    ).toEqual(["200", "200", "200", "400", "200"]);
  }, 120_000);

  it("converts a value of another kind into an alias or TYPE as into an element", () => {
    const { source, names } = places([["BOOL", "AND(BC, TRUE)"]]);
    expect(run(source, names)).toEqual(Array<string>(9).fill("TRUE"));
    expect(
      run(
        `${CONSTANTS}TYPE A : ULINT; D : ULINT := -W1; W : DWORD; E : DWORD := TOD#10:00:00 + TC; C : (red, green); END_TYPE
PROGRAM Main VAR
a : A := -W1; d : D; w : W := TC; x : W := TOD#10:00:00 + TC; y : E; e : W := red + 1;
r0 : ULINT; r1 : ULINT; r2 : DWORD; r3 : DWORD; r4 : DWORD; r5 : DWORD;
END_VAR
r0 := a; r1 := d; r2 := w; r3 := x; r4 := y; r5 := e;
END_PROGRAM
`,
        ["r0", "r1", "r2", "r3", "r4", "r5"],
      ),
    ).toEqual(["0", "0", "1000", "36001000", "36001000", "1"]);
  }, 180_000);

  it("truncates and saturates a REAL stored in an integer", () => {
    const out = run(
      `TYPE A : INT; ST : STRUCT f : A; g : INT; END_STRUCT END_TYPE
FUNCTION F : INT VAR_INPUT x : INT; END_VAR F := x; END_FUNCTION
FUNCTION FA : A VAR_INPUT x : A; y : LREAL; END_VAR FA := y; IF x < 32767 THEN FA := x; END_IF; END_FUNCTION
FUNCTION_BLOCK B VAR_INPUT x : A; y : INT; END_VAR VAR_OUTPUT q : LREAL := 1.0E10; END_VAR
METHOD PUBLIC M : INT VAR_INPUT x : A; END_VAR M := x; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR
d : LREAL := 1.0E10; m : REAL := -1.0E30; n : LREAL := -2.7; b : B; s : ST; l : ARRAY[0..0] OF A;
r0 : INT; r1 : DINT; r2 : UINT; r3 : LINT; r4 : ULINT; r5 : BYTE; r6 : INT; r7 : INT; r8 : A; r9 : INT;
r10 : INT; r11 : INT; r12 : INT; r13 : INT; r14 : INT; r15 : INT; r16 : INT := d;
END_VAR
r0 := d; r1 := d; r2 := m; r3 := m; r4 := d * 1.0E30; r5 := d; r6 := n; r7 := d * 2.0; r8 := d;
r9 := F(d); r10 := FA(d, d); b(x := d, y := d, q => r11); r12 := b.x; r13 := b.M(d);
s.f := d; r14 := s.f; l[0] := d; r15 := l[0];
END_PROGRAM
`,
      Array.from({ length: 17 }, (_, i) => `r${i}`),
    );
    expect(out).toEqual([
      "32767",
      "2147483647",
      "0",
      "-9223372036854775808",
      "18446744073709551615",
      "255",
      "-2",
      ...Array<string>(10).fill("32767"),
    ]);
  }, 120_000);

  it.each([
    ["1.0E30", "Value above 2^63 - 1 outside 0..10 stored in S"],
    ["-1.0E30", "Value below -2^63 outside 0..10 stored in S"],
    ["11.0", "Value 11 outside 0..10 stored in S"],
    ["70000.0", "Value 70000 outside 0..10 stored in S"],
    ["-1.0", "Value -1 outside 0..10 stored in S"],
    ["-0.5", "0"],
    ["10.9", "10"],
  ])(
    "checks the truncated value of a REAL %s stored in a subrange",
    (value, want) => {
      const [out] = run(
        `PROGRAM Main VAR s : INT(0..10) := 5; d : LREAL := ${value}; r : INT; END_VAR
s := d; r := s;
END_PROGRAM
`,
        ["r"],
      );
      expect(out).toContain(want);
      expect(out!.startsWith(want)).toBe(true);
    },
    120_000,
  );

  it("divides SINT and INT in DINT, the minimum by -1 included", () => {
    expect(
      run(
        `PROGRAM Main VAR
i : INT := -32768; j : INT := -1; k : SINT := -128; l : SINT := -1; m : DINT := DINT#-2147483648; n : DINT := -1;
a : ARRAY[0..0] OF DINT := [i / j];
r0 : DINT; r1 : DINT; r2 : DINT; r3 : DINT; r4 : DINT; r5 : DINT; r6 : DINT; r7 : INT; r8 : DINT; r9 : DINT;
END_VAR
r0 := i / j; r1 := k / l; r2 := INT#-32768 / INT#-1; r3 := DIV(i, j); r4 := i / INT#-1; r5 := MAX(i / j, 3);
r6 := a[0]; r7 := i / j; r8 := m / n; r9 := ABS(i / j);
END_PROGRAM
`,
        Array.from({ length: 10 }, (_, i) => `r${i}`),
      ),
    ).toEqual([
      "32768",
      "128",
      "32768",
      "32768",
      "32768",
      "32768",
      "32768",
      "-32768",
      "-2147483648",
      "32768",
    ]);
  }, 120_000);

  it("compares a signed value with a constant past LINT by value", () => {
    const tests: ReadonlyArray<readonly [string, string]> = [
      ["-1 < 18446744073709551615", "TRUE"],
      ["l < 9223372036854775808", "TRUE"],
      ["GT(l, 9223372036854775808)", "FALSE"],
      ["EQ(i, 18446744073709551615)", "FALSE"],
      ["l = 18446744073709551615", "FALSE"],
      ["18446744073709551615 > i", "TRUE"],
      ["i >= 18446744073709551614 + 1", "FALSE"],
      ["u = 18446744073709551615", "TRUE"],
      ["l = 16#FFFFFFFFFFFFFFFF", "TRUE"],
    ];
    const source = `TYPE ST : STRUCT f : BOOL := -1 < 18446744073709551615; END_STRUCT END_TYPE
PROGRAM Main VAR
l : LINT := -1; i : INT := -1; d : DINT := -1; u : ULINT := 18446744073709551615; s : ST; c0 : INT; c1 : INT; c2 : INT;
${tests.map((_, k) => `r${k} : BOOL;`).join(" ")}
END_VAR
${tests.map(([test], k) => `r${k} := ${test};`).join("\n")}
CASE i OF 18446744073709551615: c0 := 1; UDINT#4294967295: c0 := 2; ELSE c0 := 3; END_CASE;
CASE l OF 1, 18446744073709551615: c1 := 1; -1: c1 := 2; ELSE c1 := 3; END_CASE;
CASE d OF 1, 4294967295: c2 := 1; 16#FFFFFFFF: c2 := 2; ELSE c2 := 3; END_CASE;
END_PROGRAM
`;
    const names = [...tests.map((_, k) => `r${k}`), "c0", "c1", "c2", "s.f"];
    for (const options of [{}, { dialect: "iec-3" }]) {
      expect(run(source, names, options)).toEqual([
        ...tests.map(([, want]) => want),
        "3",
        "2",
        "2",
        "TRUE",
      ]);
    }
    const warned = (options: Parameters<typeof compile>[1]): string[] =>
      check(
        `PROGRAM Main VAR l : LINT; r : BOOL; q : LINT; END_VAR
r := l < 9223372036854775808; q := 9223372036854775808 / l;
END_PROGRAM
`,
        options,
      ).warned;
    const division =
      "'/' mixes signed LINT and the constant 9223372036854775808, past the LINT maximum: computed as ULINT, where a negative value counts as a large one";
    expect(warned({})).toEqual([
      "'<' mixes signed LINT and the constant 9223372036854775808, past the LINT maximum: compared by value",
      division,
    ]);
    // The TwinCAT set compares it as LINT, as it does a ULINT
    expect(warned({ features: TWINCAT })).toEqual([
      "'<' mixes signed LINT and the constant 9223372036854775808, past the LINT maximum: compared as LINT, not by value",
      division,
    ]);
  }, 180_000);

  it("counts the years 0 to 99 as written", () => {
    const literals = ["0000-01-01", "0024-06-01", "0099-01-01", "1969-12-31"];
    const days = (d: string): string =>
      String(Date.parse(`${d}T00:00:00Z`) / 86_400_000);
    expect(
      run(
        `PROGRAM Main VAR ${literals.map((d, i) => `r${i} : LDATE := LDATE#${d};`).join(" ")} END_VAR
END_PROGRAM
`,
        literals.map((_, i) => `r${i}`),
      ),
    ).toEqual(literals.map(days));
  }, 120_000);

  it("wraps a FOR variable at its type's maximum", () => {
    const source = `PROGRAM Main VAR i : DINT; l : LINT; r0 : DINT; r1 : DINT; r2 : DINT; r3 : LINT; END_VAR
FOR i := 2147483646 TO 2147483647 DO r0 := r0 + 1; r2 := i; IF r0 >= 3 THEN EXIT; END_IF; END_FOR;
FOR l := 9223372036854775806 TO 9223372036854775807 DO r1 := r1 + 1; r3 := l; IF r1 >= 3 THEN EXIT; END_IF; END_FOR;
END_PROGRAM
`;
    expect(run(source, ["r0", "r1", "r2", "r3"])).toEqual([
      "3",
      "3",
      "-2147483648",
      "-9223372036854775808",
    ]);
  }, 120_000);
});

describe("checks of numbers in initial values", () => {
  const inPlaces = (type: string, value: string): string[] => [
    `${CONSTANTS}TYPE ST : STRUCT f : ${type} := ${value}; END_STRUCT END_TYPE PROGRAM Main VAR s : ST; END_VAR END_PROGRAM`,
    `${CONSTANTS}TYPE D : ${type} := ${value}; END_TYPE PROGRAM Main VAR s : D; END_VAR END_PROGRAM`,
    `${CONSTANTS}PROGRAM Main VAR a : ARRAY[0..0] OF ${type} := [${value}]; END_VAR END_PROGRAM`,
    `${CONSTANTS}TYPE ST : STRUCT f : ${type}; END_STRUCT END_TYPE PROGRAM Main VAR s : ST := (f := ${value}); END_VAR END_PROGRAM`,
    `${CONSTANTS}FUNCTION_BLOCK B VAR_INPUT f : ${type}; END_VAR END_FUNCTION_BLOCK PROGRAM Main VAR s : B := (f := ${value}); END_VAR END_PROGRAM`,
    `${CONSTANTS}TYPE D : ${type}; END_TYPE PROGRAM Main VAR s : D := ${value}; END_VAR END_PROGRAM`,
  ];

  it.each([
    ["INT", "MAX(IC, TC)", "MAX cannot compare INT with TIME"],
    [
      "INT",
      "REAL_TO_INT(TC)",
      "Argument 'IN' of 'REAL_TO_INT' expects REAL, got TIME",
    ],
    ["BYTE", "SHL(1.5, 1)", "Argument 'IN' of 'SHL' expects ANY_BIT, got REAL"],
    ["INT", "ABS('a')", "Argument 'IN' of 'ABS' expects ANY_NUM, got STRING"],
    [
      "LTIME",
      "ABS(LTIME#-1s)",
      "Argument 'IN' of 'ABS' expects ANY_NUM, got LTIME",
    ],
    ["ULINT", "INT#-1", "Cannot assign INT to ULINT"],
    ["ULINT", "NC", "Cannot assign INT to ULINT"],
  ])("refuses in a %s: %s", (type, value, message) => {
    for (const source of inPlaces(type, value)) {
      for (const options of [{}, { features: TWINCAT }]) {
        expect({ source, errors: check(source, options).messages }).toEqual({
          source,
          errors: [message],
        });
      }
    }
  });

  it("warns about a signed constant that fits an unsigned element, an error under iec-3", () => {
    for (const source of inPlaces("ULINT", "INT#5")) {
      const r = check(source);
      expect(r.messages).toEqual([]);
      expect(r.warned).toEqual([
        "Cannot assign INT to ULINT without a conversion; use INT_TO_ULINT",
      ]);
      expect(check(source, { dialect: "iec-3" }).messages).toEqual([
        "Cannot assign INT to ULINT",
      ]);
    }
  });

  it("takes a wider constant that fits into a STRUCT default as a statement does", () => {
    const source = `VAR_GLOBAL CONSTANT L : LINT := 1; B : BYTE := 16#0F; W : WORD := 16#F0; END_VAR
TYPE CO : (red, green, blue); ST : STRUCT c : CO := L; i : SINT := L; w : WORD := NOT (B OR W); END_STRUCT END_TYPE
PROGRAM Main VAR s : ST; END_VAR s.c := L; s.i := L; s.w := NOT (B OR W); END_PROGRAM`;
    for (const options of [{}, { features: TWINCAT }]) {
      const r = check(source, options);
      expect([r.messages, r.warned]).toEqual([[], []]);
    }
  });

  it("takes untyped constants into any number type without a word", () => {
    for (const [type, value] of [
      ["ULINT", "5"],
      ["USINT", "2 + 3"],
      ["WORD", "NOT 16#0F"],
      ["REAL", "1"],
      ["LREAL", "2 ** 3 + 0.5"],
      ["LWORD", "SHL(1, 40)"],
      ["BYTE", "16#0F OR 16#F0"],
    ] as const) {
      for (const source of inPlaces(type, value)) {
        for (const options of [{}, { dialect: "iec-3" }]) {
          const r = check(source, options);
          expect({ source, e: r.messages, w: r.warned }).toEqual({
            source,
            e: [],
            w: [],
          });
        }
      }
    }
  });

  it.each([
    [
      "LDT",
      "LDT#2262-04-11-23:47:16.854775808",
      "LDT literal 'LDT#2262-04-11-23:47:16.854775808' is outside the LDT range (LDT#1677-09-21-00:12:43.145224192 to LDT#2262-04-11-23:47:16.854775807)",
    ],
    [
      "LDT",
      "LDT#0024-01-01-00:00:00",
      "LDT literal 'LDT#0024-01-01-00:00:00' is outside the LDT range (LDT#1677-09-21-00:12:43.145224192 to LDT#2262-04-11-23:47:16.854775807)",
    ],
    [
      "INT",
      "INT#1.0E10",
      "Typed literal 'INT#1.0E10' takes an integer, not the REAL 1.0E10",
    ],
    [
      "BYTE",
      "BYTE#1.5",
      "Typed literal 'BYTE#1.5' takes an integer, not the REAL 1.5",
    ],
    [
      "BOOL",
      "BOOL#2",
      "Typed literal 'BOOL#2' is no BOOL: it takes 0, 1, FALSE or TRUE",
    ],
    [
      "BOOL",
      "BOOL#0.5",
      "Typed literal 'BOOL#0.5' takes 0, 1, FALSE or TRUE, not the REAL 0.5",
    ],
  ])("refuses the %s literal %s everywhere", (type, value, message) => {
    const statement = `PROGRAM Main VAR r : ${type}; END_VAR r := ${value}; END_PROGRAM`;
    for (const source of [statement, ...inPlaces(type, value)]) {
      for (const options of [{}, { dialect: "iec-3" }, { features: TWINCAT }]) {
        expect({ source, errors: check(source, options).messages }).toEqual({
          source,
          errors: [message],
        });
      }
    }
  });

  it("takes the literals at the ends of their types", () => {
    for (const [type, value] of [
      ["LDT", "LDT#2262-04-11-23:47:16.854775807"],
      ["LDT", "LDT#1677-09-21-00:12:43.145224192"],
      ["BOOL", "BOOL#1"],
      ["BOOL", "BOOL#TRUE"],
      ["BOOL", "BOOL#16#1"],
      ["REAL", "REAL#5"],
      ["WORD", "WORD#16#1E3"],
    ] as const) {
      for (const source of inPlaces(type, value)) {
        const r = check(source);
        expect({ source, e: r.messages, w: r.warned }).toEqual({
          source,
          e: [],
          w: [],
        });
      }
    }
  });

  it("warns about a number other than 0 and 1 stored in a BOOL", () => {
    const warning = (n: string): string =>
      `The number ${n} stored in a BOOL is TRUE, as every number but 0 is; write TRUE or FALSE`;
    const statement = (n: string): string =>
      `PROGRAM Main VAR r : BOOL; END_VAR r := ${n}; END_PROGRAM`;
    for (const n of ["2", "1.5"]) {
      expect(check(statement(n)).warned).toEqual([warning(n)]);
      for (const source of inPlaces("BOOL", n)) {
        expect({ source, w: check(source).warned }).toEqual({
          source,
          w: [warning(n)],
        });
      }
    }
    expect(check(statement("1")).warned).toEqual([]);
  });

  it("warns about an ARRAY bound past the type of its constants", () => {
    const warning = (value: string, type: string): string =>
      `The ARRAY bound computes ${value}, outside ${type}, the type of its constants: a statement wraps it, a bound does not`;
    const bound = (lower: string): string[] =>
      check(
        `VAR_GLOBAL CONSTANT K : DINT := 2147483647; M : DINT := -2147483648; END_VAR
PROGRAM Main VAR a : ARRAY[${lower}..9999999999] OF BOOL; END_VAR END_PROGRAM`,
      ).warned.filter((w) => w.includes("ARRAY bound"));
    expect(bound("UDINT#1 - UDINT#2")).toEqual([warning("-1", "UDINT")]);
    expect(bound("DINT#2147483647 + 1")).toEqual([
      warning("2147483648", "DINT"),
    ]);
    expect(bound("K + K")).toEqual([warning("4294967294", "DINT")]);
    for (const fine of ["UDINT#5 - 3", "INT#32767 + 1", "2147483647 + 1"]) {
      expect(bound(fine)).toEqual([]);
    }
  });
});
