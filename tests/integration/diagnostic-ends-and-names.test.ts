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
    const { errors } = analyze(
      st("  {ELSIF defined\n     (abc) }\n  x := 1;"),
      {
        features: ["+conditional_pragmas"],
      },
    );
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

describe("a name nothing declares", () => {
  const DECLARED = `INTERFACE IfA
METHOD mA : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FbOne
VAR_INPUT inA : INT; END_VAR
METHOD DoIt : INT
VAR_INPUT pA : INT; END_VAR
DoIt := pA;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FuOne : INT
VAR_INPUT pA : INT; END_VAR
FuOne := pA;
END_FUNCTION
TYPE Mode : (On1, Off1); END_TYPE
`;
  const main = (body: string, vars = ""): string =>
    `${DECLARED}PROGRAM Main
VAR f1 : FbOne; i1 : IfA; x : INT; m : Mode; ${vars} END_VAR
${body}
END_PROGRAM
`;
  const messages = (source: string): string[] =>
    analyze(source, { fileName: "m.st" }).errors.map((e) => e.message);

  it.each([
    ["f1(noSuch := 1);", "FbOne has no input or output named noSuch"],
    ["f1(\n\n  noSuch => x);", "FbOne has no input or output named noSuch"],
    ["f1.noMeth();", "Function block 'FbOne' has no method 'noMeth'"],
    ["x := f1\n  .noMeth();", "Function block 'FbOne' has no method 'noMeth'"],
    ["x := i1.noMeth();", "Interface 'IfA' has no method 'noMeth'"],
    [
      "x := f1.DoIt(noSuch := 1);",
      "Method 'DoIt' of 'FbOne' has no parameter named 'noSuch'",
    ],
    [
      "x := FuOne(noSuch := 1);",
      "Function 'FuOne' has no parameter named 'noSuch'",
    ],
    [
      "x := LEN(noSuch := 'a');",
      "Function 'LEN' has no parameter named 'noSuch'",
    ],
    ["Main.noMeth();", "PROGRAM Main has no method or action 'noMeth'"],
    ["m := Mode#noVal;", "'noVal' is not a value of enumeration Mode"],
  ])("%s is told as written", (body, message) => {
    expect(messages(main(body))).toEqual([message]);
  });

  it("is told as written though a variable has it in another spelling", () => {
    expect(messages(main("f1(X := 1);\nx := f1.X();"))).toEqual([
      "FbOne has no input or output named X",
      "Function block 'FbOne' has no method 'X'",
    ]);
  });

  it("is told as written for the owner of an ACTION", () => {
    const source = `${main("x := 1;")}ACTION noOwner.actOne:\nEND_ACTION\n`;
    expect(messages(source)).toEqual([
      "ACTION noOwner.actOne: noOwner is not a PROGRAM or FUNCTION_BLOCK of this program",
    ]);
  });

  it.each([
    ["s : STRING(noLen);", "STRING(noLen)"],
    ["s : WSTRING(noLen);", "WSTRING(noLen)"],
    ["s : ARRAY[0..1] OF STRING(noLen);", "STRING(noLen)"],
  ])("is told as written for the length of %s", (vars, type) => {
    expect(messages(main("x := 1;", vars))).toEqual([
      `The length of ${type} must be an integer constant whose value is known here: 'noLen' is not declared`,
    ]);
  });

  it("is told as written for the bound of an ARRAY and a TYPE's length", () => {
    expect(messages(main("x := 1;", "a : ARRAY[0..noLen] OF INT;"))).toEqual([
      "The bounds of an ARRAY must be integer constants: 'noLen' is not a constant",
    ]);
    expect(
      messages(`TYPE T1 : STRING(noLen); END_TYPE\n${main("x := 1;")}`)[0],
    ).toMatch(/^The length of STRING\(noLen\) .*: 'noLen' is no file-level/);
  });

  it("keeps the declared spelling for a length that names a variable", () => {
    expect(messages(main("x := 1;", "s : STRING(X);"))[0]).toMatch(
      /^The length of STRING\(x\) .*'x' has none$/,
    );
  });
});
