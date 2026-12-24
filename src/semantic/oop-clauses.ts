// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What the EXTENDS and IMPLEMENTS clauses of FUNCTION_BLOCKs and INTERFACEs
 * name, METHODs and PROPERTYs declared twice, and SUPER without a base.
 */
import { walkAST } from "../ast-utils.js";
import type {
  FunctionBlockDeclaration,
  FunctionCallExpression,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";

type Report = (message: string, span: SourceSpan) => void;

/** `SUPER` in a block that extends nothing: there is no base to reach. */
export function refuseSuperWithoutBase(
  fb: FunctionBlockDeclaration,
  report: Report,
): void {
  if (fb.extends !== undefined || fb.circularExtends !== undefined) return;
  const reported = new Set<string>();
  walkAST(fb, (node) => {
    const name =
      node.kind === "VariableExpression"
        ? (node as VariableExpression).name
        : node.kind === "FunctionCallExpression"
          ? (node as FunctionCallExpression).functionName.split(".")[0]
          : undefined;
    if (name?.toUpperCase() !== "SUPER") return;
    const { startLine, startCol } = node.sourceSpan;
    const at = `${startLine}:${startCol}`;
    if (reported.has(at)) return;
    reported.add(at);
    report(
      `SUPER has no base here: FUNCTION_BLOCK '${fb.name}' extends nothing`,
      node.sourceSpan,
    );
  });
}
