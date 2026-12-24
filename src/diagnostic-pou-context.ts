// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Diagnostic POU context — annotate `CompileError` records with the
 * POU + section that contains them, plus a body-relative line number
 * for body errors.
 *
 * Why a post-pass instead of populating the fields where each error is
 * created: errors are emitted from many places (parser, AST builder,
 * project model, semantic analyzer, codegen) and they all already carry
 * `(line, column, file)`.  A single post-pass reads the sections off each
 * file's tokens once and decorates every collected error — much cheaper than
 * threading POU/section state through every diagnostic site.
 *
 * The tokens rather than the AST give the sections: a comment, a directive and
 * an IL instruction are lines of a body, but no statement starts at them.
 *
 * Standalone CLI use of strucpp doesn't read these fields; they're only
 * surfaced through the programmatic API to consumers like the OpenPLC
 * Editor that need to remap from "line in monolithic program.st" to
 * "line in the user's POU body view".
 */

import type { IToken } from "chevrotain";
import type {
  CompilationUnit,
  VarBlock,
  VarDeclaration,
} from "./frontend/ast.js";
import { CONTEXTUAL_KEYWORDS } from "./frontend/lexer.js";
import { keywordsAsNames } from "./frontend/keyword-names.js";
import { sourceTokens } from "./source-names.js";
import type { CompileError } from "./types.js";

/** A 1-indexed place; a `column` of 0 is unknown. */
interface Place {
  line: number;
  column: number;
}

/** From `start` to `end`, both included. */
interface Range {
  start: Place;
  end: Place;
}

/** A POU, or a METHOD, ACTION or accessor of a PROPERTY of one. */
interface Section {
  pouName: string;
  pouKind: NonNullable<CompileError["pouKind"]>;
  memberName?: string;
  memberKind?: NonNullable<CompileError["memberKind"]>;
  range: Range;
  varBlocks: Range[];
  /** From behind the header, the VAR blocks and the members before it to the `END_`. */
  body: Range;
}

type PouKind = Section["pouKind"];

const POU_ENDS: ReadonlyMap<string, PouKind> = new Map([
  ["PROGRAM", "PROGRAM"],
  ["FUNCTION", "FUNCTION"],
  ["FUNCTION_BLOCK", "FUNCTION_BLOCK"],
]);

/** Top-level declarations without a body of their own, whose words are no POU's. */
const NO_POU: ReadonlySet<string> = new Set([
  "CONFIGURATION",
  "INTERFACE",
  "TYPE",
]);

const MEMBERS: ReadonlySet<string> = new Set(["METHOD", "PROPERTY", "ACTION"]);

const MODIFIERS: ReadonlySet<string> = new Set([
  "PUBLIC",
  "PRIVATE",
  "PROTECTED",
  "INTERNAL",
  "ABSTRACT",
  "FINAL",
  "OVERRIDE",
]);

/** Reads the sections of one file off its tokens. */
class SectionReader {
  readonly sections: Section[] = [];
  /** `ACTION Owner.Name`, whose owner another file may declare. */
  readonly actions: Array<Omit<Section, "pouKind">> = [];

  constructor(private readonly tokens: readonly IToken[]) {}

  read(): this {
    let i = 0;
    while (i < this.tokens.length) {
      const word = this.keyword(i);
      const kind = POU_ENDS.get(word);
      if (kind !== undefined) i = this.pou(i, kind);
      else if (word === "ACTION") i = this.member(i, "", "PROGRAM");
      else if (NO_POU.has(word)) i = this.endOf(i) + 1;
      else i++;
    }
    return this;
  }

  private word(i: number): string {
    return this.tokens[i]?.image.toUpperCase() ?? "";
  }

  /** The keyword at `i`; none where the word is a name (`action := 1;`). */
  private keyword(i: number): string {
    if (this.is(i, "Identifier")) return "";
    const word = this.word(i);
    return word === "ACTION" && !this.isNamed(i + 1) ? "" : word;
  }

  /** Whether token `i` can be the name of an ACTION, as the parser decides. */
  private isNamed(i: number): boolean {
    const type = this.tokens[i]?.tokenType;
    return (
      type !== undefined &&
      (type.name === "Identifier" || CONTEXTUAL_KEYWORDS.includes(type))
    );
  }

  private is(i: number, type: string): boolean {
    return this.tokens[i]?.tokenType.name === type;
  }

  private startOf(i: number): Place {
    const token = this.tokens[i];
    return { line: token?.startLine ?? 0, column: token?.startColumn ?? 0 };
  }

  private endPlace(i: number): Place {
    const token = this.tokens[i];
    return { line: token?.endLine ?? 0, column: token?.endColumn ?? 0 };
  }

  /** The place just before token `i`, or the end of the file. */
  private before(i: number): Place {
    if (i >= this.tokens.length) return { line: Infinity, column: Infinity };
    const { line, column } = this.startOf(i);
    return { line, column: column - 1 };
  }

  /**
   * The `END_` token of the declaration at `i`. One without it ends before the
   * next POU, at the last token of its own.
   */
  private endOf(i: number): number {
    const end = `END_${this.word(i)}`;
    const nested = this.word(i) === "CONFIGURATION";
    let at = i + 1;
    for (; at < this.tokens.length; at++) {
      const word = this.keyword(at);
      if (word === end) return at;
      if (!nested && POU_ENDS.has(word)) break;
    }
    return at - 1;
  }

  /** The index behind a name and the dotted ones after it. */
  private name(i: number): number {
    let at = i + 1;
    while (this.is(at, "Dot")) at += 2;
    return at;
  }

  /** The index behind the brackets that open at `i`, or `i`. */
  private brackets(i: number): number {
    let at = i;
    let depth = 0;
    do {
      if (this.is(at, "LParen") || this.is(at, "LBracket")) depth++;
      if (this.is(at, "RParen") || this.is(at, "RBracket")) depth--;
      if (depth > 0) at++;
    } while (depth > 0 && at < this.tokens.length);
    return at === i ? i : at + 1;
  }

  /** The index behind the type at `i`. */
  private type(i: number): number {
    let at = i;
    for (;;) {
      const word = this.word(at);
      if (word === "ARRAY") {
        at = this.brackets(at + 1);
        if (this.word(at) === "OF") at++;
      } else if (word === "REF_TO") at++;
      else if (word === "REFERENCE" || word === "POINTER") at += 2;
      else break;
    }
    if (this.is(at, "LParen")) return this.brackets(at);
    return this.brackets(this.name(at));
  }

  /** The index behind the header that starts at `i`, and the name's. */
  private header(i: number): { name: number; next: number } {
    let at = i + 1;
    while (MODIFIERS.has(this.word(at))) at++;
    const name = at;
    at = this.name(at);
    const action = this.word(i) === "ACTION";
    if (this.is(at, "Colon")) at = action ? at + 1 : this.type(at + 1);
    while (["EXTENDS", "IMPLEMENTS"].includes(this.word(at))) {
      do at = this.name(at + 1);
      while (this.is(at, "Comma"));
    }
    if (this.is(at, "Semicolon")) at++;
    return { name, next: at };
  }

  /** The VAR blocks at `i`, before the token `end`, and the index behind them. */
  private varBlocks(i: number, end: number, into: Range[]): number {
    let at = i;
    while (at < end && /^VAR(_|$)/.test(this.word(at))) {
      const start = at;
      while (at < end && this.word(at) !== "END_VAR") at++;
      into.push({ start: this.startOf(start), end: this.endPlace(at) });
      at++;
      if (this.is(at, "Semicolon")) at++;
    }
    return Math.min(at, end);
  }

  /** The body from token `i` to the `END_` token `end`. */
  private body(i: number, end: number, closed: boolean): Range {
    const { line, column } = this.endPlace(i - 1);
    return {
      start: { line, column: column + 1 },
      end: closed ? this.before(end) : this.before(end + 1),
    };
  }

  private rangeOf(i: number, end: number, closed: boolean): Range {
    return {
      start: this.startOf(i),
      end: closed ? this.endPlace(end) : this.before(end + 1),
    };
  }

  private isClosed(i: number, end: number): boolean {
    return this.word(end) === `END_${this.word(i)}`;
  }

  private pou(i: number, pouKind: PouKind): number {
    const end = this.endOf(i);
    const { name, next } = this.header(i);
    const pouName = this.word(name);
    const varBlocks: Range[] = [];
    let at = this.varBlocks(next, end, varBlocks);
    let body = at;
    while (at < end) {
      if (MEMBERS.has(this.keyword(at)) && pouKind !== "FUNCTION") {
        // Members in front of the body, unlike those behind it, are not in it
        const leads = at === body;
        at = this.member(at, pouName, pouKind);
        if (leads) body = at = this.varBlocks(at, end, varBlocks);
      } else at++;
    }
    const closed = this.isClosed(i, end);
    this.sections.push({
      pouName,
      pouKind,
      range: this.rangeOf(i, end, closed),
      varBlocks,
      body: this.body(body, end, closed),
    });
    return end + 1;
  }

  /** The METHOD, ACTION or PROPERTY at `i` of a POU; one of no `pouName` names its owner. */
  private member(i: number, pouName: string, pouKind: PouKind): number {
    const end = this.endOf(i);
    const { name, next } = this.header(i);
    const kind = this.word(i);
    const memberName = this.word(this.is(name + 1, "Dot") ? name + 2 : name);
    const add = (
      start: number,
      from: number,
      to: number,
      memberKind: Section["memberKind"] & string,
    ): void => {
      const varBlocks: Range[] = [];
      const body = this.varBlocks(from, to, varBlocks);
      const closed = this.isClosed(start, to);
      const section = {
        memberName,
        memberKind,
        range: this.rangeOf(start, to, closed),
        varBlocks,
        body: this.body(body, to, closed),
      };
      if (pouName !== "") this.sections.push({ pouName, pouKind, ...section });
      else this.actions.push({ pouName: this.word(name), ...section });
    };
    if (kind !== "PROPERTY") {
      add(i, next, end, kind === "METHOD" ? "METHOD" : "ACTION");
      return end + 1;
    }
    for (let at = next; at < end; at++) {
      const accessor = this.word(at);
      if (accessor !== "GET" && accessor !== "SET") continue;
      const last = this.endOf(at);
      add(at, at + 1, Math.min(last, end), accessor);
      at = last;
    }
    return end + 1;
  }
}

/** Whether `at` is before `other`; places of an unknown column compare by line. */
function isBefore(at: Place, other: Place): boolean {
  if (at.line !== other.line) return at.line < other.line;
  return at.column > 0 && at.column < other.column;
}

function isAfter(at: Place, other: Place): boolean {
  if (at.line !== other.line) return at.line > other.line;
  return at.column > 0 && at.column > other.column;
}

function isInside(at: Place, range: Range): boolean {
  return !isBefore(at, range.start) && !isAfter(at, range.end);
}

/** Blanks, whole comments and a `;` at the start of what follows a header or an END_VAR. */
const TRAILING = /^(?:\s+|;|\/\/.*|\(\*.*?\*\)|\/\*.*?\*\/)/;

/**
 * The first line of a body, as an editor that shows the body alone counts it:
 * blank lines before it and a comment behind the END_VAR are not part of it.
 */
function firstBodyLine(lines: readonly string[], body: Range): number {
  const { line, column } = body.start;
  let rest = (lines[line - 1] ?? "").slice(column - 1);
  while (TRAILING.test(rest)) rest = rest.replace(TRAILING, "");
  if (rest !== "") return line;
  const next = lines.findIndex((text, i) => i >= line && text.trim() !== "");
  return next < 0 ? line : next + 1;
}

/** The variable declarations of the POUs of `ast` and their members. */
function varDeclarations(ast: CompilationUnit): VarDeclaration[] {
  const blocks: VarBlock[] = [
    ...ast.programs,
    ...ast.functions,
    ...ast.functionBlocks,
    ...ast.programs.flatMap((p) => p.methods),
    ...ast.functionBlocks.flatMap((fb) => fb.methods),
  ].flatMap((pou) => pou.varBlocks);
  for (const { properties } of ast.functionBlocks) {
    for (const p of properties) {
      blocks.push(...(p.getterVarBlocks ?? []), ...(p.setterVarBlocks ?? []));
    }
  }
  return blocks.flatMap((b) => b.declarations);
}

/** Per tree: the sections of each file. */
const sectionsOf = new WeakMap<CompilationUnit, Map<string, Section[]>>();

function sectionsByFile(ast: CompilationUnit): Map<string, Section[]> {
  const known = sectionsOf.get(ast);
  if (known !== undefined) return known;
  const readers = [...sourceTokens(ast)].map(
    ([file, tokens]) =>
      [file, new SectionReader(keywordsAsNames([...tokens])).read()] as const,
  );
  const kinds = new Map(
    readers.flatMap(([, reader]) =>
      reader.sections
        .filter((s) => s.memberName === undefined)
        .map((s) => [s.pouName, s.pouKind] as const),
    ),
  );
  const byFile = new Map(
    readers.map(([file, reader]) => {
      const actions = reader.actions.flatMap((action) => {
        const pouKind = kinds.get(action.pouName);
        return pouKind === undefined ? [] : [{ ...action, pouKind }];
      });
      return [file, [...reader.sections, ...actions]];
    }),
  );
  sectionsOf.set(ast, byFile);
  return byFile;
}

/**
 * Mutate `errors` in place, populating `pouName` / `pouKind` / `memberName` /
 * `memberKind` / `section` / `bodyLine` on every record that maps into one of
 * the POUs of `ast`.  Errors with no `line` (or `line === 0`,
 * which we use as a sentinel for diagnostics not tied to a source
 * location) are left untouched.
 *
 * Errors whose `file` doesn't match any POU's source file (e.g. the
 * synthetic `_types.st` / `_config.st` chunks the editor splits out)
 * also fall through unchanged — those map to non-POU sections in the
 * editor and don't need POU-relative location.
 *
 * `sources` holds the text of each file as the caller gave it.
 */
export function annotateErrorsWithPouContext(
  errors: CompileError[],
  ast: CompilationUnit,
  sources: ReadonlyMap<string, string>,
): void {
  if (errors.length === 0) return;
  const byFile = sectionsByFile(ast);
  const lines = new Map<string, string[]>();
  let declarations: VarDeclaration[] | undefined;

  for (const err of errors) {
    if (err.line <= 0) continue;
    const file = err.file ?? "";
    const at: Place = { line: err.line, column: err.column };
    // A member lies within its POU: the section that starts last is the inner one
    let best: Section | undefined;
    for (const s of byFile.get(file) ?? []) {
      if (!isInside(at, s.range)) continue;
      if (best === undefined || isBefore(best.range.start, s.range.start)) {
        best = s;
      }
    }
    if (best === undefined) continue;

    err.pouName = best.pouName;
    err.pouKind = best.pouKind;
    if (best.memberName !== undefined) err.memberName = best.memberName;
    if (best.memberKind !== undefined) err.memberKind = best.memberKind;

    if (best.varBlocks.some((block) => isInside(at, block))) {
      err.section = "var-block";
      // The editor uses `line` directly for var-block errors — the
      // var block sits at the top of the per-POU .st file, so file
      // line and Monaco vars-text line align.
      declarations ??= varDeclarations(ast);
      const onLine = declarations.filter(
        ({ sourceSpan: span }) =>
          span.file === file &&
          err.line >= span.startLine &&
          err.line <= span.endLine,
      );
      const decl =
        onLine.find(({ sourceSpan: span }) =>
          isInside(at, {
            start: { line: span.startLine, column: span.startCol },
            end: { line: span.endLine, column: span.endCol },
          }),
        ) ?? onLine[0];
      // An error at none of the names of `a, b, c : INT;` is attributed to
      // the first, as the type checker's synthetic anchor is
      const named = decl?.nameSpans?.findIndex(
        (span) => span.startLine === at.line && span.startCol === at.column,
      );
      const name = decl?.names[Math.max(0, named ?? 0)];
      if (name) err.variableName = name;
      continue;
    }

    if (isInside(at, best.body)) {
      let text = lines.get(file);
      if (text === undefined) {
        text = (sources.get(file) ?? "").split(/\r\n|\r|\n/);
        lines.set(file, text);
      }
      err.section = "body";
      err.bodyLine = Math.max(1, err.line - firstBodyLine(text, best.body) + 1);
      continue;
    }

    err.section = "interface";
  }
}
