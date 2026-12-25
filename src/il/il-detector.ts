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

/** The offsets of the line ends of `source` that lie in a comment or pragma. */
export function commentLineEnds(source: string): number[] {
  const lineEnds: number[] = [];
  mask(source, false, [], lineEnds);
  return lineEnds;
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
  blankedLineEnds: number[] = [],
): string {
  const text = loneCrAsLf(source);
  const out: string[] = new Array<string>(text.length);
  let i = 0;
  const blankTo = (stop: number): void => {
    for (; i < stop; i++) {
      if (text[i] === "\n") blankedLineEnds.push(i);
      out[i] = text[i] === "\n" ? "\n" : " ";
    }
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
 * an IL operator keyword or `&`, `&N`.
 */
const IL_LINE_PATTERN = new RegExp(
  `^\\s*(?:\\w+\\s*:\\s*)?(?:&|(?:${[...IL_OPERATORS].join("|").replace("?", "\\?")})(?:\\s|\\(|$))`,
  "i",
);

/** Matches a label-only line: "name:" with nothing after it. */
const LABEL_ONLY_PATTERN = /^\s*\w+\s*:\s*$/;

/** Matches a closing paren line. */
const CLOSE_PAREN_PATTERN = /^\s*\)\s*$/;

/** The offset of the `)` or `]` that closes the `(` or `[` at `open`, strings skipped; -1 without one. */
export function closingParen(text: string, open: number): number {
  const opening = text[open];
  const closing = opening === "[" ? "]" : ")";
  let depth = 0;
  let quote: string | undefined;
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (quote !== undefined) {
      // `$` escapes the character after it
      if (c === "$") i++;
      else if (c === quote) quote = undefined;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === opening) depth++;
    else if (c === closing && --depth === 0) return i;
  }
  return -1;
}

/**
 * The length of the callee `text` starts with: a FUNCTION (`F`, `NS.F`) or a
 * METHOD by any path (`f.M`, `f[i].M`, `THIS^.M`); 0 for none. A blank ends it
 * unless the path must go on.
 */
export function calleeLength(text: string): number {
  let at = /^[A-Z_]\w*/i.exec(text)?.[0].length ?? 0;
  if (at === 0) return 0;
  for (let inName = true; ; ) {
    const rest = text.slice(at);
    const member = (inName ? /^\.\s*[A-Z_]\w*/i : /^\s*\.\s*[A-Z_]\w*/i).exec(
      rest,
    );
    const opening = (inName ? /^[[^]/ : /^\s*[[^]/).exec(rest)?.[0];
    if (member !== null) {
      at += member[0].length;
      inName = true;
    } else if (opening === undefined) return inName ? at : 0;
    else {
      at += opening.length;
      inName = false;
      if (opening.endsWith("^")) continue;
      const close = closingParen(text, at - 1);
      if (close < 0) return 0;
      at = close + 1;
    }
  }
}

/** The offset of what follows the accesses (`.name`, `[..]`, `(..)`, `^`) at `at`; -1 for an open bracket. */
function pathEnd(text: string, at: number): number {
  for (;;) {
    const step = /^\s*(?:\^|\.\s*\w+)?\s*/.exec(text.slice(at))![0];
    at += step.length;
    if (text[at] === "(" || text[at] === "[") {
      const close = closingParen(text, at);
      if (close < 0) return -1;
      at = close + 1;
    } else if (step.trim() === "") return at;
  }
}

/**
 * Whether `text`, which starts at a line matching the IL pattern, is an ST
 * statement on an instance or variable named like the operator: `r(` ... `);`
 * over any number of lines, or `s` followed by `:=`, `^` or a path that a
 * `:=` or `;` ends: `LD .k` and `LD [1, 2]` are instructions.
 */
function startsStatement(text: string): boolean {
  const head =
    /^\s*(?:\w+\s*:(?!=)\s*)?(?:\w+\??|&)/.exec(text)?.[0].length ?? 0;
  const next = head + text.slice(head).search(/\S/);
  if (next < head) return false;
  if (text[next] === "(") {
    const close = closingParen(text, next);
    return close >= 0 && /^\s*;/.test(text.slice(close + 1));
  }
  const end = pathEnd(text, next);
  return end >= 0 && /^(?::=|\?=|REF=|;)/i.test(text.slice(end));
}

/** The words an ST statement starts with. */
const ST_KEYWORD = /^(?:IF|WHILE|CASE|FOR|REPEAT|RETURN|EXIT|CONTINUE)$/i;

/** The callee of an IL line `F` or `F b, c`, a function applied to the accumulator. */
function positionalCallee(line: string): string | undefined {
  const length = calleeLength(line);
  return length > 0 && /^(?:\s+[^\s(].*)?$/.test(line.slice(length))
    ? line.slice(0, length)
    : undefined;
}

/**
 * The offset of the line after the call `name(` ... `)` that the line at
 * `start` begins, over any number of lines, when nothing follows it on its
 * line: IL's function call, for ST ends a call with `;`. Undefined otherwise.
 */
function endOfUnendedCall(text: string, start: number): number | undefined {
  const from =
    start + /^\s*(?:\w+\s*:(?!=)\s*)?/.exec(text.slice(start))![0].length;
  const length = calleeLength(text.slice(from));
  if (length === 0 || ST_KEYWORD.test(text.slice(from, from + length))) {
    return undefined;
  }
  const open = from + length + text.slice(from + length).search(/\S/);
  if (open < from + length || text[open] !== "(") return undefined;
  const close = closingParen(text, open);
  if (close < 0) return undefined;
  const rest = /^[^\S\n]*(?:\n|$)/.exec(text.slice(close + 1));
  return rest === null ? undefined : close + 1 + rest[0].length;
}

/**
 * Detect whether a POU body contains IL or ST.
 *
 * Heuristic: examine the first non-blank, non-comment line of the body.
 * - If it matches an IL operator pattern (with no semicolons), it's IL.
 * - If it is a call no `;` ends, the line after the call decides.
 * - Otherwise it's ST.
 */
export function isILBody(bodyText: string): boolean {
  return holdsIL(bodyText, false);
}

/** isILBody, for the rest of a body after a call no `;` ends (`afterCall`) too. */
function holdsIL(bodyText: string, afterCall: boolean): boolean {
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
    if (CLOSE_PAREN_PATTERN.test(line)) return true;
    const word = afterCall ? positionalCallee(line) : undefined;
    if (word !== undefined && !line.includes(";"))
      return !ST_KEYWORD.test(word);
    const rest = endOfUnendedCall(body, lineStart);
    return rest !== undefined && holdsIL(body.slice(rest), true);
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

/** The declarations of a POU before its body, and the ACTIONs, which may also follow it. */
const POU_PARTS: ReadonlyArray<{ open: RegExp; close: RegExp }> = [
  { open: /\bMETHOD\b/g, close: /\bEND_METHOD\b/g },
  { open: /\bPROPERTY\b/g, close: /\bEND_PROPERTY\b/g },
  { open: /\bACTION\b/g, close: /\bEND_ACTION\b/g },
  { open: /\bVAR(?:_[A-Z_]+)?\b/g, close: /\bEND_VAR\b/g },
];

/** Where the body of the upper-cased, masked POU `pou` lies. */
function bodyRange(pou: string): { start: number; end: number } {
  const parts: Array<{ start: number; end: number; action: boolean }> = [];
  for (const { open, close } of POU_PARTS) {
    const openings = [...pou.matchAll(open)].map((m) => m.index);
    let from = 0;
    for (const m of pou.matchAll(close)) {
      let start: number | undefined;
      while (from < openings.length && openings[from]! < m.index) {
        start ??= openings[from];
        from++;
      }
      parts.push({
        start: start ?? m.index,
        end: m.index + m[0].length,
        action: m[0] === "END_ACTION",
      });
    }
  }
  // Without the sections inside a METHOD, PROPERTY or ACTION
  let covered = 0;
  const outer = parts
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .filter((p) => {
      if (p.end <= covered) return false;
      covered = p.end;
      return true;
    });
  const header = POU_HEADER.exec(pou)?.[0].length ?? pou.length;
  const after = (i: number): number => outer[i]?.end ?? header;
  let last = outer.length - 1;
  let end = pou.length;
  const isEmpty = (from: number, to: number): boolean =>
    /^[\s;]*$/.test(pou.slice(from, to));
  while (last >= 0 && outer[last]!.action && isEmpty(after(last), end)) {
    end = outer[last]!.start;
    last--;
  }
  // Only declarations: the ACTIONs belong to them
  return isEmpty(after(last), end)
    ? { start: after(outer.length - 1), end: pou.length }
    : { start: after(last), end };
}

/**
 * Extract POU regions from a source file.
 *
 * Each region includes the header (the POU keyword through the declarations
 * before the body), the body (executable code), and the ACTIONs after it with
 * the closing keyword. The body is tested for IL vs ST.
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
  /** The lines, from 1, that a comment continues on the next one. */
  const continued = commentLineEnds(source).map(lineAt);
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
      const range = bodyRange(upperMasked.substring(pouStart, closeStart));
      let bodyStart = range.start;
      const bodyEnd = pouStart + range.end;
      bodyStart +=
        /^[^\S\n]*\n?/.exec(
          masked.substring(pouStart + bodyStart, bodyEnd),
        )?.[0].length ?? 0;

      const headerText = source.substring(pouStart, pouStart + bodyStart);
      const bodyText = uncommented.substring(pouStart + bodyStart, bodyEnd);
      const closingText = source.substring(bodyEnd, closeEnd);
      const bodyStartLine = lineAt(pouStart + bodyStart);
      const bodyEndLine = lineAt(bodyEnd);

      regions.push({
        startOffset: pouStart,
        endOffset: closeEnd,
        headerText,
        bodyText,
        closingText,
        bodyStartLine,
        continuedLines: new Set(
          continued
            .filter((l) => l >= bodyStartLine && l < bodyEndLine)
            .map((l) => l - bodyStartLine),
        ),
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
