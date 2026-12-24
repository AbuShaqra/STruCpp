// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The value of a `-D NAME=VALUE` option as an ST integer literal. */
import {
  exactIntegerLiteralValue,
  exactIntegerValue,
  integerTypeRange,
  IEC_INTEGER_MAX,
  IEC_INTEGER_MIN,
} from "../literal-utils.js";
import { createDefaultSourceSpan } from "../frontend/ast.js";

/** An integer literal of the standard: `[type#][sign]digits` or `[type#]base#digits`, single `_` between digits. */
const INTEGER_LITERAL =
  /^(?:([SDL]?INT|U[SDL]?INT)#)?([+-]?\d+(?:_\d+)*|2#[01]+(?:_[01]+)*|8#[0-7]+(?:_[0-7]+)*|16#[0-9A-F]+(?:_[0-9A-F]+)*)$/i;

/**
 * The integer `text` is as a whole; undefined for a text that is no integer
 * literal, and a `problem` for one whose value no constant can have.
 */
export function defineValue(
  text: string,
): { value: number } | { problem: string } | undefined {
  const match = INTEGER_LITERAL.exec(text.trim());
  if (match === null) return undefined;
  const type = match[1];
  const value =
    type === undefined
      ? exactIntegerLiteralValue(match[2]!)
      : exactIntegerValue({
          kind: "LiteralExpression",
          sourceSpan: createDefaultSourceSpan(),
          literalType: "INT",
          value: 0,
          rawValue: match[0],
        });
  if (value === undefined) return undefined;
  const range =
    type === undefined
      ? { min: IEC_INTEGER_MIN, max: IEC_INTEGER_MAX }
      : integerTypeRange(type)!;
  if (value < range.min || value > range.max) {
    return {
      problem: `is outside the range of ${type?.toUpperCase() ?? "LINT and ULINT"}`,
    };
  }
  const held = Number(value);
  return Number.isSafeInteger(held)
    ? { value: held }
    : {
        problem: `is past ${Number.MAX_SAFE_INTEGER} (2^53 - 1), which a constant cannot hold exactly`,
      };
}
