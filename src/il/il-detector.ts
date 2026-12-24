// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ IL Detector
 *
 * Identifies POU regions in a source file and determines whether each
 * POU's body uses Instruction List (IL) or Structured Text (ST).
 */

import type { POURegion } from "./il-types.js";
import { IL_OPERATORS } from "./il-types.js";
import type { CustomPatternMatcherFunc, TokenType } from "chevrotain";
import { blockCommentEnd } from "../frontend/block-comments.js";
import { ExternalPragma, Pragma } from "../frontend/lexer.js";
import { loneCrAsLf } from "../frontend/source-scanner.js";

export interface ExtractPOURegionsResult {
  regions: POURegion[];
}

/** A pragma `{ ... }` of the source, as offsets; `end` is not part of it. */
export interface PragmaRange {
  start: number;
  end: number;
  /** `{external ...}`: C++ code. */
  external: boolean;
}

/**
 * Replace every comment (block comments and // ... to end of line), pragma
 * and string literal ('...' and "...") in the source with same-length spaces.
 * This preserves offsets and line numbers so subsequent regex scans
 * report correct positions while no longer false-matching POU keywords
 * inside them. Line ends are kept, a lone CR as LF.
 */
export function maskCommentsAndStrings(source: string): string {
  return mask(source, true);
}

/** Replace every comment and pragma with same-length spaces; strings stay. */
export function maskComments(source: string): string {
  return mask(source, false);
}

/** The pragmas of `source`, in order. */
export function pragmasOf(source: string): PragmaRange[] {
  const pragmas: PragmaRange[] = [];
  mask(source, false, pragmas);
  return pragmas;
}

/** The length of the token `type`, which has a matcher of its own, at `offset`; 0 for none. */
function matchLength(type: TokenType, text: string, offset: number): number {
  const match = type.PATTERN as CustomPatternMatcherFunc;
  return match(text, offset, [], {})?.[0].length ?? 0;
}

function mask(
  source: string,
  strings: boolean,
  pragmas: PragmaRange[] = [],
): string {
  const text = loneCrAsLf(source);
  const out: string[] = new Array<string>(text.length);
  let i = 0;
  const blankTo = (stop: number): void => {
    for (; i < stop; i++) out[i] = text[i] === "\n" ? "\n" : " ";
  };
  while (i < text.length) {
    const c = text[i]!;
    const commentEnd = blockCommentEnd(text, i);
    if (commentEnd !== undefined) {
      blankTo(commentEnd < 0 ? text.length : commentEnd);
      continue;
    }
    if (c === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i);
      blankTo(nl < 0 ? text.length : nl);
      continue;
    }
    if (c === "{") {
      const code = matchLength(ExternalPragma, text, i);
      const length = code > 0 ? code : matchLength(Pragma, text, i);
      if (length > 0) {
        pragmas.push({ start: i, end: i + length, external: code > 0 });
        blankTo(i + length);
        continue;
      }
    }
    // String literal (single quotes — IEC) or double quotes — accept both.
    if (c === "'" || c === '"') {
      const start = i++;
      while (i < text.length) {
        const ch = text[i]!;
        // `$` escapes the character after it
        i += ch === "$" && i + 1 < text.length ? 2 : 1;
        if (ch === c) break;
      }
      for (let k = start; k < i; k++) {
        out[k] = strings && text[k] !== "\n" ? " " : text[k]!;
      }
      continue;
    }
    out[i] = c;
    i++;
  }
  return out.join("");
}

/**
 * POU opening keywords and their matching closing keywords.
 */
const POU_PAIRS: Array<{ open: RegExp; close: RegExp }> = [
  {
    open: /\bFUNCTION_BLOCK\b/i,
    close: /\bEND_FUNCTION_BLOCK\b/i,
  },
  {
    open: /\bFUNCTION\b/i,
    close: /\bEND_FUNCTION\b/i,
  },
  {
    open: /\bPROGRAM\b/i,
    close: /\bEND_PROGRAM\b/i,
  },
];

/**
 * The first token of an IL instruction line: an optional label ("name:") and
 * an IL operator keyword.
 */
const IL_LINE_PATTERN = new RegExp(
  `^\\s*(?:\\w+\\s*:\\s*)?(?:${[...IL_OPERATORS].join("|").replace("?", "\\?")})(?:\\s|\\(|$)`,
  "i",
);

/** Matches a label-only line: "name:" with nothing after it. */
const LABEL_ONLY_PATTERN = /^\s*\w+\s*:\s*$/;

/** Matches a closing paren line. */
const CLOSE_PAREN_PATTERN = /^\s*\)\s*$/;

/** The offset of the `)` that closes the `(` at `open`, strings skipped; -1 without one. */
export function closingParen(text: string, open: number): number {
  let depth = 0;
  let quote: string | undefined;
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (quote !== undefined) {
      // `$` escapes the character after it
      if (c === "$") i++;
      else if (c === quote) quote = undefined;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

/**
 * Whether `text`, which starts at a line matching the IL pattern, is an ST
 * statement on an instance or variable named like the operator: `r(` ... `);`
 * over any number of lines, or `s` followed by `:=` or an access.
 */
function startsStatement(text: string): boolean {
  const head = /^\s*(?:\w+\s*:(?!=)\s*)?\w+\??/.exec(text)?.[0].length ?? 0;
  const next = head + text.slice(head).search(/\S/);
  if (next < head) return false;
  if (text[next] === "(") {
    const close = closingParen(text, next);
    return close >= 0 && /^\s*;/.test(text.slice(close + 1));
  }
  return /^(?::=|\?=|REF=|\.|\[|\^|;)/i.test(text.slice(next));
}

/**
 * Detect whether a POU body contains IL or ST.
 *
 * Heuristic: examine the first non-blank, non-comment line of the body.
 * - If it matches an IL operator pattern (with no semicolons), it's IL.
 * - Otherwise it's ST.
 */
export function isILBody(bodyText: string): boolean {
  const body = maskCommentsAndStrings(bodyText);
  let sawLabelOnly = false;
  let offset = 0;

  for (const rawLine of body.split("\n")) {
    const lineStart = offset;
    offset += rawLine.length + 1;
    const line = rawLine.trim();
    if (line.length === 0) continue;

    // `:=` before any opening paren is an assignment (ST); after it, a named
    // parameter of a call, which IL has too (`CAL fb(IN := TRUE)`).
    const colEqIdx = line.indexOf(":=");
    if (/^[^(]*\?=/.test(line)) return false;
    const parenIdx = line.indexOf("(");
    if (colEqIdx >= 0 && (parenIdx < 0 || colEqIdx < parenIdx)) return false;

    // ST statements end with semicolons; IL has none.
    if (line.endsWith(";")) return false;

    // A label-only line is IL or ST: `start:` may introduce an ST statement
    // as well as an IL instruction, so decide on the following line.
    if (LABEL_ONLY_PATTERN.test(line)) {
      sawLabelOnly = true;
      continue;
    }

    if (IL_LINE_PATTERN.test(line)) {
      return !startsStatement(body.slice(lineStart));
    }
    return CLOSE_PAREN_PATTERN.test(line);
  }

  // A label-only body is IL (its label has no ST statement to introduce);
  // an empty one is treated as ST.
  return sawLabelOnly;
}

/** The parts of a POU with a body of their own, and the header before it. */
const INNER_BODIES: ReadonlyArray<{ keyword: string; header: RegExp }> = [
  {
    keyword: "METHOD",
    header:
      /^METHOD\s+(?:(?:ABSTRACT|FINAL|OVERRIDE|PUBLIC|PRIVATE|PROTECTED|INTERNAL)\s+)*\w+(?:[^\S\n]*:[^\n;]*;?)?/i,
  },
  { keyword: "ACTION", header: /^ACTION\s+\w+(?:\s*:)?/i },
  { keyword: "GET", header: /^GET/i },
  { keyword: "SET", header: /^SET/i },
];

/** An IL body in a METHOD, an ACTION or an accessor of a PROPERTY, as offsets. */
export interface InnerILBody {
  keyword: string;
  start: number;
  end: number;
}

/** The IL bodies of METHODs, ACTIONs and accessors, in order. */
export function innerILBodies(source: string): InnerILBody[] {
  if (!/\bEND_(?:METHOD|ACTION|GET|SET)\b/i.test(source)) return [];
  const masked = maskCommentsAndStrings(source);
  const found: InnerILBody[] = [];
  for (const { keyword, header } of INNER_BODIES) {
    const openings = new RegExp(`\\b(END_)?${keyword}\\b`, "gi");
    let open: number | undefined;
    for (const match of masked.matchAll(openings)) {
      if (match[1] === undefined) {
        open = match.index;
        continue;
      }
      if (open === undefined) continue;
      const text = masked.slice(open, match.index);
      const variables = text.toUpperCase().lastIndexOf("END_VAR");
      const at =
        variables >= 0
          ? variables + "END_VAR".length
          : (header.exec(text)?.[0].length ?? text.length);
      const body = text.slice(at);
      if (
        isILBody(body) &&
        body.split("\n").some((line) => IL_LINE_PATTERN.test(line))
      ) {
        const start = open + at + body.search(/\S/);
        found.push({ keyword, start, end: match.index });
      }
      open = undefined;
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** The 1-based line of an offset in `source`. */
function lineCounter(source: string): (offset: number) => number {
  const breaks: number[] = [];
  for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) {
    breaks.push(i);
  }
  return (offset) => {
    let low = 0;
    let high = breaks.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (breaks[middle]! < offset) low = middle + 1;
      else high = middle;
    }
    return low + 1;
  };
}

const NAME = "[A-Z_]\\w*(?:\\s*\\.\\s*[A-Z_]\\w*)*";

/** A POU's header without its variables: keyword, name, result type, bases. */
const POU_HEADER = new RegExp(
  "^(?:FUNCTION_BLOCK|FUNCTION|PROGRAM)\\s+" +
    "(?:(?:ABSTRACT|FINAL|PUBLIC|PRIVATE|PROTECTED|INTERNAL)\\s+)*" +
    NAME +
    "(?:\\s*:\\s*(?:(?:REF_TO|(?:POINTER|REFERENCE)\\s+TO|ARRAY\\s*\\[[^\\]]*\\]\\s*OF)\\s+)*" +
    `${NAME}(?:\\s*\\[[^\\]]*\\]|[^\\S\\n]*\\([^)]*\\))?)?` +
    `(?:\\s+EXTENDS\\s+${NAME})?` +
    `(?:\\s+IMPLEMENTS\\s+${NAME}(?:\\s*,\\s*${NAME})*)?` +
    "(?:\\s*;)?",
);

/** The offset after the header of the upper-cased, masked POU `pou`. */
function headerEnd(pou: string): number {
  // The variable sections are optional; the METHODs and PROPERTYs come before the body
  const last = [...pou.matchAll(/\bEND_(?:VAR|METHOD|PROPERTY)\b/g)].at(-1);
  return last !== undefined
    ? last.index + last[0].length
    : (POU_HEADER.exec(pou)?.[0].length ?? pou.length);
}

/**
 * Extract POU regions from a source file.
 *
 * Each region includes the header (POU keyword through last END_VAR, if any),
 * the body (executable code), and the closing keyword. The body is
 * tested for IL vs ST.
 */
export function extractPOURegions(source: string): ExtractPOURegionsResult {
  const regions: POURegion[] = [];

  // Scan against a masked view so POU keywords appearing inside comments
  // or string literals can't trigger false positives. Offsets are preserved
  // because masking replaces ranges with same-length whitespace.
  const masked = maskCommentsAndStrings(source);
  const uncommented = maskComments(source);
  const upperMasked = masked.toUpperCase();

  const lineAt = lineCounter(masked);
  // Find every POU opener and pair it with the next END_* of the same kind,
  // anywhere later in the source. This works even when POUs appear out of
  // order or interleaved.
  for (const pair of POU_PAIRS) {
    // Use exec with lastIndex to scan all occurrences in the masked view.
    const openRe = new RegExp(pair.open.source, "gi");
    let m: RegExpExecArray | null;
    while ((m = openRe.exec(upperMasked)) !== null) {
      let pouStart = m.index;
      const nameStart = pouStart + m[0].length;

      // Find the matching closing keyword in the masked view (guards us
      // from matching an END_FUNCTION inside a comment).
      const closeRe = new RegExp(pair.close.source, "i");
      const tail = upperMasked.substring(nameStart);
      const closeMatch = closeRe.exec(tail);
      if (!closeMatch) break;

      const closeStart = nameStart + closeMatch.index;
      const closeEnd = closeStart + closeMatch[0].length;

      // `PROGRAM p : T;` of a CONFIGURATION before the POU opens none
      for (const inner of tail
        .slice(0, closeMatch.index)
        .matchAll(new RegExp(pair.open.source, "gi"))) {
        pouStart = nameStart + inner.index;
      }

      // The body starts after the header's line, or in it
      let bodyStart = headerEnd(upperMasked.substring(pouStart, closeStart));
      bodyStart +=
        /^[^\S\n]*\n?/.exec(
          masked.substring(pouStart + bodyStart, closeStart),
        )?.[0].length ?? 0;

      const headerText = source.substring(pouStart, pouStart + bodyStart);
      const bodyText = uncommented.substring(pouStart + bodyStart, closeStart);
      const closingText = source.substring(closeStart, closeEnd);
      const bodyStartLine = lineAt(pouStart + bodyStart);

      regions.push({
        startOffset: pouStart,
        endOffset: closeEnd,
        headerText,
        bodyText,
        closingText,
        bodyStartLine,
        isIL: isILBody(bodyText),
      });

      // Advance past this POU so the outer scan continues after END_*.
      openRe.lastIndex = closeEnd;
    }
  }

  // Sort by start offset (POUs may be found out of order due to separate searches)
  regions.sort((a, b) => a.startOffset - b.startOffset);

  return { regions };
}
