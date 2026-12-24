// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Wrong uses of STRING, WSTRING, CHAR and WCHAR that no C++ compiler has to
 * find: mixed string types, operators, in-outs, lengths, literals, enumeration
 * bases, members of a FUNCTION's own result and names of runtime helpers.
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import { compile } from "../../src/index.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf-8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f}`);

const SETS = [
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["the TwinCAT set", { dialect: "iec-3", features: TWINCAT }],
] as const;

const program = (vars: string, body: string, decls = ""): string =>
  `${decls}\nPROGRAM Main\nVAR\n${vars}\nEND_VAR\n${body}\nEND_PROGRAM\n`;

describe.each(SETS)("string and character checks in %s", (_set, options) => {
  const errors = (source: string): string[] =>
    compile(source, options).errors.map((e) => e.message);
  const inMain = (vars: string, body: string, decls = ""): string[] =>
    errors(program(vars, body, decls));

  describe("members and elements of a FUNCTION's own result", () => {
    const REC = `TYPE REC : STRUCT n : INT; c : CHAR; s : STRING(5); t : TIME; END_STRUCT;
      AI : ARRAY[0..3] OF DINT; AC : ARRAY[0..3] OF CHAR; AST : ARRAY[0..3] OF STRING(5); END_TYPE`;
    it.each([
      ["REC", "F.n := 'abc';", "Cannot assign STRING to INT"],
      ["REC", "F.s := 5;", "Cannot assign INT to STRING"],
      ["REC", "F.t := 7;", "Cannot assign INT to TIME"],
      ["REC", "n := F.s;", "Cannot assign STRING to INT"],
      ["REC", "F.zz := 1;", "STRUCT 'REC' has no member 'zz'"],
      [
        "REC",
        "b := F.s = 5;",
        "Cannot compare STRING with INT; a STRING compares only with a STRING",
      ],
      ["AI", "F[0] := 'abc';", "Cannot assign STRING to DINT"],
      [
        "AI",
        "F[0, 0] := 1;",
        "'F' has 1 dimension but is indexed with 2 indices.",
      ],
      ["AC", "F[1] := 'ab';", "Cannot assign STRING to CHAR"],
      ["AST", 'F[1] := "wide";', "Cannot assign WSTRING to STRING"],
      [
        "STRING",
        "n := LEN(F[1, 2]);",
        "A STRING takes one index (a character position), not 2",
      ],
    ])("%s: %s", (type, statement, message) => {
      expect(
        errors(
          `${REC}\nFUNCTION F : ${type}\nVAR n : INT; b : BOOL; END_VAR\n${statement}\nEND_FUNCTION\n`,
        ),
      ).toContain(message);
    });
  });

  it("lets a FUNCTION set an output of the block it returns", () => {
    expect(
      errors(`FUNCTION_BLOCK FB VAR_OUTPUT q : INT; END_VAR END_FUNCTION_BLOCK
        FUNCTION MkFB : FB\nMkFB.q := 40;\nEND_FUNCTION`),
    ).toEqual([]);
  });

  it.each([
    ["CONCAT(w, s)", "CONCAT", "STRING", "WSTRING"],
    ["CONCAT(IN1 := w, IN2 := s)", "CONCAT", "STRING", "WSTRING"],
    ["CONCAT(w, w, s)", "CONCAT", "STRING", "WSTRING"],
    ["INSERT(w, s, 1)", "INSERT", "STRING", "WSTRING"],
    ["REPLACE(w, s, 1, 1)", "REPLACE", "STRING", "WSTRING"],
    [
      "REPLACE(L := 1, P := 1, IN2 := s, IN1 := w)",
      "REPLACE",
      "STRING",
      "WSTRING",
    ],
    ["CONCAT(w, rs^)", "CONCAT", "STRING", "WSTRING"],
  ])("refuses a STRING beside a WSTRING: %s", (call, name, kind, others) => {
    expect(
      inMain(
        "s : STRING; w : WSTRING; rs : REF_TO STRING;",
        `rs := REF(s); w := ${call};`,
      ),
    ).toEqual([
      `Argument of '${name}' is ${kind} where the others are ${others}; convert one with STRING_TO_WSTRING or WSTRING_TO_STRING`,
    ]);
  });

  it("refuses FIND across the string types", () => {
    const found = inMain(
      "s : STRING; w : WSTRING; n : INT;",
      "n := FIND(s, w); n := FIND(w, 'a');",
    );
    expect(found).toHaveLength(2);
    for (const message of found) expect(message).toMatch(/^Argument of 'FIND'/);
  });

  it("leaves a user's own FIND of both string types alone", () => {
    expect(
      inMain(
        "w : WSTRING; n : INT;",
        "n := FIND('a', w);",
        "FUNCTION FIND : INT VAR_INPUT a : STRING; b : WSTRING; END_VAR FIND := 7; END_FUNCTION",
      ),
    ).toEqual([]);
  });

  it.each([
    ["s := -s;", "-", "STRING"],
    ["s := NOT s;", "NOT", "STRING"],
    ["b := -s = 'a';", "-", "STRING"],
    ["s := -rs^;", "-", "STRING"],
    ["s := -'a';", "-", "STRING"],
    ["w := -w;", "-", "WSTRING"],
    ["w := NOT w;", "NOT", "WSTRING"],
    ["t := NOT t;", "NOT", "TIME"],
    ["d := NOT d;", "NOT", "DATE"],
    ["s := +s;", "+", "STRING"],
  ])("refuses the unary operator of %s", (statement, operator, type) => {
    expect(
      inMain(
        "s : STRING; w : WSTRING; b : BOOL; t : TIME; d : DATE; rs : REF_TO STRING;",
        statement,
      ),
    ).toEqual([`Operator '${operator}' does not apply to ${type}`]);
  });

  it("keeps the unary operators of durations, numbers and BOOL", () => {
    expect(
      inMain(
        "t : TIME; d : DATE; i : INT; b : BOOL; w : WORD;",
        "t := -t; t := +t; d := +d; i := -i; b := NOT (t > T#1s); w := NOT w;",
      ),
    ).toEqual([]);
  });

  it.each([
    ["CHAR", "STRING"],
    ["STRING", "CHAR"],
    ["STRING", "WSTRING"],
    ["WSTRING", "STRING"],
    ["CHAR", "WCHAR"],
    ["CHAR", "INT"],
    ["CHAR", "BYTE"],
    ["INT", "CHAR"],
    ["INT", "STRING"],
    ["TIME", "STRING"],
    ["TIME", "INT"],
    ["TIME", "DATE"],
  ])("refuses a VAR_IN_OUT of %s bound to a %s", (param, arg) => {
    const message = new RegExp(
      `^VAR_IN_OUT 'b' of type ${param}(\\(\\d+\\))? (is|cannot be) bound to a variable of type ${arg}(\\(\\d+\\))?$`,
    );
    const decls = `FUNCTION F : INT VAR_IN_OUT b : ${param}; END_VAR F := 1; END_FUNCTION
      FUNCTION_BLOCK FB VAR_IN_OUT b : ${param}; END_VAR
      METHOD PUBLIC M : INT VAR_IN_OUT b : ${param}; END_VAR M := 1; END_METHOD
      END_FUNCTION_BLOCK`;
    for (const call of ["n := F(v);", "f1(b := v);"]) {
      const found = inMain(`v : ${arg}; n : INT; f1 : FB;`, call, decls);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatch(message);
    }
  });

  it.each([
    ["GT_STRING(s, s)", "GT_STRING"],
    ["EQ_CHAR(c, c)", "EQ_CHAR"],
    ["IS_ALPHA(c)", "IS_ALPHA"],
    ["WHY(s)", "WHY"],
    ["F(3)", "F"],
  ])("refuses the runtime's own name in %s", (call, name) => {
    expect(inMain("s : STRING; c : CHAR; b : BOOL;", `b := ${call};`)).toEqual([
      `Undeclared function '${name}'`,
    ]);
  });

  it("lets a program declare a FUNCTION of such a name", () => {
    expect(
      inMain(
        "b : BOOL;",
        "b := IS_ALPHA('a');",
        "FUNCTION IS_ALPHA : BOOL VAR_INPUT s : STRING; END_VAR IS_ALPHA := s = 'a'; END_FUNCTION",
      ),
    ).toEqual([]);
  });

  it.each([
    ["s := TRIM(5);", "Argument of 'TRIM' expects STRING, got INT"],
    [
      "s := UPPERCASE(w);",
      "Argument of 'UPPERCASE' expects STRING, got WSTRING",
    ],
    ["s := CHR('a');", "Argument of 'CHR' expects ANY_INT, got STRING"],
    ["s := TRIM(s, s);", "'TRIM' takes 1 argument, not 2"],
    ["s := TRIM();", "'TRIM' takes 1 argument, not 0"],
    ["i := TRIM(s);", "Cannot assign STRING to INT"],
  ])("checks the argument and result of a text helper: %s", (body, message) => {
    expect(inMain("s : STRING; w : WSTRING; i : INT;", body)).toEqual([
      message,
    ]);
  });

  it.each(["STRING", "WSTRING", "TIME", "LDATE", "REAL", "LREAL"])(
    "refuses an enumeration of base type %s",
    (base) => {
      expect(
        inMain("e1 : E;", "e1 := EB;", `TYPE E : ${base} (EA, EB); END_TYPE`),
      ).toEqual([
        `An enumeration needs an integer, bit string or character type for its values, not ${base}`,
      ]);
    },
  );

  it("refuses a text as the value of an enumeration that cannot hold it", () => {
    const value = (base: string, text: string): string[] =>
      inMain("e1 : E;", ";", `TYPE E : ${base} (EA := ${text}); END_TYPE`);
    expect(value("CHAR", "'ab'")).toEqual(["Cannot assign STRING to CHAR"]);
    expect(value("CHAR", '"a"')).toEqual(["Cannot assign WSTRING to CHAR"]);
    expect(value("INT", "'a'")).toEqual([
      "The value of 'EA' in enumeration 'E' must be an integer, not STRING",
    ]);
  });

  it("counts the codes of an enumeration of characters", () => {
    const values = (base: string, list: string): string[] =>
      inMain("e1 : E;", ";", `TYPE E : ${base} (${list}); END_TYPE`);
    expect(values("CHAR", "EA := 'a', EB, EC := 255")).toEqual([]);
    expect(values("CHAR", "EA := 255, EB")).toEqual([
      "The value 256 of 'EB' in enumeration 'E' is outside CHAR",
    ]);
    expect(values("WCHAR", "EA := 65536")).toEqual([
      "The value 65536 of 'EA' in enumeration 'E' is outside WCHAR",
    ]);
    expect(values("CHAR", "EA := 1.5")).toEqual([
      "The value of 'EA' in enumeration 'E' must be an integer or a character literal, not REAL",
    ]);
    expect(values("CHAR", 'EA := WCHAR#"a"')).toEqual([
      "Cannot assign WCHAR to CHAR",
    ]);
  });

  it("refuses MOVE of a longer literal into a CHAR", () => {
    expect(inMain("c : CHAR;", "c := MOVE('xy');")).toEqual([
      "Cannot assign STRING to CHAR",
    ]);
  });

  it("refuses the CHAR a selection of a dereference gives as an INT", () => {
    expect(
      inMain(
        "c : CHAR; r : REF_TO CHAR; i : INT;",
        "r := REF(c); i := MAX(r^, 'a');",
      ),
    ).toEqual(["Cannot assign CHAR to INT"]);
  });

  it.each([
    ["s := 'it''s';", "'"],
    ["s := '''';", "'"],
    ["s := STRING#'a''b';", "'"],
    ["c := CHAR#'''';", "'"],
    ['w := "a""b";', '"'],
  ])("refuses the doubled quote of %s", (body, quote) => {
    expect(inMain("s : STRING; w : WSTRING; c : CHAR;", body)[0]).toBe(
      `A quote inside a literal is written $${quote}, not ${quote}${quote}`,
    );
  });

  it.each([
    ["s := 'cost 5$';", "'", "two"],
    ["s := 'a$Xb';", "'", "two"],
    ["s := 'a$4';", "'", "two"],
    ['w := "a$41b";', '"', "four"],
  ])("names the $ of %s", (body, quote, digits) => {
    expect(inMain("s : STRING; w : WSTRING;", body)).toEqual([
      `$ must be followed by $, ${quote}, L, N, P, R, T or ${digits} hexadecimal digits; write $$ for a dollar sign`,
    ]);
  });

  it("names the quote that no other closes", () => {
    const found = inMain("s : STRING;", "s := 'cost 5$';\ns := 'x';");
    expect(found[0]).toMatch(
      /^The literal that starts here runs on to line \d, where .* closing ' seems to be missing \(\$' is a quote inside a literal; write \$\$ for a dollar sign\)$/,
    );
    expect(found).toContain(
      "No ' closes the literal that starts here ($' is a quote inside a literal; write $$ for a dollar sign)",
    );
  });

  it("places a bad escape of a literal of several lines on its own line", () => {
    const [error] = compile(
      program("s : STRING;", "s := 'a\nb$Xc';"),
      options,
    ).errors;
    expect(error).toMatchObject({ line: 7, column: 2 });
  });

  it("refuses a length of 0 wherever a string type is written", () => {
    const message = (type: string): string =>
      `The length of a ${type} must be at least 1, not 0`;
    expect(inMain("s : STRING(0);", ";")).toEqual([message("STRING")]);
    expect(inMain("w : WSTRING[0];", ";")).toEqual([message("WSTRING")]);
    expect(inMain("a : ARRAY[0..1] OF STRING(0);", ";")).toEqual([
      message("STRING"),
    ]);
    expect(
      errors(`TYPE T : STRING(0); R : STRUCT s : STRING(0); END_STRUCT; END_TYPE
        FUNCTION F : STRING(0) VAR_INPUT a : STRING(0); END_VAR F := a; END_FUNCTION`),
    ).toEqual(Array(4).fill(message("STRING")));
  });

  it("reports a STRING selector of CASE once, not each of its labels", () => {
    expect(
      inMain(
        "s : STRING; i : INT;",
        "CASE s OF 'a': i := 1; 'b', 'c': i := 2; END_CASE;",
      ),
    ).toEqual([
      "CASE selector must be an integer, bit, or enum type, got STRING",
    ]);
  });
});
