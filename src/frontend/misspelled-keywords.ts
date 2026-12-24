// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/** The keyword meant by a word of another language that a syntax error stands at. */

import type { IToken } from "chevrotain";
import { KEYWORD_SPECS } from "../dialect/keywords.js";

/** `ENDIF` to `END_IF`, for every END keyword, and the other spellings of ELSIF. */
const MEANT: ReadonlyMap<string, string> = new Map([
  ...KEYWORD_SPECS.filter(({ name }) => name.startsWith("END_")).map(
    ({ name }): [string, string] => [name.replaceAll("_", ""), name],
  ),
  ["ELSEIF", "ELSIF"],
  ["ELIF", "ELSIF"],
  ["ELSE_IF", "ELSIF"],
]);

/** `Did you mean END_IF?` for `ENDIF` and for `END IF`, whose second word is `next`. */
export function misspelledKeyword(
  word: Partial<IToken> | undefined,
  next?: IToken,
): string | undefined {
  if (word?.image === undefined || word.tokenType?.name !== "Identifier") {
    return undefined;
  }
  const upper = word.image.toUpperCase();
  const meant =
    upper === "END" && next !== undefined
      ? MEANT.get(`END${next.image.toUpperCase().replaceAll("_", "")}`)
      : MEANT.get(upper);
  return meant === undefined ? undefined : `Did you mean ${meant}?`;
}
