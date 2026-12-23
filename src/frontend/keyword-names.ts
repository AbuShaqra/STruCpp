// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Declaration keywords used as names (feature contextual_keyword_names):
 * `Type : INT`, `f.Method`, `x := Resource;`. Each starts a declaration only
 * before the declared name, so anywhere else its token becomes an Identifier.
 * The analyzer refuses the declared name where the feature is off.
 */

import { tokenMatcher, type IToken, type TokenType } from "chevrotain";
import * as tokens from "./lexer.js";

/** Keywords followed by the name they declare, or by its modifiers. */
const DECLARING: ReadonlySet<TokenType> = new Set([
  tokens.PROGRAM,
  tokens.CONFIGURATION,
  tokens.RESOURCE,
  tokens.TYPE,
  tokens.INTERFACE,
  tokens.METHOD,
  tokens.PROPERTY,
]);

/** Keywords after which the next token, past the modifiers, is the declared name. */
const HEADERS: ReadonlySet<TokenType> = new Set([
  ...DECLARING,
  tokens.FUNCTION,
  tokens.FUNCTION_BLOCK,
  tokens.ACTION,
]);

const MODIFIERS: ReadonlySet<string> = new Set([
  "PUBLIC",
  "PRIVATE",
  "PROTECTED",
  "INTERNAL",
  "ABSTRACT",
  "FINAL",
  "OVERRIDE",
]);

const VAR_KEYWORDS: ReadonlySet<TokenType> = new Set([
  tokens.VAR,
  tokens.VAR_INPUT,
  tokens.VAR_OUTPUT,
  tokens.VAR_IN_OUT,
  tokens.VAR_EXTERNAL,
  tokens.VAR_GLOBAL,
  tokens.VAR_TEMP,
  tokens.VAR_INST,
  tokens.VAR_STAT,
]);

/** What NON_RETAIN follows as a keyword. */
const VAR_BLOCKS: ReadonlySet<TokenType> = new Set([
  ...VAR_KEYWORDS,
  tokens.CONSTANT,
  tokens.PERSISTENT,
]);

const is = (token: IToken | undefined, type: TokenType): boolean =>
  token !== undefined && tokenMatcher(token, type);

const isWord = (token: IToken, word: string): boolean =>
  token.image.toUpperCase() === word;

/** A token that can be the name after a declaring keyword, or a modifier before it. */
function startsDeclaredName(token: IToken): boolean {
  return (
    is(token, tokens.Identifier) ||
    MODIFIERS.has(token.image.toUpperCase()) ||
    DECLARING.has(token.tokenType) ||
    token.tokenType === tokens.NON_RETAIN ||
    token.tokenType === tokens.NULL ||
    (tokens.CONTEXTUAL_KEYWORDS.includes(token.tokenType) &&
      !tokens.OPERATOR_KEYWORDS.has(token.tokenType))
  );
}

const POU_ENDS: ReadonlySet<TokenType> = new Set([
  tokens.END_PROGRAM,
  tokens.END_FUNCTION,
  tokens.END_FUNCTION_BLOCK,
  tokens.END_INTERFACE,
]);

/** The NULL tokens of each POU that declares a variable of that name. */
function nullVariables(input: readonly IToken[]): Set<IToken> {
  const out = new Set<IToken>();
  let pou: IToken[] = [];
  let inVarBlock = false;
  let declared = false;
  input.forEach((token, i) => {
    const type = token.tokenType;
    if (VAR_KEYWORDS.has(type)) inVarBlock = true;
    if (type === tokens.END_VAR) inVarBlock = false;
    if (type === tokens.NULL) {
      pou.push(token);
      // `Null : INT`, `a, Null : INT`: no value stands there
      const before = input[i - 1];
      declared ||=
        inVarBlock &&
        (is(input[i + 1], tokens.Colon) ||
          (is(input[i + 1], tokens.Comma) &&
            before !== undefined &&
            (VAR_KEYWORDS.has(before.tokenType) ||
              is(before, tokens.Semicolon))));
    }
    if (POU_ENDS.has(type)) {
      if (declared) for (const t of pou) out.add(t);
      pou = [];
      declared = false;
    }
  });
  return out;
}

/** `tokens` with each declaration keyword that stands for a name as an Identifier. */
export function keywordsAsNames(input: IToken[]): IToken[] {
  // Set after a header keyword until its name
  let awaitsName = false;
  let inVarBlock = false;
  let inStruct = false;
  let caseDepth = 0;
  // Parentheses open since the one of `TYPE E : (`, 0 outside
  let enumDepth = 0;
  let changed = false;
  const variables = nullVariables(input);
  const out = input.map((token, i) => {
    const type = token.tokenType;
    const before = input[i - 1];
    const next = input[i + 1];
    if (type === tokens.LParen && (enumDepth > 0 || is(before, tokens.Colon))) {
      enumDepth++;
    } else if (type === tokens.RParen && enumDepth > 0) {
      enumDepth--;
    }
    if (VAR_KEYWORDS.has(type)) inVarBlock = true;
    if (type === tokens.END_VAR) inVarBlock = false;
    if (type === tokens.STRUCT || isWord(token, "UNION")) inStruct = true;
    if (type === tokens.END_STRUCT || type === tokens.END_TYPE) {
      inStruct = false;
    }
    if (type === tokens.CASE) caseDepth++;
    if (type === tokens.END_CASE && caseDepth > 0) caseDepth--;
    // A header without its name must not take the next line's keyword
    const names = awaitsName && before?.endLine === token.startLine;
    const member = is(before, tokens.Dot);
    const declares = DECLARING.has(type);
    let isName = false;
    if (declares || type === tokens.NON_RETAIN || type === tokens.NULL) {
      const assigned =
        is(next, tokens.Colon) ||
        is(next, tokens.Assign) ||
        is(next, tokens.OutputAssign);
      if (names || member) {
        isName = true;
      } else if (declares) {
        // `METHOD : INT` and `TYPE END_TYPE` lack the name
        isName =
          next !== undefined &&
          !startsDeclaredName(next) &&
          !next.tokenType.name.startsWith("END_") &&
          (!is(next, tokens.Colon) || inVarBlock || inStruct || caseDepth > 0);
      } else if (type === tokens.NON_RETAIN) {
        isName =
          assigned ||
          is(next, tokens.Comma) ||
          (before !== undefined && !VAR_BLOCKS.has(before.tokenType));
      } else {
        // A bare NULL is the null reference where no variable has the name
        isName =
          variables.has(token) ||
          (assigned && !inVarBlock) ||
          ((enumDepth === 1 || is(next, tokens.Assign)) &&
            (is(before, tokens.LParen) || is(before, tokens.Comma)));
      }
    }
    if (!isName && !member && HEADERS.has(type)) {
      awaitsName = true;
    } else if (!MODIFIERS.has(token.image.toUpperCase())) {
      awaitsName = false;
    }
    if (!isName) return token;
    changed = true;
    return {
      ...token,
      tokenType: tokens.Identifier,
      tokenTypeIdx: tokens.Identifier.tokenTypeIdx!,
    };
  });
  return changed ? out : input;
}
