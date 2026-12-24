// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Feature global_scope_operator: `.x` reaches the global past every local
 * meaning of the name, or is refused; it never reads the local one.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const OPTIONS: NonNullable<Parameters<typeof compile>[1]> = {
  fileName: "GVL.st",
  headerFileName: "generated.hpp",
  features: [
    "+named_global_lists",
    "+qualified_only_attribute",
    "+global_scope_operator",
    "+repeated_named_args",
    "+sibling_field_defaults",
  ],
};
const LIST = {
  fileName: "GQ.st",
  source: `{attribute 'qualified_only'}
VAR_GLOBAL x : INT := 100; y : INT := .x; END_VAR
`,
};

const GLOBALS = `FUNCTION_BLOCK FB_ACT
VAR_OUTPUT o : INT; END_VAR
o := o + 9;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA
VAR_INPUT RESET : BOOL; i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i;
END_FUNCTION_BLOCK
FUNCTION FF : INT
FF := 1;
END_FUNCTION
VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
VAR_GLOBAL x : INT := 7; q : INT; gb : BOOL := TRUE; Act : FB_ACT; g : FA; END_VAR
`;

const errors = (source: string): string[] =>
  compile(GLOBALS + source, OPTIONS).errors.map((e) => e.message);
const main = (vars: string, body: string): string =>
  `PROGRAM Main
VAR ${vars} END_VAR
${body}
END_PROGRAM
`;

describe("a leading dot past a local name", () => {
  it("is refused where only the local exists", () => {
    expect(
      errors(
        `PROGRAM Main
VAR CONSTANT LK : INT := 1; END_VAR
VAR a : ARRAY[0...LK] OF BYTE; END_VAR
END_PROGRAM
`,
      ),
    ).not.toEqual([]);
    expect(
      errors(
        "TYPE S : STRUCT v : INT := 1; b : INT := .v; END_STRUCT END_TYPE\n",
      ),
    ).toEqual(["'.V' names no global variable: 'v' is a field of the STRUCT"]);
    expect(
      compile(GLOBALS, {
        ...OPTIONS,
        additionalSources: [
          { ...LIST, source: LIST.source.replace(/x/g, "own") },
        ],
      }).errors,
    ).not.toEqual([]);
  });

  it("is refused for a FUNCTION a METHOD of its name hides", () => {
    expect(
      errors(`FUNCTION_BLOCK FB
VAR_OUTPUT a : INT; END_VAR
METHOD FF : INT
FF := 2;
END_METHOD
a := .FF();
END_FUNCTION_BLOCK
`),
    ).toEqual([
      expect.stringContaining(
        "'.FF' names a POU, a type or an enumeration value that a local 'FF' hides",
      ),
    ]);
  });

  it("starts the first statement after a header or an accessor's keyword", () => {
    for (const type of [
      "INT",
      "STRING(20)",
      "POINTER TO INT",
      "REFERENCE TO INT",
      "ARRAY[0..1] OF INT",
    ]) {
      expect(
        errors(`FUNCTION_BLOCK FB
METHOD PUBLIC M : ${type}
.x := 1;
END_METHOD
PROPERTY P : INT
GET
.x := 1;
P := 2;
END_GET
SET
.x := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`),
      ).toEqual([]);
    }
  });

  it("leaves a member on the next line, or after a member named as an operator", () => {
    expect(
      errors(`TYPE T : STRUCT z : INT; x : INT; END_STRUCT END_TYPE
TYPE S : STRUCT Mod : T; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR s1 : S; t1 : T; r1 : INT; END_VAR
METHOD M : INT
t1
.x := 1;
END_METHOD
r1 := s1.Mod.z;
END_FUNCTION_BLOCK
`),
    ).toEqual([]);
  });

  it("follows AND_THEN and OR_ELSE", () => {
    expect(
      errors(main("b : BOOL;", "b := b AND_THEN .gb; b := b OR_ELSE .gb;")),
    ).toEqual([]);
  });
});

describe("an argument a later one overrides", () => {
  it("is checked", () => {
    const undeclared = errors(main("f : FA;", "f(i := nope, i := 2);"));
    expect(undeclared).toEqual([expect.stringContaining("nope")]);
    expect(errors(main("f : FA;", "f(i := 'abc', i := 2);"))).toHaveLength(1);
  });

  it("is refused when it may read a PROPERTY", () => {
    expect(
      errors(`FUNCTION_BLOCK FC
PROPERTY Pr : INT
GET
Pr := 1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
${main("f : FA; c : FC;", "f(i := c.Pr, i := 2);")}`),
    ).toEqual(["Parameter 'i' of 'FA' is given more than once"]);
  });

  it("is refused for a local and a global output target of one name", () => {
    expect(errors(main("f : FA; q : INT;", "f(o => .q, o => q);"))).toEqual([
      "Parameter 'o' of 'FA' is given more than once",
    ]);
  });
});

describe.skipIf(!hasGpp)("a leading dot built and run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-dotscope-"));
    pchPath = createPCH(tempDir);
  }, 120000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("reads and calls the global one", () => {
    const r = compile(
      `${GLOBALS}{attribute 'qualified_only'}
TYPE E : (K := 1, EA := .K); END_TYPE
TYPE S : STRUCT K : INT := 1; b : INT := .K; c : INT := .K + K; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT a : INT; END_VAR
METHOD Act : INT
a := a + 100;
END_METHOD
.Act();
a := a + .Act.o;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2
VAR_OUTPUT a : INT; END_VAR
METHOD Act : INT
a := 100;
END_METHOD
GVL.Act();
a := a + GVL.Act.o;
END_FUNCTION_BLOCK
PROGRAM Main
VAR CONSTANT K : INT := 1; J : INT := .K; END_VAR
VAR
a1 : ARRAY[0...K] OF BYTE; a2 : ARRAY[0...K + 1] OF BYTE; a3 : ARRAY[0..J] OF BYTE;
sr : INT(0...K); s : S; f : FB; f2 : FB2; g : FB_ACT;
o1, o2, o3, o4, o5, o6, o7, o8 : INT;
END_VAR
o1 := TO_INT(SIZEOF(a1)) * 100 + TO_INT(SIZEOF(a2)) * 10 + TO_INT(SIZEOF(a3));
sr := 3;
o2 := sr;
o3 := TO_INT(E.EA);
o4 := s.b * 10 + s.c;
f();
o5 := f.a;
.g(RESET := TRUE, i := 4, i := 5);
o6 := .g.o;
o7 := GQ.y;
f2();
o8 := f2.a;
END_PROGRAM
`,
      { ...OPTIONS, additionalSources: [LIST] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << p.O1 << " " << p.O2 << " " << p.O3 << " " << p.O4 << " "
            << p.O5 << " " << p.O6 << " " << p.O7 << " " << p.O8;
  return 0;
}
`,
      testName: "dot_scope",
    });
    expect(out.trim()).toBe("454 3 3 34 9 5 7 18");
  }, 60000);
});
