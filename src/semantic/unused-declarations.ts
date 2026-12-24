// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Declarations no PROGRAM reaches (feature `unused_declarations`). TwinCAT
 * does not compile them, so their errors are warnings and those with errors
 * are left out of the C++.
 */

import type { ASTNode, CompilationUnit, EnumMember } from "../frontend/ast.js";
import type { CompileError, SourceSpan } from "../types.js";

/** A top-level declaration, or a whole global variable list. */
export interface UnusedDeclaration {
  /** What the diagnostics call it: `FUNCTION_BLOCK 'FB1'`. */
  text: string;
  /** Its upper-case names; a global list has its own and its variables'. */
  names: ReadonlySet<string>;
  spans: readonly SourceSpan[];
  /** Every word written in it, upper-cased. */
  words: ReadonlySet<string>;
}

const KEYWORDS: Readonly<Record<string, string>> = {
  FunctionDeclaration: "FUNCTION",
  FunctionBlockDeclaration: "FUNCTION_BLOCK",
  InterfaceDeclaration: "INTERFACE",
  TypeDeclaration: "TYPE",
};

/** Calls `visit` with every object and text below `roots`, source places left out. */
function eachValue(
  roots: readonly unknown[],
  visit: (value: string | object) => void,
): void {
  const seen = new Set<object>();
  const pending: unknown[] = [...roots];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === "string") {
      visit(value);
    } else if (typeof value === "object" && value !== null) {
      if (seen.has(value) || "startLine" in value) continue;
      seen.add(value);
      visit(value);
      pending.push(...(Object.values(value) as unknown[]));
    }
  }
}

/** Every identifier in the names, types and texts below `roots`, upper-cased. */
function wordsOf(roots: readonly unknown[]): Set<string> {
  const words = new Set<string>();
  eachValue(roots, (value) => {
    if (typeof value !== "string") return;
    for (const word of value.match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? []) {
      words.add(word.toUpperCase());
    }
  });
  return words;
}

/** The values of the enumerations `nodes` make global: a TYPE's, and inline ones of its fields or a global list. */
function globalEnumValues(nodes: readonly ASTNode[]): string[] {
  const values: string[] = [];
  const holders = nodes.filter(
    (n) => n.kind === "TypeDeclaration" || n.kind === "VarBlock",
  );
  eachValue(holders, (value) => {
    if (
      typeof value === "object" &&
      (value as Partial<EnumMember>).kind === "EnumMember"
    ) {
      values.push((value as EnumMember).name);
    }
  });
  return values;
}

/** The identifiers of `text`, as roots for {@link unusedDeclarations}. */
export function wordsInText(text: string): string[] {
  return [...wordsOf([text])];
}

interface Candidate extends UnusedDeclaration {
  nodes: readonly ASTNode[];
  /** Carries `{attribute 'linkalways'}`: used without being named. */
  linkAlways: boolean;
}

function candidates(ast: CompilationUnit): Candidate[] {
  const found: Candidate[] = [];
  const add = (
    text: string,
    names: readonly string[],
    nodes: readonly ASTNode[],
  ): void => {
    found.push({
      text,
      // An enumeration's values are reached without its name
      names: new Set(
        [...names, ...globalEnumValues(nodes)].map((n) => n.toUpperCase()),
      ),
      nodes,
      linkAlways: nodes.some(
        (n) => (n as { linkAlways?: true }).linkAlways === true,
      ),
      spans: nodes.map((n) => n.sourceSpan),
      words: wordsOf(nodes),
    });
  };
  for (const d of [
    ...ast.functions,
    ...ast.functionBlocks,
    ...ast.interfaces,
    ...ast.types,
  ]) {
    const upper = d.name.toUpperCase();
    const actions =
      d.kind === "FunctionBlockDeclaration"
        ? ast.actions.filter((a) => a.owner?.toUpperCase() === upper)
        : [];
    add(`${KEYWORDS[d.kind] ?? d.kind} '${d.name}'`, [d.name], [d, ...actions]);
  }
  const lists = new Map<string, CompilationUnit["globalVarBlocks"]>();
  for (const block of ast.globalVarBlocks) {
    if (block.globalListName === undefined) continue;
    const upper = block.globalListName.toUpperCase();
    lists.set(upper, [...(lists.get(upper) ?? []), block]);
  }
  for (const blocks of lists.values()) {
    const name = blocks[0]!.globalListName!;
    const variables = blocks.flatMap((b) =>
      b.declarations.flatMap((d) => d.names),
    );
    add(`global variable list '${name}'`, [name, ...variables], blocks);
  }
  return found;
}

/**
 * The declarations of `ast` that neither its PROGRAMs, its CONFIGURATIONs, its
 * unnamed global variables, its `linkalways` declarations nor `roots` name,
 * directly or through others. Any mention counts, so a declaration sharing a
 * local's name counts as used.
 */
export function unusedDeclarations(
  ast: CompilationUnit,
  roots: readonly string[],
): UnusedDeclaration[] {
  const all = candidates(ast);
  const byName = new Map<string, Candidate[]>();
  for (const c of all) {
    for (const name of c.names) {
      const list = byName.get(name);
      if (list === undefined) byName.set(name, [c]);
      else list.push(c);
    }
  }
  const programs = new Set(ast.programs.map((p) => p.name.toUpperCase()));
  const pending = [
    ...roots.map((r) => r.toUpperCase()),
    ...wordsOf([
      ast.programs,
      ast.configurations,
      ast.globalVarBlocks.filter((b) => b.globalListName === undefined),
      ast.actions.filter(
        (a) => a.owner === undefined || programs.has(a.owner.toUpperCase()),
      ),
    ]),
  ];
  const used = new Set(all.filter((c) => c.linkAlways));
  for (const c of used) pending.push(...c.words);
  while (pending.length > 0) {
    for (const c of byName.get(pending.pop()!) ?? []) {
      if (used.has(c)) continue;
      used.add(c);
      pending.push(...c.words);
    }
  }
  return all.filter((c) => !used.has(c));
}

/** `ast` without the declarations of `left`. */
export function withoutDeclarations(
  ast: CompilationUnit,
  left: readonly UnusedDeclaration[],
): void {
  const nodes = new Set<ASTNode>(left.flatMap((d) => (d as Candidate).nodes));
  const stays = (n: ASTNode): boolean => !nodes.has(n);
  ast.functions = ast.functions.filter(stays);
  ast.functionBlocks = ast.functionBlocks.filter(stays);
  ast.interfaces = ast.interfaces.filter(stays);
  ast.types = ast.types.filter(stays);
  ast.globalVarBlocks = ast.globalVarBlocks.filter(stays);
  ast.actions = ast.actions.filter(stays);
}

/** The declaration of `unused` that `error` is reported in. */
export function declarationAt(
  unused: readonly UnusedDeclaration[],
  error: CompileError,
  primaryFile: string,
): UnusedDeclaration | undefined {
  if (error.line <= 0) return undefined;
  const file = error.file ?? primaryFile;
  return unused.find((d) =>
    d.spans.some(
      (s) =>
        (s.file ?? primaryFile) === file &&
        s.startLine <= error.line &&
        error.line <= s.endLine,
    ),
  );
}

/** `from` and the other `unused` declarations that name one of them. */
export function withDependents(
  from: ReadonlySet<UnusedDeclaration>,
  unused: readonly UnusedDeclaration[],
): Set<UnusedDeclaration> {
  const result = new Set(from);
  for (let size = -1; size !== result.size; ) {
    size = result.size;
    const names = new Set([...result].flatMap((d) => [...d.names]));
    for (const d of unused) {
      if (!result.has(d) && [...d.words].some((w) => names.has(w))) {
        result.add(d);
      }
    }
  }
  return result;
}
