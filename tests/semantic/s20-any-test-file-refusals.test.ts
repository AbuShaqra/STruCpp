// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 95 review 4: a `--test` file's value for an ANY input (a call of a
 * FUNCTION, an FB local or reached through members, a METHOD, or a store) is
 * refused with one message; `__SYSTEM.TYPE_CLASS` / `__SYSTEM.AnyType` in a
 * test file whose sources use no ANY input name what is missing. Review 5:
 * the other arguments of such a call are still checked; an FB's positional
 * call skips its outputs; an FB in a STRUCT field, a library FUNCTION and a
 * METHOD of an extended INTERFACE are refused too. Review 6: a library
 * FUNCTION input declared `__SYSTEM.AnyType` is no generic input; an FB in a
 * STRUCT's ARRAY field and one reached through a type alias are refused.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const SOURCE = `
FUNCTION FN : DINT
VAR_INPUT v : ANY; END_VAR
FN := v.diSize;
END_FUNCTION
INTERFACE I
METHOD M : DINT
VAR_INPUT a : ANY; END_VAR
END_METHOD
END_INTERFACE
INTERFACE I2 EXTENDS I
END_INTERFACE
TYPE ST : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB IMPLEMENTS I2
VAR_INPUT v : ANY; n : INT; END_VAR
METHOD M : DINT
VAR_INPUT a : ANY; END_VAR
M := a.diSize;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
METHOD M : DINT
VAR_INPUT v : ANY; END_VAR
M := v.diSize;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT v : ANY; END_VAR
o := 1;
END_FUNCTION_BLOCK
TYPE SF : STRUCT fb : FB; fbs : ARRAY[1..2] OF FB; END_STRUCT; END_TYPE
TYPE STA : SF; END_TYPE
TYPE FAL : FB; END_TYPE
PROGRAM Main
VAR i : INT; f : FB; h : H; sf : SF; END_VAR
f(v := i);
END_PROGRAM
`;

const LIBRARY = `
FUNCTION_BLOCK LFB
VAR_INPUT v : ANY; n : INT; END_VAR
VAR_OUTPUT r : DINT; END_VAR
r := v.diSize;
END_FUNCTION_BLOCK
FUNCTION LF : DINT
VAR_INPUT v : ANY; END_VAR
LF := v.diSize;
END_FUNCTION
`;

/** Library FUNCTIONs taking the descriptor itself, no generic input. */
const DESCRIPTOR_LIBRARY = `
FUNCTION LSYS : INT
VAR_INPUT d : __SYSTEM.AnyType; END_VAR
LSYS := DINT_TO_INT(d.diSize);
END_FUNCTION
FUNCTION LREF : INT
VAR_INPUT d : REFERENCE TO __SYSTEM.AnyType; END_VAR
LREF := 1;
END_FUNCTION
FUNCTION LPTR : INT
VAR_INPUT d : POINTER TO __SYSTEM.AnyType; END_VAR
LPTR := 1;
END_FUNCTION
FUNCTION LIO : INT
VAR_IN_OUT d : __SYSTEM.AnyType; END_VAR
LIO := 1;
END_FUNCTION
`;

/** `source` as a loaded archive named `name`. */
const library = (source = LIBRARY, name = "tl"): StlibArchive => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
  });
  expect(r.errors).toEqual([]);
  return r.archive;
};

const NO_ANY = `
PROGRAM Main
VAR i : INT; END_VAR
i := 1;
END_PROGRAM
`;

/** The errors of a test file over `source`, as `line:column message`. */
const errorsOf = (body: string, libraries: StlibArchive[] = []): string[] => {
  const src = compile(SOURCE, { isTestBuild: true, libraries });
  expect(src.errors).toEqual([]);
  const parsed = parseTestFile(
    `TEST 't'\nVAR m : Main; f : FB; h : H; itf : I; i2 : I2; f2 : FB2; sf : SF; sa : STA; fl : FAL; s : ST; lf : LFB; a : __SYSTEM.AnyType; i : INT; z : DINT; END_VAR\n${body}\nEND_TEST\n`,
    "t.st",
  );
  expect(parsed.errors).toEqual([]);
  return analyzeTestFile(
    parsed.testFile!,
    src.symbolTables!,
    src.ast,
  ).errors.map((e) => `${e.line}:${e.column} ${e.message}`);
};

const refused = (input: string): string =>
  `Passing a value to the generic (ANY) input '${input}' is not supported in a test file yet`;

describe("S20 item 95 review 4: ANY inputs in a test file", () => {
  it.each([
    ["a local FB, by name", "f(v := i);", "3:8", "v"],
    ["a local FB, by position", "f(i, 2);", "3:3", "v"],
    ["an FB reached through members", "m.f(v := m.i);", "3:10", "v"],
    ["a METHOD", "z := f.M(i);", "3:10", "a"],
    ["a METHOD of a variable named as its type", "z := h.M(i);", "3:10", "v"],
    ["a METHOD in an ASSERT", "ASSERT_EQ(h.M(i), 2);", "3:15", "v"],
    ["a METHOD reached through members", "z := m.f.M(a := i);", "3:17", "a"],
    ["a METHOD of an INTERFACE", "z := itf.M(i);", "3:12", "a"],
    ["a FUNCTION", "z := FN(i);", "3:9", "v"],
    ["a store into an FB's input", "f.v := i;", "3:1", "v"],
    ["a store reached through members", "m.f.v := i;", "3:1", "v"],
    ["an FB with an output first, by position", "f2(i);", "3:4", "v"],
    ["an FB in a STRUCT field", "sf.fb(v := i);", "3:12", "v"],
    ["a store into an FB in a STRUCT field", "sf.fb.v := i;", "3:1", "v"],
    ["an FB in a member's STRUCT field", "m.sf.fb(v := i);", "3:14", "v"],
    ["a METHOD of an extended INTERFACE", "z := i2.M(i);", "3:11", "a"],
    ["an FB in a STRUCT's ARRAY field", "sf.fbs[1](v := i);", "3:16", "v"],
    ["a store into it", "sf.fbs[2].v := i;", "3:1", "v"],
    ["an FB in a STRUCT reached by an alias", "sa.fb(v := i);", "3:12", "v"],
    ["a store into it", "sa.fb.v := i;", "3:1", "v"],
    ["an FB reached by an alias", "fl(v := i);", "3:9", "v"],
  ])("refuses a value for %s with one message", (_what, body, at, input) => {
    expect(errorsOf(body, [library()])).toEqual([`${at} ${refused(input)}`]);
  });

  it.each([
    ["a library FUNCTION, by position", "z := LF(i);", "3:9", "v"],
    ["a library FUNCTION, by name", "z := LF(v := i);", "3:14", "v"],
    ["a library FB", "lf(v := i);", "3:9", "v"],
  ])("refuses a value for %s", (_what, body, at, input) => {
    expect(errorsOf(body, [library()])).toEqual([`${at} ${refused(input)}`]);
  });

  it.each([
    [
      "a STRING for an INT input",
      "f(n := 'abc');",
      "Cannot assign STRING to INT",
    ],
    [
      "a STRUCT for an INT input",
      "f(n := s);",
      "Cannot assign ST to parameter 'n' of type INT",
    ],
    [
      "an unknown input",
      "f(nope := 1);",
      "FB has no input or output named NOPE",
    ],
    [
      "a STRING for a library FB's INT input",
      "lf(n := 'x');",
      "Cannot assign STRING to INT",
    ],
    [
      "a STRING beside a refused ANY value",
      "f(v := i, n := 'abc');",
      `${refused("v")}|Cannot assign STRING to INT`,
    ],
  ])(
    "still checks the other arguments of a call to an FB with an ANY input: %s",
    (_what, body, messages) => {
      expect(
        errorsOf(body, [library()])
          .map((e) => e.replace(/^\d+:\d+ /, ""))
          .sort(),
      ).toEqual(messages.split("|").sort());
    },
  );

  it("leaves a library FUNCTION's input declared as the descriptor", () => {
    expect(
      errorsOf(
        `z := LSYS(d := a);
z := LSYS(a);
z := LREF(d := a);
z := LPTR(d := ADR(a));
z := LPTR(0);
z := LIO(d := a);`,
        [library(), library(DESCRIPTOR_LIBRARY, "dl")],
      ),
    ).toEqual([]);
  });

  it("leaves a descriptor input when the sources have no generic input", () => {
    const src = compile(NO_ANY, {
      isTestBuild: true,
      libraries: [library(DESCRIPTOR_LIBRARY, "dl")],
    });
    const parsed = parseTestFile(
      "TEST 't'\nVAR r : INT; END_VAR\nr := LPTR(d := 0);\nr := LPTR(0);\nEND_TEST\n",
      "t.st",
    );
    expect(
      analyzeTestFile(parsed.testFile!, src.symbolTables!, src.ast).errors,
    ).toEqual([]);
  });

  it("unlocks the __SYSTEM names for sources with only a descriptor input", () => {
    const src = compile(
      `FUNCTION SSYS : INT
VAR_INPUT d : __SYSTEM.AnyType; END_VAR
SSYS := DINT_TO_INT(d.diSize);
END_FUNCTION
${NO_ANY}`,
      { isTestBuild: true },
    );
    expect(src.errors).toEqual([]);
    const parsed = parseTestFile(
      "TEST 't'\nVAR a : __SYSTEM.AnyType; x : INT; END_VAR\nx := SSYS(a);\nEND_TEST\n",
      "t.st",
    );
    expect(
      analyzeTestFile(parsed.testFile!, src.symbolTables!, src.ast).errors,
    ).toEqual([]);
  });

  it("leaves a call that gives the ANY input no value", () => {
    expect(errorsOf("f(n := 3);\nm();\nf2();", [library()])).toEqual([]);
  });

  it.each([
    ["a TEST variable", "t : __SYSTEM.TYPE_CLASS;", "", "__SYSTEM.TYPE_CLASS"],
    ["a descriptor variable", "a : __SYSTEM.AnyType;", "", "__SYSTEM.AnyType"],
    [
      "a value",
      "",
      "i := __SYSTEM.TYPE_CLASS.TYPE_INT;",
      "__SYSTEM.TYPE_CLASS",
    ],
    [
      "a typed value",
      "",
      "i := __SYSTEM.TYPE_CLASS#TYPE_INT;",
      "__SYSTEM.TYPE_CLASS",
    ],
    [
      "a value in the internal spelling",
      "",
      "i := __SYSTEM_TYPE_CLASS#TYPE_INT;",
      "__SYSTEM.TYPE_CLASS",
    ],
  ])(
    "names what is missing for %s when the sources use no ANY input",
    (_what, vars, body, name) => {
      const src = compile(NO_ANY, { isTestBuild: true });
      const parsed = parseTestFile(
        `TEST 't'\nVAR m : Main; i : INT; ${vars} END_VAR\n${body}\nEND_TEST\n`,
        "t.st",
      );
      const errors = analyzeTestFile(
        parsed.testFile!,
        src.symbolTables!,
        src.ast,
      ).errors.map((e) => e.message);
      expect(errors).toEqual([
        `'${name}' is available in a test file only when the sources use an ANY input or any __SYSTEM type`,
      ]);
    },
  );
});
