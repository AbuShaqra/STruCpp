// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A REAL output into an alias of an integer, defaults of types no variable has, constants and
 * operations that wrap, IL told from ST by its first instruction, and sources with CR line ends.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Parameters<typeof compile>[1];

const TWINCAT: Options = {
  dialect: "iec-3",
  features: (
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as { features: string[] }
  ).features,
};
const IEC3: Options = { dialect: "iec-3" };

const check = (source: string, options: Options = {}) => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  return {
    ...r,
    messages: r.errors.map((e) => e.message),
    warned: r.warnings.map((w) => w.message),
  };
};

describe("the default of a TYPE no variable has", () => {
  const F1 =
    "FUNCTION F1 : INT VAR_INPUT x : INT; END_VAR F1 := x; END_FUNCTION\n";
  const unused = (type: string) =>
    `${F1}TYPE ${type}; END_TYPE\nPROGRAM Main VAR a : INT; END_VAR a := 1; END_PROGRAM\n`;
  const used = (type: string) =>
    `${F1}TYPE ${type}; END_TYPE\nPROGRAM Main VAR v, w : AL; END_VAR END_PROGRAM\n`;

  for (const [type, message] of [
    ["AL : INT := F1()", "'F1' is missing required input: X"],
    ["AL : INT := 1 + F1()", "'F1' is missing required input: X"],
    [
      "AL : INT := UPPER_BOUND()",
      "'UPPER_BOUND' requires 2 argument(s), got 0",
    ],
    ["AL : INT := SHL(1, 2, 3)", "'SHL' requires 2 argument(s), got 3"],
    ["AL : INT := NOPE", "Undeclared variable 'NOPE'"],
    ["AL : INT := NOF(1)", "Undeclared function 'NOF'"],
    [
      "AL : ARRAY[0..1] OF INT := [F1(), 2]",
      "'F1' is missing required input: X",
    ],
    ["AL : ARRAY[0..1] OF INT := [NOPE, 2]", "Undeclared variable 'NOPE'"],
    ["AL : INT(1..5) := NOPE", "Undeclared variable 'NOPE'"],
    [
      "S : STRUCT m : INT; END_STRUCT; AL : S := (m := F1())",
      "'F1' is missing required input: X",
    ],
    [
      "S : STRUCT m : INT; END_STRUCT; AL : S := (m := NOPE)",
      "Undeclared variable 'NOPE'",
    ],
  ] as const) {
    it(`refuses ${type} once, as a variable of it does`, () => {
      for (const options of [{}, IEC3, TWINCAT]) {
        const { messages, warned } = check(unused(type), options);
        // TwinCAT compiles no TYPE that no PROGRAM uses: a warning there
        if (options === TWINCAT) {
          expect(messages).toEqual([]);
          expect(warned.filter((w) => w.startsWith(message))).toHaveLength(1);
        } else expect(messages).toEqual([message]);
        expect(check(used(type), options).messages).toEqual([message]);
      }
    });
  }

  it("takes a CONFIGURATION's global there, which a test file's variable can read", () => {
    const { messages } = check(`TYPE AL : INT := cg; END_TYPE
PROGRAM Main VAR a : INT; END_VAR a := 1; END_PROGRAM
CONFIGURATION C
VAR_GLOBAL cg : INT := 3; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`);
    expect(messages).toEqual([]);
  });

  it("takes calls, constants and enumeration values there", () => {
    const source = `${F1}VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
TYPE
  E : (ea, eb); E2 : (ea, ec);
  S : STRUCT a : INT; e : E; END_STRUCT;
  A1 : INT := F1(3) + K; A2 : E := ea; A3 : S := (a := F1(x := 2), e := ea);
  A4 : ARRAY[0..2] OF E := [2(ea), eb]; A5 : INT(1..5) := K; A6 : LREAL := SIN(1.0);
  A7 : UDINT := SIZEOF(S); A8 : E := E#ea;
END_TYPE
PROGRAM Main VAR a : INT; END_VAR a := 1; END_PROGRAM
`;
    for (const options of [{}, TWINCAT]) {
      expect(check(source, options).messages).toEqual([]);
    }
  });
});

describe("a constant a conversion cannot hold", () => {
  const VARS =
    "VAR i : INT; u : UINT; si : SINT; b : BYTE; di : DINT; l : LINT; dw : DWORD; t : TIME; d : DATE; m : DT; ld : LDT; END_VAR";
  const CONSTANTS =
    "VAR_GLOBAL CONSTANT CK : DINT := -70000; CW : WORD := 16#FFFF; CT : LTIME := LTIME#100d; CU : UINT := 16#FFFF; END_VAR";
  const warned = (statement: string, options: Options = {}) => {
    const r = check(
      `${CONSTANTS}\nPROGRAM Main ${VARS} ${statement} END_PROGRAM\n`,
      options,
    );
    expect(r.messages, statement).toEqual([]);
    return r.warned;
  };
  const wraps = (v: string, type: string, range: string) =>
    `The constant expression is ${v}, outside ${type} (${range}): it wraps`;
  const INT = "-32768..32767";
  const TIME = "T#0ms to T#49d17h2m47s295ms";

  for (const [statement, message] of [
    ["i := DINT_TO_INT(DINT#70000);", wraps("70000", "INT", INT)],
    ["i := TO_INT(70000);", wraps("70000", "INT", INT)],
    ["i := DINT_TO_INT(CK);", wraps("-70000", "INT", INT)],
    ["i := TO_INT(CK);", wraps("-70000", "INT", INT)],
    ["i := i + UINT_TO_INT(40000);", wraps("40000", "INT", INT)],
    ["u := INT_TO_UINT(-1);", wraps("-1", "UINT", "0..65535")],
    ["si := INT_TO_SINT(200);", wraps("200", "SINT", "-128..127")],
    [
      "t := LTIME_TO_TIME(LTIME#100d);",
      `LTIME#100D is outside the TIME range (${TIME}): it wraps`,
    ],
    [
      "t := TO_TIME(CT);",
      `LTIME#100D is outside the TIME range (${TIME}): it wraps`,
    ],
    [
      "t := LTIME_TO_TIME(LTIME#-1ms);",
      `LTIME#-1MS is outside the TIME range (${TIME}): it wraps`,
    ],
    [
      "d := LDATE_TO_DATE(LDATE#1950-1-1);",
      "LDATE#1950-1-1 is outside the DATE range (D#1970-01-01 to D#2106-02-07): it wraps",
    ],
    [
      "m := LDT_TO_DT(LDT#2200-1-1-0:0:0);",
      "LDT#2200-1-1-0:0:0 is outside the DT range (DT#1970-01-01-00:00:00 to DT#2106-02-07-06:28:15): it wraps",
    ],
    [
      "l := LDATE_TO_LINT(LDATE#9999-12-31);",
      "LDATE#9999-12-31 is 253402214400000000000 as a number, outside LINT (-9223372036854775808..9223372036854775807): it wraps",
    ],
    [
      "i := TIME_TO_INT(T#40s);",
      `T#40S is 40000 as a number, outside INT (${INT}): it wraps`,
    ],
    [
      "t := DINT_TO_TIME(-5);",
      "-5 is outside the TIME range (0..4294967295 as a number): it wraps",
    ],
    [
      "t := LINT_TO_TIME(5000000000);",
      "5000000000 is outside the TIME range (0..4294967295 as a number): it wraps",
    ],
  ] as const) {
    it(`warns once for ${statement}`, () => {
      for (const options of [{}, IEC3, TWINCAT]) {
        expect(warned(statement, options)).toEqual([message]);
      }
    });
  }

  it("says nothing of a value that fits, a bit pattern, a bit string or a REAL", () => {
    for (const statement of [
      "i := DINT_TO_INT(DINT#7);",
      "i := TO_INT(CW);",
      "i := WORD_TO_INT(16#FFFF);",
      "i := UINT_TO_INT(CU);",
      "i := UINT_TO_INT(16#FFFF);",
      "b := INT_TO_BYTE(300);",
      "i := REAL_TO_INT(70000.0);",
      "i := DINT_TO_INT(di);",
      "l := LDATE_TO_LINT(LDATE#2000-1-1);",
      "t := LTIME_TO_TIME(LTIME#40d);",
      "t := UDINT_TO_TIME(4294967295);",
      "dw := TIME_TO_DWORD(T#49d);",
      "dw := DATE_TO_DWORD(D#2106-1-1);",
      "d := LDT_TO_DATE(LDT#2100-1-1-0:0:0);",
    ]) {
      expect(warned(statement), statement).toEqual([]);
    }
  });

  it("warns in an initial value and a default too, once for each place", () => {
    const { messages, warned: all } = check(`
TYPE S : STRUCT a : INT := DINT_TO_INT(DINT#70000); END_STRUCT; AL : INT := DINT_TO_INT(70001); END_TYPE
VAR_GLOBAL g : INT := DINT_TO_INT(DINT#70002); END_VAR
PROGRAM Main VAR i : INT := DINT_TO_INT(DINT#70003); s1, s2 : S; a1, a2 : AL; END_VAR END_PROGRAM
`);
    expect(messages).toEqual([]);
    expect(all).toEqual(
      ["70000", "70001", "70002", "70003"].map((v) => wraps(v, "INT", INT)),
    );
  });
});

describe("arithmetic a constant makes wider than its target", () => {
  const PROPERTY =
    "PROPERTY PUBLIC P : DINT GET P := n; END_GET SET n := P; END_SET END_PROPERTY";
  const program = (statement: string, property = PROPERTY) => `
TYPE AL : DINT; ST1 : STRUCT m : DINT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB VAR_INPUT q : DINT; END_VAR VAR n : DINT; END_VAR
${property}
END_FUNCTION_BLOCK
FUNCTION F : DINT VAR_INPUT a : DINT; END_VAR F := a; END_FUNCTION
PROGRAM Main VAR x : DINT; l : LINT; i : INT; u : UDINT; ul : ULINT; lr : LREAL; b : BOOL; si : SINT;
  a : AL; s : ST1; r : ARRAY[0..1] OF DINT; f1 : FB; END_VAR
${statement}
END_PROGRAM
`;
  const from = (type: string, to: string) => [
    `Implicit narrowing conversion from ${type} to ${to}`,
  ];
  for (const [statement, expected] of [
    ["x := l;", from("LINT", "DINT")],
    ["x := MAX(x, l);", from("LINT", "DINT")],
    ["x := x + 10000000000;", from("LINT", "DINT")],
    ["x := 10000000000 - x;", from("LINT", "DINT")],
    ["x := -(x * 10000000000);", from("LINT", "DINT")],
    ["x := x + 1 + 10000000000;", from("LINT", "DINT")],
    ["x := 10000000000 / x;", from("LINT", "DINT")],
    ["x := x + 2147483648;", from("LINT", "DINT")],
    ["x := MAX(x + 10000000000, 1);", from("LINT", "DINT")],
    ["x := SEL(b, 1, x + 10000000000);", from("LINT", "DINT")],
    ["i := i + 70000;", from("DINT", "INT")],
    ["u := u + 10000000000;", from("LINT", "UDINT")],
    ["a := a + 10000000000;", from("LINT", "DINT")],
    ["s.m := x + 10000000000;", from("LINT", "DINT")],
    ["r[0] := x + 10000000000;", from("LINT", "DINT")],
    ["x := F(x + 10000000000);", from("LINT", "DINT")],
    ["f1(q := x + 10000000000);", from("LINT", "DINT")],
    ["f1.P := x + 10000000000;", from("LINT", "DINT")],
  ] as const) {
    it(`warns once for ${statement}`, () => {
      for (const options of [{}, IEC3, TWINCAT]) {
        // Under iec-3 a FUNCTION_BLOCK has no PROPERTY
        if (options === IEC3 && statement.startsWith("f1.P")) continue;
        const property = options === IEC3 ? "" : PROPERTY;
        const r = check(program(statement, property), options);
        expect(r.messages).toEqual([]);
        expect(r.warned).toEqual(expected);
      }
    });
  }

  it("says nothing where the result fits or the target is as wide", () => {
    for (const statement of [
      "x := x + 1;",
      "x := x - 2147483648;",
      "x := x / 10000000000;",
      "x := x MOD 10000000000;",
      "x := x + (10000000000 - 9999999999);",
      "x := x + 16#FFFFFFFF;",
      "l := x + 10000000000;",
      "ul := u + 10000000000;",
      "u := u + 4000000000;",
      "u := u - 1;",
      "u := u + (-1);",
      "lr := lr + 10000000000;",
      "b := x + 10000000000 > 5;",
      "x := LINT_TO_DINT(x + 10000000000);",
      "x := MAX(x + 1, 5);",
    ]) {
      const r = check(program(statement));
      expect(r.messages, statement).toEqual([]);
      expect(r.warned, statement).toEqual([]);
    }
  });
});

describe("a source with lone CR line ends", () => {
  const source = (text: string, end: string) => text.replace(/\n/g, end);
  for (const [name, end] of [
    ["CR", "\r"],
    ["CR LF", "\r\n"],
    ["LF", "\n"],
  ] as const) {
    it(`names what the user wrote, at its place (${name})`, () => {
      const st = source(
        "PROGRAM Main // Nope\nVAR\n  Kx : BOOL; // Nope\n  Ab_c : Unknown_T;\nEND_VAR\nKx := Nope;\nKx := 'Nope';\nEND_PROGRAM\n",
        end,
      );
      const { errors } = check(st);
      expect(errors.map((e) => [e.message, e.line, e.column])).toContainEqual([
        "Undeclared variable 'Nope'",
        6,
        7,
      ]);
      expect(errors.map((e) => e.message).join("\n")).toContain("Unknown_T");
    });

    it(`locates a refused declared name (${name})`, () => {
      const st = source(
        "PROGRAM Main // a__b\nVAR\n  a__b : BOOL;\nEND_VAR\na__b := TRUE;\nEND_PROGRAM\n",
        end,
      );
      const { errors } = check(st, IEC3);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0]!.message).toContain("a__b");
      expect([errors[0]!.line, errors[0]!.column]).toEqual([3, 3]);
    });

    it(`reads an attribute after a line comment (${name})`, () => {
      const st = source(
        "TYPE\n{attribute 'qualified_only'}\n// the colors\nCo : (red, green);\nEND_TYPE\nPROGRAM Main VAR c : Co; END_VAR\nc := red;\nEND_PROGRAM\n",
        end,
      );
      expect(check(st).messages.join("\n")).toMatch(/red/i);
      expect(check(st.replace(":= red", ":= Co.red")).messages).toEqual([]);
    });
  }
});

describe.skipIf(!hasGpp)("values", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-oad-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** `names` of Main after one run. */
  const run = (
    source: string,
    names: readonly string[],
    options: Options = {},
  ): Record<string, number> => {
    const r = check(source, options);
    expect(r.messages).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `oad_${count++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  ${names.map((n) => `std::cout << static_cast<long long>(p.${n.toUpperCase()}) << "\\n";`).join("\n  ")}
}`,
    });
    const values = out.trim().split("\n").map(Number);
    return Object.fromEntries(names.map((n, i) => [n, values[i]!]));
  };

  it("saturates a REAL output in an alias of an integer at every kind of target", () => {
    const source = `
TYPE AI : INT; AAI : AI; AB : BYTE; ST1 : STRUCT m : AI; END_STRUCT; AR : ARRAY[0..1] OF AI; END_TYPE
VAR_GLOBAL ga : AI; END_VAR
FUNCTION_BLOCK FB VAR_INPUT EN : BOOL := TRUE; END_VAR VAR_OUTPUT o : REAL := 40000.5; END_VAR
METHOD PUBLIC M : INT VAR_OUTPUT q : LREAL; END_VAR q := -70000.0; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK H VAR a : AI; END_VAR
PROPERTY PUBLIC P : AI GET P := a; END_GET SET a := P; END_SET END_PROPERTY
METHOD PUBLIC G : INT G := a; END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT VAR_OUTPUT q : REAL; END_VAR q := 40000.5; END_FUNCTION
PROGRAM Main
VAR_EXTERNAL ga : AI; END_VAR
VAR plain : INT; a, b, c, d, e : AI; aa : AAI; ab1 : AB; s : ST1; r : AR; f1 : FB; f2 : ARRAY[0..1] OF FB;
  h1, h2 : H; x, m, el, p1, p2, g1, g2 : INT; p : POINTER TO AI; END_VAR
f1(o => plain); f1(o => a); f1(EN := TRUE, o => aa); f1(o => ab1); f1(o => s.m); f1(o => r[1]);
f1(o => h1.P); p := ADR(d); f1(o => p^); f2[1](o => e);
x := F(q => b); x := f1.M(q => c); x := F(q => h2.P);
f1(o => ga); g1 := ga; ga := 0; x := F(q => ga); g2 := ga;
m := s.m; el := r[1]; p1 := h1.G(); p2 := h2.G();
END_PROGRAM
`;
    for (const options of [{}, TWINCAT]) {
      const high = 32767;
      expect(
        run(
          source,
          [
            "plain",
            "a",
            "aa",
            "ab1",
            "m",
            "el",
            "p1",
            "d",
            "e",
            "b",
            "c",
            "p2",
            "g1",
            "g2",
          ],
          options,
        ),
      ).toEqual({
        plain: high,
        a: high,
        aa: high,
        ab1: 255,
        m: high,
        el: high,
        p1: high,
        d: high,
        e: high,
        b: high,
        c: -32768,
        p2: high,
        g1: high,
        g2: high,
      });
    }
  });

  it("reads IL whose first operand starts with a dot or a bracket", () => {
    const main = (body: string) =>
      `VAR_GLOBAL k : INT := 7; END_VAR
PROGRAM Main
VAR v : ARRAY[0..1] OF INT; n : INT; END_VAR
${body}
END_PROGRAM
`;
    expect(run(main("LD .k\nADD 1\nST n"), ["n"], TWINCAT)).toEqual({ n: 8 });
    expect(run(main("start: LD .k\nST n"), ["n"], TWINCAT)).toEqual({ n: 7 });
    for (const options of [{}, TWINCAT]) {
      expect(
        run(
          main("LD [1,\n 2]\nST v\nLD v[1]\nST n".replace("\n 2", "2")),
          ["n"],
          options,
        ),
      ).toEqual({ n: 2 });
    }
  });

  it("reads ST on a variable named as an IL operator as ST", () => {
    const source = `
FUNCTION_BLOCK FB VAR_INPUT x : INT; a : ARRAY[0..2] OF INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT q : INT; END_VAR x := q; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR S : FB; n : INT; END_VAR
S .M(
  q := 4);
S
  .a[
  1]
  := S.x + 1;
n := S.a[1];
END_PROGRAM
`;
    expect(run(source, ["n"])).toEqual({ n: 5 });
  });
});
