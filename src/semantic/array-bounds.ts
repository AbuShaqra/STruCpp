// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Resolve the bounds of every ARRAY to integers before analysis.
 *
 * A bound is an integer constant expression: literals, constants (a POU's
 * VAR CONSTANT, a VAR_GLOBAL CONSTANT of any file, a caller-supplied global
 * constant), enumeration values and `+ - * / MOD` on them. The AST builder
 * resolves what one POU can know while it is built; this pass runs on the
 * merged unit and resolves the rest, for named array types and for arrays
 * written inline. A bound it cannot resolve is an error. The bounds of a
 * subrange are folded the same way.
 */

import type {
  CompilationUnit,
  Expression,
  SubrangeDefinition,
  TypeReference,
  VarBlock,
} from "../frontend/ast.js";
import type { CompileError } from "../types.js";
import { walkAST } from "../ast-utils.js";

/** A value, or the name that is not a constant. */
type Evaluated = { value: number } | { unknown: string };

/** Constants by upper-case name; a lazy entry is evaluated on first use. */
type Constants = Map<string, number | Expression | null>;

class BoundResolver {
  private readonly globals: Constants = new Map();
  /** `TYPE.MEMBER` → value. */
  private readonly enumValues = new Map<string, number>();
  /** Bare member → value, or null when several enumerations declare it. */
  private readonly bareMembers = new Map<string, number | null>();
  private readonly enumNames = new Set<string>();
  private locals: Constants = new Map();
  private readonly evaluating = new Set<string>();
  /** Names of the caller-supplied constants, emitted as C++ constants. */
  private readonly suppliedNames = new Set<string>();

  constructor(
    ast: CompilationUnit,
    supplied: Readonly<Record<string, number>>,
    library: ReadonlyMap<string, number | undefined> = new Map(),
  ) {
    // A library constant's recorded value, under this unit's own constants
    for (const [name, value] of library) {
      if (value !== undefined) this.globals.set(name, value);
    }
    for (const [name, value] of Object.entries(supplied)) {
      this.globals.set(name.toUpperCase(), value);
      this.suppliedNames.add(name.toUpperCase());
    }
    this.addConstants(ast.globalVarBlocks, this.globals);
    for (const type of ast.types) {
      if (type.definition.kind !== "EnumDefinition") continue;
      const typeUpper = type.name.toUpperCase();
      this.enumNames.add(typeUpper);
      let next = 0;
      for (const member of type.definition.members) {
        const explicit = member.value ? this.evaluate(member.value) : undefined;
        const value =
          explicit !== undefined && "value" in explicit ? explicit.value : next;
        next = value + 1;
        const upper = member.name.toUpperCase();
        this.enumValues.set(`${typeUpper}.${upper}`, value);
        this.bareMembers.set(upper, this.bareMembers.has(upper) ? null : value);
      }
    }
  }

  private addConstants(blocks: readonly VarBlock[], into: Constants): void {
    for (const block of blocks) {
      if (!block.isConstant) continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          into.set(name.toUpperCase(), decl.initialValue ?? null);
        }
      }
    }
  }

  /** Use the VAR CONSTANTs of `blocks` (a POU and its method) until the next call. */
  enter(blocks: readonly VarBlock[]): void {
    this.locals = new Map();
    this.addConstants(blocks, this.locals);
  }

  private constant(name: string): Evaluated {
    const upper = name.toUpperCase();
    for (const table of [this.locals, this.globals]) {
      const entry = table.get(upper);
      if (entry === undefined) continue;
      if (typeof entry === "number") return { value: entry };
      if (entry === null || this.evaluating.has(upper))
        return { unknown: upper };
      this.evaluating.add(upper);
      const result = this.evaluate(entry);
      this.evaluating.delete(upper);
      if ("value" in result) table.set(upper, result.value);
      return "value" in result ? result : { unknown: upper };
    }
    const member = this.bareMembers.get(upper);
    return typeof member === "number" ? { value: member } : { unknown: upper };
  }

  /**
   * The value of a STRING length written as a constant's name, when it names
   * an ST constant in scope; undefined for a caller-supplied constant (the
   * C++ names it) or anything else.
   */
  stringLength(name: string): number | undefined {
    const upper = name.toUpperCase();
    if (!this.locals.has(upper) && this.suppliedNames.has(upper)) {
      return undefined;
    }
    if (!this.locals.has(upper) && !this.globals.has(upper)) return undefined;
    const result = this.constant(upper);
    return "value" in result ? result.value : undefined;
  }

  evaluate(expr: Expression): Evaluated {
    switch (expr.kind) {
      case "LiteralExpression": {
        const value = Number(expr.value);
        return expr.literalType === "INT" && Number.isInteger(value)
          ? { value }
          : { unknown: String(expr.rawValue ?? expr.value) };
      }
      case "ParenthesizedExpression":
        return this.evaluate(expr.expression);
      case "UnaryExpression": {
        const operand = this.evaluate(expr.operand);
        if ("unknown" in operand) return operand;
        if (expr.operator === "-") return { value: -operand.value };
        if (expr.operator === "+") return operand;
        return { unknown: expr.operator };
      }
      case "BinaryExpression": {
        const left = this.evaluate(expr.left);
        if ("unknown" in left) return left;
        const right = this.evaluate(expr.right);
        if ("unknown" in right) return right;
        const [l, r] = [left.value, right.value];
        switch (expr.operator) {
          case "+":
            return { value: l + r };
          case "-":
            return { value: l - r };
          case "*":
            return { value: l * r };
          case "/":
            return r === 0 ? { unknown: "/ 0" } : { value: Math.trunc(l / r) };
          case "MOD":
            // Table 29 note e: MOD by 0 is 0
            return { value: r === 0 ? 0 : l % r };
          default:
            return { unknown: expr.operator };
        }
      }
      case "VariableExpression": {
        if (expr.subscripts.length > 0 || expr.isDereference) {
          return { unknown: expr.name.toUpperCase() };
        }
        if (expr.fieldAccess.length === 0) return this.constant(expr.name);
        const head = expr.name.toUpperCase();
        const member = (expr.fieldAccess[0] ?? "").toUpperCase();
        const dotted = `${head}.${member}`;
        if (expr.fieldAccess.length !== 1) return { unknown: dotted };
        if (this.enumNames.has(head)) {
          const value = this.enumValues.get(dotted);
          return value === undefined ? { unknown: dotted } : { value };
        }
        // `LIST.K`: a constant of a global variable list
        const listed = this.constant(member);
        return "value" in listed ? listed : { unknown: dotted };
      }
      default:
        return { unknown: "the expression" };
    }
  }
}

/**
 * The integer value of each `VAR_GLOBAL CONSTANT` of `unit` whose initial
 * value folds to a safe integer (constants, enumeration values and
 * `supplied` included), by upper-case name.
 */
export function globalConstantValues(
  unit: CompilationUnit,
  supplied: Readonly<Record<string, number>> = {},
): Map<string, number> {
  const resolver = new BoundResolver(unit, supplied);
  const out = new Map<string, number>();
  for (const block of unit.globalVarBlocks) {
    if (!block.isConstant) continue;
    for (const decl of block.declarations) {
      if (decl.initialValue === undefined) continue;
      const result = resolver.evaluate(decl.initialValue);
      if (!("value" in result) || !Number.isSafeInteger(result.value)) continue;
      for (const name of decl.names) out.set(name.toUpperCase(), result.value);
    }
  }
  return out;
}

/**
 * Give every ARRAY of `unit` integer bounds. Mutates `unit`. `supplied` are
 * the caller's global constants. Returns one error per bound that is not a
 * constant.
 */
export function resolveArrayBounds(
  unit: CompilationUnit,
  supplied: Readonly<Record<string, number>> = {},
  /** Library constants by upper-case name: the value an archive records, if any. */
  libraryConstants: ReadonlyMap<string, number | undefined> = new Map(),
): CompileError[] {
  const errors: CompileError[] = [];
  const resolver = new BoundResolver(unit, supplied, libraryConstants);
  const bound = (expr: Expression): number | undefined => {
    const result = resolver.evaluate(expr);
    if ("value" in result) return result.value;
    errors.push({
      message: `The bounds of an ARRAY must be integer constants: '${result.unknown}' is not a constant`,
      line: expr.sourceSpan.startLine,
      column: expr.sourceSpan.startCol,
      severity: "error",
      ...(expr.sourceSpan.file !== undefined
        ? { file: expr.sourceSpan.file }
        : {}),
    });
    return undefined;
  };
  const literal = (expr: Expression, value: number): Expression => ({
    kind: "LiteralExpression",
    sourceSpan: expr.sourceSpan,
    literalType: "INT",
    value,
    rawValue: String(value),
  });
  const inline = (type: TypeReference): void => {
    const pending = type.unresolvedArray;
    if (pending === undefined) return;
    delete type.unresolvedArray;
    const dims: Array<{ start: number; end: number }> = [];
    for (const dim of pending.dimensions) {
      const start = bound(dim.start);
      const end = bound(dim.end);
      if (start === undefined || end === undefined) return;
      dims.push({ start, end });
    }
    type.arrayDimensions = dims;
    type.elementTypeName = pending.elementTypeName;
  };
  // STRING(N) / WSTRING(N) with N an ST constant: its value, which the C++
  // type needs as a constant expression.
  const stringLength = (type: TypeReference): void => {
    if (typeof type.maxLength === "string") {
      const value = resolver.stringLength(type.maxLength);
      if (value !== undefined) type.maxLength = value;
    }
    if (typeof type.elementMaxLength === "string") {
      const value = resolver.stringLength(type.elementMaxLength);
      if (value !== undefined) type.elementMaxLength = value;
    }
  };
  // A subrange's bounds naming constants: their values, which the C++
  // `constexpr` bounds need. A name that is no constant is an error.
  const reported = new Set<Expression>();
  const subrange = (def: SubrangeDefinition): void => {
    for (const key of ["lowerBound", "upperBound"] as const) {
      const expr = def[key];
      if (expr.kind === "LiteralExpression" || reported.has(expr)) continue;
      // Only a bound naming a constant needs folding; one of literals keeps
      // its exact text (a 64-bit bound is beyond a double)
      let named = false;
      walkAST(expr, (node) => {
        if (node.kind === "VariableExpression") named = true;
      });
      if (!named) continue;
      const result = resolver.evaluate(expr);
      if ("value" in result) {
        if (Number.isSafeInteger(result.value)) {
          def[key] = literal(expr, result.value);
        }
        continue;
      }
      reported.add(expr);
      errors.push({
        message: libraryConstants.has(result.unknown.toUpperCase())
          ? `The bounds of a subrange must be integer constants: '${result.unknown}' is a library constant, which carries no value here`
          : `The bounds of a subrange must be integer constants: '${result.unknown}' is not a constant`,
        line: expr.sourceSpan.startLine,
        column: expr.sourceSpan.startCol,
        severity: "error",
        ...(expr.sourceSpan.file !== undefined
          ? { file: expr.sourceSpan.file }
          : {}),
      });
    }
  };
  const visit = (root: Parameters<typeof walkAST>[0]): void => {
    walkAST(root, (node) => {
      if (node.kind === "TypeReference") {
        inline(node as TypeReference);
        stringLength(node as TypeReference);
        const def = (node as TypeReference).inlineDefinition;
        if (def?.kind === "SubrangeDefinition") subrange(def);
      }
    });
  };

  resolver.enter([]);
  for (const type of unit.types) {
    const def = type.definition;
    if (def.kind === "SubrangeDefinition") subrange(def);
    if (def.kind === "ArrayDefinition") {
      for (const dim of def.dimensions) {
        if (dim.isVariableLength || !dim.start || !dim.end) continue;
        const start = bound(dim.start);
        const end = bound(dim.end);
        if (start !== undefined) dim.start = literal(dim.start, start);
        if (end !== undefined) dim.end = literal(dim.end, end);
      }
    }
    visit(type);
  }
  for (const block of unit.globalVarBlocks) visit(block);
  for (const fn of unit.functions) {
    resolver.enter(fn.varBlocks);
    visit(fn);
  }
  for (const pou of [...unit.programs, ...unit.functionBlocks]) {
    for (const method of pou.methods) {
      resolver.enter([...pou.varBlocks, ...method.varBlocks]);
      visit(method);
    }
    resolver.enter(pou.varBlocks);
    visit(pou);
  }
  // Interfaces, configurations and anything else: global constants only.
  resolver.enter([]);
  visit(unit);
  return errors;
}
