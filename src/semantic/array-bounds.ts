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
 * subrange are folded the same way, exactly past 2^53, as is one with a typed
 * literal (`INT#1 + 2`).
 */

import type {
  CompilationUnit,
  EnumDefinition,
  Expression,
  FunctionCallExpression,
  InlineElementScope,
  LiteralExpression,
  SubrangeDefinition,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import type { CompileError } from "../types.js";
import { walkAST } from "../ast-utils.js";
import { exactIntegerValue, integerTypeRange } from "../literal-utils.js";

/** A SHL/SHR/ROL/ROR call anywhere in `expr`, by its written name. */
function shiftRotateCall(
  expr: Expression,
  initializerOf: (name: string) => Expression | undefined,
  depth = 0,
): string | undefined {
  if (depth > 32) return undefined;
  let found: string | undefined;
  walkAST(expr, (node): boolean => {
    if (found !== undefined) return false;
    if (node.kind === "FunctionCallExpression") {
      const name = (node as FunctionCallExpression).functionName;
      if (["SHL", "SHR", "ROL", "ROR"].includes(name.toUpperCase())) {
        found = name;
        return false;
      }
      return true;
    }
    if (node.kind !== "VariableExpression") return true;
    const v = node as VariableExpression;
    if (
      v.fieldAccess.length > 0 ||
      v.subscripts.length > 0 ||
      v.isDereference
    ) {
      return true;
    }
    const initial = initializerOf(v.name);
    if (initial === undefined) return true;
    const inner = shiftRotateCall(initial, initializerOf, depth + 1);
    if (inner !== undefined) {
      found = inner;
      return false;
    }
    return true;
  });
  return found;
}

/**
 * A value, or the name that is not a constant (`shared`: a library constant
 * the bare name cannot pick, as several libraries declare it).
 */
type Evaluated = { value: number } | { unknown: string; shared?: true };

/** A name some library declares as a constant, by upper case. */
export interface LibraryConstant {
  /**
   * The value recorded for the declaration the name reaches, that of the
   * first library declaring it; undefined when that one is no constant.
   */
  value: number | undefined;
  /** More than one library declares the name: a bare reference takes no value. */
  shared: boolean;
  /** Some library records a value for a constant of this name. */
  recorded: boolean;
}

/**
 * The library constants of `archives` by upper-case name. A name reaches the
 * first declaring library's declaration, as the symbols and a namespace
 * qualifier take it; a library FUNCTION of the name is no declaration here.
 */
export function libraryConstantTable(
  archives: readonly StlibArchive[],
): Map<string, LibraryConstant> {
  const declaredBy = new Map<string, Set<string>>();
  /** The first declaration's recorded value, or null when it is no constant. */
  const first = new Map<string, number | undefined | null>();
  const constantNames = new Set<string>();
  const recorded = new Set<string>();
  for (const { manifest: m } of archives) {
    const constants = new Map<string, number | undefined>();
    for (const g of m.globals ?? []) {
      if (g.constant !== true) continue;
      const upper = g.name.toUpperCase();
      constants.set(upper, g.value);
      constantNames.add(upper);
      if (g.value !== undefined) recorded.add(upper);
    }
    // A FUNCTION of the name (iec-std-functions' NEG) gives way to the constant
    for (const d of [...m.functionBlocks, ...m.types, ...(m.globals ?? [])]) {
      const upper = d.name.toUpperCase();
      const libraries = declaredBy.get(upper) ?? new Set<string>();
      libraries.add(m.name);
      declaredBy.set(upper, libraries);
      if (!first.has(upper)) {
        first.set(upper, constants.has(upper) ? constants.get(upper) : null);
      }
    }
  }
  const out = new Map<string, LibraryConstant>();
  for (const name of constantNames) {
    out.set(name, {
      value: first.get(name) ?? undefined,
      shared: (declaredBy.get(name)?.size ?? 0) > 1,
      recorded: recorded.has(name),
    });
  }
  return out;
}

/** Constants by upper-case name; a lazy entry is evaluated on first use. */
type Constants = Map<string, number | Expression | null | typeof VARIABLE>;

/** A variable's name: it hides the constants of that name, not an enumeration value. */
const VARIABLE = "variable";

/** Each constant's declaration (VARIABLE for a variable), by upper-case name. */
type Declared = Map<string, VarDeclaration | typeof VARIABLE>;

/** The value range of an integer or bit-string type, by upper-case name. */
function valueRange(name: string): { min: bigint; max: bigint } | undefined {
  const bits = BIT_STRING_BITS[name];
  return (
    integerTypeRange(name) ??
    (bits === undefined
      ? undefined
      : { min: 0n, max: (1n << BigInt(bits)) - 1n })
  );
}

/** A result's value when it is exact as a double (a safe integer). */
function safe(result: Evaluated): bigint | undefined {
  return "value" in result && Number.isSafeInteger(result.value)
    ? BigInt(result.value)
    : undefined;
}

/** The integer or bit-string type `typeName` comes to through `unit`'s aliases, upper-cased. */
function baseTypeName(unit: CompilationUnit, typeName: string): string {
  let name = typeName.toUpperCase();
  for (let depth = 0; depth < 16; depth++) {
    const def = unit.types.find(
      (t) => t.name.toUpperCase() === name,
    )?.definition;
    if (def?.kind === "TypeReference") name = def.name.toUpperCase();
    else if (def?.kind === "SubrangeDefinition") {
      name = def.baseType.name.toUpperCase();
    } else break;
  }
  return name;
}

/** `value` as an integer literal at `at`'s place, its text exact (signed, as `literal` writes one). */
function exactLiteral(at: Expression, value: bigint): Expression {
  return {
    kind: "LiteralExpression",
    sourceSpan: at.sourceSpan,
    literalType: "INT",
    value: Number(value),
    rawValue: value.toString(),
  };
}

class BoundResolver {
  private readonly globals: Constants = new Map();
  /** `TYPE.MEMBER` → value. */
  private readonly enumValues = new Map<string, number>();
  /** Bare member → value, or null when several enumerations declare it. */
  private readonly bareMembers = new Map<string, number | null>();
  private readonly enumNames = new Set<string>();
  /** Library constants, under the sources' declarations (enumeration values included). */
  private readonly library: ReadonlyMap<string, LibraryConstant>;
  private locals: Constants = new Map();
  private readonly evaluating = new Set<string>();
  /** Names of the caller-supplied constants, emitted as C++ constants. */
  private readonly suppliedNames = new Set<string>();
  /** Each constant's declaration, kept for `exact` (the tables above cache doubles). */
  private readonly globalDecls: Declared = new Map();
  private localDecls: Declared = new Map();

  constructor(
    ast: CompilationUnit,
    supplied: Readonly<Record<string, number>>,
    library: ReadonlyMap<string, LibraryConstant> = new Map(),
  ) {
    this.library = library;
    for (const [name, value] of Object.entries(supplied)) {
      this.globals.set(name.toUpperCase(), value);
      this.suppliedNames.add(name.toUpperCase());
    }
    this.addConstants(
      ast.globalVarBlocks,
      this.globals,
      this.suppliedNames,
      this.globalDecls,
    );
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

  /**
   * Each name `blocks` declare: a constant's initial value (null without
   * one), else VARIABLE (it hides a constant of the same name). A VAR_EXTERNAL
   * variable names the global itself; `keep` are names a variable does not
   * replace.
   */
  private addConstants(
    blocks: readonly VarBlock[],
    into: Constants,
    keep: ReadonlySet<string> = new Set(),
    decls: Declared = new Map(),
  ): void {
    for (const block of blocks) {
      if (block.blockType === "VAR_EXTERNAL" && !block.isConstant) continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          const upper = name.toUpperCase();
          if (block.isConstant) {
            into.set(upper, decl.initialValue ?? null);
            decls.set(upper, decl);
          } else if (!keep.has(upper)) {
            into.set(upper, VARIABLE);
            decls.set(upper, VARIABLE);
          }
        }
      }
    }
  }

  /**
   * Use the names of `blocks` (a POU and its method, an EXTENDS base's
   * first) until the next call; `inherited` are further member names of a
   * library base.
   */
  enter(blocks: readonly VarBlock[], inherited: Iterable<string> = []): void {
    this.locals = new Map();
    this.localDecls = new Map();
    for (const name of inherited) {
      this.locals.set(name, VARIABLE);
      this.localDecls.set(name, VARIABLE);
    }
    this.addConstants(blocks, this.locals, new Set(), this.localDecls);
  }

  /** Constants of the sources a variable hid where they were taken, since the last call. */
  takeHidden(): string[] {
    const names = [...this.hidden];
    this.hidden.clear();
    return names;
  }

  private readonly hidden = new Set<string>();

  /**
   * The value of the constant `name` names. `scope`: "global" (`LIST.K`)
   * takes the sources' own globals before the POU's names and no library's,
   * "library" is a namespace-qualified library name.
   */
  private constant(
    name: string,
    scope: "any" | "global" | "library" = "any",
  ): Evaluated {
    const upper = name.toUpperCase();
    if (scope === "library") return this.libraryConstant(upper, true);
    const tables =
      scope === "global"
        ? [this.globals, this.locals]
        : [this.locals, this.globals];
    // A variable hides the constants of its name; a constant of the
    // sources it hides is still taken (as before), and reported
    let hidden = false;
    for (const table of tables) {
      const entry = table.get(upper);
      if (entry === undefined) continue;
      if (entry === VARIABLE) {
        hidden = true;
        continue;
      }
      let result: Evaluated;
      if (typeof entry === "number") result = { value: entry };
      else if (entry === null || this.evaluating.has(upper)) {
        return { unknown: upper };
      } else {
        this.evaluating.add(upper);
        // A global's initial value names no POU's locals
        const locals = this.locals;
        if (table === this.globals) this.locals = new Map();
        result = this.evaluate(entry);
        this.locals = locals;
        this.evaluating.delete(upper);
        if ("value" in result) table.set(upper, result.value);
      }
      if (!("value" in result)) return { unknown: upper };
      if (hidden) this.hidden.add(upper);
      return result;
    }
    // A library constant without a usable value leaves the name as before;
    // a value of an enumeration of the sources is not a library's name
    const library =
      scope === "any" && !hidden && !this.bareMembers.has(upper)
        ? this.libraryConstant(upper, false)
        : undefined;
    if (library !== undefined && "value" in library) return library;
    const member = this.bareMembers.get(upper);
    if (typeof member === "number") return { value: member };
    return library ?? { unknown: upper };
  }

  /**
   * A library constant's recorded value. A bare name several libraries
   * declare has none (`shared` when one of them records a value).
   */
  private libraryConstant(upper: string, qualified: boolean): Evaluated {
    const entry = this.library.get(upper);
    if (entry === undefined) return { unknown: upper };
    if (entry.shared && !qualified) {
      return entry.recorded
        ? { unknown: upper, shared: true }
        : { unknown: upper };
    }
    if (entry.value === undefined) return { unknown: upper };
    this.usedLibrary = true;
    return { value: entry.value };
  }

  /** Set when an evaluation took a library constant's value. */
  usedLibrary = false;

  /** Whether `name` names a global constant: the sources', a library's or a supplied one. */
  namesGlobalConstant(name: string): boolean {
    const upper = name.toUpperCase();
    const entry = this.globals.get(upper);
    return (
      this.suppliedNames.has(upper) ||
      this.library.has(upper) ||
      (entry !== undefined && entry !== VARIABLE)
    );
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
    if (
      !this.locals.has(upper) &&
      !this.globals.has(upper) &&
      !this.library.has(upper)
    ) {
      return undefined;
    }
    const result = this.constant(upper);
    return "value" in result ? result.value : undefined;
  }

  /**
   * The exact value of `expr`, as `evaluate` reads it but in integers of any
   * size, for a value past 2^53 that a double cannot hold. Undefined when a
   * part has no exact value: a recorded (double) value past 2^53, a typed
   * literal or a constant outside its type, or a part `evaluate` refuses.
   */
  exact(expr: Expression, depth = 0): bigint | undefined {
    if (depth > 32) return undefined;
    switch (expr.kind) {
      case "LiteralExpression": {
        if (expr.literalType !== "INT") return undefined;
        const value = exactIntegerValue(expr);
        if (value === undefined || expr.typePrefix === undefined) return value;
        const range = valueRange(expr.typePrefix);
        return range !== undefined && value >= range.min && value <= range.max
          ? value
          : undefined;
      }
      case "ParenthesizedExpression":
        return this.exact(expr.expression, depth + 1);
      case "UnaryExpression": {
        const operand = this.exact(expr.operand, depth + 1);
        if (operand === undefined) return undefined;
        if (expr.operator === "-") return -operand;
        return expr.operator === "+" ? operand : undefined;
      }
      case "BinaryExpression": {
        const l = this.exact(expr.left, depth + 1);
        const r = this.exact(expr.right, depth + 1);
        if (l === undefined || r === undefined) return undefined;
        switch (expr.operator) {
          case "+":
            return l + r;
          case "-":
            return l - r;
          case "*":
            return l * r;
          case "/":
            return r === 0n ? undefined : l / r;
          case "MOD":
            return r === 0n ? 0n : l % r;
          default:
            return undefined;
        }
      }
      case "VariableExpression": {
        if (expr.subscripts.length > 0 || expr.isDereference) return undefined;
        if (
          expr.fieldAccess.length > 0 ||
          expr.libraryQualified !== undefined
        ) {
          return safe(this.evaluate(expr));
        }
        return this.exactConstant(expr.name.toUpperCase(), depth);
      }
      default:
        return undefined;
    }
  }

  /** The exact value of the constant `upper` names, as `constant` finds it. */
  private exactConstant(upper: string, depth: number): bigint | undefined {
    const tables: Array<[Declared, boolean]> = [
      [this.localDecls, false],
      [this.globalDecls, true],
    ];
    for (const [table, global] of tables) {
      const decl = table.get(upper);
      if (decl === undefined || decl === VARIABLE) continue;
      if (decl.initialValue === undefined || this.evaluating.has(upper)) {
        return undefined;
      }
      this.evaluating.add(upper);
      const locals = this.localDecls;
      if (global) this.localDecls = new Map();
      const value = this.exact(decl.initialValue, depth + 1);
      this.localDecls = locals;
      this.evaluating.delete(upper);
      // A value its own type does not hold wraps: no exact value
      const range = valueRange(decl.type.name.toUpperCase());
      if (
        value === undefined ||
        (range !== undefined && (value < range.min || value > range.max))
      ) {
        return undefined;
      }
      return value;
    }
    // A supplied, library or enumeration value: the double recorded for it
    return safe(this.constant(upper));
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
        if (expr.fieldAccess.length === 0) {
          return this.constant(
            expr.name,
            expr.libraryQualified !== undefined ? "library" : "any",
          );
        }
        const head = expr.name.toUpperCase();
        const member = (expr.fieldAccess[0] ?? "").toUpperCase();
        const dotted = `${head}.${member}`;
        if (expr.fieldAccess.length !== 1) return { unknown: dotted };
        if (this.enumNames.has(head)) {
          const value = this.enumValues.get(dotted);
          return value === undefined ? { unknown: dotted } : { value };
        }
        // `LIST.K`: a constant of a global variable list
        const listed = this.constant(member, "global");
        return "value" in listed ? listed : { unknown: dotted };
      }
      default:
        return { unknown: "the expression" };
    }
  }
}

/** Bit-string widths: a constant of one holds an unsigned value. */
const BIT_STRING_BITS: Readonly<Record<string, number>> = {
  BYTE: 8,
  WORD: 16,
  DWORD: 32,
  LWORD: 64,
};

/**
 * Whether `value` is what a variable of the type `typeName` holds: false when
 * it is outside the range of the integer or bit-string type the name comes to
 * (through `unit`'s aliases and subranges), so it would wrap.
 */
function holdsValue(
  unit: CompilationUnit,
  typeName: string,
  value: number,
): boolean {
  const range = valueRange(baseTypeName(unit, typeName));
  if (range === undefined) return true;
  const v = BigInt(value);
  return v >= range.min && v <= range.max;
}

/**
 * The integer value of each `VAR_GLOBAL CONSTANT` of `unit` whose initial
 * value folds to a safe integer (constants, enumeration values and
 * `supplied` included), by upper-case name. A value outside the constant's
 * integer type (it wraps) is left out.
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
      if (!holdsValue(unit, decl.type.name, result.value)) continue;
      for (const name of decl.names) out.set(name.toUpperCase(), result.value);
    }
  }
  return out;
}

/** How `resolveArrayBounds` treats what the sources leave to it. */
export interface BoundOptions {
  /** A constant hidden by a variable of its name is an error (iec-3, --strict), else a warning. */
  hiddenConstantIsError?: boolean;
  /** Upper-cased names of the libraries' C++ constants (an archive's `globalConstants`). */
  libraryConstantNames?: ReadonlySet<string>;
  /**
   * A library FUNCTION_BLOCK's member names, base and declaring library, by
   * upper-case name; `fromLibrary` is the library naming the block whose base
   * is asked for.
   */
  libraryBase?: (
    upper: string,
    fromLibrary?: string,
    fromBlock?: string,
  ) =>
    | {
        members: readonly string[];
        extends?: string;
        library?: string;
      }
    | undefined;
}

/**
 * The variable blocks of `base` and each further EXTENDS base in the sources (the
 * furthest first), and the member names of a library base: a member of a
 * base is in scope in the derived block.
 */
function inheritedNames(
  base: string | undefined,
  unit: CompilationUnit,
  libraryBase: BoundOptions["libraryBase"],
): { blocks: VarBlock[]; names: string[] } {
  const blocks: VarBlock[][] = [];
  const names: string[] = [];
  const seen = new Set<string>();
  let library: string | undefined;
  let ownerBlock: string | undefined;
  let current = base?.toUpperCase();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const upper: string = current;
    const own = unit.functionBlocks.find((f) => f.name.toUpperCase() === upper);
    if (own !== undefined) {
      blocks.unshift(own.varBlocks);
      library = undefined;
      ownerBlock = undefined;
      current = own.extends?.toUpperCase();
      continue;
    }
    const lib = libraryBase?.(upper, library, ownerBlock);
    if (lib === undefined) break;
    for (const m of lib.members) names.push(m.toUpperCase());
    library = lib.library;
    ownerBlock = upper;
    current = lib.extends?.toUpperCase();
  }
  return { blocks: blocks.flat(), names };
}

/**
 * Give every ARRAY of `unit` integer bounds. Mutates `unit`. `supplied` are
 * the caller's global constants. Returns one error per bound that is not a
 * constant.
 */
export function resolveArrayBounds(
  unit: CompilationUnit,
  supplied: Readonly<Record<string, number>> = {},
  /** Library constants by upper-case name (`libraryConstantTable`). */
  libraryConstants: ReadonlyMap<string, LibraryConstant> = new Map(),
  options: BoundOptions = {},
): CompileError[] {
  const errors: CompileError[] = [];
  const resolver = new BoundResolver(unit, supplied, libraryConstants);
  const sharedNote = (name: string): string =>
    `'${name}' is declared by more than one library, so it carries no value here`;
  const diagnostic = (
    expr: { sourceSpan: Expression["sourceSpan"] },
    message: string,
    severity: "error" | "warning" = "error",
  ): CompileError => ({
    message,
    line: expr.sourceSpan.startLine,
    column: expr.sourceSpan.startCol,
    severity,
    ...(expr.sourceSpan.file !== undefined
      ? { file: expr.sourceSpan.file }
      : {}),
  });
  // A constant of the sources hidden by a variable gives the bound as before:
  // a warning, an error under iec-3 and --strict
  const evaluate = (expr: Expression, what: string): Evaluated => {
    resolver.takeHidden();
    const result = resolver.evaluate(expr);
    if (!("value" in result)) return result;
    for (const name of resolver.takeHidden()) {
      errors.push(
        options.hiddenConstantIsError === true
          ? diagnostic(
              expr,
              `The bounds of ${what} must be integer constants: '${name}' is a variable here, which hides the constant '${name}'`,
            )
          : diagnostic(
              expr,
              `'${name}' in the bounds of ${what} is a variable here, which hides the constant '${name}'; the constant's value is used`,
              "warning",
            ),
      );
    }
    return result;
  };
  const bound = (expr: Expression): number | undefined => {
    const result = evaluate(expr, "an ARRAY");
    if ("value" in result) return result.value;
    errors.push({
      message: `The bounds of an ARRAY must be integer constants: ${
        result.shared === true
          ? sharedNote(result.unknown)
          : `'${result.unknown}' is not a constant`
      }`,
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
  // In a TYPE or a VAR_GLOBAL only a global constant is in scope.
  let globalScope = false;
  /** The POU whose names the element TYPE being resolved reads (lower-inline-array-elements.ts). */
  let elementScope:
    | { pou: string; blocks: readonly VarBlock[]; names: readonly string[] }
    | undefined;
  /** The CONFIGURATION declaring a constant `name`, if any. */
  const configurationOf = (name: string): string | undefined => {
    const upper = name.toUpperCase();
    return unit.configurations.find((c) =>
      c.varBlocks.some(
        (b) =>
          b.isConstant &&
          b.declarations.some((d) =>
            d.names.some((n) => n.toUpperCase() === upper),
          ),
      ),
    )?.name;
  };
  const stringLength = (type: TypeReference): void => {
    const length = (name: string, written: string): number | string => {
      const value = resolver.stringLength(name);
      if (value !== undefined) return value;
      // The element TYPE of an array of arrays is declared outside its POU,
      // where none of the POU's names is in scope
      if (
        elementScope !== undefined &&
        (localDeclaration(name, elementScope.blocks) !== undefined ||
          elementScope.names.includes(name.toUpperCase()))
      ) {
        errors.push(
          diagnostic(
            type,
            `The length of ${written}(${name}) in the element of an array of arrays must be an integer constant whose value is known here: '${name}' of '${elementScope.pou}' has none`,
          ),
        );
        return 1;
      }
      if (
        globalScope &&
        !resolver.namesGlobalConstant(name) &&
        options.libraryConstantNames?.has(name.toUpperCase()) !== true
      ) {
        const config = configurationOf(name);
        errors.push(
          diagnostic(
            type,
            `The length of ${written}(${name}) must be an integer constant: ${
              config !== undefined
                ? `'${name}' is a constant of CONFIGURATION '${config}', which a TYPE or file-level VAR_GLOBAL cannot name`
                : `'${name}' is no file-level or library global constant, the only constants a TYPE or file-level VAR_GLOBAL can name`
            }`,
          ),
        );
      }
      return name;
    };
    if (typeof type.maxLength === "string") {
      type.maxLength = length(type.maxLength, type.name.toUpperCase());
    }
    if (typeof type.elementMaxLength === "string") {
      type.elementMaxLength = length(
        type.elementMaxLength,
        (type.elementTypeName ?? "STRING").toUpperCase(),
      );
    }
  };
  // A subrange's bounds naming constants: their values, which the C++
  // `constexpr` bounds need. A name that is no constant is an error.
  const reported = new Set<Expression>();
  const subrange = (def: SubrangeDefinition): void => {
    const range = valueRange(baseTypeName(unit, def.baseType.name));
    // A value past 2^53, exact; undefined when its base type does not hold it
    const exact = (expr: Expression): Expression | undefined => {
      const value = resolver.exact(expr);
      return value === undefined ||
        range === undefined ||
        value < range.min ||
        value > range.max
        ? undefined
        : exactLiteral(expr, value);
    };
    for (const key of ["lowerBound", "upperBound"] as const) {
      const expr = def[key];
      if (expr.kind === "LiteralExpression" || reported.has(expr)) continue;
      // A bound naming a constant or with a typed literal (`INT#1 + 2`) is
      // folded; one of untyped literals keeps its exact text
      let named = false;
      let typed = false;
      walkAST(expr, (node) => {
        if (node.kind === "VariableExpression") named = true;
        if (
          node.kind === "LiteralExpression" &&
          (node as LiteralExpression).typePrefix !== undefined
        ) {
          typed = true;
        }
      });
      if (!named) {
        const folded = typed ? exact(expr) : undefined;
        if (folded !== undefined) def[key] = folded;
        continue;
      }
      const result = evaluate(expr, "a subrange");
      if ("value" in result) {
        const folded = Number.isSafeInteger(result.value)
          ? literal(expr, result.value)
          : exact(expr);
        if (folded !== undefined) def[key] = folded;
        else {
          // Past 2^53 with no exact value its base type holds: the C++
          // `constexpr` bound could not be written
          reported.add(expr);
          errors.push(
            diagnostic(
              expr,
              `The bounds of a subrange must be integer constants of its base type ${def.baseType.name}: this bound has no exact value in it`,
            ),
          );
        }
        continue;
      }
      reported.add(expr);
      const entry = libraryConstants.get(result.unknown.toUpperCase());
      errors.push({
        message: `The bounds of a subrange must be integer constants: ${
          entry !== undefined && !entry.recorded
            ? `'${result.unknown}' is a library constant, which carries no value here`
            : result.shared === true
              ? sharedNote(result.unknown)
              : `'${result.unknown}' is not a constant`
        }`,
        line: expr.sourceSpan.startLine,
        column: expr.sourceSpan.startCol,
        severity: "error",
        ...(expr.sourceSpan.file !== undefined
          ? { file: expr.sourceSpan.file }
          : {}),
      });
    }
  };
  /** A file-level VAR_GLOBAL CONSTANT's initial value, an enum value may name it. */
  const globalConstantInitializer = (name: string): Expression | undefined => {
    const upper = name.toUpperCase();
    for (const block of unit.globalVarBlocks) {
      if (!block.isConstant) continue;
      for (const decl of block.declarations) {
        if (decl.names.some((n) => n.toUpperCase() === upper)) {
          return decl.initialValue;
        }
      }
    }
    return undefined;
  };
  /** The declaration of a POU-local name in `blocks` (the owning POU only). */
  const localDeclaration = (
    name: string,
    blocks: ReadonlyArray<VarBlock>,
  ): VarDeclaration | undefined => {
    const upper = name.toUpperCase();
    for (const block of blocks) {
      for (const decl of block.declarations) {
        if (decl.names.some((n) => n.toUpperCase() === upper)) return decl;
      }
    }
    return undefined;
  };
  /** A local name's initial value when it is a CONSTANT; null when it is a variable. */
  const localConstantInitializer = (
    name: string,
    blocks: ReadonlyArray<VarBlock>,
  ): Expression | null | undefined => {
    const decl = localDeclaration(name, blocks);
    if (decl === undefined) return undefined;
    const block = blocks.find((b) => b.declarations.includes(decl));
    return block?.isConstant === true ? decl.initialValue : null;
  };
  const constantInitializer = (
    name: string,
    blocks: ReadonlyArray<VarBlock>,
  ): Expression | undefined => {
    const local = localConstantInitializer(name, blocks);
    if (local === null) return undefined;
    return local ?? globalConstantInitializer(name);
  };
  /** The integer a constant expression of the owning POU's scope evaluates to. */
  const localInteger = (
    expr: Expression,
    blocks: ReadonlyArray<VarBlock>,
    depth = 0,
  ): number | undefined => {
    if (depth > 32) return undefined;
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return localInteger(expr.expression, blocks, depth + 1);
      case "UnaryExpression": {
        const v = localInteger(expr.operand, blocks, depth + 1);
        if (v === undefined) return undefined;
        return expr.operator === "-"
          ? -v
          : expr.operator === "+"
            ? v
            : undefined;
      }
      case "LiteralExpression":
        return expr.literalType === "INT" ? Number(expr.value) : undefined;
      case "VariableExpression": {
        if (expr.fieldAccess.length > 0 || expr.subscripts.length > 0) {
          return undefined;
        }
        const local = localConstantInitializer(expr.name, blocks);
        if (local === null) return undefined;
        const init = local ?? globalConstantInitializer(expr.name);
        return init === undefined
          ? undefined
          : localInteger(init, blocks, depth + 1);
      }
      case "BinaryExpression": {
        const l = localInteger(expr.left, blocks, depth + 1);
        const r = localInteger(expr.right, blocks, depth + 1);
        if (l === undefined || r === undefined) return undefined;
        switch (expr.operator) {
          case "+":
            return l + r;
          case "-":
            return l - r;
          case "*":
            return l * r;
          case "MOD":
            return r === 0 ? undefined : l % r;
          case "/":
            return r === 0 ? undefined : Math.trunc(l / r);
          default:
            return undefined;
        }
      }
      default:
        return undefined;
    }
  };
  const reportedEnumValue = new Set<string>();
  const checkedEnums = new WeakSet<EnumDefinition>();
  const checkEnum = (
    def: EnumDefinition,
    where: string,
    blocks: ReadonlyArray<VarBlock> = [],
  ): void => {
    // The full-unit walk reaches a POU's enum again with no scope
    if (checkedEnums.has(def)) return;
    checkedEnums.add(def);
    for (const member of def.members) {
      if (member.value === undefined) continue;
      resolver.usedLibrary = false;
      const result = resolver.evaluate(member.value);
      if (
        "value" in result &&
        resolver.usedLibrary &&
        Number.isSafeInteger(result.value)
      ) {
        member.value = literal(member.value, result.value);
        continue;
      }
      // A POU-local name is not in scope where the C++ enumerator is emitted:
      // an integer expression of the POU's constants is folded to its value
      const folded = localInteger(member.value, blocks);
      if (folded !== undefined && Number.isSafeInteger(folded)) {
        member.value = literal(member.value, folded);
        continue;
      }
      // A POU-local variable where the C++ enumerator needs a constant
      let localVariable: string | undefined;
      walkAST(member.value, (node) => {
        if (localVariable !== undefined) return false;
        if (node.kind !== "VariableExpression") return true;
        const v = node as VariableExpression;
        if (v.fieldAccess.length > 0 || v.subscripts.length > 0) return true;
        if (
          localConstantInitializer(v.name, blocks) === null ||
          (localConstantInitializer(v.name, blocks) === undefined &&
            globalConstantInitializer(v.name) === undefined)
        ) {
          localVariable = v.name;
          return false;
        }
        return true;
      });
      if (localVariable !== undefined) {
        const message = `The value of '${member.name}' in ${where} must be a constant expression: '${localVariable}' is not a constant`;
        const span = member.value.sourceSpan;
        const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${message}`;
        if (!reportedEnumValue.has(key)) {
          reportedEnumValue.add(key);
          errors.push(diagnostic(member.value, message));
        }
        continue;
      }
      // A shift/rotate call (directly or through a constant) is no C++ constant
      const call = shiftRotateCall(member.value, (name) =>
        constantInitializer(name, blocks),
      );
      if (call !== undefined) {
        const message = `The value of '${member.name}' in ${where} must be a constant expression: '${call}' is not a C++ constant`;
        const span = member.value.sourceSpan;
        const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${message}`;
        if (reportedEnumValue.has(key)) continue;
        reportedEnumValue.add(key);
        errors.push(diagnostic(member.value, message));
        continue;
      }
      // Any other call (also through a local constant) is no C++ constant
      let called: string | undefined;
      const findCall = (expr: Expression, depth: number): void => {
        if (called !== undefined || depth > 32) return;
        walkAST(expr, (node) => {
          if (called !== undefined) return false;
          if (node.kind === "FunctionCallExpression") {
            called = (node as FunctionCallExpression).functionName;
            return false;
          }
          if (node.kind === "VariableExpression") {
            const v = node as VariableExpression;
            if (v.fieldAccess.length > 0 || v.subscripts.length > 0)
              return true;
            const init = constantInitializer(v.name, blocks);
            if (init !== undefined) findCall(init, depth + 1);
          }
          return called === undefined;
        });
      };
      findCall(member.value, 0);
      if (called !== undefined) {
        const message = `The value of '${member.name}' in ${where} must be a constant expression: '${called}' is not a C++ constant`;
        const span = member.value.sourceSpan;
        const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${message}`;
        if (!reportedEnumValue.has(key)) {
          reportedEnumValue.add(key);
          errors.push(diagnostic(member.value, message));
        }
      }
    }
  };
  const visit = (
    root: Parameters<typeof walkAST>[0],
    blocks: ReadonlyArray<VarBlock> = [],
  ): void => {
    walkAST(root, (node) => {
      if (node.kind === "TypeReference") {
        inline(node as TypeReference);
        stringLength(node as TypeReference);
        const def = (node as TypeReference).inlineDefinition;
        if (def?.kind === "SubrangeDefinition") subrange(def);
        if (def?.kind === "EnumDefinition") {
          checkEnum(def, "an inline enumeration", blocks);
        }
      }
    });
  };

  /** The names in scope in a POU (and its METHOD), as the POU loops below enter them. */
  const pouScope = (
    scope: InlineElementScope,
  ): { blocks: VarBlock[]; names: string[] } | undefined => {
    const pou = scope.pou.toUpperCase();
    const fn = unit.functions.find((f) => f.name.toUpperCase() === pou);
    if (fn !== undefined) return { blocks: fn.varBlocks, names: [] };
    const owner = [...unit.programs, ...unit.functionBlocks].find(
      (p) => p.name.toUpperCase() === pou,
    );
    if (owner === undefined) return undefined;
    const base = inheritedNames(
      "extends" in owner ? owner.extends : undefined,
      unit,
      options.libraryBase,
    );
    const method =
      scope.method === undefined
        ? undefined
        : owner.methods.find(
            (m) => m.name.toUpperCase() === scope.method!.toUpperCase(),
          );
    return {
      blocks: [
        ...base.blocks,
        ...owner.varBlocks,
        ...(method?.varBlocks ?? []),
      ],
      names: base.names,
    };
  };

  for (const type of unit.types) {
    // The element of an array of arrays naming a constant: the scope it was
    // written in (lower-inline-array-elements.ts)
    const scoped =
      type.inlineScope === undefined ? undefined : pouScope(type.inlineScope);
    resolver.enter(scoped?.blocks ?? [], scoped?.names ?? []);
    const def = type.definition;
    if (def.kind === "SubrangeDefinition") subrange(def);
    // An enumeration value naming a library constant: its value, as the C++
    // enumerator needs a constant expression
    if (def.kind === "EnumDefinition") {
      checkEnum(def, `enumeration '${type.name}'`);
    }
    if (def.kind === "ArrayDefinition") {
      for (const dim of def.dimensions) {
        if (dim.isVariableLength || !dim.start || !dim.end) continue;
        const start = bound(dim.start);
        const end = bound(dim.end);
        if (start !== undefined) dim.start = literal(dim.start, start);
        if (end !== undefined) dim.end = literal(dim.end, end);
      }
    }
    globalScope = scoped === undefined;
    elementScope =
      scoped === undefined
        ? undefined
        : { pou: type.inlineScope!.pou, ...scoped };
    visit(type, scoped?.blocks ?? []);
    globalScope = false;
    elementScope = undefined;
  }
  resolver.enter([]);
  globalScope = true;
  for (const block of unit.globalVarBlocks) visit(block);
  globalScope = false;
  for (const fn of unit.functions) {
    resolver.enter(fn.varBlocks);
    visit(fn, fn.varBlocks);
  }
  for (const pou of [...unit.programs, ...unit.functionBlocks]) {
    const base = inheritedNames(
      "extends" in pou ? pou.extends : undefined,
      unit,
      options.libraryBase,
    );
    for (const method of pou.methods) {
      const methodBlocks = [
        ...base.blocks,
        ...pou.varBlocks,
        ...method.varBlocks,
      ];
      resolver.enter(methodBlocks, base.names);
      visit(method, methodBlocks);
    }
    resolver.enter([...base.blocks, ...pou.varBlocks], base.names);
    visit(pou, [...base.blocks, ...pou.varBlocks]);
  }
  // Interfaces, configurations and anything else: global constants only.
  resolver.enter([]);
  visit(unit);
  return errors;
}
