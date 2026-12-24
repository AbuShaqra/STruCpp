// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Lexer
 *
 * Tokenizes IEC 61131-3 Structured Text source code using Chevrotain.
 * This module defines all tokens used by the ST grammar.
 */

import {
  createToken,
  Lexer,
  type ILexingError,
  type ILexingResult,
  type IToken,
  type TokenType,
} from "chevrotain";
import { KEYWORD_SPECS } from "../dialect/keywords.js";
import { blockCommentEnd } from "./block-comments.js";

// =============================================================================
// Token Categories
// =============================================================================

/**
 * Whitespace tokens (skipped during parsing)
 */
export const WhiteSpace = createToken({
  name: "WhiteSpace",
  pattern: /\s+/,
  group: Lexer.SKIPPED,
});

// =============================================================================
// Custom Pattern Helpers
// =============================================================================

/**
 * Helper to create a RegExpExecArray-compatible result for custom patterns.
 */
function createMatchResult(
  match: string,
  offset: number,
): RegExpExecArray | null {
  if (match.length === 0) return null;
  const result = [match] as unknown as RegExpExecArray;
  result.index = offset;
  result.input = "";
  return result;
}

// =============================================================================
// Pragma Support
// =============================================================================

/**
 * Custom pattern matcher for {external ...} pragma.
 * Handles nested braces in C++ code correctly.
 * Content inside is passed through AS-IS to generated code.
 *
 * @param text - The full source text
 * @param startOffset - The current position in the text
 * @returns A RegExpExecArray-compatible result or null if no match
 */
function matchExternalPragma(
  text: string,
  startOffset: number,
): RegExpExecArray | null {
  // Must start with {external (case insensitive)
  if (text.charAt(startOffset) !== "{") return null;

  // Check for "external" keyword (case insensitive)
  const keywordStart = startOffset + 1;
  let keywordEnd = keywordStart;

  // Skip whitespace after {
  while (keywordEnd < text.length && /\s/.test(text.charAt(keywordEnd))) {
    keywordEnd++;
  }

  // Check for "external" keyword
  const potentialKeyword = text.substring(keywordEnd, keywordEnd + 8);
  if (potentialKeyword.toLowerCase() !== "external") {
    return null;
  }

  // Find the matching closing brace, counting nested braces
  let depth = 1;
  let i = keywordEnd + 8; // After "external"

  while (i < text.length && depth > 0) {
    const char = text.charAt(i);

    // Handle string literals (don't count braces inside strings)
    if (char === '"' || char === "'") {
      const quote = char;
      i++;
      while (i < text.length && text.charAt(i) !== quote) {
        if (text.charAt(i) === "\\") i++; // Skip escape sequences
        i++;
      }
      i++; // Skip closing quote
      continue;
    }

    // Handle C++ comments inside external code
    if (char === "/" && text.charAt(i + 1) === "/") {
      // Single-line comment - skip to end of line
      while (i < text.length && text.charAt(i) !== "\n") {
        i++;
      }
      continue;
    }
    if (char === "/" && text.charAt(i + 1) === "*") {
      // Block comment - skip to */
      i += 2;
      while (i < text.length - 1) {
        if (text.charAt(i) === "*" && text.charAt(i + 1) === "/") {
          i += 2;
          break;
        }
        i++;
      }
      continue;
    }

    if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;
    }
    i++;
  }

  if (depth === 0) {
    return createMatchResult(text.substring(startOffset, i), startOffset);
  }

  return null; // Unclosed pragma
}

/**
 * External code pragma token: {external ... }
 * Content is passed through AS-IS to generated C++ code.
 */
export const ExternalPragma = createToken({
  name: "ExternalPragma",
  pattern: matchExternalPragma,
  line_breaks: true, // Content can span multiple lines
});

/** True if `{` at `startOffset` opens an `{external ...}` pragma. */
function opensExternalPragma(text: string, startOffset: number): boolean {
  let i = startOffset + 1;
  while (i < text.length && /\s/.test(text.charAt(i))) i++;
  return text.substring(i, i + 8).toLowerCase() === "external";
}

/**
 * Custom pattern matcher for a general pragma `{ ... }` (IEC 61131-3 Ed.3,
 * 6.2): everything up to the first `}`. Pragmas do not nest. `{external ...}`
 * is left to {@link ExternalPragma}; an unclosed `{` does not match.
 *
 * @param text - The full source text
 * @param startOffset - The current position in the text
 * @returns A RegExpExecArray-compatible result or null if no match
 */
function matchPragma(
  text: string,
  startOffset: number,
): RegExpExecArray | null {
  if (text.charAt(startOffset) !== "{") return null;
  if (opensExternalPragma(text, startOffset)) return null;
  const close = text.indexOf("}", startOffset + 1);
  if (close < 0) return null;
  return createMatchResult(text.substring(startOffset, close + 1), startOffset);
}

/** Lexer group that collects pragma tokens; see {@link Pragma}. */
export const PRAGMA_GROUP = "pragmas";

/**
 * General pragma `{ ... }`. Kept out of the token stream (trivia) and
 * collected in `groups.pragmas`, so the parser never sees it and the
 * compiler can warn that it was ignored.
 */
export const Pragma = createToken({
  name: "Pragma",
  pattern: matchPragma,
  line_breaks: true,
  start_chars_hint: ["{"],
  group: PRAGMA_GROUP,
});

/** Conditional-compilation pragma keywords, matched case-insensitively. */
const CONDITIONAL_PRAGMA = /^\{\s*(IF|ELSIF|ELSE|END_IF|DEFINE|UNDEFINE)\b/i;

/**
 * True if a pragma's text is a conditional-compilation directive
 * (`{IF ...}`, `{ELSIF ...}`, `{ELSE}`, `{END_IF}`, `{define ...}`,
 * `{undefine ...}`).
 *
 * @param image - The pragma text, braces included
 */
export function isConditionalPragma(image: string): boolean {
  return CONDITIONAL_PRAGMA.test(image);
}

/** {@link CONDITIONAL_PRAGMA} without its start anchor, to search a whole text. */
const CONDITIONAL_PRAGMA_ANYWHERE = new RegExp(
  CONDITIONAL_PRAGMA.source.replace(/^\^/, ""),
  CONDITIONAL_PRAGMA.flags,
);

/**
 * True if `text` holds something that looks like a conditional-compilation
 * directive anywhere (comments and strings included). A cheap pre-check:
 * a hit still has to be confirmed by lexing.
 *
 * @param text - Source text to search
 */
export function hasConditionalPragma(text: string): boolean {
  return CONDITIONAL_PRAGMA_ANYWHERE.test(text);
}

// =============================================================================
// Nested Comment Support
// =============================================================================

/**
 * Custom pattern for comments with nested block comment support.
 * Handles // single-line comments and both kinds of block comments.
 * Block comments can be nested to arbitrary depth per IEC 61131-3 Ed.3.
 *
 * @param text - The full source text
 * @param startOffset - The current position in the text
 * @returns A RegExpExecArray-compatible result or null if no match
 */
function matchComment(
  text: string,
  startOffset: number,
): RegExpExecArray | null {
  // Try single-line comment first: // ...
  if (
    text.charAt(startOffset) === "/" &&
    text.charAt(startOffset + 1) === "/"
  ) {
    let end = startOffset + 2;
    while (
      end < text.length &&
      text.charAt(end) !== "\n" &&
      text.charAt(end) !== "\r"
    ) {
      end++;
    }
    return createMatchResult(text.substring(startOffset, end), startOffset);
  }

  // A block comment, or null for one never closed: findUnclosedBlockComment reports it.
  const end = blockCommentEnd(text, startOffset);
  if (end !== undefined && end >= 0) {
    return createMatchResult(text.substring(startOffset, end), startOffset);
  }

  return null;
}

/**
 * Comment token with support for nested block comments.
 * - Single-line: // ... (to end of line)
 * - Block: (* ... *) or /* ... *\/ with arbitrary nesting depth
 */
export const Comment = createToken({
  name: "Comment",
  pattern: matchComment,
  line_breaks: true, // Essential for multi-line block comments
  group: Lexer.SKIPPED,
});

// =============================================================================
// Keywords
// =============================================================================

const keywordTokens: readonly TokenType[] = KEYWORD_SPECS.map((spec) =>
  createToken({ name: spec.name, pattern: spec.pattern }),
);
const keywordByName: ReadonlyMap<string, TokenType> = new Map(
  KEYWORD_SPECS.map((spec, index) => [spec.name, keywordTokens[index]!]),
);

function keywordToken(name: string): TokenType {
  const token = keywordByName.get(name);
  if (token === undefined) throw new Error(`Unknown keyword token ${name}`);
  return token;
}

export const END_PROGRAM = keywordToken("END_PROGRAM");
export const END_FUNCTION_BLOCK = keywordToken("END_FUNCTION_BLOCK");
export const END_FUNCTION = keywordToken("END_FUNCTION");
export const END_CONFIGURATION = keywordToken("END_CONFIGURATION");
export const END_RESOURCE = keywordToken("END_RESOURCE");
export const END_STRUCT = keywordToken("END_STRUCT");
export const END_TYPE = keywordToken("END_TYPE");
export const END_VAR = keywordToken("END_VAR");
export const END_IF = keywordToken("END_IF");
export const END_CASE = keywordToken("END_CASE");
export const END_FOR = keywordToken("END_FOR");
export const END_WHILE = keywordToken("END_WHILE");
export const END_REPEAT = keywordToken("END_REPEAT");
export const FUNCTION_BLOCK = keywordToken("FUNCTION_BLOCK");
export const FUNCTION = keywordToken("FUNCTION");
export const PROGRAM = keywordToken("PROGRAM");
export const CONFIGURATION = keywordToken("CONFIGURATION");
export const RESOURCE = keywordToken("RESOURCE");
export const VAR_INPUT = keywordToken("VAR_INPUT");
export const VAR_OUTPUT = keywordToken("VAR_OUTPUT");
export const VAR_IN_OUT = keywordToken("VAR_IN_OUT");
export const VAR_EXTERNAL = keywordToken("VAR_EXTERNAL");
export const VAR_GLOBAL = keywordToken("VAR_GLOBAL");
export const VAR_TEMP = keywordToken("VAR_TEMP");
export const VAR_INST = keywordToken("VAR_INST");
export const VAR_STAT = keywordToken("VAR_STAT");
export const VAR = keywordToken("VAR");
export const CONSTANT = keywordToken("CONSTANT");
export const RETAIN = keywordToken("RETAIN");
export const NON_RETAIN = keywordToken("NON_RETAIN");
export const PERSISTENT = keywordToken("PERSISTENT");
export const TYPE = keywordToken("TYPE");
export const STRUCT = keywordToken("STRUCT");
export const ARRAY = keywordToken("ARRAY");
export const OF = keywordToken("OF");
export const AT = keywordToken("AT");
export const TASK = keywordToken("TASK");
export const WITH = keywordToken("WITH");
export const ON = keywordToken("ON");
export const IF = keywordToken("IF");
export const THEN = keywordToken("THEN");
export const ELSIF = keywordToken("ELSIF");
export const ELSE = keywordToken("ELSE");
export const CASE = keywordToken("CASE");
export const FOR = keywordToken("FOR");
export const TO = keywordToken("TO");
export const BY = keywordToken("BY");
export const DO = keywordToken("DO");
export const WHILE = keywordToken("WHILE");
export const REPEAT = keywordToken("REPEAT");
export const UNTIL = keywordToken("UNTIL");
export const EXIT = keywordToken("EXIT");
export const CONTINUE = keywordToken("CONTINUE");
export const RETURN = keywordToken("RETURN");
export const TRUE = keywordToken("TRUE");
export const FALSE = keywordToken("FALSE");
export const AND_THEN = keywordToken("AND_THEN");
export const OR_ELSE = keywordToken("OR_ELSE");
export const AND = keywordToken("AND");
export const OR = keywordToken("OR");
export const XOR = keywordToken("XOR");
export const NOT = keywordToken("NOT");
export const MOD = keywordToken("MOD");
export const REFERENCE_TO = keywordToken("REFERENCE_TO");
export const REF_TO = keywordToken("REF_TO");
export const POINTER = keywordToken("POINTER");
export const DREF = keywordToken("DREF");
export const REF = keywordToken("REF");
export const NULL = keywordToken("NULL");
export const __NEW = keywordToken("__NEW");
export const __DELETE = keywordToken("__DELETE");
export const END_METHOD = keywordToken("END_METHOD");
export const ACTION = keywordToken("ACTION");
export const END_ACTION = keywordToken("END_ACTION");
export const END_INTERFACE = keywordToken("END_INTERFACE");
export const END_PROPERTY = keywordToken("END_PROPERTY");
export const END_GET = keywordToken("END_GET");
export const END_SET = keywordToken("END_SET");
export const METHOD = keywordToken("METHOD");
export const INTERFACE = keywordToken("INTERFACE");
export const EXTENDS = keywordToken("EXTENDS");
export const IMPLEMENTS = keywordToken("IMPLEMENTS");
export const THIS = keywordToken("THIS");
export const SUPER = keywordToken("SUPER");
export const PROPERTY = keywordToken("PROPERTY");
export const ABSTRACT = keywordToken("ABSTRACT");
export const FINAL = keywordToken("FINAL");
export const OVERRIDE = keywordToken("OVERRIDE");
export const PUBLIC = keywordToken("PUBLIC");
export const PRIVATE = keywordToken("PRIVATE");
export const PROTECTED = keywordToken("PROTECTED");

/** Keyword tokens accepted as names by the parser's `identifierOrKeyword` rule. */
export const CONTEXTUAL_KEYWORDS: readonly TokenType[] = KEYWORD_SPECS.filter(
  (spec) => spec.contextual === true,
).map((spec) => keywordByName.get(spec.name)!);

/** Keyword tokens that also act as Identifier through Chevrotain CATEGORIES. */
export const IDENTIFIER_CATEGORY_TOKENS: ReadonlySet<TokenType> = new Set(
  KEYWORD_SPECS.filter((spec) => spec.identifierCategory === true).map(
    (spec) => keywordByName.get(spec.name)!,
  ),
);

/** Operator keywords excluded from CASE label operands. */
export const OPERATOR_KEYWORDS: ReadonlySet<TokenType> = new Set(
  KEYWORD_SPECS.filter((spec) => spec.operator === true).map(
    (spec) => keywordByName.get(spec.name)!,
  ),
);

// Test framework keywords (only active in test file lexing)
export const TEST = createToken({ name: "TEST", pattern: /TEST/i });
export const END_TEST = createToken({
  name: "END_TEST",
  pattern: /END_TEST/i,
});

// Test framework assert built-in functions
export const ASSERT_EQ = createToken({
  name: "ASSERT_EQ",
  pattern: /ASSERT_EQ/i,
});
export const ASSERT_TRUE = createToken({
  name: "ASSERT_TRUE",
  pattern: /ASSERT_TRUE/i,
});
export const ASSERT_FALSE = createToken({
  name: "ASSERT_FALSE",
  pattern: /ASSERT_FALSE/i,
});
export const ASSERT_NEQ = createToken({
  name: "ASSERT_NEQ",
  pattern: /ASSERT_NEQ/i,
});
export const ASSERT_GT = createToken({
  name: "ASSERT_GT",
  pattern: /ASSERT_GT/i,
});
export const ASSERT_LT = createToken({
  name: "ASSERT_LT",
  pattern: /ASSERT_LT/i,
});
export const ASSERT_GE = createToken({
  name: "ASSERT_GE",
  pattern: /ASSERT_GE/i,
});
export const ASSERT_LE = createToken({
  name: "ASSERT_LE",
  pattern: /ASSERT_LE/i,
});
export const ASSERT_NEAR = createToken({
  name: "ASSERT_NEAR",
  pattern: /ASSERT_NEAR/i,
});

// ADVANCE_TIME for test time simulation
export const ADVANCE_TIME = createToken({
  name: "ADVANCE_TIME",
  pattern: /ADVANCE_TIME/i,
});

// SETUP/TEARDOWN for test organization
export const SETUP = createToken({ name: "SETUP", pattern: /SETUP/i });
export const END_SETUP = createToken({
  name: "END_SETUP",
  pattern: /END_SETUP/i,
});
export const TEARDOWN = createToken({
  name: "TEARDOWN",
  pattern: /TEARDOWN/i,
});
export const END_TEARDOWN = createToken({
  name: "END_TEARDOWN",
  pattern: /END_TEARDOWN/i,
});

// Mocking framework keywords (test file only)
export const MOCK_VERIFY_CALL_COUNT = createToken({
  name: "MOCK_VERIFY_CALL_COUNT",
  pattern: /MOCK_VERIFY_CALL_COUNT/i,
});
export const MOCK_VERIFY_CALLED = createToken({
  name: "MOCK_VERIFY_CALLED",
  pattern: /MOCK_VERIFY_CALLED/i,
});
export const MOCK_FUNCTION = createToken({
  name: "MOCK_FUNCTION",
  pattern: /MOCK_FUNCTION/i,
});
export const MOCK = createToken({ name: "MOCK", pattern: /MOCK/i });
export const RETURNS = createToken({ name: "RETURNS", pattern: /RETURNS/i });

// =============================================================================
// Literals
// =============================================================================

// Time literal: T#1s, T#100ms, TIME#1h2m3s, T#-14ms (signed: Ed. 3 Table 8);
// LTIME#1d_2h, LT#5ns are the 64-bit duration (LTIME)
// Note: Each numeric component must have a unit suffix (ms, us, ns, d, h, m, s)
// Longer suffixes (ms, us, ns) must come before shorter ones (m, s) in the alternation
export const TimeLiteral = createToken({
  name: "TimeLiteral",
  pattern:
    /(?:LTIME|LT|TIME|T)#[+-]?(?:[0-9_]+(?:\.[0-9_]+)?(?:ms|us|ns|d|h|m|s))+/i,
});

// Date literal: D#2024-01-15, D#1970-9-1 (IEC allows 1- or 2-digit month/day);
// LDATE# / LD# give LDATE
export const DateLiteral = createToken({
  name: "DateLiteral",
  pattern: /(?:LDATE|LD|DATE|D)#[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}/i,
});

// Time of day literal: TOD#12:30:00, TOD#1:2:3 (1- or 2-digit fields; seconds optional);
// LTOD# / LTIME_OF_DAY# give LTOD
export const TimeOfDayLiteral = createToken({
  name: "TimeOfDayLiteral",
  pattern:
    /(?:LTIME_OF_DAY|LTOD|TIME_OF_DAY|TOD)#[0-9]{1,2}:[0-9]{1,2}(?::[0-9]{1,2}(?:\.[0-9]+)?)?/i,
});

// Date and time literal: DT#2024-01-15-12:30:00, DT#1970-1-1-00:00:00 (LDT# and
// LDATE_AND_TIME# give LDT)
// (1- or 2-digit month/day/time fields; seconds optional)
export const DateTimeLiteral = createToken({
  name: "DateTimeLiteral",
  pattern:
    /(?:LDATE_AND_TIME|LDT|DATE_AND_TIME|DT)#[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}-[0-9]{1,2}:[0-9]{1,2}(?::[0-9]{1,2}(?:\.[0-9]+)?)?/i,
});

// Typed character literal: CHAR#'A', CHAR#'$41', WCHAR#"B", WCHAR#"$20AC",
// WCHAR#'X' (Table 6) and a code, CHAR#16#41 / WCHAR#8364 (Table 5); CHAR#"A"
// lexes too, for the analyzer to refuse
export const CharLiteral = createToken({
  name: "CharLiteral",
  pattern:
    /W?CHAR#(?:16#[0-9A-Fa-f_]+|8#[0-7_]+|2#[01_]+|[0-9][0-9_]*)|CHAR#'(?:[^'$]|\$\$|\$'|\$[LNPRTlnprt]|\$[0-9A-Fa-f]{2}|''|\$(?![$'LNPRTlnprt]|[0-9A-Fa-f]{2}))*(?:\$(?='))?'|CHAR#"(?:[^"$]|\$\$|\$"|\$[LNPRTlnprt]|\$[0-9A-Fa-f]{2}|""|\$(?![$"LNPRTlnprt]|[0-9A-Fa-f]{2}))*(?:\$(?="))?"|WCHAR#'(?:[^'$]|\$\$|\$'|\$[LNPRTlnprt]|\$[0-9A-Fa-f]{4}|''|\$(?![$'LNPRTlnprt]|[0-9A-Fa-f]{4}))*(?:\$(?='))?'|WCHAR#"(?:[^"$]|\$\$|\$"|\$[LNPRTlnprt]|\$[0-9A-Fa-f]{4}|""|\$(?![$"LNPRTlnprt]|[0-9A-Fa-f]{4}))*(?:\$(?="))?"/i,
});

// Typed string literal: STRING#'abc', WSTRING#"abc" (Ed. 3 Table 6). A prefix
// with the other quotes (STRING#"abc") lexes too, for the analyzer to refuse.
export const TypedStringLiteral = createToken({
  name: "TypedStringLiteral",
  pattern:
    /W?STRING#(?:'(?:[^'$]|\$\$|\$'|\$[LNPRTlnprt]|\$[0-9A-Fa-f]{2}|''|\$(?![$'LNPRTlnprt]|[0-9A-Fa-f]{2}))*(?:\$(?='))?'|"(?:[^"$]|\$\$|\$"|\$[LNPRTlnprt]|\$[0-9A-Fa-f]{4}|""|\$(?![$"LNPRTlnprt]|[0-9A-Fa-f]{4}))*(?:\$(?="))?")/i,
});

// Typed literal: BYTE#255, DWORD#16#FF, INT#0, BOOL#1, REAL#1.5E10, INT#-123, etc.
// Must be before keyword tokens and RealLiteral/IntegerLiteral so that BYTE#255 isn't split.
// A sign is taken only by a decimal integer or real payload (Ed. 3 Annex A
// Int_Literal/Real_Literal); bit-string, BOOL and based payloads stay unsigned.
export const TypedLiteral = createToken({
  name: "TypedLiteral",
  pattern:
    /(?:BYTE|WORD|DWORD|LWORD|BOOL)#(?:16#[0-9A-Fa-f_]+|8#[0-7_]+|2#[01_]+|[0-9][0-9_]*(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)|(?:SINT|INT|DINT|LINT|USINT|UINT|UDINT|ULINT|REAL|LREAL)#(?:16#[0-9A-Fa-f_]+|8#[0-7_]+|2#[01_]+|[+-]?[0-9][0-9_]*(?:\.[0-9][0-9_]*)?(?:[eE][+-]?[0-9][0-9_]*)?)/i,
});

// Typed enumeration literal: E_State#Idle (IEC 61131-3 type-qualified enum
// value). After TypedLiteral, so BYTE#255 and the other numeric forms keep
// their token; also takes BOOL#TRUE / BOOL#FALSE, which the builder reads as
// boolean literals.
export const EnumLiteral = createToken({
  name: "EnumLiteral",
  pattern: /[A-Za-z_][A-Za-z0-9_]*#[A-Za-z_][A-Za-z0-9_]*/,
});

// Real number literal: 3.14, 1.0e-10, 1_000.5 (Ed. 3 Annex A Real_Literal: each
// part an Unsigned_Int, which may hold underscores; misplaced ones are refused
// under iec-3/--strict like an integer's).
export const RealLiteral = createToken({
  name: "RealLiteral",
  pattern:
    /[0-9][0-9_]*\.[0-9][0-9_]*(?:[eE][+-]?[0-9][0-9_]*)?|[0-9][0-9_]*[eE][+-]?[0-9][0-9_]*/,
});

// Integer literal: 123, 16#FF, 2#1010, 8#77
export const IntegerLiteral = createToken({
  name: "IntegerLiteral",
  pattern: /(?:16#[0-9A-Fa-f_]+|8#[0-7_]+|2#[01_]+|[0-9][0-9_]*)/,
});

// String literal: 'hello world'. A doubled quote and a `$` that starts no
// escape lex too, for checkStringLiterals to refuse with one clear message.
export const StringLiteral = createToken({
  name: "StringLiteral",
  pattern:
    /'(?:[^'$]|\$\$|\$'|\$[LNPRTlnprt]|\$[0-9A-Fa-f]{2}|''|\$(?![$'LNPRTlnprt]|[0-9A-Fa-f]{2}))*(?:\$(?='))?'/,
});

// Wide string literal: "hello world"
export const WideStringLiteral = createToken({
  name: "WideStringLiteral",
  pattern:
    /"(?:[^"$]|\$\$|\$"|\$[LNPRTlnprt]|\$[0-9A-Fa-f]{4}|""|\$(?![$"LNPRTlnprt]|[0-9A-Fa-f]{4}))*(?:\$(?="))?"/,
});

// =============================================================================
// Operators and Punctuation
// =============================================================================

export const RefAssign = createToken({ name: "RefAssign", pattern: /REF=/i });
export const Assign = createToken({ name: "Assign", pattern: /:=/ });
/** The assignment attempt (Ed. 3 6.6.6.7). */
export const AssignAttempt = createToken({
  name: "AssignAttempt",
  pattern: /\?=/,
});
export const OutputAssign = createToken({
  name: "OutputAssign",
  pattern: /=>/,
});
export const Colon = createToken({ name: "Colon", pattern: /:/ });
export const Semicolon = createToken({ name: "Semicolon", pattern: /;/ });
export const Comma = createToken({ name: "Comma", pattern: /,/ });
export const Dot = createToken({ name: "Dot", pattern: /\./ });
export const DoubleDot = createToken({ name: "DoubleDot", pattern: /\.\./ });
export const LParen = createToken({ name: "LParen", pattern: /\(/ });
export const RParen = createToken({ name: "RParen", pattern: /\)/ });
export const LBracket = createToken({ name: "LBracket", pattern: /\[/ });
export const RBracket = createToken({ name: "RBracket", pattern: /\]/ });

// Comparison operators
export const Equal = createToken({ name: "Equal", pattern: /=/ });
export const NotEqual = createToken({ name: "NotEqual", pattern: /<>/ });
export const LessEqual = createToken({ name: "LessEqual", pattern: /<=/ });
export const GreaterEqual = createToken({
  name: "GreaterEqual",
  pattern: />=/,
});
export const Less = createToken({ name: "Less", pattern: /</ });
export const Greater = createToken({ name: "Greater", pattern: />/ });

// Arithmetic operators
export const Plus = createToken({ name: "Plus", pattern: /\+/ });
export const Minus = createToken({ name: "Minus", pattern: /-/ });
export const Star = createToken({ name: "Star", pattern: /\*/ });
export const Slash = createToken({ name: "Slash", pattern: /\// });
export const Power = createToken({ name: "Power", pattern: /\*\*/ });

// Reference operators (IEC v3)
export const Caret = createToken({ name: "Caret", pattern: /\^/ });
export const Ampersand = createToken({ name: "Ampersand", pattern: /&/ });

// Located variable prefix
export const DirectAddress = createToken({
  name: "DirectAddress",
  pattern: /%[IQM][XBWDL]?(?:\*|[0-9]+(?:\.[0-9]+)*)/i,
});

// =============================================================================
// Identifier (must be last to avoid matching keywords)
// =============================================================================

/**
 * A name's characters: A–Z, a–z, digits and _, and any non-ASCII character
 * but whitespace, so a word holding one lexes as one Identifier and each such
 * character is then refused by name (see collectRefused).
 */
/** Control characters a character class names as range ends (not written literally). */
const TAB = String.fromCharCode(0x09);
const CR = String.fromCharCode(0x0d);

/**
 * A name's characters: A–Z, a–z, digits and _, and any other character but
 * whitespace and ASCII punctuation (non-ASCII, and control characters), so a
 * word holding one lexes as one Identifier and each such character is then
 * refused (see collectRefused).
 */
export const Identifier = createToken({
  name: "Identifier",
  pattern: new RegExp(
    `[^${TAB}-${CR}\\x20-\\x40\\x5B-\\x5E\\x60\\x7B-\\x7E\\s][^${TAB}-${CR}\\x20-\\x2F\\x3A-\\x40\\x5B-\\x5E\\x60\\x7B-\\x7E\\s]*`,
  ),
});

for (const spec of KEYWORD_SPECS) {
  if (spec.identifierCategory === true) {
    keywordByName.get(spec.name)!.CATEGORIES = [Identifier];
  }
}

// =============================================================================
// Keyword Configuration
// =============================================================================

// Test-specific keyword tokens (separate from normal keywords)
const testKeywordTokens = [
  END_TEST,
  TEST,
  END_SETUP,
  SETUP,
  END_TEARDOWN,
  TEARDOWN,
  ADVANCE_TIME,
  ASSERT_EQ,
  ASSERT_NEQ,
  ASSERT_TRUE,
  ASSERT_FALSE,
  ASSERT_GT,
  ASSERT_LT,
  ASSERT_GE,
  ASSERT_LE,
  ASSERT_NEAR,
  MOCK_VERIFY_CALL_COUNT,
  MOCK_VERIFY_CALLED,
  MOCK_FUNCTION,
  MOCK,
  RETURNS,
];

// Set longer_alt for test keywords
testKeywordTokens.forEach((token) => {
  token.LONGER_ALT = Identifier;
});

// Configure all keywords to use Identifier as longer_alt
keywordTokens.forEach((token) => {
  token.LONGER_ALT = Identifier;
});

// =============================================================================
// Token List (order matters for matching priority)
// =============================================================================

/**
 * All tokens in order of matching priority.
 * Keywords must come before Identifier to be matched correctly.
 */
export const allTokens = [
  // Whitespace and comments (skipped)
  WhiteSpace,
  Comment,

  // External code pragma, then any other pragma (trivia)
  ExternalPragma,
  Pragma,

  // Multi-character operators (before single-character)
  DoubleDot,
  Power,
  RefAssign,
  Assign,
  AssignAttempt,
  OutputAssign,
  NotEqual,
  LessEqual,
  GreaterEqual,

  // Typed and time/date literals (before keywords — BYTE#255, TOD#12:00 must not split)
  TimeLiteral,
  DateTimeLiteral,
  DateLiteral,
  TimeOfDayLiteral,
  CharLiteral,
  TypedStringLiteral,
  TypedLiteral,
  EnumLiteral,

  // Keywords (before Identifier)
  ...keywordTokens,

  // Literals
  RealLiteral,
  IntegerLiteral,
  StringLiteral,
  WideStringLiteral,
  DirectAddress,

  // Single-character operators and punctuation
  Colon,
  Semicolon,
  Comma,
  Dot,
  LParen,
  RParen,
  LBracket,
  RBracket,
  Equal,
  Less,
  Greater,
  Plus,
  Minus,
  Star,
  Slash,
  Caret,
  Ampersand,

  // Identifier (last)
  Identifier,
];

/**
 * The STruC++ lexer instance.
 */
export const STLexer = new Lexer(allTokens);

/**
 * Token list for test files. Built programmatically from allTokens by
 * inserting test-specific keywords (TEST, END_TEST, ASSERT_*, MOCK*, etc.)
 * before the normal keywords section.
 *
 * Test keywords must NOT be in allTokens to avoid conflicting with user
 * identifiers named TEST in normal ST programs.
 */
export const allTestTokens = (() => {
  // Find where normal keywords start (first keyword is END_PROGRAM)
  const keywordIndex = allTokens.indexOf(END_PROGRAM);
  return [
    ...allTokens.slice(0, keywordIndex),
    // Test-specific keywords (higher priority than normal keywords)
    ...testKeywordTokens,
    ...allTokens.slice(keywordIndex),
  ];
})();

/**
 * The STruC++ test file lexer instance.
 * Uses allTestTokens which includes TEST/END_TEST/ASSERT_* tokens.
 */
export const TestLexer = new Lexer(allTestTokens);

/**
 * Check for unclosed block comments in source code.
 * Returns error info if an unclosed comment is found.
 */
function findUnclosedBlockComment(
  source: string,
): { line: number; column: number; offset: number } | null {
  let i = 0;
  let line = 1;
  let column = 1;

  while (i < source.length) {
    const char = source.charAt(i);
    const nextChar = source.charAt(i + 1);

    // Skip single-line comments
    if (char === "/" && nextChar === "/") {
      while (i < source.length && source.charAt(i) !== "\n") {
        i++;
        column++;
      }
      // Don't advance past the newline - let the main loop handle it
      continue;
    }

    // Skip string literals, for the same reason single-line comments are
    // skipped: their contents are not code. `s : STRING := '(*';` is a valid
    // IEC declaration, and without this the `(*` inside the literal opened a
    // comment that never closed, so the whole compilation unit was rejected
    // with "Unclosed block comment" pointing at a line with no comment on it.
    // A doubled quote is IEC's escape for a literal quote and does not end the
    // string; neither does one written `$'`, which is the form `StringLiteral`
    // itself accepts. Missing that ended the string early, and from there every
    // quote in the file paired the wrong way: `'It$'s (*';` was reported as an
    // unclosed block comment, and a genuinely unclosed `(*` further down could
    // land inside a phantom string and lose its diagnostic altogether.
    if (char === "'" || char === '"') {
      const quote = char;
      i++;
      column++;
      while (i < source.length) {
        if (source.charAt(i) === "$") {
          // `$` escapes whatever follows it — `$'`, `$$`, `$R`, `$0D`. Only the
          // one character after it matters here: a hex escape's digits are
          // ordinary characters that end nothing.
          const escaped = source.charAt(i + 1);
          if (escaped === "\n") {
            line++;
            column = 1;
          } else {
            column += 2;
          }
          i += 2;
          continue;
        }
        if (source.charAt(i) === quote) {
          if (source.charAt(i + 1) === quote) {
            i += 2;
            column += 2;
            continue;
          }
          i++;
          column++;
          break;
        }
        if (source.charAt(i) === "\n") {
          line++;
          column = 1;
        } else {
          column++;
        }
        i++;
      }
      continue;
    }

    const end =
      blockCommentEnd(source, i) ??
      // C++ code: `(*p)` in it opens no comment
      (matchExternalPragma(source, i)?.[0].length ?? 0) + i;
    if (end < 0) return { line, column, offset: i };
    if (end > i) {
      for (; i < end; i++) {
        if (source.charAt(i) === "\n") {
          line++;
          column = 1;
        } else {
          column++;
        }
      }
      continue;
    }

    // Handle newlines
    if (char === "\n") {
      line++;
      column = 1;
    } else {
      column++;
    }
    i++;
  }

  return null;
}

/**
 * Uppercase ST source while preserving case inside string literals,
 * wide string literals, block comments, and line comments.
 * IEC 61131-3 is case-insensitive, so this normalizes identifiers/keywords.
 * The result has the source's length: a character whose upper case is longer
 * is kept as written.
 */
export function uppercaseSource(source: string): string {
  const len = source.length;
  const out: string[] = new Array<string>(len);
  let i = 0;

  // Helper to get char at position (always valid when i < len)
  const at = (pos: number): string => source.charAt(pos);

  while (i < len) {
    const ch = at(i);

    // Single-quoted string literal: preserve case
    if (ch === "'") {
      out[i] = ch;
      i++;
      while (i < len) {
        const sc = at(i);
        if (sc === "$" && i + 1 < len) {
          out[i] = sc;
          out[i + 1] = at(i + 1);
          i += 2;
          continue;
        }
        if (sc === "'" && i + 1 < len && at(i + 1) === "'") {
          out[i] = sc;
          out[i + 1] = "'";
          i += 2;
          continue;
        }
        out[i] = sc;
        if (sc === "'") {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Double-quoted wide string literal: preserve case
    if (ch === '"') {
      out[i] = ch;
      i++;
      while (i < len) {
        const sc = at(i);
        if (sc === "$" && i + 1 < len) {
          out[i] = sc;
          out[i + 1] = at(i + 1);
          i += 2;
          continue;
        }
        out[i] = sc;
        if (sc === '"') {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Block comment: preserve case
    const commentEnd = blockCommentEnd(source, i);
    if (commentEnd !== undefined) {
      const stop = commentEnd < 0 ? len : commentEnd;
      for (; i < stop; i++) out[i] = at(i);
      continue;
    }

    // Line comment // ... : preserve case
    if (ch === "/" && i + 1 < len && at(i + 1) === "/") {
      while (i < len && at(i) !== "\n") {
        out[i] = at(i);
        i++;
      }
      continue;
    }

    // External code pragma {external ...}: uppercase the tag, preserve body
    if (ch === "{") {
      // Skip whitespace after {
      let probe = i + 1;
      while (probe < len && /\s/.test(at(probe))) probe++;
      const keyword = source.substring(probe, probe + 8);
      if (keyword.toLowerCase() === "external") {
        // Found {external ...} — preserve body as-is except uppercase the opening keyword
        out[i] = "{";
        i++;
        // Copy whitespace
        while (i < probe) {
          out[i] = at(i);
          i++;
        }
        // Uppercase "external"
        for (let k = 0; k < 8 && i < len; k++, i++) {
          out[i] = at(i).toUpperCase();
        }
        // Now preserve everything else until matching }, counting nested braces
        let depth = 1;
        while (i < len && depth > 0) {
          const pc = at(i);
          // Handle string literals inside external code
          if (pc === '"' || pc === "'") {
            out[i] = pc;
            i++;
            while (i < len && at(i) !== pc) {
              if (at(i) === "\\") {
                out[i] = at(i);
                i++;
              }
              if (i < len) {
                out[i] = at(i);
                i++;
              }
            }
            if (i < len) {
              out[i] = at(i);
              i++;
            }
            continue;
          }
          // Handle C++ line comments inside external code
          if (pc === "/" && i + 1 < len && at(i + 1) === "/") {
            while (i < len && at(i) !== "\n") {
              out[i] = at(i);
              i++;
            }
            continue;
          }
          // Handle C++ block comments inside external code
          if (pc === "/" && i + 1 < len && at(i + 1) === "*") {
            out[i] = at(i);
            out[i + 1] = at(i + 1);
            i += 2;
            while (i < len - 1) {
              if (at(i) === "*" && at(i + 1) === "/") {
                out[i] = at(i);
                out[i + 1] = at(i + 1);
                i += 2;
                break;
              }
              out[i] = at(i);
              i++;
            }
            continue;
          }
          if (pc === "{") depth++;
          else if (pc === "}") depth--;
          out[i] = at(i);
          i++;
        }
        continue;
      }
    }

    // Everything else: uppercase, unless that lengthens the character
    // ('ß' gives 'SS'), so offsets and columns stay those of the source.
    // A non-ASCII character never becomes ASCII ('ı' is not I).
    const upper = ch.toUpperCase();
    out[i] =
      upper.length === ch.length && (ch < "\u0080" || upper >= "\u0080")
        ? upper
        : ch;
    i++;
  }

  return out.join("");
}

/**
 * Pragma diagnostics on a lexer result, in place: a conditional-compilation
 * pragma is an error (ignoring it would compile every branch), and the
 * generic error at an unclosed `{` or a stray `}` gets a clear message.
 * Errors end up sorted by offset.
 *
 * @param result - The Chevrotain lexer result to amend
 * @param source - The original source, quoted in messages
 * @param lexed - The text that was lexed (`source` with keywords uppercased)
 */
function checkPragmas(
  result: ILexingResult,
  source: string,
  lexed: string,
): void {
  for (const err of result.errors) {
    const ch = lexed.charAt(err.offset);
    if (ch === "{" && err.message.startsWith("unexpected character")) {
      err.message = "Unterminated pragma: '{' has no closing '}'";
    } else if (ch === "}" && err.message.startsWith("unexpected character")) {
      err.message =
        "Unexpected '}' outside a pragma (pragmas do not nest; the first '}' ends one)";
    }
  }
  for (const tok of result.groups[PRAGMA_GROUP] ?? []) {
    const image = pragmaSourceText(tok, source);
    if (!isConditionalPragma(image)) continue;
    result.errors.push({
      offset: tok.startOffset,
      line: tok.startLine,
      column: tok.startColumn,
      length: image.length,
      message: `Conditional compilation pragmas are not supported: ${shortPragmaText(image)}`,
    });
  }
  result.errors.sort((a, b) => a.offset - b.offset);
}

/** The tokens whose image is, or holds after its prefix, a quoted literal. */
const QUOTED_LITERALS: ReadonlySet<string> = new Set([
  StringLiteral.name,
  WideStringLiteral.name,
  CharLiteral.name,
  TypedStringLiteral.name,
]);

/**
 * Errors, in place, for a doubled quote and for a `$` that starts no escape
 * (Ed. 3 Tables 6 and 7) in a string or character literal, and a clear
 * message at a quote that no other closes. Errors end up sorted by offset.
 */
function checkStringLiterals(result: ILexingResult, lexed: string): void {
  for (const err of result.errors) {
    const ch = lexed.charAt(err.offset);
    if (
      (ch === "'" || ch === '"') &&
      err.message.startsWith("unexpected character")
    ) {
      err.message = `No ${ch} closes the literal that starts here ($${ch} is a quote inside a literal; write $$ for a dollar sign)`;
    }
  }
  for (const token of result.tokens) {
    if (!QUOTED_LITERALS.has(token.tokenType.name)) continue;
    const text = token.image;
    const open = text.search(/['"]/);
    if (open < 0) continue;
    const quote = text.charAt(open);
    const prefix = text.slice(0, open).toUpperCase();
    const wide = prefix === "" ? quote === '"' : prefix.startsWith("W");
    const digits = wide && !(prefix === "WSTRING#" && quote === "'") ? 4 : 2;
    const escape = new RegExp(
      `^\\$(?:[$LNPRT${quote}]|[0-9A-F]{${digits}})`,
      "i",
    );
    for (let i = open + 1; i < text.length - 1; i++) {
      const c = text.charAt(i);
      if (c !== "$" && c !== quote) continue;
      // The closing quote is part of no escape
      const found = escape.exec(text.slice(i, -1));
      if (found !== null) {
        i += found[0].length - 1;
        continue;
      }
      const before = text.slice(0, i).split(/\r\n|\r|\n/);
      const last = before[before.length - 1]!.length;
      result.errors.push({
        offset: token.startOffset + i,
        line: (token.startLine ?? 1) + before.length - 1,
        column:
          before.length === 1 ? (token.startColumn ?? 1) + last : last + 1,
        length: c === quote ? 2 : 1,
        message:
          c === quote
            ? `A quote inside a literal is written $${quote}, not ${quote}${quote}`
            : `$ must be followed by $, ${quote}, L, N, P, R, T or ${digits === 4 ? "four" : "two"} hexadecimal digits; write $$ for a dollar sign`,
      });
      if (c === quote) i++;
    }
  }
  result.errors.sort((a, b) => a.offset - b.offset);
}

/**
 * A pragma token's text as written in `source` (the lexer sees uppercased
 * text). Falls back to the token image if the offsets do not line up.
 *
 * @param tok - A {@link Pragma} token
 * @param source - The original source the token was lexed from
 */
export function pragmaSourceText(tok: IToken, source: string): string {
  const slice = source.substring(
    tok.startOffset,
    tok.startOffset + tok.image.length,
  );
  return slice.toUpperCase() === tok.image.toUpperCase() ? slice : tok.image;
}

/** Longest pragma text quoted in a diagnostic before it is shortened. */
const PRAGMA_TEXT_MAX = 60;

/**
 * A pragma's text for a diagnostic: whitespace runs collapsed, and cut to
 * {@link PRAGMA_TEXT_MAX} characters with `...` when longer.
 *
 * @param image - The pragma text, braces included
 */
export function shortPragmaText(image: string): string {
  const flat = image.replace(/\s+/g, " ");
  return flat.length <= PRAGMA_TEXT_MAX
    ? flat
    : `${flat.substring(0, PRAGMA_TEXT_MAX - 4)}...}`;
}

/**
 * The refusal of a character in a name, its code points listed. It is quoted
 * too when it shows (not only format, control, separator or mark characters).
 */
function nameLetterMessage(cluster: string): string {
  const ascii = ASCII_OPERATORS.get(cluster) ?? ASCII_QUOTES.get(cluster);
  if (ascii !== undefined) {
    const point = cluster.charCodeAt(0).toString(16).toUpperCase();
    return `'${cluster}' (U+${point.padStart(4, "0")}) is not a character of ST: write ${ascii}`;
  }
  const chars = [...cluster];
  const points = chars
    .map(
      (c) =>
        `U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`,
    )
    .join(" ");
  const visible = chars.some(
    (c) => !/^[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{M}]$/u.test(c),
  );
  const shown = visible ? `'${cluster}' (${points})` : points;
  return `${shown} is not allowed in a name: identifiers use A–Z, digits and _`;
}

/** Signs of a text editor or another notation, and the ASCII that ST writes for them. */
const ASCII_OPERATORS: ReadonlyMap<string, string> = new Map([
  ["\u2264", "<="],
  ["\u2265", ">="],
  ["\u2260", "<>"],
  ["\u2010", "-"],
  ["\u2011", "-"],
  ["\u2012", "-"],
  ["\u2013", "-"],
  ["\u2014", "-"],
  ["\u2212", "-"],
  ["\u00D7", "*"],
  ["\u2217", "*"],
  ["\u00F7", "/"],
  ["\u2215", "/"],
  ["\u2026", ".."],
  ["\u2025", ".."],
  // Full-width ( ) * + , - . / : ; < = >
  ...[..."()*+,-./:;<=>"].map((c): [string, string] => [
    String.fromCharCode(c.charCodeAt(0) + 0xfee0),
    c,
  ]),
]);

/** Typographic quotes, and the straight one. */
const ASCII_QUOTES: ReadonlyMap<string, string> = new Map([
  ...[..."\u2018\u2019\u201A\u201B\u2032\uFF07"].map((c): [string, string] => [
    c,
    "'",
  ]),
  ...[..."\u201C\u201D\u201E\u201F\u2033\uFF02"].map((c): [string, string] => [
    c,
    '"',
  ]),
]);

/** What ST writes for a sign of another language, by the sign's first character. */
const OTHER_SIGNS: Readonly<Record<string, string>> = {
  "!": "a negation is written NOT",
  "%": "the remainder is written MOD, and a direct address %IX0.0, %QW2 or %MD4",
  "?": "a choice between two values is written SEL(condition, ifFalse, ifTrue)",
  "|": "a logical or bitwise or is written OR",
  "~": "a bitwise complement is written NOT",
};

/** Replace, in place, the lexer's own text at characters that start no token. */
function nameOtherSigns(result: ILexingResult, lexed: string): void {
  for (const err of result.errors) {
    if (!err.message.startsWith("unexpected character")) continue;
    const end = err.offset + err.length;
    const text = lexed.slice(err.offset, end);
    const hint =
      text === "!" && lexed.charAt(end) === "="
        ? "not equal is written <>"
        : OTHER_SIGNS[text.charAt(0)];
    err.message =
      `Unexpected character${text.length > 1 ? "s" : ""} '${text}'` +
      (hint !== undefined ? `: ${hint}` : "");
  }
}

/** A combining mark or a zero-width joiner, kept with the character before it. */
const JOINS = /^[\p{M}\u200C\u200D]$/u;

/** Grapheme segmentation where the runtime has it. */
const GRAPHEMES =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;

/**
 * The characters of `text` from `start` to `end` grouped into user-perceived
 * characters (grapheme clusters): each cluster's offset and text.
 */
function clusters(
  text: string,
  start: number,
  end: number,
): Array<{ offset: number; text: string }> {
  if (GRAPHEMES !== undefined) {
    return [...GRAPHEMES.segment(text.slice(start, end))].map((g) => ({
      offset: start + g.index,
      text: g.segment,
    }));
  }
  const out: Array<{ offset: number; text: string }> = [];
  for (let k = start; k < end; ) {
    const ch = String.fromCodePoint(text.codePointAt(k) ?? 0);
    const last = out[out.length - 1];
    if (last !== undefined && JOINS.test(ch)) last.text += ch;
    else out.push({ offset: k, text: ch });
    k += ch.length;
  }
  return out;
}

/** A character a name refuses: non-ASCII, or a control character. */
function refused(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x7f || code < 0x20;
}

/** The refusals of one lexing pass, and the code-unit ranges they remove. */
interface Refusals {
  errors: ILexingError[];
  ranges: Array<[number, number]>;
}

/**
 * A name allows A–Z, digits and _ only. Every grapheme cluster of an
 * Identifier holding another character (non-ASCII, or a control) is refused
 * once, at its first character, quoted with its base (a mark glued to the
 * token before takes that token's last character); a character the lexer
 * skipped is refused the same way. Returns the refusals and the ranges of
 * the refused characters, which the second pass lexes without.
 */
function collectRefused(
  result: { tokens: IToken[]; errors: ILexingError[] },
  source: string,
): Refusals {
  const errors: ILexingError[] = [];
  const ranges: Array<[number, number]> = [];
  const refuseRange = (from: number, to: number): void => {
    for (let k = from; k < to; ) {
      const ch = String.fromCodePoint(source.codePointAt(k) ?? 0);
      if (refused(ch)) ranges.push([k, k + ch.length]);
      k += ch.length;
    }
  };
  for (const error of result.errors) {
    const ch = String.fromCodePoint(source.codePointAt(error.offset) ?? 0);
    if (error.offset < source.length && refused(ch) && !/^\s$/.test(ch)) {
      const cluster = clusters(source, error.offset, error.offset + ch.length);
      errors.push({
        ...error,
        message: nameLetterMessage(cluster[0]?.text ?? ch),
      });
      ranges.push([error.offset, error.offset + ch.length]);
    }
  }
  for (const token of result.tokens) {
    if (token.tokenType !== Identifier || /^\w*$/.test(token.image)) {
      continue;
    }
    const start = token.startOffset;
    const end = start + token.image.length;
    const startCol = token.startColumn ?? 0;
    // A mark at the start combines with the previous token's last character.
    const first = String.fromCodePoint(source.codePointAt(start) ?? 0);
    const before = start > 0 ? source.charAt(start - 1) : "";
    const back =
      JOINS.test(first) && before !== "" && !/\s/.test(before)
        ? before >= "\udc00" && before <= "\udfff" && start > 1
          ? 2
          : 1
        : 0;
    for (const c of clusters(source, start - back, end)) {
      if (![...c.text].some(refused)) continue;
      errors.push({
        offset: c.offset,
        line: token.startLine,
        column: startCol + (c.offset - start),
        length: c.text.length,
        message: nameLetterMessage(c.text),
      });
    }
    refuseRange(start, end);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  return { errors, ranges };
}

/**
 * Lexes `source` as if its refused characters were not there, or were the
 * operator they look like: a first pass finds and refuses them, a second lexes
 * the text without them, its tokens and errors mapped back to the source's
 * offsets, lines and columns.
 */
function lexWithoutRefused<R extends ILexingResult>(
  source: string,
  lexOnce: (text: string) => R,
): R {
  const first = lexOnce(source);
  const refusals = collectRefused(first, source);
  if (refusals.ranges.length === 0) return first;
  // The text without the refused characters; at[i] is the source offset of
  // its i-th code unit (at[length] the end).
  let text = "";
  const at: number[] = [];
  let k = 0;
  for (const [from, to] of refusals.ranges) {
    if (from < k) continue;
    text += source.slice(k, from);
    for (let i = k; i < from; i++) at.push(i);
    // An operator's look-alike is read as the operator, so that no error follows from it
    const ascii = ASCII_OPERATORS.get(source.slice(from, to)) ?? "";
    text += ascii;
    for (let i = 0; i < ascii.length; i++) at.push(from);
    k = to;
  }
  text += source.slice(k);
  for (let i = k; i < source.length; i++) at.push(i);
  at.push(source.length);
  // Lines end as the lexer counts them: LF, CR LF, or a lone CR.
  const lineStart: number[] = [0];
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    if (c === 0x0a || (c === 0x0d && source.charCodeAt(i + 1) !== 0x0a)) {
      lineStart.push(i + 1);
    }
  }
  const column = (offset: number, line: number | undefined): number =>
    offset - (lineStart[(line ?? 1) - 1] ?? 0) + 1;
  const second = lexOnce(text);
  const move = (t: IToken): void => {
    const end = t.endOffset;
    t.startOffset = at[t.startOffset] ?? t.startOffset;
    t.startColumn = column(t.startOffset, t.startLine);
    if (end !== undefined) {
      t.endOffset = at[end] ?? end;
      t.endColumn = column(t.endOffset, t.endLine);
    }
  };
  for (const t of second.tokens) move(t);
  for (const group of Object.values(second.groups)) {
    for (const t of group) move(t);
  }
  for (const e of second.errors) {
    const stripped = e.offset;
    e.offset = at[e.offset] ?? e.offset;
    // The span ends after its last character, refused ones inside it counted.
    const last = at[stripped + e.length - 1];
    if (last !== undefined) e.length = last + 1 - e.offset;
    if (e.line !== undefined) e.column = column(e.offset, e.line);
  }
  second.errors.push(...refusals.errors);
  second.errors.sort((a, b) => a.offset - b.offset);
  return second;
}

/**
 * Tokenize ST source code.
 *
 * @param source - The ST source code to tokenize
 * @returns Lexer result with tokens and any lexing errors
 */
export function tokenize(source: string): ReturnType<typeof STLexer.tokenize> {
  return lexWithoutRefused(source, (text) => lexOnce(text, STLexer));
}

/** One lexing pass: upper-cased copy, unclosed comments, pragma checks. */
function lexOnce(
  source: string,
  lexer: typeof STLexer,
): ReturnType<typeof STLexer.tokenize> {
  // Normalize to uppercase for case-insensitive matching (preserves string/comment contents)
  const upperSource = uppercaseSource(source);

  // Check for unclosed block comments first
  const unclosedComment = findUnclosedBlockComment(upperSource);

  const result = lexer.tokenize(upperSource);

  if (unclosedComment) {
    result.errors.push({
      offset: unclosedComment.offset,
      line: unclosedComment.line,
      column: unclosedComment.column,
      length: 2,
      message: "Unclosed block comment",
    });
  }

  checkPragmas(result, source, upperSource);
  checkStringLiterals(result, upperSource);
  nameOtherSigns(result, upperSource);
  return result;
}

/**
 * Tokenize test file source code using the test lexer.
 * Identical to tokenize() but uses TestLexer (which recognizes TEST/ASSERT_* tokens).
 *
 * @param source - The test file source code to tokenize
 * @returns Lexer result with tokens and any lexing errors
 */
export function tokenizeTest(
  source: string,
): ReturnType<typeof TestLexer.tokenize> {
  return lexWithoutRefused(source, (text) => lexOnce(text, TestLexer));
}
