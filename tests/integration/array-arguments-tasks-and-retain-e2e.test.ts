/**
 * E2E: values given to ARRAY[*] and STRUCT parameters, library blocks two
 * tasks run, the qualifiers of a file-level VAR_GLOBAL, forcing from a
 * source-level debugger, the retain table in flash, and the messages of a few
 * conversions.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

type Options = Parameters<typeof compile>[1];

const errorsOf = (source: string, options: Options = {}): string[] =>
  compile(source, options).errors.map((e) => e.message);
const warningsOf = (source: string, options: Options = {}): string[] =>
  compile(source, options).warnings.map((e) => e.message);

const ARRAY_PARAMETERS = `TYPE
  S1 : STRUCT m : INT; END_STRUCT;
  Open : ARRAY[*] OF INT;
END_TYPE
FUNCTION FV : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
FV := a[LOWER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FN : INT
VAR_INPUT a : Open; END_VAR
FN := a[UPPER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FF : INT
VAR_INPUT a : ARRAY[0..1] OF INT; END_VAR
FF := a[1];
END_FUNCTION
FUNCTION FIO : INT
VAR_IN_OUT a : ARRAY[*] OF INT; END_VAR
FIO := a[LOWER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FC : INT
VAR_IN_OUT CONSTANT a : ARRAY[*] OF INT; END_VAR
FC := a[LOWER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FCF : INT
VAR_IN_OUT CONSTANT a : ARRAY[0..1] OF INT; END_VAR
FCF := a[0];
END_FUNCTION
FUNCTION FST : INT
VAR_IN_OUT CONSTANT a : S1; END_VAR
FST := a.m;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD PUBLIC M : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
M := a[LOWER_BOUND(a, 1)];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  x : INT := 6; h : FB; fa : ARRAY[0..1] OF FB; s : S1 := (m := 9);
  ar : ARRAY[0..1] OF INT := [3, 4]; r : REF_TO INT; ra : REF_TO ARRAY[0..1] OF INT;
  o : ARRAY[0..9] OF INT;
END_VAR
`;

describe("a value that is no array given to an array parameter", () => {
  const refused: Array<[string, string]> = [
    [
      "FV(5)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FV(a := x + 1)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FV(-x)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FV('abc')",
      "Cannot pass a value of type STRING to input 'a', which takes an ARRAY",
    ],
    [
      "FV(x.0)",
      "Cannot pass a value of type BOOL to input 'a', which takes an ARRAY",
    ],
    ["FV(REF(x))", "Cannot pass an address to input 'a', which takes an ARRAY"],
    ["FV(NULL)", "Cannot pass NULL to input 'a', which takes an ARRAY"],
    [
      "FV(r^)",
      "VAR_INPUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type INT",
    ],
    [
      "FN(5)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    ["FF(NULL)", "Cannot pass NULL to input 'a', which takes an ARRAY"],
    [
      "h.M(5)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "fa[0].M(a := x + 1)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FIO(r^)",
      "VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type INT",
    ],
    [
      "FIO(s)",
      "VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type S1",
    ],
    [
      "FC(5)",
      "Cannot pass a value of type INT to VAR_IN_OUT 'a', which takes an ARRAY",
    ],
    [
      "FC(ABS(x))",
      "Cannot pass a value of type INT to VAR_IN_OUT 'a', which takes an ARRAY",
    ],
    [
      "FC(s)",
      "VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type S1",
    ],
    [
      "FCF(x + 1)",
      "Cannot pass a value of type INT to VAR_IN_OUT 'a', which takes an ARRAY",
    ],
    [
      "FST(x)",
      "VAR_IN_OUT 'a' of type S1 cannot be bound to a variable of type INT",
    ],
    [
      "FST(ar)",
      "VAR_IN_OUT 'a' of type S1 cannot be bound to a variable of type ARRAY[0..1] OF INT",
    ],
  ];
  it.each(refused)("refuses %s", (call, message) => {
    expect(errorsOf(`${ARRAY_PARAMETERS}x := ${call};\nEND_PROGRAM\n`)).toEqual(
      [message],
    );
  });

  it("refuses a pointer given to an ARRAY[*] in-out", () => {
    const errors = errorsOf(`${ARRAY_PARAMETERS}x := FIO(r);\nEND_PROGRAM\n`);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(
      "cannot be bound to a variable of type REF_TO INT",
    );
  });
});

describeIfGpp("array arguments at run time", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-arrayargs-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("passes arrays, lists and arrays behind a pointer", () => {
    const result = compile(
      `${ARRAY_PARAMETERS}ra := REF(ar);
o[0] := FV(ar); o[1] := FV([7, 8]); o[2] := FV(ra^); o[3] := FN((ar));
o[4] := FIO(ra^); o[5] := FC([5, 6]); o[6] := FCF(ar); o[7] := FST(s);
o[8] := fa[0].M(ar); o[9] := FC(ra^);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "array_arguments",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 10; ++i) std::cout << static_cast<int>(p.O[i]) << '|';
}
`,
    });
    expect(out.trim()).toBe("3|7|3|4|3|5|3|9|3|3|");
  });
});

const taskSource = (first: string, second: string): string => `TYPE
  SB : STRUCT b : TON; END_STRUCT;
  MyT : TON;
END_TYPE
FUNCTION_BLOCK Own
VAR k : TON; END_VAR
k(IN := TRUE, PT := T#1s);
END_FUNCTION_BLOCK
FUNCTION_BLOCK Der EXTENDS TON
END_FUNCTION_BLOCK
VAR_GLOBAL
  t : TON; u : TON; ta : ARRAY[0..2] OF TON; s : SB; m : MyT; o : Own; d : Der;
END_VAR
PROGRAM P1
VAR b : BOOL; l : TON; END_VAR
${first}
END_PROGRAM
PROGRAM P2
VAR b : BOOL; l : TON; END_VAR
${second}
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK t1(INTERVAL := T#10ms, PRIORITY := 1);
TASK t2(INTERVAL := T#20ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : P1;
PROGRAM p2 WITH t2 : P2;
END_RESOURCE
END_CONFIGURATION
`;

describe("a library block two tasks run in a threaded build", () => {
  const libraries = [
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../libs/iec-standard-fb.stlib"),
        "utf-8",
      ),
    ) as NonNullable<NonNullable<Options>["libraries"]>[number],
  ];
  const races = (first: string, second: string, threaded = true): string[] => {
    const result = compile(taskSource(first, second), { libraries, threaded });
    expect(result.errors).toEqual([]);
    return result.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
  };
  const instance = (name: string): string =>
    `The tasks 't1' and 't2' both run the function block instance '${name}': in a build with STRUCPP_THREADED no lock serializes them; run it in one task`;
  const held = (name: string): string =>
    `The tasks 't1' and 't2' both run a function block instance held in '${name}': in a build with STRUCPP_THREADED no lock serializes them; run it in one task`;

  it.each([
    ["an instance", "t(IN := TRUE, PT := T#1s);", "t();", instance("t")],
    ["one of an alias type", "m();", "m();", instance("m")],
    ["one a block extends", "d();", "d();", instance("d")],
    ["one a block holds", "o();", "o();", instance("o")],
    ["an ARRAY element", "ta[1]();", "ta[1]();", held("ta")],
    ["a STRUCT member", "s.b();", "s.b();", held("s")],
  ])("warns about %s", (_what, first, second, message) => {
    expect(races(first, second)).toEqual([message]);
    expect(races(first, second, false)).toEqual([]);
  });

  it.each([
    ["two instances", "t();", "u();"],
    ["two ARRAY elements", "ta[0]();", "ta[1]();"],
    ["local instances", "l();", "l();"],
    ["one task only reading an output", "t();", "b := t.Q;"],
  ])("does not warn about %s", (_what, first, second) => {
    expect(races(first, second)).toEqual([]);
  });
});

describe("the qualifiers of a file-level VAR_GLOBAL", () => {
  const listWith = (qualifiers: string): string =>
    `VAR_GLOBAL ${qualifiers} g : INT := 1; END_VAR\nPROGRAM Main END_PROGRAM\n`;
  it.each([
    ["NON_RETAIN PERSISTENT", "PERSISTENT and NON_RETAIN"],
    ["RETAIN NON_RETAIN", "RETAIN and NON_RETAIN"],
    ["CONSTANT RETAIN", "RETAIN and CONSTANT"],
    ["CONSTANT NON_RETAIN", "CONSTANT and NON_RETAIN"],
  ])("refuses %s", (qualifiers, both) => {
    expect(errorsOf(listWith(qualifiers))).toEqual([
      `Variable cannot be both ${both}`,
    ]);
  });
  it.each([
    "",
    "CONSTANT",
    "RETAIN",
    "NON_RETAIN",
    "PERSISTENT",
    "RETAIN PERSISTENT",
  ])("accepts '%s'", (qualifiers) => {
    const result = compile(listWith(qualifiers));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
  it("warns once of a constant without a value", () => {
    expect(
      warningsOf(
        "VAR_GLOBAL CONSTANT k : INT; END_VAR\nPROGRAM Main END_PROGRAM\n",
      ),
    ).toEqual([
      "CONSTANT variable 'k' has no initializer; it gets the default value of its type",
    ]);
  });
});

describe("TO_<date or time> of an address", () => {
  const program = (
    statement: string,
  ): string => `TYPE Ptr : POINTER TO TIME; END_TYPE
PROGRAM Main
VAR
  t : TIME; q : POINTER TO TIME; q2 : Ptr; r : REF_TO TIME; l : LTIME; d : DATE;
  tod1 : TOD; dt1 : DT; ld : LDATE; lt : LTOD; ldt1 : LDT; lw : LWORD; u : ULINT;
END_VAR
${statement}
END_PROGRAM
`;
  it.each([
    ["l := TO_LTIME(q);", "TO_LTIME", "POINTER TO TIME"],
    ["l := TO_LTIME(q2);", "TO_LTIME", "POINTER TO TIME"],
    ["l := TO_LTIME(r);", "TO_LTIME", "REF_TO TIME"],
    ["t := TO_TIME(q);", "TO_TIME", "POINTER TO TIME"],
    ["d := TO_DATE(q);", "TO_DATE", "POINTER TO TIME"],
    ["tod1 := TO_TOD(q);", "TO_TOD", "POINTER TO TIME"],
    ["dt1 := TO_DT(q);", "TO_DT", "POINTER TO TIME"],
    ["ld := TO_LDATE(q);", "TO_LDATE", "POINTER TO TIME"],
    ["lt := TO_LTOD(q);", "TO_LTOD", "POINTER TO TIME"],
    ["ldt1 := TO_LDT(q);", "TO_LDT", "POINTER TO TIME"],
  ])("refuses %s", (statement, name, type) => {
    expect(errorsOf(program(statement))).toEqual([
      `'${name}' cannot convert an address, got ${type}: write '^' after the pointer to convert what it points to`,
    ]);
  });
  it.each([
    "l := TO_LTIME(q^);",
    "l := TO_LTIME(r^);",
    "l := TO_LTIME(t);",
    "lw := TO_LWORD(q);",
    "u := TO_ULINT(q);",
  ])("accepts %s", (statement) => {
    const result = compile(program(statement));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe("a constant of a CONFIGURATION in a TYPE", () => {
  const program = (
    types: string,
    body: string,
    locals = "",
  ): string => `${types}
PROGRAM Main
VAR i : INT; n : DINT; ${locals} END_VAR
${body}
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL CONSTANT W : DINT := 3; END_VAR
RESOURCE R ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM p WITH t : Main;
END_RESOURCE
END_CONFIGURATION
`;
  const inType =
    "'W' is a constant of CONFIGURATION 'C', which a TYPE or file-level VAR_GLOBAL cannot name";
  const all = (source: string): string[] => [
    ...errorsOf(source),
    ...warningsOf(source),
  ];

  it("gives one message for an enumeration used as a number", () => {
    expect(
      all(
        program(
          "TYPE E : (A := W, B); END_TYPE",
          "i := e1; i := E.B; i := A; e1 := n;",
          "e1 : E;",
        ),
      ),
    ).toEqual([
      `The value of 'A' in enumeration 'E' must be a constant expression: ${inType}`,
    ]);
  });

  it("names no base type for any refused value", () => {
    expect(
      all(
        program(
          "TYPE E : (A := 3000000000, B); END_TYPE",
          "i := e1;",
          "e1 : E;",
        ),
      ),
    ).toEqual([
      "The value 3000000000 of 'A' in enumeration 'E' is outside DINT",
    ]);
  });

  it("keeps the warning for an enumeration whose values are known", () => {
    expect(
      all(program("TYPE E : (A := 70000, B); END_TYPE", "i := e1;", "e1 : E;")),
    ).toEqual(["Implicit narrowing conversion from E (DINT) to INT"]);
  });

  it("says the same of the bounds of an ARRAY and a subrange", () => {
    expect(all(program("TYPE T : ARRAY[0..W] OF INT; END_TYPE", ""))).toEqual([
      `The bounds of an ARRAY must be integer constants: ${inType}`,
    ]);
    expect(all(program("TYPE T : INT(0..W); END_TYPE", ""))).toEqual([
      `The bounds of a subrange must be integer constants: ${inType}`,
    ]);
  });

  it("asks for a VAR_EXTERNAL CONSTANT in a POU, which works", () => {
    expect(all(program("", "", "a : ARRAY[0..W] OF INT;"))).toEqual([
      "The bounds of an ARRAY must be integer constants: 'W' is a constant of CONFIGURATION 'C', which a POU names only through VAR_EXTERNAL CONSTANT",
    ]);
    expect(
      all(
        program(
          "",
          "a[W] := 1;",
          "END_VAR VAR_EXTERNAL CONSTANT W : DINT; END_VAR VAR a : ARRAY[0..W] OF INT;",
        ),
      ),
    ).toEqual([]);
  });

  it("says nothing of the CONFIGURATION for a variable of the POU", () => {
    expect(
      errorsOf(program("", "", "W : INT; a : ARRAY[0..W] OF INT;")),
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 'W' is not a constant",
    ]);
  });
});

describe("a selection wider than its target", () => {
  const program = (statement: string): string => `PROGRAM Main
VAR
  x : DINT; l : LINT; i : INT; b : BOOL; r : REAL; lr : LREAL; s : SINT;
  w : WORD; dw : DWORD;
END_VAR
${statement}
END_PROGRAM
`;
  it.each([
    ["x := x + l;", "LINT", "DINT"],
    ["x := MAX(x, l);", "LINT", "DINT"],
    ["x := MAX(l, x);", "LINT", "DINT"],
    ["x := MIN(x, l);", "LINT", "DINT"],
    ["x := LIMIT(x, l, x);", "LINT", "DINT"],
    ["x := SEL(b, x, l);", "LINT", "DINT"],
    ["x := MUX(i, x, l);", "LINT", "DINT"],
    ["x := ADD(x, l);", "LINT", "DINT"],
    ["x := (1 + MAX(x, l));", "LINT", "DINT"],
    ["w := SEL(b, w, dw);", "DWORD", "WORD"],
    ["r := MAX(r, lr);", "LREAL", "REAL"],
    ["r := SEL(b, r, lr);", "LREAL", "REAL"],
    ["r := LIMIT(r, lr, r);", "LREAL", "REAL"],
  ])("is an error under strict: %s", (statement, from, to) => {
    expect(errorsOf(program(statement), { strict: true })).toEqual([
      `Implicit conversion from ${from} to ${to} is not allowed; use ${from}_TO_${to}`,
    ]);
    expect(errorsOf(program(statement))).toEqual([]);
    expect(warningsOf(program(statement))).toEqual([
      `Implicit narrowing conversion from ${from} to ${to}`,
    ]);
  });
  it.each([
    "l := MAX(x, l);",
    "s := MAX(s, s + 1);",
    "i := MAX(i, s + 1);",
    "i := LIMIT(0, i, 100);",
    "x := MUX(i, s, i, x);",
    "lr := MAX(r, lr);",
    "r := MAX(r, 1.5);",
    "r := MAX(r, i);",
  ])("accepts %s", (statement) => {
    const result = compile(program(statement), { strict: true });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});
