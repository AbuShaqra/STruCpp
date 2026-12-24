// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ IL Transpiler — Public API
 *
 * Detects IL bodies in a source file, parses them, converts to ST,
 * and reassembles the source with IL bodies replaced by ST equivalents.
 */

import type { ILBodyRange, ILTranspileResult, POURegion } from "./il-types.js";
import {
  extractPOURegions,
  innerILBodies,
  maskComments,
  pragmasOf,
} from "./il-detector.js";
import { loneCrAsLf } from "../frontend/source-scanner.js";
import { parseILBody } from "./il-parser.js";
import {
  convertILToST,
  ORIGIN_CALL,
  ORIGIN_COLUMN,
  ORIGIN_END,
  ORIGIN_LINE_END,
  ORIGIN_START,
  ORIGIN_TARGET,
  stripOrigins,
} from "./il-to-st.js";

const INNER_PLACES: Readonly<Record<string, string>> = {
  METHOD: "a METHOD",
  ACTION: "an ACTION",
  GET: "the GET of a PROPERTY",
  SET: "the SET of a PROPERTY",
};

/**
 * Transpile any IL bodies in the source to ST.
 *
 * Scans the source for POU regions, detects which have IL bodies,
 * and replaces those bodies with equivalent ST code. Non-IL POUs
 * and text outside POUs are left untouched.
 *
 * @param source - The full source text (may contain mixed IL and ST POUs)
 * @param fileName - Optional file name for error reporting
 * @returns Transpilation result with the ST source and any errors
 */
export function transpileILSource(
  source: string,
  fileName?: string,
): ILTranspileResult {
  const errors: ILTranspileResult["errors"] = [];
  const inner = innerILBodies(source);
  for (const { keyword, start, end } of inner) {
    const before = loneCrAsLf(source).slice(0, start);
    errors.push({
      message: `IL (Instruction List) is not supported in ${INNER_PLACES[keyword] ?? keyword}: write its body in ST`,
      line: lineBreaks(before) + 1,
      column: start - before.lastIndexOf("\n"),
      severity: "error",
      ...(fileName ? { file: fileName } : {}),
    });
    source =
      source.slice(0, start) +
      source.slice(start, end).replace(/[^\r\n]/g, " ") +
      source.slice(end);
  }
  const { regions } = extractPOURegions(source);
  const ilRegions = regions.filter((r) => r.isIL);

  if (ilRegions.length === 0) {
    return { hasIL: inner.length > 0, stSource: source, errors };
  }

  // Rebuild the source, replacing IL bodies with ST equivalents.
  // Process regions in reverse order so offsets remain valid.
  let result = source;
  const uncommented = maskComments(source);
  const pragmas = ilPragmas(source, ilRegions);
  for (const p of pragmas.filter((x) => x.external)) {
    errors.push({
      message:
        "{external} is not supported in an IL body: write its C++ code in a POU with an ST body and call that",
      line: p.line,
      column: p.column,
      severity: "error",
      ...(fileName ? { file: fileName } : {}),
    });
  }
  const operandOrigins: NonNullable<ILTranspileResult["operandOrigins"]> = [];
  const bodyRanges: ILBodyRange[] = [];
  const ilLabels: NonNullable<ILTranspileResult["ilLabels"]> = [];

  for (let i = ilRegions.length - 1; i >= 0; i--) {
    const region = ilRegions[i]!;

    // Parse IL body
    const parseResult = parseILBody(
      region.bodyText,
      region.bodyStartLine,
      region.continuedLines,
    );
    ilLabels.unshift(...parseResult.labels);
    for (const err of parseResult.errors) {
      const entry: ILTranspileResult["errors"][number] = {
        message: err.message,
        line: err.line,
        column: err.column,
        severity: "error",
      };
      if (fileName) entry.file = fileName;
      errors.push(entry);
    }

    // Convert to ST
    const convertResult = convertILToST(
      parseResult.instructions,
      parseResult.hasControlFlow,
      parseResult.endLabels,
      /\b(?:PROPERTY|EXTENDS)\b/i.test(region.headerText),
    );
    // An instruction left out for its own error leaves others without a value
    for (const err of parseResult.errors.length === 0
      ? convertResult.errors
      : []) {
      const entry: ILTranspileResult["errors"][number] = {
        message: err.message,
        line: err.line,
        column: err.column,
        severity: "error",
      };
      if (fileName) entry.file = fileName;
      errors.push(entry);
    }

    // Reconstruct the POU: header + extra vars (if needed) + ST body + closing.
    // Each ST line goes on the line of the IL instruction it comes from, so a
    // diagnostic in the body names the IL line; the POU keeps its line count.
    const pieces: Array<{ text: string; at: number }> = [];
    if (convertResult.extraVars) {
      // The state machine's variables, in a VAR block before the body
      pieces.push({ text: "  VAR", at: 0 });
      for (const line of convertResult.extraVars.split("\n")) {
        pieces.push({ text: line, at: 0 });
      }
      pieces.push({ text: "  END_VAR", at: 0 });
    }
    (convertResult.markedBody ?? convertResult.stBody)
      .split("\n")
      .forEach((text, i) => {
        pieces.push({ text, at: convertResult.lineSources?.[i] ?? 0 });
      });
    const bodyOffset = region.startOffset + region.headerText.length;
    const startColumn =
      bodyOffset - uncommented.lastIndexOf("\n", bodyOffset - 1);
    const body = takeOrigins(
      layOutOnSourceLines(
        pieces,
        region.bodyStartLine,
        lineBreaks(region.bodyText),
      ),
      region.bodyStartLine,
      startColumn - 1,
      uncommented,
      operandOrigins,
    );
    bodyRanges.unshift({
      startLine: region.bodyStartLine,
      startColumn,
      endLine: region.bodyStartLine + lineBreaks(region.bodyText),
      endColumn: columnAfter(body, startColumn),
      ilEndColumn: columnAfter(region.bodyText, startColumn),
    });
    // A lone CR before the generated text would join its first line end
    const header = region.headerText.replace(/\r$/, "\n");
    const newPOU = header + body + region.closingText;

    // Replace the original POU text in the source
    result =
      result.substring(0, region.startOffset) +
      newPOU +
      result.substring(region.endOffset);
  }

  return {
    hasIL: true,
    stSource: result,
    errors,
    ilBodies: ilRegions.map((r) => ilBodyStart(uncommented, r)),
    pragmas: pragmas.filter((p) => !p.external),
    ilLabels,
    operandOrigins,
    bodyRanges,
  };
}

/** The pragmas in the bodies of `regions`, each at its line and column. */
function ilPragmas(
  source: string,
  regions: readonly POURegion[],
): Array<{ text: string; line: number; column: number; external: boolean }> {
  const text = loneCrAsLf(source);
  return pragmasOf(source)
    .filter(({ start }) =>
      regions.some(
        (r) =>
          start >= r.startOffset + r.headerText.length &&
          start < r.startOffset + r.headerText.length + r.bodyText.length,
      ),
    )
    .map(({ start, end, external }) => {
      const before = text.slice(0, start);
      return {
        text: source.slice(start, end),
        line: lineBreaks(before) + 1,
        column: start - before.lastIndexOf("\n"),
        external,
      };
    });
}

/** The column after `text`, which starts at `column` of its first line. */
function columnAfter(text: string, column: number): number {
  const last = text.lastIndexOf("\n");
  return last < 0 ? column + text.length : text.length - last;
}

/** The number of line breaks in `text`. */
function lineBreaks(text: string): number {
  let n = 0;
  for (const ch of text) if (ch === "\n") n++;
  return n;
}

/**
 * ST `pieces` laid out over `breaks + 1` lines, the first being source line
 * `firstLine`: each piece on the line of its IL instruction (`at`), or after
 * the piece before it when that line is not later (`at` 0, or out of order),
 * joined by spaces (generated ST holds no line comment).
 */
function layOutOnSourceLines(
  pieces: ReadonlyArray<{ text: string; at: number }>,
  firstLine: number,
  breaks: number,
): string {
  const lines: string[][] = Array.from({ length: breaks + 1 }, () => []);
  let cursor = 0;
  for (const piece of pieces) {
    const target = piece.at - firstLine;
    if (piece.at > 0 && target > cursor) cursor = Math.min(target, breaks);
    if (piece.text.trim() !== "") lines[cursor]!.push(piece.text.trim());
  }
  return lines.map((parts) => parts.join(" ")).join("\n");
}

/**
 * `body` without the operand marks of the generated ST (il-to-st.ts
 * markOrigin, markOperator), each marked text recorded in `out` with its position in the
 * output (line from `firstLine`; the first line starts at column
 * `firstColumnOffset` + 1) and the IL line and column naming it in `source`.
 */
function takeOrigins(
  body: string,
  firstLine: number,
  firstColumnOffset: number,
  source: string,
  out: NonNullable<ILTranspileResult["operandOrigins"]>,
): string {
  const sourceLines = source.split("\n");
  return body
    .split("\n")
    .map((line, i) => {
      let text = "";
      for (let k = 0; k < line.length; k++) {
        if (line[k] !== ORIGIN_START) {
          if (line[k] !== ORIGIN_END) text += line[k];
          continue;
        }
        const close = line.indexOf(ORIGIN_LINE_END, k);
        const end = line.indexOf(ORIGIN_END, close);
        const [lineText, target] = line
          .slice(k + 1, close)
          .split(ORIGIN_TARGET);
        const called = lineText!.endsWith(ORIGIN_CALL);
        const [ilLine = 0, ilColumn] = lineText!
          .replace(ORIGIN_CALL, "")
          .split(ORIGIN_COLUMN)
          .map(Number);
        const operand = stripOrigins(line.slice(close + 1, end));
        const at =
          ilColumn !== undefined
            ? ilColumn - 1
            : ilOperandOffset(sourceLines[ilLine - 1] ?? "", target ?? operand);
        out.push({
          line: firstLine + i,
          column: text.length + 1 + (i === 0 ? firstColumnOffset : 0),
          length: operand.length,
          ilLine,
          ilColumn: at >= 0 ? at + 1 : 1,
          ...(target !== undefined ? { operator: true } : {}),
          ...(called ? { called: true } : {}),
        });
        text += operand;
        k = end;
      }
      return text;
    })
    .join("\n");
}

/**
 * The offset of `operand` in IL source line `line`: after its label and its
 * operator, on word boundaries (an inline function call names itself as the
 * operator); -1 when it is not there. Comments of `line` are blanked.
 */
function ilOperandOffset(line: string, operand: string): number {
  const code = line.toUpperCase();
  const label = /^\s*[A-Z_][A-Z0-9_]*\s*:(?!=)/.exec(code)?.[0].length ?? 0;
  const operator =
    /^\s*(?:&N(?![A-Z0-9_])|&|[A-Z_][A-Z0-9_]*)/.exec(code.slice(label))?.[0]
      .length ?? 0;
  const word = /[A-Za-z0-9_]/;
  const want = operand.toUpperCase();
  const find = (from: number): number => {
    for (
      let i = code.indexOf(want, from);
      i >= 0;
      i = code.indexOf(want, i + 1)
    ) {
      const before = code[i - 1] ?? "";
      const after = code[i + want.length] ?? "";
      if (
        !(word.test(want[0]!) && word.test(before)) &&
        !(word.test(want[want.length - 1]!) && word.test(after))
      ) {
        return i;
      }
    }
    return -1;
  };
  const afterOperator = find(label + operator);
  return afterOperator >= 0 ? afterOperator : find(label);
}

/** The first non-blank character of an IL body, and the POU's name from its header. */
function ilBodyStart(
  uncommented: string,
  region: POURegion,
): { pou: string; line: number; column: number } {
  // Modifiers such as FINAL or ABSTRACT come before the name.
  const pou =
    /^\s*(?:PROGRAM|FUNCTION_BLOCK|FUNCTION)\s+(?:(?:ABSTRACT|FINAL|PUBLIC|PRIVATE|PROTECTED|INTERNAL)\s+)*([A-Za-z_][A-Za-z0-9_]*)/i.exec(
      region.headerText,
    )?.[1] ?? "";
  const bodyOffset = region.startOffset + region.headerText.length;
  const lead = /^\s*/.exec(region.bodyText)?.[0].length ?? 0;
  const before = uncommented.substring(0, bodyOffset + lead);
  const line = before.split("\n").length;
  return { pou, line, column: before.length - before.lastIndexOf("\n") };
}
