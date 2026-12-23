// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A bare `NULL` where an enumeration value or a global of the sources or an
 * inherited variable has that name (feature contextual_keyword_names): the
 * declared name hides the null reference. A variable of the POU itself is
 * settled from the tokens (keyword-names.ts), and a library's value is taken
 * only where its enumeration is needed (type-checker.ts).
 */

import type {
  ASTNode,
  CompilationUnit,
  FunctionBlockDeclaration,
  LiteralExpression,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import { blockNamed } from "../frontend/declaration-index.js";
import type { LibraryFBEntry } from "../library/library-manifest.js";
import type { CompileError } from "../types.js";
import { walkAST } from "../ast-utils.js";

type LibraryBlockLookup = (
  upper: string,
  fromLibrary?: string,
  fromBlock?: string,
) => (LibraryFBEntry & { library: string }) | undefined;

const isNull = (name: string): boolean => name.toUpperCase() === "NULL";

const declaresNull = (blocks: readonly VarBlock[]): boolean =>
  blocks.some((b) => b.declarations.some((d) => d.names.some(isNull)));

/** Whether a value of an enumeration or a global of the sources is named `Null`. */
function isOuterName(unit: CompilationUnit): boolean {
  return (
    unit.types.some(
      (t) =>
        t.qualifiedOnly !== true &&
        t.definition.kind === "EnumDefinition" &&
        t.definition.members.some((m) => isNull(m.name)),
    ) ||
    declaresNull(unit.globalVarBlocks) ||
    unit.configurations.some((c) => declaresNull(c.varBlocks))
  );
}

/** Whether a base block of `fb` has a variable or PROPERTY named `Null`. */
function inheritsNull(
  unit: CompilationUnit,
  fb: FunctionBlockDeclaration,
  libraryBlock: LibraryBlockLookup,
): boolean {
  const seen = new Set<string>();
  let base = fb.extends?.toUpperCase();
  let library: string | undefined;
  let from: string | undefined;
  while (base !== undefined && !seen.has(base)) {
    seen.add(base);
    const source = from === undefined ? blockNamed(unit, base) : undefined;
    if (source !== undefined) {
      if (
        declaresNull(source.varBlocks) ||
        source.properties.some((p) => isNull(p.name))
      ) {
        return true;
      }
      base = source.extends?.toUpperCase();
      continue;
    }
    const block = libraryBlock(base, library, from);
    if (block === undefined) return false;
    if (
      [
        ...block.inputs,
        ...block.outputs,
        ...block.inouts,
        ...(block.locals ?? []),
        ...(block.properties ?? []),
      ].some((v) => isNull(v.name))
    ) {
      return true;
    }
    library = block.library;
    from = base;
    base = block.extends?.toUpperCase();
  }
  return false;
}

/** Makes each bare NULL under `root` the variable or value of that name. */
function nameNulls(root: ASTNode): void {
  walkAST(root, (node) => {
    if (node.kind !== "LiteralExpression") return undefined;
    const literal = node as LiteralExpression;
    if (literal.literalType !== "NULL") return undefined;
    const variable: Omit<VariableExpression, "sourceSpan"> = {
      kind: "VariableExpression",
      name: literal.rawValue,
      subscripts: [],
      fieldAccess: [],
      isDereference: false,
    };
    const open: Partial<LiteralExpression> = literal;
    delete open.literalType;
    delete open.value;
    delete open.rawValue;
    Object.assign(node, variable);
    return undefined;
  });
}

/** Settles each bare NULL of `unit` that a declared name hides. Refuses nothing. */
export function nameDeclaredNulls(
  unit: CompilationUnit,
  libraryBlock: LibraryBlockLookup,
): CompileError[] {
  if (isOuterName(unit)) {
    nameNulls(unit);
    return [];
  }
  for (const fb of unit.functionBlocks) {
    const own = fb.properties.some((p) => isNull(p.name));
    if (own || inheritsNull(unit, fb, libraryBlock)) nameNulls(fb);
  }
  return [];
}
