// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Syntax feature checks keyed by feature descriptor. The analyzer walks the
 * AST and runs every check; a new simple feature adds one entry here and in
 * the registry, without editing a central switch.
 */

import type {
  Argument,
  ASTNode,
  AssignmentStatement,
  BinaryExpression,
  CallResultAccessExpression,
  CaseStatement,
  EnumDefinition,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  FunctionDeclaration,
  MethodDeclaration,
  ProgramDeclaration,
  PropertyDeclaration,
  StructDefinition,
  StructInitializerExpression,
  TaskDeclaration,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import { FEATURES, type FeatureDef } from "../dialect.js";
import type { SourceSpan } from "../types.js";

export interface SyntaxFeatureMatch {
  construct: string;
  span: SourceSpan;
  hint?: string;
}

export interface SyntaxFeatureCheck {
  readonly feature: FeatureDef;
  match(node: ASTNode): SyntaxFeatureMatch | SyntaxFeatureMatch[] | undefined;
}

type Node = ASTNode & { kind: string };

/** The declarations an access specifier may follow the keyword of. */
const DECLARED_ACCESS: ReadonlyMap<string, string> = new Map([
  ["ProgramDeclaration", "a PROGRAM"],
  ["FunctionDeclaration", "a FUNCTION"],
  ["FunctionBlockDeclaration", "a FUNCTION_BLOCK"],
  ["InterfaceDeclaration", "an INTERFACE"],
  ["TypeDeclaration", "a TYPE"],
]);

type MarkerNode = ASTNode & {
  omittedArguments?: Argument[];
  omittedInitArguments?: Argument[];
  trailingComma?: SourceSpan;
  initTrailingComma?: SourceSpan;
  orphanStatementLabels?: SourceSpan[];
};

function omittedArgMatches(
  node: Node,
): SyntaxFeatureMatch | SyntaxFeatureMatch[] | undefined {
  const marked = node as MarkerNode;
  const omitted = marked.omittedInitArguments ?? marked.omittedArguments;
  if (omitted === undefined || omitted.length === 0) return undefined;
  return omitted.map((arg) => ({
    construct: "Named argument without a value",
    span: arg.sourceSpan,
  }));
}

/** The variable blocks `node` is or, for a PROPERTY, its accessors declare. */
function variableBlocks(node: ASTNode): VarBlock[] {
  if (node.kind === "VarBlock") return [node as VarBlock];
  if (node.kind !== "PropertyDeclaration") return [];
  const prop = node as PropertyDeclaration;
  return [...(prop.getterVarBlocks ?? []), ...(prop.setterVarBlocks ?? [])];
}

const HEADERS: ReadonlyMap<string, string> = new Map([
  ["ProgramDeclaration", "PROGRAM"],
  ["FunctionDeclaration", "FUNCTION"],
  ["FunctionBlockDeclaration", "FUNCTION_BLOCK"],
  ["MethodDeclaration", "METHOD"],
]);

export const SYNTAX_FEATURE_CHECKS: readonly SyntaxFeatureCheck[] = [
  {
    feature: FEATURES.var_inst,
    match: (node) => {
      if (node.kind === "VarBlock") {
        return (node as ASTNode & { blockType?: string }).blockType ===
          "VAR_INST"
          ? { construct: "VAR_INST", span: node.sourceSpan }
          : undefined;
      }
      if (node.kind !== "PropertyDeclaration") return undefined;
      const prop = node as PropertyDeclaration;
      const blocks = [
        ...(prop.getterVarBlocks ?? []),
        ...(prop.setterVarBlocks ?? []),
      ].filter((block) => block.blockType === "VAR_INST");
      return blocks.length === 0
        ? undefined
        : blocks.map((block) => ({
            construct: "VAR_INST",
            span: block.sourceSpan,
          }));
    },
  },
  {
    feature: FEATURES.var_stat,
    match: (node) => {
      const found = variableBlocks(node).filter((b) => b.isStatic === true);
      return found.length === 0
        ? undefined
        : found.map((b) => ({ construct: "VAR_STAT", span: b.sourceSpan }));
    },
  },
  {
    feature: FEATURES.persistent_variables,
    match: (node) => {
      const found = variableBlocks(node).flatMap((b) =>
        b.persistentSpan !== undefined
          ? [
              {
                construct: "PERSISTENT",
                span: b.persistentSpan,
                hint: "; IEC 61131-3 has RETAIN",
              },
            ]
          : [],
      );
      return found.length === 0 ? undefined : found;
    },
  },
  {
    feature: FEATURES.chained_assignments,
    match: (node) =>
      node.kind === "AssignmentStatement" &&
      (node as AssignmentStatement).chained === true
        ? {
            construct: "Chained assignment",
            span: node.sourceSpan,
            hint: "; write one assignment for each target",
          }
        : undefined,
  },
  {
    feature: FEATURES.pou_header_semicolon,
    match: (node) => {
      const header = HEADERS.get(node.kind);
      if (header === undefined) return undefined;
      const span = (
        node as
          | ProgramDeclaration
          | FunctionDeclaration
          | FunctionBlockDeclaration
          | MethodDeclaration
      ).headerSemicolon;
      return span === undefined
        ? undefined
        : { construct: `';' after the header of a ${header}`, span };
    },
  },
  {
    feature: FEATURES.empty_constructs,
    match: (node) => {
      if (node.kind === "CaseStatement") {
        return (node as CaseStatement).cases.length === 0
          ? { construct: "CASE without a label", span: node.sourceSpan }
          : undefined;
      }
      if (node.kind !== "StructDefinition") return undefined;
      const struct = node as StructDefinition;
      return struct.fields.length === 0 && struct.isUnion !== true
        ? { construct: "STRUCT without a field", span: node.sourceSpan }
        : undefined;
    },
  },
  {
    feature: FEATURES.task_without_priority,
    match: (node) =>
      node.kind === "TaskDeclaration" &&
      ![...(node as TaskDeclaration).properties.keys()].some(
        (name) => name.toUpperCase() === "PRIORITY",
      )
        ? {
            construct: "TASK without PRIORITY",
            span: node.sourceSpan,
            hint: "; add PRIORITY := n, 0 for the highest",
          }
        : undefined,
  },
  {
    feature: FEATURES.dynamic_memory,
    match: (node) => {
      if (node.kind === "NewExpression") {
        return { construct: "__NEW", span: node.sourceSpan };
      }
      if (node.kind === "DeleteStatement") {
        return { construct: "__DELETE", span: node.sourceSpan };
      }
      return undefined;
    },
  },
  {
    feature: FEATURES.call_result_access,
    match: (node) => {
      if (node.kind !== "CallResultAccessExpression") return undefined;
      const access = node as CallResultAccessExpression;
      return {
        construct:
          access.accessChain[0]?.kind === "subscript"
            ? "An array index on a call result"
            : access.accessChain[0]?.kind === "dereference"
              ? "A dereference of a call result"
              : access.accessChain.length === 0
                ? "An assignment to a call result"
                : "Member access on a call result",
        span: access.selectorSpan,
        hint: "; assign the result to a variable first",
      };
    },
  },
  {
    feature: FEATURES.bare_self_caret,
    match: (node) => {
      if (
        node.kind !== "VariableExpression" &&
        node.kind !== "FunctionCallExpression"
      ) {
        return undefined;
      }
      const expr = node as VariableExpression | FunctionCallExpression;
      if (expr.bareCaret !== true) return undefined;
      const self =
        expr.kind === "VariableExpression"
          ? expr.name
          : expr.functionName.split(".")[0]!;
      return {
        construct: `${self.toUpperCase()}^`,
        span:
          (expr.kind === "VariableExpression"
            ? expr.bareCaretSpan
            : undefined) ?? expr.sourceSpan,
      };
    },
  },
  {
    feature: FEATURES.omitted_named_args,
    match: (node) => omittedArgMatches(node as Node),
  },
  {
    feature: FEATURES.trailing_call_commas,
    match: (node) => {
      if (node.kind === "EnumDefinition") return undefined;
      const marked = node as MarkerNode;
      const span = marked.trailingComma ?? marked.initTrailingComma;
      return span === undefined
        ? undefined
        : { construct: "Trailing comma in a call argument list", span };
    },
  },
  {
    feature: FEATURES.empty_init_parens,
    match: (node) => {
      if (
        node.kind === "StructInitializerExpression" &&
        (node as StructInitializerExpression).emptyParens === true
      ) {
        return { construct: "Empty init parentheses", span: node.sourceSpan };
      }
      if (node.kind !== "VarDeclaration") return undefined;
      const decl = node as VarDeclaration;
      if (decl.emptyInitParens !== true) return undefined;
      return {
        construct: "Empty init parentheses",
        span: decl.fbInitSpan ?? decl.sourceSpan,
      };
    },
  },
  {
    feature: FEATURES.empty_array_literals,
    match: (node) =>
      node.kind === "ArrayLiteralExpression" &&
      (node as ASTNode & { emptyLiteral?: true }).emptyLiteral === true
        ? { construct: "An empty array literal", span: node.sourceSpan }
        : undefined,
  },
  {
    feature: FEATURES.short_circuit_boolean_ops,
    match: (node) => {
      if (node.kind !== "BinaryExpression") return undefined;
      const expr = node as BinaryExpression;
      if (expr.operator !== "AND_THEN" && expr.operator !== "OR_ELSE") {
        return undefined;
      }
      // Not written: the end test of a FOR whose step's sign the run knows
      if (expr.forDirection === true) return undefined;
      return { construct: expr.operator, span: expr.sourceSpan };
    },
  },
  {
    feature: FEATURES.statement_labels,
    match: (node) => {
      const labels = [
        ...(node.statementLabels ?? []),
        ...((node as MarkerNode).orphanStatementLabels ?? []),
      ];
      if (labels.length === 0) return undefined;
      return labels.map((span) => ({ construct: "Statement label", span }));
    },
  },
  {
    feature: FEATURES.permissive_for,
    match: (node) => {
      if (node.kind !== "AssignmentStatement") return undefined;
      const stmt = node as AssignmentStatement;
      if (stmt.permissiveForEnd !== true) return undefined;
      return {
        construct: "TO endVar := endValue",
        span: stmt.sourceSpan,
      };
    },
  },
  {
    feature: FEATURES.pou_access_specifiers,
    match: (node) => {
      const access = DECLARED_ACCESS.has(node.kind)
        ? (node as FunctionDeclaration).access
        : undefined;
      // INTERNAL is IEC 61131-3's own (6.9.2)
      return access === undefined || access.specifier === "INTERNAL"
        ? undefined
        : {
            construct: `${access.specifier} of ${DECLARED_ACCESS.get(node.kind)}`,
            span: access.span,
          };
    },
  },
  {
    feature: FEATURES.interface_access_specifiers,
    match: (node) => {
      const access = (node as MethodDeclaration).prototypeAccess;
      // The others are refused in every set (oop-rules.ts)
      return access?.specifier !== "PUBLIC" && access?.specifier !== "INTERNAL"
        ? undefined
        : {
            construct: `Access specifier ${access.specifier} of a METHOD in an INTERFACE`,
            span: access.span,
          };
    },
  },
  {
    feature: FEATURES.accessor_access_specifiers,
    match: (node) => {
      if (node.kind !== "PropertyDeclaration") return undefined;
      const { getterAccess, setterAccess } = node as PropertyDeclaration;
      return [
        ["GET", getterAccess] as const,
        ["SET", setterAccess] as const,
      ].flatMap(([name, access]) =>
        access === undefined
          ? []
          : [
              {
                construct: `Access specifier ${access.specifier} of ${name}`,
                span: access.span,
              },
            ],
      );
    },
  },
  {
    feature: FEATURES.property_header_semicolon,
    match: (node) => {
      if (node.kind !== "PropertyDeclaration") return undefined;
      const prop = node as PropertyDeclaration;
      return prop.headerSemicolon === undefined
        ? undefined
        : {
            construct: "Trailing ';' after a PROPERTY header",
            span: prop.headerSemicolon,
          };
    },
  },
  {
    feature: FEATURES.trailing_enum_commas,
    match: (node) => {
      if (node.kind !== "EnumDefinition") return undefined;
      const def = node as EnumDefinition;
      return def.trailingComma === undefined
        ? undefined
        : {
            construct: "Trailing comma in an enumeration member list",
            span: def.trailingComma,
          };
    },
  },
  {
    feature: FEATURES.set_reset_assignments,
    match: (node) => {
      if (node.kind !== "AssignmentStatement") return undefined;
      const stmt = node as AssignmentStatement;
      if (stmt.setReset === undefined) return undefined;
      return {
        construct: `${stmt.setReset}=`,
        span: stmt.sourceSpan,
      };
    },
  },
];
