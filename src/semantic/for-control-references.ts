// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Where a reference or pointer may refer to a FOR control variable: a walk
 * over a POU's statements in the order they run. References taken in that
 * body count (`r := REF(i)`, `p := ADR(i)`, `r REF= i`), and the variables
 * the caller names as given one by another body.
 */

import type {
  ASTNode,
  AssignmentStatement,
  Expression,
  RefAssignStatement,
  Statement,
  TypeReference,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";

/** The name of a plain variable access (no member, index or dereference). */
export function plainName(e: ASTNode): string | undefined {
  if (e.kind !== "VariableExpression") return undefined;
  const v = e as VariableExpression;
  return v.fieldAccess.length === 0 &&
    v.subscripts.length === 0 &&
    !v.isDereference &&
    (v.accessChain === undefined || v.accessChain.length === 0)
    ? v.name
    : undefined;
}

/** A POU body, as far as its references depend on it. */
export interface ReferenceBody {
  body: readonly Statement[];
  /** The type of each variable in scope, by upper-cased name. */
  vars: ReadonlyMap<string, TypeReference>;
  /** The variables a run of the body starts anew, by upper-cased name. */
  transient: ReadonlySet<string>;
}

/** The names that may refer to the control variable at a point. */
type State = ReadonlySet<string>;

const union = (a: State, b: State): State => {
  if (a === b) return a;
  const out = new Set(a);
  for (const n of b) out.add(n);
  return out.size === a.size ? a : out;
};

const unwrapped = (e: Expression): Expression =>
  e.kind === "ParenthesizedExpression" ? unwrapped(e.expression) : e;

/** The operand of `REF(x)` or `ADR(x)`. */
function referenced(e: Expression): Expression | undefined {
  if (e.kind === "RefExpression") return unwrapped(e.operand);
  if (e.kind !== "FunctionCallExpression" || e.arguments.length !== 1) {
    return undefined;
  }
  const fn = e.functionName.toUpperCase();
  return fn === "REF" || fn === "ADR"
    ? unwrapped(e.arguments[0]!.value)
    : undefined;
}

/**
 * For each assignment of `pou` that runs, the variables that may refer to
 * `control` (upper case; undefined where the body cannot name it) just
 * before it; and all that ever do. `elsewhere`: the variables another body
 * may give a reference to it, before a run and in any call.
 */
export function controlReferences(
  pou: ReferenceBody,
  control: string | undefined,
  elsewhere: ReadonlySet<string> = new Set(),
): { at: ReadonlyMap<Statement, State>; all: State } {
  const isControl = (e: Expression): boolean =>
    control !== undefined && plainName(e)?.toUpperCase() === control;
  const all = new Set<string>(elsewhere);
  // Variables given a reference taken in this body
  const assigned = new Set<string>(["NULL", ...elsewhere]);
  // Variables whose own address is taken: changed at any point
  const pinned = new Set<string>();
  for (const stmt of pou.body) {
    walkAST(stmt, (n) => {
      if (n.kind === "AssignmentStatement") {
        const a = n as AssignmentStatement;
        const target = plainName(a.target);
        const operand = referenced(unwrapped(a.value));
        if (target !== undefined && operand !== undefined) {
          assigned.add(target.toUpperCase());
          if (isControl(operand)) all.add(target.toUpperCase());
        }
      } else if (n.kind === "RefAssignStatement") {
        const a = n as RefAssignStatement;
        const target = plainName(a.target);
        if (target !== undefined && isControl(a.source)) {
          all.add(target.toUpperCase());
        }
      }
      const operand = referenced(n as Expression);
      const name = operand === undefined ? undefined : plainName(operand);
      if (name !== undefined) pinned.add(name.toUpperCase());
    });
  }
  if (control !== undefined) all.delete(control);
  const at = new Map<Statement, State>();
  if (all.size === 0) return { at, all };
  const always = new Set([...all].filter((n) => pinned.has(n)));

  const isReference = (upper: string): boolean =>
    pou.vars.get(upper)?.referenceKind === "reference_to";
  /** Whether the address of `target` may be the control variable's; undefined when not known. */
  const mayBeControl = (
    target: Expression,
    state: State,
  ): boolean | undefined => {
    if (isControl(target)) return true;
    if (target.kind !== "VariableExpression") return undefined;
    const upper = target.name.toUpperCase();
    if (plainName(target) !== undefined) {
      return isReference(upper) && state.has(upper);
    }
    const throughPointer =
      target.isDereference ||
      target.accessChain?.some((s) => s.kind === "dereference") === true;
    return throughPointer ? undefined : false;
  };
  /** The state after `name` is given a reference that may (also where not known) be the control variable's. */
  const given = (
    name: string | undefined,
    may: boolean | undefined,
    state: State,
  ): State => {
    const upper = name?.toUpperCase();
    if (upper === undefined || !all.has(upper)) return state;
    const added = may !== false;
    if (added === state.has(upper) || always.has(upper)) return state;
    const out = new Set(state);
    if (added) out.add(upper);
    else out.delete(upper);
    return out;
  };
  /** A call may give a variable it is passed any reference the body takes, and one another body sets its own. */
  const afterCalls = (node: ASTNode, state: State): State => {
    const passed = new Set<string>();
    walkAST(node, (n) => {
      if (
        n.kind === "MethodCallExpression" ||
        (n.kind === "FunctionCallExpression" &&
          referenced(n as Expression) === undefined)
      ) {
        for (const name of elsewhere) if (all.has(name)) passed.add(name);
      }
      if (n.kind !== "Argument") return;
      const { value } = n as ASTNode & { value: Expression };
      const upper = plainName(value)?.toUpperCase();
      if (upper !== undefined && all.has(upper)) passed.add(upper);
    });
    return union(state, passed);
  };

  /** What leaves a statement other than at its end. */
  interface Exits {
    exit: State | undefined;
    next: State | undefined;
    done: State | undefined;
  }
  const join = (
    a: State | undefined,
    b: State | undefined,
  ): State | undefined =>
    a === undefined ? b : b === undefined ? a : union(a, b);

  // Undefined: the point is not reached
  const run = (
    statements: readonly Statement[],
    start: State | undefined,
    exits: Exits,
  ): State | undefined => {
    let state = start;
    for (const s of statements) {
      if (state === undefined) return undefined;
      state = step(s, state, exits);
    }
    return state;
  };
  const loop = (
    parts: readonly Statement[],
    start: State,
    exits: Exits,
    /** The body runs at least once. */
    once: boolean,
  ): State | undefined => {
    const own: Exits = { exit: undefined, next: undefined, done: exits.done };
    let head = start;
    for (;;) {
      own.next = join(run(parts, head, own), own.next);
      const again = own.next === undefined ? head : union(head, own.next);
      if (again === head) break;
      head = again;
    }
    exits.done = own.done;
    return join(once ? own.next : head, own.exit);
  };
  const step = (
    s: Statement,
    state: State,
    exits: Exits,
  ): State | undefined => {
    switch (s.kind) {
      case "AssignmentStatement": {
        at.set(s, union(at.get(s) ?? new Set(), state));
        const before = afterCalls(s.value, state);
        const target = plainName(s.target);
        const value = unwrapped(s.value);
        const operand = referenced(value);
        if (operand !== undefined) {
          return given(target, mayBeControl(operand, before), before);
        }
        // A plain value given to a REFERENCE TO goes into its target
        if (target === undefined || isReference(target.toUpperCase())) {
          return before;
        }
        const from = plainName(value)?.toUpperCase();
        const may =
          from !== undefined
            ? isReference(from) || !assigned.has(from)
              ? undefined
              : before.has(from)
            : value.kind === "LiteralExpression"
              ? false
              : undefined;
        return given(target, may, before);
      }
      case "RefAssignStatement": {
        const before = afterCalls(s.source, state);
        const may =
          s.unbinds === true
            ? false
            : mayBeControl(unwrapped(s.source), before);
        return given(plainName(s.target), may, before);
      }
      case "IfStatement": {
        let test = afterCalls(s.condition, state);
        let out = run(s.thenStatements, test, exits);
        for (const clause of s.elsifClauses) {
          test = afterCalls(clause.condition, test);
          out = join(out, run(clause.statements, test, exits));
        }
        return join(out, run(s.elseStatements, test, exits));
      }
      case "CaseStatement": {
        const test = afterCalls(s.selector, state);
        let out = run(s.elseStatements, test, exits);
        for (const c of s.cases)
          out = join(out, run(c.statements, test, exits));
        return out;
      }
      case "ForStatement": {
        let test = afterCalls(s.start, state);
        test = afterCalls(s.end, test);
        if (s.step !== undefined) test = afterCalls(s.step, test);
        return loop(s.body, test, exits, false);
      }
      case "WhileStatement":
        return loop(s.body, afterCalls(s.condition, state), exits, false);
      case "RepeatStatement": {
        const out = loop(s.body, state, exits, true);
        return out && afterCalls(s.condition, out);
      }
      case "ExitStatement":
        exits.exit = join(exits.exit, state);
        return undefined;
      case "ContinueStatement":
        exits.next = join(exits.next, state);
        return undefined;
      case "ReturnStatement":
        exits.done = join(exits.done, state);
        return undefined;
      default:
        return afterCalls(s, state);
    }
  };

  // The next run of a POU starts with what the last one left in its instance
  let entry: State = union(always, elsewhere);
  for (;;) {
    const exits: Exits = { exit: undefined, next: undefined, done: undefined };
    const end = join(run(pou.body, entry, exits), exits.done);
    const kept = new Set([...(end ?? [])].filter((n) => !pou.transient.has(n)));
    const again = union(entry, kept);
    if (again === entry) break;
    entry = again;
  }
  return { at, all };
}
