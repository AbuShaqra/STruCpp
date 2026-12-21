// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Library Utilities — pure helpers.
 *
 * The Node-only `discoverSTFiles(dir)` helper lives in
 * `src/node/library-utils.ts`.  This module stays browser-safe.
 */

import type { CompilationUnit } from "../frontend/ast.js";
import type { CompileError } from "../types.js";

/**
 * The library-export refusals for STRUCTs with BIT members (feature bit_type).
 * `libraryOf` attributes a group diagnostic to the member's owning library.
 */
export function structBitMemberErrors(
  ast: CompilationUnit,
  libraryOf?: (file: string | undefined) => string | undefined,
): CompileError[] {
  const errors: CompileError[] = [];
  for (const t of ast.types) {
    const def = t.definition;
    const bit =
      def.kind === "StructDefinition"
        ? def.fields.find((f) => f.type.bit)
        : undefined;
    if (bit === undefined) continue;
    const library = libraryOf?.(bit.sourceSpan.file);
    errors.push({
      message: `STRUCT '${t.name.toUpperCase()}' has BIT members: a library cannot export BIT members yet`,
      line: bit.sourceSpan.startLine,
      column: bit.sourceSpan.startCol,
      severity: "error",
      ...(bit.sourceSpan.file ? { file: bit.sourceSpan.file } : {}),
      ...(library !== undefined ? { library } : {}),
    });
  }
  return errors;
}

/**
 * Extract the body inside `namespace ... { ... }` from generated C++ code.
 * Strips includes, pragma once, and the namespace wrapper.
 *
 * Handles multiple namespace blocks in the same input — the codegen
 * splits implementation across one TU per POU plus a shared
 * configuration TU, and library-compiler concatenates all .cpp files
 * before extracting. Each block contributes its body; the closing `}`
 * of one block ends extraction for that block, and we keep scanning
 * for further `namespace ... {` openings.
 */
export function extractNamespaceBody(code: string): string {
  const lines = code.split("\n");
  let inNamespace = false;
  let braceDepth = 0;
  const bodyLines: string[] = [];

  for (const line of lines) {
    if (!inNamespace) {
      if (/^namespace\s+\w+\s*\{/.test(line)) {
        inNamespace = true;
        braceDepth = 1;
      }
      continue;
    }

    for (const ch of line) {
      if (ch === "{") braceDepth++;
      else if (ch === "}") braceDepth--;
    }

    if (braceDepth <= 0) {
      // End of this namespace block — keep walking the rest of the
      // input in case more blocks follow (multi-file concat).
      inNamespace = false;
      braceDepth = 0;
      continue;
    }
    if (/^\s*using namespace strucpp;/.test(line)) continue;

    bodyLines.push(line);
  }

  return bodyLines.join("\n");
}

/**
 * The text of the `_MIN` / `_MAX` constants a library header chunk declares
 * for the subrange TYPE emitted as `cppName`. Undefined when the header does
 * not declare both.
 */
export function headerSubrangeBoundTexts(
  header: string | undefined,
  cppName: string,
): { min: string; max: string } | undefined {
  if (header === undefined || !/^\w+$/.test(cppName)) return undefined;
  const bound = (suffix: string): string | undefined =>
    new RegExp(`^constexpr [\\w:]+ ${cppName}_${suffix} = (.+);$`, "m").exec(
      header,
    )?.[1];
  const min = bound("MIN");
  const max = bound("MAX");
  return min === undefined || max === undefined ? undefined : { min, max };
}

/**
 * The value of a header bound's text when it is integer arithmetic
 * (`+ - * /`, unary `-` / `+`, parentheses) on decimal literals, which C++
 * and IEC evaluate alike; undefined for any other text or a division by 0.
 */
export function headerBoundValue(text: string): bigint | undefined {
  const tokens = text.match(/\d+|[-+*/()]|\S/g) ?? [];
  let at = 0;
  const primary = (): bigint | undefined => {
    const token = tokens[at++];
    if (token === undefined) return undefined;
    if (/^\d+$/.test(token)) return BigInt(token);
    if (token === "-" || token === "+") {
      const operand = primary();
      return operand === undefined || token === "+" ? operand : -operand;
    }
    if (token !== "(") return undefined;
    const inner = sum();
    return tokens[at++] === ")" ? inner : undefined;
  };
  const product = (): bigint | undefined => {
    let value = primary();
    while (value !== undefined && (tokens[at] === "*" || tokens[at] === "/")) {
      const op = tokens[at++];
      const right = primary();
      if (right === undefined || (op === "/" && right === 0n)) return undefined;
      value = op === "*" ? value * right : value / right;
    }
    return value;
  };
  const sum = (): bigint | undefined => {
    let value = product();
    while (value !== undefined && (tokens[at] === "+" || tokens[at] === "-")) {
      const op = tokens[at++];
      const right = product();
      if (right === undefined) return undefined;
      value = op === "+" ? value + right : value - right;
    }
    return value;
  };
  const value = sum();
  return at === tokens.length ? value : undefined;
}

/**
 * The lower bound a library header chunk's `_MIN` constant writes for the
 * subrange TYPE emitted as `cppName`, when its text is a value
 * (`headerBoundValue`). Undefined otherwise.
 */
export function headerSubrangeLow(
  header: string | undefined,
  cppName: string,
): bigint | undefined {
  const min = headerSubrangeBoundTexts(header, cppName)?.min;
  return min === undefined ? undefined : headerBoundValue(min);
}
