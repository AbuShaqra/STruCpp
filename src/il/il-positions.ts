// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The places of a syntax tree built from the ST of an IL body, moved to the
 * IL source: each operand where the IL writes it, and what holds operands
 * from the first of them to the last.
 */

import { getChildren, walkAST } from "../ast-utils.js";
import type { ASTNode, CompilationUnit } from "../frontend/ast.js";
import { moveSourceNames } from "../source-names.js";
import type { SourceSpan } from "../types.js";
import { maskComments } from "./il-detector.js";
import type { ILBodyRange, ILTranspileResult } from "./il-types.js";

type OperandOrigins = NonNullable<ILTranspileResult["operandOrigins"]>;

/** The IL bodies of one source file. */
export interface ILFilePlaces {
  bodies: readonly ILBodyRange[];
  origins: OperandOrigins;
  /** The source as written, IL and all. */
  source: string;
}

interface Place {
  line: number;
  column: number;
}

/** From the first character to the last one, both included. */
interface Extent {
  start: Place;
  end: Place;
}

const isBefore = (a: Place, b: Place): boolean =>
  a.line < b.line || (a.line === b.line && a.column < b.column);

/** The places of one file: those of the generated ST by those of its source. */
class FilePlaces {
  private readonly originsByLine = new Map<number, OperandOrigins>();
  private lines: string[] | undefined;

  constructor(private readonly file: ILFilePlaces) {
    for (const origin of file.origins) {
      // An operator's place is that of the operand it applies
      if (origin.operator === true) continue;
      const known = this.originsByLine.get(origin.line);
      if (known === undefined) this.originsByLine.set(origin.line, [origin]);
      else known.push(origin);
    }
  }

  /** Whether `at` is in the generated ST of an IL body. */
  inBody(at: Place): boolean {
    return this.file.bodies.some(
      (b) =>
        !isBefore(at, { line: b.startLine, column: b.startColumn }) &&
        isBefore(at, { line: b.endLine, column: b.endColumn }),
    );
  }

  /** Where the source has what the ST has at `at`; undefined for text the conversion made. */
  moved(at: Place): Place | undefined {
    if (!this.inBody(at)) {
      const before = this.file.bodies.find(
        (b) => b.endLine === at.line && at.column >= b.endColumn,
      );
      return before === undefined
        ? at
        : {
            line: at.line,
            column: at.column + before.ilEndColumn - before.endColumn,
          };
    }
    const origin = this.originsByLine
      .get(at.line)
      ?.find((o) => at.column >= o.column && at.column < o.column + o.length);
    return origin === undefined
      ? undefined
      : {
          line: origin.ilLine,
          column: origin.ilColumn + at.column - origin.column,
        };
  }

  /** The instruction on IL line `line`, without its label and comments. */
  instruction(line: number): Extent | undefined {
    this.lines ??= maskComments(this.file.source).split("\n");
    const text = this.lines[line - 1] ?? "";
    const body = this.file.bodies.find(
      (b) => b.startLine <= line && line <= b.endLine,
    );
    if (body === undefined) return undefined;
    const from = line === body.startLine ? body.startColumn - 1 : 0;
    const code = text.slice(
      from,
      line === body.endLine ? body.ilEndColumn - 1 : undefined,
    );
    const label = /^\s*[A-Za-z_]\w*\s*:(?!=)/.exec(code)?.[0].length ?? 0;
    const lead = /^\s*/.exec(code.slice(label))![0].length;
    const end = code.trimEnd().length;
    return label + lead >= end
      ? undefined
      : {
          start: { line, column: from + label + lead + 1 },
          end: { line, column: from + end },
        };
  }
}

/** A place no position is in, for a node the source does not write. */
const nowhere = ({ file, startLine }: SourceSpan): SourceSpan => ({
  file,
  startLine,
  startCol: 1,
  endLine: startLine,
  endCol: 0,
});

const startOf = (s: SourceSpan): Place => ({
  line: s.startLine,
  column: s.startCol,
});
const endOf = (s: SourceSpan): Place => ({ line: s.endLine, column: s.endCol });

const spanOf = (file: string, { start, end }: Extent): SourceSpan => ({
  file,
  startLine: start.line,
  startCol: start.column,
  endLine: end.line,
  endCol: end.column,
});

function isSpan(value: unknown): value is SourceSpan {
  return typeof value === "object" && value !== null && "startLine" in value;
}

/** `span` moved as a whole. */
function movedSpan(span: SourceSpan, places: FilePlaces): SourceSpan {
  const start = places.moved(startOf(span));
  const end = places.moved(endOf(span));
  return start === undefined || end === undefined
    ? nowhere(span)
    : spanOf(span.file, { start, end });
}

/**
 * Move the spans of `ast` and the places of its names from the generated ST
 * to the IL source. A statement spans its instructions, from the one that
 * loads its first operand to the one that ends it.
 */
export function movePlacesToIl(
  ast: CompilationUnit,
  files: ReadonlyMap<string, ILFilePlaces>,
  primaryFile: string,
): void {
  if (files.size === 0) return;
  const byFile = new Map(
    [...files].map(([file, il]) => [file, new FilePlaces(il)]),
  );
  const placesOf = (span: SourceSpan): FilePlaces | undefined =>
    span.startLine > 0 ? byFile.get(span.file || primaryFile) : undefined;

  /** Each node once, behind all that hold it. */
  const nodes = new Set<ASTNode>();
  walkAST(ast, (node) => {
    nodes.delete(node);
    nodes.add(node);
  });
  /** The nodes with a place in the source. */
  const placed = new Set<ASTNode>();
  for (const node of [...nodes].reverse()) {
    const span = node.sourceSpan;
    const places = placesOf(span);
    if (places === undefined || node === ast) continue;
    moveOwnSpans(node, places);
    if (!places.inBody(startOf(span))) {
      node.sourceSpan = movedSpan(span, places);
      continue;
    }
    const extent = extentOf(node, places, placed);
    if (extent !== undefined) placed.add(node);
    node.sourceSpan =
      extent === undefined ? nowhere(span) : spanOf(span.file, extent);
  }

  const seen = new Set<string>();
  moveSourceNames(ast, (span) => {
    const places = placesOf(span);
    if (places === undefined) return span;
    const moved = movedSpan(span, places);
    if (!places.inBody(startOf(span))) return moved;
    // `IN tmr` is `tmr.IN := v; tmr();` in ST: one name of the source
    const key = `${moved.file}\u0000${moved.startLine}:${moved.startCol}`;
    if (moved.endCol === 0 || seen.has(key)) return undefined;
    seen.add(key);
    return moved;
  });
}

/** Where the source has `node` of an IL body, its `placed` children moved already. */
function extentOf(
  node: ASTNode,
  places: FilePlaces,
  placed: ReadonlySet<ASTNode>,
): Extent | undefined {
  const own = node.sourceSpan;
  const starts: Place[] = [];
  const ends: Place[] = [];
  const cover = (extent: Extent | undefined): void => {
    if (extent === undefined) return;
    starts.push(extent.start);
    ends.push(extent.end);
  };
  for (const child of getChildren(node)) {
    // A part the parser could not recover is missing
    if (child === undefined || child === null || !placed.has(child)) continue;
    cover({
      start: startOf(child.sourceSpan),
      end: endOf(child.sourceSpan),
    });
  }
  const isStatement = node.kind.endsWith("Statement");
  if (!isStatement) {
    const start = places.moved(startOf(own));
    const end = places.moved(endOf(own));
    // The name of a call stands before its arguments, on its own IL line
    if (start !== undefined) cover({ start, end: end ?? start });
    if (end !== undefined) cover({ start: end, end });
  }
  // The instruction a statement comes from is on the statement's line
  if (isStatement && (starts.length > 0 || node.kind === "ReturnStatement")) {
    cover(places.instruction(own.startLine));
  }
  if (starts.length === 0) return undefined;
  const extent = {
    start: starts.reduce((a, b) => (isBefore(b, a) ? b : a)),
    end: ends.reduce((a, b) => (isBefore(a, b) ? b : a)),
  };
  if (!isStatement) return extent;
  return {
    start: places.instruction(extent.start.line)?.start ?? extent.start,
    end: places.instruction(extent.end.line)?.end ?? extent.end,
  };
}

/** Move the places a node has beside its span, as that of a method's name. */
function moveOwnSpans(node: ASTNode, places: FilePlaces): void {
  const fields = node as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(fields)) {
    if (key === "sourceSpan" || !/Spans?$/.test(key)) continue;
    if (isSpan(value)) fields[key] = movedSpan(value, places);
    else if (Array.isArray(value) && value.every(isSpan)) {
      fields[key] = value.map((span) => movedSpan(span, places));
    }
  }
}
