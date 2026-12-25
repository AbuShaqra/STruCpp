// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Checks of calls and statements: FUNCTIONs without a result, the direction,
 * number and mix of arguments, EN and ENO, FOR bounds, labels and CASE.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { analyze, compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import { loadStlibFromFile } from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

// Without the refusal of positional block arguments, which has a test of its own
const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features
  .filter((f) => f !== "no_positional_block_arguments")
  .map((f) => `+${f.replace(/^\+/, "")}`);

const SETS: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", { features: TWINCAT }],
];

const errorsOf = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] => analyze(source, options).errors.map((e) => e.message);

const warningsOf = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] => analyze(source, options).warnings.map((e) => e.message);

const library = (
  source: string,
  options: Partial<CompileOptions> = {},
): StlibArchive => {
  const lib = compileStlib([{ source, fileName: "lib.st" }], {
    name: "calls",
    version: "1.0.0",
    namespace: "calls",
    ...options,
  });
  expect(lib.errors).toEqual([]);
  return JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
};

const program = (variables: string, body: string): string => `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; ${variables} END_VAR
${body}
END_PROGRAM
`;

const VALUELESS = `FUNCTION Add2
VAR_IN_OUT a : INT; END_VAR
VAR_INPUT b : INT := 5; c : INT := 7; END_VAR
VAR_OUTPUT o : INT; END_VAR
IF b = 9 THEN RETURN; END_IF
o := b + c;
a := a + o;
END_FUNCTION
FUNCTION Sum VAR_INPUT n : INT; END_VAR VAR_IN_OUT s : INT; END_VAR
IF n > 0 THEN s := s + n; Sum(n - 1, s); END_IF
END_FUNCTION
FUNCTION Empty END_FUNCTION
FUNCTION Bump : INT VAR_IN_OUT q : INT; END_VAR q := q + 1; Bump := q; END_FUNCTION
FUNCTION_BLOCK Fb
VAR_IN_OUT z : INT; END_VAR
Add2(z, 3);
END_FUNCTION_BLOCK
`;
const VALUELESS_VARIABLES =
  "x, y, i, o1, o2 : INT; e : BOOL := TRUE; k : Fb; a : ARRAY[0..3] OF INT;";
const VALUELESS_BODY = `Empty();
Add2(a := x); r[0] := x;
Add2(a := a[1], o => o1); r[1] := a[1] * 100 + o1;
Add2(x, Bump(i), Bump(i), o2); r[2] := x * 100 + o2;
Add2(EN := FALSE, a := x, ENO => e); Add2(x, 9); r[3] := x * 10 + BOOL_TO_INT(e);
Sum(4, y); r[4] := y;
k(z := y); r[5] := y;`;
const VALUELESS_VALUES = "12 1212 1503 150 10 20";

describe("a FUNCTION without a result", () => {
  it.each(SETS)("is refused as a value (%s)", (_name, options) => {
    const source = (body: string): string =>
      VALUELESS + program(VALUELESS_VARIABLES, body);
    const refused = "FUNCTION 'Empty' returns no value: call it as a statement";
    for (const body of [
      "x := Empty();",
      "x := 1 + Empty();",
      "x := ABS(Empty());",
      "IF Empty() THEN ; END_IF",
      "Sum(Empty(), y);",
    ]) {
      expect(errorsOf(source(body), options)).toEqual([refused]);
    }
    // One with a VAR_OUTPUT has that as value (void_call_results)
    expect(errorsOf(source("y := Add2(x);"), options)).toEqual(
      _name === "iec-3"
        ? ["FUNCTION 'Add2' returns no value: call it as a statement"]
        : [],
    );
  });

  it.each(SETS)("has no result variable (%s)", (_name, options) => {
    expect(errorsOf("FUNCTION Fv\nFv := 1;\nEND_FUNCTION\n", options)).toEqual([
      "FUNCTION 'Fv' has no result: its name is no variable in its body",
    ]);
    expect(
      errorsOf(
        `FUNCTION_BLOCK K
METHOD PUBLIC Mv VAR_IN_OUT a : INT; END_VAR a := Mv; END_METHOD
END_FUNCTION_BLOCK
`,
        options,
      ),
    ).toEqual([
      "METHOD 'Mv' has no result: its name is no variable in its body",
    ]);
  });

  it("still needs a type after a colon", () => {
    expect(errorsOf("FUNCTION Fv : END_FUNCTION\n")).not.toEqual([]);
  });

  it("is refused as a value from a library", () => {
    const libraries = [library(VALUELESS)];
    expect(
      errorsOf(program("x : INT;", "x := Empty(); x := calls.Empty();"), {
        libraries,
        features: TWINCAT,
      }),
    ).toEqual([
      "FUNCTION 'Empty' returns no value: call it as a statement",
      "FUNCTION 'Empty' returns no value: call it as a statement",
    ]);
  });
});

const CALLEES = `INTERFACE Itf METHOD Mi : INT VAR_INPUT a, b : INT; END_VAR END_METHOD END_INTERFACE
FUNCTION Fi : INT VAR_INPUT a, b : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
Fi := a * 10 + b; o := a;
END_FUNCTION
FUNCTION Fio : INT VAR_IN_OUT z : INT; END_VAR Fio := z; END_FUNCTION
FUNCTION_BLOCK Kb IMPLEMENTS Itf
VAR_INPUT a, b : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC Mi : INT VAR_INPUT a, b : INT; END_VAR Mi := a * 10 + b; END_METHOD
METHOD PUBLIC Mio : INT VAR_IN_OUT z : INT; END_VAR Mio := z; END_METHOD
METHOD PUBLIC Own : INT VAR t : INT; END_VAR Own := Mi(a := t, b := t); END_METHOD
o := a * 10 + b;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Kio VAR_IN_OUT z : INT; END_VAR z := z + 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK Kd EXTENDS Kb END_FUNCTION_BLOCK
TYPE St : STRUCT f : Kb; END_STRUCT END_TYPE
`;
const CALLEE_VARIABLES =
  "x : INT; k : Kb; kz : Kio; d : Kd; s : St; e : ARRAY[0..1] OF Kb; i : Itf;";

describe("'=>' to an input or in/out", () => {
  const direction = (name: string): string =>
    `'${name}' is no VAR_OUTPUT: give it with ':=', not '=>'`;
  const REFUSED: Array<[string, string]> = [
    ["x := Fi(a => x, b := 1);", "a"],
    ["x := Fio(z => x);", "z"],
    ["k(a => x);", "a"],
    ["kz(z => x);", "z"],
    ["d(a => x);", "a"],
    ["s.f(a => x);", "a"],
    ["e[1](a => x);", "a"],
    ["x := k.Mi(a => x, b := 1);", "a"],
    ["x := k.Mio(z => x);", "z"],
    ["x := d.Mi(a => x, b := 1);", "a"],
    ["x := s.f.Mi(a => x, b := 1);", "a"],
    ["x := e[1].Mi(a => x, b := 1);", "a"],
    ["x := i.Mi(a => x, b := 1);", "a"],
  ];
  const STANDARD: Array<[string, string]> = [
    ["x := ABS(IN => x);", "IN"],
    ["x := MAX(IN1 => x, IN2 := x);", "IN1"],
    ["x := DINT_TO_INT(IN => r[0]);", "IN"],
  ];

  it.each([...REFUSED, ...STANDARD])("is refused: %s", (body, name) => {
    for (const [, options] of SETS) {
      expect(
        errorsOf(CALLEES + program(CALLEE_VARIABLES, body), options),
      ).toEqual([direction(name)]);
    }
  });

  it.each(REFUSED)("is refused on a library's: %s", (body, name) => {
    expect(
      errorsOf(program(CALLEE_VARIABLES, body), {
        libraries: [library(CALLEES)],
      }).map((m) => m.toLowerCase()),
    ).toEqual([direction(name).toLowerCase()]);
  });

  it("is refused on a standard block", () => {
    expect(
      errorsOf(program("t : TON; tt : TIME;", "t(PT => tt);"), {
        libraries: [
          loadStlibFromFile(
            path.resolve(__dirname, "../../libs/iec-standard-fb.stlib"),
          ),
        ],
      }),
    ).toEqual([direction("PT")]);
  });

  it("is refused in a test file", () => {
    for (const body of ["k(a => x);", "x := k.Mi(a => x, b := 1);"]) {
      expect(() =>
        runE2ETestPipeline({
          sourceST: CALLEES + program("", ";"),
          testST: `TEST 't'\nVAR x : INT; k : Kb; END_VAR\n${body}\nEND_TEST`,
          isTestBuild: true,
          passSourceAst: true,
        }),
      ).toThrow("is no VAR_OUTPUT: give it with ':=', not '=>'");
    }
  });
});

/** The default and the TwinCAT set, which take what the standard's two forms do not. */
const LENIENT = SETS.filter(([name]) => name !== "iec-3");
/** Where the standard's argument lists are required. */
const STANDARD_LISTS: Array<[string, Partial<CompileOptions>]> = [
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

describe("named and positional arguments in one call", () => {
  const MIXED: Array<[string, string]> = [
    ["x := Fi(1, a := 2);", "Fi"],
    ["x := Fi(1, b := 2);", "Fi"],
    ["x := k.Mi(1, a := 2);", "Mi"],
    ["x := s.f.Mi(1, a := 2);", "Mi"],
    ["x := i.Mi(1, b := 2);", "Mi"],
    ["k(1, a := 2);", "Kb"],
    ["e[0](1, a := 2);", "Kb"],
    ["s.f(1, b := 2);", "Kb"],
    ["k(1, 2, o => x);", "Kb"],
    ["x := SEL(TRUE, 1, IN0 := 2);", "SEL"],
  ];
  for (const [set, options] of STANDARD_LISTS) {
    it.each(MIXED)(`is refused by the standard (${set}): %s`, (body, name) => {
      expect(
        errorsOf(CALLEES + program(CALLEE_VARIABLES, body), options),
      ).toEqual([
        `The call of '${name}' mixes named and positional arguments: IEC 61131-3 Ed. 3 allows one form in a call`,
      ]);
    });
  }

  const moved = (n: number, callee: string, input: string): string =>
    `Positional argument ${n} of '${callee}' is given to '${input}', the next parameter no argument names`;
  it.each<[string, string[]]>([
    ["x := Fi(1, a := 2);", [moved(1, "Fi", "b")]],
    ["x := Fi(b := 2, 3);", [moved(1, "Fi", "a")]],
    ["x := k.Mi(1, a := 2);", [moved(1, "Mi", "b")]],
    ["x := i.Mi(1, a := 2);", [moved(1, "Mi", "b")]],
    ["k(1, a := 2);", [moved(1, "Kb", "b")]],
    ["s.f(1, a := 2);", [moved(1, "Kb", "b")]],
    ["x := SEL(TRUE, 1, IN0 := 2);", [moved(2, "SEL", "IN1")]],
    // Each positional argument has the parameter of its place
    ["x := Fi(1, b := 2);", []],
    ["x := Fi(1, 2, o => x);", []],
    ["x := k.Mi(1, b := 2);", []],
    ["x := k.Mi(EN := TRUE, 1, 2);", []],
    ["k(1, 2, o => x);", []],
    ["k(1, b := 2);", []],
  ])("warns elsewhere where a place is lost: %s", (body, expected) => {
    for (const [, options] of LENIENT) {
      const source = CALLEES + program(CALLEE_VARIABLES, body);
      expect(errorsOf(source, options)).toEqual([]);
      expect(warningsOf(source, options)).toEqual(expected);
    }
  });

  it.each(SETS)("says once that a mixed list is too long: %s", (_, options) => {
    const callee =
      "FUNCTION Two : INT VAR_INPUT a, b : INT; END_VAR Two := a + b; END_FUNCTION\n";
    const call = program("x : INT;", "x := Two(a := 1, 2, 3);");
    const message = "Too many arguments: 'Two' has 2 parameters";
    expect(errorsOf(callee + call, options)).toEqual([message]);
    const libraries = [library(callee)];
    expect(errorsOf(call, { ...options, libraries })).toEqual([message]);
  });

  it.each(SETS)("takes EN and ENO by name beside places: %s", (_, options) => {
    const callee =
      "FUNCTION One : INT VAR_INPUT a : INT; END_VAR One := a; END_FUNCTION\n" +
      "FUNCTION Own : INT VAR_INPUT EN : BOOL := TRUE; a : INT; END_VAR VAR_OUTPUT ENO : BOOL; END_VAR Own := a; END_FUNCTION\n";
    const body =
      "x := One(EN := b, 1, ENO => b); x := Own(EN := b, 1, ENO => b);";
    const source = callee + program("x : INT; b : BOOL;", body);
    expect(errorsOf(source, options)).toEqual([]);
  });

  it("refuses an argument the names leave no parameter", () => {
    expect(
      errorsOf(CALLEES + program(CALLEE_VARIABLES, "k(1, 2, a := 3);")),
    ).toEqual(["FUNCTION_BLOCK 'Kb' takes 2 arguments, got 3"]);
  });
});

describe("inputs a call leaves out", () => {
  const METHODS = ["k.Mi", "d.Mi", "s.f.Mi", "e[1].Mi", "i.Mi"];

  it.each(METHODS)("refuses a positional list too short: %s", (method) => {
    for (const [, options] of SETS) {
      expect(
        errorsOf(
          CALLEES + program(CALLEE_VARIABLES, `x := ${method}(1);`),
          options,
        ).map((m) => m.toUpperCase()),
      ).toEqual(["'MI' IS MISSING REQUIRED INPUT: B"]);
    }
  });

  it.each(METHODS)("warns about a named list without one: %s", (method) => {
    const source =
      CALLEES + program(CALLEE_VARIABLES, `x := ${method}(a := 1);`);
    for (const [, options] of LENIENT) {
      expect(errorsOf(source, options)).toEqual([]);
      expect(warningsOf(source, options)).toEqual([
        "'Mi' is called without its input 'b', which has the default value of the type",
      ]);
    }
    // Ed. 3 lets a formal list leave out an input
    const standard = { dialect: "iec-3" };
    expect(errorsOf(source, standard)).toEqual([]);
    expect(warningsOf(source, standard)).toEqual([]);
  });

  it("takes a METHOD's input with an initial value as given", () => {
    const source = `FUNCTION_BLOCK K
METHOD PUBLIC M : INT VAR_INPUT a : INT; b : INT := 2; END_VAR M := a + b; END_METHOD
END_FUNCTION_BLOCK
${program("k : K; x : INT;", "x := k.M(1); x := k.M(a := 1);")}`;
    for (const [, options] of SETS) {
      expect(errorsOf(source, options)).toEqual([]);
      expect(warningsOf(source, options)).toEqual([]);
    }
  });

  it.each(["k(1);", "s.f(1);", "e[1](1);", "d(1);"])(
    "a positional list of a block too short: %s",
    (body) => {
      const source = CALLEES + program(CALLEE_VARIABLES, body);
      for (const [, options] of STANDARD_LISTS) {
        expect(errorsOf(source, options)).toEqual([
          expect.stringContaining("leave out 'b': IEC 61131-3 Ed. 3 needs"),
        ]);
      }
      for (const [, options] of LENIENT) {
        expect(errorsOf(source, options)).toEqual([]);
        expect(warningsOf(source, options)).toEqual([
          expect.stringContaining("leave out 'b', which keeps its last value"),
        ]);
      }
    },
  );

  it("says nothing of a block's named or empty list", () => {
    const source = CALLEES + program(CALLEE_VARIABLES, "k(a := 1); k();");
    for (const [, options] of SETS) {
      expect(errorsOf(source, options)).toEqual([]);
      expect(warningsOf(source, options)).toEqual([]);
    }
  });
});

describe("FOR bounds its control variable cannot count to", () => {
  const loop = (variables: string, control: string): string =>
    program(variables, `FOR ${control} DO r[0] := r[0] + 1; END_FOR;`);
  const type = (label: string, bound: string): string =>
    `FOR ${label} value type ${bound} is not compatible with control variable type INT`;

  it.each<[string, string[]]>([
    ["j := 0 TO 1.5", [type("end", "REAL")]],
    ["j := 1.5 TO 3", [type("start", "REAL")]],
    ["j := 0 TO 3 BY 1.5", [type("step", "REAL")]],
    ["j := 0 TO l", [type("end", "LREAL")]],
    ["j := 0 TO TRUE", [type("end", "BOOL")]],
    [
      "j := b TO b BY b",
      [type("start", "BOOL"), type("end", "BOOL"), type("step", "BOOL")],
    ],
  ])("a REAL or BOOL bound: %s", (control, expected) => {
    const source = loop("j : INT; l : LREAL; b : BOOL;", control);
    for (const [, options] of STANDARD_LISTS) {
      expect(errorsOf(source, options)).toEqual(expected);
    }
    for (const [, options] of LENIENT) {
      expect(errorsOf(source, options)).toEqual([]);
      expect(warningsOf(source, options)).toEqual(expected);
    }
  });

  const zero =
    "The increment of the FOR loop is 0: it does not end by its end value";
  const past = (end: string, base: string, name: string): string =>
    `FOR end value ${end} is outside ${base}, the type of control variable '${name}': the loop does not end there`;
  const limit = (end: string, which: string, base: string): string =>
    `FOR end value ${end} is the ${which} value of ${base}, the type of control variable 'v': the loop does not end there`;
  const ENDLESS: Array<[string, string, string]> = [
    ["v : INT;", "v := 0 TO 5 BY 0", zero],
    ["v : INT; z : INT;", "v := z TO 5 BY 1 - 1", zero],
    ["v : INT;", "v := 0 TO 70000", past("70000", "INT", "v")],
    ["v : UINT;", "v := 5 TO -1 BY -1", past("-1", "UINT", "v")],
    ["v : SINT;", "v := 0 TO 127", limit("127", "largest", "SINT")],
    ["v : USINT;", "v := 5 TO 0 BY -1", limit("0", "smallest", "USINT")],
    [
      "v : DINT;",
      "v := 0 TO 2147483647",
      limit("2147483647", "largest", "DINT"),
    ],
  ];
  it.each(ENDLESS)("a loop without an end: %s %s", (variables, control, w) => {
    for (const [, options] of SETS) {
      const source = loop(variables, control);
      expect(errorsOf(source, options)).toEqual([]);
      expect(warningsOf(source, options)).toContain(w);
    }
  });

  it.each([
    ["v : INT;", "v := 5 TO 0 BY 0"],
    ["v : INT; z : INT;", "v := 0 TO 5 BY z"],
    ["v : SINT;", "v := 0 TO 126"],
    ["v : USINT;", "v := 5 TO 1 BY -1"],
    ["v : USINT;", "v := 5 TO 0"],
    ["v : INT;", "v := 0 TO SEL(TRUE, 1, 2)"],
  ])("a loop that ends gives no warning: %s %s", (variables, control) => {
    expect(warningsOf(loop(variables, control))).toEqual([]);
  });

  it("an EXIT may end the loop", () => {
    expect(
      warningsOf(
        program(
          "v : USINT;",
          "FOR v := 0 TO 255 DO IF v = 255 THEN EXIT; END_IF END_FOR",
        ),
      ),
    ).toEqual([]);
  });

  it("says once that an enumeration cannot count", () => {
    const source = `TYPE En : (A1, B1, C1); END_TYPE\n${loop("v : En;", "v := A1 TO C1")}`;
    for (const options of [{}, { dialect: "iec-3" }]) {
      expect(errorsOf(source, options)).toEqual([
        "FOR control variable 'v' must be an integer type, got En",
      ]);
    }
  });
});

describe("a FOR loop that alters what its bounds read", () => {
  const source = (control: string, body: string): string => `TYPE Sn : STRUCT
n, m : INT; g : ARRAY[0..1, 0..1] OF INT;
END_STRUCT END_TYPE
FUNCTION Inc : INT VAR_IN_OUT z : INT; END_VAR z := z + 1; Inc := z; END_FUNCTION
FUNCTION Give : INT VAR_OUTPUT o : INT; END_VAR o := 1; Give := 1; END_FUNCTION
${program("i, e, x : INT; a : ARRAY[0..3] OF INT; s, t : Sn;", `FOR ${control} DO ${body} END_FOR;`)}`;
  const altered = (verb: string, name: string): string =>
    `The FOR loop ${verb} '${name}', which its final value or increment reads (IEC 61131-3 7.3.3.4.2)`;
  const written = "; the loop runs as written";

  it.each([
    ["i := 0 TO a[0]", "a[0] := 1;", "a[0]"],
    ["i := 0 TO s.n", "s.n := 1;", "s.n"],
    ["i := 0 TO s.n", "s := t;", "s.n"],
    ["i := 0 TO s.g[1, 0]", "s.g[1, 0] := 1;", "s.g[1, 0]"],
    ["i := 0 TO 3 BY a[1]", "a[1] := 1;", "a[1]"],
    ["i := 0 TO a[0]", "x := Inc(a[0]);", "a[0]"],
    ["i := 0 TO a[0]", "x := Give(o => a[0]);", "a[0]"],
    ["i := 0 TO e", "e.0 := TRUE;", "e"],
  ])("FOR %s DO %s", (control, body, name) => {
    const program = source(control, body);
    for (const [, options] of STANDARD_LISTS) {
      expect(errorsOf(program, options)).toEqual([altered("alters", name)]);
    }
    for (const [, options] of LENIENT) {
      expect(errorsOf(program, options)).toEqual([]);
      expect(warningsOf(program, options)).toEqual([
        altered("alters", name) + written,
      ]);
    }
  });

  it.each([
    ["i := 0 TO a[0]", "a[e] := 1;", "a[0]"],
    ["i := 0 TO a[0]", "a[i] := 1;", "a[0]"],
    ["i := 0 TO a[e]", "a[0] := 1;", "a[...]"],
  ])("only warns where an index is computed: FOR %s DO %s", (...row) => {
    const [control, body, name] = row;
    for (const [, options] of SETS) {
      expect(errorsOf(source(control, body), options)).toEqual([]);
      expect(warningsOf(source(control, body), options)).toEqual([
        altered("may alter", name) + written,
      ]);
    }
  });

  it.each([
    ["i := 0 TO a[0]", "a[1] := 1;"],
    ["i := 1 TO a[0]", "a[i] := 1;"],
    ["i := 0 TO s.n", "s.m := 1; t.n := 1;"],
    ["i := 0 TO s.g[1, 0]", "s.g[0, 1] := 1;"],
    ["i := 0 TO UPPER_BOUND(a, 1) - 1", "a[0] := 1;"],
  ])("says nothing of other storage: FOR %s DO %s", (control, body) => {
    expect(
      warningsOf(source(control, body)).filter((w) => w.includes("alter")),
    ).toEqual([]);
    expect(errorsOf(source(control, body), { dialect: "iec-3" })).toEqual([]);
  });
});

describe("EN and ENO of a call", () => {
  const condition = "'EN' input must be a BOOL expression, got INT";
  const eno = "'ENO' is an output: capture it with '=>'";
  const en = "'EN' is an input: give it with ':=', not '=>'";
  it.each([
    ["k(EN := 5);", condition],
    ["s.f(EN := 5);", condition],
    ["e[0](EN := 5);", condition],
    ["x := k.Mi(EN := 5, a := 1, b := 2);", condition],
    ["x := e[0].Mi(EN := 5, a := 1, b := 2);", condition],
    ["x := Fi(EN := 5, a := 1, b := 2);", condition],
    ["k(ENO := TRUE);", eno],
    ["s.f(ENO := TRUE);", eno],
    ["e[0](ENO := TRUE);", eno],
    ["k(EN => q);", en],
    ["s.f(EN => q);", en],
  ])("is refused: %s", (body, expected) => {
    for (const [, options] of SETS) {
      expect(
        errorsOf(
          CALLEES + program(`${CALLEE_VARIABLES} q : BOOL;`, body),
          options,
        ),
      ).toEqual([expected]);
    }
  });

  it("is accepted with a condition and a variable", () => {
    for (const [, options] of SETS) {
      expect(
        errorsOf(
          CALLEES +
            program(
              `${CALLEE_VARIABLES} q : BOOL;`,
              "k(EN := q, a := 1, ENO => q); s.f(EN := x > 1); x := Fi(EN := q, a := 1, b := 2, ENO => q);",
            ),
          options,
        ),
      ).toEqual([]);
    }
  });

  it("names the callee where one is given twice", () => {
    const twice = (callee: string): string =>
      `Parameter 'EN' of '${callee}' is given more than once`;
    const calls = (variables: string, body: string): string[] =>
      errorsOf(CALLEES + program(variables, body));
    expect(
      calls("fi : INT;", "fi := Fi(EN := TRUE, EN := FALSE, a := 1, b := 2);"),
    ).toEqual([expect.stringMatching(/^Parameter 'EN' of 'fi' is given/i)]);
    expect(
      calls("x : INT;", "x := Fi(EN := TRUE, EN := FALSE, a := 1, b := 2);"),
    ).toEqual([twice("Fi")]);
    expect(calls("k : Kb;", "k(EN := TRUE, EN := FALSE);")).toEqual([
      twice("Kb"),
    ]);
  });

  it("warns about a declaration that is not the call's EN or ENO", () => {
    const source = (block: string, name: string): string =>
      `FUNCTION_BLOCK K ${block} ${name} : BOOL; END_VAR END_FUNCTION_BLOCK\n`;
    for (const [, options] of SETS) {
      for (const [block, name] of [
        ["VAR", "EN"],
        ["VAR_OUTPUT", "EN"],
        ["VAR_INPUT", "ENO"],
      ] as const) {
        expect(warningsOf(source(block, name), options)).toEqual([
          expect.stringContaining(
            `'${name}' declared in ${block} is not the ${name} of a call`,
          ),
        ]);
      }
      expect(warningsOf(source("VAR_INPUT", "EN"), options)).toEqual([]);
      expect(warningsOf(source("VAR_OUTPUT", "ENO"), options)).toEqual([]);
    }
  });
});

describe("a call of a block instance", () => {
  it("is no call of a METHOD named as a variable of its block", () => {
    const source = `FUNCTION_BLOCK K
VAR_OUTPUT q : INT; END_VAR
METHOD PUBLIC q : INT VAR_INPUT n : INT; END_VAR q := n; END_METHOD
END_FUNCTION_BLOCK
${program("k : K; x : INT;", "x := k.q(1); x := k.q(n := 1);")}`;
    expect(errorsOf(source)).toEqual([]);
  });

  it.each(["x := s.f(a := 1);", "IF s.f() THEN ; END_IF", "x := k(a := 1);"])(
    "has no value: %s",
    (body) => {
      expect(errorsOf(CALLEES + program(CALLEE_VARIABLES, body))).toEqual([
        expect.stringContaining(
          "is a FUNCTION_BLOCK instance: its call has no value",
        ),
      ]);
    },
  );
});

describe("statement labels", () => {
  it("warns about a label written twice or named as a variable", () => {
    const source = program(
      "x : INT;",
      "lab: x := 1; IF x = 1 THEN Lab: x := 2; END_IF x: x := 3; other: x := 4;",
    );
    for (const [, options] of LENIENT) {
      expect(errorsOf(source, options)).toEqual([]);
      expect(warningsOf(source, options)).toEqual([
        "The label 'Lab' is declared more than once in this body",
        "The label 'x' has the name of a variable",
      ]);
    }
  });

  it("takes one label in two bodies", () => {
    const source = `FUNCTION F1 : INT VAR END_VAR lab: F1 := 1; END_FUNCTION
${program("x : INT;", "lab: x := 1;")}`;
    expect(warningsOf(source)).toEqual([]);
  });

  it("says that JMP is not supported", () => {
    const jump = "JMP is not supported; use IF, EXIT, CONTINUE or RETURN";
    expect(
      errorsOf(
        program(
          "x : INT;",
          "lab: x := 1; IF x > 1 THEN JMP lab; END_IF JMP lab; x := 2;",
        ),
      ),
    ).toEqual([jump, jump]);
    // A FUNCTION may have the name
    expect(
      errorsOf(
        `FUNCTION JMP : INT VAR_INPUT a : INT; END_VAR JMP := a; END_FUNCTION
${program("x : INT;", "JMP(a := 3); x := JMP(4);")}`,
      ),
    ).toEqual([]);
  });
});

describe("a CASE label outside the selector's type", () => {
  it("is warned about", () => {
    for (const [, options] of SETS) {
      expect(
        warningsOf(
          program("s : SINT;", "CASE s OF 300: r[0] := 1; END_CASE"),
          options,
        ),
      ).toEqual([
        "CASE label 300 is outside SINT, the type of the selector: it never matches",
      ]);
    }
  });
});

describe.skipIf(!hasGpp)("calls and statements, built and run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-calls-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  let built = 0;
  const run = (
    source: string,
    options: Partial<CompileOptions> = {},
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `calls_${built++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  for (int k = 0; k < 6; k++) std::cout << (long long)p.R[k] << " ";
}`,
    });
  };

  it.each(SETS)("a FUNCTION without a result (%s)", (_name, options) => {
    expect(
      run(VALUELESS + program(VALUELESS_VARIABLES, VALUELESS_BODY), options),
    ).toBe(VALUELESS_VALUES);
  });

  it("a FUNCTION without a result, from a library and in IL", () => {
    expect(
      run(program(VALUELESS_VARIABLES, VALUELESS_BODY), {
        libraries: [library(VALUELESS)],
      }),
    ).toBe(VALUELESS_VALUES);
    expect(
      run(
        `FUNCTION Inc
VAR_IN_OUT a : INT; END_VAR
LD a
ADD 1
ST a
RET
END_FUNCTION
${program("x : INT;", "Inc(x); Inc(a := x); r[0] := x;")}`,
      ),
    ).toBe("2 0 0 0 0 0");
  });

  it("a FUNCTION without a result in a test file", () => {
    const pipeline = (body: string): { stdout: string; exitCode: number } =>
      runE2ETestPipeline({
        sourceST: VALUELESS + program("", ";"),
        testST: `TEST 'no result'\nVAR x : INT; END_VAR\n${body}\nEND_TEST`,
        isTestBuild: true,
        tempDirPrefix: "strucpp-calls-t-",
        passSourceAst: true,
      });
    const { stdout, exitCode } = pipeline(
      "Add2(x); Add2(a := x, b := 1); ASSERT_EQ(x, 20);",
    );
    expect(stdout).toContain("1 test, 1 passed, 0 failed");
    expect(exitCode).toBe(0);
    expect(() => pipeline("MOCK_FUNCTION Add2 RETURNS 3; Add2(x);")).toThrow(
      "FUNCTION 'Add2' has no result: MOCK_FUNCTION has none to replace",
    );
  });
});
