// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Vendor forms with a feature of their own: chained assignments, PERSISTENT,
 * MEMCPY, `__XWORD` and REF_LINK, TwinCAT's parameter names, a `;` after a
 * POU's header, an operator on an enumeration in a constant, literals over a
 * line end and empty CASE and STRUCT.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibFromFile } from "../../src/node/library-loader.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const TWINCAT = path.join(ROOT, "dialects", "twincat3.json");
const STANDARD = loadStlibFromFile(
  path.join(ROOT, "libs", "iec-standard-fb.stlib"),
);

const IEC: Partial<CompileOptions> = { dialect: "iec-3" };
const TC: Partial<CompileOptions> = {
  dialectFiles: [TWINCAT],
  dialect: "twincat3",
  dialectIO: nodeDialectIO,
};

const messages = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] =>
  compile(source, { libraries: [STANDARD], ...options }).errors.map(
    (e) => `${e.line}: ${e.message}`,
  );

interface Form {
  name: string;
  feature: string;
  source: string;
  /** The refusals under iec-3, each with its line. */
  refused: string[];
  /** Other features iec-3 needs for the source. */
  needs?: string[];
}

const CHAIN =
  "Chained assignment needs the feature chained_assignments; write one assignment for each target";
const PERSISTENT =
  "PERSISTENT needs the feature persistent_variables; IEC 61131-3 has RETAIN";
const header = (what: string): string =>
  `';' after the header of a ${what} needs the feature pou_header_semicolon`;
const parameter = (name: string, owner: string, to: string): string =>
  `Parameter name '${name}' of '${owner}' needs the feature standard_parameter_names; write ${to}`;
const operation = (operator: string, value: string): string =>
  `'${operator}' on the enumeration value '${value}' in a constant needs the feature enum_integer_ops`;

const MULTILINE =
  "A string literal over a line end needs the feature multiline_strings; write $N for a line end inside a literal";

const FORMS: Form[] = [
  {
    name: "a chain in a PROGRAM, a FUNCTION and a METHOD",
    feature: "chained_assignments",
    source: `PROGRAM Main VAR a, b : INT; r : ARRAY[0..1] OF INT; END_VAR
a := b := 1;
r[0] := r[1] := a := 2;
END_PROGRAM
FUNCTION F : INT VAR x : INT; END_VAR
F := x := 1;
END_FUNCTION
FUNCTION_BLOCK B VAR x : INT; END_VAR
METHOD M : INT
IF x = 0 THEN M := x := 1; END_IF;
END_METHOD
END_FUNCTION_BLOCK`,
    refused: [`2: ${CHAIN}`, `3: ${CHAIN}`, `6: ${CHAIN}`, `10: ${CHAIN}`],
  },
  {
    name: "PERSISTENT in each kind of block",
    feature: "persistent_variables",
    source: `VAR_GLOBAL PERSISTENT g : INT; END_VAR
FUNCTION_BLOCK B
VAR RETAIN PERSISTENT a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR PERSISTENT RETAIN b : INT; END_VAR
b := g;
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL PERSISTENT h : INT; END_VAR
RESOURCE R ON PLC
VAR_GLOBAL PERSISTENT i : INT; END_VAR
TASK T(INTERVAL := T#1ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION`,
    refused: [1, 3, 6, 10, 12].map((l) => `${l}: ${PERSISTENT}`),
  },
  {
    name: "MEMCPY",
    feature: "memory_builtins",
    source: `PROGRAM Main VAR a, b : INT; END_VAR
MEMCPY(REF(a), REF(b), 2);
END_PROGRAM`,
    refused: ["2: MEMCPY needs the feature memory_builtins"],
  },
  {
    name: "REF_LINK and __XWORD",
    feature: "address_words",
    source: `TYPE T : __XWORD; END_TYPE
FUNCTION F : __XWORD
VAR_INPUT i : __XWORD; END_VAR
F := i;
END_FUNCTION
PROGRAM Main VAR
r : REF_TO INT; a : INT; u : UDINT;
y : ARRAY[0..1] OF __XWORD;
END_VAR
r := REF_LINK(a);
u := SIZEOF(__XWORD);
END_PROGRAM`,
    refused: [
      "1: __XWORD needs the feature address_words",
      "2: __XWORD needs the feature address_words",
      "3: __XWORD needs the feature address_words",
      "8: __XWORD needs the feature address_words",
      "10: REF_LINK needs the feature address_words",
      "11: __XWORD needs the feature address_words",
    ],
  },
  {
    name: "parameter names of standard blocks",
    feature: "standard_parameter_names",
    source: `FUNCTION_BLOCK D EXTENDS CTU VAR x : BOOL; END_VAR
x := RESET;
END_FUNCTION_BLOCK
TYPE S : STRUCT c : CTU; END_STRUCT END_TYPE
PROGRAM Main VAR
d : D; s : S; q : BOOL; sr1 : SR; a : ARRAY[0..1] OF CTD;
c : CTU := (RESET := TRUE);
END_VAR
d(RESET := q);
s.c.RESET := q;
sr1(SET1 := q);
a[1](LOAD := q);
END_PROGRAM`,
    refused: [
      `2: ${parameter("RESET", "D", "R")}`,
      `7: ${parameter("RESET", "CTU", "R")}`,
      `9: ${parameter("RESET", "D", "R")}`,
      `10: ${parameter("RESET", "CTU", "R")}`,
      `11: ${parameter("SET1", "SR", "S1")}`,
      `12: ${parameter("LOAD", "CTD", "LD")}`,
    ],
  },
  {
    name: "parameter names of string functions",
    feature: "standard_parameter_names",
    source: `PROGRAM Main VAR s : STRING; n : INT; END_VAR
n := LEN(STR := s);
s := LEFT(STR := s, SIZE := 2);
END_PROGRAM`,
    refused: [
      `2: ${parameter("STR", "LEN", "IN")}`,
      `3: ${parameter("STR", "LEFT", "IN")}`,
      `3: ${parameter("SIZE", "LEFT", "L")}`,
    ],
  },
  {
    name: "a fraction before the last unit of a duration",
    feature: "duration_unit_fractions",
    source: `PROGRAM Main VAR t : TIME := T#0.5d1.25h2m; END_VAR
t := T#1.5h30m;
END_PROGRAM`,
    refused: [
      "1: Duration literal 'T#0.5D1.25H2M': a fraction before the last unit needs the feature duration_unit_fractions",
      "2: Duration literal 'T#1.5H30M': a fraction before the last unit needs the feature duration_unit_fractions",
    ],
  },
  {
    name: "a string literal over a line end",
    feature: "multiline_strings",
    source: `TYPE S1 : STRUCT a : STRING := 'x
y'; END_STRUCT END_TYPE
FUNCTION F : INT VAR_INPUT p : STRING; END_VAR
F := LEN(p);
END_FUNCTION
PROGRAM Main VAR s : STRING; w : WSTRING; n : INT; v : S1; END_VAR
s := 'ab
c'; w := "d
e"; n := F(p := STRING#'f
g');
s := v.a;
END_PROGRAM`,
    refused: [1, 7, 8, 9].map((line) => `${line}: ${MULTILINE}`),
  },
  {
    name: "a CASE without a label and a STRUCT without a field",
    feature: "empty_constructs",
    source: `TYPE S1 : STRUCT END_STRUCT END_TYPE
FUNCTION_BLOCK B VAR i : INT; END_VAR
METHOD PUBLIC M
CASE i OF END_CASE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR i : INT; b1 : B; v : S1; END_VAR
b1.M();
CASE i OF
ELSE i := 1;
END_CASE;
END_PROGRAM`,
    refused: [
      "1: STRUCT without a field needs the feature empty_constructs",
      "4: CASE without a label needs the feature empty_constructs",
      "9: CASE without a label needs the feature empty_constructs",
    ],
  },
  {
    name: "a TASK without PRIORITY",
    feature: "task_without_priority",
    source: `PROGRAM Main
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK t0(INTERVAL := T#20ms);
TASK t1(PRIORITY := 1, INTERVAL := T#20ms);
TASK t2(INTERVAL := T#20ms, priority := 2);
PROGRAM a WITH t0 : Main;
PROGRAM b WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION`,
    refused: [
      "5: TASK without PRIORITY needs the feature task_without_priority; add PRIORITY := n, 0 for the highest",
    ],
  },
  {
    name: "a ';' after each header",
    feature: "pou_header_semicolon",
    source: `FUNCTION F : INT;
VAR_INPUT a : INT; END_VAR
F := a;
END_FUNCTION
FUNCTION G : INT;
G := 1;
END_FUNCTION
INTERFACE I
METHOD M : INT;
VAR_INPUT x : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK B IMPLEMENTS I;
VAR a : INT; END_VAR
METHOD PUBLIC M : INT;
VAR_INPUT x : INT; END_VAR
M := x;
END_METHOD
a := 1;
END_FUNCTION_BLOCK
PROGRAM Main
;
VAR b : B; END_VAR
b();
END_PROGRAM`,
    refused: [
      `1: ${header("FUNCTION")}`,
      `9: ${header("METHOD")}`,
      `13: ${header("FUNCTION_BLOCK")}`,
      `15: ${header("METHOD")}`,
      `22: ${header("PROGRAM")}`,
    ],
  },
  {
    name: "an operator on an enumeration in a constant",
    feature: "enum_integer_ops",
    source: `TYPE E1 : (Aa, Bb, Cc); END_TYPE
TYPE EV : (V1 := E1#Bb + 1, V2 := -E1#Cc); END_TYPE
TYPE SR1 : INT(0..E1#Bb * 2); END_TYPE
TYPE AR : ARRAY[0..Bb + 1] OF INT; END_TYPE
PROGRAM Main
VAR CONSTANT k : E1 := E1#Cc; END_VAR
VAR
a : ARRAY[0..E1#Bb + 1] OF INT;
b : ARRAY[0..k - 1] OF INT;
e : (X1 := E1#Cc * 2, X2);
END_VAR
a[0] := 1;
END_PROGRAM`,
    refused: [
      `2: ${operation("+", "E1#BB")}`,
      `2: ${operation("-", "E1#CC")}`,
      `3: ${operation("*", "E1#BB")}`,
      `4: ${operation("+", "Bb")}`,
      `8: ${operation("+", "E1#BB")}`,
      `9: ${operation("-", "k")}`,
      `10: ${operation("*", "E1#CC")}`,
    ],
  },
];

const byLine = (list: readonly string[]): string[] =>
  [...list].sort((a, b) => parseInt(a) - parseInt(b) || (a < b ? -1 : 1));

describe("vendor forms with a feature of their own", () => {
  for (const form of FORMS) {
    describe(form.name, () => {
      it("is accepted by default and in the TwinCAT set", () => {
        expect(messages(form.source)).toEqual([]);
        expect(messages(form.source, TC)).toEqual([]);
      });
      it("is refused under iec-3 and accepted with the feature", () => {
        expect(byLine(messages(form.source, IEC))).toEqual(
          byLine(form.refused),
        );
        expect(
          messages(form.source, { ...IEC, features: [`+${form.feature}`] }),
        ).toEqual([]);
      });
      it("is refused by default with the feature off", () => {
        expect(
          messages(form.source, { features: [`-${form.feature}`] }).filter(
            (m) => m.includes(`needs the feature ${form.feature}`),
          ),
        ).toHaveLength(form.refused.length);
      });
    });
  }
});

describe("standard forms beside them stay accepted under iec-3", () => {
  it("an enumeration's own values define its others (Table 11)", () => {
    expect(
      messages(
        `TYPE COLOR : DWORD (Red := 16#FF0000, Blue := 16#FF, White := Red OR Blue, Next := COLOR#Blue + 1); END_TYPE
TYPE E1 : (Aa, Bb); END_TYPE
TYPE E2 : (Cc := E1#Bb, Dd); END_TYPE
PROGRAM Main VAR a : ARRAY[0..E1#Bb] OF INT; e : (Xa := 1, Xb := Xa + 1); END_VAR
a[0] := 1;
END_PROGRAM`,
        IEC,
      ),
    ).toEqual([]);
  });

  it("a constant with the name of an enumeration's value is a number", () => {
    expect(
      messages(
        `TYPE E1 : (Aa, Bb); END_TYPE
PROGRAM Main
VAR CONSTANT n : INT := 3; END_VAR
VAR a : ARRAY[0..n + 1] OF INT; END_VAR
a[4] := 1;
END_PROGRAM`,
        IEC,
      ),
    ).toEqual([]);
  });

  it("an empty statement as the whole body", () => {
    expect(
      messages(
        `PROGRAM Main
;
END_PROGRAM
FUNCTION_BLOCK B
VAR a : INT; END_VAR
;
END_FUNCTION_BLOCK`,
        IEC,
      ),
    ).toEqual([]);
  });

  it("own declarations with a vendor's names", () => {
    expect(
      messages(
        `FUNCTION MEMCPY : INT VAR_INPUT a : INT; END_VAR
MEMCPY := a;
END_FUNCTION
FUNCTION REF_LINK : INT VAR_INPUT STR : INT; END_VAR
REF_LINK := STR;
END_FUNCTION
FUNCTION_BLOCK B VAR_INPUT RESET : BOOL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main VAR persistent : INT; b : B; c : CTU; END_VAR
persistent := MEMCPY(1) + REF_LINK(STR := 2);
b(RESET := TRUE);
b.RESET := FALSE;
c(CU := TRUE, R := FALSE, PV := 1);
END_PROGRAM`,
        { ...IEC, features: ["+fb_input_read"] },
      ),
    ).toEqual([]);
  });

  it("XWORD and PVOID need platform_types only", () => {
    const source = `PROGRAM Main VAR x : XWORD; p : PVOID; y : __XWORD; END_VAR
x := y;
END_PROGRAM`;
    expect(messages(source, { ...IEC, features: ["+platform_types"] })).toEqual(
      [],
    );
  });
});

describe("the forms in libraries and test files", () => {
  it("refuses them in a library's sources compiled under iec-3", () => {
    const sources = [
      {
        fileName: "l.st",
        source: `FUNCTION F : INT;
VAR_INPUT a : INT; END_VAR
VAR b : INT; END_VAR
F := b := a;
END_FUNCTION`,
      },
    ];
    const config = { name: "l", version: "1.0.0", namespace: "L" };
    expect(
      compileStlib(sources, { ...config, dialect: "iec-3" })
        .errors.map((e) => e.message)
        .sort(),
    ).toEqual([header("FUNCTION"), CHAIN]);
    const built = compileStlib(sources, config);
    expect(built.errors).toEqual([]);
    // A library built with the forms on loads under iec-3
    expect(
      messages(
        `PROGRAM Main VAR x : INT; END_VAR
x := F(a := 1);
END_PROGRAM`,
        { ...IEC, libraries: [STANDARD, built.archive] },
      ),
    ).toEqual([]);
  });

  const testFileErrors = (test: string, dialect?: string): string[] => {
    const main = compile("PROGRAM Main END_PROGRAM", {
      libraries: [STANDARD],
    });
    const parsed = parseTestFile(
      test,
      "t.st",
      dialect === undefined ? {} : { dialect },
    );
    if (parsed.testFile === undefined) {
      return parsed.errors.map((e) => e.message);
    }
    return [
      ...parsed.errors,
      ...analyzeTestFile(
        parsed.testFile,
        main.symbolTables!,
        main.ast,
        undefined,
        false,
        [STANDARD],
      ).errors,
    ].map((e) => e.message);
  };

  it("refuses them in a test file under iec-3", () => {
    const test = (body: string): string => `TEST 't'
VAR c : CTU; a, b : INT; r : REF_TO INT; END_VAR
${body}
END_TEST`;
    for (const [body, refusal] of [
      ["c(RESET := TRUE);", parameter("RESET", "CTU", "R")],
      ["a := b := 1;", CHAIN],
      [
        "MEMCPY(REF(a), REF(b), 2);",
        "MEMCPY needs the feature memory_builtins",
      ],
      ["r := REF_LINK(a);", "REF_LINK needs the feature address_words"],
      ["a := SIZEOF(__XWORD);", "__XWORD needs the feature address_words"],
    ] as const) {
      expect(testFileErrors(test(body))).toEqual([]);
      expect(testFileErrors(test(body), "iec-3")).toEqual([refusal]);
    }
  });

  it("refuses an enumeration operation in a test's ARRAY bound", () => {
    const test = `TEST 't'
VAR e : (Xa := 1, Xb := Xa + 1); a : ARRAY[0..Xb + 1] OF INT; END_VAR
a[2] := 1;
END_TEST`;
    expect(testFileErrors(test)).toEqual([]);
    expect(testFileErrors(test, "iec-3")).toEqual([operation("+", "Xb")]);
  });
});

describe("test files and the forms Ed. 3 lacks", () => {
  const source = `TEST 'T'
VAR s : STRING; n : INT; END_VAR
s := 'a
b';
CASE n OF ELSE n := 1; END_CASE;
ASSERT_EQ(n, 1);
END_TEST
`;
  const check = (dialect?: string): string[] => {
    const parsed = parseTestFile(
      source,
      "t.st",
      dialect === undefined ? {} : { dialect },
    );
    const analysed =
      parsed.testFile === undefined
        ? []
        : analyzeTestFile(
            parsed.testFile,
            compile("PROGRAM Main END_PROGRAM", {}).symbolTables!,
          ).errors;
    return [...parsed.errors, ...analysed].map(
      (e) => `${e.line}: ${e.message}`,
    );
  };
  it("are refused under iec-3 only", () => {
    expect(check()).toEqual([]);
    expect(check("iec-3")).toEqual([
      `3: ${MULTILINE}`,
      "5: CASE without a label needs the feature empty_constructs",
    ]);
  });
});
