// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Whether a value the IL accumulator holds can change before it is read.
 *
 * An instance has no temporary (il-accumulators.ts): it is written where it is
 * read. That gives the value loaded only when no statement between the load
 * and the last read calls the instance, writes to it, or moves an index or a
 * pointer that finds it.
 */

import type {
  AssignmentStatement,
  CaseStatement,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  MethodCallExpression,
  RefExpression,
  Statement,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST, withoutParentheses } from "../ast-utils.js";
import { blockNamed } from "../frontend/declaration-index.js";
import { STATE_VARIABLE } from "../il/il-to-st.js";
import { accessPath, pathsMaybeOverlap } from "./fb-init-stores.js";
import type { Scope, SymbolTables, VariableSymbol } from "./symbol-table.js";
import type { TypeChecker } from "./type-checker.js";

/** A variable and the path to a part of it; without `path`, any part of what it points to. */
interface Place {
  root: string;
  path?: string[] | undefined;
}

/** A POU that can have METHODs and ACTIONs. */
export type CodeOwner = Partial<
  Pick<
    FunctionBlockDeclaration,
    "methods" | "actions" | "extends" | "libraryBaseMembers"
  >
>;

export interface ChangeContext {
  pou: CodeOwner;
  ast: CompilationUnit;
  tables: SymbolTables;
  checker: TypeChecker;
  scope: Scope;
  fbName: string | undefined;
}

/**
 * The first statement on a way from `load`, which stores `value` in the
 * temporary `reads` recognises, to a read of it that may change `value`.
 */
export function changeBeforeRead(
  body: readonly Statement[],
  load: Statement,
  value: Expression,
  reads: (e: Expression) => boolean,
  context: ChangeContext,
): Statement | undefined {
  const places = placesOf(value);
  return statementsBetween(body, load, reads).find((s) =>
    mayChange(s, places, context),
  );
}

function holds(
  statement: Statement,
  test: (e: Expression) => boolean,
): boolean {
  let found = false;
  walkAST(statement, (node) => {
    if (test(node as Expression)) found = true;
  });
  return found;
}

/** The statements that can run after `load` and before a read of its temporary. */
function statementsBetween(
  body: readonly Statement[],
  load: Statement,
  reads: (e: Expression) => boolean,
): Statement[] {
  const read = (s: Statement): boolean => s !== load && holds(s, reads);
  const beforeLastRead = (list: readonly Statement[]): Statement[] =>
    list.slice(0, Math.max(list.map(read).lastIndexOf(true), 0));
  const at = body.indexOf(load);
  if (at >= 0) return beforeLastRead(body.slice(at + 1));

  // The basic blocks of a body with jumps, by their number
  let blocks: CaseStatement["cases"] = [];
  for (const stmt of body) {
    walkAST(stmt, (node) => {
      if (node.kind !== "CaseStatement") return;
      const { cases } = node as CaseStatement;
      if (cases.some((c) => c.statements.includes(load))) blocks = cases;
    });
  }
  const from = blocks.findIndex((c) => c.statements.includes(load));
  if (from < 0) return [];
  const own = blocks[from]!.statements;
  const rest = own.slice(own.indexOf(load) + 1);
  const next = blocks.map((c) => successorsOf(c.statements));
  const reading = new Set(
    [...blocks.keys()].filter(
      (i) => i !== from && blocks[i]!.statements.some(read),
    ),
  );
  if (reading.size === 0) return beforeLastRead(rest);

  // The load runs again in its own block, which ends the way through it
  const reached = closure([from], (i) => next[i]!, from);
  const before = blocks.map((_, i) =>
    [...blocks.keys()].filter((k) => k !== from && next[k]!.includes(i)),
  );
  const leading = closure([...reading], (i) => before[i]!, from);
  const between = [...rest];
  for (const i of blocks.keys()) {
    if (i === from || !reached.has(i)) continue;
    const { statements } = blocks[i]!;
    // Past its last read a block matters only when another read follows it
    const goesOn = next[i]!.some(
      (n) => n !== from && (reading.has(n) || leading.has(n)),
    );
    if (goesOn) between.push(...statements);
    else if (reading.has(i)) between.push(...beforeLastRead(statements));
  }
  return between;
}

/** All that `next` leads to from `start`, `stop` left out. */
function closure(
  start: readonly number[],
  next: (i: number) => readonly number[],
  stop: number,
): Set<number> {
  const found = new Set<number>();
  const waiting = [...start];
  for (let i = waiting.pop(); i !== undefined; i = waiting.pop()) {
    for (const n of next(i)) {
      if (n === stop || found.has(n)) continue;
      found.add(n);
      waiting.push(n);
    }
  }
  return found;
}

/** The blocks the statements of a basic block go to. */
function successorsOf(statements: readonly Statement[]): number[] {
  const found: number[] = [];
  for (const stmt of statements) {
    walkAST(stmt, (node) => {
      if (node.kind !== "AssignmentStatement") return;
      const { target, value } = node as AssignmentStatement;
      if (
        target.kind === "VariableExpression" &&
        target.name.toUpperCase() === STATE_VARIABLE.toUpperCase() &&
        value.kind === "LiteralExpression"
      ) {
        found.push(Number(value.value));
      }
    });
  }
  return found;
}

const placeOf = (v: VariableExpression): Place => ({
  root: v.name.toUpperCase(),
  path: accessPath(v),
});

/** The variables `value` reads: the instance, indices and pointers. */
function placesOf(value: Expression): Place[] {
  const found: Place[] = [];
  walkAST(value, (node) => {
    if (node.kind === "VariableExpression") {
      found.push(placeOf(node as VariableExpression));
    }
  });
  return found;
}

function mayChange(
  statement: Statement,
  places: readonly Place[],
  context: ChangeContext,
): boolean {
  let changes = false;
  walkAST(statement, (node) => {
    if (changes) return;
    if (node.kind === "AssignmentStatement") {
      changes = writes((node as AssignmentStatement).target, places, context);
    } else if (
      node.kind === "FunctionCallExpression" ||
      node.kind === "MethodCallExpression"
    ) {
      changes = callChanges(
        node as FunctionCallExpression | MethodCallExpression,
        places,
        context,
      );
    }
  });
  return changes;
}

const variableOf = (name: string, scope: Scope): VariableSymbol | undefined => {
  const symbol = scope.lookup(name);
  return symbol?.kind === "variable" ? symbol : undefined;
};

/** Whether `name` stands for a variable declared elsewhere. */
function isAlias(name: string, scope: Scope): boolean {
  const symbol = variableOf(name, scope);
  if (symbol === undefined) return false;
  const { type } = symbol.declaration;
  return symbol.isInOut || (type.referenceKind ?? "none") !== "none";
}

function overlaps(
  written: Place,
  places: readonly Place[],
  { scope }: ChangeContext,
): boolean {
  const typeOf = (name: string): string | undefined =>
    variableOf(name, scope)?.declaration.type.name.toUpperCase();
  return places.some((p) => {
    if (p.root === written.root) {
      return (
        p.path === undefined ||
        written.path === undefined ||
        pathsMaybeOverlap(p.path, written.path)
      );
    }
    // Through a pointer, a reference or an in-out: what has its type
    const type = typeOf(written.root);
    return (
      (isAlias(written.root, scope) || isAlias(p.root, scope)) &&
      type !== undefined &&
      type === typeOf(p.root)
    );
  });
}

function writes(
  target: Expression,
  places: readonly Place[],
  context: ChangeContext,
): boolean {
  const bare = withoutParentheses(target);
  return (
    bare.kind === "VariableExpression" &&
    overlaps(placeOf(bare), places, context)
  );
}

/** The instance `call` runs on; undefined for a FUNCTION. */
function calleeOf(
  call: FunctionCallExpression | MethodCallExpression,
  { scope }: ChangeContext,
): Place | undefined {
  const instance =
    call.kind === "MethodCallExpression" ? call.object : call.instance;
  if (instance !== undefined) {
    const bare = withoutParentheses(instance);
    return bare.kind === "VariableExpression" ? placeOf(bare) : undefined;
  }
  const [root = "", ...path] = (call as FunctionCallExpression).functionName
    .toUpperCase()
    .split(".");
  return path.length > 0 || variableOf(root, scope) !== undefined
    ? { root, path: path.map((p) => `.${p}`) }
    : undefined;
}

/** The METHODs and ACTIONs of the POU the body is in, those of its bases included. */
function ownCode({ ast, pou }: ChangeContext): ReadonlySet<string> {
  const names = new Set<string>();
  const seen = new Set<unknown>();
  for (
    let owner: CodeOwner | undefined = pou;
    owner !== undefined && !seen.has(owner);
    owner = blockNamed(ast, owner.extends?.toUpperCase())
  ) {
    seen.add(owner);
    for (const m of [...(owner.methods ?? []), ...(owner.actions ?? [])]) {
      names.add(m.name.toUpperCase());
    }
    for (const m of owner.libraryBaseMembers?.methods ?? []) names.add(m);
  }
  return names;
}

function callChanges(
  call: FunctionCallExpression | MethodCallExpression,
  places: readonly Place[],
  context: ChangeContext,
): boolean {
  const { ast, tables, checker, scope, fbName } = context;
  const callee = calleeOf(call, context);
  if (callee !== undefined && overlaps(callee, places, context)) return true;
  const written = checker.writtenArguments(call, scope, fbName);
  if (written.some((e) => writes(e, places, context))) return true;
  if (call.arguments.some((a) => passesAddress(a.value, places, context))) {
    return true;
  }

  // The code of the project may reach a global, a METHOD of this POU its members
  const name =
    call.kind === "FunctionCallExpression"
      ? call.functionName.toUpperCase()
      : "";
  const own =
    callee === undefined
      ? ownCode(context).has(name)
      : ["THIS", "SUPER"].includes(callee.root);
  const calledType =
    callee && variableOf(callee.root, scope)?.declaration.type.name;
  const ofProject =
    own ||
    (callee === undefined
      ? ast.functions.some((f) => f.name.toUpperCase() === name)
      : calledType === undefined || blockNamed(ast, calledType) !== undefined);
  return places.some(({ root }) => {
    const symbol = variableOf(root, scope);
    if (symbol === undefined) return own;
    const global =
      symbol.isGlobal ||
      symbol.isExternal ||
      tables.globalScope.lookup(root) === symbol;
    return global ? ofProject : own;
  });
}

/** Whether `value` takes the address of one of `places`: `ADR(t)`, `REF(t)`. */
function passesAddress(
  value: Expression,
  places: readonly Place[],
  context: ChangeContext,
): boolean {
  let found = false;
  walkAST(value, (node) => {
    if (node.kind === "RefExpression") {
      const { operand } = node as RefExpression;
      if (writes(operand, places, context)) found = true;
    } else if (
      node.kind === "FunctionCallExpression" &&
      /^(?:ADR|REF)$/i.test((node as FunctionCallExpression).functionName)
    ) {
      const [arg] = (node as FunctionCallExpression).arguments;
      if (arg && writes(arg.value, places, context)) found = true;
    }
  });
  return found;
}
