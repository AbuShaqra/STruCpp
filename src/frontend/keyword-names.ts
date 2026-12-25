// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Declaration keywords used as names (feature contextual_keyword_names):
 * `Type : INT`, `f.Method`, `x := Resource;`. No declaration starts after a
 * colon or an operator, nor goes on with `:=` or `.`: there the keyword's token
 * becomes an Identifier. The analyzer refuses the declared name where the
 * feature is off. POINTER, VAR_STAT, VAR_INST and PERSISTENT are words IEC
 * 61131-3 Ed. 3 does not reserve: names in every dialect outside their construct.
 */

import { EOF, tokenMatcher, type IToken, type TokenType } from "chevrotain";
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

/** Whether the NON_RETAIN at `i` qualifies a program instance: `PROGRAM NON_RETAIN P1 WITH T1 : Main`. */
function qualifiesInstance(input: readonly IToken[], i: number): boolean {
  const name = input[i + 1];
  const after = input[i + 2];
  return (
    is(input[i - 1], tokens.PROGRAM) &&
    name !== undefined &&
    startsDeclaredName(name) &&
    (is(after, tokens.WITH) ||
      // `lbl: x := 1;` may start the body of a PROGRAM named NON_RETAIN
      (is(after, tokens.Colon) && name.startLine === input[i]!.startLine))
  );
}

/** What NON_RETAIN follows as a keyword, or an access modifier. */
const VAR_BLOCKS: ReadonlySet<TokenType> = new Set([
  ...VAR_KEYWORDS,
  tokens.CONSTANT,
  tokens.PERSISTENT,
  tokens.RETAIN,
]);

/** After one of these a type, a value or a member stands, never a declaration. */
const BEFORE_NAME: ReadonlySet<TokenType> = new Set([
  tokens.Dot,
  tokens.DoubleDot,
  tokens.Colon,
  tokens.Comma,
  tokens.LParen,
  tokens.LBracket,
  tokens.Assign,
  tokens.AssignAttempt,
  tokens.OutputAssign,
  tokens.RefAssign,
  tokens.Equal,
  tokens.NotEqual,
  tokens.Less,
  tokens.LessEqual,
  tokens.Greater,
  tokens.GreaterEqual,
  tokens.Plus,
  tokens.Minus,
  tokens.Star,
  tokens.Slash,
  tokens.Power,
  tokens.Ampersand,
  tokens.AND,
  tokens.AND_THEN,
  tokens.OR,
  tokens.OR_ELSE,
  tokens.XOR,
  tokens.NOT,
  tokens.MOD,
  tokens.OF,
  tokens.TO,
  tokens.BY,
  tokens.FOR,
  tokens.IF,
  tokens.ELSIF,
  tokens.CASE,
  tokens.WHILE,
  tokens.UNTIL,
  tokens.WITH,
  tokens.ON,
  tokens.EXTENDS,
  tokens.IMPLEMENTS,
  tokens.REFERENCE_TO,
  tokens.REF_TO,
]);

/** What a statement or an argument that starts with a name goes on with. */
const AFTER_NAME: ReadonlySet<TokenType> = new Set([
  tokens.Dot,
  tokens.DoubleDot,
  tokens.Assign,
  tokens.AssignAttempt,
  tokens.OutputAssign,
  tokens.RefAssign,
  tokens.LParen,
  tokens.LBracket,
  tokens.Caret,
  tokens.Semicolon,
  tokens.Comma,
]);

/** What only another declaration follows. */
const DECLARATION_ENDS: ReadonlySet<TokenType> = new Set([
  tokens.END_PROGRAM,
  tokens.END_FUNCTION,
  tokens.END_FUNCTION_BLOCK,
  tokens.END_INTERFACE,
  tokens.END_CONFIGURATION,
  tokens.END_TYPE,
  tokens.END_TEST,
  tokens.END_SETUP,
  tokens.END_TEARDOWN,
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

/** `S=` or `R=` (feature set_reset_assignments): an Identifier beside an Equal. */
function isSetReset(
  token: IToken | undefined,
  after: IToken | undefined,
): boolean {
  return (
    token !== undefined &&
    after !== undefined &&
    /^[SR]$/i.test(token.image) &&
    is(after, tokens.Equal) &&
    after.startOffset === token.startOffset + 1
  );
}

/** Whether the NULL at `i` of a variable block is a declared name. */
function declaresNull(input: readonly IToken[], i: number): boolean {
  const next = input[i + 1];
  if (is(next, tokens.Colon) || is(next, tokens.AT)) return true;
  // `Null, b : INT` or `a, Null, b : INT`: a name list up to its colon
  let at = i + 1;
  while (is(input[at], tokens.Comma) && input[at + 1] !== undefined) at += 2;
  if (at === i + 1 || !is(input[at], tokens.Colon)) return false;
  let start = i - 1;
  while (is(input[start], tokens.Comma)) start -= 2;
  const before = input[start];
  return (
    before !== undefined &&
    (is(before, tokens.Semicolon) ||
      is(before, tokens.STRUCT) ||
      is(before, tokens.NON_RETAIN) ||
      VAR_BLOCKS.has(before.tokenType) ||
      MODIFIERS.has(before.image.toUpperCase()) ||
      isWord(before, "UNION"))
  );
}

/** Whether the NULL at `i` is in a list of CASE labels (`Null, Bb:`, `Aa, Null:`). */
function isCaseLabel(input: readonly IToken[], i: number): boolean {
  let at = i + 1;
  while (is(input[at], tokens.Comma) || is(input[at], tokens.DoubleDot)) {
    at += 2;
    while (is(input[at], tokens.Dot)) at += 2;
  }
  return is(input[at], tokens.Colon);
}

/** What a type is written after, in a position where `POINTER TO` can start one. */
const BEFORE_TYPE: ReadonlySet<TokenType> = new Set([
  tokens.Colon,
  tokens.OF,
  tokens.TO,
  tokens.REF_TO,
  tokens.REFERENCE_TO,
]);

/** Whether the POINTER at `i` starts `POINTER TO`, its TO forgotten or not. */
function startsPointerType(input: readonly IToken[], i: number): boolean {
  const before = input[i - 1];
  const next = input[i + 1];
  const afterType = before !== undefined && BEFORE_TYPE.has(before.tokenType);
  if (is(next, tokens.TO)) {
    // `FOR i := POINTER TO 9`: a value, the TO is the loop's
    return (
      before === undefined ||
      afterType ||
      is(before, tokens.LParen) ||
      !BEFORE_NAME.has(before.tokenType)
    );
  }
  return (
    afterType &&
    (is(next, tokens.Identifier) ||
      is(next, tokens.ARRAY) ||
      is(next, tokens.POINTER) ||
      is(next, tokens.REF_TO) ||
      is(next, tokens.REFERENCE_TO))
  );
}

/** Whether the VAR_STAT, VAR_INST or PERSISTENT at `i` belongs to a variable block's header. */
function isBlockHeader(input: readonly IToken[], i: number): boolean {
  const token = input[i]!;
  const before = input[i - 1];
  const next = input[i + 1];
  if (next === undefined) return true;
  if (
    is(next, tokens.Colon) ||
    is(next, tokens.AT) ||
    AFTER_NAME.has(next.tokenType) ||
    isSetReset(next, input[i + 2])
  ) {
    return false;
  }
  if (token.tokenType === tokens.PERSISTENT) {
    return before === undefined || isHeaderWord(before);
  }
  if (
    before !== undefined &&
    before.endLine === token.startLine &&
    (BEFORE_NAME.has(before.tokenType) || HEADERS.has(before.tokenType))
  ) {
    return false;
  }
  return (
    startsDeclaredName(next) ||
    isHeaderWord(next) ||
    is(next, tokens.POINTER) ||
    is(next, tokens.END_VAR)
  );
}

const isHeaderWord = (token: IToken): boolean =>
  VAR_BLOCKS.has(token.tokenType) ||
  token.tokenType === tokens.NON_RETAIN ||
  MODIFIERS.has(token.image.toUpperCase());

const asName = (token: IToken): IToken => ({
  ...token,
  tokenType: tokens.Identifier,
  tokenTypeIdx: tokens.Identifier.tokenTypeIdx!,
});

/** `input` with each word of a vendor construct that stands outside it as an Identifier. */
function vendorWordsAsNames(input: IToken[]): IToken[] {
  let changed = false;
  const out = input.map((token, i) => {
    const type = token.tokenType;
    const isKeyword =
      type === tokens.POINTER
        ? startsPointerType(input, i)
        : type === tokens.VAR_STAT ||
            type === tokens.VAR_INST ||
            type === tokens.PERSISTENT
          ? isBlockHeader(input, i)
          : true;
    if (isKeyword) return token;
    changed = true;
    return asName(token);
  });
  return changed ? out : input;
}

/** The NULL tokens in the scope of a variable of that name: a METHOD's, a POU's or a global's. */
function nullVariables(input: readonly IToken[]): Set<IToken> {
  interface Scope {
    tokens: IToken[];
    declared: boolean;
  }
  const out = new Set<IToken>();
  const file: Scope = { tokens: [], declared: false };
  let pou: Scope | undefined;
  let member: Scope | undefined;
  let block: TokenType | undefined;
  const close = (scope: Scope | undefined, outer: Scope): undefined => {
    if (scope === undefined) return undefined;
    if (scope.declared) for (const t of scope.tokens) out.add(t);
    else outer.tokens.push(...scope.tokens);
    return undefined;
  };
  input.forEach((token, i) => {
    const type = token.tokenType;
    if (VAR_KEYWORDS.has(type)) block = type;
    else if (type === tokens.END_VAR) block = undefined;
    else if (
      type === tokens.END_METHOD ||
      type === tokens.END_PROPERTY ||
      type === tokens.END_GET ||
      type === tokens.END_SET
    ) {
      member = close(member, (pou ??= { tokens: [], declared: false }));
    } else if (DECLARATION_ENDS.has(type)) {
      if (pou !== undefined) member = close(member, pou);
      pou = close(pou, file);
    } else if (
      (type === tokens.METHOD || type === tokens.PROPERTY) &&
      !BEFORE_NAME.has(input[i - 1]?.tokenType ?? EOF)
    ) {
      pou ??= { tokens: [], declared: false };
      if (member !== undefined && type === tokens.METHOD) close(member, pou);
      member = { tokens: [], declared: false };
    }
    if (type !== tokens.NULL) return;
    const scope =
      member ??
      (block === tokens.VAR_GLOBAL
        ? file
        : (pou ??= { tokens: [], declared: false }));
    scope.tokens.push(token);
    if (block !== undefined && declaresNull(input, i)) scope.declared = true;
  });
  if (pou !== undefined) close(member, pou);
  close(pou, file);
  if (file.declared) for (const t of file.tokens) out.add(t);
  return out;
}

/** `tokens` with each declaration keyword that stands for a name as an Identifier. */
export function keywordsAsNames(lexed: IToken[]): IToken[] {
  const input = vendorWordsAsNames(lexed);
  // Set after a header keyword until its name
  let awaitsName = false;
  let inVarBlock = false;
  let inStruct = false;
  let inType = false;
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
    if (type === tokens.END_TYPE) inType = false;
    if (type === tokens.CASE) caseDepth++;
    if (type === tokens.END_CASE && caseDepth > 0) caseDepth--;
    // A header without its name must not take the next line's keyword
    const sameLine = before?.endLine === token.startLine;
    const names = awaitsName && sameLine;
    const member = is(before, tokens.Dot);
    const declares = DECLARING.has(type);
    let isName = false;
    if (declares || type === tokens.NON_RETAIN || type === tokens.NULL) {
      const assigned =
        is(next, tokens.Colon) ||
        is(next, tokens.Assign) ||
        is(next, tokens.OutputAssign);
      if (type === tokens.NON_RETAIN && qualifiesInstance(input, i)) {
        isName = false;
      } else if (names || (member && !declares)) {
        isName = true;
      } else if (declares) {
        isName =
          before !== undefined &&
          next !== undefined &&
          !DECLARATION_ENDS.has(before.tokenType) &&
          (BEFORE_NAME.has(before.tokenType)
            ? // An unfinished line must not take the next one's declaration
              sameLine || !startsDeclaredName(next)
            : is(next, tokens.Colon)
              ? inVarBlock || inStruct || inType || caseDepth > 0
              : AFTER_NAME.has(next.tokenType) ||
                (is(next, tokens.AT) && inVarBlock) ||
                isSetReset(next, input[i + 2]));
      } else if (type === tokens.NON_RETAIN) {
        isName =
          assigned ||
          is(next, tokens.Comma) ||
          (before !== undefined &&
            !VAR_BLOCKS.has(before.tokenType) &&
            !MODIFIERS.has(before.image.toUpperCase()));
      } else {
        // A bare NULL is the null reference where no variable has the name
        isName =
          variables.has(token) ||
          (assigned && (!inVarBlock || inStruct)) ||
          is(next, tokens.Dot) ||
          is(next, tokens.LBracket) ||
          is(next, tokens.Caret) ||
          (inStruct && declaresNull(input, i)) ||
          (caseDepth > 0 && isCaseLabel(input, i)) ||
          ((enumDepth === 1 || is(next, tokens.Assign)) &&
            (is(before, tokens.LParen) || is(before, tokens.Comma)));
      }
    }
    if (!isName && HEADERS.has(type)) {
      awaitsName = true;
      if (type === tokens.TYPE) inType = true;
    } else if (!MODIFIERS.has(token.image.toUpperCase())) {
      awaitsName = false;
    }
    if (!isName) return token;
    changed = true;
    return asName(token);
  });
  return changed ? out : input;
}

const TEST_BLOCK_ENDS: ReadonlySet<TokenType> = new Set([
  tokens.END_TEST,
  tokens.END_SETUP,
  tokens.END_TEARDOWN,
]);

const TEST_BLOCK_STARTS: ReadonlySet<TokenType> = new Set([
  tokens.TEST,
  tokens.SETUP,
  tokens.TEARDOWN,
]);

/** `ASSERT_EQ(...)` and the like: a word and its arguments. */
const TEST_CALLS: ReadonlySet<TokenType> = new Set([
  tokens.ADVANCE_TIME,
  tokens.ASSERT_EQ,
  tokens.ASSERT_NEQ,
  tokens.ASSERT_TRUE,
  tokens.ASSERT_FALSE,
  tokens.ASSERT_GT,
  tokens.ASSERT_LT,
  tokens.ASSERT_GE,
  tokens.ASSERT_LE,
  tokens.ASSERT_NEAR,
  tokens.MOCK_VERIFY_CALL_COUNT,
  tokens.MOCK_VERIFY_CALLED,
]);

/** Whether the test word at `i` starts or ends what it is the word for. */
function isTestKeyword(input: readonly IToken[], i: number): boolean {
  const type = input[i]!.tokenType;
  const before = input[i - 1];
  const next = input[i + 1];
  const nextIs = (types: ReadonlySet<TokenType>): boolean =>
    next !== undefined && types.has(next.tokenType);
  if (type === tokens.RETURNS) {
    return input[i - 2]?.tokenType === tokens.MOCK_FUNCTION;
  }
  if (is(before, tokens.Dot)) return false;
  const mocked =
    before?.tokenType === tokens.MOCK ||
    before?.tokenType === tokens.MOCK_FUNCTION;
  if (mocked && isTestKeyword(input, i - 1)) return false;
  // A colon ends a CASE label too, where a statement follows
  const operand =
    before !== undefined &&
    BEFORE_NAME.has(before.tokenType) &&
    !is(before, tokens.Colon);
  const named =
    nextIs(AFTER_NAME) ||
    is(next, tokens.Colon) ||
    is(next, tokens.AT) ||
    isSetReset(next, input[i + 2]);
  if (TEST_BLOCK_STARTS.has(type)) {
    if (before === undefined || TEST_BLOCK_ENDS.has(before.tokenType)) {
      return true;
    }
    if (type === tokens.TEST) {
      return (
        is(next, tokens.StringLiteral) || is(next, tokens.WideStringLiteral)
      );
    }
    return !operand && !named;
  }
  if (TEST_BLOCK_ENDS.has(type)) {
    if (next === undefined || nextIs(TEST_BLOCK_STARTS)) return true;
    return !operand && (!named || is(next, tokens.Semicolon));
  }
  if (operand) return false;
  if (TEST_CALLS.has(type)) return is(next, tokens.LParen) || !named;
  // MOCK and MOCK_FUNCTION: a name follows; `MOCK;` forgot it, `x : Mock;` is a type
  return !named || (is(next, tokens.Semicolon) && !is(before, tokens.Colon));
}

/** What the first operand of a call of the test syntax is. */
function firstOperand(type: TokenType): string {
  if (type === tokens.ADVANCE_TIME) return "the time to advance by";
  if (type === tokens.MOCK_VERIFY_CALLED) return "the mocked instance";
  if (type === tokens.MOCK_VERIFY_CALL_COUNT) {
    return "the mocked instance and a count";
  }
  if (type === tokens.ASSERT_TRUE || type === tokens.ASSERT_FALSE) {
    return "a condition";
  }
  return type === tokens.ASSERT_NEAR
    ? "two values and a tolerance"
    : "two values";
}

/** A statement of the test syntax without what has to follow its first word. */
export interface UnfinishedTestStatement {
  message: string;
  token: IToken;
  /** Offset of the statement's first word. */
  start: number;
}

/**
 * The first statement of the test syntax in `input`, the tokens
 * {@link testWordsAsNames} gave, that lacks its name, `(` or operands: the
 * grammar's alternatives look further ahead, and would blame its first word.
 */
export function unfinishedTestStatement(
  input: readonly IToken[],
): UnfinishedTestStatement | undefined {
  for (let i = 0; i < input.length; i++) {
    const word = input[i]!;
    const type = word.tokenType;
    const next = input[i + 1];
    const found =
      next === undefined ? "the end of the file" : `\`${next.image}\``;
    if (type === tokens.MOCK || type === tokens.MOCK_FUNCTION) {
      if (
        is(next, tokens.Identifier) ||
        (next !== undefined &&
          tokens.CONTEXTUAL_KEYWORDS.includes(next.tokenType))
      ) {
        if (type === tokens.MOCK_FUNCTION && is(input[i + 2], tokens.Dot)) {
          return {
            message: `MOCK_FUNCTION takes the name of a FUNCTION, not a path: a METHOD cannot be mocked`,
            token: next!,
            start: word.startOffset,
          };
        }
        continue;
      }
      const what = type === tokens.MOCK ? "an instance" : "a FUNCTION";
      return {
        message: `Expected the name of ${what} after \`${word.image}\`, found ${found}`,
        token: next ?? word,
        start: word.startOffset,
      };
    }
    if (!TEST_CALLS.has(type)) continue;
    if (!is(next, tokens.LParen)) {
      return {
        message: `Expected \`(\` after \`${word.image}\`, found ${found}`,
        token: next ?? word,
        start: word.startOffset,
      };
    }
    if (is(input[i + 2], tokens.RParen)) {
      return {
        message: `\`${word.image}\` needs ${firstOperand(type)} between its parentheses`,
        token: word,
        start: word.startOffset,
      };
    }
  }
  return undefined;
}

const TEST_WORDS: ReadonlySet<TokenType> = new Set([
  ...TEST_BLOCK_STARTS,
  ...TEST_BLOCK_ENDS,
  ...TEST_CALLS,
  tokens.MOCK,
  tokens.MOCK_FUNCTION,
  tokens.RETURNS,
]);

/**
 * A test file's tokens with each word of the test syntax that stands for a
 * name (`fb(test := 1)`, `fb.Setup()`, `mock := 2;`) as an Identifier: a
 * program declares such names freely.
 */
export function testWordsAsNames(input: IToken[]): IToken[] {
  return input.map((token, i) =>
    TEST_WORDS.has(token.tokenType) && !isTestKeyword(input, i)
      ? asName(token)
      : token,
  );
}
