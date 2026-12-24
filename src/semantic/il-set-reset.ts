// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The IL operators S and R with a function block instance.
 *
 * il-to-st.ts works on text and knows no types: it writes `S x` as
 * `IF acc THEN x := TRUE; END_IF;`, the set of a BOOL. Here, with the symbol
 * tables built, that statement becomes `x.S := acc; x();` when `x` is an
 * instance of a block with an input S, as the other input operators are
 * written (IEC 61131-3 Table 69).
 */

import type {
  AssignmentStatement,
  CompilationUnit,
  Expression,
  IfStatement,
  Statement,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";
import type { Scope, SymbolTables } from "./symbol-table.js";
import type { TypeChecker } from "./type-checker.js";

/** Lower each S and R on an instance in the unit's IL bodies. */
export function lowerIlSetReset(
  ast: CompilationUnit,
  tables: SymbolTables,
  newChecker: () => TypeChecker,
  report: (message: string, span: SourceSpan) => void,
): void {
  let checker: TypeChecker | undefined;
  const lower = (
    statements: Statement[],
    scope: Scope,
    fbName: string | undefined,
  ): Statement[] =>
    statements.flatMap((stmt) => {
      if (stmt.kind === "CaseStatement") {
        for (const c of stmt.cases) {
          c.statements = lower(c.statements, scope, fbName);
        }
        stmt.elseStatements = lower(stmt.elseStatements, scope, fbName);
        return [stmt];
      }
      // The blocks of a body with jumps are the CASE of a REPEAT
      if (stmt.kind === "RepeatStatement") {
        stmt.body = lower(stmt.body, scope, fbName);
        return [stmt];
      }
      if (stmt.kind !== "IfStatement" || stmt.ilOperator === undefined) {
        return [stmt];
      }
      checker ??= newChecker();
      return lowered(stmt, stmt.ilOperator, checker, scope, fbName, report);
    });
  const lowerPou = (
    pou: { body: Statement[] },
    scope: Scope | undefined,
    fbName?: string,
  ): void => {
    if (scope !== undefined) pou.body = lower(pou.body, scope, fbName);
  };
  for (const p of ast.programs) lowerPou(p, tables.getProgramScope(p.name));
  for (const f of ast.functions) lowerPou(f, tables.getFunctionScope(f.name));
  for (const fb of ast.functionBlocks) {
    lowerPou(fb, tables.getFBScope(fb.name), fb.name);
  }
}

function lowered(
  stmt: IfStatement,
  operator: "S" | "R",
  checker: TypeChecker,
  scope: Scope,
  fbName: string | undefined,
  report: (message: string, span: SourceSpan) => void,
): Statement[] {
  const store = stmt.thenStatements[0] as AssignmentStatement;
  const { target } = store;
  if (target.kind !== "VariableExpression") return [stmt];
  const type = checker.heldType(structuredClone(target), scope, fbName)?.type;
  if (
    type === undefined ||
    type.arrayDimensions !== undefined ||
    !["none", "reference_to"].includes(type.referenceKind ?? "none")
  ) {
    return [stmt];
  }
  const inputs = checker.blockInputNames(type.name);
  if (inputs === undefined) return [stmt];
  if (!inputs.includes(operator)) {
    const dominant = `${operator}1`;
    report(
      `${operator} needs a BOOL or an instance with an input ${operator}, and ${type.name.toUpperCase()} has none${inputs.includes(dominant) ? `; use ${dominant}` : ""}`,
      target.sourceSpan,
    );
    return [];
  }
  const run: Statement = {
    kind: "FunctionCallStatement",
    sourceSpan: stmt.sourceSpan,
    made: "copy",
    call: instanceCall(target),
  };
  // An index is found once: the call takes the input as an argument
  if (hasIndex(target)) {
    run.call.arguments = [
      {
        kind: "Argument",
        sourceSpan: stmt.condition.sourceSpan,
        name: operator,
        isOutput: false,
        value: stmt.condition,
      },
    ];
    return [run];
  }
  return [
    { ...store, target: memberOf(target, operator), value: stmt.condition },
    run,
  ];
}

const hasIndex = (target: VariableExpression): boolean =>
  (target.accessChain ?? []).some((step) => step.kind === "subscript");

/** `target.name` */
function memberOf(
  target: VariableExpression,
  name: string,
): VariableExpression {
  const member = structuredClone(target);
  member.fieldAccess = [...member.fieldAccess, name];
  member.accessChain = [...(member.accessChain ?? []), { kind: "field", name }];
  return member;
}

/** `target()`, as the parser gives it for a plain name and for an access. */
function instanceCall(target: VariableExpression): Expression & {
  kind: "FunctionCallExpression";
} {
  const plain = (target.accessChain ?? []).length === 0;
  return {
    kind: "FunctionCallExpression",
    sourceSpan: target.sourceSpan,
    functionName: target.name,
    arguments: [],
    ...(plain
      ? { bareInstance: true as const }
      : { instance: structuredClone(target) }),
  };
}
