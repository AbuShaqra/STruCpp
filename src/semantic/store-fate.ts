// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** What a body does with a stored value after the store, by its statement lists. */

import type { ASTNode, Statement } from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";

/** "leaves": a RETURN follows; "open": the end of the body follows. */
export type StoreFate = "replaced" | "leaves" | "open";

function nestedLists(statement: Statement): readonly (readonly Statement[])[] {
  switch (statement.kind) {
    case "IfStatement":
      return [
        statement.thenStatements,
        ...statement.elsifClauses.map((c) => c.statements),
        statement.elseStatements,
      ];
    case "CaseStatement":
      return [
        ...statement.cases.map((c) => c.statements),
        statement.elseStatements,
      ];
    case "ForStatement":
    case "WhileStatement":
    case "RepeatStatement":
      return [statement.body];
    default:
      return [];
  }
}

/**
 * Whether a statement that can run after `store` may replace the value:
 * undefined when the store is not in `body`. In a loop every statement of it
 * can run after the store; the other branches of an IF or CASE cannot.
 */
export function fateOfStore(
  body: readonly Statement[],
  store: ASTNode,
  replaces: (node: ASTNode) => boolean,
): StoreFate | undefined {
  const mayReplace = (statement: Statement): boolean => {
    let found = false;
    walkAST(statement, (node) => {
      if (node !== store && replaces(node)) found = true;
    });
    return found;
  };
  for (const [at, statement] of body.entries()) {
    let fate: StoreFate | undefined = statement === store ? "open" : undefined;
    for (const list of nestedLists(statement)) {
      fate ??= fateOfStore(list, store, replaces);
    }
    if (fate === undefined) continue;
    if (fate !== "open") return fate;
    const loops =
      statement.kind === "ForStatement" ||
      statement.kind === "WhileStatement" ||
      statement.kind === "RepeatStatement";
    if (loops && mayReplace(statement)) return "replaced";
    for (const next of body.slice(at + 1)) {
      if (next.kind === "ReturnStatement") return "leaves";
      if (mayReplace(next)) return "replaced";
    }
    return "open";
  }
  return undefined;
}
