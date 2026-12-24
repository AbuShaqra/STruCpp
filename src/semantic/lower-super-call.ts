// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Lower the arguments of a `SUPER^(...)` call in a FUNCTION_BLOCK to stores and
 * reads of the base's members around a call without arguments.
 *
 *   SUPER^(IN := a, PT := b, Q => q);
 *     →  SUPER.IN := a;  SUPER.PT := b;  SUPER^();  q := SUPER.Q;
 *
 * An FB call assigns its inputs, runs the body and then copies its outputs;
 * the base body takes no C++ arguments, so the stores are spelled out and
 * checked as any assignment. Positional
 * arguments, EN/ENO, a VAR_IN_OUT, an output given with `:=`, an input given
 * with `=>` and a name the base does not declare are refused. A base chain
 * that is not fully known (an undeclared base) is left alone.
 */

import { blockNamed } from "../frontend/declaration-index.js";
import type {
  ASTNode,
  Argument,
  AssignmentStatement,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallStatement,
  Statement,
  VariableExpression,
} from "../frontend/ast.js";
import { byCode } from "../literal-utils.js";
import type { CompileError } from "../types.js";

/** The call interface of a library FB, names as declared. */
export interface SuperCallLibraryBlock {
  inputs: readonly string[];
  outputs: readonly string[];
  inouts: readonly string[];
  extends?: string | undefined;
  /** The library that declares this block, so its own base is resolved there. */
  library?: string | undefined;
}

type Direction = "input" | "output" | "inout";

/** Upper-cased parameter name → direction and owning block, or undefined when the chain is unknown. */
function baseParameters(
  base: string,
  unit: CompilationUnit,
  libraryFB: (
    upper: string,
    fromLibrary?: string,
    fromBlock?: string,
  ) => SuperCallLibraryBlock | undefined,
): Map<string, { dir: Direction; owner: string }> | undefined {
  const result = new Map<string, { dir: Direction; owner: string }>();
  const add = (name: string, dir: Direction, owner: string): void => {
    if (!result.has(name.toUpperCase())) {
      result.set(name.toUpperCase(), { dir, owner });
    }
  };
  const seen = new Set<string>();
  let library: string | undefined;
  let ownerBlock: string | undefined;
  let current: string | undefined = base.toUpperCase();
  while (current !== undefined) {
    if (seen.has(current)) return undefined;
    seen.add(current);
    const upper: string = current;
    const fb = blockNamed(unit, upper);
    if (fb !== undefined) {
      for (const block of fb.varBlocks) {
        const dir: Direction | undefined =
          block.blockType === "VAR_INPUT"
            ? "input"
            : block.blockType === "VAR_OUTPUT"
              ? "output"
              : block.blockType === "VAR_IN_OUT"
                ? "inout"
                : undefined;
        if (dir === undefined) continue;
        for (const d of block.declarations) {
          for (const n of d.names) add(n, dir, fb.name);
        }
      }
      library = undefined;
      ownerBlock = undefined;
      current = fb.extends?.toUpperCase();
      continue;
    }
    const lib = libraryFB(upper, library, ownerBlock);
    if (lib === undefined) return undefined;
    for (const n of lib.inputs) add(n, "input", upper);
    for (const n of lib.outputs) add(n, "output", upper);
    for (const n of lib.inouts) add(n, "inout", upper);
    library = lib.library;
    ownerBlock = upper;
    current = lib.extends?.toUpperCase();
  }
  return result;
}

function superMember(
  name: string,
  span: ASTNode["sourceSpan"],
): VariableExpression {
  return {
    kind: "VariableExpression",
    sourceSpan: span,
    name: "SUPER",
    subscripts: [],
    fieldAccess: [name],
    isDereference: false,
  };
}

function isSuperCallWithArguments(
  stmt: Statement,
): stmt is FunctionCallStatement {
  return (
    stmt.kind === "FunctionCallStatement" &&
    stmt.call.kind === "FunctionCallExpression" &&
    stmt.call.functionName === "SUPER" &&
    stmt.call.instance === undefined &&
    (stmt.call.arguments.length > 0 ||
      (stmt.call.omittedArguments?.length ?? 0) > 0)
  );
}

/** The statements one SUPER^(...) call becomes, or undefined after an error. */
function lowerCall(
  stmt: FunctionCallStatement,
  fb: FunctionBlockDeclaration,
  params: Map<string, { dir: Direction; owner: string }>,
  errors: CompileError[],
  spelling: (name: string, span: ASTNode["sourceSpan"]) => string,
): Statement[] | undefined {
  const refuse = (message: string, at: Argument): void => {
    errors.push({
      message,
      line: at.sourceSpan.startLine,
      column: at.sourceSpan.startCol,
      severity: "error",
      ...(at.sourceSpan.file !== undefined ? { file: at.sourceSpan.file } : {}),
    });
  };
  const before: Statement[] = [];
  const after: Statement[] = [];
  let failed = false;
  for (const arg of stmt.call.arguments) {
    if (arg.name === undefined) {
      refuse(
        "SUPER^() takes formal arguments only (name := value, name => variable)",
        arg,
      );
      failed = true;
      continue;
    }
    const upper = arg.name.toUpperCase();
    if (upper === "EN" || upper === "ENO") {
      refuse(
        `${spelling(arg.name, arg.sourceSpan)} is not supported in SUPER^()`,
        arg,
      );
      failed = true;
      continue;
    }
    const param = params.get(upper);
    if (param === undefined) {
      refuse(
        `The base '${fb.extends ?? ""}' of '${fb.name}' has no input or output named '${spelling(arg.name, arg.sourceSpan)}'`,
        arg,
      );
      failed = true;
      continue;
    }
    if (param.dir === "inout") {
      refuse(
        `SUPER^() cannot bind the VAR_IN_OUT '${spelling(arg.name, arg.sourceSpan)}' of '${param.owner}'`,
        arg,
      );
      failed = true;
      continue;
    }
    if (arg.isOutput !== (param.dir === "output")) {
      refuse(
        param.dir === "output"
          ? `'${spelling(arg.name, arg.sourceSpan)}' is a VAR_OUTPUT of '${param.owner}': capture it with '=>'`
          : `'${spelling(arg.name, arg.sourceSpan)}' is a VAR_INPUT of '${param.owner}': give it with ':='`,
        arg,
      );
      failed = true;
      continue;
    }
    const assignment = (
      target: Expression,
      value: Expression,
    ): AssignmentStatement =>
      ({
        kind: "AssignmentStatement",
        sourceSpan: arg.sourceSpan,
        target,
        value,
      }) satisfies AssignmentStatement;
    if (arg.isOutput) {
      after.push(assignment(arg.value, superMember(arg.name, arg.sourceSpan)));
    } else {
      before.push({
        ...assignment(superMember(arg.name, arg.sourceSpan), arg.value),
        givesInput: true,
      });
    }
  }
  // `SUPER^(x := )`: only its name is checked
  for (const arg of stmt.call.omittedArguments ?? []) {
    if (arg.name === undefined || params.has(arg.name.toUpperCase())) continue;
    refuse(
      `The base '${fb.extends ?? ""}' of '${fb.name}' has no input or output named '${spelling(arg.name, arg.sourceSpan)}'`,
      arg,
    );
    failed = true;
  }
  if (failed) return undefined;
  const call: FunctionCallStatement = {
    ...stmt,
    call: { ...stmt.call, arguments: [] },
  };
  return [...before, call, ...after];
}

/** Rewrite the statements of `kind` in every statement list under `node` in place. */
export function rewriteStatementLists(
  node: unknown,
  rewrite: (stmt: Statement) => Statement[] | undefined,
  kind: Statement["kind"] = "FunctionCallStatement",
  seen = new Set<object>(),
): void {
  if (node === null || typeof node !== "object" || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) rewriteStatementLists(item, rewrite, kind, seen);
    return;
  }
  for (const value of Object.values(node as Record<string, unknown>)) {
    if (!Array.isArray(value)) {
      rewriteStatementLists(value, rewrite, kind, seen);
      continue;
    }
    for (const item of value) rewriteStatementLists(item, rewrite, kind, seen);
    // Lowered in source order (so are the errors), spliced from the end
    const statements = value as Statement[];
    const lowered = statements.map((item) =>
      (item as ASTNode | undefined)?.kind === kind ? rewrite(item) : undefined,
    );
    for (let i = statements.length - 1; i >= 0; i--) {
      const replacement = lowered[i];
      if (replacement !== undefined) statements.splice(i, 1, ...replacement);
    }
  }
}

/**
 * Lower `SUPER^(args)` in every FUNCTION_BLOCK of `unit` (body, methods and
 * lowered actions, property accessors). Mutates `unit`; returns the errors,
 * naming an argument as `spelling` finds it written.
 */
export function lowerSuperCallArguments(
  unit: CompilationUnit,
  libraryFB: (
    upper: string,
    fromLibrary?: string,
    fromBlock?: string,
  ) => SuperCallLibraryBlock | undefined,
  spelling: (name: string, span: ASTNode["sourceSpan"]) => string = (n) => n,
): CompileError[] {
  const errors: CompileError[] = [];
  for (const fb of unit.functionBlocks) {
    if (fb.extends === undefined) continue;
    const base = fb.extends;
    let params: Map<string, { dir: Direction; owner: string }> | undefined;
    let resolved = false;
    rewriteStatementLists(
      { body: fb.body, methods: fb.methods, properties: fb.properties },
      (stmt) => {
        if (!isSuperCallWithArguments(stmt)) return undefined;
        if (!resolved) {
          params = baseParameters(base, unit, libraryFB);
          resolved = true;
        }
        return params === undefined
          ? undefined
          : lowerCall(stmt, fb, params, errors, spelling);
      },
    );
  }
  // Source order: an FB's body and METHODs are walked apart
  return errors.sort(
    (a, b) =>
      byCode(a.file ?? "", b.file ?? "") ||
      a.line - b.line ||
      a.column - b.column,
  );
}
