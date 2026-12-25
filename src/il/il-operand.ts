// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The syntax of IL operands and arguments, read with the ST parser before they
 * are written into ST, so that an error is told in terms of the IL line.
 */

import type { IToken } from "chevrotain";
import { takeGlobalScopeDots } from "../frontend/global-scope-operator.js";
import { keywordsAsNames } from "../frontend/keyword-names.js";
import * as tokens from "../frontend/lexer.js";
import { getParser, nestedTooDeeply } from "../frontend/parser.js";

/** How an operand is used: read, written to, or called. */
export type OperandUse = "value" | "target" | "instance";

export interface OperandError {
  message: string;
  /** Offset in the operand. */
  offset: number;
}

const VALUE_PREFIX = "x := ";

const AFTER: Record<OperandUse, string> = {
  value: ";",
  target: " := 0;",
  instance: "();",
};

/** Digits, `TRUE` and `FALSE`: right wherever a value is. */
export function isPlainLiteral(text: string): boolean {
  return /^(?:\d{1,4}|TRUE|FALSE)$/i.test(text);
}

/** What keeps `text` from being one ST operand of `operator`; undefined for nothing. */
export function operandError(
  text: string,
  operator: string,
  use: OperandUse,
): OperandError | undefined {
  const error = syntaxError(text, operator, use);
  if (error === undefined || use === "value") return error;
  // `ST 4`, `ST a + b`: one operand, but none that can be written to
  return (
    syntaxError(text, operator, "value") ?? {
      message: `${operator} needs a ${use === "target" ? "variable" : "function block instance"}, not ${text}`,
      offset: 0,
    }
  );
}

function syntaxError(
  text: string,
  operator: string,
  use: OperandUse,
): OperandError | undefined {
  if (use === "value" && isPlainLiteral(text)) return undefined;
  const prefix = use === "value" ? VALUE_PREFIX : "";
  const end = prefix.length + text.length;
  const lexed = tokens.tokenize(`${prefix}${text}\n${AFTER[use]}`);
  const refused = lexed.errors[0];
  if (refused !== undefined) {
    const offset = Math.min(refused.offset - prefix.length, text.length);
    return {
      message: /^unexpected character/i.test(refused.message)
        ? unexpected(text.slice(offset, offset + 1), operator)
        : refused.message,
      offset,
    };
  }
  const input = takeGlobalScopeDots(keywordsAsNames(lexed.tokens)).tokens;
  const wrong = misplaced(input, prefix.length, end) ?? parseError(input);
  if (wrong === undefined) return undefined;
  if (wrong === "nested") {
    return {
      message: `The operand of ${operator} is nested too deeply`,
      offset: 0,
    };
  }
  const { startOffset, image } = wrong;
  if (startOffset >= end || Number.isNaN(startOffset)) {
    return {
      message: `The operand of ${operator} is incomplete: ${text}`,
      offset: 0,
    };
  }
  const offset = Math.max(startOffset - prefix.length, 0);
  return {
    message: unexpected(text.slice(offset, offset + image.length), operator),
    offset,
  };
}

function unexpected(found: string, operator: string): string {
  return (
    `Unexpected '${found}' in the operand of ${operator}: ` +
    `an IL instruction has one operand and a line of its own`
  );
}

/** A token of the operand that would end or change the statement around it. */
function misplaced(
  input: readonly IToken[],
  start: number,
  end: number,
): IToken | undefined {
  let depth = 0;
  for (const token of input) {
    if (token.startOffset < start || token.startOffset >= end) continue;
    const type = token.tokenType;
    if (type === tokens.LParen || type === tokens.LBracket) depth++;
    else if (type === tokens.RParen || type === tokens.RBracket) depth--;
    else if (
      type === tokens.Semicolon ||
      (depth === 0 && (type === tokens.Colon || type === tokens.Assign))
    ) {
      return token;
    }
  }
  return undefined;
}

/** The token at which `input` stops being a statement. */
function parseError(input: IToken[]): IToken | "nested" | undefined {
  const parser = getParser();
  parser.input = input;
  parser.repeatedSemicolons = false;
  parser.caseElseAnywhere = false;
  parser.forAnyVariable = false;
  parser.labelsAfterElse.clear();
  parser.refusals = [];
  try {
    parser.statement();
  } catch (e) {
    if (!nestedTooDeeply(e)) throw e;
    return "nested";
  }
  return parser.errors[0]?.token;
}
