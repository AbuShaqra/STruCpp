// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Values of statements and calls: EN and ENO a POU declares, the receiver of
 * a METHOD call, positional arguments of a block, a getter's FOR loop, and
 * names of types that stand where a variable must.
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
  shared: string;
  program: string;
  expected: string;
  /** Features of the default set that iec-3 has not. */
  vendor?: true;
}

const BUMP =
  "FUNCTION Bump : INT VAR_IN_OUT z : INT; END_VAR z := z + 1; Bump := z; END_FUNCTION\n";
const RECEIVER = `${BUMP}FUNCTION_BLOCK Kb
VAR n : INT; END_VAR
METHOD PUBLIC Mx : INT VAR_INPUT a, b : INT; END_VAR n := n * 100 + a * 10 + b; Mx := n; END_METHOD
METHOD PUBLIC Mo VAR_INPUT a, b : INT; END_VAR VAR_OUTPUT o : INT; END_VAR n := n + 1; o := n; END_METHOD
METHOD PUBLIC Gn : INT Gn := n; END_METHOD
END_FUNCTION_BLOCK
`;

const CASES: Case[] = [
  {
    name: "the ENO a FUNCTION, a METHOD and a block give",
    shared: `FUNCTION Fx : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
Fx := a; IF a = 0 THEN ENO := FALSE; END_IF;
END_FUNCTION
FUNCTION_BLOCK Kb
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
METHOD PUBLIC Mx : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
ENO := a > 0; Mx := a;
END_METHOD
ENO := a > 0;
END_FUNCTION_BLOCK
`,
    program: main(
      "k : Kb; x : INT; b : BOOL := TRUE;",
      `x := Fx(0, ENO => b); r[0] := BOOL_TO_DINT(b);
x := Fx(a := 1, ENO => b); r[1] := BOOL_TO_DINT(b);
x := k.Mx(a := 0, ENO => b); r[2] := BOOL_TO_DINT(b);
k.Mx(a := 1, ENO => b); r[3] := BOOL_TO_DINT(b);
Fx(EN := FALSE, a := 1, ENO => b); r[4] := BOOL_TO_DINT(b);
b := TRUE; k(a := 0, ENO => b); r[5] := BOOL_TO_DINT(b); r[6] := BOOL_TO_DINT(k.ENO);
IF Fx(a := 5, ENO => b) = 5 THEN r[7] := BOOL_TO_DINT(b); END_IF;`,
    ),
    expected: "0 1 0 1 0 0 0 1",
  },
  {
    name: "the EN a FUNCTION declares, named, by place and left out",
    shared: `FUNCTION Fx : INT
VAR_INPUT EN : BOOL := TRUE; a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; o : INT := 7; END_VAR
Fx := a; o := a * 2;
END_FUNCTION
${BUMP}`,
    program: main(
      "x : INT := 9; y, z : INT; b : BOOL := TRUE;",
      `x := Fx(EN := FALSE, a := Bump(z), ENO => b, o => y);
r[0] := x; r[1] := BOOL_TO_DINT(b); r[2] := y + z;
x := Fx(FALSE, 3); r[3] := x;
x := Fx(EN := TRUE, 5, ENO => b, o => y); r[4] := x; r[5] := y + BOOL_TO_INT(b);
x := 1 + Fx(FALSE, 3); r[6] := x;
x := 1 + Fx(a := 3); r[7] := x;
x := 0; x := Fx(EN := z > 0, a := 3, ENO => b); r[8] := 1 + x; r[9] := BOOL_TO_DINT(b);`,
    ),
    expected: "9 0 0 9 5 11 1 4 1 0",
    vendor: true, // Positional arguments beside `o =>`: refused under iec-3
  },
  {
    name: "the EN a METHOD declares, through an INTERFACE and bare",
    shared: `INTERFACE It
METHOD Mx : INT VAR_INPUT EN : BOOL := TRUE; a : INT; END_VAR VAR_OUTPUT ENO : BOOL; END_VAR END_METHOD
END_INTERFACE
FUNCTION_BLOCK K IMPLEMENTS It
VAR n : INT; END_VAR
METHOD PUBLIC Mx : INT
VAR_INPUT EN : BOOL := TRUE; a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
n := n + 1; Mx := a; IF a = 0 THEN ENO := FALSE; END_IF;
END_METHOD
METHOD PUBLIC Q : INT Mx(FALSE, 1); Mx(EN := TRUE, a := 1); THIS.Mx(TRUE, 0); Q := n; END_METHOD
END_FUNCTION_BLOCK
`,
    program: main(
      "k : K; ka : ARRAY[0..1] OF K; i : It; x : INT := 9; b : BOOL := TRUE;",
      `i := k; x := i.Mx(FALSE, 4, b); r[0] := x; r[1] := BOOL_TO_DINT(b);
x := i.Mx(TRUE, 4, b); r[2] := x; r[3] := BOOL_TO_DINT(b);
x := ka[1].Mx(EN := FALSE, a := 6, ENO => b); r[4] := x; r[5] := BOOL_TO_DINT(b);
r[6] := ka[0].Q(); k.Mx(TRUE, 0, b); r[7] := BOOL_TO_DINT(b);`,
    ),
    expected: "9 0 4 1 4 0 2 0",
  },
  {
    name: "the EN a block declares, stored and tested by every call",
    shared: `FUNCTION_BLOCK Kb
VAR_INPUT EN : BOOL := TRUE; i : INT; END_VAR
VAR_OUTPUT o : INT; e : BOOL; END_VAR
o := o + 1; e := EN;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Kd EXTENDS Kb o := o + 100; END_FUNCTION_BLOCK
TYPE St : STRUCT k : Kb; END_STRUCT END_TYPE
`,
    program: main(
      "a, b, d : Kb; c : Kb := (EN := FALSE); k : Kd; s : St; l : ARRAY[0..1] OF Kb; x : INT := 9; y : BOOL := TRUE;",
      `a.EN := FALSE; a(); r[0] := a.o; a(EN := TRUE); r[1] := a.o * 10 + BOOL_TO_INT(a.e);
b(FALSE, 3, o => x, ENO => y); r[2] := x; r[3] := BOOL_TO_DINT(y); r[4] := b.o;
c(); r[5] := c.o;
k.EN := FALSE; k(i := 1); r[6] := k.o; k(EN := TRUE, 1); r[7] := k.o;
s.k(FALSE, 1); l[1].EN := FALSE; l[1](i := 1); r[8] := s.k.o + l[1].o;
d(); r[9] := d.o;`,
    ),
    expected: "0 11 9 0 0 0 0 100 0 1",
    vendor: true, // Positional arguments beside `o =>`: refused under iec-3
  },
  {
    name: "the receiver of a METHOD call before its arguments, an element",
    shared: `${RECEIVER}TYPE St : STRUCT q : ARRAY[0..5] OF Kb; END_STRUCT END_TYPE
FUNCTION_BLOCK Kc
VAR k : ARRAY[0..5] OF Kb; i : INT; END_VAR
METHOD PUBLIC Go : INT i := 2; Go := k[i].Mx(a := Bump(i), b := Bump(i)); Go := k[2].Gn(); END_METHOD
END_FUNCTION_BLOCK
`,
    program: main(
      "k : ARRAY[0..5] OF Kb; s : St; c : Kc; i, x : INT; b : BOOL;",
      `k[i].Mx(a := Bump(i), b := Bump(i)); r[0] := k[0].Gn();
i := 1; x := k[i].Mx(Bump(i), Bump(i)); r[1] := x;
i := 1; s.q[i].Mx(a := Bump(i), b := Bump(i)); r[2] := s.q[1].Gn();
i := 2; k[i].Mx(EN := TRUE, a := Bump(i), b := Bump(i), ENO => b); r[3] := k[2].Gn();
i := 3; k[i].Mo(a := Bump(i), b := Bump(i), o => x); r[4] := k[3].Gn(); r[5] := x;
r[6] := c.Go();
i := 3; x := 1 + k[Bump(i)].Mx(a := Bump(i), b := Bump(i)); r[7] := x;`,
    ),
    expected: "12 23 23 34 1 1 34 57",
  },
  {
    name: "the receiver of a METHOD call before its arguments, an INTERFACE",
    shared: `${BUMP}INTERFACE It METHOD Mx : INT VAR_INPUT a, b : INT; END_VAR END_METHOD END_INTERFACE
FUNCTION_BLOCK Kb IMPLEMENTS It
VAR n : INT; END_VAR
METHOD PUBLIC Mx : INT VAR_INPUT a, b : INT; END_VAR n := n + 1; END_METHOD
METHOD PUBLIC Gn : INT Gn := n; END_METHOD
END_FUNCTION_BLOCK
FUNCTION Mv : INT VAR_IN_OUT p : It; k : Kb; END_VAR p := k; Mv := 1; END_FUNCTION
`,
    program: main(
      "k, j : Kb; p : It; q : ARRAY[0..3] OF It; i : INT;",
      `p := k; p.Mx(a := Mv(p, j), b := Mv(p, j)); r[0] := k.Gn(); r[1] := j.Gn();
q[0] := k; q[1] := j; q[2] := j;
q[i].Mx(a := Bump(i), b := Bump(i)); r[2] := k.Gn(); r[3] := j.Gn();`,
    ),
    expected: "1 0 2 0",
  },
  {
    name: "the receiver of a METHOD call before its arguments, an address",
    vendor: true,
    shared: `${RECEIVER}FUNCTION Mv : INT VAR_IN_OUT p : POINTER TO Kb; k : Kb; END_VAR p := ADR(k); Mv := 1; END_FUNCTION
FUNCTION_BLOCK Hd
VAR k : ARRAY[0..3] OF Kb; q : REFERENCE TO Kb; END_VAR
METHOD PUBLIC Rb : INT VAR_INPUT j : INT; END_VAR q REF= k[j]; Rb := 1; END_METHOD
METHOD PUBLIC Run : INT q REF= k[0]; q.Mx(a := Rb(1), b := Rb(2)); Run := k[0].Gn() + k[1].Gn() * 100; END_METHOD
END_FUNCTION_BLOCK
`,
    program: main(
      "k, j : Kb; p : POINTER TO Kb; h : Hd;",
      `p := ADR(k); p^.Mx(a := Mv(p, j), b := Mv(p, j)); r[0] := k.Gn(); r[1] := j.Gn();
r[2] := h.Run();`,
    ),
    expected: "11 0 11",
  },
  {
    name: "the receiver of a METHOD call before an in-out passed by copy",
    shared: `${BUMP}FUNCTION_BLOCK Kb
VAR n : INT; END_VAR
METHOD PUBLIC Mx : INT VAR_INPUT a, b : INT; END_VAR VAR_IN_OUT z : INT; END_VAR n := n + 1; z := z + 1; END_METHOD
METHOD PUBLIC Gn : INT Gn := n; END_METHOD
END_FUNCTION_BLOCK
`,
    program: `VAR_GLOBAL ga : ARRAY[0..5] OF Kb; gi : INT; END_VAR
PROGRAM Main
VAR_EXTERNAL ga : ARRAY[0..5] OF Kb; gi : INT; END_VAR
VAR r : ARRAY[0..9] OF DINT; END_VAR
ga[gi].Mx(a := Bump(gi), b := 1, z := gi); r[0] := ga[0].Gn(); r[1] := gi;
END_PROGRAM
`,
    expected: "1 2",
  },
  {
    name: "a getter whose only store to a member is a FOR control variable",
    vendor: true,
    shared: `FUNCTION_BLOCK Loop
VAR v : INT; END_VAR
PROPERTY PUBLIC P : INT
GET
FOR v := 0 TO 5 DO IF v = 3 THEN P := v; RETURN; END_IF; END_FOR;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK LoopD EXTENDS Loop
PROPERTY PUBLIC Q : INT
GET
FOR v := 4 TO 9 BY 2 DO Q := Q + v; END_FOR;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    program: main("k : LoopD;", "r[0] := k.P; r[1] := k.Q;"),
    expected: "3 18",
  },
  {
    name: "ENO captured into a BOOL alias, an element, a bit and a member",
    shared: `FUNCTION F : INT VAR_INPUT a : INT; END_VAR F := a; END_FUNCTION
FUNCTION_BLOCK Kb METHOD PUBLIC M : INT M := 2; END_METHOD END_FUNCTION_BLOCK
TYPE St : STRUCT k : Kb; a : INT; END_STRUCT END_TYPE
TYPE B2 : BOOL; END_TYPE
`,
    program: main(
      "k : Kb; h : St; b : BOOL; c : B2; ba : ARRAY[0..1] OF BOOL; w : WORD; i : INT;",
      `i := F(1, ENO => b); r[0] := BOOL_TO_DINT(b);
k.M(ENO => c); r[1] := BOOL_TO_DINT(c);
h.k(ENO => ba[1]); r[2] := BOOL_TO_DINT(ba[1]);
k(ENO => w.3); r[3] := WORD_TO_DINT(w);
r[4] := BOOL_TO_DINT(h.k.ENO);`,
    ),
    expected: "1 1 1 8 1",
  },
];

describe("The name of a type or PROGRAM as a variable", () => {
  const TYPES = `TYPE Al : INT; END_TYPE
TYPE St : STRUCT a : INT; END_STRUCT END_TYPE
TYPE Ar : ARRAY[0..1] OF INT; END_TYPE
TYPE En : (q1, q2); END_TYPE
FUNCTION F : INT VAR_INPUT a : INT; END_VAR F := a; END_FUNCTION
FUNCTION_BLOCK Motor VAR_OUTPUT o : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Other END_PROGRAM
`;
  const type = (name: string, what = "variable"): string =>
    `'${name}' names a type, not a ${what}`;
  const block = (what: string): string =>
    `'Motor' names a function block, not a ${what}`;

  it.each([
    ["Al := 1;", type("Al")],
    ["St := 1;", type("St")],
    ["En := q1;", type("En")],
    ["Ar[0] := 1;", type("Ar")],
    ["Motor := 1;", block("variable")],
    ["Main := 1;", "'Main' names a PROGRAM, not a variable"],
    ["Other := 1;", "'Other' names a PROGRAM, not a variable"],
    ["FOR Al := 0 TO 3 DO x := 1; END_FOR;", type("Al")],
    ["m(o => Motor);", block("variable")],
    ["x := Main;", "'Main' names a PROGRAM, not a value"],
    ["x := TO_INT(Motor);", block("value")],
    ["x := F(Motor);", block("value")],
    ["x := F(a := Al);", type("Al", "value")],
    ["x := Ar[0];", type("Ar", "value")],
    ["IF Motor THEN x := 1; END_IF;", block("value")],
    ["CASE Al OF 1: x := 1; END_CASE;", type("Al", "value")],
  ])("refuses %s", (body, message) => {
    const source = TYPES + main("x : INT; m : Motor;", body);
    for (const [, options] of DIALECTS) {
      expect(errorsOf(source, options)).toEqual([message]);
    }
  });

  it("refuses them in the block itself, its METHOD and of a library", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK Kb
METHOD PUBLIC Mx Kb := 1; END_METHOD
Kb := 2;
END_FUNCTION_BLOCK
${main("k : Kb;", "k(); Kb();")}`),
    ).toEqual([
      "'Kb' names a function block, not a variable",
      "'Kb' names a function block, not a variable",
      "Cannot call 'Kb': it is a FUNCTION_BLOCK type, not a function or function block instance",
    ]);
    expect(
      errorsOf(main("x : INT;", "Al := 1; x := TO_INT(Motor);"), {
        libraries: [library(TYPES.replace(/PROGRAM.*\n/, ""))],
      }),
    ).toEqual([type("Al"), block("value")]);
  });

  it("takes a variable, a member and an enumeration value of the name", () => {
    expect(
      errorsOf(`${TYPES}TYPE Color : (Red, Lamp); END_TYPE
TYPE Lamp : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK Kb
VAR St : INT; END_VAR
METHOD PUBLIC M St := St + 1; END_METHOD
END_FUNCTION_BLOCK
${main("Al : INT; k : Kb; c : Color;", "Al := Al + 1; FOR Al := 0 TO 1 DO k.M(); END_FOR; c := Lamp; r[0] := SIZEOF(St);")}`),
    ).toEqual([]);
  });
});

describe("EN and ENO of a block that does not declare them", () => {
  const POUS = `FUNCTION F : INT VAR_INPUT a : INT; END_VAR F := a; END_FUNCTION
FUNCTION_BLOCK Kb METHOD PUBLIC M : INT END_METHOD END_FUNCTION_BLOCK
TYPE St : STRUCT k : Kb; a : INT; END_STRUCT END_TYPE
`;
  const VARS =
    "k : Kb; h : St; ka : ARRAY[0..1] OF Kb; s : STRING; x : INT; b : BOOL;";

  it.each([
    ["k.EN := TRUE;", "Function block 'Kb' has no member 'EN'"],
    ["b := h.k.EN;", "Function block 'Kb' has no member 'EN'"],
    ["h.EN := TRUE;", "STRUCT 'St' has no member 'EN'"],
    ["b := h.ENO;", "STRUCT 'St' has no member 'ENO'"],
    ["b := x.ENO;", "A value of type 'INT' has no member 'ENO'"],
    ...[
      "k(ENO => s);",
      "ka[1](ENO => s);",
      "h.k(ENO => s);",
      "k.M(ENO => s);",
      "ka[0].M(ENO => s);",
      "h.k.M(ENO => s);",
      "x := F(1, ENO => s);",
      "x := ABS(3, ENO => s);",
    ].map((call) => [call, "Cannot assign BOOL to STRING"]),
  ])("refuses %s", (body, message) => {
    for (const [, options] of DIALECTS) {
      expect(errorsOf(POUS + main(VARS, body!), options)).toEqual([message]);
    }
  });

  it("refuses EN in an instance's initializer", () => {
    expect(errorsOf(POUS + main("k : Kb := (EN := TRUE);", ""))).toEqual([
      "Function block 'Kb' has no member 'EN'",
    ]);
  });
});

describe("EN of a FUNCTION that declares it", () => {
  const F =
    "FUNCTION Fx : INT VAR_INPUT EN : BOOL := TRUE; a : INT; END_VAR Fx := a; END_FUNCTION\n";

  it.each([
    ["x := Fx(EN := 5, a := 1);", /^'EN' input must be a BOOL expression/],
    ["x := Fx('a', 1);", /^Cannot assign STRING to BOOL$/],
    ["x := Fx(EN := TRUE, 1, 2);", /^Too many arguments: 'Fx' has 2 /],
    ["x := Fx(EN := TRUE);", /^'Fx' is missing required input: A$/],
  ])("refuses %s", (body, message) => {
    const errors = errorsOf(F + main("x : INT;", body));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(message);
  });
});

describe("Positional arguments of a block call", () => {
  const BLOCK = `FUNCTION_BLOCK Kb
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR_IN_OUT z : INT; END_VAR
o := i; z := z + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Kd EXTENDS Kb
VAR_INPUT j : INT; END_VAR
END_FUNCTION_BLOCK
`;
  const over = (name: string, block: string): string =>
    `This positional argument is given to '${name}': VAR_OUTPUT 'o' of FUNCTION_BLOCK '${block}', declared before it, takes none; name the arguments`;
  const warnings = (vars: string, body: string): string[] =>
    build(BLOCK + main(vars, body)).warnings.map((w) => w.message);

  it("warns where one passes over an output", () => {
    const vars = "k : Kb; d : Kd; x : INT; y : INT;";
    expect(warnings(vars, "k(3, y);")).toEqual([over("z", "Kb")]);
    expect(warnings(vars, "d(3, y, 1);")).toEqual([over("z", "Kd")]);
    expect(warnings(vars, "d(3, 1, z := y);")).toEqual([over("j", "Kd")]);
  });

  it("does not warn where none does", () => {
    const vars = "k : Kb; x : INT; y : INT;";
    expect(warnings(vars, "k(3, z := y, o => x);")).toEqual([]);
    expect(warnings(vars, "k(i := 3, z := y);")).toEqual([]);
  });
});

describe.skipIf(!hasGpp)("Statements and calls (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-statements-"));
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
    ({ shared, program, expected, vendor, id }) => {
      const count = expected.split(" ").length;
      it("from the sources", () => {
        expect(run(build(shared + program), `${id}s`, count)).toBe(expected);
        if (vendor !== true) {
          const iec = build(shared + program, { dialect: "iec-3" });
          expect(run(iec, `${id}i`, count)).toBe(expected);
        }
      }, 60_000);
      it("from a library", () => {
        const r = build(program, { libraries: [library(shared)] });
        expect(run(r, `${id}l`, count)).toBe(expected);
      }, 60_000);
    },
  );

  it("gives a test file's calls the same EN", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `FUNCTION Fx : INT
VAR_INPUT EN : BOOL := TRUE; a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
Fx := a; IF a = 0 THEN ENO := FALSE; END_IF;
END_FUNCTION
FUNCTION_BLOCK Kb
VAR_INPUT EN : BOOL := TRUE; i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + i;
END_FUNCTION_BLOCK
`,
      testST: `TEST 'declared EN'
VAR k : Kb; x : INT := 9; b : BOOL := TRUE; END_VAR
k.EN := FALSE; k(i := 1); ASSERT_EQ(k.o, 0);
k(EN := TRUE, 3); ASSERT_EQ(k.o, 3);
x := Fx(FALSE, 4, b); ASSERT_EQ(x, 9); ASSERT_FALSE(b);
x := Fx(EN := TRUE, 5, ENO => b); ASSERT_TRUE(b); ASSERT_EQ(x, 5);
x := Fx(TRUE, 0, ENO => b); ASSERT_FALSE(b);
END_TEST
`,
      passSourceAst: true,
    });
    expect(stdout).toContain("1 passed");
    expect(exitCode).toBe(0);
  }, 60_000);
});
