// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * EN and ENO a FUNCTION or METHOD declares (`VAR_INPUT EN : BOOL`,
 * `VAR_OUTPUT ENO : BOOL`; IEC 61131-3 6.6.1.6): its body starts with ENO
 * TRUE, and with EN FALSE it ends there with ENO FALSE. A function block's
 * or PROGRAM's are handled where it is called, since its inputs are stored.
 */
import type {
  AssignmentStatement,
  CompilationUnit,
  Expression,
  IfStatement,
  LiteralExpression,
  Statement,
  VarBlock,
  VarBlockType,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";

/** The variable `name`, a plain BOOL in a section `blockType` of `varBlocks`. */
function declaredBool(
  varBlocks: readonly VarBlock[],
  blockType: VarBlockType,
  name: string,
  sourceSpan: SourceSpan,
): VariableExpression | undefined {
  for (const block of varBlocks) {
    if (block.blockType !== blockType) continue;
    for (const { names, type } of block.declarations) {
      const found = names.find((n) => n.toUpperCase() === name);
      if (found === undefined) continue;
      return type.name.toUpperCase() === "BOOL" &&
        type.referenceKind === "none" &&
        type.arrayDimensions === undefined
        ? {
            kind: "VariableExpression",
            sourceSpan,
            name: found,
            subscripts: [],
            fieldAccess: [],
            isDereference: false,
          }
        : undefined;
    }
  }
  return undefined;
}

export function boolLiteral(
  value: boolean,
  sourceSpan: SourceSpan,
): LiteralExpression {
  return {
    kind: "LiteralExpression",
    sourceSpan,
    literalType: "BOOL",
    value,
    rawValue: value ? "TRUE" : "FALSE",
  };
}

/** The statements that stand before the body of a POU with `varBlocks`. */
function entryStatements(
  varBlocks: readonly VarBlock[],
  sourceSpan: SourceSpan,
): Statement[] {
  const en = declaredBool(varBlocks, "VAR_INPUT", "EN", sourceSpan);
  const eno = declaredBool(varBlocks, "VAR_OUTPUT", "ENO", sourceSpan);
  const store = (value: Expression): AssignmentStatement[] =>
    eno === undefined
      ? []
      : [
          {
            kind: "AssignmentStatement",
            sourceSpan,
            target: { ...eno },
            value,
          },
        ];
  const out: Statement[] = store(boolLiteral(true, sourceSpan));
  if (en !== undefined) {
    const gate: IfStatement = {
      kind: "IfStatement",
      sourceSpan,
      condition: {
        kind: "UnaryExpression",
        sourceSpan,
        operator: "NOT",
        operand: en,
      },
      thenStatements: [
        ...store(boolLiteral(false, sourceSpan)),
        { kind: "ReturnStatement", sourceSpan },
      ],
      elsifClauses: [],
      elseStatements: [],
    };
    out.push(gate);
  }
  return out;
}

/** Start the body of every FUNCTION and METHOD that declares EN or ENO with their rules. */
export function lowerDeclaredEnEno(ast: CompilationUnit): void {
  if (ast.plainEnEno === true) return;
  for (const fn of ast.functions) {
    fn.body.unshift(...entryStatements(fn.varBlocks, fn.sourceSpan));
  }
  for (const owner of [...ast.functionBlocks, ...ast.programs]) {
    for (const method of owner.methods) {
      if (method.isAbstract || method.fromAction === true) continue;
      method.body.unshift(
        ...entryStatements(method.varBlocks, method.sourceSpan),
      );
    }
  }
}
