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
  FunctionBlockDeclaration,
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
  /** What the names `fb` inherits stand for; the nearest base's one wins. */
  inherited: (fb: FunctionBlockDeclaration) => ReadonlyMap<string, Own>;
}

/** What a name of the POU stands for in an initial value. */
export type Own = "constant" | "static" | "variable";

/** What the variables of `blocks` stand for, by upper-cased name. */
export function namesOfBlocks(
  blocks: readonly VarBlock[],
  into = new Map<string, Own>(),
): Map<string, Own> {
  for (const block of blocks) {
    const kind = block.isStatic === true ? "static" : "variable";
    for (const d of block.declarations) {
      for (const n of d.names) {
        into.set(n.toUpperCase(), block.isConstant ? "constant" : kind);
      }
    }
  }
  return into;
}

/** Functions whose operand is measured or typed, not read. */
const MEASURES: ReadonlySet<string> = new Set([
  "SIZEOF",
  "XSIZEOF",
  "LOWER_BOUND",
  "UPPER_BOUND",
]);

/** What makes `value` no constant: a variable's value read, or a FUNCTION called. */
function changingPart(
  value: Expression,
  own: ReadonlyMap<string, Own>,
  lookup: StaticVariableLookup,
): string | undefined {
  const settled = new Set<ASTNode>();
  let found: string | undefined;
  // The address of a variable each instance or call has its own of
  const address = (operand: ASTNode): void => {
    if (operand.kind !== "VariableExpression") return;
    settled.add(operand);
    const { name } = operand as VariableExpression;
    const kind = own.get(name.toUpperCase());
    if (kind === "variable" || kind === "constant" || isInstance(name)) {
      found ??= name;
    }
  };
  walkAST(value, (node) => {
    if (node.kind === "RefExpression") {
      address((node as unknown as { operand: ASTNode }).operand);
    } else if (node.kind === "FunctionCallExpression") {
      const call = node as FunctionCallExpression;
      const callee = call.functionName.toUpperCase();
      if (callee === "ADR" || callee === "REF") {
        for (const a of call.arguments) address(a.value);
      } else if (MEASURES.has(callee)) {
        for (const a of call.arguments) settled.add(a.value);
      } else if (lookup.isUserFunction(call.functionName)) {
        found ??= call.functionName;
      }
    } else if (node.kind === "MethodCallExpression") {
      found ??= "a METHOD call";
    } else if (node.kind === "VariableExpression" && !settled.has(node)) {
      const { name } = node as VariableExpression;
      const kind = own.get(name.toUpperCase());
      if (
        isInstance(name) ||
        (kind === undefined
          ? lookup.isVariableGlobal(name)
          : kind !== "constant")
      ) {
        found ??= name;
      }
    }
  });
  return found;
}

function isInstance(name: string): boolean {
  return ["THIS", "SUPER"].includes(name.toUpperCase());
}

export function checkStaticVariables(
  ast: CompilationUnit,
  lookup: StaticVariableLookup,
  report: (message: string, span: SourceSpan) => void,
): void {
  const allowed = new Set<VarBlock>();
  const checkPou = (
    blocks: readonly VarBlock[],
    outer: ReadonlyMap<string, Own> = new Map(),
  ): void => {
    const own = namesOfBlocks(blocks, new Map(outer));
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
    const members = namesOfBlocks(p.varBlocks);
    for (const m of p.methods) checkPou(m.varBlocks, members);
  }
  for (const fb of ast.functionBlocks) {
    const members = namesOfBlocks(fb.varBlocks, new Map(lookup.inherited(fb)));
    checkPou(fb.varBlocks, members);
    for (const m of fb.methods) checkPou(m.varBlocks, members);
    for (const p of fb.properties) {
      checkPou(p.getterVarBlocks ?? [], members);
      checkPou(p.setterVarBlocks ?? [], members);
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

/**
 * The library chunk number `n` of VAR_STAT definitions, those of `block` that
 * wait for a global or a STRUCT declared after its class.
 */
export function staticDefinitionsChunk(block: string, n: number): string {
  return `__STATICS_${n}_${block}`;
}

/** The block whose variables the chunk `name` defines (see {@link staticDefinitionsChunk}). */
export function staticDefinitionsBlock(name: string): string | undefined {
  return /^__STATICS_\d+_(.+)$/.exec(name)?.[1];
}
