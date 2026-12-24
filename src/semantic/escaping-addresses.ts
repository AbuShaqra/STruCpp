// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Addresses of a call's own variables that outlive the call.
 *
 * A local, input or result of a FUNCTION or METHOD, and a VAR_TEMP of any
 * POU, exists during one call. Its address (`ADR(x)`, `REF(x)`, `r REF= x`)
 * stored in a result, an output, an in/out, a member or a global is left
 * pointing at freed memory. Only what certainly names such a variable is
 * reported: an in/out, a global, a member and anything reached through a
 * pointer or reference of unknown origin are not. A local pointer counts as
 * the address of a local when every value it is given is one.
 */

import type {
  AccessStep,
  AssignmentStatement,
  Expression,
  ForStatement,
  FunctionCallExpression,
  MethodCallExpression,
  RefAssignStatement,
  RefExpression,
  Statement,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import { stripEnEno, walkAST } from "../ast-utils.js";
import type { SourceSpan } from "../types.js";

/** One call's body as the check needs it. */
export interface CallBody {
  blocks: readonly VarBlock[];
  body: readonly Statement[];
  /** A FUNCTION or METHOD: its VAR and VAR_INPUT end with the call too. */
  ownsLocals: boolean;
  /** The name of the FUNCTION or METHOD, which holds its result. */
  result?: string;
  /** The reference levels of an access, outermost first; undefined when its type is not known. */
  levels: (access: VariableExpression) => readonly string[] | undefined;
  /** Whether a name the body does not declare is a variable: a member or a global. */
  isVariable: (name: string) => boolean;
  /** Whether the source declares a FUNCTION of the name, which hides ADR or SEL. */
  userFunction: (name: string) => boolean;
}

/** An address that outlives its variable. */
export interface EscapingAddress {
  /** What keeps the address, as written. */
  target: string;
  /** The variable, or the local pointer that holds its address. */
  source: string;
  /** `source` is a pointer or reference to the variable. */
  indirect: boolean;
  span: SourceSpan;
}

/** What a value is: an address of a variable of the call, no address, or any other. */
type Origin = { local: string; indirect: boolean } | "null" | "other";

const SELECTIONS: Readonly<Record<string, number>> = {
  SEL: 1,
  MUX: 1,
  MOVE: 0,
};

function unparenthesized(e: Expression): Expression {
  while (e.kind === "ParenthesizedExpression") e = e.expression;
  return e;
}

function stepsOf(e: VariableExpression): readonly AccessStep[] {
  return (
    e.accessChain ?? [
      ...(e.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: e.subscripts }]
        : []),
      ...e.fieldAccess.map((name) => ({ kind: "field" as const, name })),
      ...(e.isDereference ? [{ kind: "dereference" as const }] : []),
    ]
  );
}

/** `e` with its first `count` access steps only. */
function prefix(e: VariableExpression, count: number): VariableExpression {
  return {
    ...e,
    subscripts: [],
    fieldAccess: [],
    isDereference: false,
    accessChain: stepsOf(e).slice(0, count),
  };
}

function written(e: VariableExpression): string {
  return (
    e.name.toUpperCase() +
    stepsOf(e)
      .map((s) =>
        s.kind === "field"
          ? `.${s.name.toUpperCase()}`
          : s.kind === "subscript"
            ? "[...]"
            : "^",
      )
      .join("")
  );
}

class CallAddresses {
  /** Upper-case names of the variables that end with the call. */
  private readonly temporary = new Set<string>();
  /** Upper-case names of the outputs and in/outs of the call. */
  private readonly parameters = new Set<string>();
  /** Local pointers and references whose every value is the address of a local. */
  private readonly holders = new Set<string>();
  private readonly result: string | undefined;

  constructor(private readonly call: CallBody) {
    this.result = call.result?.toUpperCase();
    const pointers = new Set<string>();
    for (const block of call.blocks) {
      const local = call.ownsLocals && block.isStatic !== true;
      const ends =
        block.blockType === "VAR_TEMP" ||
        (local &&
          (block.blockType === "VAR" || block.blockType === "VAR_INPUT"));
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          const upper = name.toUpperCase();
          if (ends) {
            this.temporary.add(upper);
            if (block.blockType !== "VAR_INPUT") pointers.add(upper);
          } else if (
            call.ownsLocals &&
            (block.blockType === "VAR_OUTPUT" ||
              block.blockType === "VAR_IN_OUT")
          ) {
            this.parameters.add(upper);
          }
        }
      }
    }
    this.findHolders(pointers);
  }

  /** Every store of an address that outlives its variable. */
  escaping(): EscapingAddress[] {
    const found: EscapingAddress[] = [];
    this.eachStore((target, origin, stmt) => {
      if (typeof origin === "string") return;
      const to = unparenthesized(target);
      if (to.kind !== "VariableExpression" || !this.outlives(to, stmt)) return;
      if (this.replacedLater(to, stmt)) return;
      found.push({
        target: written(to),
        source: origin.local,
        indirect: origin.indirect,
        span: stmt.sourceSpan,
      });
    }, false);
    return found;
  }

  /** Each assignment and binding of the body with what it stores. */
  private eachStore(
    visit: (
      target: Expression,
      origin: Origin,
      stmt: AssignmentStatement | RefAssignStatement,
    ) => void,
    every: boolean,
  ): void {
    for (const root of this.call.body) {
      walkAST(root, (node) => {
        if (node.kind === "AssignmentStatement") {
          const stmt = node as AssignmentStatement;
          visit(stmt.target, this.valueOrigin(stmt.value, every), stmt);
        } else if (node.kind === "RefAssignStatement") {
          const stmt = node as RefAssignStatement;
          visit(stmt.target, this.boundOrigin(stmt), stmt);
        }
      });
    }
  }

  /** What `r REF= x` binds. */
  private boundOrigin(stmt: RefAssignStatement): Origin {
    return stmt.unbinds === true ? "null" : this.addressOrigin(stmt.source);
  }

  /**
   * Grows the set of local pointers that hold addresses of locals only: each
   * has such a value and no other, and nothing else can write it.
   */
  private findHolders(pointers: ReadonlySet<string>): void {
    const candidates = new Set(
      [...pointers].filter((name) => this.rootLevels(name).length > 0),
    );
    const plain = (e: Expression): string | undefined => {
      const v = unparenthesized(e);
      return v.kind === "VariableExpression" && stepsOf(v).length === 0
        ? v.name.toUpperCase()
        : undefined;
    };
    const drop = (e: Expression | undefined): void => {
      const name = e === undefined ? undefined : plain(e);
      if (name !== undefined) candidates.delete(name);
    };
    for (const root of this.call.body) {
      walkAST(root, (node) => {
        if (node.kind === "RefExpression") {
          const { operand } = node as RefExpression;
          if (!this.isReference(operand)) drop(operand);
        } else if (node.kind === "ForStatement") {
          candidates.delete(
            (node as ForStatement).controlVariable.toUpperCase(),
          );
        } else if (
          node.kind === "FunctionCallExpression" ||
          node.kind === "MethodCallExpression"
        ) {
          const call = node as FunctionCallExpression | MethodCallExpression;
          const selects =
            call.kind === "FunctionCallExpression" &&
            this.selectionStart(call) !== undefined;
          for (const arg of selects ? [] : call.arguments) {
            // `ADR(r)` of a REFERENCE TO is the address of its target
            if (arg.isOutput || !this.isReference(arg.value)) drop(arg.value);
          }
        }
      });
    }
    for (let grown = true; grown; ) {
      grown = false;
      const values = new Map<string, Origin[]>();
      const add = (name: string | undefined, origin: Origin): void => {
        if (name === undefined || !candidates.has(name)) return;
        values.set(name, [...(values.get(name) ?? []), origin]);
      };
      for (const block of this.call.blocks) {
        for (const decl of block.declarations) {
          if (decl.initialValue === undefined) continue;
          const value = unparenthesized(decl.initialValue);
          for (const name of decl.names) {
            const upper = name.toUpperCase();
            add(
              upper,
              value.kind === "VariableExpression" &&
                this.rootLevels(upper)[0] === "reference_to"
                ? this.addressOrigin(value)
                : this.valueOrigin(value, true),
            );
          }
        }
      }
      this.eachStore((target, origin, stmt) => {
        const name = plain(target);
        // `r := v` of a REFERENCE TO writes its target, it does not rebind it
        if (
          name === undefined ||
          (stmt.kind === "AssignmentStatement" &&
            this.rootLevels(name)[0] === "reference_to") ||
          (stmt.kind === "AssignmentStatement" && this.moves(name, stmt.value))
        ) {
          return;
        }
        add(name, origin);
      }, true);
      for (const [name, origins] of values) {
        if (
          !this.holders.has(name) &&
          origins.some((o) => typeof o !== "string") &&
          origins.every((o) => o !== "other")
        ) {
          this.holders.add(name);
          grown = true;
        }
      }
    }
  }

  /** `p := p + n`: the same variable or its neighbour. */
  private moves(name: string, value: Expression): boolean {
    const v = unparenthesized(value);
    if (v.kind !== "BinaryExpression" || !/^[+-]$/.test(v.operator)) {
      return false;
    }
    const left = unparenthesized(v.left);
    return (
      left.kind === "VariableExpression" &&
      left.name.toUpperCase() === name &&
      stepsOf(left).length === 0
    );
  }

  private rootLevels(name: string): readonly string[] {
    for (const block of this.call.blocks) {
      for (const decl of block.declarations) {
        if (!decl.names.some((n) => n.toUpperCase() === name)) continue;
        return (
          this.call.levels({
            kind: "VariableExpression",
            sourceSpan: decl.sourceSpan,
            name,
            subscripts: [],
            fieldAccess: [],
            isDereference: false,
          }) ?? []
        );
      }
    }
    return [];
  }

  private isReference(e: Expression): boolean {
    const v = unparenthesized(e);
    return (
      v.kind === "VariableExpression" &&
      this.call.levels(v)?.[0] === "reference_to"
    );
  }

  /** The first operand SEL, MUX or MOVE can give; undefined for another call. */
  private selectionStart(call: FunctionCallExpression): number | undefined {
    const upper = call.functionName.toUpperCase();
    return this.call.userFunction(upper) ? undefined : SELECTIONS[upper];
  }

  /**
   * What the pointer value `value` is. A selection is the address of a local
   * when one of its operands is, or with `every` when each of them is.
   */
  private valueOrigin(value: Expression, every: boolean): Origin {
    const v = unparenthesized(value);
    if (v.kind === "RefExpression") return this.addressOrigin(v.operand);
    if (
      v.kind === "LiteralExpression" &&
      (v.literalType === "NULL" || Number(v.rawValue) === 0)
    ) {
      return "null";
    }
    if (v.kind === "BinaryExpression") {
      if (v.operator !== "+" && v.operator !== "-") return "other";
      const left = this.valueOrigin(v.left, every);
      const right = this.valueOrigin(v.right, every);
      if (v.operator === "-") {
        // The difference of two addresses is a number
        return typeof right === "string" && !this.isPointer(v.right)
          ? left
          : "other";
      }
      return typeof left !== "string" ? left : right;
    }
    if (v.kind === "FunctionCallExpression") {
      const args = stripEnEno(v.arguments).filter((a) => !a.isOutput);
      const upper = v.functionName.toUpperCase();
      if (upper === "ADR" && !this.call.userFunction("ADR")) {
        return args[0] === undefined
          ? "other"
          : this.addressOrigin(args[0].value);
      }
      const start = this.selectionStart(v);
      if (start === undefined) return "other";
      const origins = args
        .slice(start)
        .map((a) => this.valueOrigin(a.value, every));
      if (every && origins.includes("other")) return "other";
      return origins.find((o) => typeof o !== "string") ?? "other";
    }
    return v.kind === "VariableExpression" &&
      stepsOf(v).length === 0 &&
      this.holders.has(v.name.toUpperCase()) &&
      !this.isReference(v)
      ? { local: v.name.toUpperCase(), indirect: true }
      : "other";
  }

  private isPointer(e: Expression): boolean {
    const v = unparenthesized(e);
    return (
      v.kind !== "LiteralExpression" &&
      (v.kind !== "VariableExpression" ||
        (this.call.levels(v)?.length ?? 1) > 0)
    );
  }

  /** What the address of `operand` is. */
  private addressOrigin(operand: Expression): Origin {
    const v = unparenthesized(operand);
    if (v.kind !== "VariableExpression" || v.globalDot !== undefined) {
      return "other";
    }
    const upper = v.name.toUpperCase();
    const steps = stepsOf(v);
    let from = 0;
    let indirect = false;
    if (this.holders.has(upper)) {
      const kind = this.rootLevels(upper)[0];
      const first = steps[0]?.kind;
      if (kind === "reference_to") {
        indirect = true;
        from = 1;
      } else if (
        first === "dereference" ||
        (first === "subscript" && kind === "pointer_to")
      ) {
        indirect = true;
        from = 1;
      }
    }
    if (
      !indirect &&
      (!(this.temporary.has(upper) || upper === this.result) ||
        this.parameters.has(upper))
    ) {
      return "other";
    }
    for (let i = from; i <= steps.length; i++) {
      const levels = this.call.levels(prefix(v, i));
      if (levels === undefined) return "other";
      // The address of a pointer is a local's, what it points to is not
      if (levels.length > 0 && (i < steps.length || levels[0] === REFERENCE)) {
        return "other";
      }
    }
    return { local: written(indirect ? prefix(v, 0) : v), indirect };
  }

  /** `target` is a pointer or reference that exists after the call. */
  private outlives(
    target: VariableExpression,
    stmt: AssignmentStatement | RefAssignStatement,
  ): boolean {
    const levels = this.call.levels(target);
    const binds = stmt.kind === "RefAssignStatement";
    if (levels?.[0] === undefined) return false;
    // `r := v` writes the variable a REFERENCE TO names
    if (!binds && levels[0] === REFERENCE) return false;
    const upper = target.name.toUpperCase();
    const steps = stepsOf(target);
    const self = upper === "THIS" || upper === "SUPER";
    const own =
      target.globalDot === undefined &&
      (upper === this.result || this.parameters.has(upper));
    if (!own && !self) {
      if (target.globalDot === undefined && this.temporary.has(upper)) {
        return false;
      }
      if (!this.call.isVariable(upper)) return false;
    }
    const start = self && steps[0]?.kind === "dereference" ? 2 : self ? 1 : 0;
    for (let i = start; i < steps.length; i++) {
      if ((this.call.levels(prefix(target, i))?.length ?? 1) > 0) return false;
    }
    return !steps.slice(self ? 1 : 0).some((s) => s.kind === "dereference");
  }

  /** A later statement of the body itself gives `target` another value, on every path. */
  private replacedLater(
    target: VariableExpression,
    stmt: AssignmentStatement | RefAssignStatement,
  ): boolean {
    if (stepsOf(target).some((s) => s.kind === "subscript")) return false;
    const key = written(target);
    let within = -1;
    let returns = false;
    this.call.body.forEach((root, i) => {
      walkAST(root, (node) => {
        if (node === stmt) within = i;
        if (node.kind === "ReturnStatement") returns = true;
      });
    });
    if (returns || within < 0) return false;
    return this.call.body.slice(within + 1).some((next) => {
      if (
        next.kind !== "AssignmentStatement" &&
        next.kind !== "RefAssignStatement"
      ) {
        return false;
      }
      const to = unparenthesized(next.target);
      if (to.kind !== "VariableExpression" || written(to) !== key) return false;
      return (
        typeof (next.kind === "RefAssignStatement"
          ? this.boundOrigin(next)
          : this.valueOrigin(next.value, false)) === "string"
      );
    });
  }
}

const REFERENCE = "reference_to";

/** The addresses `call` stores where they outlive the variable they name. */
export function escapingAddresses(call: CallBody): EscapingAddress[] {
  return new CallAddresses(call).escaping();
}
