// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Convert the errors from `parse()` / `parseTestSource()` — Chevrotain
 * lexer errors and parser recognition exceptions, mixed — into
 * `CompileError`s with real 1-based positions.
 *
 * Every entry path (compile, analyze, the public `parse()`, library
 * compilation via compile, and the test-file parser) goes through
 * {@link toCompileErrors}, so a position bug is fixed once.
 */

import type { IToken } from "chevrotain";
import type { CompileError } from "../types.js";
import { suggestionForParseError } from "./parser-error-message-provider.js";
import {
  FEATURES,
  featureRefusalMessage,
  hasFeature,
  profilesWithFeature,
  type ResolvedDialect,
} from "../dialect.js";
import {
  isConditionalPragma,
  isOpenEnded,
  multilineLiterals,
  pragmaSourceText,
  shortPragmaText,
} from "./lexer.js";

/** The fields of a Chevrotain lexer error or recognition exception we read. */
interface RawFrontendError {
  message?: unknown;
  /** Lexer error: the offset it starts at. */
  offset?: unknown;
  /** Lexer error: the number of code units it covers. */
  length?: unknown;
  /** Lexer error: 1-based line. */
  line?: unknown;
  /** Lexer error: 1-based column. */
  column?: unknown;
  /** Recognition exception: the offending token (EOF has NaN positions). */
  token?: Partial<IToken>;
  /** Recognition exception: the last token consumed before the failure. */
  previousToken?: Partial<IToken>;
  /** Recognition exception: set by the parser where a dialect feature accepts the form. */
  suggestion?: unknown;
  /** Recognition exception: rule stack at the failure point. */
  context?: { ruleStack?: unknown };
}

/** A positive finite number, or undefined. */
function pos(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

/**
 * Line and column of one error. Lexer errors carry `line`/`column`; parser
 * errors carry a token. A token at EOF has no position, so the error is
 * placed just after the last consumed token, or at 1:1 for an empty input.
 */
function positionOf(err: RawFrontendError): { line: number; column: number } {
  const lexLine = pos(err.line);
  if (lexLine !== undefined) {
    return { line: lexLine, column: pos(err.column) ?? 1 };
  }
  const tokLine = pos(err.token?.startLine);
  if (tokLine !== undefined) {
    return { line: tokLine, column: pos(err.token?.startColumn) ?? 1 };
  }
  const prevLine = pos(err.previousToken?.endLine);
  if (prevLine !== undefined) {
    const endCol = pos(err.previousToken?.endColumn);
    return { line: prevLine, column: endCol !== undefined ? endCol + 1 : 1 };
  }
  return { line: 1, column: 1 };
}

/**
 * `errors` without the parse errors at a token that has one already: each rule
 * around the one that failed reports the token it stopped at once more.
 */
function firstAtEachToken(errors: ReadonlyArray<unknown>): unknown[] {
  const seen = new Set<number>();
  return errors.filter((raw) => {
    const token = (raw as RawFrontendError | null)?.token;
    if (token === undefined) return true;
    // The end of the source has no offset
    const at = Number.isFinite(token.startOffset) ? token.startOffset! : -1;
    if (seen.has(at)) return false;
    seen.add(at);
    return true;
  });
}

/** Where `text`, which starts at `line` and `column`, ends: the column after it. */
export function endOfText(
  text: string,
  line: number,
  column: number,
): { line: number; column: number } {
  const lines = text.split(/\r\n|\r|\n/);
  const last = lines[lines.length - 1]!.length;
  return lines.length === 1
    ? { line, column: column + last }
    : { line: line + lines.length - 1, column: last + 1 };
}

/**
 * Convert frontend errors to `CompileError`s.
 *
 * @param errors - Errors returned by `parse()` or `parseTestSource()`
 * @param file - Source file name to attach, when known
 * @param source - The text the errors are in, read for the end of an error
 *   over several lines
 * @returns The errors in order, of those at one token the first
 */
export function toCompileErrors(
  errors: ReadonlyArray<unknown>,
  file?: string,
  source?: string,
): CompileError[] {
  return firstAtEachToken(errors).map((raw) => {
    const err: RawFrontendError =
      typeof raw === "object" && raw !== null ? (raw as RawFrontendError) : {};
    const { line, column } = positionOf(err);
    const entry: CompileError = {
      message:
        typeof err.message === "string" && err.message.length > 0
          ? err.message
          : "Parse error",
      line,
      column,
      severity: "error",
    };
    if (file !== undefined) entry.file = file;
    // A lexer error over more than one code unit (a refused cluster) ends after it.
    if (typeof err.length === "number" && err.length > 1) {
      const covered =
        source !== undefined && typeof err.offset === "number"
          ? source.slice(err.offset, err.offset + err.length)
          : "";
      const end = endOfText(covered, line, column);
      if (end.line > line) entry.endLine = end.line;
      entry.endColumn = end.line > line ? end.column : column + err.length;
    }
    if (err.token !== undefined) {
      const stack = Array.isArray(err.context?.ruleStack)
        ? (err.context.ruleStack as unknown[])
        : [];
      const rule = stack[stack.length - 1];
      const suggestion =
        typeof err.suggestion === "string"
          ? err.suggestion
          : suggestionForParseError(
              typeof rule === "string" ? rule : "",
              err.token as IToken,
              err.previousToken,
            );
      if (suggestion !== undefined) entry.suggestion = suggestion;
    } else if (typeof err.suggestion === "string") {
      entry.suggestion = err.suggestion;
    }
    return entry;
  });
}

/**
 * The literals over a line end among `tokens`, refused without the feature
 * multiline_strings. From an open quote or comment on, which `parseErrors`
 * report, the literals pair wrongly and are left out.
 */
export function multilineLiteralErrors(
  tokens: readonly IToken[],
  parseErrors: readonly CompileError[],
  dialect: ResolvedDialect,
  file?: string,
): CompileError[] {
  const feature = FEATURES.multiline_strings;
  if (hasFeature(dialect.features, feature)) return [];
  const open = parseErrors.filter((e) => isOpenEnded(e.message));
  const message = `${featureRefusalMessage(
    feature,
    "A string literal over a line end",
    profilesWithFeature(dialect, feature),
  )}; write $N for a line end inside a literal`;
  return multilineLiterals(tokens)
    .map((t) => ({
      message,
      line: t.startLine ?? 0,
      column: t.startColumn ?? 0,
      severity: "error" as const,
      ...(file !== undefined ? { file } : {}),
    }))
    .filter(
      (e) =>
        !open.some(
          (o) => o.line < e.line || (o.line === e.line && o.column <= e.column),
        ),
    );
}

/**
 * One "pragma ignored" warning per skipped pragma, at its position, quoting
 * its (shortened) text. Pragma contents are implementer-specific
 * (IEC 61131-3 Ed.3, 6.2) and this compiler interprets none of them.
 *
 * @param pragmas - Pragma tokens from `parse()` / `parseTestSource()`
 * @param source - The source the pragmas were lexed from
 * @param file - Source file name to attach, when known
 * @returns One warning per pragma that is not a conditional one, in order
 */
export function pragmaWarnings(
  pragmas: ReadonlyArray<IToken>,
  source: string,
  file?: string,
  recognized?: (text: string) => boolean,
): CompileError[] {
  const out: CompileError[] = [];
  for (const tok of pragmas) {
    const text = pragmaSourceText(tok, source);
    // Conditional pragmas are already lexer errors.
    if (isConditionalPragma(text)) continue;
    if (recognized?.(text) === true) continue;
    const entry: CompileError = {
      message: `Pragma ignored: ${shortPragmaText(text)}`,
      line: tok.startLine ?? 1,
      column: tok.startColumn ?? 1,
      severity: "warning",
    };
    if (tok.endLine !== undefined) entry.endLine = tok.endLine;
    if (tok.endColumn !== undefined) entry.endColumn = tok.endColumn + 1;
    if (file !== undefined) entry.file = file;
    out.push(entry);
  }
  return out;
}
