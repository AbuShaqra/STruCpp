// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * FOR loops over enumerations, in/outs and variables named as their type,
 * mixed signs in STRUCT defaults, pointers as arguments, and the refusals of
 * a pointer, an interface, an ARRAY or a FUNCTION's name used as a value.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const BASE = `VAR_GLOBAL CONSTANT KD : UDINT := 5; KN : DINT := -8; KUL : ULINT := 5; KL : LINT := -8; KB : BYTE := 16#0F; KW : WORD := 16#F0; END_VAR
TYPE TE : (e1, e2, e3, e4) DINT; END_TYPE
TYPE KE : (k1, k2, k3); END_TYPE
TYPE AI : INT; END_TYPE
TYPE GA : INT(0..9); END_TYPE
TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
TYPE AR : ARRAY[0..1] OF INT; END_TYPE
TYPE SD : STRUCT c1 : BOOL := KD > KN; c2 : BOOL := KUL > KL; c3 : BOOL := NOT (KD < KN); c4 : WORD := NOT (KB OR KW); END_STRUCT END_TYPE
VAR_GLOBAL ga : GA; END_VAR
INTERFACE IK METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FK IMPLEMENTS IK METHOD M : INT M := 4; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FL
VAR_IN_OUT k : AI; END_VAR
VAR_OUTPUT n : INT; END_VAR
METHOD PUBLIC M : INT VAR_INST kn : GA; END_VAR FOR kn := 0 TO 3 DO M := M + kn; END_FOR END_METHOD
FOR k := 0 TO 3 DO n := n + k; END_FOR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBI
VAR PUBLIC o : POINTER TO ST; END_VAR
METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; pp : POINTER TO ST; END_VAR o := pp; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBV
METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; vv : ST; END_VAR END_METHOD
END_FUNCTION_BLOCK
FUNCTION Foo : INT Foo := 7; END_FUNCTION
FUNCTION FST : ST FST.a := 5; END_FUNCTION
FUNCTION FAR : AR FAR[1] := 6; END_FUNCTION
FUNCTION Bar : INT VAR_INPUT n : INT; END_VAR Bar := n; END_FUNCTION
FUNCTION TKV : BOOL VAR_INPUT v : PVOID; END_VAR TKV := v <> 0; END_FUNCTION
FUNCTION TKI : INT VAR_INPUT v : IK; END_VAR TKI := v.M(); END_FUNCTION
FUNCTION INO : INT VAR_IN_OUT v : ST; END_VAR INO := v.a; END_FUNCTION
FUNCTION TPS : INT VAR_INPUT v : POINTER TO STRING; END_VAR TPS := LEN(v^); END_FUNCTION
`;

const VARIABLES = `x : ST := (a := 3); q : POINTER TO ST := ADR(x); i : INT; s : STRING := 'ab'; ps : POINTER TO STRING; aa : AR;
bf : FK; pf : POINTER TO FK := ADR(bf); itf : IK; pv : PVOID; ke : KE; te : TE; m : INT := -1; ud : UDINT; n : INT; b : BOOL;`;

const main = (variables: string, body: string): string => `${BASE}PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; ${VARIABLES} ${variables}
END_VAR
${body}
END_PROGRAM
`;

const RUNS: Array<[string, string, string, string]> = [
  [
    "loops over an enumeration, by its base type",
    "",
    `FOR te := e3 TO e1 BY m DO n := n + 1; END_FOR r[0] := n; n := 0;
FOR te := e2 TO ud BY -1 DO n := n + 1; END_FOR r[1] := n; n := 0;
FOR te := e4 TO e1 BY m - 1 DO n := n + 1; END_FOR r[2] := n; n := 0;
FOR ke := k1 TO k3 DO n := n + ke; END_FOR r[3] := n;`,
    "3 2 2 3",
  ],
  [
    "loops whose variable is named as its type, an in/out or a VAR_INST",
    "ai : AI; f : FL; k0 : AI;",
    `FOR ai := 0 TO 3 DO n := n + ai; END_FOR r[0] := n; n := 0;
FOR ga := 6 TO 0 BY -2 DO n := n + ga; END_FOR r[1] := n;
f(k := k0); r[2] := f.n; r[3] := k0; r[4] := f.M();`,
    "6 12 6 4 6",
  ],
  [
    "mixed signs and NOT in STRUCT defaults",
    "d : SD;",
    `IF d.c1 THEN r[0] := 1; END_IF; IF d.c2 THEN r[1] := 1; END_IF; IF d.c3 THEN r[2] := 1; END_IF; r[3] := d.c4;`,
    "1 1 1 65280",
  ],
  [
    "pointers as arguments",
    "f1 : FBI(pp := ADR(x)); f2 : FBI(pp := 0); f3 : FBI(pp := q); f4 : FBV(vv := x);",
    `r[0] := f1.o^.a; IF f2.o = 0 THEN r[1] := 1; END_IF; r[2] := f3.o^.a; IF TKV(q) AND TKV(ADR(x)) THEN r[3] := 1; END_IF;
r[4] := INO(q^); r[5] := TKI(pf^); ps := ADR(s); r[6] := TPS(ps) + TPS(ADR(s)); pv := ADR(Foo); IF pv <> 0 THEN r[7] := 1; END_IF;`,
    "3 1 3 1 3 4 4 1",
  ],
];

const CALL_FOO = "'Foo' names a function; call it with 'Foo(...)'";
const CARET = "write '^' after the pointer to take what it points to";
const REFUSED: Array<[string, string]> = [
  ["IF Foo = 7 THEN ; END_IF", CALL_FOO],
  ["FOR i := 0 TO Foo DO ; END_FOR", CALL_FOO],
  ["i := Bar(Foo);", CALL_FOO],
  ["i := ABS(Foo);", CALL_FOO],
  ["Foo := 3;", CALL_FOO],
  ["i := FST.a;", "'FST' names a function; call it with 'FST(...)'"],
  ["i := FAR[1];", "'FAR' names a function; call it with 'FAR(...)'"],
  ["i := LEN;", "'LEN' names a function; call it with 'LEN(...)'"],
  ["i := INO(q);", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  ["i := TKI(pf);", `Cannot assign POINTER TO FK to IK: ${CARET}`],
  ["pv := itf;", "Cannot assign IK to __XWORD"],
  ["i := itf;", "Cannot assign IK to INT"],
  [
    "ps := 'abc';",
    "Cannot assign STRING to POINTER TO STRING(80): take the variable's address with ADR(...)",
  ],
];

const REFUSED_DECLARATIONS: Array<[string, string]> = [
  ["g : INT := Foo;", CALL_FOO],
  ["f : FBV(vv := q);", `Cannot assign POINTER TO ST to ST: ${CARET}`],
  [
    "pp : POINTER TO AR; bb : AR := pp;",
    `Cannot assign POINTER TO AR to AR: ${CARET}`,
  ],
  ["pw : PVOID := aa;", "Cannot assign an array to a single value"],
  ["i2 : IK := pf;", `Cannot assign POINTER TO FK to IK: ${CARET}`],
];

describe("values that are none", () => {
  const errors = (source: string): string[] =>
    compile(source, { features: FEATURES }).errors.map((e) => e.message);

  it.each(REFUSED)("refuses %s", (body, message) => {
    expect(errors(main("", body))).toEqual([message]);
  });

  it.each(REFUSED_DECLARATIONS)("refuses %s", (declaration, message) => {
    expect(errors(main(declaration, ""))).toEqual([message]);
  });
});

describe.skipIf(!hasGpp)("loop variables and pointers — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-loopvars-"));
    pchPath = createPCH(tempDir);
  });

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(RUNS)("runs %s", (name, variables, body, expected) => {
    const result = compile(main(variables, body), {
      features: FEATURES,
      headerFileName: "generated.hpp",
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const output = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name.replace(/\W/g, "_").slice(0, 40),
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN program;
  program.run();
  for (int i = 0; i < ${expected.split(" ").length}; ++i)
    std::cout << static_cast<int32_t>(program.R[i]) << " ";
  return 0;
}
`,
    });
    expect(output.trim()).toBe(expected);
  });
});
