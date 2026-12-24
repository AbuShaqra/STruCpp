// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Forms of IEC 61131-3 Ed. 3 and of single dialect features, accepted and refused as their feature says.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, resolveDialect } from "../../src/index.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const DEFAULT: Partial<CompileOptions> = {};
const TC: Partial<CompileOptions> = { features: TWINCAT };
const iec = (...features: string[]): Partial<CompileOptions> => ({
  dialect: "iec-3",
  features,
});

const errorsOf = (source: string, options: Partial<CompileOptions>): string[] =>
  compile(source, options).errors.map(
    (e) => `${e.line}:${e.column} ${e.message}`,
  );

const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

/** Programs whose variable `r` holds `expected` after three cycles. */
interface Case {
  name: string;
  source: string;
  expected: string;
  options?: Partial<CompileOptions>[];
}

const RUNS: Case[] = [
  {
    name: "/* */ comments, nested, with quotes and marks of the other kind",
    source: `/* head /* nested */ still (* */
PROGRAM Main
VAR r : INT; /* it's r */ s : STRING := '/*'; w : WSTRING := "/*"; END_VAR
(* a /* b *) r := r + 6 /* div */ / 2; /* END_PROGRAM
FUNCTION x */ // /*
IF s = '/*' THEN r := r + 1; END_IF;
END_PROGRAM
`,
    expected: "12",
    options: [iec(), DEFAULT, TC],
  },
  {
    name: "/* */ and nested comments in an IL body",
    source: main(
      "r : INT;",
      `/* first ST 1; */
  LD r /* x */
  ADD 2 /* multi
  line LD 5 */
(* a (* b *) c *)
  ST r`,
    ),
    expected: "6",
    options: [iec(), DEFAULT],
  },
  {
    name: "C++ code with (*p) in an external pragma",
    source: main(
      "r : INT;",
      "{external int q = 3; int *p = &q; R = (*p) + 1; /* it's /* x */ }",
    ),
    expected: "4",
  },
  {
    name: "a trailing comma with trailing_enum_commas alone, base type first or last",
    source: `TYPE E : INT (A, B,); END_TYPE
TYPE E2 : (A2, B2,) := B2; END_TYPE
${main("x : E; z : E2; r : INT; y : (C, D,);", "x := B; y := D; IF x = B AND y = D AND z = B2 THEN r := 7; END_IF;")}`,
    expected: "7",
    options: [iec("+trailing_enum_commas"), DEFAULT, TC],
  },
  {
    name: "`.x` past a local of the name with global_scope_operator alone",
    source: `VAR_GLOBAL x : INT := 8; a : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
${main("x : INT; r : INT; a : INT;", ".x := .x + 1; r := .x + .a[1] + x;")}`,
    expected: "13",
    options: [iec("+global_scope_operator"), TC],
  },
  {
    name: "a repeated ; after a TYPE declaration",
    source: `TYPE S : INT := 3;; END_TYPE
TYPE S2 : STRUCT a : INT := 4; END_STRUCT;; T2 : INT;;; END_TYPE
${main("r : INT; x : S; y : S2; z : T2;", "r := x + y.a + z;")}`,
    expected: "7",
    options: [TC, iec("+repeated_semicolons")],
  },
  {
    name: "REF= 0 as the initial value of a REFERENCE TO",
    source: `TYPE RI : REFERENCE TO INT; END_TYPE
VAR_GLOBAL g : REFERENCE TO INT REF= 0; END_VAR
FUNCTION FF : BOOL
VAR p : REFERENCE TO INT REF= 16#0; END_VAR
FF := __ISVALIDREF(p);
END_FUNCTION
FUNCTION_BLOCK K
VAR p : REFERENCE TO INT REF= (0); END_VAR
VAR_OUTPUT q : BOOL; END_VAR
q := __ISVALIDREF(p);
END_FUNCTION_BLOCK
${main(
  "h : RI REF= 0; p : REFERENCE TO INT REF= 0; r : INT; i : INT := 5; k0 : K;",
  `r := 0; k0();
IF NOT __ISVALIDREF(p) THEN r := r + 1; END_IF;
IF NOT __ISVALIDREF(g) THEN r := r + 10; END_IF;
IF NOT FF() THEN r := r + 100; END_IF;
IF NOT __ISVALIDREF(h) THEN r := r + 1000; END_IF;
IF NOT k0.q THEN r := r + 10000; END_IF;
p REF= i; p := p + 1; r := r + i; p REF= 0;`,
)}`,
    // i grows by one each cycle, up to 8
    expected: "11119",
    options: [TC],
  },
  {
    name: "arithmetic on an enumeration as a CASE label and as a CASE selector",
    source: `TYPE E : (A, B, C, D); END_TYPE
TYPE L : LINT (LA, LB); END_TYPE
${main(
  "k : INT := 2; e1 : E := E#B; r : INT; w : WORD := 2;",
  `r := 0;
CASE k OF E#B + 1: r := r + 1; E#C + 1..E#D + 2: r := 100; END_CASE;
CASE k OF 1..L#LB + 1: r := r + 10; END_CASE;
CASE w OF E#B + 1: r := r + 100; END_CASE;
CASE e1 + 1 OF 2: r := r + 1000; END_CASE;`,
)}`,
    expected: "1111",
    options: [DEFAULT, TC],
  },
  {
    name: "XSIZEOF in the bounds of an ARRAY",
    source: main(
      "a : ARRAY[1..XSIZEOF(DINT)] OF BYTE; r : INT;",
      "r := TO_INT(UPPER_BOUND(a, 1));",
    ),
    expected: "4",
    options: [TC, iec("+sizeof_bounds", "+vendor_operators")],
  },
  {
    name: "constant STRING indices up to the declared length",
    source: `TYPE S7 : STRING(7); ST : STRUCT t : STRING(3) := 'xyz'; w : WSTRING(3) := "abc"; END_STRUCT; END_TYPE
${main(
  "s : STRING(5) := 'abcde'; a : S7 := 'abcdefg'; t : ST; ar : ARRAY[0..1] OF STRING(2) := ['ab', 'cd']; r : INT; p : STRING := 'x';",
  `r := 0;
IF s[1] = 'a' AND s[5] = 'e' THEN r := r + 1; END_IF;
IF a[7] = 'g' THEN r := r + 10; END_IF;
IF t.t[3] = 'z' AND ar[0][2] = 'b' THEN r := r + 100; END_IF;
IF t.w[3] = "c" AND p[1] = 'x' THEN r := r + 1000; END_IF;`,
)}`,
    expected: "1111",
    options: [DEFAULT, iec()],
  },
];

describe.skipIf(!hasGpp)("dialect checks: programs that run", () => {
  let dir: string;
  let pchPath: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-dialect-checks-"));
    pchPath = createPCH(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  RUNS.forEach(({ name, source, expected, options = [DEFAULT] }, i) => {
    it(
      name,
      () => {
        const built = new Map<string, string>();
        for (const option of options) {
          const result = compile(source, option);
          expect(result.errors).toEqual([]);
          // The same C++ is built once
          const code = result.headerCode + result.cppCode;
          const out =
            built.get(code) ??
            compileAndRunStandalone({
              tempDir: dir,
              pchPath,
              headerCode: result.headerCode,
              cppCode: result.cppCode,
              testName: `dialect_checks_${i}_${built.size}`,
              mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  for (int i = 0; i < 3; i++) p.run();
  std::cout << (long long)p.R.get() << "\\n";
  return 0;
}
`,
            }).trim();
          built.set(code, out);
          expect(out).toBe(expected);
        }
      },
      60_000,
    );
  });
});

describe("dialect checks: refusals", () => {
  it("reports an unclosed /* at its start", () => {
    for (const body of ["/* x", "/* x *) r := 1;"]) {
      expect(errorsOf(main("r : INT;", body), iec())[0]).toBe(
        "3:1 Unclosed block comment",
      );
    }
  });

  it("names the feature of a trailing comma, in a list and in a call", () => {
    const enums = `TYPE E : INT (A, B,); END_TYPE\n${main("y : (C, D,);", ";")}`;
    const refusal =
      "Trailing comma in an enumeration member list needs the feature trailing_enum_commas";
    expect(errorsOf(enums, iec())).toEqual([
      `1:19 ${refusal}`,
      `3:14 ${refusal}`,
    ]);
    const call = `FUNCTION F : INT VAR_INPUT a : INT; END_VAR F := a; END_FUNCTION
${main("r : INT;", "r := F(1,);")}`;
    expect(errorsOf(call, iec("+trailing_enum_commas"))).toEqual([
      "4:9 Trailing comma in a call argument list needs the feature trailing_call_commas",
    ]);
    for (const list of ["(A, B,,)", "(,)"]) {
      expect(errorsOf(`TYPE E : INT ${list}; END_TYPE\n`, DEFAULT)).not.toEqual(
        [],
      );
    }
  });

  it("asks for named_global_lists only where a list is written", () => {
    const source = `VAR_GLOBAL x : INT := 8; END_VAR
${main("x : INT; r : INT;", "r := .MAIN.x;")}`;
    expect(errorsOf(source, iec("+global_scope_operator"))).toEqual([
      "4:7 Global variable list access 'main.x' needs the feature named_global_lists",
    ]);
  });

  it("reports one extra ; after a TYPE declaration", () => {
    for (const options of [DEFAULT, iec()]) {
      const errors = errorsOf(
        `TYPE S : INT;;; T : INT; END_TYPE\n${main("r : S;", ";")}`,
        options,
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("1:14 Unexpected extra ';'");
    }
  });

  it("names reference_zero for an initial REF= 0 and refuses other constants", () => {
    const zero = main("r : REFERENCE TO INT REF= 0;", ";");
    const refusal =
      "2:31 REF= takes a variable; the constant 0 needs the feature reference_zero";
    expect(errorsOf(zero, DEFAULT)).toEqual([refusal]);
    expect(
      errorsOf(zero, { features: [...TWINCAT, "-reference_zero"] }),
    ).toEqual([refusal]);
    for (const value of ["1", "NULL", "FALSE"]) {
      expect(
        errorsOf(main(`r : REFERENCE TO INT REF= ${value};`, ";"), TC),
      ).toEqual([
        "2:31 REFERENCE TO 'r' must be bound to a variable, not an expression",
      ]);
    }
    expect(errorsOf(main("r : INT REF= 0;", ";"), TC)).toEqual([
      "2:18 REF= binds only a REFERENCE TO; 'r' is not one",
    ]);
  });

  it("reports only the CASE label that is no number", () => {
    const source = `TYPE E : (A, B); F : (FA, FB); END_TYPE
${main(
  "k : INT; e1 : E;",
  `CASE e1 + 1 OF 2: ; F#FA: ; END_CASE;
CASE k OF E#B + 1: ; E#A: ; END_CASE;`,
)}`;
    expect(errorsOf(source, DEFAULT)).toEqual([
      "4:21 CASE label of type F does not match the selector of type E",
      "5:22 CASE label of type E does not match the selector of type INT",
    ]);
  });

  it("asks for vendor_operators for XSIZEOF in a constant expression", () => {
    const source = main("a : ARRAY[1..XSIZEOF(DINT)] OF BYTE;", ";");
    for (const options of [
      iec("+sizeof_bounds"),
      { features: [...TWINCAT, "-vendor_operators"] },
    ]) {
      expect(errorsOf(source, options)).toEqual([
        "2:18 The bounds of an ARRAY must be integer constants: XSIZEOF needs the feature vendor_operators",
      ]);
    }
  });

  it("refuses a constant STRING index outside the declared length", () => {
    const source = (body: string): string =>
      `PROGRAM Main
VAR CONSTANT N : INT := 6; END_VAR
VAR s : STRING(5); p : STRING; w : WSTRING(5); a : ARRAY[0..1] OF STRING(2); c : CHAR; END_VAR
${body}
END_PROGRAM
`;
    const cases: Array<[string, string]> = [
      ["c := s[0];", "4:8 The index 0 of a string is outside 1..5"],
      ["c := s[N];", "4:8 The index 6 of a string is outside 1..5"],
      ["s[-1] := 'a';", "4:3 The index -1 of a string is outside 1..5"],
      ['w[6] := "a";', "4:3 The index 6 of a string is outside 1..5"],
      ["c := a[0][3];", "4:11 The index 3 of a string is outside 1..2"],
      [
        "c := p[0];",
        "4:8 The index 0 of a string is outside the string: it counts from 1",
      ],
    ];
    for (const [body, error] of cases) {
      for (const options of [DEFAULT, iec()]) {
        expect(errorsOf(source(body), options)).toEqual([error]);
      }
    }
  });

  it("refuses the control variable of a FOR over an enumeration once", () => {
    const loop = (start: string): string =>
      `TYPE E : (A, B, C); F : (FA, FB); END_TYPE
${main("x : E;", `FOR x := ${start} TO C DO ; END_FOR;`)}`;
    for (const options of [DEFAULT, iec(), { strict: true }]) {
      const only = errorsOf(loop("A"), options);
      expect(only).toHaveLength(1);
      expect(only[0]).toContain(
        "4:1 FOR control variable 'x' must be an integer type, got E",
      );
    }
    expect(errorsOf(loop("FA"), DEFAULT)[0]).toBe("4:10 Cannot assign F to E");
  });

  it("asks for trailing_enum_commas in a test file too", () => {
    const test = `TEST 'x'
VAR e : (Aa, Bb,) := Bb; END_VAR
ASSERT_TRUE(e = Bb);
END_TEST
`;
    const errors = (options: Partial<CompileOptions>): string[] => {
      const built = compile(main("r : INT;", ";"), options);
      const { testFile } = parseTestFile(test, "t.st", options);
      return analyzeTestFile(
        testFile!,
        built.symbolTables!,
        built.ast,
        resolveDialect(options),
      ).errors.map((e) => `${e.line}:${e.column} ${e.message}`);
    };
    expect(errors(iec())).toEqual([
      "2:16 Trailing comma in an enumeration member list needs the feature trailing_enum_commas",
    ]);
    expect(errors(iec("+trailing_enum_commas"))).toEqual([]);
    expect(errors(DEFAULT)).toEqual([]);
  });
});
