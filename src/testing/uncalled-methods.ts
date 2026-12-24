// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `f.M;` in a test file, a METHOD or ACTION as a statement without
 * parentheses: the syntax error is replaced by the one that asks for the call,
 * as in a program's source.
 */

import type { CompileError } from "../types.js";
import type { TestFile } from "./test-model.js";
import { parseTestFile, type TestFileParseOptions } from "./test-parser.js";

const NO_ASSIGNMENT =
  /^Unexpected `;` after identifier `(\w+)` while parsing an assignment\.$/;

const UNCALLED =
  /^'(\w+)' is an? (?:METHOD|ACTION) of '.*', not a variable: call it /;

/** Makes the statement a store, which the analysis refuses by name. */
const STORE = " := 0";

/**
 * `errors`, which parsing the test file `source` gave, with each one of a
 * METHOD or ACTION that is not called replaced by what `analyze` says of it.
 */
export function explainUncalledMethods(
  source: string,
  fileName: string,
  errors: readonly CompileError[],
  options: TestFileParseOptions,
  analyze: (testFile: TestFile) => readonly CompileError[],
): CompileError[] {
  const bare = errors.filter((e) => NO_ASSIGNMENT.test(e.message));
  if (bare.length === 0) return [...errors];
  const lines = source.split(/(?<=\r\n|\n|\r(?!\n))/);
  // From the end, so that the columns before an insertion stay
  for (const { line, column } of [...bare].sort(
    (a, b) => b.line - a.line || b.column - a.column,
  )) {
    const text = lines[line - 1];
    if (text?.[column - 1] !== ";") return [...errors];
    lines[line - 1] =
      text.slice(0, column - 1) + STORE + text.slice(column - 1);
  }
  const repaired = parseTestFile(lines.join(""), fileName, options);
  if (repaired.testFile === undefined) return [...errors];
  const uncalled = analyze(repaired.testFile).filter((e) =>
    UNCALLED.test(e.message),
  );
  const shift = (line: number, column: number): number =>
    STORE.length *
    bare.filter((e) => e.line === line && e.column < column).length;
  return errors.map((e) => {
    const name = NO_ASSIGNMENT.exec(e.message)?.[1]?.toUpperCase();
    if (name === undefined) return e;
    const end = e.column + shift(e.line, e.column);
    // The last one before the `;`, which an earlier statement cannot be
    const found = uncalled
      .filter(
        (u) =>
          UNCALLED.exec(u.message)![1]!.toUpperCase() === name &&
          u.line === e.line &&
          u.column < end,
      )
      .sort((a, b) => b.column - a.column)[0];
    return found === undefined
      ? e
      : { ...found, column: found.column - shift(e.line, e.column) };
  });
}
