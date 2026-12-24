// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Declarations with syntax errors that no PROGRAM reaches (feature
 * `unused_declarations`). Their tree is unreliable, so they are found in the
 * tokens, from the opening keyword to its END, and blanked in the text.
 */

import { tokenMatcher, type IToken, type TokenType } from "chevrotain";
import { KEYWORD_SPECS } from "../dialect/keywords.js";
import { keywordsAsNames } from "../frontend/keyword-names.js";
import * as tokens from "../frontend/lexer.js";
import { isOpenEnded } from "../frontend/lexer.js";
import type { CompileError } from "../types.js";
import { ELEMENTARY_TYPES } from "./type-utils.js";
import { wordsInText } from "./unused-declarations.js";

/** A stretch of a file's text, as offsets; `end` is not part of it. */
export interface TextRange {
  start: number;
  end: number;
}

/** A parsed file: its text, tokens (upper-cased) and lexer and parse errors. */
export interface ParsedText {
  text: string;
  tokens: readonly IToken[];
  errors: readonly CompileError[];
}

/** What {@link unusedUnparsed} finds. */
export interface UnparsedDeclarations {
  /** By file, the text to leave out. */
  skipped: Map<string, TextRange[]>;
  /** The errors in it, each with what the diagnostics call its declaration. */
  errors: Array<{ file: string; error: CompileError; declaration: string }>;
}

const ENDS: ReadonlyMap<TokenType, TokenType> = new Map([
  [tokens.FUNCTION, tokens.END_FUNCTION],
  [tokens.FUNCTION_BLOCK, tokens.END_FUNCTION_BLOCK],
  [tokens.INTERFACE, tokens.END_INTERFACE],
  [tokens.TYPE, tokens.END_TYPE],
  [tokens.PROGRAM, tokens.END_PROGRAM],
  [tokens.CONFIGURATION, tokens.END_CONFIGURATION],
  [tokens.ACTION, tokens.END_ACTION],
  [tokens.VAR_GLOBAL, tokens.END_VAR],
]);

/** Openers that also stand inside another declaration. */
const NESTED: ReadonlySet<TokenType> = new Set([
  tokens.ACTION,
  tokens.VAR_GLOBAL,
]);

const MODIFIER = /^(ABSTRACT|FINAL|PUBLIC|PRIVATE|PROTECTED|INTERNAL)$/i;

interface Part {
  file: string;
  range: TextRange;
  first: IToken;
  last: IToken;
  /** It stands inside a declaration not ended yet, or after text of none. */
  inside: boolean;
}

/** A FUNCTION, FUNCTION_BLOCK (with its ACTIONs), INTERFACE or TYPE block. */
interface Declaration {
  text: string;
  /** Its upper-cased name. */
  name: string;
  /** What a use of it may be written as: any word of a TYPE block. */
  names: ReadonlySet<string>;
  words: Set<string>;
  parts: Part[];
}

interface Scan {
  declarations: Map<string, Declaration>;
  /** The words of everything else. */
  roots: Set<string>;
  hasProgram: boolean;
}

/** Keywords that are never a name. */
const RESERVED: ReadonlySet<string> = new Set(
  KEYWORD_SPECS.filter((k) => k.contextual !== true).map((k) => k.name),
);

const wordsOf = (list: readonly IToken[]): string[] =>
  list
    .filter((t) => !RESERVED.has(t.tokenType.name))
    .flatMap((t) => wordsInText(t.image));

/** Files one closed top-level stretch of tokens as a declaration; false for one that is none. */
function fileDeclaration(
  scan: Scan,
  file: string,
  text: string,
  body: readonly IToken[],
  start: number,
  inside: boolean,
): boolean {
  const spelled = (t: IToken): string =>
    text.slice(t.startOffset, t.endOffset! + 1);
  const [opener, ...rest] = body as [IToken, ...IToken[]];
  const last = body[body.length - 1]!;
  const part: Part = {
    file,
    range: { start, end: last.endOffset! + 1 },
    first: opener,
    last,
    inside,
  };
  const words = wordsOf(rest);
  const type = opener.tokenType;
  if (type === tokens.TYPE) {
    // Which words a broken TYPE block declares is not known: any may be one
    const name = rest.find((t) => tokenMatcher(t, tokens.Identifier));
    if (name === undefined) return false;
    scan.declarations.set(`TYPE:${file}:${start}`, {
      text: `TYPE '${spelled(name)}'`,
      name: name.image.toUpperCase(),
      names: new Set(words.filter((w) => ELEMENTARY_TYPES[w] === undefined)),
      words: new Set(words),
      parts: [part],
    });
    return true;
  }
  const at = rest.findIndex((t) => !MODIFIER.test(t.image));
  const name = rest[at];
  if (name === undefined || !tokenMatcher(name, tokens.Identifier)) {
    return false;
  }
  const isAction = type === tokens.ACTION;
  // `ACTION FB.Act`: part of its block
  if (isAction && rest[at + 1]?.tokenType !== tokens.Dot) return false;
  const upper = name.image.toUpperCase();
  const keyword = isAction ? "FUNCTION_BLOCK" : opener.image.toUpperCase();
  if (
    keyword !== "FUNCTION_BLOCK" &&
    keyword !== "FUNCTION" &&
    keyword !== "INTERFACE"
  ) {
    return false;
  }
  const key = `${keyword}:${upper}`;
  const known = scan.declarations.get(key);
  if (known !== undefined) {
    known.parts.push(part);
    for (const w of words) known.words.add(w);
  } else {
    scan.declarations.set(key, {
      text: `${keyword} '${spelled(name)}'`,
      name: upper,
      names: new Set([upper]),
      words: new Set(words),
      parts: [part],
    });
  }
  return true;
}

function scanFile(scan: Scan, file: string, parsed: ParsedText): void {
  const list = keywordsAsNames([...parsed.tokens]);
  const root = (from: number, to: number): void => {
    for (const w of wordsOf(list.slice(from, to))) scan.roots.add(w);
  };
  let open: number | undefined;
  /** After the last closed declaration. */
  let after = 0;
  for (let i = 0; i < list.length; i++) {
    const type = list[i]!.tokenType;
    if (open === undefined) {
      if (type === tokens.PROGRAM) scan.hasProgram = true;
      if (ENDS.has(type)) open = i;
      else root(i, i + 1);
      continue;
    }
    if (type === ENDS.get(list[open]!.tokenType)) {
      // `END_FUNCTION_BLOCK;`, and the pragmas and comments before the opener
      let end = i;
      while (list[end + 1]?.tokenType === tokens.Semicolon) end++;
      const start = open === 0 ? 0 : list[open - 1]!.endOffset! + 1;
      const body = list.slice(open, end + 1);
      const inside = open !== after;
      if (!fileDeclaration(scan, file, parsed.text, body, start, inside)) {
        root(open, end + 1);
      }
      open = undefined;
      i = end;
      after = end + 1;
    } else if (
      ENDS.has(type) &&
      !NESTED.has(type) &&
      // `PROGRAM P1 WITH T1 : Main;`
      !(
        type === tokens.PROGRAM &&
        list[open]!.tokenType === tokens.CONFIGURATION
      )
    ) {
      // Its END is missing: where it stops is not known
      root(open, i);
      open = undefined;
      i--;
    }
  }
  if (open !== undefined) root(open, list.length);
}

const isIn = (error: CompileError, part: Part): boolean => {
  const { first, last } = part;
  const after =
    error.line > first.startLine! ||
    (error.line === first.startLine && error.column >= first.startColumn!);
  const before =
    error.line < last.endLine! ||
    (error.line === last.endLine && error.column <= last.endColumn!);
  return after && before;
};

/**
 * Whether `error`, one in `part`, is not of its declaration alone: one at the
 * opening keyword is of what the declaration interrupts, and an open comment,
 * pragma or literal may cover what follows.
 */
const reachesOut = (error: CompileError, part: Part): boolean =>
  isOpenEnded(error.message) ||
  (part.inside &&
    error.line === part.first.startLine &&
    error.column === part.first.startColumn);

/**
 * The declarations of `files` holding syntax errors that neither a PROGRAM,
 * CONFIGURATION or global variable nor `usedNames` name, directly or through
 * others, and the unused ones naming them. As there, any mention is a use.
 */
export function unusedUnparsed(
  files: ReadonlyMap<string, ParsedText>,
  usedNames: readonly string[],
): UnparsedDeclarations {
  const found: UnparsedDeclarations = { skipped: new Map(), errors: [] };
  const scan: Scan = {
    declarations: new Map(),
    roots: new Set(usedNames.map((n) => n.toUpperCase())),
    hasProgram: false,
  };
  for (const [file, text] of files) scanFile(scan, file, text);
  if (!scan.hasProgram && usedNames.length === 0) return found;

  const all = [...scan.declarations.values()];
  const byName = new Map<string, Declaration[]>();
  for (const d of all) {
    for (const name of d.names) {
      const list = byName.get(name);
      if (list === undefined) byName.set(name, [d]);
      else list.push(d);
    }
  }
  const used = new Set<Declaration>();
  const pending = [...scan.roots];
  for (const d of all) {
    const kept = d.parts.some((p) =>
      files.get(p.file)?.errors.some((e) => isIn(e, p) && reachesOut(e, p)),
    );
    if (!kept) continue;
    used.add(d);
    pending.push(...d.words);
  }
  while (pending.length > 0) {
    for (const d of byName.get(pending.pop()!) ?? []) {
      if (used.has(d)) continue;
      used.add(d);
      pending.push(...d.words);
    }
  }

  const left = new Set<Declaration>();
  for (const [file, { errors }] of files) {
    for (const error of errors) {
      const d = all.find((c) =>
        c.parts.some((p) => p.file === file && isIn(error, p)),
      );
      if (d === undefined || used.has(d)) continue;
      left.add(d);
      found.errors.push({ file, error, declaration: d.text });
    }
  }
  for (let size = -1; size !== left.size; ) {
    size = left.size;
    const names = new Set([...left].map((d) => d.name));
    for (const d of all) {
      if (!used.has(d) && [...d.words].some((w) => names.has(w))) left.add(d);
    }
  }
  for (const { file, range } of [...left].flatMap((d) => d.parts)) {
    const ranges = found.skipped.get(file);
    if (ranges === undefined) found.skipped.set(file, [range]);
    else ranges.push(range);
  }
  return found;
}

/** `text` with `ranges` as blanks, its lines and offsets kept. */
export function blankRanges(
  text: string,
  ranges: readonly TextRange[] | undefined,
): string {
  let result = text;
  for (const { start, end } of ranges ?? []) {
    result =
      result.slice(0, start) +
      result.slice(start, end).replace(/[^\r\n]/g, " ") +
      result.slice(end);
  }
  return result;
}
