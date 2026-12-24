// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `{attribute 'qualified_only'}` on a TYPE enumeration or a top-level
 * VAR_GLOBAL block: its members are reached only through their qualified
 * name and not through the unqualified global namespace.
 * `{attribute 'strict'}` on a TYPE enumeration: it takes its own values only
 * and no arithmetic.
 * `{attribute 'linkalways'}` on a POU or a top-level VAR_GLOBAL block: it is
 * compiled though no PROGRAM uses it.
 * `{attribute 'enable_dynamic_creation'}` on a FUNCTION_BLOCK or TYPE: `__NEW`
 * may create it.
 */

import type { IToken } from "chevrotain";
import type {
  ASTNode,
  CompilationUnit,
  TypeDeclaration,
  VarBlock,
} from "../frontend/ast.js";
import { pragmaSourceText } from "../frontend/lexer.js";
import { blockCommentEnd } from "../frontend/block-comments.js";

const QUALIFIED_ONLY = /^\{\s*attribute\s+'qualified_only'\s*\}$/i;

/** True when `text` is an `{attribute 'qualified_only'}` pragma. */
export function isQualifiedOnlyAttribute(text: string): boolean {
  return QUALIFIED_ONLY.test(text);
}

const STRICT = /^\{\s*attribute\s+'strict'\s*\}$/i;

const DYNAMIC_CREATION = /^\{\s*attribute\s+'enable_dynamic_creation'\s*\}$/i;

const LINK_ALWAYS = /^\{\s*attribute\s+'linkalways'\s*\}$/i;

/** One attribute position in a source file. */
export interface QualifiedOnlyPragma {
  file: string;
  startOffset: number;
  endOffset: number;
  startLine: number;
  startColumn: number;
}

/** The `{attribute 'strict'}` pragmas among a file's pragma tokens. */
export function strictEnumPragmas(
  pragmas: ReadonlyArray<IToken>,
  source: string,
  file: string,
): QualifiedOnlyPragma[] {
  return attributePragmas(pragmas, source, file, (text) => STRICT.test(text));
}

/** The `{attribute 'linkalways'}` pragmas among a file's pragma tokens. */
export function linkAlwaysPragmas(
  pragmas: ReadonlyArray<IToken>,
  source: string,
  file: string,
): QualifiedOnlyPragma[] {
  return attributePragmas(pragmas, source, file, (text) =>
    LINK_ALWAYS.test(text),
  );
}

/** The `{attribute 'enable_dynamic_creation'}` pragmas among a file's pragma tokens. */
export function dynamicCreationPragmas(
  pragmas: ReadonlyArray<IToken>,
  source: string,
  file: string,
): QualifiedOnlyPragma[] {
  return attributePragmas(pragmas, source, file, (text) =>
    DYNAMIC_CREATION.test(text),
  );
}

/** The qualified-only attributes among a file's pragma tokens. */
export function qualifiedOnlyPragmas(
  pragmas: ReadonlyArray<IToken>,
  source: string,
  file: string,
): QualifiedOnlyPragma[] {
  return attributePragmas(pragmas, source, file, isQualifiedOnlyAttribute);
}

function attributePragmas(
  pragmas: ReadonlyArray<IToken>,
  source: string,
  file: string,
  matches: (text: string) => boolean,
): QualifiedOnlyPragma[] {
  const out: QualifiedOnlyPragma[] = [];
  for (const tok of pragmas) {
    const text = pragmaSourceText(tok, source);
    if (!matches(text)) continue;
    out.push({
      file,
      startOffset: tok.startOffset,
      endOffset: tok.startOffset + tok.image.length,
      startLine: tok.startLine ?? 1,
      startColumn: tok.startColumn ?? 1,
    });
  }
  return out;
}

/**
 * Strip whitespace, block comments (nested ones included), line comments and intervening pragmas from text between a pragma and a
 * declaration.
 */
function stripTrivia(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const commentEnd = blockCommentEnd(text, i);
    if (commentEnd !== undefined) {
      i = commentEnd < 0 ? text.length : commentEnd;
      continue;
    }
    if (text.startsWith("//", i)) {
      const end = text.indexOf("\n", i + 2);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (text.charAt(i) === "{") {
      const end = text.indexOf("}", i + 1);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (/\s/.test(text.charAt(i))) {
      i++;
      continue;
    }
    out += text.charAt(i);
    i++;
  }
  return out;
}

/** Absolute offset of a 1-based line and column in `source`. */
function offsetOf(source: string, line: number, column: number): number {
  let currentLine = 1;
  for (let i = 0; i < source.length; i++) {
    if (currentLine === line) return i + column - 1;
    if (source.charAt(i) === "\n") currentLine++;
  }
  return source.length;
}

/**
 * `TYPE E : (A, B) := B;`: B is in scope in its own declaration, but not in
 * the bare global namespace the later passes read, so write it as `E.B`.
 */
function qualifyOwnDefault(type: TypeDeclaration): void {
  const value = type.defaultValue;
  if (
    type.definition.kind !== "EnumDefinition" ||
    value?.kind !== "VariableExpression" ||
    value.fieldAccess.length > 0 ||
    value.subscripts.length > 0 ||
    value.isDereference
  ) {
    return;
  }
  const member = value.name;
  const upper = member.toUpperCase();
  if (!type.definition.members.some((m) => m.name.toUpperCase() === upper)) {
    return;
  }
  value.name = type.name;
  value.fieldAccess = [member];
  value.accessChain = [{ kind: "field", name: member }];
}

/** Whether the file `ast` declares VAR_GLOBAL blocks only, as a global variable list does. */
function holdsOnlyGlobals(ast: CompilationUnit): boolean {
  return (
    ast.programs.length === 0 &&
    ast.functions.length === 0 &&
    ast.functionBlocks.length === 0 &&
    ast.interfaces.length === 0 &&
    ast.configurations.length === 0 &&
    ast.actions.length === 0 &&
    ast.types.every((t) => t.inline !== undefined)
  );
}

/**
 * Mark each TYPE enumeration an attribute immediately precedes with
 * `qualifiedOnly`, and each top-level VAR_GLOBAL block. With `namedLists`
 * (feature named_global_lists) a file of nothing but VAR_GLOBAL blocks is one
 * list, whose blocks after the marked one have the attribute too.
 */
export function markQualifiedOnly(
  ast: CompilationUnit,
  pragmas: readonly QualifiedOnlyPragma[],
  source: string,
  tokens: ReadonlyArray<IToken> = [],
  namedLists = false,
): Set<number> {
  const wholeList = namedLists && holdsOnlyGlobals(ast);
  return markDeclarations(ast, pragmas, source, tokens, {
    type: (type) => {
      type.qualifiedOnly = true;
      qualifyOwnDefault(type);
    },
    block: (block) => {
      block.qualifiedOnly = true;
      if (!wholeList) return;
      const from = ast.globalVarBlocks.indexOf(block);
      for (const later of ast.globalVarBlocks.slice(from)) {
        if (
          later.blockType === "VAR_GLOBAL" &&
          later.sourceSpan.file === block.sourceSpan.file
        ) {
          later.qualifiedOnly = true;
        }
      }
    },
  });
}

/** Mark each TYPE enumeration such an attribute precedes with `strictEnum`. */
export function markStrictEnums(
  ast: CompilationUnit,
  pragmas: readonly QualifiedOnlyPragma[],
  source: string,
  tokens: ReadonlyArray<IToken> = [],
): Set<number> {
  return markDeclarations(ast, pragmas, source, tokens, {
    type: (type) => {
      if (type.definition.kind === "EnumDefinition") type.strictEnum = true;
    },
  });
}

/**
 * Mark each POU and top-level VAR_GLOBAL block such an attribute precedes with
 * `linkAlways`. A PROGRAM is compiled anyway, so there it only counts.
 */
export function markLinkAlways(
  ast: CompilationUnit,
  pragmas: readonly QualifiedOnlyPragma[],
  source: string,
): Set<number> {
  const mark = (node: { linkAlways?: true }) => (): void => {
    node.linkAlways = true;
  };
  return markDeclarations(ast, pragmas, source, [], {
    pous: [
      ...ast.programs.map((node) => ({ node, mark: (): void => {} })),
      ...ast.functions.map((node) => ({ node, mark: mark(node) })),
      ...ast.functionBlocks.map((node) => ({ node, mark: mark(node) })),
    ],
    block: (block) => {
      block.linkAlways = true;
    },
  });
}

/** Mark each FUNCTION_BLOCK and TYPE such an attribute precedes with `dynamicCreation`. */
export function markDynamicCreation(
  ast: CompilationUnit,
  pragmas: readonly QualifiedOnlyPragma[],
  source: string,
  tokens: ReadonlyArray<IToken>,
): Set<number> {
  const other = (node: ASTNode) => ({ node, mark: (): void => {} });
  return markDeclarations(ast, pragmas, source, tokens, {
    type: (type) => {
      type.dynamicCreation = true;
    },
    pous: [
      ...ast.programs.map(other),
      ...ast.functions.map(other),
      ...ast.functionBlocks.map((node) => ({
        node,
        mark: (): void => {
          node.dynamicCreation = true;
        },
      })),
    ],
  });
}

/** Mark what each attribute stands before; the offsets of those that count. */
function markDeclarations(
  ast: CompilationUnit,
  pragmas: readonly QualifiedOnlyPragma[],
  source: string,
  tokens: ReadonlyArray<IToken>,
  marks: {
    type?: (type: TypeDeclaration) => void;
    block?: (block: VarBlock) => void;
    pous?: ReadonlyArray<{ node: ASTNode; mark: () => void }>;
  },
): Set<number> {
  const applied = new Set<number>();
  if (pragmas.length === 0) return applied;
  type Candidate = {
    kind: "type" | "block" | "pou";
    file: string;
    start: number;
    mark: () => void;
  };
  const candidates: Candidate[] = [];
  for (const { node, mark } of marks.pous ?? []) {
    candidates.push({
      kind: "pou",
      file: node.sourceSpan.file ?? "",
      start: offsetOf(
        source,
        node.sourceSpan.startLine,
        node.sourceSpan.startCol,
      ),
      mark,
    });
  }
  const markType = marks.type;
  for (const type of markType === undefined ? [] : ast.types) {
    if (type.inline?.owner !== undefined) continue;
    candidates.push({
      kind: "type",
      file: type.sourceSpan.file ?? "",
      start: offsetOf(
        source,
        type.sourceSpan.startLine,
        type.sourceSpan.startCol,
      ),
      mark: () => markType?.(type),
    });
  }
  const markBlock = marks.block;
  for (const block of ast.globalVarBlocks) {
    if (block.blockType !== "VAR_GLOBAL") continue;
    candidates.push({
      kind: "block",
      file: block.sourceSpan.file ?? "",
      start: offsetOf(
        source,
        block.sourceSpan.startLine,
        block.sourceSpan.startCol,
      ),
      mark: () => markBlock?.(block),
    });
  }
  candidates.sort((a, b) => a.start - b.start);
  for (const pragma of pragmas) {
    const next = candidates.find(
      (c) => c.file === pragma.file && c.start >= pragma.endOffset,
    );
    if (next === undefined) continue;
    const between = stripTrivia(source.slice(pragma.endOffset, next.start));
    if (between === "") {
      next.mark();
      applied.add(pragma.startOffset);
    } else if (next.kind === "type" && /^TYPE$/i.test(between)) {
      const endToken = tokens.find(
        (t) =>
          t.startOffset > next.start && t.image.toUpperCase() === "END_TYPE",
      );
      const end = endToken?.startOffset ?? Infinity;
      for (const candidate of candidates) {
        if (
          candidate.kind === "type" &&
          candidate.file === pragma.file &&
          candidate.start >= next.start &&
          candidate.start < end
        ) {
          candidate.mark();
          applied.add(pragma.startOffset);
        }
      }
    }
  }
  return applied;
}
