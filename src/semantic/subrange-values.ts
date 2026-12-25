// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The bounds of a subrange TYPE and the integer constants stored into one. */
import type {
  CompilationUnit,
  Expression,
  TypeDeclaration,
  TypeReference,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import { exactIntegerValue } from "../literal-utils.js";
import {
  commonIntegerType,
  INTEGER_TYPES,
  type IntegerType,
} from "./calculation-type.js";
import type { AnySymbol, Scope } from "./symbol-table.js";
import { canonicalElementaryName } from "./type-utils.js";

export interface SubrangeBounds {
  lo: bigint;
  hi: bigint;
}

/** A TYPE by upper-case name, of the sources or a library. */
export type TypeLookup = (upper: string) => TypeDeclaration | undefined;

const RECORDED_BOUND = /^[+-]?\d+$/;

/** The bounds of the subrange `name` is, through aliases; undefined for any other type or an unknown bound. */
export function subrangeBounds(
  name: string | undefined,
  lookup: TypeLookup,
): SubrangeBounds | undefined {
  let upper = name?.toUpperCase();
  for (let i = 0; i < 32 && upper !== undefined; i++) {
    const decl = lookup(upper);
    if (decl === undefined) return undefined;
    const recorded = decl.librarySubrange;
    if (recorded !== undefined) {
      return RECORDED_BOUND.test(recorded.low) &&
        recorded.high !== undefined &&
        RECORDED_BOUND.test(recorded.high)
        ? { lo: BigInt(recorded.low), hi: BigInt(recorded.high) }
        : undefined;
    }
    const def = decl.definition;
    if (def.kind === "SubrangeDefinition") {
      const lo = foldIntegerConstant(def.lowerBound, undefined, true);
      const hi = foldIntegerConstant(def.upperBound, undefined, true);
      return lo === undefined || hi === undefined ? undefined : { lo, hi };
    }
    if (
      def.kind !== "TypeReference" ||
      def.arrayDimensions !== undefined ||
      (def.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    upper = def.name.toUpperCase();
  }
  return undefined;
}

/** A folded constant: its value and its integer type; none for an untyped one, "other" for a type that is no integer. */
interface TypedConstant {
  value: bigint;
  type?: IntegerType | "other";
}

const DINT: IntegerType = { bits: 32, signed: true };

const wrapTo = (value: bigint, t: IntegerType): bigint =>
  t.signed ? BigInt.asIntN(t.bits, value) : BigInt.asUintN(t.bits, value);

/** The integer type the TYPE `name` is, through aliases and subranges. */
function integerTypeOf(name: string, scope: Scope): IntegerType | "other" {
  let upper = name.toUpperCase();
  for (let i = 0; i < 32; i++) {
    const elementary = INTEGER_TYPES[canonicalElementaryName(upper)];
    if (elementary !== undefined) return elementary;
    const symbol = scope.lookupTypeLike(upper);
    const def =
      symbol?.kind === "type" ? symbol.declaration?.definition : undefined;
    if (def?.kind === "SubrangeDefinition") {
      upper = def.baseType.name.toUpperCase();
    } else if (
      def?.kind === "TypeReference" &&
      def.arrayDimensions === undefined &&
      (def.referenceKind ?? "none") === "none"
    ) {
      upper = def.name.toUpperCase();
    } else {
      return "other";
    }
  }
  return "other";
}

/**
 * The result `value` of a calculation with `operands`, in the type it is
 * computed in (DINT at least); undefined where it leaves that type.
 */
function calculated(
  value: bigint,
  operands: readonly TypedConstant[],
): TypedConstant | undefined {
  if (operands.some((o) => o.type === "other")) return { value, type: "other" };
  const common = commonIntegerType(
    operands.map((o) =>
      o.type === undefined || o.type === "other" ? o.value : o.type,
    ),
  );
  if (common === undefined) return { value };
  const type = common.bits < 32 ? DINT : common;
  return wrapTo(value, type) === value ? { value, type } : undefined;
}

/**
 * The value of an integer constant expression: literals, constants of
 * `scope` as their declared type holds them, parentheses, signs, + - * and,
 * with `division`, / and MOD. Undefined for a result that leaves its type.
 */
export function foldIntegerConstant(
  e: Expression,
  scope: Scope | undefined,
  division = false,
): bigint | undefined {
  return foldTypedConstant(e, scope, division, 0)?.value;
}

function foldTypedConstant(
  e: Expression,
  scope: Scope | undefined,
  division: boolean,
  depth: number,
): TypedConstant | undefined {
  if (depth > 32) return undefined;
  const fold = (x: Expression): TypedConstant | undefined =>
    foldTypedConstant(x, scope, division, depth + 1);
  switch (e.kind) {
    case "LiteralExpression": {
      const value = exactIntegerValue(e);
      if (value === undefined) return undefined;
      const type = INTEGER_TYPES[canonicalElementaryName(e.typePrefix ?? "")];
      return type === undefined ? { value } : { value, type };
    }
    case "ParenthesizedExpression":
      return fold(e.expression);
    case "UnaryExpression": {
      const v = fold(e.operand);
      if (v === undefined) return undefined;
      if (e.operator === "+") return v;
      return e.operator === "-" ? calculated(-v.value, [v]) : undefined;
    }
    case "BinaryExpression": {
      const l = fold(e.left);
      const r = l === undefined ? undefined : fold(e.right);
      if (l === undefined || r === undefined) return undefined;
      const divides =
        division && r.value !== 0n && l.type !== "other" && r.type !== "other";
      switch (e.operator) {
        case "+":
          return calculated(l.value + r.value, [l, r]);
        case "-":
          return calculated(l.value - r.value, [l, r]);
        case "*":
          return calculated(l.value * r.value, [l, r]);
        case "/":
          return divides ? calculated(l.value / r.value, [l, r]) : undefined;
        case "MOD":
          return divides ? calculated(l.value % r.value, [l, r]) : undefined;
        default:
          return undefined;
      }
    }
    case "VariableExpression": {
      const constant = constantNamed(e, scope);
      if (constant === undefined || scope === undefined) return undefined;
      const { value, declared } = constant;
      const written = foldTypedConstant(
        value,
        constant.scope,
        division,
        depth + 1,
      );
      if (written === undefined || declared === undefined) return written;
      const type = declaredIntegerType(declared, scope);
      return type === "other"
        ? { value: written.value, type }
        : { value: wrapTo(written.value, type), type };
    }
    default:
      return undefined;
  }
}

type ConstantDeclaration = Pick<VarDeclaration, "type" | "initialValue">;

/** Global scope → the constants its CONFIGURATIONs and RESOURCEs declare, by upper-case name. */
const configurationConstants = new WeakMap<
  Scope,
  ReadonlyMap<string, ConstantDeclaration>
>();

/**
 * Makes the constants of the CONFIGURATIONs of `ast` known to the folding in
 * scopes below `globalScope`. One that two of them give different values, or
 * that one declares without CONSTANT, stays unknown.
 */
export function recordConfigurationConstants(
  ast: CompilationUnit,
  globalScope: Scope,
): void {
  const all = new Map<string, Array<ConstantDeclaration | undefined>>();
  for (const block of ast.configurations.flatMap((c) => c.varBlocks)) {
    for (const d of block.declarations) {
      for (const name of d.names) {
        const upper = name.toUpperCase();
        const list = all.get(upper) ?? [];
        list.push(
          block.isConstant && d.initialValue !== undefined ? d : undefined,
        );
        all.set(upper, list);
      }
    }
  }
  const known = new Map<string, ConstantDeclaration>();
  for (const [upper, [first, ...others]] of all) {
    if (first === undefined) continue;
    const value = foldIntegerConstant(first.initialValue!, undefined, true);
    const same = others.every(
      (d) =>
        d !== undefined &&
        value !== undefined &&
        d.type.name.toUpperCase() === first.type.name.toUpperCase() &&
        foldIntegerConstant(d.initialValue!, undefined, true) === value,
    );
    if (same) known.set(upper, first);
  }
  configurationConstants.set(globalScope, known);
}

/** The constant the plain name `e` is: its written value, the scope that is read in and its declared type. */
function constantNamed(
  e: VariableExpression,
  scope: Scope | undefined,
):
  | { value: Expression; scope: Scope; declared: TypeReference | undefined }
  | undefined {
  if (
    scope === undefined ||
    e.isDereference ||
    e.fieldAccess.length > 0 ||
    e.subscripts.length > 0
  ) {
    return undefined;
  }
  // A base block's constant hides a global of its name
  let symbol = scope.lookupStorage(e.name);
  // A VAR_EXTERNAL CONSTANT stands for the global of its name
  if (
    symbol === undefined ||
    (symbol.kind === "constant" &&
      symbol.declaration?.initialValue === undefined)
  ) {
    let root: Scope = scope;
    while (root.parent !== undefined) root = root.parent;
    symbol = root.lookupLocal(e.name);
    const configured =
      symbol === undefined
        ? configurationConstants.get(root)?.get(e.name.toUpperCase())
        : undefined;
    if (configured?.initialValue !== undefined) {
      return {
        value: configured.initialValue,
        scope: root,
        declared: configured.type,
      };
    }
  }
  const declaration =
    symbol?.kind === "constant" || symbol?.kind === "variable"
      ? symbol.declaration
      : undefined;
  const value = declaration?.initialValue;
  // An archive's CONSTANT is a variable symbol with its recorded value
  if (
    value === undefined ||
    (symbol?.kind !== "constant" && declaration?.libraryConstant !== true)
  ) {
    return undefined;
  }
  // A constant's value is read where the constant is declared
  return {
    value,
    scope: declaringScope(e.name, symbol, scope) ?? scope,
    declared: declaration?.type,
  };
}

/** The scope that declares `symbol`: `scope`, one around it or one of their base blocks. */
function declaringScope(
  name: string,
  symbol: AnySymbol | undefined,
  scope: Scope,
): Scope | undefined {
  for (let at: Scope | undefined = scope; at !== undefined; at = at.parent) {
    let base: Scope | undefined = at;
    for (let depth = 0; depth < 32 && base !== undefined; depth++) {
      if (base.lookupLocal(name) === symbol) return base;
      base = base.baseScope;
    }
  }
  return undefined;
}

/** The integer type a constant is declared with; "other" for an ARRAY, a reference or any other type. */
function declaredIntegerType(
  declared: TypeReference,
  scope: Scope,
): IntegerType | "other" {
  return declared.arrayDimensions === undefined &&
    (declared.referenceKind ?? "none") === "none"
    ? integerTypeOf(declared.name, scope)
    : "other";
}

/**
 * The whole number a store of the constant expression `e` into an integer
 * reads: an integer constant, or a REAL one cut toward zero. Undefined for
 * any other expression, and where REAL and LREAL arithmetic would differ.
 */
export function foldStoredConstant(
  e: Expression,
  scope: Scope | undefined,
): bigint | undefined {
  const whole = foldIntegerConstant(e, scope, true);
  if (whole !== undefined) return whole;
  const value = foldReal(e, scope, 0);
  if (value === undefined || !Number.isFinite(value)) return undefined;
  const cut = Math.trunc(value);
  return isCalculated(e) && Math.trunc(Math.fround(value)) !== cut
    ? undefined
    : BigInt(cut);
}

/** Whether `e` holds an operator between two values. */
function isCalculated(e: Expression): boolean {
  if (e.kind === "ParenthesizedExpression") return isCalculated(e.expression);
  if (e.kind === "UnaryExpression") return isCalculated(e.operand);
  return e.kind === "BinaryExpression";
}

/**
 * The integer a conversion of the constant expression `e` gives: a REAL one is
 * rounded. Undefined for any other expression, for a REAL one halfway between
 * two integers and where REAL and LREAL arithmetic would differ.
 */
export function foldConvertedConstant(
  e: Expression,
  scope: Scope | undefined,
): bigint | undefined {
  const whole = foldIntegerConstant(e, scope, true);
  if (whole !== undefined) return whole;
  const value = foldReal(e, scope, 0);
  if (value === undefined || !Number.isFinite(value)) return undefined;
  const near = Math.round(value);
  return Math.abs(value - Math.trunc(value)) === 0.5 ||
    (isCalculated(e) && Math.round(Math.fround(value)) !== near)
    ? undefined
    : BigInt(near);
}

/** The value of a REAL constant expression: literals, constants as their declared type holds them, signs, + - * and /. */
function foldReal(
  e: Expression,
  scope: Scope | undefined,
  depth: number,
): number | undefined {
  if (depth > 32) return undefined;
  const whole = foldIntegerConstant(e, scope, true);
  if (whole !== undefined) return Number(whole);
  switch (e.kind) {
    case "LiteralExpression": {
      if (e.literalType !== "REAL") return undefined;
      const value = Number(e.value);
      return canonicalElementaryName(e.typePrefix ?? "") === "REAL"
        ? Math.fround(value)
        : value;
    }
    case "ParenthesizedExpression":
      return foldReal(e.expression, scope, depth + 1);
    case "UnaryExpression": {
      const v = foldReal(e.operand, scope, depth + 1);
      if (v === undefined || e.operator === "NOT") return undefined;
      return e.operator === "-" ? -v : v;
    }
    case "BinaryExpression": {
      // Two integers: an integer calculation, which did not fold
      const l = foldReal(e.left, scope, depth + 1);
      const r = foldReal(e.right, scope, depth + 1);
      if (
        l === undefined ||
        r === undefined ||
        (foldIntegerConstant(e.left, scope, true) !== undefined &&
          foldIntegerConstant(e.right, scope, true) !== undefined)
      ) {
        return undefined;
      }
      switch (e.operator) {
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return r === 0 ? undefined : l / r;
        default:
          return undefined;
      }
    }
    case "VariableExpression": {
      const constant = constantNamed(e, scope);
      if (constant?.declared === undefined || scope === undefined) {
        return undefined;
      }
      const written = foldReal(constant.value, constant.scope, depth + 1);
      if (written === undefined) return undefined;
      const type = declaredIntegerType(constant.declared, scope);
      if (type !== "other") {
        // The REAL value of an integer constant: cut, and held at the limits
        const low = type.signed ? -(2 ** (type.bits - 1)) : 0;
        const high = 2 ** (type.signed ? type.bits - 1 : type.bits) - 1;
        return Math.min(Math.max(Math.trunc(written), low), high);
      }
      const real = realTypeOf(constant.declared, scope);
      if (real === undefined) return undefined;
      return real === "REAL" ? Math.fround(written) : written;
    }
    default:
      return undefined;
  }
}

/** REAL or LREAL when a constant is declared of it, through aliases. */
function realTypeOf(
  declared: TypeReference,
  scope: Scope,
): "REAL" | "LREAL" | undefined {
  let at = declared;
  for (let i = 0; i < 32; i++) {
    if (
      at.arrayDimensions !== undefined ||
      (at.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    const name = canonicalElementaryName(at.name);
    if (name === "REAL" || name === "LREAL") return name;
    const symbol = scope.lookupTypeLike(at.name.toUpperCase());
    const def =
      symbol?.kind === "type" ? symbol.declaration?.definition : undefined;
    if (def?.kind !== "TypeReference") return undefined;
    at = def;
  }
  return undefined;
}
