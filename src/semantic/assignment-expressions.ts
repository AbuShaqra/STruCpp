// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An assignment inside an expression (feature assignment_expressions):
 *
 *   IF (a := b) = 0 THEN ...   →   a := b;  IF a = 0 THEN ...
 *
 * The parser gives `(a := b)` as a structure initializer, which no statement
 * takes. The store becomes a statement before the one it stands in, and the
 * target, read back, its value. It is refused where that changes what runs:
 * a part that may not be evaluated, or one before it that the store may change.
 */

import type {
  AssignmentStatement,
  ASTNode,
  BinaryExpression,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  IfStatement,
  LiteralExpression,
  Statement,
  StructInitializerExpression,
  VarBlock,
  VariableExpression,
  WhileStatement,
} from "../frontend/ast.js";
import { getChildren, holdsCall, walkAST } from "../ast-utils.js";
import type { LibraryManifest } from "../library/library-manifest.js";
import type { CompileError, SourceSpan } from "../types.js";
import { PathShapes } from "./path-shapes.js";

/** Functions that evaluate only the argument they select, after the first. */
const SELECTING: ReadonlySet<string> = new Set(["SEL", "MUX"]);

/** Operators that take a variable, or its type, and evaluate nothing. */
const UNEVALUATED: ReadonlySet<string> = new Set([
  "SIZEOF",
  "XSIZEOF",
  "ADR",
  "ADRINST",
  "BITADR",
  "REF",
  "INDEXOF",
  "__VARINFO",
  "__POUNAME",
  "__ISVALIDREF",
]);

/** What the statement evaluates before the part looked at. */
interface Before {
  call: boolean;
  /** Upper-case names of the plain variables of the POU read so far. */
  locals: Set<string>;
  /** Something else is read: a global, a pointer's target, a member of either. */
  other: boolean;
}

const nothing = (): Before => ({
  call: false,
  locals: new Set(),
  other: false,
});

/** `(target := value)` of a statement, as the parser gives it. */
function storeOf(
  node: ASTNode,
): { target: Expression; value: Expression } | undefined {
  if (node.kind !== "StructInitializerExpression") return undefined;
  const { elements, assigns } = node as StructInitializerExpression;
  const [element] = elements;
  if (element === undefined || elements.length !== 1) return undefined;
  const target: VariableExpression = {
    kind: "VariableExpression",
    sourceSpan: {
      ...element.sourceSpan,
      endLine: element.sourceSpan.startLine,
      endCol: element.sourceSpan.startCol + element.name.length - 1,
    },
    name: element.name,
    subscripts: [],
    fieldAccess: [],
    isDereference: false,
    accessChain: [],
  };
  return { target: assigns ?? target, value: element.value };
}

/** `NOT (a := b)`, which the parser gives as the call NOT with an input `a`. */
function storeOfNot(call: FunctionCallExpression, names: Names): void {
  const [arg] = call.arguments;
  const { name } = arg ?? {};
  if (
    arg === undefined ||
    call.arguments.length !== 1 ||
    name === undefined ||
    arg.isOutput ||
    // NOT's own input, unless a variable has the name
    (["IN", "EN"].includes(name.toUpperCase()) && !names.declares(name))
  ) {
    return;
  }
  const { sourceSpan, value } = arg;
  const store: StructInitializerExpression = {
    kind: "StructInitializerExpression",
    sourceSpan,
    elements: [{ kind: "StructElementInitializer", sourceSpan, name, value }],
  };
  delete arg.name;
  arg.value = store;
}

/** Whether the path of `e` goes through a pointer. */
function hasPointer(e: VariableExpression): boolean {
  return (
    e.isDereference ||
    (e.accessChain ?? []).some((s) => s.kind === "dereference")
  );
}

/** The declarations a body sees. */
class Names {
  constructor(
    /** Those of the body and of its POU, the nearest first. */
    private readonly blocks: readonly VarBlock[],
    private readonly shapes: PathShapes,
    /** The FUNCTION_BLOCK of the body: a bare name may be its PROPERTY. */
    private readonly owner: FunctionBlockDeclaration | undefined,
    private readonly globals: readonly VarBlock[],
  ) {}

  declares(name: string): boolean {
    return this.shapes.variable(this.blocks, name.toUpperCase()) !== undefined;
  }

  /** `E.v`, a value of an enumeration. */
  isConstant(e: VariableExpression): boolean {
    return (
      e.accessChain?.length === 1 &&
      e.accessChain[0]!.kind === "field" &&
      !e.isDereference &&
      !this.declares(e.name) &&
      this.shapes.isEnumeration(e.name.toUpperCase())
    );
  }

  /** Whether `e` is a variable of the POU, or a part of one, that nothing but a pointer or reference to it reaches. */
  isPlain(e: VariableExpression): boolean {
    const root = this.shapes.variable(this.blocks, e.name.toUpperCase());
    if (root?.own !== true) return false;
    const reached = this.shapes.along(root.shape, e);
    return reached !== undefined && reached.kind !== "reference";
  }

  /** Whether reading `e` may run the GET of a PROPERTY. */
  mayRunCode(e: VariableExpression): boolean {
    if (this.isConstant(e)) return false;
    const upper = e.name.toUpperCase();
    const root = this.shapes.variable(this.blocks, upper);
    if (
      root === undefined &&
      this.owner !== undefined &&
      this.shapes.mayHaveProperty(this.owner, upper)
    ) {
      return true;
    }
    if (!(e.accessChain ?? []).some((s) => s.kind === "field")) return false;
    if (root !== undefined) {
      return this.shapes.along(root.shape, e) === undefined;
    }
    // It may be a variable of the base block
    if (this.owner?.extends !== undefined) return true;
    const list = this.globals.filter(
      (b) => b.globalListName?.toUpperCase() === upper,
    );
    const [first, ...rest] = e.accessChain ?? [];
    if (list.length > 0 && first?.kind === "field") {
      const member = this.shapes.variable(list, first.name.toUpperCase());
      const path = { ...e, accessChain: rest };
      return this.shapes.along(member?.shape, path) === undefined;
    }
    const from = this.shapes.variable(this.globals, upper);
    return this.shapes.along(from?.shape, e) === undefined;
  }
}

/** Whether `value` calls something, or may read a PROPERTY. */
function mayRunCode(value: Expression, names: Names): boolean {
  let found = holdsCall(value);
  walkAST(value, (node) => {
    found ||=
      node.kind === "VariableExpression" &&
      names.mayRunCode(node as VariableExpression);
    return !found;
  });
  return found;
}

class Lowering {
  readonly errors: CompileError[] = [];
  private stores: Statement[] = [];

  constructor(private readonly names: Names) {}

  /** The statements of `list`, with each assignment of an expression before its own. */
  list(list: Statement[]): void {
    const out: Statement[] = [];
    for (const statement of list) {
      const { before, replacement } = this.statement(statement);
      const [first] = before;
      if (first !== undefined && replacement.statementLabels !== undefined) {
        first.statementLabels = replacement.statementLabels;
        delete replacement.statementLabels;
      }
      out.push(...before, replacement);
    }
    list.splice(0, list.length, ...out);
  }

  private statement(s: Statement): {
    before: Statement[];
    replacement: Statement;
  } {
    const same = (
      before: Statement[] = [],
    ): ReturnType<Lowering["statement"]> => ({
      before,
      replacement: s,
    });
    switch (s.kind) {
      case "AssignmentStatement":
        return same(this.storesOf([s.value], false, s.target));
      case "FunctionCallStatement":
        return same(this.storesOf([s.call]));
      case "IfStatement":
        return same(this.ifStatement(s));
      case "CaseStatement": {
        const before = this.storesOf([s.selector]);
        for (const c of s.cases) this.list(c.statements);
        this.list(s.elseStatements);
        return same(before);
      }
      case "ForStatement": {
        const before = this.storesOf([s.start]);
        this.storesOf(s.step ? [s.end, s.step] : [s.end], true);
        this.list(s.body);
        return same(before);
      }
      case "WhileStatement": {
        this.list(s.body);
        const stores = this.storesOf([s.condition], s.forLoop !== undefined);
        return stores.length === 0
          ? same()
          : { before: [], replacement: this.testedInside(s, stores) };
      }
      case "RepeatStatement":
        this.list(s.body);
        s.body.push(...this.storesOf([s.condition], continues(s.body)));
        return same();
      default:
        return same();
    }
  }

  /** `ELSIF (a := b)`: the store runs once the conditions before it are FALSE. */
  private ifStatement(s: IfStatement): Statement[] {
    const before = this.storesOf([s.condition]);
    this.list(s.thenStatements);
    for (const [i, clause] of s.elsifClauses.entries()) {
      const stores = this.storesOf([clause.condition]);
      this.list(clause.statements);
      if (stores.length === 0) continue;
      const rest: IfStatement = {
        kind: "IfStatement",
        sourceSpan: clause.sourceSpan,
        made: "node",
        condition: clause.condition,
        thenStatements: clause.statements,
        elsifClauses: s.elsifClauses.slice(i + 1),
        elseStatements: s.elseStatements,
      };
      // The clauses after it, and the ELSE
      s.elsifClauses = s.elsifClauses.slice(0, i);
      s.elseStatements = [...stores, rest, ...this.ifStatement(rest)];
      return before;
    }
    this.list(s.elseStatements);
    return before;
  }

  /** `WHILE (a := b) > 0 DO`: the store runs before each test of the condition. */
  private testedInside(s: WhileStatement, stores: Statement[]): WhileStatement {
    const at = s.condition.sourceSpan;
    const always: LiteralExpression = {
      kind: "LiteralExpression",
      sourceSpan: at,
      made: "copy",
      literalType: "BOOL",
      value: true,
      rawValue: "TRUE",
    };
    const leave: IfStatement = {
      kind: "IfStatement",
      sourceSpan: at,
      made: "node",
      condition: s.condition,
      thenStatements: [],
      elsifClauses: [],
      elseStatements: [{ kind: "ExitStatement", sourceSpan: at, made: "copy" }],
    };
    return { ...s, condition: always, body: [...stores, leave, ...s.body] };
  }

  /** The stores of `parts`, given in the order they are evaluated in, each replaced by its target. */
  private storesOf(
    parts: readonly Expression[],
    maybe = false,
    /** What the statement stores into. */
    into?: Expression,
  ): Statement[] {
    const outer = this.stores;
    this.stores = [];
    const before = nothing();
    if (into?.kind === "VariableExpression") {
      // Its indices and pointers are read, not the variable
      for (const child of getChildren(into)) this.visit(child, before, maybe);
      if (hasPointer(into)) before.locals.add(into.name.toUpperCase());
    } else if (into !== undefined) {
      this.visit(into, before, maybe);
    }
    for (const part of parts) this.visit(part, before, maybe);
    const found = this.stores;
    this.stores = outer;
    return found;
  }

  /** `maybe`: the part may not run, or not run once. */
  private visit(node: ASTNode, before: Before, maybe: boolean): void {
    switch (node.kind) {
      case "StructInitializerExpression":
        this.store(node as StructInitializerExpression, before, maybe);
        return;
      case "ArrayLiteralExpression":
        return;
      case "BinaryExpression": {
        const { operator, left, right } = node as BinaryExpression;
        this.visit(left, before, maybe);
        this.visit(
          right,
          before,
          maybe || operator === "AND_THEN" || operator === "OR_ELSE",
        );
        return;
      }
      case "FunctionCallExpression": {
        const call = node as FunctionCallExpression;
        const name = call.functionName.toUpperCase();
        if (name === "NOT") storeOfNot(call, this.names);
        const enabled = call.arguments.some(
          (a) => a.name?.toUpperCase() === "EN",
        );
        for (const [i, arg] of call.arguments.entries()) {
          this.visit(
            arg.value,
            before,
            maybe ||
              enabled ||
              UNEVALUATED.has(name) ||
              (SELECTING.has(name) && i > 0),
          );
        }
        before.call = true;
        return;
      }
      case "VariableExpression": {
        for (const child of getChildren(node)) this.visit(child, before, maybe);
        const variable = node as VariableExpression;
        if (this.names.isConstant(variable)) return;
        if (this.names.isPlain(variable)) {
          before.locals.add(variable.name.toUpperCase());
        } else {
          before.other = true;
        }
        return;
      }
      default:
        for (const child of getChildren(node)) this.visit(child, before, maybe);
        if (/Call|New/.test(node.kind)) before.call = true;
    }
  }

  private store(
    node: StructInitializerExpression,
    before: Before,
    maybe: boolean,
  ): void {
    const store = storeOf(node);
    // `()` and `(a := 1, b := 2)` are no assignment
    if (store === undefined) return;
    const { target, value } = store;
    const { sourceSpan } = node;
    if (target.kind === "VariableExpression") {
      for (const child of getChildren(target)) this.visit(child, before, maybe);
    }
    const calls = mayRunCode(value, this.names);
    const reads = before.locals.size > 0 || before.other;
    let refused: string | undefined;
    if (target.kind !== "VariableExpression") {
      refused = "its target is not a variable";
    } else if (maybe) {
      refused = "it may not run, or run more than once";
    } else if (holdsCall(target)) {
      refused = "its target has a call, which would run twice";
    } else if (
      before.call ||
      before.other ||
      (reads && (calls || !this.names.isPlain(target))) ||
      before.locals.has(target.name.toUpperCase())
    ) {
      refused = "it may change what the statement reads before it";
    }
    this.visit(value, before, maybe);
    if (refused !== undefined) {
      this.refuse(refused, sourceSpan);
    } else {
      const statement: AssignmentStatement = {
        kind: "AssignmentStatement",
        sourceSpan,
        target,
        value,
      };
      this.stores.push(statement);
    }
    if (target.kind === "VariableExpression") {
      if (this.names.isPlain(target)) {
        before.locals.add(target.name.toUpperCase());
      } else {
        before.other = true;
      }
    }
    const read: Partial<StructInitializerExpression> = node;
    delete read.elements;
    delete read.assigns;
    Object.assign(node, {
      kind: "ParenthesizedExpression",
      made: "node",
      expression: { ...structuredClone(target), made: "copy" },
    });
  }

  private refuse(why: string, at: SourceSpan): void {
    this.errors.push({
      message: `An assignment inside an expression is not supported here, as ${why}; write it as a statement of its own`,
      line: at.startLine,
      column: at.startCol,
      severity: "error",
      ...(at.file !== undefined ? { file: at.file } : {}),
    });
  }
}

/** Whether a CONTINUE of `body` goes to the end of its loop. */
function continues(body: readonly Statement[]): boolean {
  let found = false;
  for (const statement of body) {
    walkAST(statement, (node) => {
      if (
        node.kind === "ForStatement" ||
        node.kind === "WhileStatement" ||
        node.kind === "RepeatStatement"
      ) {
        return false;
      }
      found ||= node.kind === "ContinueStatement";
      return undefined;
    });
  }
  return found;
}

/** Write out the assignments inside the expressions of every body of `unit`, in place. */
export function lowerAssignmentExpressions(
  unit: CompilationUnit,
  libraries: readonly LibraryManifest[],
): CompileError[] {
  const errors: CompileError[] = [];
  const shapes = new PathShapes(unit, libraries);
  const run = (
    owner: FunctionBlockDeclaration | undefined,
    body: Statement[] | undefined,
    ...declared: (readonly VarBlock[] | undefined)[]
  ): void => {
    if (body === undefined) return;
    let found = false;
    for (const statement of body) {
      walkAST(statement, (node) => {
        found ||=
          node.kind === "StructInitializerExpression" ||
          (node.kind === "FunctionCallExpression" &&
            (node as FunctionCallExpression).functionName.toUpperCase() ===
              "NOT");
        return !found;
      });
      if (found) break;
    }
    if (!found) return;
    // The last ones are the nearest: a name they declare hides the others'
    const blocks = declared.reverse().flatMap((d) => d ?? []);
    const lowering = new Lowering(
      new Names(blocks, shapes, owner, unit.globalVarBlocks),
    );
    lowering.list(body);
    errors.push(...lowering.errors);
  };
  for (const f of unit.functions) run(undefined, f.body, f.varBlocks);
  for (const owner of [...unit.programs, ...unit.functionBlocks]) {
    const block = owner.kind === "FunctionBlockDeclaration" ? owner : undefined;
    run(block, owner.body, owner.varBlocks);
    for (const m of owner.methods) {
      run(block, m.body, owner.varBlocks, m.varBlocks);
    }
    for (const a of owner.actions) run(block, a.body, owner.varBlocks);
    if (owner.kind === "FunctionBlockDeclaration") {
      for (const p of owner.properties) {
        run(block, p.getter, owner.varBlocks, p.getterVarBlocks);
        run(block, p.setter, owner.varBlocks, p.setterVarBlocks);
      }
    }
  }
  for (const action of unit.actions) {
    const named = action.owner?.toUpperCase();
    const block = unit.functionBlocks.find(
      (b) => b.name.toUpperCase() === named,
    );
    const owner =
      block ?? unit.programs.find((p) => p.name.toUpperCase() === named);
    run(block, action.body, owner?.varBlocks);
  }
  return errors;
}
