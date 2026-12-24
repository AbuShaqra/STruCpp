// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Where a diagnostic ends, and how it spells the names it quotes.
 */
import { describe, expect, it } from "vitest";
import { analyze, parse, parseTestFile } from "../../src/index.js";
import { formatDiagnostic } from "../../src/diagnostic-formatter.js";
import type { CompileError } from "../../src/types.js";

const place = (d: CompileError | undefined): unknown[] => [
  d?.line,
  d?.column,
  d?.endLine,
  d?.endColumn,
];
const refusedPragma = (list: readonly CompileError[]): unknown[] =>
  place(list.find((e) => /^Conditional compilation/.test(e.message)));

describe("the end of an error over several lines", () => {
  const PRAGMA = "{IF defined\n     (abc) }";
  const st = (body: string): string =>
    `PROGRAM Main\nVAR x : INT; END_VAR\n${body}\nEND_PROGRAM\n`;

  it("is on the line the pragma ends on, in an ST body", () => {
    const source = st(`  ${PRAGMA}\n  x := 1;`);
    const errors = analyze(source, { fileName: "a.st" }).errors;
    expect(refusedPragma(errors)).toEqual([3, 3, 4, 13]);
    expect(refusedPragma(parse(source).errors)).toEqual([3, 3, 4, 13]);
  });

  it.each([
    ["CR LF", "\r\n"],
    ["a lone CR", "\r"],
  ])("counts %s as one line end", (_name, end) => {
    const source = st(`  ${PRAGMA}\n  x := 1;`).replace(/\n/g, end);
    expect(refusedPragma(analyze(source).errors)).toEqual([3, 3, 4, 13]);
  });

  it("is found in an IL body, in a second file and in a test file", () => {
    const il = st(`  LD 1\n  ${PRAGMA}\n  ST x`);
    expect(refusedPragma(analyze(il).errors)).toEqual([4, 3, 5, 13]);
    const second = analyze(st("  x := 1;"), {
      fileName: "a.st",
      additionalSources: [
        {
          fileName: "b.st",
          source: `FUNCTION F : INT\n  ${PRAGMA}\n  F := 1;\nEND_FUNCTION\n`,
        },
      ],
    });
    expect(refusedPragma(second.errors)).toEqual([2, 3, 3, 13]);
    const test = parseTestFile(`TEST 't'\n  ${PRAGMA}\nEND_TEST\n`, "t.st");
    expect(refusedPragma(test.errors)).toEqual([2, 3, 3, 13]);
  });

  it("is that of the directive where conditional pragmas are read", () => {
    const { errors } = analyze(st("  {ELSIF defined\n     (abc) }\n  x := 1;"), {
      features: ["+conditional_pragmas"],
    });
    expect(place(errors[0])).toEqual([3, 3, 4, 13]);
  });

  it("stays on the line of an error on one line, and of an IL pragma its own column", () => {
    const one = analyze(st("  {IF defined (abc)}\n  x := 1;")).errors;
    expect(refusedPragma(one)).toEqual([3, 3, undefined, 21]);
    const il = analyze(st("  LD 1\n  {IF defined (abc)}\n  ST x")).errors;
    expect(refusedPragma(il)).toEqual([4, 3, undefined, 21]);
  });

  it("is the column behind a pragma that is ignored, which is underlined whole", () => {
    for (const body of ["  {foo}\n  x := 1;", "  LD 1\n  {foo}\n  ST x"]) {
      const source = st(body);
      const found = analyze(source, { fileName: "a.st" }).warnings.find((w) =>
        w.message.startsWith("Pragma ignored"),
      )!;
      expect(found.endColumn).toBe(8);
      const text = formatDiagnostic(found, new Map([["a.st", source]]), {
        color: false,
      });
      expect(text).toContain("^~~~~");
      expect(text).not.toContain("^~~~~~");
    }
  });
});
