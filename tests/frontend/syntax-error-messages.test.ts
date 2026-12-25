/**
 * The syntax errors of common mistakes: one at each place, in the words of the
 * source and not in those of the parser, with the ST form where it is known.
 */

import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";

const program = (body: string, vars = "x : INT; a : BOOL; b : INT;"): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

const reported = (source: string): string[] =>
  compile(source).errors.map((e) => `${e.line}:${e.column} ${e.message}`);

const hints = (source: string): Array<string | undefined> =>
  compile(source).errors.map((e) => e.suggestion);

describe("one mistake gives one error at its place", () => {
  it.each([
    ["x := 10h;", "3:8 Expected `;`, found identifier `H`."],
    ["x := 1.5f;", "3:9 Expected `;`, found identifier `F`."],
    [
      "b b := 1;",
      "3:1 Unexpected identifier `b` after `END_VAR` while parsing a statement.",
    ],
  ])("%s", (body, message) => {
    expect(reported(program(body))).toEqual([message]);
  });

  it("two mistakes at two places are both reported", () => {
    expect(reported(program("x := ;\nx := ;"))).toEqual([
      "3:6 Unexpected `;` after `:=` while parsing an expression.",
      "4:6 Unexpected `;` after `:=` while parsing an expression.",
    ]);
  });
});

describe("a misspelled keyword is named", () => {
  it.each([
    ["IF a THEN x := 1; ENDIF;", "END_IF"],
    ["IF a THEN x := 1; END IF;", "END_IF"],
    ["IF a THEN x := 1; EndIf;", "END_IF"],
    ["IF a THEN x := 1; ELSEIF a THEN x := 2; END_IF;", "ELSIF"],
    ["IF a THEN x := 1; ELIF a THEN x := 2; END_IF;", "ELSIF"],
    ["FOR b := 1 TO 2 DO x := 1; ENDFOR;", "END_FOR"],
    ["WHILE a DO x := 1; END WHILE;", "END_WHILE"],
    ["REPEAT x := 1; UNTIL a ENDREPEAT;", "END_REPEAT"],
    ["CASE b OF 1: x := 1; ENDCASE;", "END_CASE"],
  ])("%s", (body, keyword) => {
    expect(hints(program(body))).toEqual([`Did you mean ${keyword}?`]);
  });

  it("where the next word is the unexpected one", () => {
    expect(hints("TYPE S : STRUCT a : INT; ENDSTRUCT END_TYPE\n")).toEqual([
      "Did you mean END_STRUCT?",
    ]);
  });

  it("END and ENDIF stay names", () => {
    expect(
      reported(program("END := 1; endif := END;", "END : INT; endif : INT;")),
    ).toEqual([]);
  });

  it("in a test file", () => {
    const { errors } = parseTestFile(
      "TEST 'a'\nIF TRUE THEN ASSERT_TRUE(TRUE); ENDIF;\nEND_TEST\n",
      "a_test.st",
    );
    expect(errors[0]!.suggestion).toBe("Did you mean END_IF?");
  });
});

describe("the parser's own names are in no message", () => {
  it("source after the last declaration", () => {
    const main = program("x := 1;");
    expect(reported(`${main}END_PROGRAM\n`)).toEqual([
      "5:1 Unexpected `END_PROGRAM`: no PROGRAM is open.",
    ]);
    expect(reported("42\n")).toEqual([
      "1:1 Unexpected integer literal `42` outside a declaration.",
    ]);
    expect(reported(`${main}x := 2;\n`)).toEqual([
      "5:1 Unexpected identifier `x` outside a declaration.",
    ]);
  });

  it("punctuation, names and the end of the source", () => {
    expect(reported(program("", "q : ARRAY[3] OF INT;"))).toEqual([
      "2:16 Expected `..`, found `]`.",
    ]);
    expect(reported(program("x := (1 + 2;"))).toEqual([
      "3:12 Expected `)`, found `;`.",
    ]);
    expect(reported("PROGRAM Main IF TRUE THEN")[0]).toBe(
      "1:26 Expected `END_IF`, found the end of the source.",
    );
  });

  it("a missing name in a VAR block gets no hint about statements", () => {
    const source =
      "PROGRAM Main\nVAR\n : INT; y : INT;\nEND_VAR\ny := 1;\nEND_PROGRAM\n";
    expect(hints(source).join()).not.toContain("Statements start with");
  });
});

describe("signs of other notations name the form of ST", () => {
  it.each([
    ["IF b != 2 THEN x := 1; END_IF;", "'!': not equal is written <>"],
    ["a := !a;", "'!': a negation is written NOT"],
    ["x := 5 % 2;", "'%': the remainder is written MOD"],
    ["x := a ? 1 : 2;", "'?': a choice between two values is written SEL"],
    ["IF a || a THEN x := 1; END_IF;", "'||': a logical or bitwise or"],
    ["x := ~x;", "'~': a bitwise complement is written NOT"],
    ["x := @x;", "Unexpected character '@'"],
  ])("%s", (body, message) => {
    const [first] = compile(program(body)).errors;
    expect(first!.message).toContain(message);
    expect(first!.message).not.toContain("->");
  });

  it.each([
    ["IF a && a THEN x := 1; END_IF;", "`AND`"],
    ["IF b == 2 THEN x := 1; END_IF;", "`=`, not `==`"],
  ])("%s", (body, hint) => {
    const found = hints(program(body));
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(hint);
  });

  it.each([
    ["a := b \u2264 3;", "'\u2264' (U+2264)", "<="],
    ["a := b\u22653;", "'\u2265' (U+2265)", ">="],
    ["a := b \u2260 3;", "'\u2260' (U+2260)", "<>"],
    ["x := 5 \u2013 3;", "'\u2013' (U+2013)", "-"],
    ["x := 5 \u00d7 3;", "'\u00d7' (U+00D7)", "*"],
    ["x \uff1a= 3;", "'\uff1a' (U+FF1A)", ":"],
  ])("%s is one error", (body, sign, ascii) => {
    const messages = compile(program(body)).errors.map((e) => e.message);
    expect(messages[0]).toBe(
      `${sign} is not a character of ST: write ${ascii}`,
    );
    if (ascii !== ":") expect(messages).toHaveLength(1);
  });

  it("a typographic quote", () => {
    const [first] = compile(
      program("s := \u2018abc\u2019;", "s : STRING;"),
    ).errors;
    expect(first!.message).toBe(
      "'\u2018' (U+2018) is not a character of ST: write '",
    );
  });

  it("nothing is said of them in a comment or a literal", () => {
    expect(
      reported(program('(* \u2264 != *) s := "\u2264 !%";', "s : WSTRING;")),
    ).toEqual([]);
  });
});

describe("an access specifier for a name", () => {
  it.each([
    ["FUNCTION_BLOCK Public END_FUNCTION_BLOCK", "PUBLIC", "FUNCTION_BLOCK"],
    ["FUNCTION Private : INT END_FUNCTION", "PRIVATE", "FUNCTION"],
    ["PROGRAM Protected END_PROGRAM", "PROTECTED", "PROGRAM"],
    ["INTERFACE Public END_INTERFACE", "PUBLIC", "INTERFACE"],
  ])("%s", (source, word, keyword) => {
    expect(hints(source)[0]).toBe(
      `\`${word}\` is a keyword of IEC 61131-3 and cannot be the name declared by ${keyword}; rename it. An access specifier is not supported here.`,
    );
  });

  const block = (body: string): string =>
    `FUNCTION_BLOCK F ${body} END_FUNCTION_BLOCK`;

  it.each([
    "TYPE Public : INT; END_TYPE",
    "TYPE a : INT; Public : STRUCT b : INT; END_STRUCT; END_TYPE",
    "TYPE s : STRUCT Public : INT; END_STRUCT; END_TYPE",
    "TYPE e : (Public, a); END_TYPE",
    "TYPE e : (a, Public); END_TYPE",
    "PROGRAM Main VAR Public : INT; END_VAR END_PROGRAM",
    "PROGRAM Main VAR a : INT; Public : INT; END_VAR END_PROGRAM",
    "PROGRAM Main VAR Public, a : INT; END_VAR END_PROGRAM",
    "PROGRAM Main VAR a, Public : INT; END_VAR END_PROGRAM",
    "PROGRAM Main VAR a : Public; END_VAR END_PROGRAM",
    "PROGRAM Main VAR a : INT; END_VAR Public := 3; END_PROGRAM",
    "PROGRAM Main VAR a : INT; END_VAR a := Public; END_PROGRAM",
    "FUNCTION G : INT VAR_INPUT Public : INT; END_VAR END_FUNCTION",
    "VAR_GLOBAL Public : INT; END_VAR",
    "VAR_GLOBAL CONSTANT Public : INT := 3; END_VAR",
    block("VAR PUBLIC Public : INT; END_VAR"),
    block("METHOD m VAR_INPUT Public : INT; END_VAR END_METHOD"),
    block("METHOD Public : INT END_METHOD"),
    block("METHOD PUBLIC Public : INT END_METHOD"),
    block("PROPERTY Public : INT GET END_GET END_PROPERTY"),
    "INTERFACE i METHOD Public : INT END_METHOD END_INTERFACE",
    "PROGRAM Main VAR Public AT %MW0 : INT; END_VAR END_PROGRAM",
    "PROGRAM Main VAR CONSTANT Public AT %MW0 : INT; END_VAR END_PROGRAM",
    "VAR_GLOBAL Public AT %MW0 : INT; END_VAR",
    block("VAR Public AT %MW0 : INT; END_VAR"),
    block("VAR a : INT; END_VAR ACTION Public: a := 1; END_ACTION"),
    block("VAR a : INT; END_VAR a := 2; ACTION Public a := 1; END_ACTION"),
    "PROGRAM Main VAR a : INT; END_VAR ACTION Public: a := 1; END_ACTION END_PROGRAM",
    "PROGRAM Main VAR a : INT; END_VAR END_PROGRAM ACTION Main.Public: a := 1; END_ACTION",
    "ACTION Public.a: ; END_ACTION",
  ])("%s", (source) => {
    expect(compile(source).errors[0]!.suggestion).toContain(
      "`PUBLIC` is a keyword of IEC 61131-3 and cannot be a name; rename it.",
    );
  });

  it("a name is not taken for the specifier of its section", () => {
    for (const declaration of ["Public : INT", "Private AT %MW0 : INT"]) {
      const { errors } = compile(
        `PROGRAM Main VAR ${declaration}; END_VAR END_PROGRAM`,
      );
      expect(errors.map((e) => e.message).join()).not.toContain("applies only");
    }
  });

  it("the ACTION after one named by a specifier is still read", () => {
    expect(
      reported(
        block(
          "VAR a : INT; END_VAR ACTION Public: a := 1; END_ACTION ACTION b: a := 1; END_ACTION",
        ),
      ),
    ).toHaveLength(1);
  });

  it("INTERNAL and ACTION stay names", () => {
    expect(
      reported(
        block(
          "VAR INTERNAL b : INT; END_VAR VAR Internal : INT; action : INT; END_VAR action := Internal;",
        ),
      ),
    ).toEqual([]);
  });

  it("nothing is said of a specifier in its place", () => {
    expect(
      reported(
        "FUNCTION_BLOCK F VAR PUBLIC x : INT; END_VAR METHOD PRIVATE m x := 1; END_METHOD END_FUNCTION_BLOCK",
      ),
    ).toEqual([]);
  });
});
