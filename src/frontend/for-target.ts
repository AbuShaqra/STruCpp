// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A FOR whose control variable is a member, an element, a dereferenced pointer
 * or a PROPERTY (feature for_any_variable), written out as statements: the
 * store of the start, then a WHILE that ends with `target := target + step`.
 */

import type {
  BinaryExpression,
  BinaryOperator,
  Expression,
  ForStatement,
  IfStatement,
  LiteralExpression,
  Statement,
  VariableExpression,
  WhileStatement,
} from "./ast.js";
import { groupedOperand } from "../ast-utils.js";
import type { SourceSpan } from "../types.js";

/** What a FOR says about its loop, without the control variable. */
export type ForHeader = Pick<
  ForStatement,
  | "sourceSpan"
  | "start"
  | "end"
  | "step"
  | "body"
  | "emptyStatementBody"
  | "unterminated"
>;

/** The sign of a step written as a number: undefined when only the run knows it. */
function writtenSign(step: Expression | undefined): 1 | -1 | undefined {
  if (step === undefined) return 1;
  let inner = step;
  let sign: 1 | -1 = 1;
  for (;;) {
    if (inner.kind === "ParenthesizedExpression") {
      inner = inner.expression;
    } else if (inner.kind === "UnaryExpression" && inner.operator !== "NOT") {
      if (inner.operator === "-") sign = sign === 1 ? -1 : 1;
      inner = inner.operand;
    } else {
      break;
    }
  }
  if (inner.kind !== "LiteralExpression") return undefined;
  if (typeof inner.value !== "number" && typeof inner.value !== "bigint") {
    return undefined;
  }
  const negative = inner.value < 0;
  return inner.value == 0 ? 1 : negative ? (sign === 1 ? -1 : 1) : sign;
}

/**
 * The statements `FOR target := ...` stands for. The target, the bounds and the
 * step as written stand in them once each; the rest is marked as made.
 */
export function writeOutFor(
  header: ForHeader,
  target: VariableExpression,
): [Statement, WhileStatement] {
  const at = target.sourceSpan;
  const copy = <T extends Expression>(e: T): T => ({
    ...structuredClone(e),
    made: "copy",
  });
  const integer = (
    value: number,
    sourceSpan: SourceSpan,
  ): LiteralExpression => ({
    kind: "LiteralExpression",
    sourceSpan,
    made: "copy",
    literalType: "INT",
    value,
    rawValue: String(value),
  });
  // Code generation writes only the parentheses the tree holds
  const grouped = (e: Expression): Expression => {
    const group = groupedOperand(e);
    return group === e ? e : { ...group, made: "node" };
  };
  const binary = (
    operator: BinaryOperator,
    left: Expression,
    right: Expression,
    sourceSpan: SourceSpan,
  ): BinaryExpression => ({
    kind: "BinaryExpression",
    sourceSpan,
    made: "node",
    operator,
    left,
    right,
  });
  const { end } = header;
  const reaches = (
    operator: "<=" | ">=",
    limit: Expression,
  ): BinaryExpression =>
    binary(operator, copy(target), grouped(limit), end.sourceSpan);

  const { step } = header;
  const sign = writtenSign(step);
  let condition: BinaryExpression;
  if (sign !== undefined || step === undefined) {
    condition = reaches(sign === -1 ? ">=" : "<=", end);
  } else {
    const span = step.sourceSpan;
    condition = {
      ...binary(
        "OR_ELSE",
        {
          ...binary(
            "AND_THEN",
            binary(">=", grouped(copy(step)), integer(0, span), span),
            reaches("<=", end),
            span,
          ),
          forDirection: true,
        },
        reaches(">=", copy(end)),
        span,
      ),
      forDirection: true,
    };
  }
  const advance: IfStatement = {
    kind: "IfStatement",
    sourceSpan: header.sourceSpan,
    made: "node",
    condition: {
      kind: "LiteralExpression",
      sourceSpan: header.sourceSpan,
      made: "copy",
      literalType: "BOOL",
      value: true,
      rawValue: "TRUE",
    },
    thenStatements: [
      {
        kind: "AssignmentStatement",
        sourceSpan: at,
        made: "node",
        target: copy(target),
        value: binary(
          "+",
          copy(target),
          step === undefined ? integer(1, at) : grouped(step),
          step?.sourceSpan ?? at,
        ),
      },
    ],
    elsifClauses: [],
    elseStatements: [],
    forAdvance: true,
  };
  return [
    {
      kind: "AssignmentStatement",
      sourceSpan: at,
      made: "node",
      target,
      value: header.start,
      forStart: true,
    },
    {
      kind: "WhileStatement",
      sourceSpan: header.sourceSpan,
      condition,
      body: [...header.body, advance],
      ...(header.unterminated !== undefined
        ? { unterminated: header.unterminated }
        : {}),
      forLoop: {
        target: copy(target),
        start: copy(header.start),
        end: copy(end),
        ...(step !== undefined ? { step: copy(step) } : {}),
        ...(header.body.length === 0 && header.emptyStatementBody !== true
          ? { withoutBody: true as const }
          : {}),
      },
    },
  ];
}

/** The control variable as written, an index that is no name or number as `..`. */
export function forTargetText(target: VariableExpression): string {
  const index = (e: Expression): string =>
    e.kind === "LiteralExpression"
      ? e.rawValue
      : e.kind === "VariableExpression" && e.accessChain === undefined
        ? e.name
        : "..";
  const steps = target.accessChain ?? [
    ...target.fieldAccess.map((name) => ({ kind: "field" as const, name })),
  ];
  return (
    target.name +
    (target.selfCaret === true ? "^" : "") +
    steps
      .map((s) =>
        s.kind === "field"
          ? `.${s.name}`
          : s.kind === "dereference"
            ? "^"
            : `[${s.indices.map(index).join(", ")}]`,
      )
      .join("")
  );
}
