// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Whether an unsigned difference (`n - 1`, `a - b`) in the end value of a FOR
 * loop, or in the offset of an address, is known not to be below 0 where the
 * loop starts or the offset is added: by the condition of an enclosing IF or
 * WHILE, by an IF before it that leaves when it would be, or by an assignment
 * of a constant or of a quotient of SIZEOFs.
 *
 * The difference and each compared pair are sums of variables with constant
 * factors. A comparison `a > b` says `a - b - 1 >= 0`; it proves the difference
 * when that is this sum plus unsigned variables and a constant not below 0.
 * What is proved holds until one of the variables of the difference is stored.
 */

import type {
  Argument,
  AssignmentStatement,
  ASTNode,
  BinaryExpression,
  BinaryOperator,
  Expression,
  ForStatement,
  FunctionCallExpression,
  MethodCallExpression,
  RefAssignStatement,
  Statement,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import { accessSteps } from "../library/constant-values.js";

/** What the walk asks the type checker. */
export interface CountGuardQueries {
  /** The value of an integer constant expression. */
  constant: (e: Expression) => bigint | undefined;
  /** Whether `e` has an unsigned integer or bit string type. */
  isUnsigned: (e: Expression) => boolean;
  /** Whether a call may store to the variable `arg` names, its input or in/out. */
  storesArgument: (
    call: FunctionCallExpression | MethodCallExpression,
    arg: Argument,
  ) => boolean;
  /** Whether the code a call runs may store to the variable named `root`. */
  storesByName: (
    call: FunctionCallExpression | MethodCallExpression,
    root: string,
  ) => boolean;
}

/** One step of a path: a member, `^`, or an index by its value or its variable. */
type Step = string | { value: bigint } | { name: string } | null;

interface Path {
  root: string;
  steps: Step[];
}

/** `constant` + the sum of factor times variable, each variable by its key. */
interface Sum {
  constant: bigint;
  factors: Map<string, bigint>;
  paths: Path[];
}

const NEGATED: Partial<Record<BinaryOperator, BinaryOperator>> = {
  "=": "<>",
  "<>": "=",
  "<": ">=",
  ">=": "<",
  ">": "<=",
  "<=": ">",
};

function unparenthesized(e: Expression): Expression {
  let inner = e;
  while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
  return inner;
}

/** The variable `e` names, `THIS^.n` as `n`; undefined for another expression. */
function pathOf(
  e: Expression,
  constant: CountGuardQueries["constant"],
): Path | undefined {
  if (e.kind !== "VariableExpression") return undefined;
  const steps: Step[] = [];
  for (const step of accessSteps(e)) {
    if (step.kind === "field") steps.push(step.name.toUpperCase());
    else if (step.kind === "dereference") steps.push("^");
    else {
      for (const index of step.indices) {
        const value = constant(index);
        const inner = unparenthesized(index);
        steps.push(
          value !== undefined
            ? { value }
            : inner.kind === "VariableExpression" &&
                accessSteps(inner).length === 0
              ? { name: inner.name.toUpperCase() }
              : null,
        );
      }
    }
  }
  let root = e.name.toUpperCase();
  if (root === "THIS" || root === "SUPER") {
    if (steps[0] === "^") steps.shift();
    const member = steps.shift();
    if (typeof member !== "string") return undefined;
    root = member;
  }
  return { root, steps };
}

/** The key of a path that names one place; undefined with a computed index. */
function keyOf(path: Path): string | undefined {
  const parts = [path.root];
  for (const step of path.steps) {
    if (step === null) return undefined;
    parts.push(
      typeof step === "string"
        ? `.${step}`
        : "value" in step
          ? `[${step.value}]`
          : `[${step.name}]`,
    );
  }
  return parts.join("");
}

/** Whether a store to `stored` may change what `read` names. */
function mayChange(stored: Path, read: Path): boolean {
  if (
    stored.steps.length === 0 &&
    read.steps.some((s) =>
      typeof s === "object" && s !== null && "name" in s
        ? s.name === stored.root
        : false,
    )
  ) {
    return true;
  }
  if (stored.root !== read.root) return false;
  const shared = Math.min(stored.steps.length, read.steps.length);
  for (let i = 0; i < shared; i++) {
    const a = stored.steps[i]!;
    const b = read.steps[i]!;
    if (typeof a === "string" && typeof b === "string") {
      if (a !== b) return false;
    } else if (
      a !== null &&
      b !== null &&
      typeof a === "object" &&
      typeof b === "object" &&
      "value" in a &&
      "value" in b &&
      a.value !== b.value
    ) {
      return false;
    }
  }
  return true;
}

function isSizeOf(e: Expression): boolean {
  const inner = unparenthesized(e);
  return (
    inner.kind === "FunctionCallExpression" &&
    /^X?SIZEOF$/i.test(inner.functionName)
  );
}

/** A number of elements, `SIZEOF(a) / SIZEOF(a[0])`: 1 at least. */
export function isElementCount(e: Expression): boolean {
  return (
    e.kind === "BinaryExpression" &&
    e.operator === "/" &&
    isSizeOf(e.left) &&
    isSizeOf(e.right)
  );
}

function plus(a: Sum, b: Sum, factor: bigint): Sum {
  const factors = new Map(a.factors);
  for (const [key, f] of b.factors) {
    const sum = (factors.get(key) ?? 0n) + f * factor;
    if (sum === 0n) factors.delete(key);
    else factors.set(key, sum);
  }
  return {
    constant: a.constant + b.constant * factor,
    factors,
    paths: [...a.paths, ...b.paths],
  };
}

/** A variable or a constant, which no calculation wraps. */
function operandSum(e: Expression, ask: CountGuardQueries): Sum | undefined {
  const inner = unparenthesized(e);
  const constant = ask.constant(inner);
  if (constant !== undefined) {
    return { constant, factors: new Map(), paths: [] };
  }
  const path = pathOf(inner, ask.constant);
  const key = path === undefined ? undefined : keyOf(path);
  return path === undefined || key === undefined || !ask.isUnsigned(inner)
    ? undefined
    : { constant: 0n, factors: new Map([[key, 1n]]), paths: [path] };
}

/** `e` as a sum. A count of elements is its least value where it is added. */
function sumOf(
  e: Expression,
  ask: CountGuardQueries,
  added: boolean,
): Sum | undefined {
  const inner = unparenthesized(e);
  if (isElementCount(inner) || isSizeOf(inner)) {
    return added ? { constant: 1n, factors: new Map(), paths: [] } : undefined;
  }
  const operand = operandSum(inner, ask);
  if (operand !== undefined || inner.kind !== "BinaryExpression") {
    return operand;
  }
  const minus = inner.operator === "-";
  if (!minus && inner.operator !== "+") return undefined;
  const left = sumOf(inner.left, ask, added);
  const right = sumOf(inner.right, ask, minus ? !added : added);
  // In what is taken away, a difference below 0 of its own is a large number
  if (left === undefined || right === undefined) return undefined;
  if (minus && hasDifference(inner.right)) return undefined;
  return plus(left, right, minus ? -1n : 1n);
}

function hasDifference(e: Expression): boolean {
  let found = false;
  walkAST(e, (node) => {
    if ((node as BinaryExpression).operator === "-") found = true;
  });
  return found;
}

/** Whether `goal >= 0` follows from `fact >= 0`. */
function follows(goal: Sum, fact: Sum): boolean {
  const rest = plus(goal, fact, -1n);
  return rest.constant >= 0n && [...rest.factors.values()].every((f) => f > 0n);
}

/** Whether `goal >= 0` where `condition` is `holds`. */
function provenBy(
  condition: Expression,
  holds: boolean,
  goal: Sum,
  ask: CountGuardQueries,
): boolean {
  const stack: { e: Expression; holds: boolean }[] = [{ e: condition, holds }];
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const e = unparenthesized(top.e);
    if (e.kind === "UnaryExpression" && e.operator === "NOT") {
      stack.push({ e: e.operand, holds: !top.holds });
      continue;
    }
    // `NOT (n = 0)` is read as a call
    if (
      e.kind === "FunctionCallExpression" &&
      e.functionName.toUpperCase() === "NOT" &&
      e.arguments.length === 1
    ) {
      stack.push({ e: e.arguments[0]!.value, holds: !top.holds });
      continue;
    }
    if (e.kind !== "BinaryExpression") continue;
    const all = top.holds ? ["AND", "AND_THEN"] : ["OR", "OR_ELSE"];
    if (all.includes(e.operator)) {
      stack.push(
        { e: e.left, holds: top.holds },
        { e: e.right, holds: top.holds },
      );
      continue;
    }
    const operator = top.holds ? e.operator : NEGATED[e.operator];
    if (operator !== undefined && comparisonProves(e, operator, goal, ask)) {
      return true;
    }
  }
  return false;
}

function comparisonProves(
  e: BinaryExpression,
  operator: BinaryOperator,
  goal: Sum,
  ask: CountGuardQueries,
): boolean {
  if (NEGATED[operator] === undefined) return false;
  const left = operandSum(e.left, ask);
  const right = operandSum(e.right, ask);
  if (left === undefined || right === undefined) return false;
  const one: Sum = { constant: 1n, factors: new Map(), paths: [] };
  const above = plus(left, right, -1n);
  const below = plus(right, left, -1n);
  const facts: Sum[] = [];
  if (operator === ">=" || operator === "=") facts.push(above);
  if (operator === "<=" || operator === "=") facts.push(below);
  if (operator === ">") facts.push(plus(above, one, -1n));
  if (operator === "<") facts.push(plus(below, one, -1n));
  if (operator === "<>") {
    // `n <> 0` of an unsigned n is `n >= 1`
    if (right.factors.size === 0 && right.constant === 0n) {
      facts.push(plus(left, one, -1n));
    }
    if (left.factors.size === 0 && left.constant === 0n) {
      facts.push(plus(right, one, -1n));
    }
  }
  return facts.some((fact) => follows(goal, fact));
}

/** Whether control never goes past the end of `body`. */
function leaves(body: readonly Statement[]): boolean {
  const last = body.at(-1);
  switch (last?.kind) {
    case "ReturnStatement":
    case "ExitStatement":
    case "ContinueStatement":
      return true;
    case "IfStatement":
      return (
        leaves(last.thenStatements) &&
        last.elsifClauses.every((c) => leaves(c.statements)) &&
        leaves(last.elseStatements)
      );
    default:
      return false;
  }
}

/** One difference followed through a body. */
class Walk {
  constructor(
    private readonly goal: Sum,
    private readonly loop: Statement,
    private readonly ask: CountGuardQueries,
    /** The expression of `loop` that holds the difference, when `loop` is no FOR. */
    private readonly within?: Expression,
  ) {}

  /** Whether running `node` may store to a variable of the difference. */
  private changes(node: ASTNode): boolean {
    const { goal, ask } = this;
    const hit = (e: Expression): boolean => {
      const stored = pathOf(e, ask.constant);
      return (
        stored !== undefined && goal.paths.some((p) => mayChange(stored, p))
      );
    };
    let found = false;
    walkAST(node, (n) => {
      if (found) return false;
      switch (n.kind) {
        case "AssignmentStatement":
          found = hit((n as AssignmentStatement).target);
          break;
        case "RefAssignStatement":
          found = hit((n as RefAssignStatement).target);
          break;
        case "ForStatement": {
          const root = (n as ForStatement).controlVariable.toUpperCase();
          found = goal.paths.some((p) => mayChange({ root, steps: [] }, p));
          break;
        }
        case "ExternalCodePragma":
          found = goal.paths.length > 0;
          break;
        case "FunctionCallExpression":
        case "MethodCallExpression": {
          const call = n as FunctionCallExpression | MethodCallExpression;
          const addresses =
            call.kind === "FunctionCallExpression" &&
            /^(ADR|REF)$/i.test(call.functionName);
          found =
            call.arguments.some(
              (a) =>
                hit(a.value) &&
                (a.isOutput || addresses || ask.storesArgument(call, a)),
            ) || goal.paths.some((p) => ask.storesByName(call, p.root));
          break;
        }
      }
      return undefined;
    });
    return found;
  }

  private changesAny(nodes: readonly ASTNode[]): boolean {
    return nodes.some((n) => this.changes(n));
  }

  private holds(node: ASTNode, sought: ASTNode = this.loop): boolean {
    let found = false;
    walkAST(node, (n) => {
      if (n === sought) found = true;
      return found ? false : undefined;
    });
    return found;
  }

  /** `known` at the start of the statement carried on to the expression `within` of it. */
  private inside(
    stmt: Statement,
    before: boolean,
    within: Expression,
  ): boolean {
    const { goal, ask } = this;
    if (stmt.kind === "AssignmentStatement") {
      // Stored once both sides are known
      return this.inExpression(
        this.holds(stmt.value, within) ? stmt.value : stmt.target,
        before && !this.changesAny([stmt.target, stmt.value]),
        within,
      );
    }
    if (stmt.kind === "IfStatement") {
      let known = before;
      for (const { condition } of [stmt, ...stmt.elsifClauses]) {
        const kept = !this.changes(condition);
        if (this.holds(condition, within)) {
          return this.inExpression(condition, known && kept, within);
        }
        known = kept && (known || provenBy(condition, false, goal, ask));
      }
      return false;
    }
    if (stmt.kind === "CaseStatement") {
      return before && !this.changes(stmt.selector);
    }
    if (stmt.kind === "WhileStatement" || stmt.kind === "RepeatStatement") {
      return this.inExpression(
        stmt.condition,
        before && !this.changes(stmt),
        within,
      );
    }
    return before && !this.changes(stmt);
  }

  /** `known`, or what the left operand of an AND_THEN or OR_ELSE around `within` proves. */
  private inExpression(
    e: Expression,
    known: boolean,
    within: Expression,
  ): boolean {
    const { goal, ask } = this;
    let proven = known;
    walkAST(e, (n) => {
      if (proven || n.kind !== "BinaryExpression") return undefined;
      const { operator, left, right } = n as BinaryExpression;
      if (
        (operator === "AND_THEN" || operator === "OR_ELSE") &&
        this.holds(right, within) &&
        !this.changes(e)
      ) {
        proven = provenBy(left, operator === "AND_THEN", goal, ask);
      }
      return undefined;
    });
    return proven;
  }

  /** `proven` at the start of `body` carried on to the loop; undefined when it is not in it. */
  reach(body: readonly Statement[], proven: boolean): boolean | undefined {
    let known = proven;
    for (const stmt of body) {
      if (stmt === this.loop) {
        return this.within === undefined
          ? known && !this.changes(stmt)
          : this.inside(stmt, known, this.within);
      }
      if (this.holds(stmt)) return this.enter(stmt, known);
      known = this.after(stmt, known);
    }
    return undefined;
  }

  private enter(stmt: Statement, before: boolean): boolean {
    const { goal, ask } = this;
    switch (stmt.kind) {
      case "IfStatement": {
        let known = before;
        const branches = [
          { condition: stmt.condition, body: stmt.thenStatements },
          ...stmt.elsifClauses.map((c) => ({
            condition: c.condition,
            body: c.statements,
          })),
        ];
        for (const { condition, body } of branches) {
          const kept = !this.changes(condition);
          const inside = this.reach(
            body,
            kept && (known || provenBy(condition, true, goal, ask)),
          );
          if (inside !== undefined) return inside;
          known = kept && (known || provenBy(condition, false, goal, ask));
        }
        return this.reach(stmt.elseStatements, known) ?? false;
      }
      case "CaseStatement": {
        const known = before && !this.changes(stmt.selector);
        for (const body of [
          ...stmt.cases.map((c) => c.statements),
          stmt.elseStatements,
        ]) {
          const inside = this.reach(body, known);
          if (inside !== undefined) return inside;
        }
        return false;
      }
      case "WhileStatement": {
        const tested =
          !this.changes(stmt.condition) &&
          provenBy(stmt.condition, true, goal, ask);
        return (
          this.reach(stmt.body, tested || (before && !this.changes(stmt))) ??
          false
        );
      }
      case "ForStatement":
      case "RepeatStatement":
        return this.reach(stmt.body, before && !this.changes(stmt)) ?? false;
      default:
        return false;
    }
  }

  /** What is known after a statement without the loop. */
  private after(stmt: Statement, before: boolean): boolean {
    const { goal, ask } = this;
    if (stmt.kind === "AssignmentStatement") {
      if (before && !this.changes(stmt)) return true;
      return this.assigned(stmt);
    }
    if (stmt.kind !== "IfStatement") return before && !this.changes(stmt);
    // Branches that leave store nothing the loop sees
    const branches = [
      { condition: stmt.condition, body: stmt.thenStatements },
      ...stmt.elsifClauses.map((c) => ({
        condition: c.condition,
        body: c.statements,
      })),
    ];
    let known = before;
    let through = false;
    for (const { condition, body } of branches) {
      if (this.changes(condition)) known = false;
      else if (!through && !known) {
        known = leaves(body) && provenBy(condition, false, goal, ask);
      }
      if (leaves(body)) continue;
      through = true;
      if (this.changesAny(body)) return false;
    }
    if (!leaves(stmt.elseStatements)) {
      return known && !this.changesAny(stmt.elseStatements);
    }
    // Only the first condition holding leads on
    return (
      known ||
      (branches.length === 1 &&
        !this.changes(stmt.condition) &&
        provenBy(stmt.condition, true, goal, ask))
    );
  }

  /** `n := 5` and `n := SIZEOF(a) / SIZEOF(a[0])` as what `n` is from there. */
  private assigned(stmt: AssignmentStatement): boolean {
    if (stmt.setReset !== undefined || stmt.attempt === true) return false;
    const value = unparenthesized(stmt.value);
    const target = operandSum(stmt.target, this.ask);
    if (target === undefined || target.factors.size !== 1) return false;
    return startsAt(this.goal, target, value, this.ask);
  }
}

/** Whether `goal >= 0` where the variable `target` has `value`. */
function startsAt(
  goal: Sum,
  target: Sum,
  value: Expression,
  ask: CountGuardQueries,
): boolean {
  const inner = unparenthesized(value);
  const constant = ask.constant(inner);
  const least = isElementCount(inner) ? 1n : constant;
  if (least === undefined) return false;
  const known: Sum = { constant: least, factors: new Map(), paths: [] };
  return (
    follows(goal, plus(target, known, -1n)) ||
    (constant !== undefined && follows(goal, plus(known, target, -1n)))
  );
}

/**
 * Whether none of `differences`, in the end value of `loop` or, for another
 * statement, in its expression `within`, is below 0 there.
 * `body` is the whole body the loop stands in; `initial` gives the count
 * of elements a variable is declared with, when nothing else stores to it.
 */
export function differencesProven(
  body: readonly Statement[],
  loop: Statement,
  differences: readonly Expression[],
  ask: CountGuardQueries,
  initial: (e: Expression) => Expression | undefined,
  within?: Expression,
): boolean {
  return differences.every((difference) => {
    const goal = sumOf(difference, ask, true);
    if (goal === undefined) return false;
    const nothing: Sum = { constant: 0n, factors: new Map(), paths: [] };
    let start = follows(goal, nothing);
    walkAST(difference, (node) => {
      const e = node as Expression;
      const value = initial(e);
      const target = value === undefined ? undefined : operandSum(e, ask);
      if (value !== undefined && target !== undefined) {
        start ||= startsAt(goal, target, value, ask);
      }
    });
    return new Walk(goal, loop, ask, within).reach(body, start) ?? false;
  });
}
