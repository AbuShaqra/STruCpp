// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Values that were lost or failed in g++: an IL call whose result is dropped,
 * ends of a FOR loop, powers of integers, constants past DINT in a standard
 * function, and the address of an unbound REFERENCE TO.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions, CompileResult } from "../../src/types.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const DIALECTS: ReadonlyArray<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", { features: TWINCAT }],
];

function library(source: string): StlibArchive {
  const built = compileStlib([{ fileName: "LA.st", source }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
}

function build(
  source: string,
  options: Partial<CompileOptions> = {},
): CompileResult {
  return compile(source, { headerFileName: "generated.hpp", ...options });
}

const errorsOf = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] => build(source, options).errors.map((e) => e.message);

const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} r : ARRAY[0..9] OF DINT; END_VAR\n${body}\nEND_PROGRAM\n`;

interface Case {
  name: string;
  /** Compiled with the program, and once more as a library of its own. */
  shared?: string;
  program: string;
  expected: string;
  /** Profiles it runs under; all of DIALECTS by default. */
  only?: string[];
}

const CASES: Case[] = [
  {
    name: "an IL call whose result is dropped",
    shared: `VAR_GLOBAL g : DINT; END_VAR
FUNCTION F : INT VAR_INPUT a : INT; END_VAR VAR_EXTERNAL g : DINT; END_VAR
g := g * 10 + a; F := a + 1;
END_FUNCTION
FUNCTION_BLOCK Cnt VAR_EXTERNAL g : DINT; END_VAR g := g * 10 + 9; END_FUNCTION_BLOCK
FUNCTION_BLOCK Straight
VAR_OUTPUT o : DINT; p : INT; END_VAR
VAR c : Cnt; END_VAR
VAR_EXTERNAL g : DINT; END_VAR
LD 7
F
CAL c
LD g
ST o
LD 1
F
F
ADD( 3
F
)
LD 2
F
ST p
LDN TRUE
END_FUNCTION_BLOCK
FUNCTION_BLOCK Jumps
VAR_INPUT x : INT; END_VAR
VAR_EXTERNAL g : DINT; END_VAR
LD 4
F
LD x
GT 0
JMPC Over
LD 5
F
JMP Done
Over: LD 6
F
Done: LD 8
F
END_FUNCTION_BLOCK
`,
    program: `PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR s : Straight; j : Jumps; r : ARRAY[0..9] OF DINT; END_VAR
s(); r[0] := s.o; r[1] := s.p; r[2] := g; g := 0;
j(x := 1); r[3] := g; g := 0; j(x := 0); r[4] := g;
END_PROGRAM
`,
    expected: "79 3 791232 468 458",
  },
  {
    name: "a FOR end of 2**63 and above",
    shared: `FUNCTION F : INT
VAR u : ULINT; n : INT; END_VAR
FOR u := 0 TO 18446744073709551615 DO n := n + 1; IF n = 3 THEN EXIT; END_IF; END_FOR;
F := n;
END_FUNCTION
`,
    program: main(
      "u : ULINT;",
      `r[0] := F();
FOR u := 0 TO 9223372036854775808 DO r[1] := r[1] + 1; IF r[1] = 4 THEN EXIT; END_IF; END_FOR;
FOR u := 0 TO 9223372036854775807 + 1 DO r[2] := r[2] + 1; IF r[2] = 4 THEN EXIT; END_IF; END_FOR;
FOR u := 9223372036854775806 TO 9223372036854775810 DO r[3] := r[3] + 1; END_FOR;
FOR u := 18446744073709551615 TO 18446744073709551612 BY -1 DO r[4] := r[4] + 1; END_FOR;
FOR u := 3 TO 0 BY -1 DO r[5] := r[5] + 1; IF r[5] = 4 THEN EXIT; END_IF; END_FOR;
`,
    ),
    expected: "3 4 4 5 4 4",
  },
  {
    name: "a FOR end of 2**63 and above for an LWORD",
    program: main(
      "w : LWORD;",
      `FOR w := 0 TO 18446744073709551615 DO r[0] := r[0] + 1; IF r[0] = 4 THEN EXIT; END_IF; END_FOR;
FOR w := 0 TO 16#8000_0000_0000_0000 DO r[1] := r[1] + 1; IF r[1] = 4 THEN EXIT; END_IF; END_FOR;`,
    ),
    expected: "4 4",
    only: ["default", "TwinCAT"],
  },
  {
    name: "a comparison or a logic operation as the end of a FOR",
    program: main(
      "i, n : INT := 1; b : BOOL; w : WORD; six : WORD := 6; three : WORD := 3;",
      `FOR i := 0 TO n = 1 DO r[0] := r[0] + 1; END_FOR;
FOR i := 0 TO n = 0 DO r[1] := r[1] + 1; END_FOR;
FOR i := 1 TO n > 1 BY -1 DO r[2] := r[2] + 1; END_FOR;
FOR i := 0 TO (n = 1) OR b DO r[3] := r[3] + 1; END_FOR;
FOR w := 0 TO six AND three DO r[4] := r[4] + 1; END_FOR;
FOR w := 0 TO six XOR three DO r[5] := r[5] + 1; END_FOR;
FOR w := 0 TO six OR three BY 2 DO r[6] := r[6] + 1; END_FOR;`,
    ),
    expected: "2 1 2 2 3 6 4",
    only: ["default", "TwinCAT"],
  },
  {
    name: "EXPT of two integers as `**`",
    shared: `TYPE S : STRUCT a : INT := EXPT(2, 3); u : UDINT := EXPT(2, 3); x : LREAL := EXPT(2, -1); END_STRUCT; END_TYPE
FUNCTION F : UDINT VAR_INPUT u : UDINT; w : WORD; END_VAR
F := EXPT(u, 2) + WORD_TO_UDINT(w OR EXPT(2, 3));
END_FUNCTION
FUNCTION G : LREAL VAR_INPUT x : LREAL; END_VAR G := x * 100.0; END_FUNCTION
`,
    program: main(
      "i : INT := 13; two : INT := 2; u : UDINT := EXPT(2, 4); s : S;",
      `r[0] := i MOD EXPT(2, 3);
r[1] := UDINT_TO_DINT(F(3, 1));
r[2] := UDINT_TO_DINT(u) + s.a + UDINT_TO_DINT(s.u);
u := EXPT(2, 3); r[3] := UDINT_TO_DINT(u);
r[4] := (EXPT(two, 3)) MOD 3 - EXPT(IN2 := 2, IN1 := two);
CASE EXPT(two, 2) OF 4: r[5] := 1; END_CASE;
r[6] := LREAL_TO_DINT(G(EXPT(two, -1)) + G(s.x));
r[7] := i MOD EXPT(two, 3);`,
    ),
    expected: "5 18 32 8 -2 1 100 5",
  },
  {
    name: "a power in a list and as the selector of a CASE",
    shared: `TYPE A2 : ARRAY[0..1] OF INT := [2 ** 3, EXPT(3, 2)]; S : STRUCT f : INT; b : ARRAY[0..1] OF INT := [2 ** 4, 1]; END_STRUCT; END_TYPE
`,
    program: main(
      "a : A2; b : ARRAY[0..1] OF INT := [EXPT(2, 3), 2 ** 2]; s : S := (f := 2 ** 5); x : ARRAY[0..1] OF LREAL := [2 ** -1, 1]; i : INT := 2;",
      `r[0] := a[0] + a[1]; r[1] := b[0] + b[1]; r[2] := s.f + s.b[0];
r[3] := LREAL_TO_DINT(x[0] * 100.0);
CASE i ** 2 OF 4: r[4] := 1; END_CASE;`,
    ),
    expected: "17 12 48 50 1",
  },
  {
    name: "a constant past DINT in a standard function",
    shared: `TYPE S : STRUCT f : LINT := MUL(100000, 100000); g : LINT := ADD(4000000000, 6000000000); a : ARRAY[0..1] OF LINT := [MUL(100000, 100000), 1]; END_STRUCT; END_TYPE
FUNCTION F : LINT VAR_INPUT l : LINT; END_VAR F := l / 100000; END_FUNCTION
`,
    program: main(
      "x : DINT := 1; s : S; a : ARRAY[0..1] OF LINT := [MUL(100000, 100000), 1]; k : INT := 1; u : UDINT := 1;",
      `r[0] := LINT_TO_DINT(F(MAX(x, 100000 * 100000)));
r[1] := LINT_TO_DINT(F(MIN(x, -100000 * 100000)));
r[2] := LINT_TO_DINT(F(LIMIT(100000 * 100000, x, 100000 * 100001)));
r[3] := LINT_TO_DINT(F(MUX(k, x, 100000 * 100000)));
r[4] := LINT_TO_DINT(F(s.f)); r[5] := LINT_TO_DINT(F(s.g));
r[6] := LINT_TO_DINT(F(s.a[0])); r[7] := LINT_TO_DINT(F(a[0]));
IF LT(x, 100000 * 100000) AND GT(100000 * 100000, x) AND NOT EQ(1410065408, 100000 * 100000) THEN r[8] := 1; END_IF;
u := MAX(u, 2000000000 * 2); r[9] := UDINT_TO_DINT(u / 100000);`,
    ),
    expected:
      "100000 -100000 100000 100000 100000 100000 100000 100000 1 40000",
  },
  {
    name: "ADR of an unbound and of a bound REFERENCE TO",
    shared: `TYPE S : STRUCT f : REFERENCE TO INT; n : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK Base VAR_INPUT ri : REFERENCE TO INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Kb EXTENDS Base
VAR own : REFERENCE TO INT; END_VAR
VAR_OUTPUT n : INT; END_VAR
VAR p : POINTER TO INT; END_VAR
p := ADR(ri); IF p = 0 THEN n := 1; ELSE n := p^; END_IF;
p := ADR(THIS.own); IF p = 0 THEN n := n + 10; END_IF;
END_FUNCTION_BLOCK
FUNCTION IsNull : DINT VAR_INPUT p : POINTER TO INT; END_VAR IsNull := SEL(p = 0, 0, 1); END_FUNCTION
`,
    program: main(
      `k : Kb; s : S; a : ARRAY[0..1] OF REFERENCE TO INT; rr : REFERENCE TO INT; p : POINTER TO INT; i : INT := 4;
rt : REFERENCE TO STRING; pt : POINTER TO STRING; rs : REFERENCE TO S; ps : POINTER TO S; ra : REFERENCE TO ARRAY[0..2] OF INT; pa : POINTER TO ARRAY[0..2] OF INT;`,
      `p := ADR(rr); r[0] := IsNull(p);
p := ADR(s.f); r[1] := IsNull(p);
p := ADR(a[1]); r[2] := IsNull(p);
pt := ADR(rt); ps := ADR(rs); pa := ADR(ra); IF pt = 0 AND ps = 0 AND pa = 0 THEN r[3] := 1; END_IF;
k(); r[4] := k.n;
rr REF= i; s.f REF= i; a[1] REF= i;
p := ADR(rr); r[5] := p^; p := ADR(s.f); r[6] := p^; p := ADR(a[1]); p^ := 7; r[7] := i;
k(ri := i); r[8] := k.n; r[9] := IsNull(ADR(rr));`,
    ),
    expected: "1 1 1 1 11 4 4 7 17 0",
    only: ["default", "TwinCAT"],
  },
  {
    name: "NULL selected for a REF_TO",
    program: main(
      "q : REF_TO INT; a : ARRAY[0..1] OF REF_TO INT; i : INT; g : BOOL;",
      `q := REF(i); q := SEL(g, NULL, NULL); IF q = NULL THEN r[0] := 1; END_IF;
q := REF(i); q := MUX(i, NULL, NULL, NULL); IF q = NULL THEN r[1] := 1; END_IF;
a[1] := REF(i); a[1] := SEL(g, SEL(g, NULL, NULL), NULL); IF a[1] = NULL THEN r[2] := 1; END_IF;`,
    ),
    expected: "1 1 1",
  },
  {
    name: "an LWORD compared with a pointer to a signed integer",
    program: main(
      "p : POINTER TO INT; i : INT; w : LWORD;",
      `p := ADR(i); w := p; IF w = p AND p = w AND NOT (w < p) THEN r[0] := 1; END_IF;
w := w + 1; IF w > p AND p < w THEN r[1] := 1; END_IF;`,
    ),
    expected: "1 1",
    only: ["default", "TwinCAT"],
  },
  {
    name: "enumerations to text, and a minus before a negative literal",
    shared: `TYPE E : (k1, k2 := 7); END_TYPE
FUNCTION F : LTIME VAR_INPUT t : LTIME; END_VAR F := t; END_FUNCTION
`,
    program: main(
      "e : E := k2; s : STRING; w : WSTRING; i : INT; x : LREAL;",
      `s := INT_TO_STRING(e); r[0] := STRING_TO_DINT(s);
w := INT_TO_WSTRING(e); r[1] := WSTRING_TO_DINT(w);
w := TO_WSTRING(e); r[2] := WSTRING_TO_DINT(w);
r[3] := LTIME_TO_DINT(F(-LTIME#-5us)); i := -INT#-5; r[4] := i;
x := -LREAL#-5.0; r[5] := LREAL_TO_DINT(x); r[6] := 3 - (-DINT#-5);`,
    ),
    expected: "7 7 7 5000 5 5 -2",
    only: ["default", "TwinCAT"],
  },
  {
    name: "ADR of a REFERENCE TO in an initial value",
    shared: `TYPE S : STRUCT f : REFERENCE TO INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK Kb
VAR_INPUT ri : REFERENCE TO INT; END_VAR
VAR p : POINTER TO INT := ADR(ri); END_VAR
VAR_OUTPUT o : INT; END_VAR
IF p = 0 THEN o := 1; END_IF;
END_FUNCTION_BLOCK
`,
    program: main(
      `p : POINTER TO INT := ADR(rr); rr : REFERENCE TO INT; i : INT := 4; rb : REFERENCE TO INT REF= i; q : POINTER TO INT := ADR(rb);
s : S; ps : POINTER TO INT := ADR(s.f); k : Kb; a : ARRAY[0..1] OF POINTER TO INT := [ADR(rr), 0];`,
      `IF p = 0 THEN r[0] := 1; END_IF; r[1] := q^; IF ps = 0 THEN r[2] := 1; END_IF;
k(); r[3] := k.o; IF a[0] = 0 THEN r[4] := 1; END_IF;`,
    ),
    expected: "1 4 1 1 1",
    only: ["default", "TwinCAT"],
  },
];

describe("Refusals and messages", () => {
  const BLOCK = `TYPE S : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK Kb
VAR b : BOOL; END_VAR
METHOD PUBLIC M END_METHOD
END_FUNCTION_BLOCK
FUNCTION Fs : INT VAR_IN_OUT s : S; END_VAR Fs := s.a; END_FUNCTION
`;
  const VARS =
    "k, k2 : Kb; s, t : S; b : BOOL; x : LREAL; q : STRING; i : INT; w : WSTRING; a : ARRAY[0..1] OF INT;";
  const over = (op: string, type: string): string =>
    `Operator '${op}' does not apply to ${type}`;
  const bound = (type: string): string =>
    `VAR_IN_OUT 'S' of type S cannot be bound to a variable of type ${type}`;

  it.each([
    ["IF k + 1 > 0 THEN ; END_IF;", over("+", "Kb")],
    ["k := k + k2;", over("+", "Kb")],
    ["x := 2.0 / k;", over("/", "Kb")],
    ["IF -k < 3 THEN ; END_IF;", over("-", "Kb")],
    ["b := NOT k;", over("NOT", "Kb")],
    ["b := k AND TRUE;", over("AND", "Kb")],
    ["s := s + t;", over("+", "S")],
    ["r[0] := s * 2;", over("*", "S")],
    ["r[0] := Fs(q);", bound("STRING")],
    ["r[0] := Fs(w);", bound("WSTRING")],
    ["r[0] := Fs(i);", bound("INT")],
    ["r[0] := Fs(a);", bound("ARRAY[0..1] OF INT")],
  ])("refuses %s", (body, message) => {
    for (const [, options] of DIALECTS.slice(0, 2)) {
      expect(errorsOf(BLOCK + main(VARS, body), options)).toEqual([message]);
    }
  });

  it("refuses the own instance as an operand", () => {
    const own = `FUNCTION_BLOCK Kb VAR b : BOOL; END_VAR
b := (THIS^ + 1) > 0; b := THIS^ = THIS^;
END_FUNCTION_BLOCK
`;
    const errors = errorsOf(own + main("k : Kb;", "k();"));
    expect(errors).toHaveLength(2);
    expect(errors[0]).toBe(over("+", "Kb"));
    expect(errors[1]).toMatch(/^'THIS' is an instance of FUNCTION_BLOCK 'Kb'/);
  });

  it("reports a METHOD or ACTION without parentheses once", () => {
    expect(errorsOf(BLOCK + main(VARS, "k.M;"))).toEqual([
      "'M' is a METHOD of 'Kb', not a variable: call it with 'M(...)'",
    ]);
    const act = BLOCK.replace(
      "END_FUNCTION_BLOCK",
      "ACTION Act b := TRUE; END_ACTION\nEND_FUNCTION_BLOCK",
    );
    expect(errorsOf(act + main(VARS, "k.Act;"))).toEqual([
      "'Act' is an ACTION of 'Kb', not a variable: call it as a statement with 'ACT()'",
    ]);
    // Another syntax error stays
    expect(errorsOf(BLOCK + main(VARS, "k.M; k.b;"))).toHaveLength(2);
  });

  it.each(["SUPER^();", "SUPER();", "SUPER^.M();"])(
    "says where SUPER exists: %s",
    (body) => {
      expect(errorsOf(main("", body))).toEqual([
        "SUPER exists only in a FUNCTION_BLOCK, which has instances",
      ]);
    },
  );

  it("does not take a pointer for the integer it points to", () => {
    const vars = "p : POINTER TO INT; w : LWORD; b : BOOL; l : LINT;";
    const warnings = (body: string): string[] =>
      build(main(vars, body)).warnings.map((e) => e.message);
    expect(warnings("b := w = p; b := p <> w; b := w < p;")).toEqual([]);
    expect(warnings("b := w = p^;")).toHaveLength(1);
    expect(warnings("b := w = l;")).toHaveLength(1);
  });
});

describe.skipIf(!hasGpp)("Powers, loop ends and addresses (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-powers-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** What the first elements of `r` of PROGRAM Main hold after a cycle. */
  const run = (r: CompileResult, testName: string, count: number): string => {
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << p.R[i].get() << " ";
}
`,
    }).trim();
  };

  describe.each(CASES.map((c, i) => ({ ...c, id: `c${i}` })))(
    "$name",
    ({ shared = "", program, expected, only, id }) => {
      const count = expected.split(" ").length;
      const profiles = DIALECTS.filter(([d]) => only?.includes(d) ?? true);
      it.each(profiles)(
        "under %s",
        (dialect, options) => {
          const r = build(shared + program, options);
          expect(run(r, `${id}${dialect.replace("-", "")}`, count)).toBe(
            expected,
          );
        },
        60_000,
      );
      it.skipIf(shared === "")(
        "from a library",
        () => {
          const r = build(program, { libraries: [library(shared)] });
          expect(run(r, `${id}l`, count)).toBe(expected);
        },
        60_000,
      );
    },
  );

  it.each([
    ["read", "r[0] := rr;"],
    ["written", "rr := 3;"],
  ])("keeps the fault of an unbound REFERENCE TO %s", (name, body) => {
    const r = build(main("rr : REFERENCE TO INT;", body));
    expect(() => run(r, `fault_${name}`, 1)).toThrow(
      /Unbound REFERENCE TO rr in MAIN/,
    );
  });
});
