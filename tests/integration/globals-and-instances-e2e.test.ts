// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Globals and instances in g++: a CONFIGURATION global given to a VAR_INPUT
 * ARRAY[*] or named like a type, FB_init of an ARRAY TYPE of blocks beside a
 * variable named like the block, and a block held in an alias of a STRUCT.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const cfg = (globals = ""): string => `CONFIGURATION C0
${globals}
RESOURCE R ON PLC
TASK t0(INTERVAL := T#20ms, PRIORITY := 0);
PROGRAM I WITH t0 : Main;
END_RESOURCE
END_CONFIGURATION`;

/** Program, the variables of its instance to read after one cycle, their values. */
type Case = [name: string, source: string, variables: string, values: string];

const CASES: Case[] = [
  [
    "views a copy of a shared ARRAY, member and element",
    `TYPE S : STRUCT arr : ARRAY[0..3] OF DINT; END_STRUCT;
END_TYPE
FUNCTION FV : DINT
VAR_INPUT v : ARRAY[*] OF DINT; k : DINT; END_VAR
FV := v[1] * 10 + k;
END_FUNCTION
FUNCTION Bump : INT
VAR_EXTERNAL ar : ARRAY[0..3] OF DINT; idx : INT; END_VAR
ar[1] := ar[1] + 100; idx := 1; Bump := 1;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD PUBLIC M : DINT
VAR_INPUT v : ARRAY[*] OF DINT; END_VAR
M := v[1];
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR_EXTERNAL ar : ARRAY[0..3] OF DINT; END_VAR
VAR f : ARRAY[0..1] OF FB; o : DINT; END_VAR
o := f[1].M(ar);
END_FUNCTION_BLOCK
FUNCTION FE : DINT
VAR_EXTERNAL ar : ARRAY[0..3] OF DINT; END_VAR
FE := FV(v := (ar), k := 3);
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL ar : ARRAY[0..3] OF DINT; a : S; as1 : ARRAY[0..1] OF S; idx : INT; END_VAR

VAR x,y,z,w,u,t,q,n,r : DINT; h : H; hh : ARRAY[0..1] OF FB; END_VAR
x := FV(ar, 1); y := hh[0].M(ar); z := FV(a.arr, 2); as1[1].arr[1] := 7; idx := 1;
w := FV(as1[idx].arr, 0); h(); t := FE();  n := ar[1];
idx := 0; u := FV(as1[idx].arr, Bump()); r := FV(ar, Bump());
IF FV(ar, 0) > 5 THEN n := n; END_IF;
END_PROGRAM
${cfg(`VAR_GLOBAL ar : ARRAY[0..3] OF DINT := [1,2,3,4]; a : S := (arr := [5,6]); as1 : ARRAY[0..1] OF S := [(arr := [0,4])]; idx : INT; END_VAR`)}`,
    "X Y Z W U T N R",
    "21 2 62 70 41 23 2 1021",
  ],
  [
    "views what a reference to a shared ARRAY refers to",
    `TYPE TA : ARRAY[0..3] OF DINT;
END_TYPE
TYPE S : STRUCT arr : TA; r : REFERENCE TO TA; END_STRUCT;
END_TYPE
FUNCTION FV : DINT
VAR_INPUT v : ARRAY[*] OF DINT; k : DINT; END_VAR
FV := v[1] + k;
END_FUNCTION
FUNCTION K : DINT
VAR_EXTERNAL ar : TA; END_VAR
ar[1] := ar[1] + 100; K := 0;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL ar : TA; gs : S; ga : ARRAY[0..1] OF S; ix : INT; END_VAR
VAR rr : REFERENCE TO TA; rs : REFERENCE TO S; ls : S; as2 : ARRAY[0..1] OF S; x1,x2,x3,x4,x5,x6,x7,x8,x9 : DINT; END_VAR
rr REF= ar; rs REF= gs; ls.r REF= ar; gs.r REF= ar; gs.arr[1] := 7; as2[1].r REF= ar; ga[1].arr[1] := 8; ix := 1;
x1 := FV(rr, 0); x2 := FV(rs.arr, 0); x3 := FV(ls.r, 0); x4 := FV(gs.r, 0); x5 := FV(as2[1].r, 0); x6 := FV(rr, K()); x7 := FV(ga[ix].arr, K()); x8 := FV(ls.r, K()); x9 := FV(ls.arr, K());
IF FV(ga[ix].arr, 0) > 5 THEN x9 := x9 + 1; END_IF;
END_PROGRAM
${cfg(`VAR_GLOBAL ar : TA := [1,2,3,4]; gs : S; ga : ARRAY[0..1] OF S; ix : INT; END_VAR`)}`,
    "X1 X2 X3 X4 X5 X6 X7 X8 X9",
    "2 7 2 2 2 2 8 202 1",
  ],
  [
    "runs FB_init beside a variable named like the block",
    `FUNCTION_BLOCK A
VAR n : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR
n := k;
END_METHOD
METHOD PUBLIC G : INT G := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Z
VAR n : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
n := 9;
END_METHOD
END_FUNCTION_BLOCK
TYPE AR : ARRAY[0..1] OF A; AZ : ARRAY[0..1] OF Z;
END_TYPE
FUNCTION_BLOCK H
VAR a : INT; z : INT; b : AR[(k := 3), (k := 4)]; bz : AZ; END_VAR
METHOD PUBLIC M : INT
VAR a : INT; b : AR[(k := 5), (k := 6)]; END_VAR
a := b[1].G(); M := a;
END_METHOD a := b[1].G(); z := bz[1].n;
END_FUNCTION_BLOCK
FUNCTION FF : INT
VAR a : INT; b : AR(k := 8); END_VAR
a := b[0].G(); FF := a;
END_FUNCTION
PROGRAM Main
VAR a : INT; b : AR[(k := 3), (k := 4)]; h : H; x1, x2, x3, x4 : INT; END_VAR
a := b[1].G(); h(); x1 := h.a; x2 := h.M(); x3 := FF(); x4 := h.z;
END_PROGRAM
${cfg()}`,
    "A X1 X2 X3 X4",
    "4 4 6 8 9",
  ],
  [
    "calls a block held in an alias of a STRUCT",
    `FUNCTION_BLOCK F
VAR_INPUT i : INT; END_VAR
VAR n : INT; END_VAR
METHOD PUBLIC G : INT G := n;
END_METHOD n := n + 1 + i;
END_FUNCTION_BLOCK
TYPE S : STRUCT p : F; q : ARRAY[0..1] OF F; END_STRUCT; AS1 : S; AS2 : AS1; T : STRUCT m : AS2; ma : ARRAY[0..1] OF AS2; END_STRUCT; AT1 : T; TARR : ARRAY[0..1] OF AS2;
END_TYPE
FUNCTION_BLOCK H
VAR a : ARRAY[0..1] OF AS2; END_VAR
a[1].p(i := 2);
END_FUNCTION_BLOCK
PROGRAM Main
VAR a2 : ARRAY[1..2] OF AS1; b : ARRAY[0..1] OF AS2; t : ARRAY[0..1] OF AT1; c : TARR; r : REF_TO AS1; h : H; x1,x2,x3,x4,x5,x6,x7 : INT; END_VAR
a2[2].p(); b[1].p(i := 4); t[1].m.p(); t[1].ma[0].p(); c[1].p(); c[1].q[1](); r := REF(a2[2]); r^.p(); h();
x1 := a2[2].p.G(); x2 := b[1].p.n; x3 := t[1].m.p.n; x4 := t[1].ma[0].p.n; x5 := c[1].p.n; x6 := c[1].q[1].n; x7 := h.a[1].p.G();
END_PROGRAM
${cfg()}`,
    "X1 X2 X3 X4 X5 X6 X7",
    "2 5 1 1 1 1 3",
  ],
  [
    "reaches a CONFIGURATION global named like a type",
    `TYPE Speed : INT; E : (e1, e2); S : STRUCT q : INT; END_STRUCT; TA : ARRAY[0..2] OF INT;
END_TYPE
INTERFACE Itf
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION Rd : INT
VAR_EXTERNAL speed : Speed; END_VAR
VAR l : Speed; END_VAR
l := speed; Rd := l;
END_FUNCTION
FUNCTION_BLOCK FQ
VAR_EXTERNAL speed : Speed; END_VAR
VAR __x : INT; speed_ : INT := 5; l : Speed; END_VAR
METHOD PUBLIC G : INT
VAR_EXTERNAL s : S; END_VAR
G := s.q + speed;
END_METHOD l := speed; speed := l + speed_;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL speed : Speed; e : E; s : S; ta : TA; itf : INT; END_VAR
VAR i : INT := speed; l : Speed; f : FQ; p : REF_TO INT; x1,x2,x3,x4,x5 : INT; le : E; END_VAR
speed := speed + 1; e := e2; le := e; s.q := 4; ta[1] := 6; f(); x1 := speed; x2 := f.G(); x3 := ta[1] + itf; x4 := Rd(); p := REF(itf); p^ := 3; x5 := itf + i;
END_PROGRAM
${cfg(`VAR_GLOBAL speed : Speed := 9; e : E; s : S; ta : TA; itf : INT := 1; END_VAR`)}`,
    "X1 X2 X3 X4 X5 I",
    "15 19 7 15 12 9",
  ],
];

const TWICE_NAMED = `TYPE Speed : INT; S : STRUCT q : ARRAY[0..1] OF INT; END_STRUCT; END_TYPE
FUNCTION Sum : INT
VAR_INPUT v : ARRAY[*] OF INT; END_VAR
Sum := v[0] + v[1];
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL speed : Speed; s : S; END_VAR
speed := speed + 1;
END_PROGRAM
${cfg("VAR_GLOBAL speed : Speed := 9; s : S := (q := [3, 4]); END_VAR")}`;

describe.skipIf(!hasGpp)("globals and instances in g++", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-globals-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(CASES)("%s", (name, source, variables, values) => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features: ["+fb_init"],
    });
    expect(result.errors).toEqual([]);
    const printed = variables
      .split(" ")
      .map((v) => `std::cout << (long long)c.I.${v}.get() << " ";`)
      .join("\n");
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name.replace(/\W/g, "_"),
      mainCode: `#include <iostream>
int main() {
  strucpp::Configuration_C0 c;
  c.I.run();
  ${printed}
}
`,
    });
    expect(out).toBe(values);
  });

  it("reaches such globals from a TEST of a threaded build", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: TWICE_NAMED,
      testST: `TEST 'globals'
VAR p : Main; END_VAR
p();
ASSERT_EQ(speed, 10);
speed := 20;
p();
ASSERT_EQ(speed, 21);
ASSERT_EQ(Sum(s.q), 7);
END_TEST
`,
      passSourceAst: true,
      isTestBuild: true,
      cxxFlags: ["-DSTRUCPP_THREADED", "-pthread"],
    });
    expect(stdout).toContain("PASS");
    expect(exitCode).toBe(0);
  });
});

describe("an ARRAY[*] input of a METHOD called through a chain", () => {
  const errors = (argument: string): string[] =>
    compile(`FUNCTION_BLOCK FB
METHOD PUBLIC M : DINT
VAR_INPUT v : ARRAY[*] OF DINT; END_VAR
M := v[1];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : ARRAY[0..1] OF FB; r : ARRAY[0..1] OF REAL; a : ARRAY[0..1] OF DINT; x : DINT; END_VAR
x := f[0].M(${argument});
END_PROGRAM`).errors.map((e) => e.message);

  it("takes an ARRAY of its element type", () => {
    expect(errors("a")).toEqual([]);
    expect(errors("[1, 2]")).toEqual([]);
  });

  it("refuses an ARRAY of another element type", () => {
    expect(errors("r")).toEqual([
      "VAR_INPUT 'v' of type ARRAY[*] OF DINT cannot be bound to a variable of type ARRAY[0..1] OF REAL",
    ]);
  });
});

describe("a block held in an alias of a STRUCT", () => {
  const errors = (call: string): string[] =>
    compile(`FUNCTION_BLOCK F
END_FUNCTION_BLOCK
TYPE S : STRUCT p : F; k : INT; END_STRUCT; A : S; END_TYPE
PROGRAM Main
VAR a : ARRAY[1..2] OF A; END_VAR
a[2].${call}();
END_PROGRAM`).errors.map((e) => e.message);

  it("refuses a call of what is no block", () => {
    expect(errors("p")).toEqual([]);
    expect(errors("k")).toEqual([
      "'a[...].k' is a member that is not a function block instance, not a method",
    ]);
    expect(errors("zz")).toEqual([
      expect.stringContaining("it is not a function block instance"),
    ]);
  });
});

describe("a CONFIGURATION global named like another declaration", () => {
  it.each([
    ["TYPE G1 : INT; END_TYPE", []],
    ["FUNCTION_BLOCK G1\nEND_FUNCTION_BLOCK", []],
    ["INTERFACE G1\nEND_INTERFACE", []],
    ["PROGRAM G1\nEND_PROGRAM", ["a PROGRAM"]],
  ])("%s", (declaration, nouns) => {
    const { errors } = compile(`${declaration}
PROGRAM Main
END_PROGRAM
${cfg("VAR_GLOBAL G1 : INT; END_VAR")}`);
    expect(errors.map((e) => e.message)).toEqual(
      nouns.map(
        (noun) =>
          `Global 'G1' of CONFIGURATION C0 is also declared as ${noun}; rename one of them`,
      ),
    );
  });
});

describe("an error in a TASK's property", () => {
  it.each([
    ["INTERVAL := T#500us, PRIORITY := 1", "below a millisecond"],
    ["INTERVAL := T#5ms, PRIORITY := 70000", "outside the range"],
    ["INTERVAL := T#5ms, PRIORITY := 1, SINGLE := nope", "SINGLE takes"],
  ])("names its file and line: %s", (properties, text) => {
    const { errors } = compile(
      `PROGRAM Main
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK t(${properties});
PROGRAM a WITH t : Main;
END_RESOURCE
END_CONFIGURATION`,
      { fileName: "tasks.st" },
    );
    expect(errors).toEqual([
      expect.objectContaining({
        message: expect.stringContaining(text),
        file: "tasks.st",
        line: 5,
      }),
    ]);
  });
});
