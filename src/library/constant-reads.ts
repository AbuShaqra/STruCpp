// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The names the constant expressions of a library read: ARRAY bounds, string
 * lengths, subrange limits, enumeration values, constants and TYPE defaults.
 * The compile replaces them by their values, so no C++ names them.
 */
import type {
  ASTNode,
  CompilationUnit,
  EnumMember,
  Expression,
  SubrangeDefinition,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";

/** Upper-cased library name → upper-cased names, as `LIST.x` where written so. */
export type ConstantReads = ReadonlyMap<string, ReadonlySet<string>>;

/** The expressions of `node` itself that must be constant, and the names given as text. */
function constantParts(node: ASTNode): {
  expressions: Array<Expression | undefined>;
  names: Array<number | string | undefined>;
} {
  switch (node.kind) {
    case "TypeReference": {
      const t = node as TypeReference;
      return {
        expressions: [
          t.lengthExpression,
          t.elementLengthExpression,
          ...(t.unresolvedArray?.dimensions ?? []).flatMap((d) => [
            d.start,
            d.end,
          ]),
        ],
        names: [t.maxLength, t.elementMaxLength],
      };
    }
    case "ArrayDimension": {
      const d = node as ASTNode & { start?: Expression; end?: Expression };
      return { expressions: [d.start, d.end], names: [] };
    }
    case "SubrangeDefinition": {
      const s = node as SubrangeDefinition;
      return { expressions: [s.lowerBound, s.upperBound], names: [] };
    }
    case "EnumMember":
      return { expressions: [(node as EnumMember).value], names: [] };
    case "TypeDeclaration":
      return {
        expressions: [(node as TypeDeclaration).defaultValue],
        names: [],
      };
    case "VarBlock": {
      const block = node as VarBlock;
      return {
        expressions: block.isConstant
          ? block.declarations.map((d) => d.initialValue)
          : [],
        names: [],
      };
    }
    default:
      return { expressions: [], names: [] };
  }
}

/** The names the constant expressions of `ast` read, before they are replaced by their values. */
export function constantReads(
  ast: CompilationUnit,
  ownerOf: (node: ASTNode) => string | undefined,
): ConstantReads {
  const reads = new Map<string, Set<string>>();
  for (const root of [
    ...ast.types,
    ...ast.interfaces.filter((i) => i.library === undefined),
    ...ast.functions,
    ...ast.functionBlocks,
    ...ast.programs,
    ...ast.globalVarBlocks,
  ]) {
    const library = ownerOf(root)?.toUpperCase();
    if (library === undefined) continue;
    const names = reads.get(library) ?? new Set<string>();
    reads.set(library, names);
    const locals = new Set<string>();
    if (root.kind !== "VarBlock") {
      walkAST(root, (node) => {
        if (node.kind !== "VarBlock") return;
        const block = node as VarBlock;
        if (block.blockType === "VAR_EXTERNAL") return;
        for (const d of block.declarations) {
          for (const n of d.names) locals.add(n.toUpperCase());
        }
      });
    }
    walkAST(root, (node) => {
      const { expressions, names: written } = constantParts(node);
      for (const name of written) {
        if (typeof name !== "string") continue;
        const upper = name.toUpperCase();
        if (!locals.has(upper.split(".")[0]!)) names.add(upper);
      }
      for (const expression of expressions) {
        if (expression === undefined) continue;
        walkAST(expression, (part) => {
          if (part.kind !== "VariableExpression") return;
          const v = part as VariableExpression;
          const upper = v.name.toUpperCase();
          if (locals.has(upper) && v.globalDot === undefined) return;
          const field = v.fieldAccess[0]?.toUpperCase();
          names.add(field === undefined ? upper : `${upper}.${field}`);
        });
      }
    });
  }
  return reads;
}
