// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The feature var_stat: `VAR_STAT` in a FUNCTION, FUNCTION_BLOCK, METHOD or
 * property accessor. The variables are one for all calls and all instances and
 * get their initial value, a constant, once at start-up. A VarBlock of it is a
 * `VAR` marked `isStatic`.
 */

import { walkAST } from "../ast-utils.js";
import type {
  ASTNode,
  CompilationUnit,
  Expression,
  FunctionCallExpression,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";

export interface StaticVariableLookup {
  /** A global of this name whose value can change. */
  isVariableGlobal: (name: string) => boolean;
  /** A FUNCTION of the sources or of a library. */
  isUserFunction: (name: string) => boolean;
}

/** What makes `value` no constant: a variable's value read, or a FUNCTION called. */
function changingPart(
  value: Expression,
  own: ReadonlyMap<string, boolean>,
  lookup: StaticVariableLookup,
): string | undefined {
  const addressed = new Set<ASTNode>();
  let found: string | undefined;
  walkAST(value, (node) => {
    if (node.kind === "RefExpression") {
      addressed.add((node as unknown as { operand: ASTNode }).operand);
    } else if (node.kind === "FunctionCallExpression") {
      const call = node as FunctionCallExpression;
      if (["ADR", "REF"].includes(call.functionName.toUpperCase())) {
        for (const a of call.arguments) addressed.add(a.value);
      } else if (lookup.isUserFunction(call.functionName)) {
        found ??= call.functionName;
      }
    } else if (node.kind === "MethodCallExpression") {
      found ??= "a METHOD call";
    } else if (node.kind === "VariableExpression" && !addressed.has(node)) {
      const { name } = node as VariableExpression;
      const constant = own.get(name.toUpperCase());
      if (constant === undefined ? lookup.isVariableGlobal(name) : !constant) {
        found ??= name;
      }
    }
  });
  return found;
}

export function checkStaticVariables(
  ast: CompilationUnit,
  lookup: StaticVariableLookup,
  report: (message: string, span: SourceSpan) => void,
): void {
  const allowed = new Set<VarBlock>();
  const checkPou = (blocks: readonly VarBlock[], outer = blocks): void => {
    const own = new Map<string, boolean>();
    for (const block of [...outer, ...blocks]) {
      for (const d of block.declarations) {
        for (const n of d.names) own.set(n.toUpperCase(), block.isConstant);
      }
    }
    for (const block of blocks) {
      allowed.add(block);
      if (block.isStatic !== true) continue;
      for (const d of block.declarations) {
        if (d.initialValue === undefined) continue;
        const part = changingPart(d.initialValue, own, lookup);
        if (part === undefined) continue;
        report(
          `The initial value of the VAR_STAT variable '${d.names.join(", ")}' must be a constant: ${part.includes(" ") ? part : `'${part}'`} is not`,
          d.initialValue.sourceSpan,
        );
      }
    }
  };
  for (const f of ast.functions) checkPou(f.varBlocks);
  for (const p of ast.programs) {
    for (const m of p.methods) checkPou(m.varBlocks, p.varBlocks);
  }
  for (const fb of ast.functionBlocks) {
    checkPou(fb.varBlocks);
    for (const m of fb.methods) checkPou(m.varBlocks, fb.varBlocks);
    for (const p of fb.properties) {
      checkPou(p.getterVarBlocks ?? [], fb.varBlocks);
      checkPou(p.setterVarBlocks ?? [], fb.varBlocks);
    }
  }
  walkAST(ast, (node) => {
    if (node.kind !== "VarBlock") return;
    const block = node as VarBlock;
    if (block.isStatic !== true || allowed.has(block)) return;
    report(
      "VAR_STAT is allowed only in a FUNCTION, a FUNCTION_BLOCK, a METHOD or a property accessor",
      block.sourceSpan,
    );
  });
}
