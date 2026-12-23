// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a leading dot past a local of the name (global_scope_operator), an
 * element given twice in an initial value (repeated_named_args), and names a
 * TYPE, FUNCTION_BLOCK or INTERFACE cannot take.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = ["+global_scope_operator", "+repeated_named_args"];
const DECLARATIONS = `TYPE S1 : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
TYPE E1 : (A0, A1, A2); END_TYPE
TYPE E2 : (B0, Both); END_TYPE
TYPE E3 : (Both, C1); END_TYPE
VAR_GLOBAL n : INT; END_VAR
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
FUNCTION FN : INT
VAR_INPUT x : INT := 3; END_VAR
FN := x;
END_FUNCTION
FUNCTION_BLOCK FB
VAR i : INT; END_VAR
PROPERTY Pr : INT
SET
n := n + 1; i := Pr;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`;
const program = (variables: string, body: string): string =>
  `${DECLARATIONS}PROGRAM Main
VAR r : ARRAY[0..9] OF INT; ${variables} END_VAR
${body}
END_PROGRAM
`;
type Options = Parameters<typeof compile>[1];
const errorsOf = (
  source: string,
  options: Options = { features: FEATURES },
): string[] => compile(source, options).errors.map((e) => e.message);

describe("names and repeated elements in the checker", () => {
  it("needs global_scope_operator for a leading dot", () => {
    const sources = [
      program("FN : INT;", "r[0] := .FN();"),
      program("A1 : INT;", "r[0] := .A1;"),
      program("s : STRING(.K);", ""),
    ];
    for (const source of sources) {
      expect(errorsOf(source), source).toEqual([]);
      expect(errorsOf(source, {}), source).not.toEqual([]);
      expect(errorsOf(source, { dialect: "iec-3" }), source).not.toEqual([]);
    }
  });

  it("refuses a leading dot no typed name can stand for", () => {
    const refused = expect.stringContaining("rename the local one");
    expect(errorsOf(program("FN : FB;", "r[0] := .FN();"))).toContainEqual(
      refused,
    );
    // A value of two enumerations
    expect(errorsOf(program("Both : INT;", "r[0] := .Both;"))).toContainEqual(
      refused,
    );
  });

  it("needs repeated_named_args for an element given twice", () => {
    const source = program("s : S1 := (a := 3, a := 4);", "");
    const { errors, warnings } = compile(source, { features: FEATURES });
    expect(errors).toEqual([]);
    expect(warnings.map((w) => w.message)).toEqual([
      "Member 'a' of 'S1' is given more than once: the last value is kept",
    ]);
    const refused = "Parameter 'a' of 'S1' is given more than once";
    expect(errorsOf(source, {})).toEqual([refused]);
    expect(errorsOf(source, { dialect: "iec-3" })).toContain(refused);
    // The first value calls a FUNCTION: leaving it out could lose an effect
    expect(errorsOf(program("s : S1 := (a := FN(), a := 4);", ""))).toEqual([
      refused,
    ]);
  });

  it.each([
    [
      "TYPE BOOL : STRUCT a : INT; END_STRUCT END_TYPE",
      "TYPE 'BOOL' has the name of an elementary type; rename it",
    ],
    [
      "FUNCTION_BLOCK TIME\nEND_FUNCTION_BLOCK",
      "FUNCTION_BLOCK 'TIME' has the name of an elementary type; rename it",
    ],
    [
      "TYPE S1 : STRUCT c : INT; END_STRUCT END_TYPE",
      "Duplicate TYPE declaration: S1",
    ],
    [
      "TYPE FB : INT; END_TYPE",
      "'FB' names two declarations: TYPE and FUNCTION_BLOCK",
    ],
    [
      "INTERFACE FB\nEND_INTERFACE",
      "'FB' names two declarations: INTERFACE and FUNCTION_BLOCK",
    ],
  ])("refuses in every dialect: %s", (declaration, message) => {
    const source = `${program("", "")}${declaration}\n`;
    for (const options of [{}, { dialect: "iec-3" }]) {
      expect(errorsOf(source, options)).toContain(message);
      // A name recovered from a syntax error is not judged
      expect(
        errorsOf(`${source}TYPE A : OF INT; END_TYPE\n`, options),
      ).not.toContain(message);
    }
  });
});

describe.skipIf(!hasGpp)("names and repeated elements at run time", () => {
  let dir = "";
  let pchPath = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-names-"));
    pchPath = createPCH(dir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("reaches past locals and keeps the last element", () => {
    const result = compile(
      program(
        `FN : INT; E1 : INT; A2 : INT := 9; A1 : INT := 8; K : INT := 2; t : STRING(.K) := 'abcdefgh';
s : S1 := (a := 3, b := 2, a := 4); f : FB := (Pr := 3, Pr := 4);`,
        `r[0] := .FN(); r[1] := .FN(7); r[2] := .A2; r[3] := .E1.A1; r[4] := E1#A2; r[5] := LEN(t);
r[6] := s.a; r[7] := s.b; r[8] := f.i; r[9] := n;`,
      ),
      { headerFileName: "generated.hpp", features: FEATURES },
    );
    expect(result.errors).toEqual([]);
    expect(
      compileAndRunStandalone({
        tempDir: dir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "names",
        mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  Program_MAIN prog;
  prog.run();
  for (int i = 0; i < 10; i++) std::cout << (int)prog.R[i].get() << " ";
}
`,
      }).trim(),
    ).toBe("3 7 2 1 2 5 4 2 4 2");
  }, 120_000);
});
