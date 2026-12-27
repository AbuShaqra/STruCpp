// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a TEST body refuses, as the body of a PROGRAM does.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile, resolveDialect } from "../../src/index.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import { parseTestFile } from "../../src/testing/test-parser.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const SOURCE_1 = `TYPE E32 : (ea, eb := 5) DINT; ST : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FBC VAR_INPUT i : INT; END_VAR VAR_OUTPUT n : INT; END_VAR METHOD Me : REFERENCE TO FBC Me REF= THIS^; END_METHOD n := i * 2; END_FUNCTION_BLOCK
FUNCTION_BLOCK FBH VAR PUBLIC c : FBC; gets : INT; vv : INT; bb : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FBC GET gets := gets + 1; Cfg REF= c; END_GET END_PROPERTY
PROPERTY V : INT GET V := vv; END_GET SET vv := V; END_SET END_PROPERTY
PROPERTY B : BOOL GET B := bb; END_GET SET bb := B; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION F1 : INT VAR_INPUT x : INT; END_VAR F1 := x + 1; END_FUNCTION
PROGRAM Main VAR h : FBH; c2 : FBC; k : INT; END_VAR k := h.Cfg.n; c2(); k := F1(k); END_PROGRAM
`;
const SOURCE_2 = `TYPE ST : STRUCT a : INT; b : BIT; c : BIT; END_STRUCT; SI : STRUCT f : FBI(p := 1); END_STRUCT; AI : INT; TA : ARRAY[0..2] OF AI; Z : INT(0..3); END_TYPE
FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := q * 10 + p; END_METHOD PROPERTY pr : INT GET pr := q; END_GET SET q := pr; END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FA METHOD ABSTRACT M : INT END_METHOD END_FUNCTION_BLOCK
INTERFACE I_A METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FD EXTENDS FA IMPLEMENTS I_A METHOD M : INT M := 7; END_METHOD END_FUNCTION_BLOCK
FUNCTION FT : ST VAR_INPUT i : INT; END_VAR FT.a := i; FT.b := i > 2; END_FUNCTION
FUNCTION G : INT VAR_IN_OUT a : TA; END_VAR a[1] := 6; G := a[1]; END_FUNCTION
FUNCTION FAny : UDINT VAR_INPUT v : ANY; END_VAR FAny := TO_UDINT(v.diSize); END_FUNCTION
FUNCTION FOut : INT VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : DINT; e : BOOL; END_VAR o := i * 2; e := TRUE; FOut := i; END_FUNCTION
PROGRAM Main VAR k : INT; f : FBI(p := 2); d : FD; END_VAR k := f.q; END_PROGRAM
`;

const SOURCE_3 = `FUNCTION Add : INT VAR_INPUT a : INT; b : INT; END_VAR Add := a + b; END_FUNCTION
FUNCTION Limit : INT VAR_INPUT v : INT; END_VAR VAR_OUTPUT hit : BOOL; END_VAR hit := v > 5; Limit := v; END_FUNCTION
INTERFACE Find METHOD Go : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FBF IMPLEMENTS Find METHOD Go : INT Go := 8; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK Log VAR_INPUT a : INT; END_VAR VAR PUBLIC y : INT; END_VAR y := a; END_FUNCTION_BLOCK
TYPE AliasRef : REFERENCE TO Log; END_TYPE
TYPE Mid : STRUCT a : INT; END_STRUCT END_TYPE
TYPE Z : INT(0..3); END_TYPE
TYPE ST : STRUCT a : INT := 1; b : REAL; END_STRUCT END_TYPE
INTERFACE I_X METHOD Q : INT END_METHOD END_INTERFACE
FUNCTION FI : INT VAR_IN_OUT p : ARRAY[0..1] OF Z; END_VAR FI := p[0]; END_FUNCTION
FUNCTION Dbl : INT VAR_INPUT x : INT; END_VAR Dbl := x * 2; END_FUNCTION
VAR_GLOBAL gn : INT; END_VAR
FUNCTION Nxt : INT gn := gn + 1; Nxt := gn; END_FUNCTION
FUNCTION IOF : INT VAR_IN_OUT v : INT; END_VAR v := v + 1; IOF := v; END_FUNCTION
FUNCTION FP : INT VAR_INPUT p : POINTER TO INT; END_VAR FP := p^; END_FUNCTION
FUNCTION_BLOCK FC1 METHOD M : INT gn := gn + 1; M := gn; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FK VAR CONSTANT kc : INT := 4; END_VAR VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FH0 VAR PUBLIC v : INT; END_VAR VAR_INPUT i : INT; END_VAR v := i; END_FUNCTION_BLOCK
FUNCTION_BLOCK FH VAR PUBLIC c : FH0; END_VAR PROPERTY Cfg : REFERENCE TO FH0 GET Cfg REF= c; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main VAR h : FH; END_VAR h(); END_PROGRAM
`;
const SOURCE_4 = `TYPE ST : STRUCT a : INT := 1; b : REAL; END_STRUCT END_TYPE
TYPE UN : UNION x : INT; y : WORD; END_UNION END_TYPE
TYPE E_A : (idle, run); END_TYPE
FUNCTION FT : ST VAR_INPUT i : INT; END_VAR FT.a := i; END_FUNCTION
FUNCTION Dbl : INT VAR_INPUT x : INT; END_VAR Dbl := x * 2; END_FUNCTION
FUNCTION Mk : ST VAR_INPUT x : INT; END_VAR Mk.a := x; END_FUNCTION
FUNCTION Tx : STRING VAR_INPUT x : INT; END_VAR Tx := 'q'; END_FUNCTION
PROGRAM Main VAR i : INT; END_VAR i := i; END_PROGRAM
`;

const analyzed = (
  source: string,
  test: string,
  features: string[] = FEATURES,
  additionalSources: Array<{ fileName: string; source: string }> = [],
): { errors: string[]; warnings: string[] } => {
  const result = compile(source, {
    features,
    fileName: "main.st",
    additionalSources,
  });
  expect(result.errors.map((e) => e.message)).toEqual([]);
  const dialect = resolveDialect({ features });
  const parsed = parseTestFile(test, "t.test.st", dialect);
  expect(parsed.errors).toEqual([]);
  const { errors, warnings } = analyzeTestFile(
    parsed.testFile!,
    result.symbolTables!,
    result.ast,
    dialect,
  );
  return {
    errors: errors.map((e) => e.message),
    warnings: warnings.map((w) => w.message),
  };
};

const REFUSED: Array<[string, string, string, string[]]> = [
  [
    "x := q",
    SOURCE_1,
    `TEST 'x'
VAR q : POINTER TO ST; x : ST; END_VAR
x := q;
END_TEST
`,
    [
      "Cannot assign POINTER TO ST to ST: write '^' after the pointer to take what it points to",
    ],
  ],
  [
    "bad assign",
    SOURCE_1,
    `TEST 'x'
VAR i : INT; s : STRING; END_VAR
i := s;
END_TEST
`,
    ["Cannot assign STRING to INT"],
  ],
  [
    "undef cond",
    SOURCE_1,
    `TEST 'x'
VAR i : INT; r : REAL; END_VAR
IF r THEN i := 1; END_IF
END_TEST
`,
    ["Condition must be a boolean or bit type, got REAL"],
  ],
  [
    "assert_true int",
    SOURCE_1,
    `TEST 'x'
VAR i : REAL; END_VAR
ASSERT_TRUE(i);
END_TEST
`,
    ["The value of ASSERT_TRUE must be a boolean or bit type, got REAL"],
  ],
  [
    "assert eq str int",
    SOURCE_1,
    `TEST 'x'
VAR i : INT; END_VAR
ASSERT_EQ(i, 'a');
END_TEST
`,
    ["Cannot compare INT with STRING; a STRING compares only with a STRING"],
  ],
  [
    "enum ptr",
    SOURCE_1,
    `TEST 'x'
VAR p : POINTER TO INT; e : E32 := E32.eb; END_VAR
p := e;
END_TEST
`,
    [
      "An enumeration (E32) is not an address; a POINTER TO takes ADR(...), another pointer or 0",
    ],
  ],
  [
    "prop int",
    SOURCE_1,
    `TEST 'x'
VAR f : FBH; END_VAR
f.V := 'a';
END_TEST
`,
    ["Cannot assign STRING to INT"],
  ],
  [
    "call arg",
    SOURCE_1,
    `TEST 'x'
VAR i : INT; END_VAR
i := F1('a');
END_TEST
`,
    ["Cannot assign STRING to INT"],
  ],
  [
    "new bad",
    SOURCE_2,
    `TEST 'x'
VAR p : POINTER TO FBI; END_VAR
p := __NEW(FBI(zz := 5));
END_TEST
`,
    [
      "'FBI' has no FB_init input 'zz'",
      "__NEW of FUNCTION_BLOCK 'FBI' needs {attribute 'enable_dynamic_creation'} before its declaration",
    ],
  ],
  [
    "new int",
    SOURCE_2,
    `TEST 'x'
VAR p : POINTER TO INT; END_VAR
p := __NEW(INT(5));
END_TEST
`,
    [
      "Init arguments need a FUNCTION_BLOCK instance, but '__NEW' is of type 'INT'",
    ],
  ],
  [
    "new abs",
    SOURCE_2,
    `TEST 'x'
VAR p : POINTER TO FA; END_VAR
p := __NEW(FA);
END_TEST
`,
    [
      "Cannot instantiate ABSTRACT FUNCTION_BLOCK 'FA'.",
      "__NEW of FUNCTION_BLOCK 'FA' needs {attribute 'enable_dynamic_creation'} before its declaration",
    ],
  ],
  [
    "abs var",
    SOURCE_2,
    `TEST 'x'
VAR p : FA; END_VAR
;
END_TEST
`,
    ["Cannot instantiate ABSTRACT FUNCTION_BLOCK 'FA'."],
  ],
  [
    "case 1f message",
    SOURCE_3,
    `TEST 'e'
VAR m : Mid; s : Log;
END_VAR m := s; ASSERT_EQ(Add(c := 1), 3);
END_TEST
`,
    [
      "Function 'Add' has no parameter named 'c'",
      "Cannot assign Log to Mid",
      "'Add' is missing required inputs: A, B",
    ],
  ],
  [
    "case 6",
    SOURCE_3,
    `TEST 'a'
VAR i : INT;
END_VAR ASSERT_TRUE(i);
END_TEST
`,
    ["The value of ASSERT_TRUE must be a boolean or bit type, got INT"],
  ],
  [
    "case 9a",
    SOURCE_3,
    `TEST 'a'
VAR s : ST := (a := 'b');
END_VAR ;
END_TEST
`,
    ["Cannot assign STRING to INT"],
  ],
  [
    "case 9b",
    SOURCE_3,
    `TEST 'a'
VAR b : BYTE; w : WORD; n : INT;
END_VAR b.8 := TRUE; w.16 := TRUE; n.16 := TRUE;
END_TEST
`,
    [
      "Bit index 8 is out of range for type BYTE (0..7)",
      "Bit index 16 is out of range for type WORD (0..15)",
      "Bit index 16 is out of range for type INT (0..15)",
    ],
  ],
  [
    "case 9c",
    SOURCE_3,
    `TEST 'a'
ASSERT_EQ(Dbl(), 0);
END_TEST
`,
    ["'Dbl' is missing required input: X"],
  ],
  [
    "case 9d",
    SOURCE_3,
    `TEST 'a'
VAR f : FK := (kc := 9);
END_VAR ;
END_TEST
`,
    ["Cannot assign to CONSTANT variable 'kc'"],
  ],
  [
    "case 9e",
    SOURCE_3,
    `TEST 'a'
VAR l : INT(0..100) := 150; a : ULINT;
END_VAR a := 99999999999999999999999;
END_TEST
`,
    [
      "Integer literal '99999999999999999999999' is outside the range of every IEC 61131-3 integer type (LINT holds -9223372036854775808 to 9223372036854775807, ULINT holds 0 to 18446744073709551615).",
      "The initial value 150 of 'l' is outside its subrange 0..100",
    ],
  ],
  [
    "case 9f",
    SOURCE_3,
    `TEST 'a'
VAR x : ARRAY[0..1] OF SINT(0..300); n : INT; i : INT;
END_VAR i := MOVE(EN := n, IN := i);
END_TEST
`,
    [
      "'EN' input must be a BOOL expression, got INT",
      "The bound 300 of a subrange is outside SINT",
    ],
  ],
  [
    "case 10a",
    SOURCE_3,
    `TEST 'a'
VAR w : ARRAY[0..1,0..1] OF INT; i : INT;
END_VAR i := w[0];
END_TEST
`,
    ["'w' has 2 dimensions but is indexed with 1 index."],
  ],
  [
    "an index on what is no ARRAY",
    SOURCE_3,
    `TEST 'a'
VAR w : ARRAY[0..1] OF INT; i : INT; m : Mid; p : Main;
END_VAR i := i[0]; i := w[0][1]; m.a[1] := 2; ASSERT_EQ(i[2], 1);
END_TEST
`,
    [
      "Cannot index 'i': a value of type 'INT' is not an ARRAY",
      "Cannot index 'w[...]': a value of type 'INT' is not an ARRAY",
      "Cannot index 'm.a': a value of type 'INT' is not an ARRAY",
      "Cannot index 'i': a value of type 'INT' is not an ARRAY",
    ],
  ],
  [
    "a list that does not fit its target",
    SOURCE_3,
    `TEST 'a'
VAR w : ARRAY[0..1] OF INT; i : INT;
END_VAR w := [1, 2, 3]; i := [1]; w := [1, 2.5]; w := [1, 2];
END_TEST
`,
    [
      "Initializer for 'w' has 3 values but the array holds 2. The extra values would be discarded.",
      "Cannot assign an array to a single value",
    ],
  ],
  [
    "case 10b",
    SOURCE_3,
    `TEST 'a'
VAR ar : ARRAY[0..1] OF INT := ['a', 2];
END_VAR ;
END_TEST
`,
    ["Cannot assign STRING to INT"],
  ],
  [
    "case 10c",
    SOURCE_3,
    `TEST 'a'
VAR r : REAL; l : LREAL; b : BOOL;
END_VAR b := r.0; l := 1E400;
END_TEST
`,
    [
      "Bit access is not valid on type REAL",
      "Real literal '1E400' is outside the LREAL range",
    ],
  ],
  [
    "case 10d",
    SOURCE_3,
    `TEST 'a'
VAR i : INT; i : INT;
END_VAR ;
END_TEST
`,
    ["Symbol 'i' already defined in scope 'test'"],
  ],
  [
    "case 10e",
    SOURCE_3,
    `TEST 'a'
VAR o : ST;
END_VAR o := (a := 1);
END_TEST
`,
    [
      "A structure initializer '(NAME := value, ...)' is only valid as a variable's initial value in a declaration, not inside a statement. Assign the elements individually instead.",
    ],
  ],
  [
    "case 10f",
    SOURCE_3,
    `TEST 'a'
VAR s : ST;
END_VAR ASSERT_EQ(s, (a := 1));
END_TEST
`,
    [
      "A structure initializer '(NAME := value, ...)' is only valid as a variable's initial value in a declaration, not inside a statement. Assign the elements individually instead.",
    ],
  ],
  [
    "case 10g",
    SOURCE_3,
    `TEST 'a'
VAR i : INT; b : BOOL;
END_VAR i := MOVE(IN := i, ENO => TRUE);
END_TEST
`,
    ["'ENO' output must be bound to a variable"],
  ],
  [
    "case 10h",
    SOURCE_3,
    `TEST 'a'
VAR t : TIME;
END_VAR ASSERT_NEAR(t, T#1s, T#10ms);
END_TEST
`,
    [
      "ASSERT_NEAR takes numbers, not TIME",
      "ASSERT_NEAR takes numbers, not TIME",
      "ASSERT_NEAR takes numbers, not TIME",
    ],
  ],
  [
    "case 10i",
    SOURCE_3,
    `TEST 'a'
VAR s : STRING;
END_VAR ASSERT_NEAR(s, 'a', 1);
END_TEST
`,
    [
      "ASSERT_NEAR takes numbers, not STRING",
      "ASSERT_NEAR takes numbers, not STRING",
    ],
  ],
  [
    "case 10j",
    SOURCE_3,
    `TEST 'a'
MOCK_FUNCTION Dbl RETURNS 'a'; ASSERT_EQ(Dbl(1), 0);
END_TEST
`,
    ["Cannot assign STRING to INT"],
  ],
  [
    "case 10l",
    SOURCE_3,
    `TEST 'a'
VAR c : FC1;
END_VAR MOCK c; MOCK_VERIFY_CALL_COUNT(c, 'a');
END_TEST
`,
    ["MOCK_VERIFY_CALL_COUNT takes an integer, not STRING"],
  ],
  [
    "case m1",
    SOURCE_4,
    `TEST 'a'
VAR a : ARRAY[0..3] OF INT := [2([1, 2])];
END_VAR ;
END_TEST
`,
    [
      "Initializer for 'a' is nested 2 levels deep, but the array has 1 dimension and its elements are not arrays. Write the values at one level per dimension.",
    ],
  ],
  [
    "case m2",
    SOURCE_4,
    `TEST 'a'
VAR p : POINTER TO INT;
END_VAR p := ADR(FT(1).a);
END_TEST
`,
    ["ADR() requires a variable reference, not an expression"],
  ],
  [
    "case m3",
    SOURCE_4,
    `TEST 'a'
VAR p : ARRAY[0..1] OF STRING(1..3);
END_VAR ;
END_TEST
`,
    ["A subrange needs an integer type, not STRING"],
  ],
  [
    "case m4",
    SOURCE_4,
    `TEST 'a'
VAR p : UN := (zz := 1);
END_VAR ;
END_TEST
`,
    ["UNION 'UN' has no member 'zz'"],
  ],
  [
    "case m8",
    SOURCE_4,
    `TEST 'a'
MOCK_FUNCTION ABS RETURNS 1;
END_TEST
`,
    [
      "MOCK_FUNCTION cannot replace 'ABS': it is a standard function of the compiler",
    ],
  ],
  [
    "case m10",
    SOURCE_4,
    `TEST 'a'
VAR i : INT;
END_VAR EXIT;
END_TEST
`,
    ["EXIT must be inside a FOR, WHILE or REPEAT loop"],
  ],
  [
    "case m11",
    SOURCE_4,
    `TEST 'a'
VAR i : INT;
END_VAR i := Dbl(1, 2);
END_TEST
`,
    ["Too many arguments: 'Dbl' has 1 parameter"],
  ],
  [
    "case m15",
    SOURCE_4,
    `TEST 'a'
MOCK_FUNCTION Mk RETURNS (a := 5);
END_TEST
`,
    [
      "A structure initializer '(NAME := value, ...)' is only valid as a variable's initial value in a declaration, not inside a statement. Assign the elements individually instead.",
    ],
  ],
  [
    "mock of no FUNCTION",
    SOURCE_1,
    `TEST 'a'
MOCK_FUNCTION Nope RETURNS 1;
END_TEST
`,
    [
      "MOCK_FUNCTION replaces a FUNCTION of the project or of a library; 'Nope' is none",
    ],
  ],
];

describe("refused test bodies", () => {
  it.each(REFUSED)("%s", (_name, source, test, messages) => {
    expect(analyzed(source, test).errors).toEqual(messages);
  });

  it("names both owners of a list's variable and an enumeration's value", () => {
    const lists = [
      { fileName: "GVL_N.st", source: "VAR_GLOBAL ddd : INT := 5; END_VAR\n" },
      { fileName: "E_N.st", source: "TYPE E_N : (ddd := 2, eee); END_TYPE\n" },
    ];
    const main =
      "PROGRAM Main VAR a : INT; END_VAR a := GVL_N.ddd; END_PROGRAM\n";
    const of = (body: string): string[] =>
      analyzed(main, `TEST 'x'\n${body}\nEND_TEST\n`, FEATURES, lists).errors;
    const message =
      "'ddd' is a variable of GVL_N and a value of E_N; qualify it as GVL_N.DDD or E_N.DDD";
    expect(of("VAR i : INT; END_VAR i := ddd;")).toEqual([message]);
    expect(of("ddd := 7;")).toEqual([message]);
    expect(of("ASSERT_EQ(ddd, 5);")).toEqual([message]);
    expect(
      of("ASSERT_EQ(GVL_N.ddd, 5); ASSERT_EQ(E_N.ddd, 2); ASSERT_EQ(eee, 3);"),
    ).toEqual([]);
    expect(of("VAR ddd : INT; END_VAR ddd := 1;")).toEqual([]);
  });

  it("needs fb_init for the init arguments of __NEW", () => {
    const source = "FUNCTION_BLOCK FB_X END_FUNCTION_BLOCK\n";
    const test =
      "TEST 'x'\nVAR p : POINTER TO FB_X; END_VAR\np := __NEW(FB_X(a := 1));\nEND_TEST\n";
    expect(analyzed(source, test, [...FEATURES, "-fb_init"]).errors).toEqual([
      expect.stringContaining("The init argument list of __NEW(FB_X) needs"),
      expect.stringContaining("needs {attribute 'enable_dynamic_creation'}"),
    ]);
  });

  it("warns once about one statement", () => {
    const { warnings } = analyzed(
      SOURCE_1,
      "TEST 'x'\nVAR d : DINT; u : UDINT; i : INT; l : LINT := 5; END_VAR\ni := l;\nASSERT_TRUE(d < u);\nEND_TEST\n",
    );
    expect(warnings).toHaveLength(2);
    expect(new Set(warnings).size).toBe(2);
  });
});
