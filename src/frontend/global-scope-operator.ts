// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Feature global_scope_operator: a leading dot, `.x` or `.GVL.x`, names a
 * global variable even where a local one hides it. The dot is taken out of
 * the token stream and set on the variable built from the name after it.
 */

import { tokenMatcher, type IToken, type TokenType } from "chevrotain";
import type {
  CompilationUnit,
  FunctionCallExpression,
  VariableExpression,
} from "./ast.js";
import type { TestFile } from "../testing/test-model.js";
import * as tokens from "./lexer.js";
import type { CompileError, SourceSpan } from "../types.js";

/** The tokens without their leading dots, and each dot by where the name after it starts. */
export interface GlobalScopeTokens {
  tokens: IToken[];
  dots: Map<string, IToken>;
}

const at = (line: number | undefined, column: number | undefined): string =>
  `${line ?? 0}:${column ?? 0}`;

const NAMES: readonly TokenType[] = [
  tokens.Identifier,
  ...tokens.CONTEXTUAL_KEYWORDS.filter((t) => !tokens.OPERATOR_KEYWORDS.has(t)),
];

const isOne = (
  token: IToken | undefined,
  types: readonly TokenType[],
): boolean =>
  token !== undefined && types.some((type) => tokenMatcher(token, type));

const isWord = (token: IToken | undefined, word: string): boolean =>
  token?.image.toUpperCase() === word;

/** A name at `input[i]`, also a keyword that may be one: any after a dot (`s.Mod`). */
function isName(input: readonly IToken[], i: number): boolean {
  const token = input[i];
  if (isOne(token, [tokens.AND_THEN, tokens.OR_ELSE])) {
    return isOne(input[i - 1], [tokens.Dot]);
  }
  return (
    isOne(token, NAMES) ||
    (isOne(input[i - 1], [tokens.Dot]) &&
      isOne(token, tokens.CONTEXTUAL_KEYWORDS))
  );
}

/** Tokens besides names a member access `.x` may follow. */
const OPERAND_ENDS: readonly TokenType[] = [
  tokens.RBracket,
  tokens.RParen,
  tokens.Caret,
  tokens.THIS,
  tokens.SUPER,
  tokens.IntegerLiteral,
];

const HEADERS: readonly TokenType[] = [
  tokens.PROGRAM,
  tokens.FUNCTION,
  tokens.FUNCTION_BLOCK,
  tokens.METHOD,
  tokens.ACTION,
  tokens.PROPERTY,
];

/** Words before the name of a header. */
const MODIFIERS = new Set([
  "PUBLIC",
  "PRIVATE",
  "PROTECTED",
  "INTERNAL",
  "ABSTRACT",
  "FINAL",
  "OVERRIDE",
]);

/** The index after the name, plain or qualified, at `input[i]`. */
function afterName(input: readonly IToken[], i: number): number {
  let next = i + 1;
  while (
    isOne(input[next], [tokens.Dot]) &&
    input[next]?.startLine === input[next - 1]?.endLine
  ) {
    next += 2;
  }
  return next;
}

/** The index after the bracket that closes the one at `input[i]`. */
function afterBrackets(input: readonly IToken[], i: number): number {
  let depth = 0;
  for (let k = i; k < input.length; k++) {
    if (isOne(input[k], [tokens.LParen, tokens.LBracket])) depth++;
    if (isOne(input[k], [tokens.RParen, tokens.RBracket]) && --depth === 0) {
      return k + 1;
    }
  }
  return input.length;
}

/** The index after the type at `input[i]`. */
function afterType(input: readonly IToken[], i: number): number {
  let at = i;
  for (;;) {
    if (isWord(input[at], "ARRAY")) {
      at = afterBrackets(input, at + 1) + 1;
    } else if (isOne(input[at], [tokens.REF_TO, tokens.REFERENCE_TO])) {
      at++;
    } else if (
      (isWord(input[at], "POINTER") || isWord(input[at], "REFERENCE")) &&
      isWord(input[at + 1], "TO")
    ) {
      at += 2;
    } else {
      break;
    }
  }
  at = afterName(input, at);
  return isOne(input[at], [tokens.LParen, tokens.LBracket])
    ? afterBrackets(input, at)
    : at;
}

/** The index after the header whose keyword is `input[i]`, `METHOD M : BOOL`. */
function afterHeaderAt(input: readonly IToken[], i: number): number {
  let at = i + 1;
  while (MODIFIERS.has(input[at]?.image.toUpperCase() ?? "")) at++;
  at = afterName(input, at);
  if (isOne(input[at], [tokens.Colon])) at = afterType(input, at + 1);
  while (isOne(input[at], [tokens.EXTENDS, tokens.IMPLEMENTS, tokens.Comma])) {
    at = afterName(input, at + 1);
  }
  return at;
}

/** Whether `input[end]` is the first token after a header. */
function endsHeader(input: readonly IToken[], end: number): boolean {
  let i = end - 1;
  while (i >= 0 && !isOne(input[i], HEADERS)) {
    if (isOne(input[i], [tokens.Semicolon, tokens.Assign])) return false;
    i--;
  }
  return i >= 0 && afterHeaderAt(input, i) === end;
}

/**
 * Whether the token before `input[dot]` ends a header without declarations,
 * `METHOD M : BOOL` or an accessor's `GET`, whose first statement starts
 * with the dot.
 */
function afterHeader(input: readonly IToken[], dot: number): boolean {
  const last = input[dot - 1];
  if (last === undefined || last.endLine === input[dot]?.startLine) {
    return false;
  }
  if (endsHeader(input, dot)) return true;
  if (!isWord(last, "GET") && !isWord(last, "SET")) return false;
  let before = dot - 2;
  if (isWord(input[before], "END_GET") || isWord(input[before], "END_SET")) {
    return true;
  }
  if (isOne(input[before], [tokens.Semicolon])) before--;
  return endsHeader(input, before + 1);
}

/** Whether `input[dot]` precedes the name of a string length, `STRING(.K)`, which is a constant only. */
function beforeStringLength(input: readonly IToken[], dot: number): boolean {
  const type = input[dot - 2];
  return (
    (isWord(type, "STRING") || isWord(type, "WSTRING")) &&
    isOne(input[dot - 1], [tokens.LParen, tokens.LBracket]) &&
    isOne(input[dot + 2], [tokens.RParen, tokens.RBracket])
  );
}

/** Take each dot that starts an operand out of `input`. */
export function takeGlobalScopeDots(
  input: readonly IToken[],
): GlobalScopeTokens {
  const out: IToken[] = [];
  const dots = new Map<string, IToken>();
  const lengths = new Map<IToken, IToken>();
  input.forEach((token, i) => {
    const before = input[i - 1];
    const next = input[i + 1];
    if (
      next !== undefined &&
      tokenMatcher(token, tokens.Dot) &&
      isOne(next, NAMES) &&
      !isOne(next, [tokens.AND_THEN, tokens.OR_ELSE]) &&
      ((!isName(input, i - 1) && !isOne(before, OPERAND_ENDS)) ||
        afterHeader(input, i))
    ) {
      if (beforeStringLength(input, i)) {
        // The length keeps the dot in its name: `.K` (array-bounds.ts)
        lengths.set(next, { ...next, image: `.${next.image}` });
      } else {
        dots.set(at(next.startLine, next.startColumn), token);
      }
    } else {
      out.push(lengths.get(token) ?? token);
    }
  });
  return { tokens: out, dots };
}

function spanOf(token: IToken, file: string): SourceSpan {
  const line = token.startLine ?? 0;
  const column = token.startColumn ?? 0;
  return {
    file,
    startLine: line,
    endLine: line,
    startCol: column,
    endCol: column,
  };
}

/**
 * Set `globalDot` on the variables and calls `dots` precede. Returns an error
 * for each dot before a name that is neither (`VAR .x : INT;`).
 */
export function markGlobalScopeDots(
  ast: CompilationUnit | TestFile,
  dots: ReadonlyMap<string, IToken>,
  file: string,
): CompileError[] {
  if (dots.size === 0) return [];
  const used = new Set<string>();
  const seen = new Set<object>();
  const mark = (node: unknown): void => {
    if (typeof node !== "object" || node === null || seen.has(node)) return;
    seen.add(node);
    const part = node as Partial<VariableExpression | FunctionCallExpression>;
    if (
      (part.kind === "VariableExpression" ||
        part.kind === "FunctionCallExpression") &&
      part.sourceSpan !== undefined
    ) {
      const key = at(part.sourceSpan.startLine, part.sourceSpan.startCol);
      const dot = dots.get(key);
      if (dot !== undefined) {
        part.globalDot = spanOf(dot, file);
        used.add(key);
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key !== "sourceSpan" && key !== "globalDot") mark(value);
    }
  };
  mark(ast);
  return [...dots]
    .filter(([key]) => !used.has(key))
    .map(([, dot]) => ({
      message:
        "Unexpected `.`: a leading dot names a global variable in an expression or a statement",
      line: dot.startLine ?? 0,
      column: dot.startColumn ?? 0,
      severity: "error" as const,
      file,
    }));
}
