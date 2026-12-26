// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: subrange checks of captured outputs, arguments, PROPERTY stores,
 * read-only in-outs, defaults of TYPEs and STRUCT fields, and CONFIGURATION
 * globals, from the sources and from a library.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TYPES = `TYPE S1 : INT(-100..100); SU : USINT(1..250); SF : INT(0..32767); END_TYPE
`;
const POUS = `FUNCTION FO : INT VAR_OUTPUT o : SU; END_VAR o := 7; FO := 1; END_FUNCTION
FUNCTION FI : INT VAR_INPUT x : S1; END_VAR FI := x; END_FUNCTION
FUNCTION FF : INT VAR_INPUT x : SF; END_VAR FF := x; END_FUNCTION
FUNCTION FL : INT VAR_INPUT x : ARRAY[0..1] OF S1; END_VAR FL := x[1]; END_FUNCTION
FUNCTION FC : INT VAR_IN_OUT CONSTANT c : S1; END_VAR FC := c; END_FUNCTION
FUNCTION FU : INT VAR_OUTPUT o : UINT; END_VAR o := 65535; END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT x : S1; END_VAR
VAR v : INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT x1 : S1; END_VAR VAR_OUTPUT o : SU; END_VAR o := 7; M := x1; END_METHOD
METHOD PUBLIC C : INT VAR_IN_OUT CONSTANT c1 : S1; END_VAR C := c1; END_METHOD
PROPERTY PUBLIC P : S1 GET P := v; END_GET SET v := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("subrange stores and defaults — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-subrange-args-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Run each statement list as a CASE branch of its own on a new instance: "r" or the fault, per branch. */
  const runCases = (
    source: string,
    vars: string,
    cases: readonly string[],
    options: CompileOptions = {},
  ): string[] => {
    const body = cases.map((c, i) => `${i + 1}: ${c}`).join("\n");
    const result = compile(
      `${source}PROGRAM Main VAR k : INT; r : LINT; ${vars} END_VAR
CASE k OF
${body}
END_CASE;
END_PROGRAM
`,
      { headerFileName: "generated.hpp", ...options },
    );
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `subrange_args_${count++}`,
      mainCode: `
#include <iostream>
int main() {
    for (int k = 1; k <= ${cases.length}; ++k) {
        try { strucpp::Program_MAIN p; p.K = k; p.run(); std::cout << p.R << "|"; }
        catch (const std::exception& e) { std::string t = e.what(); std::cout << t.substr(0, t.find(" in MAIN")) << "|"; }
    }
    return 0;
}
`,
    })
      .trim()
      .split("|")
      .filter((l) => l !== "");
  };

  const VARS = `u8 : USINT; d : DINT; a : ARRAY[0..1] OF USINT; u : UINT := 65535; w : DINT := 65536; q : LREAL := -40000.5; h : LREAL := 40000.5; ok : LREAL := 7.9; i : INT := 400; s : S1 := 40; ad : ARRAY[0..1] OF DINT := [1, 65536]; b1 : FB; fo : DINT;`;

  const sources = { "from the sources": false, "from a library": true };
  for (const [label, fromLibrary] of Object.entries(sources)) {
    const setUp = (): [string, CompileOptions] => {
      if (!fromLibrary) return [TYPES + POUS, {}];
      const lib = compileStlib([{ source: TYPES + POUS, fileName: "l.st" }], {
        name: "LA",
        version: "1.0.0",
        namespace: "LA",
      });
      expect(lib.errors).toEqual([]);
      return ["", { libraries: [lib.archive] }];
    };

    it(`captures an output without checking the caller's old value (${label})`, () => {
      const [source, options] = setUp();
      expect(
        runCases(
          source,
          VARS,
          [
            "FO(o => u8); r := u8;",
            "FO(o => d); r := d;",
            "IF TRUE THEN FO(o => a[1]); END_IF; r := a[1];",
            "b1.M(x1 := 1, o => u8); r := u8;",
            "FO(EN := FALSE, o => u8); r := u8;",
            "r := FO(o => u8) + u8;",
          ],
          options,
        ),
      ).toEqual(["7", "7", "7", "7", "0", "8"]);
    });

    it(`checks an argument before it is cut to the base type (${label})`, () => {
      const [source, options] = setUp();
      const out = runCases(
        source,
        VARS,
        [
          "r := FI(u);",
          "r := FI(x := w);",
          "r := FF(q);",
          "r := FF(h);",
          "r := FF(ok);",
          "b1(x := u);",
          "r := b1.M(x1 := u);",
          "r := FL([1, u]);",
          "r := FL(ad);",
          "b1.P := u;",
          "b1.P := q;",
          "FU(o => b1.P);",
          "b1.P := ok; r := b1.P;",
          "r := FI(s + 1);",
        ],
        options,
      ).map((l) => l.toUpperCase());
      expect(out).toEqual([
        "VALUE 65535 OUTSIDE -100..100 STORED IN X",
        "VALUE 65536 OUTSIDE -100..100 STORED IN X",
        "VALUE -40000 OUTSIDE 0..32767 STORED IN X",
        "VALUE 40000 OUTSIDE 0..32767 STORED IN X",
        "7",
        "VALUE 65535 OUTSIDE -100..100 STORED IN X",
        "VALUE 65535 OUTSIDE -100..100 STORED IN X1",
        "VALUE 65535 OUTSIDE -100..100 STORED IN X",
        "VALUE 65536 OUTSIDE -100..100 STORED IN X",
        "VALUE 65535 OUTSIDE -100..100 STORED IN P",
        "VALUE -40000 OUTSIDE -100..100 STORED IN P",
        "VALUE 65535 OUTSIDE -100..100 STORED IN P",
        "7",
        "41",
      ]);
    });

    it(`checks a VAR_IN_OUT CONSTANT (${label})`, () => {
      const [source, options] = setUp();
      expect(
        runCases(
          source,
          VARS,
          [
            "r := FC(c := i);",
            "r := FC(c := w);",
            "r := b1.C(c1 := i);",
            "r := FC(c := s) + FC(c := 2);",
          ],
          options,
        ).map((l) => l.toUpperCase()),
      ).toEqual([
        "VALUE 400 OUTSIDE -100..100 STORED IN C",
        "VALUE 65536 OUTSIDE -100..100 STORED IN C",
        "VALUE 400 OUTSIDE -100..100 STORED IN C1",
        "42",
      ]);
      const refused = compile(
        `${source}PROGRAM Main VAR r : INT; b1 : FB; END_VAR r := FC(c := 200); r := b1.C(c1 := 300); END_PROGRAM`,
        options,
      );
      expect(refused.errors.map((e) => e.message.toUpperCase())).toEqual([
        "THE VALUE 200 IS OUTSIDE THE SUBRANGE -100..100 OF VAR_IN_OUT 'C'",
        "THE VALUE 300 IS OUTSIDE THE SUBRANGE -100..100 OF VAR_IN_OUT 'C1'",
      ]);
    });
  }

  it("checks an FB_init argument and a PROPERTY in an initializer before they are cut", () => {
    const profile = JSON.parse(
      fs.readFileSync(
        path.join(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as DialectProfile;
    const initBlock = `FUNCTION_BLOCK FN VAR v : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains, bInCopyCode : BOOL; x : S1; END_VAR v := x; END_METHOD
END_FUNCTION_BLOCK
`;
    const starts = (vars: string): string =>
      runCases(`${TYPES}${POUS}${initBlock}`, vars, ["r := 1;"], {
        dialectIO: nodeDialectIO,
        dialect: profile,
      }).join();
    expect(starts("u : UINT := 65535; n1 : FN(x := u);")).toBe(
      "Value 65535 outside -100..100 stored in X",
    );
    expect(starts("u : UINT := 65535; b2 : FB := (P := u);")).toBe(
      "Value 65535 outside -100..100 stored in P",
    );
  });

  const errorsOf = (source: string, options: CompileOptions = {}): string[] =>
    compile(source, options).errors.map((e) => e.message);
  const warningsOf = (source: string): string[] => {
    const result = compile(source);
    expect(result.errors).toEqual([]);
    return result.warnings.map((w) => w.message);
  };
  const CONSTANTS = `VAR_GLOBAL CONSTANT K : REAL := 400.7; KI : INT := 400.5; KL : LREAL := 2.5; END_VAR
`;
  const field = (type: string): string =>
    `${TYPES}${CONSTANTS}TYPE T : STRUCT f : ${type}; END_STRUCT END_TYPE
PROGRAM Main VAR v : T; END_VAR ; END_PROGRAM`;

  it("refuses a REAL constant outside the subrange it is stored in", () => {
    for (const [type, value] of [
      ["S1 := 400.0", 400],
      ["S1 := K", 400],
      ["S1 := KI", 400],
      ["S1 := -(K * 2.0)", -801],
      ["ARRAY[0..1] OF S1 := [K]", 400],
    ] as const) {
      for (const options of [{}, { strict: true }, { dialect: "iec-3" }]) {
        expect(errorsOf(field(type), options), type).toContain(
          `The initial value ${value} of 'f' is outside its subrange -100..100`,
        );
      }
    }
    expect(
      errorsOf(`${CONSTANTS}TYPE D : INT(-100..100) := 400.0; END_TYPE
PROGRAM Main VAR v : D; END_VAR ; END_PROGRAM`),
    ).toContain(
      "The initial value 400 of 'D' is outside its subrange -100..100",
    );
    expect(
      errorsOf(`${TYPES}${POUS}${CONSTANTS}PROGRAM Main VAR s : S1; r : INT; END_VAR
s := K; r := FI(-400.5); r := FI(100.9); END_PROGRAM`),
    ).toEqual([
      "The value 400 is outside the subrange -100..100 of 's'",
      "The value -400 is outside the subrange -100..100 of input 'x'",
    ]);
  });

  it("cuts a REAL default inside its subrange and checks a computed one when the STRUCT is set up", () => {
    const run = (type: string): string =>
      runCases(
        `${TYPES}${CONSTANTS}TYPE T : STRUCT f : ${type}; END_STRUCT END_TYPE
`,
        "v : T;",
        ["r := v.f;"],
      ).join();
    expect(run("S1 := 100.9")).toBe("100");
    expect(run("S1 := MIN(K, 7.9)")).toBe("7");
    expect(run("S1 := MAX(K, 7.9)")).toBe(
      "Value 400 outside -100..100 stored in T.F in T, line 3",
    );
  });

  it("checks a default that names a library's REAL constant", () => {
    const lib = compileStlib(
      [{ source: TYPES + CONSTANTS, fileName: "l.st" }],
      {
        name: "LA",
        version: "1.0.0",
        namespace: "LA",
      },
    );
    expect(lib.errors).toEqual([]);
    expect(
      runCases(
        `TYPE T : STRUCT f : S1 := KL; g : S1 := K; END_STRUCT END_TYPE
`,
        "v : T;",
        ["r := v.f;"],
        { libraries: [lib.archive] },
      ),
    ).toEqual(["Value 400 outside -100..100 stored in T.G in T, line 1"]);
  });

  it("refuses a CONFIGURATION's global set to a constant outside its subrange", () => {
    const config = (own: string, globals: string): string =>
      `${TYPES}${CONSTANTS}TYPE T : STRUCT f : S1; END_STRUCT END_TYPE
CONFIGURATION Conf ${own} VAR_GLOBAL ${globals} END_VAR
RESOURCE R ON PLC TASK T1(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P1 WITH T1 : Main; END_RESOURCE
END_CONFIGURATION
PROGRAM Main VAR r : INT; END_VAR r := 1; END_PROGRAM`;
    const said = (name: string): string =>
      `The initial value 400 of '${name}' is outside its subrange -100..100`;
    expect(
      errorsOf(
        config(
          "",
          "a : S1 := KI; b : ARRAY[0..1] OF S1 := [K]; c : T := (f := KI);",
        ),
      ),
    ).toEqual([said("a"), said("b"), said("c.f")]);
    expect(
      errorsOf(
        config("VAR_GLOBAL CONSTANT KO : INT := 400; END_VAR", "a : S1 := KO;"),
      ),
    ).toEqual([said("a")]);
    expect(errorsOf(config("", "a : S1 := KL;"))).toEqual([]);
  });

  it("warns of a named REAL constant in a list or initializer of a subrange", () => {
    const narrowed = "Implicit narrowing conversion from LREAL to INT";
    const program = (vars: string): string =>
      `${TYPES}${POUS}${CONSTANTS}TYPE T : STRUCT f : S1; END_STRUCT END_TYPE
PROGRAM Main VAR ${vars} END_VAR ; END_PROGRAM`;
    for (const vars of [
      "a : ARRAY[0..1] OF S1 := [KL];",
      "a : T := (f := KL);",
      "a : FB := (x := KL);",
    ]) {
      expect(
        warningsOf(program(vars)).filter((w) => w === narrowed),
        vars,
      ).toHaveLength(1);
    }
  });

  it("warns of a STRING cut in a call of an initial value and of a number passed to a BOOL", () => {
    const cut =
      "A STRING literal of 6 characters is longer than STRING(3): it is cut to 3";
    const bool =
      "The number 2 stored in a BOOL is TRUE, as every number but 0 is; write TRUE or FALSE";
    const FUNCTIONS = `FUNCTION L : INT VAR_INPUT x : STRING[3]; END_VAR L := LEN(x); END_FUNCTION
FUNCTION N : INT VAR_INPUT x : BOOL; END_VAR IF x THEN N := 1; END_IF; END_FUNCTION
`;
    expect(
      warningsOf(
        `${FUNCTIONS}PROGRAM Main VAR a : INT := L('abcdef'); END_VAR a := L('abc'); END_PROGRAM`,
      ),
    ).toEqual([cut]);
    expect(
      warningsOf(
        `${FUNCTIONS}PROGRAM Main VAR a : INT := N(2); END_VAR a := N(1); a := N(x := 2); END_PROGRAM`,
      ),
    ).toEqual([bool, bool]);
  });

  const TIMES = `VAR_GLOBAL CONSTANT KT : TIME := T#9ms; KS : STRING := 'abc'; N : S1 := 5; END_VAR
TYPE D : INT(-100..100) := T#7ms; A : S1; AD : S1 := T#8ms; U : UDINT(0..100); END_TYPE
TYPE T : STRUCT f : S1 := T#5ms; g : A := KT; h : AD; d1 : D; END_STRUCT END_TYPE
TYPE TU : STRUCT f : U := DT#1970-01-01-00:00:09; g : U := TOD#00:00:00.050; h : U := D#1970-01-01; END_STRUCT END_TYPE
TYPE TT : STRUCT f : TIME; END_STRUCT END_TYPE
`;

  it("converts a TIME, date or CHAR stored in a subrange, and a subrange stored in a TIME", () => {
    expect(
      runCases(
        `${TYPES}${POUS}${TIMES}VAR_GLOBAL ga : ARRAY[0..1] OF S1 := [T#4ms]; END_VAR
`,
        `v : T; w : T := (f := T#6ms); u : TU; a : ARRAY[0..1] OF S1 := [T#3ms, KT]; b : FB := (x := T#2ms); d1 : D; ad1 : AD; c : ARRAY[0..1] OF S1 := [CHAR#'A']; t1 : TT := (f := N); q : INT;`,
        [
          "r := v.f * 1000 + v.g * 100 + v.h * 10 + v.d1;",
          "r := w.f;",
          "r := u.f + u.g + u.h;",
          "r := a[0] * 10 + a[1];",
          "r := b.x;",
          "r := d1 * 10 + ad1;",
          "r := c[0];",
          "r := TIME_TO_LINT(t1.f);",
          "r := ga[0];",
        ],
      ),
    ).toEqual(["5987", "6", "59", "39", "2", "78", "65", "5", "4"]);
    expect(
      warningsOf(
        `${TYPES}TYPE T : STRUCT f : S1 := T#5ms; END_STRUCT END_TYPE
PROGRAM Main VAR v : T; END_VAR ; END_PROGRAM`,
      ),
    ).toEqual([
      "Cannot assign TIME to S1 without a conversion; use TIME_TO_INT",
    ]);
  });

  it("checks a converted TIME against the subrange", () => {
    expect(
      runCases(TYPES, "a : ARRAY[0..1] OF S1 := [T#500ms];", ["r := a[0];"]),
    ).toEqual(["Value 500 outside -100..100 stored in A"]);
  });

  it("refuses a STRING in a subrange, and under iec-3 a TIME", () => {
    const program = (decls: string, vars = ""): string =>
      `${TYPES}${POUS}VAR_GLOBAL CONSTANT KS : STRING := 'abc'; END_VAR
TYPE T : STRUCT f : S1; END_STRUCT END_TYPE
${decls}PROGRAM Main VAR ${vars} END_VAR ; END_PROGRAM`;
    for (const source of [
      program("", "v : T := (f := KS);"),
      program("", "v : ARRAY[0..1] OF S1 := ['abc'];"),
      program("", "v : FB := (x := KS);"),
      program(
        "TYPE V : STRUCT f : S1 := 'abc'; END_STRUCT END_TYPE\n",
        "v : V;",
      ),
    ]) {
      expect(errorsOf(source), source).toEqual(["Cannot assign STRING to S1"]);
    }
    expect(
      errorsOf(program("TYPE V : INT(1..5) := 'abc'; END_TYPE\n", "v : V;")),
    ).toEqual(["Cannot assign STRING to V"]);
    for (const options of [{ dialect: "iec-3" }, { strict: true }]) {
      expect(
        errorsOf(
          `${TYPES}PROGRAM Main VAR v : ARRAY[0..1] OF S1 := [T#5ms]; END_VAR ; END_PROGRAM`,
          options,
        ),
      ).toEqual([
        "Cannot assign TIME to S1 without a conversion; use TIME_TO_INT",
      ]);
    }
  });

  it("reads a value through a reference, a pointer or an enumeration before the check", () => {
    const REFS = `TYPE E : INT (e0, e50 := 50, e300 := 300); END_TYPE
FUNCTION FR : REFERENCE TO DINT VAR_INPUT p : POINTER TO DINT; END_VAR FR REF= p^; END_FUNCTION
`;
    expect(
      runCases(
        `${TYPES}${POUS}${REFS}`,
        "d : DINT := 9; big : DINT := 65536; q : REFERENCE TO DINT; pd : POINTER TO DINT; b1 : FB; e : E := E#e50; e3 : E := E#e300;",
        [
          "q REF= d; r := FI(q) + FI(FR(ADR(d))) + FL([1, FR(ADR(d))]) + FC(q);",
          "q REF= d; b1.P := q; r := b1.P; b1.P := FR(ADR(d)); r := r + b1.P;",
          "pd := ADR(d); b1.P := pd^; r := FI(pd^) + b1.P;",
          "b1.P := FR(ADR(big));",
          "b1.P := e; r := FI(e) + b1.P;",
          "b1.P := e3;",
        ],
      ),
    ).toEqual([
      "36",
      "18",
      "18",
      "Value 65536 outside -100..100 stored in P",
      "100",
      "Value 300 outside -100..100 stored in P",
    ]);
  });
});
