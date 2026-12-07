// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `REF(THIS^)`, `REF(THIS.x)` and a THIS source of `REF=` (plain, `THIS.`
 * and `SUPER.` targets) parse to the THIS access expression the checker
 * types; they were parse errors ("Unexpected `THIS` after `(`").
 */
import { describe, it, expect } from "vitest";
import { parse } from "../../src/frontend/parser.js";
import { buildAST } from "../../src/frontend/ast-builder.js";
import type { Expression, Statement } from "../../src/frontend/ast.js";

/** The body statements of FUNCTION_BLOCK FB around `statements`. */
function body(statements: string): Statement[] {
  const result = parse(`FUNCTION_BLOCK FB
VAR r : REF_TO FB; x : INT; END_VAR
${statements}
END_FUNCTION_BLOCK
`);
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return buildAST(result.cst!).functionBlocks[0]!.body;
}

const SELF_DEREF = {
  kind: "VariableExpression",
  name: "THIS",
  fieldAccess: [],
  isDereference: true,
  bareCaret: true,
};

function refOperand(value: Expression): Expression {
  if (value.kind !== "RefExpression") throw new Error(value.kind);
  return value.operand;
}

describe("THIS as a REF operand parses", () => {
  it("`REF(THIS^)` is a REF of the dereferenced THIS", () => {
    const [stmt] = body("r := REF(THIS^);");
    if (stmt?.kind !== "AssignmentStatement") throw new Error(stmt?.kind);
    expect(refOperand(stmt.value)).toMatchObject(SELF_DEREF);
  });

  it("`REF(THIS.x)` and `REF(THIS)` keep their member and bare forms", () => {
    const [a, b] = body("r := REF(THIS.x);\nr := REF(THIS);");
    if (a?.kind !== "AssignmentStatement") throw new Error(a?.kind);
    if (b?.kind !== "AssignmentStatement") throw new Error(b?.kind);
    expect(refOperand(a.value)).toMatchObject({
      name: "THIS",
      fieldAccess: ["X"],
    });
    expect(refOperand(b.value)).toMatchObject({
      name: "THIS",
      fieldAccess: [],
      isDereference: false,
    });
  });

  it.each([
    ["r REF= THIS^;", "R"],
    ["THIS.r REF= THIS^;", "THIS"],
    ["SUPER.r REF= THIS^;", "SUPER"],
  ])("`%s` binds to THIS^", (source, target) => {
    const [stmt] = body(source);
    if (stmt?.kind !== "RefAssignStatement") throw new Error(stmt?.kind);
    expect(stmt.target).toMatchObject({ name: target });
    expect(stmt.source).toMatchObject(SELF_DEREF);
  });

  it("`r REF= THIS.x;` binds to the member", () => {
    const [stmt] = body("r REF= THIS.x;");
    if (stmt?.kind !== "RefAssignStatement") throw new Error(stmt?.kind);
    expect(stmt.source).toMatchObject({ name: "THIS", fieldAccess: ["X"] });
  });
});
