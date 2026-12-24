// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The keywords the lexer looks up by word, against a lexer with a pattern for each. */

import { Lexer, type TokenType } from "chevrotain";
import { describe, expect, it } from "vitest";
import {
  allTestTokens,
  allTokens,
  IDENTIFIER_CATEGORY_TOKENS,
  Identifier,
  tokenize,
  tokenizeTest,
  uppercaseSource,
  wordLexer,
} from "../../src/frontend/lexer.js";

const WORD = /^\w+$/;

/** Each word of `tokenTypes` alone, in other cases, longer, and next to signs. */
function sampleSource(tokenTypes: readonly TokenType[]): string {
  const words = tokenTypes.map((t) => t.name).filter((n) => WORD.test(n));
  return [
    ...words.flatMap((w) => [
      w,
      w.toLowerCase(),
      `${w}X`,
      `${w}_1`,
      `X${w}`,
      `_${w}`,
      `1${w}`,
      `${w}(${w}).${w}:=${w};`,
      `${w}#${w}`,
      `'${w}' (* ${w} *)`,
    ]),
    "REF= REF = REFERENCE TO REFERENCE_TO REFERENCE  TOP REFERENCE INT",
    "INT#5 T#1s TIME T TOD#12:00 S= R= 16#FF",
  ].join("\n");
}

const VOCABULARIES = [
  ["source files", allTokens, tokenize],
  ["test files", allTestTokens, tokenizeTest],
] as const;

describe("keyword lookup", () => {
  it.each(VOCABULARIES)("gives the tokens of %s", (_, types, lex) => {
    const source = sampleSource(types);
    const plain = new Lexer([...types]).tokenize(uppercaseSource(source));
    const found = lex(source);
    const shown = (tokens: typeof found.tokens): string[] =>
      tokens.map(
        (t) =>
          `${t.tokenType.name} ${t.tokenTypeIdx === t.tokenType.tokenTypeIdx} ${t.image} ${t.startOffset}-${t.endOffset} ${t.startLine}:${t.startColumn}-${t.endLine}:${t.endColumn}`,
      );
    expect(plain.errors).toEqual([]);
    expect(found.errors).toEqual([]);
    expect(shown(found.tokens)).toEqual(shown(plain.tokens));
  });

  it.each(["(* open", "{ open", "'open"])(
    "finds a word in lower case after the unclosed %s",
    (open) => {
      const { tokens } = tokenize(`${open} var Then x ıf iſ`);
      expect(tokens.slice(-5).map((t) => t.tokenType.name)).toEqual([
        "VAR",
        "THEN",
        "Identifier",
        "Identifier",
        "Identifier",
      ]);
    },
  );

  it.each(VOCABULARIES)("has valid patterns for %s", (_, types) => {
    expect(new Lexer([...types]).lexerDefinitionErrors).toEqual([]);
    const { lexer, keywords } = wordLexer(types, true);
    expect(lexer.lexerDefinitionErrors).toEqual([]);
    expect(keywords.size).toBeGreaterThan(80);
  });

  it("knows the names' category of keywords before a parser is built", () => {
    for (const type of IDENTIFIER_CATEGORY_TOKENS) {
      expect(Identifier.categoryMatches).toContain(type.tokenTypeIdx);
    }
  });
});
