// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Calls of METHODs, instances given to VAR_IN_OUT, and the clauses and members
 * of a derived block, which the checker refuses instead of leaving to g++.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { analyzeTestFile, compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { parseTestFile } from "../../src/testing/test-parser.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

type Options = NonNullable<Parameters<typeof compile>[1]>;
const DEFAULT: Options = {};
const IN_TWINCAT: Options = { features: TWINCAT };
const IEC3: Options = { dialect: "iec-3" };
const SETS: Array<[string, Options]> = [
  ["default", DEFAULT],
  ["TwinCAT", IN_TWINCAT],
  ["iec-3", IEC3],
];

const errorsOf = (source: string, options: Options = {}): string[] =>
  compile(source, { headerFileName: "g.hpp", ...options }).errors.map(
    (e) => e.message,
  );

/** A library of `source`, as loaded from its archive. */
const libraryOf = (source: string): StlibArchive => {
  const built = compileStlib([{ fileName: "lib.st", source }], {
    name: "OOPLIB",
    version: "1.0.0",
    namespace: "OOPLIB",
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
};

const testErrors = (source: string, body: string): string[] => {
  const main = compile(source, { headerFileName: "g.hpp" });
  expect(main.errors).toEqual([]);
  const parsed = parseTestFile(`TEST 't'\n${body}\nEND_TEST\n`, "t.st");
  expect(parsed.errors).toEqual([]);
  return analyzeTestFile(
    parsed.testFile!,
    main.symbolTables!,
    main.ast!,
  ).errors.map((e) => e.message);
};

const CALLED = `INTERFACE I
METHOD M : INT
VAR_INPUT a : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
VAR_INPUT v : INT; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT a : INT; END_VAR
M := a;
END_METHOD
METHOD PUBLIC O : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
O := a; q := a;
END_METHOD
METHOD PUBLIC N
v := 1;
END_METHOD
END_FUNCTION_BLOCK
`;
const CALLING = `FUNCTION_BLOCK FD EXTENDS FA
METHOD PUBLIC Z : INT
{Z}
END_METHOD
END_FUNCTION_BLOCK
TYPE S : STRUCT f : FA; END_STRUCT END_TYPE
TYPE TA : FA; END_TYPE
PROGRAM Main
VAR y : FA; d : FD; r : INT; q : INT; i : I; ar : ARRAY[0..1] OF FA; s : S; t : TA; END_VAR
i := y;
{B}
END_PROGRAM
`;
const calling = (body: string, method = "Z := 1;"): string =>
  CALLING.replace("{B}", body).replace("{Z}", method);

describe("the number of arguments of a METHOD call", () => {
  const TOO_MANY: Array<[string, string, string?]> = [
    ["an instance", "r := y.M(1, 2);"],
    ["an inherited METHOD", "r := d.M(1, 2);"],
    ["an INTERFACE", "r := i.M(1, 2);"],
    ["an alias", "r := t.M(1, 2);"],
    ["an element", "r := ar[1].M(1, 2);"],
    ["a member", "r := s.f.M(1, 2);"],
    ["a condition", "IF y.M(1, 2) > 1 THEN r := 1; END_IF"],
    ["a name and a value past it", "r := y.M(a := 1, 2);"],
    ["the same of an element", "r := ar[1].M(a := 1, 2);"],
    ["THIS", "", "Z := THIS.M(1, 2);"],
    ["SUPER", "", "Z := SUPER.M(1, 2);"],
    ["a bare name", "", "Z := M(1, 2);"],
  ];
  for (const [set, options] of SETS) {
    it.each(TOO_MANY)(`${set}: refuses one too many through %s`, (_, b, z) => {
      const errors = errorsOf(CALLED + calling(b, z), options);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(
        /^Method 'M' of '(FA|FD|I)' takes 1 argument, got 2$/,
      );
    });
  }

  it("counts outputs, and none for a METHOD without parameters", () => {
    expect(errorsOf(CALLED + calling("r := y.O(1, q, 3);"))).toEqual([
      "Method 'O' of 'FA' takes 2 arguments, got 3",
    ]);
    expect(errorsOf(CALLED + calling("y.N(1);"))).toEqual([
      "Method 'N' of 'FA' takes 0 arguments, got 1",
    ]);
  });

  it("refuses it for a library's block, a PROGRAM and a test", () => {
    const libraries = [libraryOf(CALLED)];
    expect(errorsOf(calling("r := y.M(1, 2);"), { libraries })).toEqual([
      "Method 'M' of 'FA' takes 1 argument, got 2",
    ]);
    expect(
      errorsOf(
        `PROGRAM Main
VAR r : INT; END_VAR
METHOD PUBLIC G : INT
G := 1;
END_METHOD
r := G(4);
END_PROGRAM
`,
        IN_TWINCAT,
      ),
    ).toEqual(["Method 'G' of 'Main' takes 0 arguments, got 1"]);
    expect(
      testErrors(CALLED, "VAR y : FA; r : INT; END_VAR\nr := y.M(1, 2);"),
    ).toEqual(["Method 'M' of 'FA' takes 1 argument, got 2"]);
  });

  it("accepts names in any order, EN and an output by position", () => {
    expect(
      errorsOf(
        CALLED +
          calling(
            "r := y.O(1, q) + y.O(q => q, 1) + y.O(a := 1, q => q); r := y.M(EN := TRUE, a := 1);",
          ),
      ),
    ).toEqual([]);
  });
});

describe("a METHOD named without a call", () => {
  const UNCALLED: Array<[string, string, string?]> = [
    ["a value", "r := y.M;"],
    ["a target", "y.M := 3;"],
    ["an inherited METHOD", "r := d.M;"],
    ["an INTERFACE", "r := i.M;"],
    ["a target of an INTERFACE", "i.M := 1;"],
    ["an alias", "r := t.M;"],
    ["an element", "r := ar[0].M;"],
    ["a member", "r := s.f.M;"],
    ["an argument", "r := y.O(a := y.M);"],
    ["an output's target", "y.O(a := 1, q => y.M);"],
    ["a condition", "IF y.M = 1 THEN r := 1; END_IF"],
    ["a selector", "CASE y.M OF 1: r := 1; END_CASE"],
    ["an index", "ar[y.M].v := 1;"],
    ["THIS", "", "Z := THIS.M;"],
    ["SUPER", "", "Z := SUPER.M;"],
  ];
  for (const [set, options] of SETS) {
    it.each(UNCALLED)(`${set}: refuses it as %s`, (_, b, z) => {
      const errors = errorsOf(CALLED + calling(b, z), options);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(
        /^'M' is a METHOD of '(FA|FD|I)', not a variable: call it with 'M\(\.\.\.\)'$/,
      );
    });
  }

  it("refuses it for a library's block, an initial value and a test", () => {
    const message =
      "'M' is a METHOD of 'FA', not a variable: call it with 'M(...)'";
    expect(
      errorsOf(calling("r := y.M;"), { libraries: [libraryOf(CALLED)] }),
    ).toEqual([message]);
    expect(
      errorsOf(CALLED + calling("").replace("q : INT;", "q : INT := y.M;")),
    ).toEqual([message]);
    expect(
      testErrors(CALLED, "VAR y : FA; r : INT; END_VAR\nr := y.M;"),
    ).toEqual([message]);
  });

  it("names an ACTION as one", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK FA
VAR v : INT; END_VAR
v := 1;
ACTION AC
v := 2;
END_ACTION
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r : INT; END_VAR
r := y.AC;
END_PROGRAM
`),
    ).toEqual([
      "'AC' is an ACTION of 'FA', not a variable: call it as a statement with 'AC()'",
    ]);
  });

  it("leaves a variable of the METHOD's name in another block alone", () => {
    expect(
      errorsOf(
        `${CALLED}FUNCTION_BLOCK FM
VAR_OUTPUT M : INT; END_VAR
M := 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR m1 : FM; r : INT; END_VAR
m1();
r := m1.M;
END_PROGRAM
`,
      ),
    ).toEqual([]);
  });
});

const BOUND = `INTERFACE I
END_INTERFACE
INTERFACE J
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FU
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT p : FB; END_VAR
F := 1;
END_FUNCTION
FUNCTION G : INT
VAR_IN_OUT p : FA; END_VAR
G := 1;
END_FUNCTION
FUNCTION H : INT
VAR_IN_OUT p : I; END_VAR
H := 1;
END_FUNCTION
FUNCTION N : INT
VAR_IN_OUT p : INT; END_VAR
N := 1;
END_FUNCTION
FUNCTION_BLOCK FC
VAR_IN_OUT p : FB; END_VAR
METHOD PUBLIC M : INT
VAR_IN_OUT p : FB; END_VAR
M := 1;
END_METHOD
END_FUNCTION_BLOCK
`;
const binding = (body: string): string => `TYPE TB : FB; END_TYPE
TYPE S : STRUCT a : FA; b : FB; END_STRUCT END_TYPE
FUNCTION_BLOCK FO EXTENDS FB
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; b : FB; o : FO; u : FU; tb : TB; s : S; c : FC; r : INT; i : I;
aa : ARRAY[0..1] OF FA; ab : ARRAY[0..1] OF FB; pa : REF_TO FA; pb : REF_TO FB; END_VAR
pa := REF(a); pb := REF(b); i := a;
${body}
END_PROGRAM
`;

describe("an instance given to a VAR_IN_OUT", () => {
  const REFUSED: Array<[string, string, string]> = [
    ["a base", "r := F(a);", "type FA"],
    ["an unrelated block", "r := F(u);", "type FU"],
    ["a base's member", "r := F(s.a);", "type FA"],
    ["a base's element", "r := F(aa[0]);", "type FA"],
    ["what a REF_TO base points to", "r := F(pa^);", "type FA"],
    ["an INTERFACE", "r := F(i);", "type I"],
    ["a STRUCT", "r := F(s);", "type S"],
    ["a number", "r := F(r);", "type INT"],
    ["an ARRAY", "r := F(aa);", "type ARRAY"],
    ["a base, in a block call", "c(p := a);", "type FA"],
    ["a base, in a METHOD call", "r := c.M(a);", "type FA"],
  ];
  const libraries = [libraryOf(BOUND)];
  for (const [set, options] of SETS) {
    it.each(REFUSED)(`${set}: refuses %s`, (_, body, type) => {
      const message = `VAR_IN_OUT 'p' of type FB cannot be bound to a variable of ${type}`;
      expect(errorsOf(BOUND + binding(body), options)).toEqual([message]);
      expect(errorsOf(binding(body), { ...options, libraries })).toEqual([
        message,
      ]);
    });
  }

  it("refuses an instance for a number or an INTERFACE it does not implement", () => {
    expect(errorsOf(BOUND + binding("r := N(a);"))).toEqual([
      "VAR_IN_OUT 'p' of type INT cannot be bound to a variable of type FA",
    ]);
    const errors = errorsOf(BOUND + binding("r := H(u);"));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("FU does not implement I");
  });

  it("refuses the own instance of a base", () => {
    const own = (arg: string): string[] =>
      errorsOf(
        `FUNCTION_BLOCK FA
METHOD PUBLIC M : INT
M := F(${arg});
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT p : FB; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR a : FA; END_VAR
END_PROGRAM
`,
      );
    for (const arg of ["THIS", "THIS^"]) {
      expect(own(arg)).toEqual([
        "VAR_IN_OUT 'p' of type FB cannot be bound to a variable of type FA",
      ]);
    }
  });

  it("refuses it for a VAR_IN_OUT CONSTANT, a REFERENCE TO and in a test", () => {
    const message =
      "VAR_IN_OUT 'p' of type FB cannot be bound to a variable of type";
    expect(
      errorsOf(
        BOUND.replaceAll("VAR_IN_OUT p : FB", "VAR_IN_OUT CONSTANT p : FB") +
          binding("r := F(a);"),
      ),
    ).toEqual([`${message} FA`]);
    expect(
      errorsOf(
        BOUND +
          binding("ra REF= a; r := F(ra);").replace(
            "r : INT;",
            "r : INT; ra : REFERENCE TO FA;",
          ),
      ),
    ).toEqual([`${message} REFERENCE TO FA`]);
    expect(
      testErrors(BOUND, "VAR u : FU; r : INT; END_VAR\nr := F(u);"),
    ).toEqual([`${message} FU`]);
  });

  it("accepts the block itself, a derived one and an alias of it", () => {
    const body =
      "r := F(b) + F(o) + F(tb) + F(s.b) + F(ab[1]) + F(pb^) + G(a) + G(b) + G(o) + H(a) + H(i) + c.M(o); c(p := o);";
    expect(errorsOf(BOUND + binding(body))).toEqual([]);
    expect(errorsOf(binding(body), { libraries })).toEqual([]);
  });
});
