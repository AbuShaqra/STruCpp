// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The syntax tree of an IL body has the places of the IL source, not those of
 * the ST it is converted to.
 */
import { describe, expect, it } from "vitest";
import {
  analyze,
  collectReferences,
  compile,
  findInnermostExpression,
  findNodeAtPosition,
  walkAST,
} from "../../src/index.js";
import type { ASTNode, CompilationUnit } from "../../src/index.js";

const FILE = "m.st";

const LIBRARY = `FUNCTION_BLOCK Fb1
VAR_INPUT k : INT; b : BOOL; END_VAR
END_FUNCTION_BLOCK
`;
const pou = (body: string, head = "PROGRAM Main"): string =>
  `${LIBRARY}${head}
VAR x, y, z : INT; q : BOOL; f : Fb1; a : ARRAY[0..3] OF INT; END_VAR
${body}
END_${head.split(" ")[0]!}
`;

function treeOf(source: string): CompilationUnit {
  const { ast, errors } = analyze(source, { fileName: FILE });
  expect(errors).toEqual([]);
  return ast!;
}

/** The text of `source` a node spans, each line trimmed. */
function textOf(source: string, node: ASTNode | undefined): string {
  if (node === undefined) return "<none>";
  const { startLine, startCol, endLine, endCol } = node.sourceSpan;
  return source
    .split("\n")
    .slice(startLine - 1, endLine)
    .map((line, i, all) =>
      line
        .slice(
          i === 0 ? startCol - 1 : 0,
          i === all.length - 1 ? endCol : undefined,
        )
        .trim(),
    )
    .join(" | ");
}

/** Where the `nth` occurrence of `text` is. */
function placeOf(source: string, text: string, nth = 1): [number, number] {
  let at = -1;
  for (let i = 0; i < nth; i++) at = source.indexOf(text, at + 1);
  expect(at).toBeGreaterThan(-1);
  const before = source.slice(0, at).split("\n");
  return [before.length, before.at(-1)!.length + 1];
}

/** The nodes of `kind`, with their source text. */
function texts(source: string, ast: CompilationUnit, kind: string): string[] {
  const found: string[] = [];
  walkAST(ast, (n) => {
    if (n.kind === kind) found.push(textOf(source, n));
  });
  return found;
}

describe("the tree of an IL body", () => {
  const SOURCE = pou(`  LD   x      (* load *)
  ADD  y
  MUL  3
  ST   a[ y ]
  LD   q
  AND  ( x
  GT   3
  )
  S    q
  CAL  f(k := x,
         b := q)
  LD   x
  LIMIT 1, 5
  ST   y`);

  it("has each operand where the IL writes it", () => {
    const ast = treeOf(SOURCE);
    for (const [text, nth, name] of [
      ["x ", 1, "X"],
      ["y\n", 1, "Y"],
      ["y ]", 1, "Y"],
      ["a[ y ]", 1, "A"],
      ["x,\n", 1, "X"],
      ["q)", 1, "Q"],
    ] as const) {
      const [line, column] = placeOf(SOURCE, text, nth);
      const node = findInnermostExpression(ast, FILE, line, column);
      expect(node?.kind).toBe("VariableExpression");
      expect((node as { name?: string }).name).toBe(name);
      expect(node?.sourceSpan).toMatchObject({
        startLine: line,
        startCol: column,
      });
    }
    const [line, column] = placeOf(SOURCE, "3\n");
    expect(findNodeAtPosition(ast, FILE, line, column)?.kind).toBe(
      "LiteralExpression",
    );
  });

  it("has each statement from its first instruction to its last", () => {
    const ast = treeOf(SOURCE);
    expect(texts(SOURCE, ast, "AssignmentStatement")).toEqual([
      "LD   x      (* load *) | ADD  y | MUL  3 | ST   a[ y ]",
      "S    q",
      "LD   x | LIMIT 1, 5 | ST   y",
    ]);
    expect(texts(SOURCE, ast, "IfStatement")).toEqual([
      "LD   q | AND  ( x | GT   3 | ) | S    q",
    ]);
    expect(texts(SOURCE, ast, "FunctionCallStatement")).toEqual([
      "CAL  f(k := x, | b := q)",
    ]);
    expect(texts(SOURCE, ast, "Argument")).toEqual([
      "k := x",
      "b := q",
      "x",
      "1",
      "5",
    ]);
    const [line, column] = placeOf(SOURCE, "ST   a");
    expect(findNodeAtPosition(ast, FILE, line, column)?.kind).toBe(
      "AssignmentStatement",
    );
  });

  it("gives the references of a name, one for each time it is written", () => {
    const ast = treeOf(SOURCE);
    const places = (name: string): string[] =>
      collectReferences(ast, name, "Main")
        .filter((r) => r.kind !== "VarDeclaration")
        .map((r) => `${r.sourceSpan.startLine}:${r.sourceSpan.startCol}`);
    const at = (text: string, nth = 1): string =>
      placeOf(SOURCE, text, nth).join(":");
    expect(places("q")).toEqual([at("q\n"), at("q\n", 2), at("q)")]);
    expect(collectReferences(ast, "k").at(-1)?.sourceSpan).toMatchObject({
      startLine: placeOf(SOURCE, "k := x")[0],
      startCol: placeOf(SOURCE, "k := x")[1],
    });
  });

  it("tells two uses of a variable in one instruction apart", () => {
    const source = pou(
      "  LD 1\n  LIMIT x, x\n  ST y\n  CAL f(k := z, b := z > z)",
    );
    const columns = (name: string): string[] =>
      collectReferences(treeOf(source), name, "Main")
        .filter((r) => r.kind === "VariableExpression")
        .map((r) => `${r.sourceSpan.startLine}:${r.sourceSpan.startCol}`);
    expect(columns("x")).toEqual(["7:9", "7:12"]);
    expect(columns("z")).toEqual(["9:14", "9:22", "9:26"]);
  });

  it("finds the variable stored to, though a later statement spans it", () => {
    const source = pou("  LD 1\n  ST x\n  ADD 2\n  ST y");
    const ast = treeOf(source);
    const [line, column] = placeOf(source, "x\n");
    expect(findNodeAtPosition(ast, FILE, line, column)).toMatchObject({
      kind: "VariableExpression",
      name: "X",
    });
  });

  it("gives the variables and states of the conversion no place", () => {
    const source = pou(
      "start:\n  LD q\n  JMPC done\n  LD x\n  ST y\n  LD q\n  RETC\n  JMP start\ndone:\n  LD 1\n  ST x",
    );
    const ast = treeOf(source);
    const lines = source.split("\n");
    const names = new Set<string>();
    for (const [i, text] of lines.entries()) {
      for (let column = 1; column <= text.length; column++) {
        const node = findNodeAtPosition(ast, FILE, i + 1, column);
        const { name } = (node ?? {}) as { name?: string };
        if (name !== undefined) names.add(name);
      }
    }
    expect([...names].filter((n) => n.startsWith("__IL_"))).toEqual([]);
    expect(names).toContain("Q");
    expect(
      collectReferences(ast, "__IL_STATE").every(
        (r) => r.sourceSpan.endCol === 0,
      ),
    ).toBe(true);
    const [line, column] = placeOf(source, "x\nEND");
    expect(findNodeAtPosition(ast, FILE, line, column)).toMatchObject({
      name: "X",
    });
  });

  it("names an instance an input operator calls once", () => {
    const source = `FUNCTION_BLOCK Timer
VAR_INPUT IN : BOOL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR t1 : Timer; q : BOOL; END_VAR
  LD q
  IN t1
END_PROGRAM
`;
    const refs = collectReferences(treeOf(source), "t1", "Main");
    expect(refs.map((r) => r.sourceSpan.startLine)).toEqual([5, 7]);
  });

  it.each(["FUNCTION Fn : INT", "FUNCTION_BLOCK G"])(
    "is that of the source in a %s, in a second file and by compile()",
    (head) => {
      const il = pou("  LD x\n  ADD y\n  ST z", head).replace(LIBRARY, "");
      const main = `${LIBRARY}PROGRAM Main\nVAR x : INT; END_VAR\nx := 1;\nEND_PROGRAM\n`;
      const options = {
        fileName: "main.st",
        additionalSources: [{ fileName: FILE, source: il }],
      };
      for (const { ast, errors } of [
        analyze(main, options),
        compile(main, options),
      ]) {
        expect(errors).toEqual([]);
        expect(
          findInnermostExpression(ast!, FILE, ...placeOf(il, "y\n")),
        ).toMatchObject({ kind: "VariableExpression", name: "Y" });
        // The ST body beside it stays where it is
        expect(
          findInnermostExpression(ast!, "main.st", ...placeOf(main, "x := 1")),
        ).toMatchObject({ kind: "VariableExpression", name: "X" });
      }
    },
  );

  it("keeps what follows the body on its last line in place", () => {
    const source =
      "FUNCTION F : INT\nVAR x : INT; END_VAR\n  LD x\n  ST F END_FUNCTION FUNCTION G : INT G := 7; END_FUNCTION\n";
    const ast = treeOf(source);
    const [line, column] = placeOf(source, "7;");
    expect(findNodeAtPosition(ast, FILE, line, column)?.kind).toBe(
      "LiteralExpression",
    );
  });

  it("places an error at an argument's own column", () => {
    const { errors } = analyze(
      pou("  LD 1\n  ST x\n  CAL f(k := 1,\n        noSuch := x)"),
      { fileName: FILE },
    );
    expect(errors.map((e) => [e.line, e.column, e.message])).toEqual([
      [9, 9, "Fb1 has no input or output named noSuch"],
    ]);
  });
});
