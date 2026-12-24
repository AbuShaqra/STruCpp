// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The stretches of ST source that hold no code: comments, pragmas and string
 * literals. Every pass that scans source text finds them here, so a quote or a
 * comment mark inside one of them means the same to all.
 */

import { blockCommentEnd } from "./block-comments.js";

export type StretchKind =
  | "block comment"
  | "line comment"
  | "pragma"
  | "external"
  | "literal";

/** A stretch without code, from where it was asked for to `end` (exclusive). */
export interface Stretch {
  kind: StretchKind;
  end: number;
  /** False when its closing mark is missing: it then runs to the end of the text. */
  closed: boolean;
}

/** `{external`, the word ending there. */
const EXTERNAL_TAG = /\{\s*external(?!\w)/iy;

/** The offset after `{external` at `text[at]`, or undefined. */
export function externalTagEnd(text: string, at: number): number | undefined {
  EXTERNAL_TAG.lastIndex = at;
  return EXTERNAL_TAG.test(text) ? EXTERNAL_TAG.lastIndex : undefined;
}

/** The offset of the line end at or after `at`: a LF, a CR LF or a lone CR. */
export function lineEnd(text: string, at: number): number {
  let end = at;
  while (end < text.length && text[end] !== "\n" && text[end] !== "\r") end++;
  return end;
}

/** `text` with each lone CR as LF: the same offsets, and lines that end at LF only. */
export function loneCrAsLf(text: string): string {
  return text.replace(/\r(?!\n)/g, "\n");
}

/** A C++ number, its digit separators included (`1'000`), and a C++ name. */
const CPP_WORD = /\.?[0-9](?:'\w|[eEpP][+-]|[\w.])*|[A-Za-z_]\w*/y;

const RAW_STRING_PREFIX = /^(?:u8|[uUL])?R$/;

/** The opening of a C++ raw string after its prefix: `"delimiter(`. */
const RAW_STRING_OPEN = /"([^\s()\\]{0,16})\(/y;

/** The offset after the `}` that closes the C++ code from `at` on, or -1. */
function cppCodeEnd(text: string, at: number): number {
  let depth = 1;
  let i = at;
  while (i < text.length) {
    const c = text[i]!;
    CPP_WORD.lastIndex = i;
    const word = /[\w.]/.test(c) ? CPP_WORD.exec(text)?.[0] : undefined;
    if (word !== undefined) {
      i += word.length;
      RAW_STRING_OPEN.lastIndex = i;
      const raw = RAW_STRING_PREFIX.test(word)
        ? RAW_STRING_OPEN.exec(text)
        : null;
      if (raw === null) continue;
      const close = `)${raw[1]}"`;
      const end = text.indexOf(close, i + raw[0].length);
      if (end < 0) return -1;
      i = end + close.length;
    } else if (c === '"' || c === "'") {
      i++;
      while (i < text.length && text[i] !== c) i += text[i] === "\\" ? 2 : 1;
      i++;
    } else if (text.startsWith("//", i)) {
      i = lineEnd(text, i);
    } else if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return -1;
      i = end + 2;
    } else {
      i++;
      if (c === "{") depth++;
      else if (c === "}" && --depth === 0) return i;
    }
  }
  return -1;
}

const stretch = (kind: StretchKind, end: number, text: string): Stretch =>
  end < 0
    ? { kind, end: text.length, closed: false }
    : { kind, end, closed: true };

/**
 * The stretch that starts at `text[at]`, or undefined for code. A `{` that no
 * `}` closes starts none, as in the lexer.
 */
export function stretchAt(text: string, at: number): Stretch | undefined {
  const c = text[at];
  if (c === "(" || c === "/") {
    const end = blockCommentEnd(text, at);
    if (end !== undefined) return stretch("block comment", end, text);
    return text.startsWith("//", at)
      ? stretch("line comment", lineEnd(text, at), text)
      : undefined;
  }
  if (c === "{") {
    const code = externalTagEnd(text, at);
    if (code !== undefined) {
      return stretch("external", cppCodeEnd(text, code), text);
    }
    const close = text.indexOf("}", at + 1);
    return close < 0 ? undefined : stretch("pragma", close + 1, text);
  }
  if (c === "'" || c === '"') {
    let i = at + 1;
    while (i < text.length) {
      if (text[i] === c) return stretch("literal", i + 1, text);
      // `$` escapes the character after it
      i += text[i] === "$" ? 2 : 1;
    }
    return stretch("literal", -1, text);
  }
  return undefined;
}

/** `text` without the stretches `drop` names, each as what `drop` gives for it. */
export function replaceStretches(
  text: string,
  drop: (kind: StretchKind, written: string) => string | undefined,
): string {
  let out = "";
  let from = 0;
  for (let i = 0; i < text.length; ) {
    const found = stretchAt(text, i);
    if (found === undefined) {
      i++;
      continue;
    }
    const instead = drop(found.kind, text.slice(i, found.end));
    if (instead !== undefined) {
      out += text.slice(from, i) + instead;
      from = found.end;
    }
    i = found.end;
  }
  return out + text.slice(from);
}

/** `text` with everything but its line ends as spaces. */
export function blanked(text: string): string {
  return text.replace(/[^\r\n]/g, " ");
}
