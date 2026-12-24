// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The names written in the sources of a compilation unit, with their places.
 *
 * The AST holds some names as text without a place (a FOR variable, a member,
 * the names behind EXTENDS and IMPLEMENTS) or replaces them by their value (a
 * constant in an ARRAY bound). Editor queries find these in the tokens.
 */

import type { IToken } from "chevrotain";
import type {
  ASTNode,
  CompilationUnit,
  VariableExpression,
} from "./frontend/ast.js";
import type { SourceSpan } from "./types.js";

/**
 * What a name stands for where it is written:
 *   - "member": behind a dot (`f.k`, `E.A`)
 *   - "argument": the left side of `:=` or `=>` in parentheses (`f(k := 1)`)
 *   - "base": behind EXTENDS or IMPLEMENTS
 *   - "value": read or written in an expression, a bound or a FOR header
 *   - "name": anything else, as a declared name
 */
export type NameRole = "member" | "argument" | "base" | "value" | "name";

/** A name the AST has no node of its own for. */
export interface NameReference extends ASTNode {
  kind: "NameReference";
  name: string;
  role: NameRole;
}

export interface SourceName {
  /** Upper-cased. */
  name: string;
  role: NameRole;
  sourceSpan: SourceSpan;
  /** Set on a member of the block itself: `THIS^.k`, `SUPER^.k`. */
  ofSelf?: true;
}

const tokensOf = new WeakMap<
  CompilationUnit,
  ReadonlyMap<string, readonly IToken[]>
>();
const namesByUnit = new WeakMap<CompilationUnit, readonly SourceName[]>();

/** Keep the tokens of each file `ast` was built from. */
export function recordSourceTokens(
  ast: CompilationUnit,
  tokensByFile: ReadonlyMap<string, readonly IToken[]>,
): void {
  tokensOf.set(ast, tokensByFile);
}

/** The tokens of each file `ast` was built from. */
export function sourceTokens(
  ast: CompilationUnit,
): ReadonlyMap<string, readonly IToken[]> {
  return tokensOf.get(ast) ?? new Map();
}

/** The names in the sources of `ast`, in order; none for a tree built without them. */
export function sourceNames(ast: CompilationUnit): readonly SourceName[] {
  const known = namesByUnit.get(ast);
  if (known !== undefined) return known;
  const names = [...sourceTokens(ast)].flatMap(([file, tokens]) =>
    namesInTokens(file, tokens),
  );
  namesByUnit.set(ast, names);
  return names;
}

/** Give each name of `ast` the place `moved` gives for its own; undefined drops it. */
export function moveSourceNames(
  ast: CompilationUnit,
  moved: (span: SourceSpan) => SourceSpan | undefined,
): void {
  namesByUnit.set(
    ast,
    sourceNames(ast).flatMap((name) => {
      const sourceSpan = moved(name.sourceSpan);
      return sourceSpan === undefined ? [] : [{ ...name, sourceSpan }];
    }),
  );
}

const NAME = /^[A-Z_]\w*$/i;

/** Tokens a name behind them is a value after. */
const BEFORE_VALUE: ReadonlySet<string> = new Set([
  "FOR",
  "TO",
  "BY",
  "Assign",
  "LBracket",
  "DoubleDot",
]);

function namesInTokens(file: string, tokens: readonly IToken[]): SourceName[] {
  const names: SourceName[] = [];
  /** The open brackets: whether each one's names are values. */
  const open: Array<{ paren: boolean; values: boolean }> = [];
  /** Inside the list behind EXTENDS or IMPLEMENTS. */
  let inBases = false;
  for (const [i, token] of tokens.entries()) {
    const type = token.tokenType.name;
    const before = tokens[i - 1]?.tokenType.name;
    if (type === "LParen" || type === "LBracket") {
      // `e : (A, B)` declares its names
      const paren = type === "LParen";
      open.push({ paren, values: !(paren && before === "Colon") });
      continue;
    }
    if (type === "RParen" || type === "RBracket") {
      open.pop();
      continue;
    }
    if (type === "EXTENDS" || type === "IMPLEMENTS") {
      inBases = true;
      continue;
    }
    if (type === "Comma" || type === "Dot") continue;
    // No bracket spans statements: one left open by an error ends here
    if (type === "Semicolon") open.length = 0;
    const member = before === "Dot" && followsName(tokens, i - 2);
    if (type !== "Identifier" && !(member && NAME.test(token.image))) {
      inBases = false;
      continue;
    }
    if (inBases && before !== "Comma" && before !== "Dot") {
      inBases = before === "EXTENDS" || before === "IMPLEMENTS";
    }
    const bracket = open.at(-1);
    const after = tokens[i + 1]?.tokenType.name;
    let role: NameRole = "name";
    if (inBases) role = "base";
    else if (member) role = "member";
    else if (
      bracket?.paren === true &&
      bracket.values &&
      (after === "Assign" || after === "OutputAssign")
    ) {
      role = "argument";
    } else if (
      bracket?.values === true ||
      (before !== undefined && BEFORE_VALUE.has(before))
    ) {
      role = "value";
    }
    names.push({
      name: token.image.toUpperCase(),
      role,
      sourceSpan: {
        file,
        startLine: token.startLine ?? 0,
        endLine: token.endLine ?? 0,
        startCol: token.startColumn ?? 0,
        endCol: token.endColumn ?? 0,
      },
      ...(member && behindSelf(tokens, i - 2) ? { ofSelf: true } : {}),
    });
  }
  return names;
}

/** Whether `tokens[i]` ends something a member can be taken of: not so for the dot of `.global`. */
function followsName(tokens: readonly IToken[], i: number): boolean {
  const token = tokens[i];
  if (token === undefined) return false;
  const type = token.tokenType.name;
  return (
    type === "RParen" ||
    type === "RBracket" ||
    type === "Caret" ||
    type === "Identifier" ||
    type === "THIS" ||
    type === "SUPER" ||
    tokens[i - 1]?.tokenType.name === "Dot"
  );
}

function behindSelf(tokens: readonly IToken[], i: number): boolean {
  const at = tokens[i]?.tokenType.name === "Caret" ? i - 1 : i;
  return ["THIS", "SUPER"].includes(tokens[at]?.image.toUpperCase() ?? "");
}

/** The AST node a query gives for a name without one. */
export function nodeOfName(
  found: SourceName,
): VariableExpression | NameReference {
  const { name, role } = found;
  const sourceSpan = { ...found.sourceSpan };
  return role === "value"
    ? {
        kind: "VariableExpression",
        sourceSpan,
        name,
        subscripts: [],
        fieldAccess: [],
        isDereference: false,
      }
    : { kind: "NameReference", sourceSpan, name, role };
}
