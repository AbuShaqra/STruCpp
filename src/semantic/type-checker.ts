// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Type Checker
 *
 * Performs type checking and type inference on the AST.
 * Validates IEC 61131-3 type rules and resolves types for expressions.
 *
 * Sub-Phase B: Walks all POUs and resolves every expression's type (sets resolvedType on AST nodes).
 * Sub-Phase C: Validates type rules (assignment compatibility, conditions, FOR vars, function args).
 */

import {
  TABLE35_FUNCTIONS,
  TABLE35_LONG,
  TABLE35_OVERLOADED_ROWS,
  table35ResultKind,
} from "./table35-functions.js";
import { spellingsOf } from "./declared-spellings.js";
import { IEC_DEFAULT_STRING_LENGTH } from "./string-default-length.js";
import { exactTimeLiteralNanoseconds } from "../project-model.js";
import type {
  AdvanceTimeStatement,
  AssertCall,
  ASTNode,
  ReferenceKind,
  RefAssignStatement,
  RefExpression,
  VarAccess,
  AssignmentStatement,
  ForStatement,
  DeleteStatement,
  Expression,
  BinaryExpression,
  BinaryOperator,
  UnaryExpression,
  LiteralExpression,
  VariableExpression,
  CallResultAccessExpression,
  FunctionCallExpression,
  MethodCallExpression,
  Argument,
  TypeReference,
  IECType,
  ElementaryType,
  ReferenceType,
  EnumType,
  StructType,
  FunctionBlockType,
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionDeclaration,
  InterfaceDeclaration,
  MethodDeclaration,
  ProgramDeclaration,
  PropertyDeclaration,
  Statement,
  VarBlock,
  UnterminatedEnd,
  VarDeclaration,
  AccessStep,
} from "../frontend/ast.js";
import type {
  AnySymbol,
  FunctionBlockSymbol,
  FunctionSymbol,
  SymbolTables,
  Scope,
} from "./symbol-table.js";
import { Scope as SymbolScope } from "./symbol-table.js";
import type { StdFunctionRegistry } from "./std-function-registry.js";
import { conversionFunctionFor } from "./std-function-registry.js";
import type { CompileError, SourceSpan } from "../types.js";
import {
  ELEMENTARY_TYPES,
  isTypeInCategory as _isTypeInCategory,
  isAssignable as _isAssignable,
  isNarrowingConversion,
  matchesConstraint,
  getCommonType,
  resolveFieldType,
  resolveArrayElementType,
  typeName as typeNameUtil,
  isGenericGroupType,
  canonicalElementaryName,
  REFERABLE_ALIAS_BASES,
  getBitAccessWidth,
  resolveAccessType,
  resolveArrayElementAccessType,
  resolveFieldDeclaration,
  undeclaredFbAncestor,
  resolveArrayShape,
  resolveArrayShapeByName,
  type AccessLookup,
  type AccessType,
  evalIntConst,
} from "./type-utils.js";
import {
  type GlobalItem,
  type AllGlobalsOrder,
  type GlobalOrder,
  orderAllGlobals,
  orderConfigurationGlobals,
  orderGlobals,
} from "./global-order.js";
import { staleFbInitReads } from "./fb-init-order.js";
import {
  enumNameClashes,
  type EnumNameClash,
  type LibraryNames,
  type SpelledName,
} from "./enum-name-clash.js";
import { stripEnEno, walkAST } from "../ast-utils.js";
import {
  addressFit,
  addressMisuse,
  addressSource,
  passThroughArguments,
  isNarrowInteger,
  narrowAddressMessage,
  truncatesAddress,
  pointerReadTarget,
} from "./address-store.js";
import { DEFAULT_FEATURES, type FeatureId } from "../dialect.js";
import { bindStdFunctionArguments } from "./std-function-args.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import { libraryOverloadFor } from "./library-overload.js";
import { charLiteralUnits } from "../literal-utils.js";
import type { NameLocator } from "./iec3-rules.js";
import {
  vendorOperatorArgumentError,
  vendorOperatorFeature,
  vendorOperatorNamed,
  vendorOperatorResultType,
} from "./vendor-operators.js";
import {
  interfaceIsQueryable,
  interfaceNamedIn,
  isQueryInterfaceBase,
} from "./query-interface.js";
import {
  FbInitPlan,
  fbChain,
  fbIndex,
  fbInitArgumentScope,
  fbInitChain,
  fbInitInput,
  ownFbInit,
  storedInstance,
  symbolTableFbInitLookup,
} from "./fb-init.js";
import {
  exactIntegerLiteralValue,
  integerTypeRange,
  untypedIntegerConstant,
} from "../literal-utils.js";
import {
  isUntypedIntegerConstant,
  typeUntypedNot,
  untypedNotTarget,
} from "./untyped-not.js";

// Re-export from type-utils for backward compatibility
export { ELEMENTARY_TYPES, TYPE_CATEGORIES } from "./type-utils.js";
export type { TypeCategory } from "./type-utils.js";

// =============================================================================
// IEC 61131-3 date/time arithmetic helpers
// =============================================================================

/** Elementary type names Ed. 3 added; a user TYPE may already bear one. */
const ED3_ELEMENTARY_NAMES = new Set([
  "LTIME",
  "LDATE",
  "LTOD",
  "LTIME_OF_DAY",
  "LDT",
  "LDATE_AND_TIME",
  "CHAR",
  "WCHAR",
]);

/** Canonical name of an elementary operand type, or undefined. */
function temporalName(t: IECType): string | undefined {
  return t.typeKind === "elementary"
    ? canonicalElementaryName((t as ElementaryType).name)
    : undefined;
}

/** The long form of an instant or duration type (DT → LDT); itself when long. */
const LONG_FORM: Record<string, string> = {
  DT: "LDT",
  DATE: "LDATE",
  TOD: "LTOD",
  TIME: "LTIME",
  LDT: "LDT",
  LDATE: "LDATE",
  LTOD: "LTOD",
  LTIME: "LTIME",
};
const LONG_TYPES = new Set(["LDT", "LDATE", "LTOD", "LTIME"]);

/** Instant types by every name an operand can carry; typed literals carry
 *  the full names (TIME_OF_DAY, DATE_AND_TIME). */
const INSTANT_NAMES = new Set([
  "DT",
  "DATE_AND_TIME",
  "DATE",
  "TOD",
  "TIME_OF_DAY",
  "LDT",
  "LDATE_AND_TIME",
  "LDATE",
  "LTOD",
  "LTIME_OF_DAY",
]);

/** True when the operand type is one of the absolute-time types. */
function isInstantType(t: IECType): boolean {
  return (
    t.typeKind === "elementary" &&
    INSTANT_NAMES.has((t as ElementaryType).name.toUpperCase())
  );
}

/** True when the operand type is a duration type (TIME, LTIME). */
function isDurationType(t: IECType): boolean {
  const name = temporalName(t);
  return name === "TIME" || name === "LTIME";
}

/** True when either operand is a long (64-bit Ed. 3) temporal type. */
function anyLong(left: IECType, right: IECType): boolean {
  return (
    LONG_TYPES.has(temporalName(left) ?? "") ||
    LONG_TYPES.has(temporalName(right) ?? "")
  );
}

/** True when the operand pair maps to a recognised date/time arithmetic
 *  rule from IEC 61131-3 §6.6.2.2 — instant minus instant, or instant
 *  ± duration. Anything else (DT * 2, TIME / DT, …) falls through to
 *  the normal arithmetic path so we don't widen the rule beyond what
 *  the standard sanctions. A type and its long form (DT, LDT) count as one
 *  instant kind, the short converting implicitly to the long. */
function isDateTimeArithmetic(
  left: IECType,
  right: IECType,
  op: string,
): boolean {
  const leftIsInstant = isInstantType(left);
  const rightIsInstant = isInstantType(right);
  const leftIsTime = isDurationType(left);
  const rightIsTime = isDurationType(right);

  // instant - instant → duration. Both must be the same instant kind per
  // the standard (DT - TOD is meaningless).
  if (op === "-" && leftIsInstant && rightIsInstant) {
    return LONG_FORM[temporalName(left)!] === LONG_FORM[temporalName(right)!];
  }
  // instant ± duration → instant (offset)
  if (leftIsInstant && rightIsTime) return true;
  // duration + instant → instant (commutative addition only)
  if (op === "+" && leftIsTime && rightIsInstant) return true;
  return false;
}

/** Resolves the result type for a recognised date/time arithmetic pair.
 *  Pre-condition: isDateTimeArithmetic returned true for the same args.
 *  A long operand makes the result long (LTIME, or the long instant). */
function resolveDateTimeArithmetic(
  left: IECType,
  right: IECType,
  op: string,
): IECType | undefined {
  const leftIsInstant = isInstantType(left);
  const rightIsInstant = isInstantType(right);
  const long = anyLong(left, right);

  if (op === "-" && leftIsInstant && rightIsInstant) {
    return ELEMENTARY_TYPES[long ? "LTIME" : "TIME"];
  }
  // instant ± duration: result keeps the instant kind.
  const instant = leftIsInstant ? left : rightIsInstant ? right : undefined;
  if (instant === undefined) return undefined;
  return long ? ELEMENTARY_TYPES[LONG_FORM[temporalName(instant)!]!] : instant;
}

// =============================================================================
// Type Checker
// =============================================================================

/** `__VLA_<rank>D_<ElementType>`, the AST builder's name for an `ARRAY [*]`. */
const VLA_PARAM_NAME = /^__VLA_(\d+)D_(.+)$/i;

/** An array's shape as refuseArrayBinding compares it, or an elementary scalar. */
type ArrayShape =
  | {
      kind: "array";
      rank: number;
      /** Undefined for an ARRAY[*]. */
      dims?: ReadonlyArray<{ start: number; end: number }>;
      chain: ReferenceKind[];
      base: string;
    }
  | { kind: "scalar"; text: string };

/** Comparison functions whose C++ templates take no NULL argument. */
/** Arithmetic whose result stays a pointer in the C++ when an operand is one. */
const POINTER_ARITHMETIC_OPS = new Set(["+", "-", "*", "/", "MOD"]);

const NULL_REFUSING_FUNCTIONS: ReadonlySet<string> = new Set([
  "EQ",
  "NE",
  "GT",
  "GE",
  "LT",
  "LE",
  "MAX",
  "MIN",
  "LIMIT",
]);

/** Elementary operands a pointer or an address never compares with. */
const NON_ADDRESS_OPERANDS =
  /^(?:L?REAL|W?STRING\b.*|W?CHAR|BOOL|L?TIME|L?DATE|L?TIME_OF_DAY|L?TOD|L?DATE_AND_TIME|L?DT)$/;

/** The pointer-sized integer type names (`__XWORD` and its spellings). */
const XWORD_NAMES: readonly string[] = [
  "__XWORD",
  "XWORD",
  "__UXINT",
  "__XINT",
];

const REFERENCE_LEVEL_TEXT: Record<string, string> = {
  ref_to: "REF_TO",
  reference_to: "REFERENCE TO",
  pointer_to: "POINTER TO",
};

/** `REF_TO REF_TO INT` for a declared reference shape. */
function describeReferenceShape(shape: ReferenceShape): string {
  const base =
    shape.length === undefined
      ? shape.base
      : `${shape.base}(${String(shape.length)})`;
  return [...shape.chain.map((k) => REFERENCE_LEVEL_TEXT[k] ?? k), base]
    .join(" ")
    .toUpperCase();
}

/** `text` after "a" or "an", as its first letter is spelled (`an INT`, `a STRING`). */
function withArticle(text: string): string {
  return `${/^[AEIOU]/i.test(text) ? "an" : "a"} ${text}`;
}

/** The reference levels and target type of a declared type. */
interface ReferenceShape {
  chain: ReferenceKind[];
  base: string;
  /** The declared length of a STRING(n) / WSTRING(n) target. */
  length?: number | string;
  /** Set when the declaration's string length is not carried (an array element). */
  lengthUnknown?: boolean;
  /** An inline ARRAY target as `ARRAY[1..4] OF INT` (`base` spells it too). */
  arrayKey?: string;
}

/** Characters a STRING or WSTRING holds when no length is declared. */
const DEFAULT_STRING_LENGTH = 254;

/**
 * Whether two STRING / WSTRING targets are known to differ in length. A length
 * named by a constant is only compared with the same name.
 */
function stringLengthsDiffer(a: ReferenceShape, b: ReferenceShape): boolean {
  if (a.lengthUnknown === true || b.lengthUnknown === true) return false;
  const la = a.length ?? DEFAULT_STRING_LENGTH;
  const lb = b.length ?? DEFAULT_STRING_LENGTH;
  if (typeof la === "number" && typeof lb === "number") return la !== lb;
  return false;
}

/** Whether a type name is STRING or WSTRING. */
function isStringBase(name: string): boolean {
  const upper = name.toUpperCase();
  return upper === "STRING" || upper === "WSTRING";
}

/** A string shape's type as written: `STRING(3)`, or `STRING` by default. */
function stringText(shape: ReferenceShape): string {
  return shape.length === undefined
    ? shape.base
    : `${shape.base}(${String(shape.length)})`;
}

/**
 * A constant expression of LTIME literals the checker may not have typed yet:
 * a literal, signed or in parentheses, a sum or difference of such, or one
 * times or divided by a number literal (`-LTIME#3s`, `LTIME#1s * 2`).
 */
export function isLtimeConstantExpression(expr: Expression): boolean {
  switch (expr.kind) {
    case "LiteralExpression":
      return expr.literalType === "LTIME";
    case "ParenthesizedExpression":
      return isLtimeConstantExpression(expr.expression);
    case "UnaryExpression":
      return (
        (expr.operator === "-" || expr.operator === "+") &&
        isLtimeConstantExpression(expr.operand)
      );
    case "BinaryExpression":
      if (expr.operator === "+" || expr.operator === "-") {
        return (
          isLtimeConstantExpression(expr.left) &&
          isLtimeConstantExpression(expr.right)
        );
      }
      if (expr.operator === "*" || expr.operator === "/") {
        const number = (e: Expression): boolean =>
          e.kind === "LiteralExpression" &&
          (e.literalType === "INT" || e.literalType === "REAL");
        return (
          (isLtimeConstantExpression(expr.left) && number(expr.right)) ||
          (expr.operator === "*" &&
            number(expr.left) &&
            isLtimeConstantExpression(expr.right))
        );
      }
      return false;
    default:
      return false;
  }
}

/**
 * Type checker for IEC 61131-3 programs.
 */
/** An input or in-out parameter of a call, in declaration order. */
interface CallInput {
  name: string;
  type: AccessType;
  inOut: boolean;
  /** Its place among all of the POU's VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT, as a positional argument binds it. */
  position?: number;
  /** From a library manifest, which omits a REF_TO STRING / WSTRING target's length. */
  lengthUnrecorded?: boolean;
  /** Declared by a library, whose archive may not record a STRING's length. */
  fromLibrary?: boolean;
  /** A library's POINTER TO / REF_TO in-out left unchecked but for checkPointerInOut. */
  pointerInOutOnly?: boolean;
}

/** Standard functions that measure their argument without reading its value. */
const MEASURING_FUNCTIONS = new Set([
  "UPPER_BOUND",
  "LOWER_BOUND",
  "SIZEOF",
  "XSIZEOF",
]);

/** A bare variable name (no index, member or dereference), upper-cased. */
function bareName(e: Expression): string | undefined {
  return e.kind === "VariableExpression" &&
    e.subscripts.length === 0 &&
    e.fieldAccess.length === 0 &&
    !e.isDereference &&
    (e.accessChain?.length ?? 0) === 0
    ? e.name.toUpperCase()
    : undefined;
}

/** `body` assigns (or captures an output into) `name` or a part of it, not through a dereference. */
function assignsName(body: readonly Statement[], name: string): boolean {
  const upper = name.toUpperCase();
  const hits = (e: Expression): boolean =>
    e.kind === "VariableExpression" &&
    e.name.toUpperCase() === upper &&
    !e.isDereference &&
    e.accessChain?.some((s) => s.kind === "dereference") !== true;
  let found = false;
  for (const stmt of body) {
    walkAST(stmt, (node) => {
      if (found) return false;
      if (node.kind === "AssignmentStatement") {
        if (hits((node as AssignmentStatement).target)) found = true;
      } else if (node.kind === "Argument") {
        const a = node as Argument;
        if (a.isOutput && hits(a.value)) found = true;
      }
      return undefined;
    });
    if (found) break;
  }
  return found;
}

/** The VAR_INPUT and VAR_IN_OUT of one POU's blocks, each with its positional place. */
function callInputsOfBlocks(blocks: readonly VarBlock[]): CallInput[] {
  const out: CallInput[] = [];
  let position = 0;
  for (const b of blocks) {
    const parameter =
      b.blockType === "VAR_INPUT" ||
      b.blockType === "VAR_OUTPUT" ||
      b.blockType === "VAR_IN_OUT";
    if (!parameter) continue;
    for (const d of b.declarations) {
      for (const name of d.names) {
        if (b.blockType !== "VAR_OUTPUT") {
          out.push({
            name,
            type: d.type,
            inOut: b.blockType === "VAR_IN_OUT",
            position,
          });
        }
        position++;
      }
    }
  }
  return out;
}

/** The input a call argument binds: by its name, or by its position. */
function boundInput(
  inputs: readonly CallInput[],
  arg: Argument,
  index: number,
): CallInput | undefined {
  const argName = arg.name?.toUpperCase();
  if (argName !== undefined) {
    return inputs.find((p) => p.name.toUpperCase() === argName);
  }
  return inputs.some((p) => p.position !== undefined)
    ? inputs.find((p) => p.position === index)
    : inputs[index];
}

/** How validateAssignment reports an input argument (checkArgumentValue). */
interface ArgumentAssignment {
  /** Whether narrowing into `targetName` warns. */
  narrowingWarning: (targetName: string) => boolean;
  /** Whether a type the assignment refuses is only warned about. */
  warnOnly: (targetName: string, valueName: string) => boolean;
}

const TEMPORAL_32 = new Set(["TIME", "DATE", "TOD", "DT"]);
const WIDE_INTEGERS = new Set(["LINT", "LTIME", "LDATE", "LTOD", "LDT"]);

/**
 * Whether an argument of elementary type `value` into an input of type
 * `target` (an assignment refuses it) fails the C++ build: a STRING or
 * WSTRING on either side, a 32-bit TIME, DATE, TOD or DT into another type
 * (LTIME into TIME converts) or out of one into other than a 64-bit integer
 * or L form. The others convert in C++ (measured on development).
 */
function failsAsCppArgument(value: string, target: string): boolean {
  const strings = ["STRING", "WSTRING"];
  if (strings.includes(value) || strings.includes(target)) return true;
  if (TEMPORAL_32.has(target)) return !(value === "LTIME" && target === "TIME");
  return TEMPORAL_32.has(value) && !WIDE_INTEGERS.has(target);
}

/**
 * Whether an argument of type `value` into an input of type `target` (both
 * temporal or one an integer; C++ converts it) gets another value than the
 * named conversion `<value>_TO_<target>`: the raw count changes unit (an
 * LDATE counts days, TIME milliseconds). Measured on development.
 */
function temporalValueDiffers(value: string, target: string): boolean {
  if (target === "LDATE") return value !== "LTIME" && value !== "LTOD";
  if (value === "LDATE") return !["BOOL", "LTIME", "LTOD"].includes(target);
  // A 32-bit TIME, DATE, TOD or DT reaches here only into a 64-bit type.
  if (TEMPORAL_32.has(value)) return !(value === "TOD" && target === "LDT");
  return value === "LDT" && target === "LTOD";
}

/** `NULL` or `0`: the only initializers a pointer or reference keeps (it starts null anyway). */
function isNullInitializer(expr: Expression): boolean {
  return (
    expr.kind === "LiteralExpression" &&
    (expr.literalType === "NULL" || expr.value === 0)
  );
}

/**
 * Two plain STRINGs (or WSTRINGs) whose lengths are each a default, none
 * written: 254, or the dialect's default (feature string_default_80).
 */
function defaultStringsOnly(a: AccessType, b: AccessType): boolean {
  const plain = (t: AccessType): string | undefined => {
    const upper = t.name.toUpperCase();
    if (upper !== "STRING" && upper !== "WSTRING") return undefined;
    if ((t.referenceKind ?? "none") !== "none") return undefined;
    if (t.arrayDimensions !== undefined) return undefined;
    const ref = t as { maxLength?: number | string; defaultLength?: true };
    return ref.maxLength === undefined || ref.defaultLength === true
      ? upper
      : undefined;
  };
  const left = plain(a);
  return left !== undefined && left === plain(b);
}

/** TIME, DATE, TOD and DT: the 32-bit date and time types. */
const TEMPORAL32_NAMES: ReadonlySet<string> = new Set([
  "TIME",
  "DATE",
  "TOD",
  "DT",
]);

/** Every date and time type, 32-bit and long, by canonical name. */
const TEMPORAL_ANY_NAMES: ReadonlySet<string> = new Set([
  ...TEMPORAL32_NAMES,
  "LTIME",
  "LDATE",
  "LTOD",
  "LDT",
]);

/** The short kind of a date or time type: LDT counts as DT, LTIME as TIME. */
const SHORT_TEMPORAL_KIND: Readonly<Record<string, string>> = {
  TIME: "TIME",
  LTIME: "TIME",
  DATE: "DATE",
  LDATE: "DATE",
  TOD: "TOD",
  LTOD: "TOD",
  DT: "DT",
  LDT: "DT",
};

/** The number types a date or time meets in arithmetic (ANY_NUM and ANY_BIT but BOOL). */
const TABLE35_NUMBERS: ReadonlySet<string> = new Set([
  "SINT",
  "INT",
  "DINT",
  "LINT",
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
  "REAL",
  "LREAL",
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
]);

/** The forms of date and time arithmetic IEC 61131-3 Table 35 allows. */
const TABLE35_FORMS =
  "date and time arithmetic is TIME + or - TIME, DATE, TOD or DT + or - TIME, " +
  "TIME + DATE, TOD or DT, DT - DT, TOD - TOD or DATE - DATE (a TIME), " +
  "TIME * or / a number, TIME / TIME and TIME, TOD or DT MOD TIME " +
  "(an L form counts as its short one)";

/** `ADR(x)`. */
function isAddressOf(expr: Expression): expr is FunctionCallExpression {
  return (
    expr.kind === "FunctionCallExpression" &&
    expr.functionName.toUpperCase() === "ADR" &&
    expr.instance === undefined
  );
}

/** The long form of a date or time (Ed. 3 implicit conversion). */
const LONG_TEMPORAL_OF: Readonly<Record<string, string>> = {
  TIME: "LTIME",
  DATE: "LDATE",
  TOD: "LTOD",
  DT: "LDT",
};

/** Standard functions taking one ANY_REAL that pass an integer as an LREAL by default. */
const REAL_OF_INTEGER = new Set([
  "SQRT",
  "LN",
  "LOG",
  "EXP",
  "SIN",
  "COS",
  "TAN",
  "ASIN",
  "ACOS",
  "ATAN",
  "ROUND",
  "TRUNC",
]);

/** Elementary types with no integer value: dates, times and strings. */
const NO_INTEGER_VALUE = new Set([
  "TIME",
  "LTIME",
  "DATE",
  "LDATE",
  "TOD",
  "TIME_OF_DAY",
  "LTOD",
  "LTIME_OF_DAY",
  "DT",
  "DATE_AND_TIME",
  "LDT",
  "LDATE_AND_TIME",
  "STRING",
  "WSTRING",
]);

/** Of those, the 64-bit durations and instants a FOR takes as their raw count, as *_TO_LINT gives it. */
const RAW_COUNT_TEMPORAL = new Set([
  "LTIME",
  "LTOD",
  "LTIME_OF_DAY",
  "LDT",
  "LDATE_AND_TIME",
]);

/** An untyped integer literal 0 (`0`, `16#0`), not `INT#0`. */
function isUntypedZero(expr: Expression): expr is LiteralExpression {
  return (
    expr.kind === "LiteralExpression" &&
    expr.literalType === "INT" &&
    expr.typePrefix === undefined &&
    expr.value === 0
  );
}

/** The reference levels and target type of a declared type; undefined for an array. */
function referenceShapeOf(type: AccessType): ReferenceShape | undefined {
  if (type.arrayDimensions) return undefined;
  const chain =
    type.referenceChain ??
    (type.referenceKind !== undefined && type.referenceKind !== "none"
      ? [type.referenceKind]
      : []);
  const length = (type as { maxLength?: number | string }).maxLength;
  return {
    chain,
    base: type.name,
    ...(length !== undefined ? { length } : {}),
  };
}

/**
 * An ARRAY element as `refuseArrayArguments` keys it: type name, reference
 * levels and, for a STRING or WSTRING, its length (254 when none is
 * written); undefined when that length is not a number.
 */
function arrayElementKey(
  name: string | undefined,
  chain: readonly ReferenceKind[] | undefined,
  length: number | string | undefined,
): unknown[] | undefined {
  const upper = name?.toUpperCase();
  let size: number | null = null;
  if (upper === "STRING" || upper === "WSTRING") {
    size = length === undefined ? 254 : Number(length);
    if (!Number.isInteger(size)) return undefined;
  }
  return [upper, chain ?? [], size];
}

/** An integer literal array bound (`3`, `-1`), else undefined. */
function literalBound(expr: Expression | undefined): number | undefined {
  if (expr === undefined) return undefined;
  if (expr.kind === "LiteralExpression" && typeof expr.value === "number") {
    return expr.value;
  }
  if (
    expr.kind === "UnaryExpression" &&
    expr.operator === "-" &&
    expr.operand.kind === "LiteralExpression" &&
    typeof expr.operand.value === "number"
  ) {
    return -expr.operand.value;
  }
  return undefined;
}

/** Binary operators refuseReferenceArithmetic refuses beside a REF_TO. */
const REFERENCE_ARITHMETIC_OPS = new Set(["+", "-", "*", "/", "MOD", "**"]);

/** Binary operators refuseReferenceArithmetic refuses beside a POINTER TO (+ and - offset it). */
const POINTER_REFUSED_OPS = new Set(["*", "/", "MOD", "**"]);

/** Ordering comparisons, which a REF_TO has none of. */
const ORDERING_OPS = new Set(["<", ">", "<=", ">="]);

/** `ADR(px^)`, `ADR(pp^.x)`: an ADR whose operand is reached through a dereference. */
function adrThroughDereference(value: Expression): boolean {
  const call = unparenthesized(value);
  if (call.kind !== "FunctionCallExpression") return false;
  const operand = stripEnEno([...call.arguments])[0]?.value;
  if (operand === undefined) return false;
  const inner = unparenthesized(operand);
  return (
    inner.kind === "VariableExpression" &&
    (inner.isDereference ||
      (inner.accessChain?.some((step) => step.kind === "dereference") ?? false))
  );
}

/** Standard functions comparing or selecting their arguments, by leading arguments to skip. */
const CHAR_COMPARE_FUNCTIONS: ReadonlyMap<string, number> = new Map([
  ["MAX", 0],
  ["MIN", 0],
  ["LIMIT", 0],
  ["GT", 0],
  ["GE", 0],
  ["LT", 0],
  ["LE", 0],
  ["EQ", 0],
  ["NE", 0],
  ["SEL", 1],
  ["MUX", 1],
]);

/**
 * The exact value of an integer `base ** exponent`, as the runtime's iec_expt
 * computes it before it wraps: a negative exponent gives 0, or 1 / -1 for a
 * base of 1 / -1. Undefined for 0 to a negative power and huge exponents.
 */
function constantIntegerPower(
  base: bigint,
  exponent: bigint,
): bigint | undefined {
  if (exponent < 0n) {
    if (base === 0n) return undefined;
    if (base === 1n) return 1n;
    if (base === -1n) return exponent % 2n === 0n ? 1n : -1n;
    return 0n;
  }
  if (base !== 0n && base !== 1n && base !== -1n && exponent > 256n) {
    return undefined;
  }
  return base ** exponent;
}

/** The bit string of a signed integer's width (SHL/SHR/ROL/ROR take ANY_BIT). */
const SIGNED_SHIFT_BIT_STRING: Readonly<Record<string, string>> = {
  SINT: "BYTE",
  INT: "WORD",
  DINT: "DWORD",
  LINT: "LWORD",
};

/** Constraints of standard-function parameters an enumeration does not meet. */
const ENUM_REFUSING_CONSTRAINTS: ReadonlySet<string> = new Set([
  "ANY_NUM",
  "ANY_INT",
  "ANY_REAL",
  "ANY_BIT",
  "ANY_MAGNITUDE",
]);

/** Standard functions whose result is one of their arguments (CHAR ones, THIS). */
const CHAR_SELECTION_FUNCTIONS: ReadonlySet<string> = new Set([
  "MAX",
  "MIN",
  "LIMIT",
  "SEL",
  "MUX",
]);

/** The C++ storage of each integer and bit-string type (same storage, same C++ type). */
const INTEGER_STORAGE: Readonly<Record<string, string>> = {
  SINT: "i8",
  INT: "i16",
  DINT: "i32",
  LINT: "i64",
  USINT: "u8",
  BYTE: "u8",
  UINT: "u16",
  WORD: "u16",
  UDINT: "u32",
  DWORD: "u32",
  ULINT: "u64",
  LWORD: "u64",
};

/** Long temporal types stored as their short form. */
const TEMPORAL_STORAGE: Readonly<Record<string, string>> = {
  TIME: "time",
  LTIME: "time",
  DATE: "date",
  LDATE: "date",
  TIME_OF_DAY: "tod",
  TOD: "tod",
  LTIME_OF_DAY: "tod",
  LTOD: "tod",
  DATE_AND_TIME: "dt",
  DT: "dt",
  LDATE_AND_TIME: "dt",
  LDT: "dt",
};

/** Calls that take a variable's address or size, not its value. */
const NOT_READING_CALLS: ReadonlySet<string> = new Set([
  "ADR",
  "REF",
  "SIZEOF",
  "XSIZEOF",
]);

/** Calls that take an address: an index into their operand is still evaluated. */
const ADDRESS_CALLS: ReadonlySet<string> = new Set(["ADR", "REF"]);

/** Calls whose first argument, an array of fixed bounds, is not read. */
const BOUND_CALLS: ReadonlySet<string> = new Set([
  "LOWER_BOUND",
  "UPPER_BOUND",
]);

/** The index expressions of a variable access (`a[i].b[j]`: i and j). */
function accessIndices(expr: VariableExpression): Expression[] {
  if (expr.accessChain === undefined) return expr.subscripts;
  return expr.accessChain.flatMap((s) =>
    s.kind === "subscript" ? s.indices : [],
  );
}

/** A call's parameters in declaration order, outputs marked; a library METHOD's flagged. */
type OutputParams = Array<{
  name: string;
  type: AccessType;
  output: boolean;
  fromLibrary?: boolean;
}>;

/** A METHOD's or FUNCTION's VAR_INPUT, VAR_IN_OUT and VAR_OUTPUT, in order. */
type MethodParams = Array<{
  name: string;
  type: AccessType;
  output: boolean;
  inOut: boolean;
}>;

/** Standard functions whose address operands are taken as integer values. */
const ADDRESS_VALUE_FUNCTIONS: ReadonlySet<string> = new Set([
  "MAX",
  "MIN",
  "LIMIT",
  "SEL",
  "MUX",
  "SHL",
  "SHR",
  "ROL",
  "ROR",
  "AND",
  "OR",
  "XOR",
  "NOT",
  "ADD",
  "SUB",
  "MUL",
  "DIV",
  "MOD",
  "EQ",
  "NE",
  "GT",
  "GE",
  "LT",
  "LE",
]);

/** Standard functions with no overload for an ARRAY operand. */
const ARRAY_REFUSING_FUNCTIONS: ReadonlySet<string> = new Set([
  "MAX",
  "MIN",
  "LIMIT",
  "ADD",
  "SUB",
  "MUL",
  "DIV",
  "MOD",
  "EXPT",
  "ABS",
  "NEG",
  "SHL",
  "SHR",
  "ROL",
  "ROR",
  "AND",
  "OR",
  "XOR",
  "NOT",
  "SQRT",
  "LN",
  "LOG",
  "EXP",
  "SIN",
  "COS",
  "TAN",
  "ASIN",
  "ACOS",
  "ATAN",
]);

/** Binary operators with no ARRAY operand (comparisons: refuseComparedInstance). */
const ARRAY_REFUSING_OPERATORS: ReadonlySet<string> = new Set([
  "+",
  "-",
  "*",
  "/",
  "MOD",
  "**",
  "AND",
  "OR",
  "XOR",
]);

const COMPARISON_OPS: ReadonlySet<string> = new Set([
  "=",
  "<>",
  "<",
  ">",
  "<=",
  ">=",
]);

/** The error for an arithmetic or logic operator given an enumeration. */
function enumOperatorMessage(operator: string, enumType: IECType): string {
  return `Operator '${operator}' cannot be applied to the enumeration ${typeNameUtil(enumType)}; convert it first, for example with TO_INT`;
}

// =============================================================================
// Strict mode helpers
// =============================================================================

/** A bare `THIS`: no member, subscript or dereference. */
function isBareThis(e: Expression): e is VariableExpression {
  return (
    e.kind === "VariableExpression" &&
    e.name.toUpperCase() === "THIS" &&
    e.fieldAccess.length === 0 &&
    e.subscripts.length === 0 &&
    !e.isDereference &&
    (e.accessChain?.length ?? 0) === 0
  );
}

/** Functions no C++ overload takes a pointer-like operand for (SEL/MUX have their own check). */
/** The comparison functions and their operators: with a pointer or address operand, a call is built as the operator. */
const COMPARISON_FUNCTION_OPERATORS: Readonly<Record<string, BinaryOperator>> =
  {
    EQ: "=",
    NE: "<>",
    GT: ">",
    GE: ">=",
    LT: "<",
    LE: "<=",
  };
const POINTER_OPERAND_FUNCTIONS: ReadonlySet<string> = new Set([
  "SHL",
  "SHR",
  "ROL",
  "ROR",
  "AND",
  "OR",
  "XOR",
  "NOT",
  "MAX",
  "MIN",
  "LIMIT",
  "EQ",
  "NE",
  "GT",
  "GE",
  "LT",
  "LE",
  "ADD",
  "SUB",
  "MUL",
  "DIV",
  "MOD",
  "EXPT",
  "ABS",
  "NEG",
]);

/** Comparison and selection functions whose untyped operands take a wider operand's width. */
const FUNCTION_COMPARISON_FUNCTIONS: ReadonlySet<string> = new Set([
  "EQ",
  "NE",
  "GT",
  "GE",
  "LT",
  "LE",
  "MAX",
  "MIN",
  "LIMIT",
  "SEL",
  "MUX",
]);

/** Shift and rotate functions, which no C++ constant expression can use. */
const SHIFT_ROTATE_FUNCTIONS: ReadonlySet<string> = new Set([
  "SHL",
  "SHR",
  "ROL",
  "ROR",
]);

/** `POINTER TO POINTER TO INT` from a reference chain and its innermost type. */
function referenceChainText(chain: readonly string[], base: string): string {
  const prefix = chain
    .map((kind) =>
      kind === "pointer_to"
        ? "POINTER TO"
        : kind === "ref_to"
          ? "REF_TO"
          : "REFERENCE TO",
    )
    .join(" ");
  return `${prefix} ${base}`.trim();
}

/** Arithmetic functions whose all-BOOL form has no C++ overload. */
const BOOL_ARITHMETIC_FUNCTIONS: ReadonlySet<string> = new Set([
  "ADD",
  "SUB",
  "MUL",
  "DIV",
  "MOD",
]);

const STRICT_ARITHMETIC_OPS: ReadonlySet<string> = new Set([
  "+",
  "-",
  "*",
  "/",
  "MOD",
]);
/** Operators of an untyped constant expression that adapts to its target under --strict (`2 ** 3` as `1 + 1`). */
const STRICT_CONSTANT_OPS: ReadonlySet<string> = new Set([
  ...STRICT_ARITHMETIC_OPS,
  "**",
]);
/** The target validateAssignment reports an input argument against (it names no variable). */
const ARGUMENT_TARGET: VariableExpression = {
  kind: "VariableExpression",
  sourceSpan: { file: "", startLine: 0, startCol: 0, endLine: 0, endCol: 0 },
  name: "",
  fieldAccess: [],
  subscripts: [],
  isDereference: false,
};

const STRICT_BIT_STRINGS: ReadonlySet<string> = new Set([
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
]);

type StrictKind = "int" | "real" | "bool" | "bit";
/** The literal kind of an untyped constant expression. */
type StrictConstKind = "INT" | "REAL" | "BOOL";
/** Generic constraints: a parameter or result of this kind takes its type from the call. */
const STRICT_GENERIC: ReadonlySet<string> = new Set([
  "ANY",
  "ANY_NUM",
  "ANY_INT",
  "ANY_REAL",
  "ANY_BIT",
  "ANY_ELEMENTARY",
]);

/** Strict classification of an elementary type; undefined for all other types. */
function strictKind(name: string): StrictKind | undefined {
  const n = name.toUpperCase();
  if (n === "BOOL") return "bool";
  if (n === "REAL" || n === "LREAL") return "real";
  if (/^U?(SINT|INT|DINT|LINT)$/.test(n)) return "int";
  if (STRICT_BIT_STRINGS.has(n)) return "bit";
  return undefined;
}

/** `to` is the Ed. 3 long form of `from` (TIME into LTIME and the like). */
function isLongFormOf(to: string, from: string): boolean {
  const f = canonicalElementaryName(from);
  const t = canonicalElementaryName(to);
  return (
    (f === "TIME" && t === "LTIME") ||
    (f === "DATE" && t === "LDATE") ||
    (f === "DT" && t === "LDT") ||
    (f === "TOD" && t === "LTOD")
  );
}

function strictConversionMessage(from: string, to: string): string {
  return `Implicit conversion from ${from} to ${to} is not allowed; use ${conversionFunctionFor(from, to)}`;
}

/**
 * Whether converting `from` to `to` is implicit (Ed. 3 Figures 11 and 12):
 * integer to a wider integer (unsigned to a wider signed too, never signed to
 * unsigned), SINT/INT/USINT/UINT to REAL, any integer up to 32 bits to LREAL,
 * REAL to LREAL, and BOOL or a bit string to a wider bit string.
 */
function strictIsExactWidening(from: string, to: string): boolean {
  const fromKind = strictKind(from);
  const toKind = strictKind(to);
  const fromBits = ELEMENTARY_TYPES[from]?.sizeBits;
  const toBits = ELEMENTARY_TYPES[to]?.sizeBits;
  if (fromKind === undefined || toKind === undefined) return false;
  if (fromBits === undefined || toBits === undefined) return false;
  const fromUnsigned = from.startsWith("U");
  const toUnsigned = to.startsWith("U");
  if (fromKind === "int" && toKind === "int") {
    if (!fromUnsigned && toUnsigned) return false;
    return toBits > fromBits;
  }
  if (fromKind === "int" && toKind === "real") {
    return fromBits <= (to === "REAL" ? 16 : 32);
  }
  if (fromKind === "real" && toKind === "real") {
    return from === "REAL" && to === "LREAL";
  }
  if ((fromKind === "bit" || fromKind === "bool") && toKind === "bit") {
    return toBits > fromBits;
  }
  return false;
}

/** How a function block member may be reached from outside the block. */
type MemberKind = "internal" | "external" | "input" | "output" | "inout";

/** The member kind each declaring block gives its variables. */
const MEMBER_KIND: Partial<Record<VarBlock["blockType"], MemberKind>> = {
  VAR: "internal",
  VAR_TEMP: "internal",
  VAR_EXTERNAL: "external",
  VAR_INPUT: "input",
  VAR_OUTPUT: "output",
  VAR_IN_OUT: "inout",
};

/** Argument kinds that are values, never a variable a REFERENCE TO input could refer to. */
const REFERENCE_VALUE_KINDS: ReadonlySet<string> = new Set([
  "RefExpression",
  "LiteralExpression",
  "ArrayLiteralExpression",
  "BinaryExpression",
  "UnaryExpression",
  "NewExpression",
]);

/** Bits of the unsigned integers and bit strings MIN, MAX and LIMIT compare. */
const UNSIGNED_BITS: Readonly<Record<string, number>> = {
  USINT: 8,
  UINT: 16,
  UDINT: 32,
  ULINT: 64,
  BYTE: 8,
  WORD: 16,
  DWORD: 32,
  LWORD: 64,
};
const BIT_STRING_NAMES = new Set(["BYTE", "WORD", "DWORD", "LWORD"]);
/** Bits of the signed integers. */
const SIGNED_BITS: Readonly<Record<string, number>> = {
  SINT: 8,
  INT: 16,
  DINT: 32,
  LINT: 64,
};

export class TypeChecker {
  private errors: CompileError[] = [];
  private warnings: CompileError[] = [];
  /** The struct_compare refusals added to `errors`, which gate no later pass. */
  private refusals = new Set<CompileError>();
  private ast: CompilationUnit | undefined;
  /** Spells a name as the source writes it (the AST holds it upper-cased); set by the analyzer. */
  nameLocator: NameLocator | undefined;

  constructor(
    private symbolTables: SymbolTables,
    private stdRegistry?: StdFunctionRegistry,
    private strict = false,
    /** Language features enabled by the dialect. */
    readonly features: ReadonlySet<string> = DEFAULT_FEATURES,
    /** The refusal text for `construct` when `feature` is off (adds the profiles hint). */
    private readonly featureMessage: (
      feature: FeatureId,
      construct: string,
    ) => string = (feature, construct) =>
      `${construct} needs the feature ${feature}`,
    /** The IEC profile is selected: in-out binding forms that compile elsewhere are errors. */
    private readonly inOutErrors = false,
  ) {}

  /** Checking a TEST, SETUP or TEARDOWN body: the project's blocks' internals are open to it. */
  private testBody = false;

  /**
   * The output bindings of the calls in TEST, SETUP and TEARDOWN bodies (see
   * checkOutputBindings), which are not otherwise type-checked.
   */
  checkTestOutputBindings(
    roots: readonly ASTNode[],
    scope: Scope,
    ast: CompilationUnit | undefined,
  ): { errors: CompileError[]; warnings: CompileError[] } {
    this.testBody = true;
    this.errors = [];
    this.warnings = [];
    this.ast = ast;
    for (const root of roots) {
      walkAST(root, (node) => {
        if (node.kind === "FunctionCallExpression") {
          const call = node as FunctionCallExpression;
          // A built-in operator (XSIZEOF) is marked for codegen, as in a POU.
          this.vendorOperatorCallType(
            call,
            call.functionName.toUpperCase(),
            scope,
          );
          this.checkOutputBindings(call, scope);
        }
      });
    }
    return { errors: [...this.errors], warnings: [...this.warnings] };
  }

  /**
   * The member paths of TEST, SETUP and TEARDOWN bodies (`a.x`, `arr[1].x`,
   * `MAIN.fa.x`), which are not otherwise type-checked: an unknown member of
   * a block or STRUCT is refused, as is a library block's PRIVATE or
   * PROTECTED property. A path through a reference or pointer is left alone.
   */
  checkTestMemberPaths(
    roots: readonly ASTNode[],
    scope: Scope,
    ast: CompilationUnit | undefined,
  ): { errors: CompileError[]; warnings: CompileError[] } {
    this.testBody = true;
    this.errors = [];
    this.warnings = [];
    this.ast = ast;
    for (const root of roots) {
      walkAST(root, (node) => {
        if (node.kind === "VariableExpression") {
          this.checkTestMemberPath(node as VariableExpression, scope);
        }
      });
    }
    return { errors: [...this.errors], warnings: [...this.warnings] };
  }

  /** One test member path, step by step from its variable or `PROGRAM.member`. */
  private checkTestMemberPath(expr: VariableExpression, scope: Scope): void {
    if (!this.ast || expr.typedLiteral || expr.enumType !== undefined) return;
    const steps =
      expr.accessChain ??
      (expr.subscripts.length > 0
        ? undefined
        : expr.fieldAccess.map((name) => ({ kind: "field" as const, name })));
    if (steps === undefined || steps.length === 0) return;
    const sym = scope.lookup(expr.name);
    let declared: TypeReference | undefined;
    let rest = steps;
    if (sym?.kind === "variable") {
      declared = sym.declaration?.type;
    } else if (sym?.kind === "program") {
      // `MAIN.x`: an unknown x or a VAR_EXTERNAL is the analyzer's to refuse
      const head = steps[0];
      if (head?.kind !== "field") return;
      const upper = head.name.toUpperCase();
      declared = sym.declaration.varBlocks
        .filter((b) => b.blockType !== "VAR_EXTERNAL")
        .flatMap((b) => b.declarations)
        .find((d) => d.names.some((n) => n.toUpperCase() === upper))?.type;
      rest = steps.slice(1);
    } else {
      return;
    }
    if (declared === undefined || (declared.referenceKind ?? "none") !== "none")
      return;
    let type: string | undefined = declared.name;
    for (const step of rest) {
      if (type === undefined || step.kind === "dereference") return;
      if (step.kind === "subscript") {
        type = resolveArrayElementType(this.aliasBase(type), this.ast);
        continue;
      }
      const owner = this.aliasBase(type);
      // A PROGRAM type's members (`p.x` of `p : MAIN`) are the analyzer's
      if (this.symbolTables.globalScope.lookup(owner)?.kind === "program") {
        return;
      }
      if (
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(step.name) ||
        ELEMENTARY_TYPES[canonicalElementaryName(owner)] !== undefined
      ) {
        return;
      }
      this.refuseHiddenProperty(owner, step.name, expr, undefined);
      const field = resolveFieldDeclaration(owner, step.name, this.ast);
      if (
        field !== undefined &&
        (field.type.referenceKind ?? "none") !== "none"
      )
        return;
      const fieldType =
        this.resolveFieldTypeAnywhere(owner, step.name) ??
        this.numericPropertyType(owner, step.name);
      if (fieldType === undefined) {
        this.reportUnknownMember(owner, step.name, expr, scope);
        return;
      }
      type = fieldType;
    }
  }

  /**
   * The address stores of a test file's VAR blocks and statements (see
   * checkAddressStore): initial values, assignments and call arguments.
   */
  checkTestAddressStores(
    varBlocks: readonly VarBlock[],
    roots: readonly ASTNode[],
    scope: Scope,
    ast: CompilationUnit | undefined,
  ): { errors: CompileError[]; warnings: CompileError[] } {
    this.testBody = true;
    this.errors = [];
    this.warnings = [];
    this.ast = ast;
    this.misalignedReported.clear();
    // The initial values' types, as a POU's are checked
    this.checkVarBlocks(varBlocks as VarBlock[], scope);
    for (const block of varBlocks) {
      for (const decl of block.declarations) {
        if (decl.initialValue === undefined) continue;
        if ((decl.type.referenceKind ?? "none") !== "none") continue;
        this.refuseNarrowAddressNested(decl.type, decl.initialValue);
      }
    }
    for (const root of roots) {
      walkAST(root, (node) => {
        if (node.kind === "AssignmentStatement") {
          const stmt = node as AssignmentStatement;
          const target = this.resolveExprType(stmt.target, scope);
          this.refuseMisalignedPointerStore(
            this.storeTargetDeclaredType(stmt.target, scope),
            stmt.value,
            scope,
          );
          const chain =
            this.declaredReferenceShape(stmt.target, scope)?.chain ?? [];
          if (
            this.reachesThroughDereference(stmt.target) ||
            chain.length === 0 ||
            // A store through a REFERENCE TO lands in what it refers to
            (chain.length === 1 && chain[0] === "reference_to")
          ) {
            this.checkAddressStore(
              this.storeTargetTypeName(stmt.target, target, scope),
              stmt.value,
              undefined,
              scope,
            );
          }
        } else if (node.kind === "FunctionCallExpression") {
          const call = node as FunctionCallExpression;
          this.refuseNarrowAddressArguments(call, scope);
          this.checkTestCallArguments(call, scope);
        }
      });
    }
    return { errors: [...this.errors], warnings: [...this.warnings] };
  }

  /**
   * A call in a test file, whose statements are not otherwise type-checked:
   * an FB instance's or FUNCTION's argument names, and each input argument of an FB or
   * FUNCTION of the sources checked as `input := value`, as in a POU.
   */
  private checkTestCallArguments(
    call: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (call.instance !== undefined || call.functionName.includes(".")) return;
    const sym = scope.lookup(call.functionName);
    const declared =
      sym?.kind === "variable"
        ? (sym.declaration as VarDeclaration | undefined)?.type
        : undefined;
    const inputs =
      declared !== undefined
        ? declared.referenceKind === "none" &&
          declared.arrayDimensions === undefined
          ? this.fbInputsOf(declared.name)
          : undefined
        : this.findUserFunction(call.functionName) !== undefined
          ? this.callInputs(call, scope)
          : undefined;
    // A FUNCTION's named arguments name its parameters, as in a POU: one of
    // the sources' AST, or a library's (without the AST no parameter is listed)
    if (
      declared === undefined &&
      (this.findUserFunction(call.functionName) !== undefined ||
        this.symbolTables.lookupFunction(call.functionName)?.libraryName !==
          undefined)
    ) {
      this.checkFunctionCallArgumentNames(call, scope);
    }
    if (inputs === undefined) return;
    if (declared !== undefined) this.checkFbInstanceCallNames(call, scope);
    // A test variable's type, where the expression typing gives none: its
    // declared elementary type, for this check only
    const typed: Expression[] = [];
    for (const arg of stripEnEno(call.arguments)) {
      if (arg.isOutput) continue;
      this.resolveExprType(arg.value, scope);
      if (arg.value.resolvedType !== undefined) continue;
      const v = arg.value;
      const sym =
        v.kind === "VariableExpression" &&
        v.fieldAccess.length === 0 &&
        v.subscripts.length === 0 &&
        !v.isDereference
          ? scope.lookup(v.name)
          : undefined;
      const declaredType =
        sym?.kind === "variable" || sym?.kind === "constant"
          ? (sym.declaration as VarDeclaration | undefined)?.type
          : undefined;
      const type =
        declaredType !== undefined &&
        (declaredType.referenceKind ?? "none") === "none" &&
        declaredType.arrayDimensions === undefined
          ? ELEMENTARY_TYPES[
              canonicalElementaryName(this.aliasBase(declaredType.name))
            ]
          : undefined;
      if (type !== undefined) {
        arg.value.resolvedType = type;
        typed.push(arg.value);
      }
    }
    try {
      this.checkStrictArguments(inputs, call.arguments, scope);
    } finally {
      for (const value of typed) delete value.resolvedType;
    }
  }

  /**
   * LOWER_BOUND / UPPER_BOUND calls in a test file's statements, which no
   * typing reaches: checked as an untyped call (see checkBoundCall). Initial
   * values are typed, and their calls checked, by checkTestAddressStores.
   */
  checkTestBoundCalls(
    roots: readonly ASTNode[],
    scope: Scope,
    ast: CompilationUnit | undefined,
  ): { errors: CompileError[]; warnings: CompileError[] } {
    this.testBody = true;
    this.errors = [];
    this.warnings = [];
    this.ast = ast;
    for (const root of roots) {
      walkAST(root, (node) => {
        if (node.kind !== "FunctionCallExpression") return;
        this.checkBoundCall(node as FunctionCallExpression, scope, true);
      });
    }
    return { errors: [...this.errors], warnings: [...this.warnings] };
  }

  /**
   * In a test file's statements, which are not otherwise type-checked, as in
   * a POU: MOD of a REAL or LREAL operand (operator or standard function),
   * `__DELETE` of what is no POINTER TO and `__NEW` stored into a REF_TO.
   * Operand types come from declarations and literals; nothing is inferred.
   */
  checkTestStatementOperands(
    roots: readonly ASTNode[],
    scope: Scope,
    ast: CompilationUnit | undefined,
    /** iec-3 or --strict: an ADVANCE_TIME operand that builds is refused too. */
    strictOperands = false,
  ): { errors: CompileError[]; warnings: CompileError[] } {
    this.testBody = true;
    this.errors = [];
    this.warnings = [];
    this.ast = ast;
    for (const root of roots) {
      walkAST(root, (node) => {
        // An assertion of integers compares the exact integer powers
        if (node.kind === "AssertCall") {
          const assert = node as AssertCall;
          if (
            assert.assertType !== "ASSERT_NEAR" &&
            assert.args.every(
              (a) => this.testIntegerType(a, scope) !== undefined,
            )
          ) {
            for (const arg of assert.args) {
              this.markTestIntegerPowers(undefined, arg, scope);
            }
          }
        }
        if (node.kind === "FunctionCallExpression") {
          this.refuseRealModCall(node as FunctionCallExpression, scope);
        } else if (
          node.kind === "BinaryExpression" &&
          (node as BinaryExpression).operator === "MOD"
        ) {
          this.refuseRealMod(
            node as BinaryExpression,
            undefined,
            undefined,
            scope,
          );
        } else if (node.kind === "AdvanceTimeStatement") {
          this.refuseAdvanceTimeOperand(
            (node as AdvanceTimeStatement).duration,
            scope,
            strictOperands,
          );
        } else if (node.kind === "DeleteStatement") {
          this.refuseDeleteOperand((node as DeleteStatement).pointer, scope);
        } else if (node.kind === "AssignmentStatement") {
          const { target, value } = node as AssignmentStatement;
          this.markTestIntegerPowers(target, value, scope);
          if (unparenthesized(value).kind !== "NewExpression") return;
          const shape = this.declaredReferenceShape(target, scope);
          if (shape) this.validateReferenceValue(shape, value, scope);
        }
      });
    }
    const found = { errors: this.errors, warnings: this.warnings };
    this.errors = [];
    this.warnings = [];
    return found;
  }

  /**
   * ADVANCE_TIME takes a TIME, an LTIME or a number of nanoseconds (an integer
   * or bit string). A BOOL, REAL, LREAL, LDATE, LTOD or LDT builds (as a count
   * of ns): a warning, an error under iec-3 and --strict (`loose`); any other
   * typed value fails in C++ and is an error.
   */
  private refuseAdvanceTimeOperand(
    duration: Expression,
    scope: Scope,
    loose: boolean,
  ): void {
    const before = this.errors.length;
    // A test variable reads its declared type
    const type =
      this.resolveExprType(duration, scope) ??
      this.accessedElementaryType(duration, scope) ??
      this.declaredEnumType(duration, scope);
    // Only this check's refusal: the operand's other rules are checked elsewhere.
    this.errors.length = before;
    if (type === undefined) return;
    if (type.typeKind === "elementary") {
      if (isGenericGroupType(type)) return;
      const name = canonicalElementaryName(
        this.aliasBase((type as ElementaryType).name),
      );
      if (
        name === "TIME" ||
        name === "LTIME" ||
        (name !== "REAL" &&
          name !== "LREAL" &&
          (this.isIntegerType(type) || TABLE35_NUMBERS.has(name)))
      ) {
        return;
      }
      const message = `ADVANCE_TIME takes a TIME, an LTIME or a number of nanoseconds (an integer), not ${typeNameUtil(type)}`;
      const { startLine, startCol, file } = duration.sourceSpan;
      if (
        ["BOOL", "REAL", "LREAL", "LDATE", "LTOD", "LDT"].includes(name) &&
        !loose
      ) {
        this.addWarning(message, startLine, startCol, file);
        return;
      }
      this.addError(message, startLine, startCol, file);
      return;
    }
    this.addError(
      `ADVANCE_TIME takes a TIME, an LTIME or a number of nanoseconds (an integer), not ${typeNameUtil(type)}`,
      duration.sourceSpan.startLine,
      duration.sourceSpan.startCol,
      duration.sourceSpan.file,
    );
  }

  /**
   * An integer `**` in a test body (stored in an integer, or in an assertion)
   * is the exact integer power, as in a POU (markIntegerPowers). Test
   * variables have no resolved type: operands are typed from declarations.
   */
  private markTestIntegerPowers(
    target: Expression | undefined,
    value: Expression,
    scope: Scope,
  ): void {
    const intType = (e: Expression): string | undefined =>
      this.testIntegerType(e, scope);
    let targetName: string | undefined;
    if (target !== undefined) {
      const t = this.accessedElementaryType(target, scope);
      if (
        t === undefined ||
        !(this.isIntegerType(t) || this.isBitStringTarget(t))
      ) {
        return;
      }
      targetName = this.aliasBase(typeNameUtil(t)).toUpperCase();
    }
    walkAST(value, (n) => {
      if (n.kind !== "BinaryExpression") return;
      const e = n as BinaryExpression;
      if (e.operator !== "**") return;
      const own = intType(e.left);
      if (own === undefined || intType(e.right) === undefined) return;
      e.integerPower = this.powerComputeType(targetName ?? own, own);
    });
  }

  /** The integer type of a test-body expression, its variables typed from declarations. */
  private testIntegerType(e0: Expression, scope: Scope): string | undefined {
    const bits = (n: string): number => ELEMENTARY_TYPES[n]?.sizeBits ?? 32;
    const intType = (e: Expression): string | undefined => {
      switch (e.kind) {
        case "LiteralExpression":
          if (e.literalType !== "INT") return undefined;
          return (e.typePrefix ?? "") !== ""
            ? this.aliasBase(e.typePrefix!).toUpperCase()
            : "DINT";
        case "ParenthesizedExpression":
          return intType(e.expression);
        case "UnaryExpression":
          return e.operator === "NOT" ? undefined : intType(e.operand);
        case "VariableExpression": {
          const t = e.resolvedType ?? this.accessedElementaryType(e, scope);
          return t !== undefined && this.isIntegerType(t)
            ? this.aliasBase(typeNameUtil(t)).toUpperCase()
            : undefined;
        }
        case "BinaryExpression": {
          if (!["+", "-", "*", "/", "MOD", "**"].includes(e.operator)) {
            return undefined;
          }
          const l = intType(e.left);
          const r = intType(e.right);
          if (l === undefined || r === undefined) return undefined;
          return e.operator === "**" || bits(l) >= bits(r) ? l : r;
        }
        default:
          return undefined;
      }
    };
    return intType(e0);
  }

  /** The enumeration a plain variable is declared of (a test variable has no resolved type). */
  private declaredEnumType(
    expr: Expression,
    scope: Scope,
  ): IECType | undefined {
    if (
      expr.kind !== "VariableExpression" ||
      expr.fieldAccess.length > 0 ||
      expr.subscripts.length > 0 ||
      expr.isDereference
    ) {
      return undefined;
    }
    const sym = scope.lookup(expr.name);
    if (sym?.kind !== "variable" && sym?.kind !== "constant") return undefined;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared || (declared.type.referenceKind ?? "none") !== "none") {
      return undefined;
    }
    const t = this.symbolTables.lookupType(declared.type.name)?.resolvedType;
    return t?.typeKind === "enum" ? t : undefined;
  }

  /**
   * `=` and `<>` of two STRUCTs in TEST, SETUP and TEARDOWN bodies, which are
   * not otherwise type-checked: refused where struct_compare is off.
   */
  checkTestStructComparisons(
    roots: readonly ASTNode[],
    scope: Scope,
    ast: CompilationUnit | undefined,
  ): CompileError[] {
    this.testBody = true;
    if (this.features.has("struct_compare")) return [];
    this.errors = [];
    this.warnings = [];
    this.ast = ast;
    const refusals: CompileError[] = [];
    for (const root of roots) {
      walkAST(root, (node) => {
        if (node.kind !== "BinaryExpression") return;
        const expr = node as BinaryExpression;
        if (expr.operator !== "=" && expr.operator !== "<>") return;
        const left = this.resolveExprType(expr.left, scope);
        const right = this.resolveExprType(expr.right, scope);
        const before = this.errors.length;
        this.requireStructCompare(expr, left, right, scope);
        refusals.push(...this.errors.slice(before));
      });
    }
    // Only the refusals: the test body's other rules are checked elsewhere.
    this.errors = [];
    this.warnings = [];
    return refusals;
  }

  /**
   * Check types for a complete compilation unit.
   * Walks all POUs, resolves expression types, and validates type rules.
   */
  check(ast: CompilationUnit): {
    errors: CompileError[];
    warnings: CompileError[];
    /** How many of `errors` are struct_compare refusals, which gate no later pass. */
    refusals: number;
  } {
    this.errors = [];
    this.warnings = [];
    this.negativeRotates = [];
    this.refusals.clear();
    this.strictReported.clear();
    this.addressStoresReported.clear();
    this.misalignedReported.clear();
    this.ast = ast;
    this.writeTargets = new Set();
    this.referenceSources = new Set();
    walkAST(ast, (node) => {
      if (node.kind === "AssignmentStatement") {
        this.writeTargets.add((node as AssignmentStatement).target);
      } else if (node.kind === "RefAssignStatement") {
        this.writeTargets.add((node as RefAssignStatement).target);
        this.referenceSources.add((node as RefAssignStatement).source);
      } else if (node.kind === "RefExpression") {
        this.referenceSources.add((node as RefExpression).operand);
      } else if (node.kind === "Argument" && (node as Argument).isOutput) {
        this.writeTargets.add((node as Argument).value);
      }
    });
    this.warnEnumNameClashes(ast);
    this.checkAllInitializerElements(ast);

    this.checkGlobalInitialCycles(ast);
    this.refuseNarrowAddressInGlobals(ast);
    this.refuseGlobalReferenceToValues(ast);
    this.checkStructReferenceDefaults(ast);
    this.checkStructDefaultOverflow(ast);
    this.markGlobalVendorOperators(ast);
    this.warnReferenceOutputs(ast);

    // Init arguments of global FB instances (feature fb_init)
    if (this.features.has("fb_init")) {
      this.checkVarBlocks(
        ast.globalVarBlocks.map((b) => ({
          ...b,
          declarations: b.declarations.filter((d) => d.fbInitArguments),
        })),
        this.symbolTables.globalScope,
      );
    }

    // Walk all programs
    for (const prog of ast.programs) {
      const scope = this.symbolTables.getProgramScope(prog.name);
      if (scope) {
        this.currentProgram = prog;
        this.checkVarBlocks(prog.varBlocks, scope);
        this.checkStatements(prog.body, scope);
        for (const method of prog.methods) {
          const methodScope = this.symbolTables.getMethodScope(
            prog.name,
            method.name,
          );
          this.checkVarBlocks(method.varBlocks, methodScope ?? scope);
          this.checkAddressInitialOrder(method.varBlocks);
          if (method.returnType) {
            this.currentReturn = {
              name: method.name,
              type: method.returnType,
            };
          }
          this.checkStatements(method.body, methodScope ?? scope);
          this.refuseInputViewStores(method.varBlocks, method.body);
          this.currentReturn = undefined;
        }
        this.currentProgram = undefined;
      }
    }

    // Walk all functions
    for (const func of ast.functions) {
      const scope = this.symbolTables.getFunctionScope(func.name);
      if (scope) {
        this.checkVarBlocks(func.varBlocks, scope);
        this.checkAddressInitialOrder(func.varBlocks);
        this.currentReturn = { name: func.name, type: func.returnType };
        this.checkStatements(func.body, scope);
        this.refuseInputViewStores(func.varBlocks, func.body);
        this.currentReturn = undefined;
      }
    }

    // Walk all function blocks
    for (const fb of ast.functionBlocks) {
      const scope = this.symbolTables.getFBScope(fb.name);
      this.currentFBName = fb.name;
      if (scope) {
        // FB body
        this.checkVarBlocks(
          fb.varBlocks,
          scope,
          this.features.has("fb_init")
            ? fbInitArgumentScope(
                this.symbolTables,
                this.libraryFbInitPlan().chainFbs,
                fb,
                scope,
              )
            : scope,
        );
        this.checkStatements(fb.body, scope);

        // Method bodies (use method scope for local variable resolution)
        for (const method of fb.methods) {
          const methodScope = this.symbolTables.getMethodScope(
            fb.name,
            method.name,
          );
          this.checkVarBlocks(method.varBlocks, methodScope ?? scope);
          this.checkAddressInitialOrder(method.varBlocks);
          if (method.returnType) {
            this.currentReturn = {
              name: method.name,
              type: method.returnType,
            };
          }
          this.checkStatements(method.body, methodScope ?? scope);
          this.refuseInputViewStores(method.varBlocks, method.body);
          this.currentReturn = undefined;
        }

        // Property getter/setter bodies
        for (const prop of fb.properties) {
          this.currentPropertyName = prop.name.toUpperCase();
          this.currentPropertyType = prop.type;
          if (prop.getter) this.checkStatements(prop.getter, scope);
          if (prop.setter) this.checkStatements(prop.setter, scope);
          this.currentPropertyName = undefined;
        }
      }
      this.currentFBName = undefined;
    }

    // A clashing CASE label no CASE above settled: the variable, as elsewhere
    for (const hit of this.caseLabelClashes.values()) {
      this.reportEnumNameClash(hit, "variable");
    }
    this.caseLabelClashes.clear();
    this.checkInitialValueOperators(ast);
    this.reportEnumGlobalNames(ast);
    this.reportNegativeRotates();

    return {
      errors: this.errors,
      warnings: this.warnings,
      // Only refusals still in `errors`: a silent typing pass may drop some
      refusals: this.errors.filter((e) => this.refusals.has(e)).length,
    };
  }

  /**
   * Operators in an initial value the checks above do not type (a STRUCT
   * field default, an array or structure initializer, a global's initial
   * value) are refused as in a body: a mixed STRING/WSTRING comparison, a
   * negated TIME constant, MOD of a REAL or LREAL and the date and time
   * operators of Table 35. Operand types come from
   * literals, declared variables and types already resolved; nothing is
   * inferred anew.
   */
  private checkInitialValueOperators(ast: CompilationUnit): void {
    const global = this.symbolTables.globalScope;
    const visit = (value: Expression | undefined, scope: Scope): void => {
      if (value === undefined) return;
      walkAST(value, (node) => {
        if (node.kind === "UnaryExpression") {
          this.refuseNegatedTimeConstant(node as UnaryExpression, scope);
          return;
        }
        if (node.kind === "FunctionCallExpression") {
          this.checkInitialBoundCall(node as FunctionCallExpression, scope);
          this.refuseRealModCall(node as FunctionCallExpression, scope);
          return;
        }
        if (node.kind !== "BinaryExpression") return;
        const expr = node as BinaryExpression;
        // An untyped INT literal is an INT here: nothing inferred it
        const operandType = (e: Expression): IECType | undefined => {
          let inner = e;
          while (inner.kind === "ParenthesizedExpression") {
            inner = inner.expression;
          }
          // An untyped constant composite (`-1`, `NOT FALSE`, `1 + 2`)
          const kind = this.untypedConstantKind(inner);
          return (
            this.knownOperandType(e, scope) ??
            (kind !== undefined ? ELEMENTARY_TYPES[kind] : undefined)
          );
        };
        // Table 35 in a STRUCT field default or an initializer element
        this.withLeafOperandTypes(expr, scope, () => {
          if (!this.refuseTemporalOperands(expr, scope)) {
            this.refuseTable35Operands(expr, scope);
          }
          if (["AND", "OR", "XOR"].includes(expr.operator)) {
            const l = operandType(expr.left);
            const r = operandType(expr.right);
            if (l !== undefined && r !== undefined) {
              this.refuseLogicalOperandKinds(expr, l, r);
            }
          }
        });
        this.markInitialMixedSignBitwise(expr, scope);
        if (expr.operator === "MOD") {
          this.refuseRealMod(expr, undefined, undefined, scope);
        }
        if (
          !["=", "<>", "<", ">", "<=", ">="].includes(expr.operator) ||
          this.refusedMixedComparisons.has(expr)
        ) {
          return;
        }
        const left = this.knownOperandType(expr.left, scope);
        const right = this.knownOperandType(expr.right, scope);
        if (left !== undefined && right !== undefined) {
          this.refuseMixedStringComparison(expr, left, right);
        }
      });
    };
    const blocks = (
      list: readonly VarBlock[],
      scope: Scope | undefined,
    ): void => {
      for (const block of list) {
        for (const decl of block.declarations) {
          visit(decl.initialValue, scope ?? global);
        }
      }
    };
    blocks(ast.globalVarBlocks, global);
    for (const c of ast.configurations) blocks(c.varBlocks, global);
    for (const prog of ast.programs) {
      const scope = this.symbolTables.getProgramScope(prog.name);
      blocks(prog.varBlocks, scope);
      for (const m of prog.methods) {
        blocks(
          m.varBlocks,
          this.symbolTables.getMethodScope(prog.name, m.name) ?? scope,
        );
      }
    }
    for (const func of ast.functions) {
      blocks(func.varBlocks, this.symbolTables.getFunctionScope(func.name));
    }
    for (const fb of ast.functionBlocks) {
      const scope = this.symbolTables.getFBScope(fb.name);
      blocks(fb.varBlocks, scope);
      for (const m of fb.methods) {
        blocks(
          m.varBlocks,
          this.symbolTables.getMethodScope(fb.name, m.name) ?? scope,
        );
      }
    }
    for (const type of ast.types) {
      visit(type.defaultValue, global);
      if (type.definition.kind !== "StructDefinition") continue;
      for (const field of type.definition.fields) {
        visit(field.initialValue, global);
      }
    }
  }

  /**
   * Run `check` with the literal and plain-variable operands of `expr` typed,
   * silently; types it set are removed again (initial values not typed here).
   */
  private withLeafOperandTypes(
    expr: BinaryExpression,
    scope: Scope,
    check: () => void,
  ): void {
    const typed: Expression[] = [];
    for (let operand of [expr.left, expr.right]) {
      while (operand.kind === "ParenthesizedExpression") {
        operand = operand.expression;
      }
      const leaf =
        operand.kind === "LiteralExpression" ||
        (operand.kind === "VariableExpression" &&
          operand.fieldAccess.length === 0 &&
          operand.subscripts.length === 0 &&
          !operand.isDereference);
      if (!leaf || operand.resolvedType !== undefined) continue;
      const errors = this.errors.length;
      const warnings = this.warnings.length;
      this.inferType(operand, scope);
      this.errors.length = errors;
      this.warnings.length = warnings;
      typed.push(operand);
    }
    check();
    for (const operand of typed) delete operand.resolvedType;
  }

  /**
   * AND/OR/XOR of a signed and an unsigned integer in an initial value the
   * checks above do not type: computed in the widened type, as in a body.
   */
  private markInitialMixedSignBitwise(
    expr: BinaryExpression,
    scope: Scope,
  ): void {
    if (
      !["AND", "OR", "XOR"].includes(expr.operator) ||
      expr.resolvedType !== undefined
    ) {
      return;
    }
    const left = this.initialIntegerType(expr.left, scope);
    const right = this.initialIntegerType(expr.right, scope);
    const widened =
      left !== undefined && right !== undefined
        ? this.mixedSignCommonType(left, right)
        : undefined;
    if (widened !== undefined) {
      expr.computeAs = (widened as ElementaryType).name.toUpperCase();
      return;
    }
    // A signed integer with a BYTE or WORD of its width: computed in that bit
    // string, as in a body (C++ would promote both to int and keep the sign)
    const l = this.initialIntegerType(expr.left, scope, true);
    const r = this.initialIntegerType(expr.right, scope, true);
    if (l === undefined || r === undefined) return;
    const name = (t: IECType): string =>
      this.aliasBase((t as ElementaryType).name).toUpperCase();
    const signed = (t: IECType): boolean =>
      ["SINT", "INT", "DINT", "LINT"].includes(name(t));
    const bits = (t: IECType): boolean => STRICT_BIT_STRINGS.has(name(t));
    const type = this.bitwiseResultType(l, r);
    if (
      type?.typeKind === "elementary" &&
      ["BYTE", "WORD"].includes(name(type)) &&
      ((signed(l) && bits(r)) || (bits(l) && signed(r)))
    ) {
      expr.computeAs = (type as ElementaryType).name.toUpperCase();
    }
  }

  /**
   * The integer type of an initial value operand known without inference: a
   * typed literal, a declared name, a resolved type, or AND/OR/XOR of those.
   */
  private initialIntegerType(
    expr: Expression,
    scope: Scope,
    /** Also a bit string (BYTE, WORD, DWORD, LWORD). */
    bitStrings = false,
  ): IECType | undefined {
    let type: IECType | undefined;
    switch (expr.kind) {
      case "ParenthesizedExpression":
        type = this.initialIntegerType(expr.expression, scope, bitStrings);
        break;
      case "LiteralExpression":
        type =
          expr.resolvedType ??
          (expr.typePrefix !== undefined
            ? ELEMENTARY_TYPES[expr.typePrefix.toUpperCase()]
            : undefined);
        break;
      case "UnaryExpression":
        type =
          expr.resolvedType ??
          this.initialIntegerType(expr.operand, scope, bitStrings);
        break;
      case "BinaryExpression": {
        if (expr.resolvedType !== undefined) {
          type = expr.resolvedType;
        } else if (["AND", "OR", "XOR"].includes(expr.operator)) {
          const l = this.initialIntegerType(expr.left, scope, bitStrings);
          const r = this.initialIntegerType(expr.right, scope, bitStrings);
          type =
            l !== undefined && r !== undefined
              ? this.bitwiseResultType(l, r)
              : undefined;
        }
        break;
      }
      default:
        type = this.knownOperandType(expr, scope);
    }
    return type !== undefined &&
      (this.isIntegerType(type) ||
        (bitStrings &&
          type.typeKind === "elementary" &&
          STRICT_BIT_STRINGS.has(
            this.aliasBase((type as ElementaryType).name),
          )))
      ? type
      : undefined;
  }

  /** An operand's type when known without inference: a literal, a declared name or a resolved type. */
  private knownOperandType(
    expr: Expression,
    scope: Scope,
  ): IECType | undefined {
    while (expr.kind === "ParenthesizedExpression") expr = expr.expression;
    if (expr.resolvedType !== undefined) return expr.resolvedType;
    if (expr.kind === "LiteralExpression") {
      return expr.literalType === "STRING" || expr.literalType === "WSTRING"
        ? ELEMENTARY_TYPES[expr.literalType]
        : undefined;
    }
    if (
      expr.kind === "VariableExpression" &&
      expr.fieldAccess.length === 0 &&
      expr.subscripts.length === 0 &&
      !expr.isDereference
    ) {
      const symbol = scope.lookup(expr.name);
      if (symbol?.kind === "variable" || symbol?.kind === "constant") {
        return symbol.type;
      }
    }
    return undefined;
  }

  // ===========================================================================
  // Expression Type Resolution (Sub-Phase B)
  // ===========================================================================

  /**
   * Resolve the type of an expression, setting resolvedType on the AST node.
   * Public so codegen can call it for standalone expressions.
   */
  resolveExprType(expr: Expression, scope: Scope): IECType | undefined {
    this.lastResolvedScope = scope;
    const type = this.inferType(expr, scope);
    if (type) {
      expr.resolvedType = type;
    }
    return type;
  }

  /**
   * Resolve a struct/FB/program field's declared type name, consulting the local
   * compilation unit first and then the dependency libraries' symbol entries.
   *
   * The members of an FB whose type is defined in an imported `.stlib` (e.g.
   * `rmp : _RMP_NEXT` where `_RMP_NEXT` lives in oscat-basic) are not in the local
   * AST, so the AST-only `resolveFieldType` returns undefined for `rmp.DN`. That
   * left the member access untyped, which only surfaced as a hard error when an
   * overloaded bitwise std-function (e.g. `NOT`/`OR` from the IEC functions library)
   * propagated the missing type as the generic `ANY_BIT` into a condition. Falling
   * back to the FB symbol's registered inputs/outputs/inouts/locals fixes the root
   * cause: `rmp.DN` now resolves to its real `BOOL` type.
   */
  /** The declared type of a member of a library FB (its library bases included). */
  private libraryMemberDeclaredType(
    typeName: string,
    fieldName: string,
  ): TypeReference | undefined {
    const fu = fieldName.toUpperCase();
    const seen = new Set<string>();
    let fb = this.symbolTables.lookupFunctionBlock(typeName);
    while (
      fb !== undefined &&
      fb.libraryName !== undefined &&
      !seen.has(fb.name.toUpperCase())
    ) {
      seen.add(fb.name.toUpperCase());
      for (const m of [
        ...fb.inputs,
        ...fb.outputs,
        ...fb.inouts,
        ...fb.locals,
      ]) {
        if (m.name.toUpperCase() === fu) {
          return m.declaration?.type as TypeReference | undefined;
        }
      }
      const base = fb.declaration.extends;
      fb =
        base === undefined
          ? undefined
          : this.symbolTables.lookupFunctionBlock(base);
    }
    return undefined;
  }

  private resolveFieldTypeAnywhere(
    typeName: string,
    fieldName: string,
  ): string | undefined {
    if (this.ast) {
      const local = resolveFieldType(typeName, fieldName, this.ast);
      if (local) return local;
    }
    // A library block's members and properties, then those of its bases
    // (also of the library block a block declared here extends).
    const fu = fieldName.toUpperCase();
    const seen = new Set<string>();
    let fb = this.symbolTables.lookupFunctionBlock(
      (this.ast && undeclaredFbAncestor(typeName, this.ast)) ?? typeName,
    );
    while (fb !== undefined && !seen.has(fb.name.toUpperCase())) {
      seen.add(fb.name.toUpperCase());
      for (const m of [
        ...fb.inputs,
        ...fb.outputs,
        ...fb.inouts,
        ...fb.locals,
        ...(fb.temps ?? []),
      ]) {
        if (m.name.toUpperCase() === fu) return m.declaration?.type?.name;
      }
      const prop = fb.declaration.properties.find(
        (p) => p.name.toUpperCase() === fu,
      );
      if (prop !== undefined && fb.libraryName !== undefined) {
        return prop.type.name;
      }
      const base =
        fb.libraryName !== undefined ? fb.declaration.extends : undefined;
      fb =
        base !== undefined
          ? this.symbolTables.lookupFunctionBlock(base)
          : undefined;
    }
    // Dependency struct types: their member types are carried on the registered
    // StructType (e.g. CONSTANTS_MATH.PI), so `MATH.PI` resolves to REAL.
    const ty = this.symbolTables.lookupType(typeName);
    if (ty?.resolvedType?.typeKind === "struct") {
      const fu = fieldName.toUpperCase();
      for (const [fname, ftype] of (ty.resolvedType as StructType).fields) {
        if (fname.toUpperCase() === fu) {
          return (ftype as { name?: string }).name;
        }
      }
    }
    return undefined;
  }

  /**
   * Report `a := b` where one side is a plain array and the other a plain
   * elementary or STRING variable or literal (no POINTER or reference
   * levels). Returns whether it reported.
   */
  private checkArrayScalarAssignment(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): boolean {
    const kind = (expr: Expression): "array" | "scalar" | undefined => {
      if (this.arrayCallResult(expr, scope) !== undefined) return "array";
      // The standard MOVE returns its argument
      if (
        expr.kind === "FunctionCallExpression" &&
        expr.instance === undefined &&
        expr.functionName.toUpperCase() === "MOVE" &&
        !this.findUserFunction("MOVE") &&
        !this.ownMethod("MOVE") &&
        this.isStandardMove(scope)
      ) {
        const args = stripEnEno(expr.arguments);
        return args.length === 1 && args[0]!.isOutput !== true
          ? kind(args[0]!.value)
          : undefined;
      }
      if (expr.kind === "LiteralExpression") {
        return expr.literalType === "INT" ||
          expr.literalType === "REAL" ||
          expr.literalType === "BOOL"
          ? "scalar"
          : undefined;
      }
      if (expr.kind !== "VariableExpression" || !this.ast) return undefined;
      const sym = scope.lookup(expr.name);
      if (sym?.kind !== "variable" && sym?.kind !== "constant") {
        return undefined;
      }
      const declared = (sym.declaration as VarDeclaration | undefined)?.type;
      if (!declared) return undefined;
      const type = this.hasMemberAccess(expr)
        ? resolveAccessType(declared, expr, this.accessLookup)
        : declared;
      if (
        !type ||
        type.referenceKind !== "none" ||
        type.referenceChain !== undefined
      ) {
        return undefined;
      }
      if (type.arrayDimensions !== undefined) return "array";
      const upper = this.aliasBase(type.name);
      if (/^__(INLINE_ARRAY_|VLA_)/.test(upper)) return "array";
      const def = this.ast.types.find(
        (t) => t.name.toUpperCase() === upper,
      )?.definition;
      if (def?.kind === "ArrayDefinition") return "array";
      return def === undefined &&
        upper !== "__XWORD" &&
        ELEMENTARY_TYPES[canonicalElementaryName(upper)] !== undefined
        ? "scalar"
        : undefined;
    };
    const t = kind(target);
    const v = kind(value);
    if (t === undefined || v === undefined || t === v) return false;
    const span = value.sourceSpan;
    this.addError(
      t === "array"
        ? "Cannot assign a single value to an array"
        : "Cannot assign an array to a single value",
      span.startLine,
      span.startCol,
      span.file,
    );
    return true;
  }

  /**
   * The function block declaring `member` of `typeName` (or of a base) as an
   * internal variable (VAR, VAR_TEMP) or a VAR_EXTERNAL; undefined for an
   * interface variable or a name that is no FB member.
   */
  private internalMemberOwner(
    typeName: string,
    member: string,
  ): { name: string; kind: MemberKind; access?: VarAccess } | undefined {
    const upper = member.toUpperCase();
    const seen = new Set<string>();
    let current: string | undefined = typeName.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const name: string = current;
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === name,
      );
      if (fb !== undefined) {
        for (const block of fb.varBlocks) {
          const declared = block.declarations.some((d) =>
            d.names.some((n) => n.toUpperCase() === upper),
          );
          if (!declared) continue;
          const kind = MEMBER_KIND[block.blockType];
          if (kind === undefined) return undefined;
          const access = block.access?.[0];
          return access !== undefined
            ? { name: fb.name, kind, access }
            : { name: fb.name, kind };
        }
        current = fb.extends?.toUpperCase();
        continue;
      }
      const lib = this.symbolTables.lookupFunctionBlock(name);
      if (lib?.libraryName === undefined) return undefined;
      const named = (v: { name: string }): boolean =>
        v.name.toUpperCase() === upper;
      if (lib.inputs.some(named)) return { name: lib.name, kind: "input" };
      if (lib.outputs.some(named)) return { name: lib.name, kind: "output" };
      if (lib.inouts.some(named)) return { name: lib.name, kind: "inout" };
      const local = lib.locals.find(named);
      if (local !== undefined) {
        return local.access !== undefined
          ? { name: lib.name, kind: "internal", access: local.access }
          : { name: lib.name, kind: "internal" };
      }
      if ((lib.temps ?? []).some(named)) {
        return { name: lib.name, kind: "internal" };
      }
      current = lib.declaration.extends?.toUpperCase();
    }
    return undefined;
  }

  /** The function block `name` and the blocks it EXTENDS, upper case. */
  private fbLineage(name: string): Set<string> {
    const out = new Set<string>();
    let current: string | undefined = name.toUpperCase();
    while (current !== undefined && !out.has(current)) {
      out.add(current);
      const upper: string = current;
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === upper,
      );
      current =
        fb !== undefined
          ? fb.extends?.toUpperCase()
          : this.symbolTables
              .lookupFunctionBlock(upper)
              ?.declaration.extends?.toUpperCase();
    }
    return out;
  }

  /**
   * Refuse `inst.P` where P is a PRIVATE property of another block, or a
   * PROTECTED one outside its block and the blocks derived from it, as for
   * methods (`context`: the current block). A library block's property
   * carries the visibility its archive records (PUBLIC when absent); a test
   * reaches every property of the project's own blocks, a library block's
   * PUBLIC ones only.
   */
  private refuseHiddenProperty(
    typeName: string,
    member: string,
    expr: { sourceSpan: SourceSpan },
    context: string | undefined,
  ): void {
    const upper = member.toUpperCase();
    const seen = new Set<string>();
    let current: string | undefined = typeName.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const name: string = current;
      const local = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === name,
      );
      const libFb =
        local === undefined
          ? this.symbolTables.lookupFunctionBlock(name)
          : undefined;
      const fb =
        local ??
        (libFb?.libraryName !== undefined ? libFb.declaration : undefined);
      if (fb === undefined) return;
      const library = local === undefined;
      const prop = fb.properties.find((p) => p.name.toUpperCase() === upper);
      if (prop !== undefined) {
        if (prop.visibility === "PUBLIC") return;
        if (this.testBody && !library) return;
        const owner = fb.name.toUpperCase();
        const inside =
          !this.testBody &&
          context !== undefined &&
          (prop.visibility === "PRIVATE"
            ? context.toUpperCase() === owner
            : this.fbLineage(context).has(owner));
        if (inside) return;
        const span = expr.sourceSpan;
        const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:property:${upper}`;
        if (this.unknownMemberReported.has(key)) return;
        this.unknownMemberReported.add(key);
        this.addError(
          this.testBody
            ? `Cannot access ${prop.visibility} property '${member}' of library FUNCTION_BLOCK '${fb.name}' from a test; a test reaches only the PUBLIC properties of a library block`
            : prop.visibility === "PRIVATE"
              ? `Cannot access PRIVATE property '${member}' of '${fb.name}' from outside '${fb.name}'.`
              : `Cannot access PROTECTED property '${member}' of '${fb.name}' from '${context ?? "PROGRAM"}'.`,
          span.startLine,
          span.startCol,
          span.file,
        );
        return;
      }
      current = fb.extends?.toUpperCase();
    }
  }

  /**
   * Refuse `inst.x` (or `x := ...` in an instance initializer) where x is an
   * internal variable or VAR_EXTERNAL of the instance's block, outside that
   * block and the blocks derived from it (`context`, the current block).
   */
  private refuseInternalMember(
    typeName: string,
    member: string,
    expr: { sourceSpan: SourceSpan },
    context: string | undefined = this.currentFBName,
    initializer = false,
    throughPointer = false,
  ): void {
    const upper = member.toUpperCase();
    if (upper === "EN" || upper === "ENO") return;
    const owner = this.internalMemberOwner(this.aliasBase(typeName), member);
    if (owner === undefined) {
      this.refuseHiddenProperty(
        this.aliasBase(typeName),
        member,
        expr,
        context,
      );
      return;
    }
    // An instance initializer writes; an access path writes when it is the target.
    const write = initializer || this.writeTargets.has(expr as Expression);
    if (
      (owner.kind === "input" && write) ||
      (owner.kind === "output" && !write)
    ) {
      return;
    }
    if (owner.access === "PUBLIC") return;
    const ownerUpper = owner.name.toUpperCase();
    // A test body reaches the internal storage of the project's own blocks, not a library's
    if (
      this.testBody &&
      owner.kind === "internal" &&
      this.ast?.functionBlocks.some(
        (f) => f.name.toUpperCase() === ownerUpper,
      ) === true
    ) {
      return;
    }
    const inside =
      context !== undefined &&
      (owner.access === "PRIVATE"
        ? context.toUpperCase() === ownerUpper
        : this.fbLineage(context).has(ownerUpper));
    if (inside) return;
    const span = expr.sourceSpan;
    const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:internal:${member.toUpperCase()}`;
    if (this.unknownMemberReported.has(key)) return;
    this.unknownMemberReported.add(key);
    const fb = `FUNCTION_BLOCK '${owner.name}'`;
    const message = {
      internal:
        owner.access === "PRIVATE"
          ? `'${member}' is a PRIVATE variable of ${fb}; only '${owner.name}' itself can access it`
          : `'${member}' is an internal variable of ${fb} and cannot be accessed from outside`,
      external: `'${member}' is a VAR_EXTERNAL of ${fb}, not a member it exposes, and cannot be accessed from outside`,
      input: `'${member}' is a VAR_INPUT of ${fb}; from outside it can be written, not read`,
      output: `'${member}' is a VAR_OUTPUT of ${fb}; from outside it can be read, not written`,
      inout: `'${member}' is a VAR_IN_OUT of ${fb}; from outside it is bound in the call, not accessed through the instance`,
    }[owner.kind];
    // Through a POINTER TO (`p^.x`) it compiled before: a warning by default
    if (throughPointer && !this.strict && !this.inOutErrors) {
      this.addWarning(
        `${message} (here through a pointer, which reaches it as it is)`,
        span.startLine,
        span.startCol,
        span.file,
      );
      return;
    }
    this.addError(message, span.startLine, span.startCol, span.file);
  }

  /** `name` is a function block of this unit or a library. */
  private knownFunctionBlockName(name: string): boolean {
    return (
      this.symbolTables.lookupFunctionBlock(name.toUpperCase()) !== undefined
    );
  }

  /**
   * A bare name in a derived block naming a base's PRIVATE property (a name
   * the block itself or the body's scope declares is no such property).
   */
  private refuseInheritedPrivateProperty(
    expr: VariableExpression,
    scope: Scope,
  ): void {
    if (
      this.currentFBName === undefined ||
      expr.fieldAccess.length > 0 ||
      (expr.accessChain?.length ?? 0) > 0
    ) {
      return;
    }
    const upper = expr.name.toUpperCase();
    const own = this.ast?.functionBlocks.find(
      (f) => f.name.toUpperCase() === this.currentFBName?.toUpperCase(),
    );
    if (own?.extends === undefined) return;
    if (own.properties.some((p) => p.name.toUpperCase() === upper)) return;
    const local = scope.lookup(expr.name);
    if (local !== undefined && local.kind !== "functionBlock") {
      const declaredHere = own.varBlocks.some((b) =>
        b.declarations.some((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        ),
      );
      if (declaredHere || scope.lookupLocal(expr.name) !== undefined) return;
    }
    this.refuseHiddenProperty(own.extends, expr.name, expr, this.currentFBName);
  }

  /** `THIS.x` / `SUPER.x` in a block: x may be a base's PRIVATE variable. */
  private refuseSelfMember(expr: VariableExpression): void {
    const self = expr.name.toUpperCase();
    if (
      (self !== "THIS" && self !== "SUPER") ||
      this.currentFBName === undefined
    ) {
      return;
    }
    const fb = this.ast?.functionBlocks.find(
      (f) => f.name.toUpperCase() === this.currentFBName?.toUpperCase(),
    );
    // Each step of `THIS.a.b[i].c`, from the own block or its base down.
    let type: string | undefined =
      self === "THIS" ? this.currentFBName : fb?.extends;
    const steps =
      expr.accessChain ??
      expr.fieldAccess.map((name) => ({ kind: "field" as const, name }));
    for (const step of steps) {
      if (type === undefined || step.kind === "dereference") return;
      if (step.kind === "subscript") {
        if (this.ast) {
          type = resolveArrayElementType(type, this.ast) ?? type;
        }
        continue;
      }
      this.refuseInternalMember(type, step.name, expr);
      type = this.resolveFieldTypeAnywhere(this.aliasBase(type), step.name);
    }
  }

  /** Assignment and REF= targets and `=>` output targets of the unit: the access paths that write. */
  private writeTargets = new Set<Expression>();

  /** The sources of the unit's `REF=` statements and the operands of its `REF()`. */
  private referenceSources = new Set<Expression>();

  /** Unknown-member reports already made, so an expression visited twice reports once. */
  private unknownMemberReported = new Set<string>();

  /**
   * Report `v.name` when `ownerName` is a type whose members are all known
   * here and none is `name`: an elementary or STRING value, a STRUCT whose
   * EXTENDS chain is declared here, or a function block whose EXTENDS chain is
   * declared here (methods, actions and properties count as members).
   */
  private reportUnknownMember(
    ownerName: string,
    name: string,
    expr: VariableExpression | CallResultAccessExpression,
    scope: Scope,
    /** On a call result: `name` is its last selector. */
    lastOfCallResult = false,
  ): void {
    if (!this.ast || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return;
    const memberUpper = name.toUpperCase();
    if (memberUpper === "EN" || memberUpper === "ENO") return;
    const upper = this.aliasBase(ownerName);
    if (this.resolveFieldTypeAnywhere(upper, name) !== undefined) return;
    let what: string | undefined;
    if (ELEMENTARY_TYPES[canonicalElementaryName(upper)] !== undefined) {
      // `w.C_BIT`: a bit selected by a named constant, not a member.
      const sym = scope.lookup(name);
      if (sym?.kind === "constant" || sym?.kind === "variable") {
        const last =
          expr.kind === "VariableExpression"
            ? expr.fieldAccess[expr.fieldAccess.length - 1]
            : lastOfCallResult
              ? name
              : undefined;
        if (
          getBitAccessWidth(canonicalElementaryName(upper)) !== undefined &&
          last?.toUpperCase() === memberUpper
        ) {
          expr.namedBitIndex = true;
        }
        return;
      }
      what = `A value of type '${upper}'`;
    } else if (this.isClosedStruct(upper)) {
      what = `STRUCT '${upper}'`;
    } else if (this.isClosedFunctionBlock(upper, memberUpper)) {
      what = `Function block '${upper}'`;
    }
    if (what === undefined) return;
    const span = expr.sourceSpan;
    const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${memberUpper}`;
    if (this.unknownMemberReported.has(key)) return;
    this.unknownMemberReported.add(key);
    this.addError(
      `${what} has no member '${name}'`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /**
   * Check every declaration's structure initializers. A type-level default
   * (`TYPE T : ST := (...)`) is not: g++ only sees it once a variable uses it.
   */
  private checkAllInitializerElements(ast: CompilationUnit): void {
    // A type's own default has its own check and message.
    this.typeDefaults = new Set(
      ast.types.flatMap((t) => (t.defaultValue ? [t.defaultValue] : [])),
    );
    this.scalarTypeDefaults = new Set(
      ast.types.flatMap((t) =>
        t.defaultValue !== undefined &&
        t.definition.kind === "TypeReference" &&
        t.definition.arrayDimensions === undefined
          ? [t.defaultValue]
          : [],
      ),
    );
    // Declarations of a function block, with the block as the context of
    // its initializers, then every other declaration.
    const seen = new Set<VarDeclaration>();
    // A STRUCT field's default is checked as an element (no scalar check sees it)
    const fieldDecls = new Set(
      ast.types.flatMap((t) =>
        t.definition.kind === "StructDefinition" ? t.definition.fields : [],
      ),
    );

    const visit = (root: ASTNode, context: string | undefined): void =>
      walkAST(root, (node) => {
        if (node.kind !== "VarDeclaration") return;
        const decl = node as VarDeclaration;
        if (seen.has(decl)) return;
        seen.add(decl);
        if (decl.initialValue) {
          this.checkInitializerElements(
            decl.type,
            decl.initialValue,
            context,
            fieldDecls.has(decl),
          );
          // An LTIME initial value of a TIME: converted, a warning by default
          decl.initialValue = this.ltimeElementIntoTime(
            decl.type,
            decl.initialValue,
          );
          this.typeInitializerNots(decl.type, decl.initialValue);
        }
      });
    // Each POU's declarations with its scope (its constants read there)
    const inScope = (scope: Scope | undefined, run: () => void): void => {
      this.initializerScope = scope;
      try {
        run();
      } finally {
        this.initializerScope = undefined;
      }
    };
    for (const fb of ast.functionBlocks) {
      inScope(this.symbolTables.getFBScope(fb.name), () => visit(fb, fb.name));
    }
    for (const p of ast.programs) {
      inScope(this.symbolTables.getProgramScope(p.name), () =>
        visit(p, undefined),
      );
    }
    for (const f of ast.functions) {
      inScope(this.symbolTables.getFunctionScope(f.name), () =>
        visit(f, undefined),
      );
    }
    visit(ast, undefined);
    for (const t of ast.types) {
      // `TYPE AU : UE := LK`: a value of the type itself
      if (t.defaultValue) {
        this.settleBareValue(
          t.defaultValue,
          t.name,
          this.symbolTables.globalScope,
        );
      }
      if (t.defaultValue && t.definition.kind === "TypeReference") {
        this.checkCharInitialValue(t.name, t.defaultValue);
        if (t.definition.arrayDimensions === undefined) {
          this.refuseElementOfOtherKind(t.name, t.defaultValue, true);
        }
      }
      if (t.defaultValue) {
        this.typeInitializerNots(
          { name: t.name, referenceKind: "none" },
          t.defaultValue,
        );
      }
    }
  }

  /**
   * Report an element a structure initializer names that its STRUCT or
   * function block does not have, at any depth: `(zz := 1)`, `[(zz := 1)]`,
   * `(p := (zz := 1))`. Only types whose whole EXTENDS chain is declared here.
   */
  private checkInitializerElements(
    type: AccessType | undefined,
    value: Expression,
    context?: string,
    /** `value` is an element of an array or structure initializer. */
    nested = false,
  ): void {
    if (
      !this.ast ||
      !type ||
      type.referenceKind !== "none" ||
      type.referenceChain !== undefined
    ) {
      return;
    }
    if (value.kind === "ArrayLiteralExpression") {
      const element: AccessType | undefined =
        type.arrayDimensions !== undefined
          ? type.elementTypeName !== undefined &&
            type.elementReferenceChain === undefined
            ? { name: type.elementTypeName, referenceKind: "none" }
            : undefined
          : resolveArrayElementAccessType(type.name, this.ast);
      value.elements.forEach((e, i) => {
        this.checkInitializerElements(element, e, context, true);
        value.elements[i] = this.ltimeElementIntoTime(element, e);
      });
      return;
    }
    if (
      value.kind !== "StructInitializerExpression" &&
      type.arrayDimensions === undefined
    ) {
      this.checkCharInitialValue(type.name, value);
      this.checkEnumInitialValue(type.name, value);
      // A scalar TYPE's own default copied in is checked (and converted) once, as that default
      if (nested && !this.scalarTypeDefaults.has(value)) {
        this.refuseElementOfOtherKind(type.name, value);
      }
      // An array or structure initializer's element: fit and real powers
      const elementType = this.resolveNamedType(type.name);
      this.warnConstantOverflow(elementType, value);
      if (nested) this.gradeInitializerElement(type.name, value);
      if (this.isRealTarget(elementType)) this.markRealPowers(value);
    }
    if (
      value.kind !== "StructInitializerExpression" ||
      type.arrayDimensions !== undefined
    ) {
      return;
    }
    const upper = this.aliasBase(type.name);
    for (const el of value.elements) {
      const field = resolveFieldDeclaration(upper, el.name, this.ast);
      this.refuseInternalMember(upper, el.name, el, context, true);
      if (field) {
        if (this.refuseReferenceToElement(upper, field, el)) continue;
        this.checkInitializerElements(field.type, el.value, context, true);
        el.value = this.ltimeElementIntoTime(field.type, el.value);
        continue;
      }
      // A library block's member (`t : TON := (PT := 5)`): checked as a field
      const libraryMember = this.libraryMemberDeclaredType(upper, el.name);
      if (libraryMember !== undefined) {
        this.checkInitializerElements(
          {
            ...libraryMember,
            referenceKind: libraryMember.referenceKind ?? "none",
          },
          el.value,
          context,
          true,
        );
        continue;
      }
      if (this.resolveFieldTypeAnywhere(upper, el.name) !== undefined) continue;
      const memberUpper = el.name.toUpperCase();
      let what: string | undefined;
      if (this.isClosedStruct(upper)) {
        what = `STRUCT '${upper}'`;
      } else if (
        memberUpper !== "EN" &&
        memberUpper !== "ENO" &&
        this.isClosedFunctionBlock(upper, memberUpper)
      ) {
        what = `Function block '${upper}'`;
      }
      if (what === undefined) continue;
      const span = el.sourceSpan;
      const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${memberUpper}`;
      if (this.unknownMemberReported.has(key)) continue;
      this.unknownMemberReported.add(key);
      this.addError(
        `${what} has no member '${el.name}'`,
        span.startLine,
        span.startCol,
        span.file,
      );
    }
  }

  /**
   * An array or structure initializer element of a number kind, graded as a
   * scalar initial value is: the implicit narrowing warning (`[DINT#5]` into
   * INT), the --strict conversion errors (`[2.7]` into INT) and, under iec-3
   * and --strict, a negative constant into UDINT or ULINT. The element's type
   * is read from a literal or a bare named value only (it is not retyped).
   */
  private gradeInitializerElement(targetName: string, value: Expression): void {
    const t = canonicalElementaryName(this.elementaryAliasName(targetName));
    if (ELEMENTARY_TYPES[t] === undefined) return;
    const strictOrIec = this.strict || this.inOutErrors;
    const constant = untypedIntegerConstant(value);
    if (
      strictOrIec &&
      constant !== undefined &&
      constant.value < 0n &&
      (t === "UDINT" || t === "ULINT")
    ) {
      const span = value.sourceSpan;
      this.addError(
        `Cannot assign INT to ${t}`,
        span.startLine,
        span.startCol,
        span.file,
      );
      return;
    }
    let bare = value;
    while (bare.kind === "ParenthesizedExpression") bare = bare.expression;
    let vName: string | undefined;
    const scope = this.initializerScope ?? this.symbolTables.globalScope;
    if (bare.kind === "LiteralExpression") {
      vName = bare.typePrefix ?? bare.literalType;
    } else if (this.isBareName(bare) && bare.enumType === undefined) {
      const named = scope.lookup(bare.name);
      if (
        (named?.kind === "variable" || named?.kind === "constant") &&
        named.type?.typeKind === "elementary"
      ) {
        vName = (named.type as ElementaryType).name;
      }
    }
    if (vName === undefined) return;
    const v = canonicalElementaryName(this.elementaryAliasName(vName));
    if (v === t || ELEMENTARY_TYPES[v] === undefined) return;
    const tKind = strictKind(t);
    const vKind = strictKind(v);
    if (tKind === undefined || vKind === undefined) return;
    if (this.strict) {
      const constKind = this.untypedConstantKind(value);
      if (constKind && TypeChecker.constantAdapts(constKind, tKind)) return;
      if (tKind === "bool" && this.isStrictBoolConstant(value)) return;
      if (strictIsExactWidening(v, t)) return;
      this.addStrictError(strictConversionMessage(v, t), value);
      return;
    }
    // An untyped literal adapts to any number or bit string, as in an assignment
    if (
      !isNarrowingConversion(t, v) ||
      this.wrapWarned.has(value) ||
      this.isUntypedNumericLiteral(value)
    ) {
      return;
    }
    const saved = this.lastResolvedScope;
    this.lastResolvedScope = scope;
    try {
      if (this.valueFitsNarrowTarget(value, t)) return;
    } finally {
      this.lastResolvedScope = saved;
    }
    this.addWarning(
      `Implicit narrowing conversion from ${v} to ${t}`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
  }

  /**
   * An array, STRUCT or FB initializer element, a STRUCT field's default or a
   * TYPE's default whose elementary type is of another kind than its target.
   * A STRING or WSTRING beside any other kind, and a date, time of day, date
   * and time or duration beside another of these, is refused in every mode,
   * as is a duration literal that does not fit an integer target. A number,
   * bit string or BOOL beside a duration or date kind, a CHAR into an integer
   * or bit string and a CHAR into a STRING become the conversion
   * (`LTIME_TO_DINT`, `CHAR_TO_STRING`): a warning by default, an error under
   * iec-3 and --strict, as the assignment is there. A number into a DATE is
   * rounded down to whole days (said so); a TYPE default keeps it unconverted.
   * A date and time kind's short form into its long one is converted silently,
   * the long form into the short one refused (LTIME into TIME has its own rule).
   */
  private refuseElementOfOtherKind(
    targetName: string,
    value: Expression,
    typeDefault = false,
  ): void {
    const shortName = (upper: string): string =>
      ({
        TIME_OF_DAY: "TOD",
        DATE_AND_TIME: "DT",
        LTIME_OF_DAY: "LTOD",
        LDATE_AND_TIME: "LDT",
      })[upper] ?? upper;
    const kindOf = (upper: string): string | undefined => {
      if (ELEMENTARY_TYPES[upper] === undefined) return undefined;
      const short = shortName(upper);
      if (short === "STRING" || short === "WSTRING") return short;
      if (short === "CHAR" || short === "WCHAR") return "char";
      if (short === "TIME" || short === "LTIME") return "duration";
      if (short === "DATE" || short === "LDATE") return "date";
      if (short === "TOD" || short === "LTOD") return "tod";
      if (short === "DT" || short === "LDT") return "dt";
      return "number";
    };
    const target = canonicalElementaryName(
      this.elementaryAliasName(targetName),
    );
    const targetKind = kindOf(target);
    if (targetKind === undefined || this.reportedCharValues.has(value)) return;
    // Typed without resolving the expression (that would retype it for
    // codegen): a literal, or a bare constant or variable name
    let valueName: string | undefined;
    if (value.resolvedType?.typeKind === "elementary") {
      valueName = (value.resolvedType as ElementaryType).name;
    } else if (value.kind === "LiteralExpression") {
      valueName = value.typePrefix ?? value.literalType;
    } else if (
      value.kind === "VariableExpression" &&
      value.fieldAccess.length === 0 &&
      value.subscripts.length === 0 &&
      !value.isDereference &&
      value.accessChain === undefined
    ) {
      const named = (
        this.initializerScope ?? this.symbolTables.globalScope
      ).lookup(value.name);
      const type =
        named?.kind === "variable" || named?.kind === "constant"
          ? named.type
          : undefined;
      if (type?.typeKind === "elementary") {
        valueName = (type as ElementaryType).name;
      }
    }
    if (valueName === undefined) return;
    const source = canonicalElementaryName(this.elementaryAliasName(valueName));
    const valueType = ELEMENTARY_TYPES[source];
    const valueKind = kindOf(source);
    if (valueType === undefined || valueKind === undefined) return;
    const span = value.sourceSpan;
    const refuse = (message: string): void =>
      this.addError(message, span.startLine, span.startCol, span.file);
    const from = shortName(source);
    const to = shortName(target);
    if (valueKind === targetKind) {
      // One date and time kind in its short and long form: the long one holds
      // the short one (`TIME_TO_LTIME`, no diagnostic, as the assignment); the
      // other way round is refused as the assignment is, LTIME into TIME aside
      if (from === to || valueKind === "number" || valueKind === "char") return;
      if (to === `L${from}`) {
        const widening = `${from}_TO_${to}`;
        if (this.stdRegistry?.resolveConversion(widening) !== undefined) {
          this.convertInPlace(value, widening, target);
        }
        return;
      }
      if (from === `L${to}` && from !== "LTIME") {
        // A TYPE default of one builds: it warns and is converted, as by the
        // conversion it names (the raw long value was stored before)
        if (typeDefault && !this.strict && !this.inOutErrors) {
          this.addWarning(
            `Cannot assign ${valueName.toUpperCase()} to ${targetName.toUpperCase()} without a conversion; use ${from}_TO_${to}`,
            span.startLine,
            span.startCol,
            span.file,
          );
          const narrowing = `${from}_TO_${to}`;
          if (this.stdRegistry?.resolveConversion(narrowing) !== undefined) {
            this.convertInPlace(value, narrowing, target);
          }
          return;
        }
        // Refused where the default warns (a TYPE default): with the conversion the warning names
        refuse(
          `Cannot assign ${valueName.toUpperCase()} to ${targetName.toUpperCase()}${typeDefault ? ` without a conversion; use ${from}_TO_${to}` : ""}`,
        );
      }
      return;
    }
    const temporal = (k: string): boolean =>
      k === "duration" || k === "date" || k === "tod" || k === "dt";
    const convertible =
      (valueKind === "char" &&
        (targetKind === "number" ||
          (to === "STRING" && from === "CHAR") ||
          (to === "WSTRING" && from === "WCHAR"))) ||
      (valueKind === "number" && temporal(targetKind)) ||
      (temporal(valueKind) && targetKind === "number");
    if (!convertible) {
      refuse(
        `Cannot assign ${valueName.toUpperCase()} to ${targetName.toUpperCase()}`,
      );
      return;
    }
    // A duration literal whose value the integer target cannot hold
    const range = integerTypeRange(
      { BYTE: "USINT", WORD: "UINT", DWORD: "UDINT", LWORD: "ULINT" }[to] ?? to,
    );
    if (
      range !== undefined &&
      value.kind === "LiteralExpression" &&
      (from === "TIME" || from === "LTIME")
    ) {
      const ns = exactTimeLiteralNanoseconds(String(value.value));
      const units = from === "TIME" ? ns / 1000000n : ns;
      if (units < range.min || units > range.max) {
        refuse(
          `The value of ${value.rawValue} (${String(units)}) does not fit ${targetName.toUpperCase()}`,
        );
        return;
      }
    }
    const conversion = `${from}_TO_${to}`;
    // A number's conversion to a DATE keeps whole days (said so); a TYPE
    // default keeps its raw value, as it did
    const toDate = valueKind === "number" && targetKind === "date";
    const rawDate = toDate && typeDefault;
    if (this.stdRegistry?.resolveConversion(conversion) === undefined) {
      refuse(
        `Cannot assign ${valueName.toUpperCase()} to ${targetName.toUpperCase()}`,
      );
      return;
    }
    const message =
      this.strict && valueKind === "number" && targetKind === "duration"
        ? to === "LTIME"
          ? "An integer cannot be used as LTIME; write an LTIME literal such as LTIME#100ms"
          : `An integer cannot be used as ${targetName.toUpperCase()}; write a TIME literal such as T#100ms`
        : `Cannot assign ${valueName.toUpperCase()} to ${targetName.toUpperCase()} without a conversion; use ${conversion}${toDate && !rawDate ? " (the value is rounded down to whole days)" : ""}`;
    if (this.strict || this.inOutErrors) {
      refuse(message);
      return;
    }
    this.addWarning(message, span.startLine, span.startCol, span.file);
    if (!rawDate) this.convertInPlace(value, conversion, target);
  }

  /**
   * An LTIME element of an array or structure initializer stored in a TIME:
   * a warning by default (converted, as LTIME_TO_TIME), an error under iec-3
   * and --strict. Returns the element, converted where it warns.
   */
  private ltimeElementIntoTime(
    type: AccessType | undefined,
    value: Expression,
  ): Expression {
    if (
      type === undefined ||
      type.arrayDimensions !== undefined ||
      (type.referenceKind ?? "none") !== "none" ||
      type.referenceChain !== undefined ||
      canonicalElementaryName(this.aliasBase(type.name)) !== "TIME"
    ) {
      return value;
    }
    let inner = value;
    // `(…)` and a sign keep the operand's type (`-LTIME#3s`)
    while (
      inner.kind === "ParenthesizedExpression" ||
      (inner.kind === "UnaryExpression" &&
        (inner.operator === "-" || inner.operator === "+"))
    ) {
      inner =
        inner.kind === "ParenthesizedExpression"
          ? inner.expression
          : inner.operand;
    }
    // A constant read before the initial value is typed: its type
    const named =
      inner.kind === "VariableExpression" &&
      inner.resolvedType === undefined &&
      inner.fieldAccess.length === 0 &&
      inner.subscripts.length === 0 &&
      !inner.isDereference
        ? (this.initializerScope ?? this.symbolTables.globalScope).lookup(
            inner.name,
          )
        : undefined;
    const resolved =
      inner.resolvedType ??
      (named?.kind === "variable" || named?.kind === "constant"
        ? named.type
        : undefined);
    const valueType =
      inner.kind === "LiteralExpression"
        ? inner.literalType
        : resolved?.typeKind === "elementary"
          ? this.aliasBase((resolved as ElementaryType).name)
          : undefined;
    if (
      (valueType === undefined ||
        canonicalElementaryName(valueType) !== "LTIME") &&
      !isLtimeConstantExpression(value)
    ) {
      return value;
    }
    const message = `Cannot assign LTIME to ${type.name.toUpperCase()} without a conversion; use LTIME_TO_TIME`;
    const span = value.sourceSpan;
    if (this.strict || this.inOutErrors) {
      this.addError(message, span.startLine, span.startCol, span.file);
      return value;
    }
    this.addWarning(message, span.startLine, span.startCol, span.file);
    this.convertLtimeInPlace(value);
    return value;
  }

  /**
   * `value` (an LTIME) becomes `LTIME_TO_TIME(value)`. The node itself
   * becomes the call, so every holder of it (the project model's copy of a
   * declaration included) sees the conversion.
   */
  private convertLtimeInPlace(value: Expression): void {
    this.convertInPlace(value, "LTIME_TO_TIME", "TIME");
  }

  /** `value` becomes `conversion(value)` in place, typed `resultType` (see convertLtimeInPlace). */
  private convertInPlace(
    value: Expression,
    conversion: string,
    resultType: string,
  ): void {
    const span = value.sourceSpan;
    const original = { ...value } as Expression;
    const node = value as unknown as Record<string, unknown>;
    for (const key of Object.keys(node)) delete node[key];
    const call: FunctionCallExpression = {
      kind: "FunctionCallExpression",
      sourceSpan: span,
      functionName: conversion,
      arguments: [
        {
          kind: "Argument",
          sourceSpan: span,
          isOutput: false,
          value: original,
        },
      ],
    };
    const type = ELEMENTARY_TYPES[resultType];
    if (type !== undefined) call.resolvedType = type;
    Object.assign(node, call);
  }

  /**
   * The initial value of a variable, field or element declared with an
   * enumeration type (not an alias of one) is a value of that enumeration.
   * A value whose type is not known here is left alone.
   */
  private checkEnumInitialValue(typeName: string, value: Expression): void {
    if (this.typeDefaults.has(value)) return;
    this.settleBareValue(
      value,
      typeName,
      this.initializerScope ?? this.symbolTables.globalScope,
    );
    const target = this.symbolTables.lookupType(typeName)?.resolvedType;
    if (target?.typeKind !== "enum") return;
    const fail = (message: string): void =>
      this.addError(
        message,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
    // `E#Z` / `E.Z` naming no value of E
    if (
      value.kind === "VariableExpression" &&
      value.fieldAccess.length === 1 &&
      value.subscripts.length === 0 &&
      !value.isDereference &&
      this.refuseUnknownEnumValue(value)
    ) {
      return;
    }
    const valueType = this.resolveExprType(
      value,
      this.symbolTables.globalScope,
    );
    if (valueType === undefined) return;
    const sameEnum =
      valueType.typeKind === "enum" &&
      typeNameUtil(valueType).toUpperCase() ===
        typeNameUtil(target).toUpperCase();
    const known =
      valueType.typeKind === "enum" ||
      (valueType.typeKind === "elementary" &&
        ELEMENTARY_TYPES[(valueType as ElementaryType).name.toUpperCase()] !==
          undefined);
    if (!sameEnum && known) {
      fail(
        `Cannot assign ${typeNameUtil(valueType)} to ${typeNameUtil(target)}`,
      );
    }
  }

  /** A STRUCT (not a UNION) whose whole EXTENDS chain this compile declares. */
  private isClosedStruct(upper: string): boolean {
    const seen = new Set<string>();
    let current: string | undefined = upper;
    while (current !== undefined) {
      if (seen.has(current)) return false;
      seen.add(current);
      const name: string = current;
      const decl = this.ast?.types.find((t) => t.name.toUpperCase() === name);
      if (decl?.definition.kind !== "StructDefinition") return false;
      if (decl.definition.isUnion) return false;
      current = decl.extends?.name.toUpperCase();
    }
    return true;
  }

  /**
   * A function block whose whole EXTENDS chain this compile declares and no
   * block of which has a method, action or property named `memberUpper`.
   */
  private isClosedFunctionBlock(upper: string, memberUpper: string): boolean {
    const seen = new Set<string>();
    let current: string | undefined = upper;
    while (current !== undefined) {
      if (seen.has(current)) return false;
      seen.add(current);
      const name: string = current;
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === name,
      );
      const named = (n: { name: string }): boolean =>
        n.name.toUpperCase() === memberUpper;
      if (!fb) {
        // A library block whose archive lists all its members.
        const lib = this.symbolTables.lookupFunctionBlock(name);
        if (lib?.libraryMethodNames === undefined) return false;
        if (
          lib.libraryMethodNames.some((m) => m.toUpperCase() === memberUpper) ||
          lib.declaration.properties.some(named)
        ) {
          return false;
        }
        current = lib.declaration.extends?.toUpperCase();
        continue;
      }
      if (
        fb.methods.some(named) ||
        fb.actions.some(named) ||
        fb.properties.some(named)
      ) {
        return false;
      }
      current = fb.extends?.toUpperCase();
    }
    return true;
  }

  /**
   * A library FUNCTION's STRUCT result, recorded by name only (`CADD : COMPLEX`):
   * the STRUCT type a variable of that name has, so the two are the same type.
   */
  private libraryStructResult(type: IECType): IECType {
    if (type.typeKind !== "elementary") return type;
    const name = (type as ElementaryType).name;
    if (ELEMENTARY_TYPES[name.toUpperCase()] !== undefined) return type;
    const named = this.symbolTables.lookupType(name)?.resolvedType;
    return named?.typeKind === "struct" ? named : type;
  }

  /**
   * Resolve a type *name* to its IECType: an elementary type, else a registered
   * type (struct/FB/enum from the local AST or a dependency library), else a
   * minimal elementary placeholder. Using the registered type (rather than always
   * wrapping the name in a placeholder elementary) keeps member/array-element
   * access consistent with how a variable's declared type resolves — otherwise
   * `event := prog[pos]` where both are a library struct would compare a real
   * StructType against a placeholder elementary and be wrongly rejected.
   */
  private resolveNamedType(name: string): IECType {
    return (
      ELEMENTARY_TYPES[name.toUpperCase()] ??
      this.symbolTables.lookupType(name)?.resolvedType ??
      ({ typeKind: "elementary", name, sizeBits: 0 } as ElementaryType)
    );
  }

  /** The scope of the latest resolveExprType: named constants are folded in it (valueFitsNarrowTarget). */
  private lastResolvedScope: Scope | undefined;

  /**
   * Infer the type of an expression.
   */
  inferType(expr: Expression, scope: Scope): IECType | undefined {
    switch (expr.kind) {
      case "LiteralExpression":
        return this.inferLiteralType(expr);
      case "VariableExpression":
        return this.inferVariableType(expr, scope);
      case "BinaryExpression":
        return this.inferBinaryType(expr, scope);
      case "UnaryExpression":
        return this.inferUnaryType(expr, scope);
      case "FunctionCallExpression": {
        const type = this.inferFunctionCallType(expr, scope);
        this.refuseValuelessMethodCall(expr, scope);
        return type;
      }
      case "MethodCallExpression": {
        const type = this.inferMethodCallType(expr, scope);
        this.refuseValuelessMethodCall(expr, scope);
        return type;
      }
      case "CallResultAccessExpression":
        return this.inferCallResultAccessType(expr, scope);
      case "ParenthesizedExpression": {
        const inner = this.inferType(expr.expression, scope);
        if (inner) expr.resolvedType = inner;
        return inner;
      }
      case "RefExpression": {
        const operandType = this.resolveExprType(expr.operand, scope);
        if (this.refuseStringElement(expr.operand, "REF() cannot take")) {
          return undefined;
        }
        if (this.refuseBitMember(expr.operand, "REF() cannot take", scope)) {
          return undefined;
        }
        if (operandType) {
          // REF of a REFERENCE TO takes the referent, as ADR does; a TYPE
          // alias (`TYPE MR : REFERENCE TO INT`) declares the same levels
          const declaredShape =
            expr.operand.kind === "VariableExpression"
              ? this.declaredReferenceShape(expr.operand, scope)
              : undefined;
          const shape =
            declaredShape !== undefined && declaredShape.chain.length === 0
              ? this.aliasExpandedShape(declaredShape)
              : declaredShape;
          const levels =
            shape === undefined
              ? []
              : shape.chain[0] === "reference_to"
                ? shape.chain.slice(1)
                : shape.chain;
          const target =
            shape !== undefined && shape.chain.length > 0
              ? levels.length > 0
                ? this.referenceShapeType({ ...shape, chain: levels })
                : this.resolveNamedType(shape.base)
              : operandType.typeKind === "reference" &&
                  (operandType as ReferenceType).isImplicitDeref === true
                ? (operandType as ReferenceType).referencedType
                : operandType;
          const refType: ReferenceType = {
            typeKind: "reference",
            referencedType: target,
            isImplicitDeref: false,
          };
          expr.resolvedType = refType;
          return refType;
        }
        return undefined;
      }
      case "DrefExpression": {
        const operandType = this.resolveExprType(expr.operand, scope);
        if (operandType?.typeKind === "reference") {
          const derefType = (operandType as ReferenceType).referencedType;
          expr.resolvedType = derefType;
          return derefType;
        }
        return undefined;
      }
      case "NewExpression": {
        const allocType =
          ELEMENTARY_TYPES[expr.allocationType.name.toUpperCase()];
        if (allocType) {
          const refType: ReferenceType = {
            typeKind: "reference",
            referencedType: allocType,
            isImplicitDeref: false,
          };
          expr.resolvedType = refType;
          return refType;
        }
        return undefined;
      }
      case "ArrayLiteralExpression": {
        // Array literals don't have an inherent type — they get their type from the assignment target
        return undefined;
      }
      default:
        return undefined;
    }
  }

  /**
   * Infer type of a literal expression.
   */
  private inferLiteralType(expr: LiteralExpression): IECType | undefined {
    if (expr.typePrefix) {
      const prefixType = ELEMENTARY_TYPES[expr.typePrefix.toUpperCase()];
      if (prefixType) {
        expr.resolvedType = prefixType;
        return prefixType;
      }
    }
    let type: IECType | undefined;
    switch (expr.literalType) {
      case "BOOL":
        type = ELEMENTARY_TYPES["BOOL"];
        break;
      case "INT":
        type = ELEMENTARY_TYPES["INT"];
        break;
      case "REAL":
        type = ELEMENTARY_TYPES["REAL"];
        break;
      case "STRING":
        type = ELEMENTARY_TYPES["STRING"];
        break;
      case "WSTRING":
        type = ELEMENTARY_TYPES["WSTRING"];
        break;
      case "TIME":
        type = ELEMENTARY_TYPES["TIME"];
        break;
      case "LTIME":
        type = ELEMENTARY_TYPES["LTIME"];
        break;
      case "DATE":
        type = ELEMENTARY_TYPES["DATE"];
        break;
      case "TIME_OF_DAY":
        type = ELEMENTARY_TYPES["TIME_OF_DAY"];
        break;
      case "DATE_AND_TIME":
        type = ELEMENTARY_TYPES["DATE_AND_TIME"];
        break;
      case "LDATE":
        type = ELEMENTARY_TYPES["LDATE"];
        break;
      case "LTIME_OF_DAY":
        type = ELEMENTARY_TYPES["LTOD"];
        break;
      case "LDATE_AND_TIME":
        type = ELEMENTARY_TYPES["LDT"];
        break;
      case "CHAR":
        type = ELEMENTARY_TYPES["CHAR"];
        break;
      case "WCHAR":
        type = ELEMENTARY_TYPES["WCHAR"];
        break;
      case "NULL":
        return undefined;
      default:
        return undefined;
    }
    if (type) expr.resolvedType = type;
    return type;
  }

  /**
   * MEMCPY into the address of a FUNCTION_BLOCK instance, or of a value
   * holding one (an ARRAY of one, a STRUCT field at any depth), from anything
   * but a value of the same shape: the bytes there start with the instance's
   * hidden dispatch data, not its first member, so the copy breaks the
   * instance (a fault later). Reading an instance's bytes breaks nothing. A
   * warning, an error under --strict and iec-3.
   */
  private warnMemcpyOfFunctionBlock(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (expr.functionName.toUpperCase() !== "MEMCPY") return;
    const args = stripEnEno([...expr.arguments]).filter((a) => !a.isOutput);
    const pick = (name: string, index: number): Expression | undefined =>
      (
        args.find((a) => a.name?.toUpperCase() === name) ??
        (args.every((a) => a.name === undefined) ? args[index] : undefined)
      )?.value;
    const dest = pick("DEST", 0);
    const src = pick("SRC", 1);
    const held =
      dest === undefined ? undefined : this.addressedFbHolder(dest, scope);
    if (held === undefined) return;
    // One instance copied over another of its own type keeps its dispatch data
    const from =
      src === undefined ? undefined : this.addressedFbHolder(src, scope);
    if (from?.fb === held.fb && from.struct === held.struct) return;
    const message =
      held.struct === undefined
        ? `MEMCPY into an instance of FUNCTION_BLOCK '${held.fb}' overwrites its hidden ` +
          `dispatch data as if it were its members and breaks the instance; copy its members instead`
        : `MEMCPY into STRUCT '${held.struct}', which holds an instance of FUNCTION_BLOCK '${held.fb}', ` +
          `overwrites the instance's hidden dispatch data as if it were its members and breaks it; copy the members instead`;
    const span = dest!.sourceSpan;
    if (this.strict || this.inOutErrors) {
      this.addError(message, span.startLine, span.startCol, span.file);
    } else {
      this.addWarning(message, span.startLine, span.startCol, span.file);
    }
  }

  /**
   * The FUNCTION_BLOCK an address argument points at, or into (`ADR(fb)`, a
   * POINTER TO or REF_TO an FB, through aliases; an ARRAY of one; a STRUCT
   * holding one, named as `struct`); undefined otherwise.
   */
  private addressedFbHolder(
    arg: Expression,
    scope: Scope,
  ): { fb: string; struct?: string } | undefined {
    while (arg.kind === "ParenthesizedExpression") arg = arg.expression;
    let target: AccessType | undefined;
    if (
      arg.kind === "FunctionCallExpression" &&
      arg.functionName.toUpperCase() === "ADR" &&
      arg.arguments.length === 1
    ) {
      target = this.accessedType(arg.arguments[0]!.value, scope);
      if ((target?.referenceKind ?? "none") !== "none") return undefined;
    } else {
      const t = this.accessedType(arg, scope);
      if (t === undefined || t.arrayDimensions !== undefined) return undefined;
      const kind = t.referenceKind ?? "none";
      if (kind === "pointer_to" || kind === "ref_to") {
        if ((t.referenceChain?.length ?? 1) !== 1) return undefined;
        target = { name: t.name, referenceKind: "none" };
      } else {
        // A POINTER TO alias (TYPE PFB : POINTER TO FB)
        const pointee = this.pointerAliasTarget(t.name);
        if (pointee === undefined) return undefined;
        target = { name: pointee, referenceKind: "none" };
      }
    }
    return target === undefined ? undefined : this.heldFunctionBlock(target, 0);
  }

  /** The FUNCTION_BLOCK a value of `type` is or holds (see addressedFbHolder). */
  private heldFunctionBlock(
    type: AccessType,
    depth: number,
  ): { fb: string; struct?: string } | undefined {
    if (depth > 16 || (type.referenceKind ?? "none") !== "none") {
      return undefined;
    }
    if (type.arrayDimensions !== undefined) {
      if ((type.elementReferenceChain?.length ?? 0) > 0) return undefined;
      return this.heldFunctionBlock(
        { name: type.elementTypeName ?? type.name, referenceKind: "none" },
        depth + 1,
      );
    }
    const name = this.aliasBase(type.name);
    if (this.symbolTables.lookupFunctionBlock(name) !== undefined) {
      return { fb: name };
    }
    const def =
      this.ast?.types.find((td) => td.name.toUpperCase() === name)
        ?.definition ??
      this.symbolTables.lookupType(name)?.declaration?.definition;
    if (def?.kind === "ArrayDefinition") {
      return this.heldFunctionBlock(def.elementType, depth + 1);
    }
    if (def?.kind === "TypeReference" && def.arrayDimensions !== undefined) {
      return this.heldFunctionBlock(def, depth + 1);
    }
    if (def?.kind === "StructDefinition") {
      for (const field of def.fields) {
        const held = this.heldFunctionBlock(field.type, depth + 1);
        if (held !== undefined) return { fb: held.fb, struct: name };
      }
    }
    return undefined;
  }

  /** ADR and REF values already reported by {@link refuseInterfaceAddress}. */
  private readonly interfaceAddressReported = new WeakSet<Expression>();

  /**
   * `p := ADR(i)` into a POINTER TO, where `i` is an interface variable (a
   * STRUCT field or array element too): a POINTER TO an interface points at
   * the implementing instance, so the stored address of the variable is read
   * as an instance and faults. An error. `r := REF(i)` into a REF_TO fails
   * g++, an error too. True when it was refused.
   */
  private refuseInterfaceAddress(
    target: AccessType | undefined,
    value: Expression,
    scope: Scope,
  ): boolean {
    const kind = target?.referenceKind ?? "none";
    if (target === undefined || (kind !== "pointer_to" && kind !== "ref_to")) {
      return false;
    }
    // Only a pointer whose target is an interface (through aliases) reads an instance there
    if (
      (target.referenceChain?.length ?? 1) !== 1 ||
      target.arrayDimensions !== undefined ||
      this.interfaceNamed(this.aliasBase(target.name)) === undefined
    ) {
      return false;
    }
    let v = value;
    while (v.kind === "ParenthesizedExpression") v = v.expression;
    const adr =
      v.kind === "FunctionCallExpression" &&
      v.functionName.toUpperCase() === "ADR" &&
      v.arguments.length === 1;
    if (!adr && v.kind !== "RefExpression") return false;
    const operand =
      v.kind === "RefExpression"
        ? v.operand
        : (v as FunctionCallExpression).arguments[0]!.value;
    const operandType = this.accessedType(operand, scope);
    if (operandType === undefined || !this.isInterfaceDeclType(operandType)) {
      return false;
    }
    if (this.interfaceAddressReported.has(v)) return true;
    this.interfaceAddressReported.add(v);
    const name = operandType.name.toUpperCase();
    this.addError(
      adr
        ? `ADR of a variable of interface ${name} gives the address of the variable, but a POINTER TO an interface points at the implementing instance: take ADR of the FUNCTION_BLOCK instance, or use the interface variable itself`
        : `REF of a variable of interface ${name} cannot give a REF_TO: take REF of the FUNCTION_BLOCK instance, or use the interface variable itself`,
      v.sourceSpan.startLine,
      v.sourceSpan.startCol,
      v.sourceSpan.file,
    );
    return true;
  }

  /**
   * refuseInterfaceAddress for an initial value and, inside it, each STRUCT
   * initializer field and array literal element at any depth
   * (`s : SP := (p := ADR(gi))`). True when anything was refused.
   */
  private refuseInterfaceAddressNested(
    type: AccessType,
    value: Expression,
    scope: Scope,
    depth = 0,
  ): boolean {
    if (depth > 16) return false;
    if (value.kind === "StructInitializerExpression") {
      if ((type.referenceKind ?? "none") !== "none") return false;
      let refused = false;
      for (const el of value.elements) {
        const field = this.lookupMember(type.name, el.name);
        if (
          field !== undefined &&
          this.refuseInterfaceAddressNested(
            field.type,
            el.value,
            scope,
            depth + 1,
          )
        ) {
          refused = true;
        }
      }
      return refused;
    }
    if (value.kind === "ArrayLiteralExpression") {
      let element: AccessType | undefined;
      if (type.arrayDimensions !== undefined) {
        const chain = type.elementReferenceChain ?? [];
        element =
          type.elementTypeName === undefined
            ? undefined
            : chain.length > 0
              ? {
                  name: type.elementTypeName,
                  referenceKind: chain[0]!,
                  referenceChain: chain,
                }
              : { name: type.elementTypeName, referenceKind: "none" };
      } else if ((type.referenceKind ?? "none") === "none") {
        element = this.namedArrayElementType(type.name) as
          | AccessType
          | undefined;
      }
      if (element === undefined) return false;
      let refused = false;
      for (const e of value.elements) {
        if (this.refuseInterfaceAddressNested(element, e, scope, depth + 1)) {
          refused = true;
        }
      }
      return refused;
    }
    return depth > 0 && this.refuseInterfaceAddress(type, value, scope);
  }

  /**
   * `r REF= i` with `i` an interface variable: the reference binds the
   * instance `i` refers to now (a fault when it is NULL), and a store through
   * `r` does not change `i`. A warning, an error under --strict and iec-3.
   */
  private warnInterfaceRebind(source: Expression, scope: Scope): void {
    const t = this.accessedType(source, scope);
    if (t === undefined || !this.isInterfaceDeclType(t)) return;
    const message = `REF= of a variable of interface ${t.name.toUpperCase()} binds the instance it refers to now, not the variable: a NULL one faults and a store through the reference leaves the variable unchanged; bind the FUNCTION_BLOCK instance instead`;
    const span = source.sourceSpan;
    if (this.strict || this.inOutErrors) {
      this.addError(message, span.startLine, span.startCol, span.file);
    } else {
      this.addWarning(message, span.startLine, span.startCol, span.file);
    }
  }

  /** Reads already refused by {@link refuseConstantInterfaceProperty}. */
  private readonly constantPropertyReads = new WeakSet<Expression>();

  /**
   * `c.P` where `c` is a CONSTANT instance and P an interface-typed PROPERTY
   * whose GET returns a member of the instance: a method called through the
   * result could change the constant, as binding `c` itself would.
   */
  private refuseConstantInterfaceProperty(
    expr: VariableExpression,
    scope: Scope,
  ): void {
    if (
      this.constantPropertyReads.has(expr) ||
      expr.subscripts.length > 0 ||
      expr.fieldAccess.length !== 1 ||
      expr.isDereference
    ) {
      return;
    }
    const symbol = scope.lookup(expr.name);
    if (symbol?.kind !== "constant") return;
    const declared = (symbol as { declaration?: { type?: TypeReference } })
      .declaration?.type;
    if (
      declared === undefined ||
      (declared.referenceKind ?? "none") !== "none" ||
      declared.arrayDimensions !== undefined
    ) {
      return;
    }
    const found = this.ownPropertyDeclaration(
      declared.name,
      expr.fieldAccess[0]!,
    );
    if (
      found === undefined ||
      this.interfaceTypeOf(
        this.symbolTables.lookupType(found.prop.type.name)?.resolvedType,
      ) === undefined ||
      !this.getterReturnsOwnMember(found.fb, found.prop)
    ) {
      return;
    }
    this.constantPropertyReads.add(expr);
    this.addError(
      `The CONSTANT instance '${expr.name}' cannot give its PROPERTY ${found.prop.name} of interface ${found.prop.type.name}: it refers to a member of the instance, which a method called through it could change`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
  }

  /** The PROPERTY of FB `fbName` (or a base of this compile) and the FB declaring it. */
  private ownPropertyDeclaration(
    fbName: string,
    propertyName: string,
  ): { fb: FunctionBlockDeclaration; prop: PropertyDeclaration } | undefined {
    const prop = propertyName.toUpperCase();
    let name: string | undefined = fbName.toUpperCase();
    const seen = new Set<string>();
    while (name !== undefined && !seen.has(name) && seen.size < 64) {
      seen.add(name);
      const current: string = name;
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === current,
      );
      if (fb === undefined) return undefined;
      const found = fb.properties.find((p) => p.name.toUpperCase() === prop);
      if (found !== undefined) return { fb, prop: found };
      name = fb.extends?.toUpperCase();
    }
    return undefined;
  }

  /**
   * A GET of `prop` stores, into the property, a member the instance holds
   * itself (a plain variable of `fb`, not a VAR_IN_OUT, VAR_EXTERNAL or
   * reference) or THIS.
   */
  private getterReturnsOwnMember(
    fb: FunctionBlockDeclaration,
    prop: PropertyDeclaration,
  ): boolean {
    const own = new Set<string>();
    for (const block of fb.varBlocks) {
      if (
        block.blockType === "VAR_EXTERNAL" ||
        block.blockType === "VAR_IN_OUT"
      ) {
        continue;
      }
      for (const d of block.declarations) {
        if ((d.type.referenceKind ?? "none") !== "none") continue;
        for (const n of d.names) own.add(n.toUpperCase());
      }
    }
    const bodies: Statement[][] = [prop.getter ?? []];
    if (prop.getterMethod !== undefined) {
      const m = fb.methods.find(
        (x) => x.name.toUpperCase() === prop.getterMethod!.toUpperCase(),
      );
      if (m !== undefined) bodies.push(m.body);
    }
    const target = prop.name.toUpperCase();
    let found = false;
    for (const body of bodies) {
      for (const stmt of body) {
        walkAST(stmt, (node) => {
          if (found || node.kind !== "AssignmentStatement") return !found;
          const a = node as AssignmentStatement;
          if (
            a.target.kind !== "VariableExpression" ||
            a.target.name.toUpperCase() !== target ||
            a.target.fieldAccess.length > 0 ||
            a.value.kind !== "VariableExpression"
          ) {
            return true;
          }
          const root = a.value.name.toUpperCase();
          if (root === "THIS" || (own.has(root) && !a.value.isDereference)) {
            found = true;
          }
          return !found;
        });
      }
    }
    return found;
  }

  /** Expressions already refused by {@link refuseUnknownEnumValue}. */
  private readonly unknownEnumValues = new WeakSet<Expression>();

  /**
   * `E#Z` / `E.Z` where E is an enumeration with no value Z: an error, once
   * per expression. True when it was (or had been) refused.
   */
  private refuseUnknownEnumValue(expr: VariableExpression): boolean {
    if (this.unknownEnumValues.has(expr)) return true;
    const named = this.symbolTables.lookupType(expr.name)?.resolvedType;
    const member = expr.fieldAccess[0];
    if (
      member === undefined ||
      named?.typeKind !== "enum" ||
      (named as EnumType).values.some(
        (v) => v.toUpperCase() === member.toUpperCase(),
      )
    ) {
      return false;
    }
    this.unknownEnumValues.add(expr);
    this.addError(
      `'${member.toUpperCase()}' is not a value of enumeration ${typeNameUtil(named)}`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    return true;
  }

  /**
   * The enumeration an enumeration value belongs to: `E#M`, `E.M`, or a bare
   * member. A bare member of several enumerations has a type only once the
   * analyzer settled it from its context (`enumType`).
   */
  private enumValueType(
    expr: VariableExpression,
    symbol: AnySymbol,
  ): IECType | undefined {
    if (expr.subscripts.length > 0 || expr.isDereference) return undefined;
    const enumNamed = (name: string): EnumType | undefined => {
      const type = this.symbolTables.lookupType(name)?.resolvedType;
      return type?.typeKind === "enum" ? (type as EnumType) : undefined;
    };
    const hasMember = (type: EnumType, member: string): boolean =>
      type.values.some((v) => v.toUpperCase() === member.toUpperCase());
    if (symbol.kind === "type") {
      const type = enumNamed(symbol.name);
      return type !== undefined &&
        expr.fieldAccess.length === 1 &&
        hasMember(type, expr.fieldAccess[0]!)
        ? type
        : undefined;
    }
    if (symbol.kind !== "enumValue" || expr.fieldAccess.length > 0) {
      return undefined;
    }
    // Inside a property, its own name is the value it returns or receives.
    if (expr.name.toUpperCase() === this.currentPropertyName) return undefined;
    if (expr.enumType !== undefined) return enumNamed(expr.enumType);
    const owners = (this.ast?.types ?? []).filter(
      (t) =>
        t.definition.kind === "EnumDefinition" &&
        t.definition.members.some(
          (m) => m.name.toUpperCase() === expr.name.toUpperCase(),
        ),
    );
    // A library enumeration's value (none of the sources has it)
    if (owners.length === 0 && symbol.kind === "enumValue") {
      return this.symbolTables.globalScope.definedByLibrary(expr.name)
        ? enumNamed(symbol.enumType)
        : undefined;
    }
    return owners.length === 1 ? enumNamed(owners[0]!.name) : undefined;
  }

  /**
   * Infer type of a variable expression, including access chain resolution.
   */
  private inferVariableType(
    expr: VariableExpression,
    scope: Scope,
  ): IECType | undefined {
    this.refuseInheritedPrivateProperty(expr, scope);
    // `E#a` names the enumeration E, also beside a variable named `e`
    if (expr.typedLiteral === true && expr.fieldAccess.length === 1) {
      const enumType = this.symbolTables.lookupType(expr.name)?.resolvedType;
      if (
        enumType?.typeKind === "enum" &&
        (enumType as EnumType).values.some(
          (v) => v.toUpperCase() === expr.fieldAccess[0]!.toUpperCase(),
        )
      ) {
        return enumType;
      }
    }
    const symbol = scope.lookup(expr.name);
    // `E#Z` / `E.Z` naming no value of the enumeration E (fails g++ otherwise)
    if (
      expr.fieldAccess.length === 1 &&
      expr.subscripts.length === 0 &&
      !expr.isDereference &&
      (expr.typedLiteral === true || symbol?.kind === "type")
    ) {
      this.refuseUnknownEnumValue(expr);
    }
    if (symbol === undefined) {
      this.refuseSelfMember(expr);
      // Don't report error here — Pass 3 undeclared-variable check handles this
      return this.selfMemberType(expr);
    }

    // A value its context settled as an enumeration's (`u : UE := LK` beside
    // a library global `LK`)
    if (
      expr.enumType !== undefined &&
      symbol.kind !== "enumValue" &&
      !this.hasMemberAccess(expr)
    ) {
      const settled = this.symbolTables.lookupType(expr.enumType)?.resolvedType;
      if (settled?.typeKind === "enum") {
        expr.resolvedType = settled;
        return settled;
      }
    }
    // Both a value of an enumeration of the sources and a library's global,
    // not settled as either: refused by reportEnumGlobalNames, untyped here
    if (
      expr.enumType === undefined &&
      expr.libraryGlobal !== true &&
      this.isEnumGlobalName(expr, scope)
    ) {
      return undefined;
    }
    const enumValueType = this.enumValueType(expr, symbol);
    if (enumValueType) return enumValueType;

    // `PRG_A.x`: a member of the program's one instance (feature program_methods)
    const programMember =
      symbol.kind === "program" &&
      this.features.has("program_methods") &&
      (expr.accessChain?.[0]?.kind === "field" ||
        (expr.accessChain === undefined && expr.fieldAccess.length > 0));
    if (
      symbol.kind !== "variable" &&
      symbol.kind !== "constant" &&
      !programMember
    ) {
      return undefined;
    }

    let currentType: IECType | undefined =
      symbol.kind === "program" ? undefined : symbol.type;
    let currentTypeName: string | undefined =
      symbol.kind === "program" ? symbol.name : undefined;

    if (currentType?.typeKind === "elementary") {
      currentTypeName = (currentType as ElementaryType).name;
    } else if (currentType && symbol.kind !== "program") {
      // For non-elementary types, use the declaration type name
      currentTypeName = symbol.declaration?.type?.name;
    }

    this.refuseReferenceToCaret(expr, symbol);

    // Whether the storage reached so far lies in a UNION (reset by a dereference).
    let inUnion = false;

    // Resolve access chain (accessChain is the preferred path)
    if (expr.accessChain && expr.accessChain.length > 0 && this.ast) {
      // `p^.x` with `p : POINTER TO FB`: the block x is checked a member of
      let pointee: string | undefined;
      // The non-elementary pointer target of the last field step (`h.ps^`)
      let fieldPointee: string | undefined;
      for (const [index, step] of expr.accessChain.entries()) {
        if (pointee !== undefined && step.kind === "field") {
          this.refuseInternalMember(
            pointee,
            step.name,
            expr,
            this.currentFBName,
            false,
            true,
          );
        }
        pointee = undefined;
        if (
          index === 0 &&
          step.kind === "dereference" &&
          symbol.kind === "variable" &&
          currentType?.typeKind !== "reference"
        ) {
          const declared = (symbol.declaration as VarDeclaration | undefined)
            ?.type;
          if (
            declared?.referenceKind === "pointer_to" &&
            (declared.referenceChain?.length ?? 1) === 1 &&
            declared.arrayDimensions === undefined &&
            this.knownFunctionBlockName(declared.name)
          ) {
            pointee = declared.name;
          }
        }
        if (!currentTypeName) {
          if (pointee !== undefined) continue;
          break;
        }

        if (step.kind === "field") {
          if (this.isUnionStorageType(currentTypeName)) inUnion = true;
          // Resolve struct/FB field (local AST + dependency-library FB members)
          const fieldDecl = resolveFieldDeclaration(
            currentTypeName,
            step.name,
            this.ast,
          );
          // A pointer member (`h.ps^`): the non-elementary target of its type
          fieldPointee =
            fieldDecl !== undefined &&
            (fieldDecl.type.referenceKind === "pointer_to" ||
              fieldDecl.type.referenceKind === "ref_to") &&
            (fieldDecl.type.referenceChain?.length ?? 1) === 1 &&
            fieldDecl.type.arrayDimensions === undefined &&
            ELEMENTARY_TYPES[this.aliasBase(fieldDecl.type.name)] === undefined
              ? this.aliasBase(fieldDecl.type.name)
              : undefined;
          const fieldType =
            this.resolveFieldTypeAnywhere(currentTypeName, step.name) ??
            this.numericPropertyType(currentTypeName, step.name);
          this.refuseInternalMember(currentTypeName, step.name, expr);
          if (fieldType) {
            currentTypeName = fieldType;
            currentType = this.resolveNamedType(fieldType);
          } else {
            // Check if it's a numeric bit access (e.g., var.0)
            if (/^\d+$/.test(step.name)) {
              currentType = ELEMENTARY_TYPES["BOOL"];
              currentTypeName = "BOOL";
            } else {
              if (currentType?.typeKind !== "reference") {
                this.reportUnknownMember(
                  currentTypeName,
                  step.name,
                  expr,
                  scope,
                );
              }
              currentType = undefined;
              currentTypeName = undefined;
            }
          }
        } else if (step.kind === "subscript") {
          this.refuseStringIndexCount(
            currentTypeName,
            step.indices.length,
            expr,
          );
          // Resolve array element type
          const arrayElem = resolveArrayElementType(currentTypeName, this.ast);
          const stringElem =
            arrayElem === undefined
              ? this.stringElementType(currentTypeName, step.indices.length)
              : undefined;
          if (stringElem !== undefined) expr.stringElement = true;
          const elemType = arrayElem ?? stringElem;
          if (elemType) {
            currentTypeName = elemType;
            currentType = this.resolveNamedType(elemType);
          } else {
            currentType = undefined;
            currentTypeName = undefined;
          }
          // Also resolve the index expressions
          for (const idx of step.indices) {
            this.resolveExprType(idx, scope);
            this.refuseEnumIndex(idx, scope);
          }
        } else if (step.kind === "dereference") {
          inUnion = false;
          if (currentType?.typeKind === "reference") {
            currentType = (currentType as ReferenceType).referencedType;
            if (currentType.typeKind === "elementary") {
              currentTypeName = (currentType as ElementaryType).name;
            }
          } else if (
            index === 0 &&
            this.pointerAliasTarget(this.pointerToAliasName(symbol)) !==
              undefined
          ) {
            // `pp^` with `pp : POINTER TO PI` and `TYPE PI : POINTER TO INT`: a PI
            currentTypeName = this.pointerToAliasName(symbol);
            currentType =
              currentTypeName !== undefined
                ? this.resolveNamedType(currentTypeName)
                : undefined;
          } else {
            // `q^` with `q : PI` and `TYPE PI : POINTER TO INT`: the target type,
            // as the last step only (a member reached past it keeps no reference shape).
            // An inline `POINTER TO S` also types the fields after `^` (`ps^.di`).
            const last = step === expr.accessChain[expr.accessChain.length - 1];
            const declared = (symbol.declaration as VarDeclaration | undefined)
              ?.type;
            const directPointee =
              !last &&
              index === 0 &&
              declared !== undefined &&
              (declared.referenceKind === "pointer_to" ||
                declared.referenceKind === "ref_to") &&
              (declared.referenceChain?.length ?? 1) === 1 &&
              declared.arrayDimensions === undefined &&
              ELEMENTARY_TYPES[this.aliasBase(declared.name)] === undefined
                ? this.aliasBase(declared.name)
                : undefined;
            // `h.ps^`: the previous field's own POINTER TO target
            const memberPointee =
              index > 0 && expr.accessChain[index - 1]!.kind === "field"
                ? fieldPointee
                : undefined;
            currentTypeName =
              (last
                ? (this.pointerAliasTarget(currentTypeName) ??
                  (index === 0
                    ? this.typedPointee(symbol.declaration)
                    : undefined))
                : (directPointee ?? memberPointee)) ??
              this.reachedPointee(symbol, expr, index, last);
            currentType =
              currentTypeName !== undefined
                ? this.resolveNamedType(currentTypeName)
                : undefined;
          }
        }
      }
    } else if (this.ast) {
      // Fallback: use legacy fieldAccess + subscripts
      // Resolve subscripts (array indexing on the base variable)
      if (expr.subscripts.length > 0 && currentTypeName) {
        for (const sub of expr.subscripts) {
          this.resolveExprType(sub, scope);
          this.refuseEnumIndex(sub, scope);
        }
        const arrayElem = resolveArrayElementType(currentTypeName, this.ast);
        const stringElem =
          arrayElem === undefined
            ? this.stringElementType(currentTypeName, expr.subscripts.length)
            : undefined;
        if (stringElem !== undefined) expr.stringElement = true;
        const elemType = arrayElem ?? stringElem;
        if (elemType) {
          currentTypeName = elemType;
          currentType = this.resolveNamedType(elemType);
        }
      }

      // Resolve field access chain
      if (expr.fieldAccess.length > 0 && currentTypeName) {
        for (const field of expr.fieldAccess) {
          if (!currentTypeName) break;

          if (/^\d+$/.test(field)) {
            // Bit access
            currentType = ELEMENTARY_TYPES["BOOL"];
            currentTypeName = "BOOL";
          } else {
            if (this.isUnionStorageType(currentTypeName)) inUnion = true;
            const fieldType = this.resolveFieldTypeAnywhere(
              currentTypeName,
              field,
            );
            this.refuseInternalMember(currentTypeName, field, expr);
            if (fieldType) {
              currentTypeName = fieldType;
              currentType = this.resolveNamedType(fieldType);
            } else {
              if (currentType?.typeKind !== "reference") {
                this.reportUnknownMember(currentTypeName, field, expr, scope);
              }
              currentType = undefined;
              currentTypeName = undefined;
            }
          }
        }
      }

      // Handle dereference
      if (expr.isDereference) inUnion = false;
      if (expr.isDereference && currentType?.typeKind === "reference") {
        currentType = (currentType as ReferenceType).referencedType;
      } else if (
        expr.isDereference &&
        expr.fieldAccess.length === 0 &&
        expr.subscripts.length === 0
      ) {
        // `q^` with `q : PI` and `TYPE PI : POINTER TO INT`: the target type
        const target =
          this.pointerAliasTarget(currentTypeName) ??
          this.typedPointee(symbol.declaration);
        if (target !== undefined) currentType = this.resolveNamedType(target);
      }
    }

    if (inUnion) expr.unionMember = true;
    else delete expr.unionMember;

    if (currentType) {
      expr.resolvedType = currentType;
    }
    return currentType;
  }

  /**
   * `F(1).n`, `fb.M()[2].a` (feature call_result_access): walk the selectors
   * from the call's result type. A member the type does not have is reported
   * as on a variable; a selector on a result that is not a STRUCT, function
   * block, elementary value (bit access) or ARRAY is refused.
   */
  private inferCallResultAccessType(
    expr: CallResultAccessExpression,
    scope: Scope,
  ): IECType | undefined {
    const callType =
      this.resolveExprType(expr.call, scope) ??
      this.dottedCallResultType(expr.call, scope);
    for (const step of expr.accessChain) {
      if (step.kind !== "subscript") continue;
      for (const idx of step.indices) {
        this.resolveExprType(idx, scope);
        this.refuseEnumIndex(idx, scope);
      }
    }
    const written = this.writeTargets.has(expr);
    // After `^` the selectors name the memory the result points to, not the temporary.
    const throughPointer = expr.accessChain.some(
      (s) => s.kind === "dereference",
    );
    if ((written || this.referenceSources.has(expr)) && !throughPointer) {
      const span = expr.selectorSpan;
      this.addError(
        `A call result cannot ${written ? "be written" : "be bound to a reference"}: it is a temporary value; assign the result to a variable first`,
        span.startLine,
        span.startCol,
        span.file,
      );
      return undefined;
    }
    // With the feature off the analyzer's refusal is the one error at the selector.
    if (!this.features.has("call_result_access")) return undefined;
    if (callType === undefined || !this.ast) return undefined;
    let currentType: IECType | undefined = callType;
    let currentTypeName: string | undefined =
      callType.typeKind === "elementary" ||
      callType.typeKind === "struct" ||
      callType.typeKind === "functionBlock"
        ? typeNameUtil(callType)
        : undefined;
    const needs = {
      subscript: "An array index on a call result needs an ARRAY",
      field: "Member access on a call result needs a STRUCT or FUNCTION_BLOCK",
      bit: "A bit access on a call result needs a bit string",
      dereference:
        "A dereference of a call result needs a POINTER TO or REF_TO a named type",
    };
    const refuse = (what: keyof typeof needs, typeName: string): undefined => {
      const span = expr.selectorSpan;
      this.addError(
        `${needs[what]}, not ${typeName}; assign the result to a variable first`,
        span.startLine,
        span.startCol,
        span.file,
      );
      return undefined;
    };
    // A refused selection has its one error
    if (this.refusedSelections.has(expr.call)) return undefined;
    let start = 0;
    const selection = this.selectionResultAccessType(expr.call, scope);
    if (selection !== undefined || this.callReturnsAddress(expr.call, scope)) {
      const first = expr.accessChain[0];
      const result = selection ?? this.callResultType(expr.call, scope);
      // `FP()^`: the POINTER TO / REF_TO result's target, one level, no array
      if (
        first?.kind === "dereference" &&
        result !== undefined &&
        (result.referenceKind === "pointer_to" ||
          result.referenceKind === "ref_to") &&
        (result.referenceChain?.length ?? 1) === 1 &&
        result.arrayDimensions === undefined
      ) {
        currentTypeName = result.name;
        currentType = this.resolveNamedType(result.name);
        start = 1;
      } else if (
        first?.kind === "dereference" &&
        result !== undefined &&
        this.inlineArrayPointeeIndexed(result, expr.accessChain[1])
      ) {
        // `SEL(g, pai, ADR(ai))^[1]`: one subscript over every inline dimension
        currentTypeName = result.elementTypeName!;
        currentType = this.resolveNamedType(currentTypeName);
        start = 2;
      } else {
        return refuse(
          first?.kind === "subscript"
            ? "subscript"
            : first?.kind === "dereference"
              ? "dereference"
              : "field",
          first?.kind === "dereference" &&
            result?.referenceKind === "reference_to"
            ? "a REFERENCE TO (dereferenced implicitly)"
            : "a REFERENCE TO or POINTER TO",
        );
      }
    }
    const steps = expr.accessChain;
    for (let i = start; i < steps.length; i++) {
      const step = steps[i]!;
      if (currentTypeName === undefined) {
        return currentType === undefined
          ? undefined
          : refuse(
              step.kind === "subscript" ? "subscript" : "field",
              typeNameUtil(currentType),
            );
      }
      if (step.kind === "subscript") {
        const elemType = resolveArrayElementType(currentTypeName, this.ast);
        if (elemType === undefined) {
          return refuse("subscript", currentTypeName);
        }
        currentTypeName = elemType;
        currentType = this.resolveNamedType(elemType);
        continue;
      }
      if (step.kind === "dereference")
        return refuse("dereference", currentTypeName);
      if (/^\d+$/.test(step.name)) {
        const bits = getBitAccessWidth(
          canonicalElementaryName(this.aliasBase(currentTypeName)),
        );
        if (bits === undefined) return refuse("bit", currentTypeName);
        currentType = ELEMENTARY_TYPES["BOOL"];
        currentTypeName = "BOOL";
        continue;
      }
      const fieldType = this.resolveFieldTypeAnywhere(
        currentTypeName,
        step.name,
      );
      this.refuseInternalMember(currentTypeName, step.name, expr);
      if (fieldType === undefined) {
        this.reportUnknownMember(
          currentTypeName,
          step.name,
          expr,
          scope,
          i === steps.length - 1,
        );
        if (expr.namedBitIndex === true) {
          currentType = ELEMENTARY_TYPES["BOOL"];
          currentTypeName = "BOOL";
          continue;
        }
        return undefined;
      }
      currentTypeName = fieldType;
      currentType = this.resolveNamedType(fieldType);
    }
    if (currentType) expr.resolvedType = currentType;
    return currentType;
  }

  /** The result type of `inst.M(...)` written as a dotted call, which the call's own inference leaves unset. */
  private dottedCallResultType(
    call: FunctionCallExpression | MethodCallExpression,
    scope: Scope,
  ): IECType | undefined {
    if (call.kind !== "FunctionCallExpression" || call.instance !== undefined) {
      return undefined;
    }
    const method = this.dottedMethodAnywhere(call.functionName, scope);
    const type = method ? this.methodReturnType(method) : undefined;
    if (type) call.resolvedType = type;
    return type;
  }

  /** The call's declared result is a REFERENCE TO, REF_TO or POINTER TO. */
  private callReturnsAddress(
    call: FunctionCallExpression | MethodCallExpression,
    scope: Scope,
  ): boolean {
    const type = this.callResultType(call, scope);
    return type !== undefined && type.referenceKind !== "none";
  }

  /**
   * A one-level POINTER TO / REF_TO an inline ARRAY of a plain element,
   * followed by one subscript with an index per dimension.
   */
  private inlineArrayPointeeIndexed(
    result: AccessType,
    next: AccessStep | undefined,
  ): boolean {
    return (
      (result.referenceKind === "pointer_to" ||
        result.referenceKind === "ref_to") &&
      (result.referenceChain?.length ?? 1) === 1 &&
      result.arrayDimensions !== undefined &&
      result.elementTypeName !== undefined &&
      result.elementReferenceChain === undefined &&
      next?.kind === "subscript" &&
      next.indices.length === result.arrayDimensions.length
    );
  }

  /**
   * `SEL(g, p, ADR(x))^`: a standard SEL/MUX selecting a pointer or REF_TO
   * has its declared type (the library declares ANY), a REF_TO input's when
   * there is one, whatever the input order. Undefined for ADR-only or refused.
   */
  private selectionResultAccessType(
    call: Expression,
    scope: Scope,
  ): AccessType | undefined {
    if (call.kind !== "FunctionCallExpression" || call.instance !== undefined) {
      return undefined;
    }
    const name = call.functionName.toUpperCase();
    if (
      (name !== "SEL" && name !== "MUX") ||
      !this.isStandardFunctionName(name) ||
      this.refusedSelections.has(call)
    ) {
      return undefined;
    }
    return this.selectedPointerType(
      stripEnEno([...call.arguments]).slice(1),
      scope,
    );
  }

  /** The pointer or REF_TO type SEL/MUX `inputs` select (a REF_TO input's first). */
  private selectedPointerType(
    inputs: readonly Argument[],
    scope: Scope,
  ): AccessType | undefined {
    const userAdr = this.findUserFunction("ADR") !== undefined;
    let pointer: AccessType | undefined;
    for (const arg of inputs) {
      if (arg.isOutput || isAdrCall(arg.value, userAdr)) continue;
      if (
        unparenthesized(arg.value).kind !== "RefExpression" &&
        this.selectionPointerSignature(arg.value, scope) === undefined
      ) {
        continue;
      }
      let type = this.selectionAccessType(arg.value, scope);
      if (type === undefined) continue;
      // A REFERENCE TO a pointer is used as the pointer
      const levels = accessLevels(type);
      if (levels[0] === "reference_to" && levels.length > 1) {
        type = {
          ...type,
          referenceKind: levels[1]!,
          referenceChain: levels.slice(1),
        };
      }
      const kind = accessLevels(type)[0];
      if (kind === "ref_to") return type;
      if (kind === "pointer_to") pointer ??= type;
    }
    return pointer;
  }

  /** Variables already checked by refuseReferenceToCaret. */
  private checkedReferenceCarets = new WeakSet<VariableExpression>();

  /**
   * `rr^` with `rr` a REFERENCE TO: the reference is dereferenced
   * implicitly, so `^` names nothing (the C++ has no such operator).
   */
  private refuseReferenceToCaret(
    expr: VariableExpression,
    symbol: AnySymbol,
  ): void {
    if (this.checkedReferenceCarets.has(expr)) return;
    this.checkedReferenceCarets.add(expr);
    if (symbol.kind !== "variable") return;
    const type = (symbol.declaration as VarDeclaration | undefined)?.type;
    if (
      type?.referenceKind !== "reference_to" ||
      (type.referenceChain?.length ?? 1) !== 1 ||
      type.arrayDimensions !== undefined ||
      // A REFERENCE TO a pointer alias: `^` dereferences the pointer it reaches.
      this.pointerAliasTarget(type.name) !== undefined
    ) {
      return;
    }
    const first = expr.accessChain?.[0];
    const caret =
      first !== undefined
        ? first.kind === "dereference"
        : expr.isDereference &&
          expr.fieldAccess.length === 0 &&
          expr.subscripts.length === 0;
    if (!caret) return;
    this.addError(
      `'${expr.name}' is a REFERENCE TO, dereferenced implicitly: '^' does not apply to it`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
  }

  /**
   * `**` is EXPT (IEC 61131-3 Table 29): its base is ANY_REAL and its exponent
   * ANY_NUM, and a bit string is not a number. `w ** 2` builds as a number: a
   * warning by default, an error under iec-3 and --strict, as EXPT(w, 2) is.
   */
  private checkPowerOperands(
    expr: BinaryExpression,
    leftType: IECType | undefined,
    rightType: IECType | undefined,
  ): void {
    const sides: Array<[Expression, IECType | undefined, string]> = [
      [expr.left, leftType, "base"],
      [expr.right, rightType, "exponent"],
    ];
    for (const [side, type, role] of sides) {
      if (type?.typeKind !== "elementary") continue;
      const name = this.aliasBase((type as ElementaryType).name).toUpperCase();
      if (BIT_STRING_BITS[name] === undefined) continue;
      const message =
        role === "base"
          ? `The base of ** is ANY_REAL (IEC 61131-3 Table 29 note f), not ${name}: a bit string is not a number; convert it with ${name}_TO_DINT, ${name}_TO_REAL or the like`
          : `The exponent of ** is ANY_NUM (IEC 61131-3 Table 29), not ${name}: a bit string is not a number; convert it with ${name}_TO_DINT or the like`;
      const { startLine, startCol, file } = side.sourceSpan;
      if (this.strict || this.inOutErrors) {
        this.addError(message, startLine, startCol, file);
        // Stored, it is not refused again at the same place as a conversion
        if (role === "base") this.refusedPowers.add(expr);
      } else {
        this.addWarning(message, startLine, startCol, file);
      }
    }
  }

  /** `w ** 2` refused for its bit-string base (checkPowerOperands). */
  private refusedPowers = new WeakSet<BinaryExpression>();

  /**
   * Infer type of a binary expression.
   */
  private inferBinaryType(
    expr: BinaryExpression,
    scope: Scope,
  ): IECType | undefined {
    // An operand needs an elementary value: not a STRUCT or FB global
    this.settleValueBesideNonElementaryGlobal(expr.left, scope);
    this.settleValueBesideNonElementaryGlobal(expr.right, scope);
    // `u = LK`: a bare value compared with an enumeration is that enumeration's
    if (expr.operator === "=" || expr.operator === "<>") {
      for (const [one, other] of [
        [expr.left, expr.right],
        [expr.right, expr.left],
      ] as const) {
        this.settleBareValue(one, this.contextTypeNameOf(other, scope), scope);
      }
    }
    if (expr.operator === "+" || expr.operator === "-") {
      // The operands of a + / - chain are checked with it, as one chain
      for (let side of [expr.left, expr.right]) {
        while (side.kind === "ParenthesizedExpression") side = side.expression;
        if (
          side.kind === "BinaryExpression" &&
          (side.operator === "+" || side.operator === "-")
        ) {
          this.innerChainNodes.add(side);
        }
      }
    }
    if (COMPARISON_OPS.has(expr.operator) && this.currentFBName !== undefined) {
      this.thisOperandAsAddress(unparenthesized(expr.left));
      this.thisOperandAsAddress(unparenthesized(expr.right));
    }
    let leftType = this.resolveExprType(expr.left, scope);
    let rightType = this.resolveExprType(expr.right, scope);
    // `p * 2 = 1.5`, `(r + 0) AND 1`: the operand's refusal is the only error
    if (
      this.holdsRefusedReferenceArithmetic(expr.left) ||
      this.holdsRefusedReferenceArithmetic(expr.right)
    ) {
      return undefined;
    }
    if (
      (REFERENCE_ARITHMETIC_OPS.has(expr.operator) &&
        this.refuseReferenceArithmetic(expr, scope)) ||
      (ARRAY_REFUSING_OPERATORS.has(expr.operator) &&
        this.refuseArrayOperand(expr.operator, [expr.left, expr.right], scope))
    ) {
      return undefined;
    }
    if (
      ORDERING_OPS.has(expr.operator) &&
      this.refuseReferenceOrdering(expr, scope)
    ) {
      return undefined;
    }
    // `w = NOT 16#00F0`: the NOT takes the other operand's type
    if (COMPARISON_OPS.has(expr.operator)) {
      if (this.typeNotFromExpected(expr.left, rightType)) {
        leftType = expr.left.resolvedType;
      } else if (this.typeNotFromExpected(expr.right, leftType)) {
        rightType = expr.right.resolvedType;
      }
    }
    delete expr.comparesReferences;
    if (
      COMPARISON_OPS.has(expr.operator) &&
      // `(r) = (q)`: parentheses keep the operand
      (this.isReferenceItself(unparenthesized(expr.left), scope) ||
        this.isReferenceItself(unparenthesized(expr.right), scope))
    ) {
      expr.comparesReferences = true;
    }
    if (
      COMPARISON_OPS.has(expr.operator) &&
      expr.comparesReferences !== true &&
      this.refuseComparedInstance(expr.operator, [expr.left, expr.right], scope)
    ) {
      return undefined;
    }
    if (
      COMPARISON_OPS.has(expr.operator) &&
      this.refuseAddressComparedWithValue(expr, leftType, rightType, scope)
    ) {
      return undefined;
    }
    if (
      (expr.operator === "=" || expr.operator === "<>") &&
      this.refuseUnrelatedAddressComparison(expr, scope)
    ) {
      return undefined;
    }
    if (COMPARISON_OPS.has(expr.operator)) {
      this.markAddressComparison(expr, scope);
      this.widenComparedConstants(expr, leftType, rightType);
    }
    delete expr.compareAs;
    delete expr.compareByValue;
    if (COMPARISON_OPS.has(expr.operator)) {
      this.checkMixedSignComparison(expr);
    }
    delete expr.addressArithmetic;
    delete expr.xwordNumberBalance;
    if (
      (expr.operator === "+" || expr.operator === "-") &&
      [expr.left, expr.right].some((e) => this.isAddressOperand(e, scope))
    ) {
      expr.addressArithmetic = true;
    }

    if (["AND", "OR", "XOR"].includes(expr.operator)) {
      for (const side of [expr.left, expr.right]) {
        const inner = unparenthesized(side);
        const info = this.pointerOperandInfo(inner, scope);
        if (info.pointerish) {
          this.addError(
            `A ${expr.operator} operand is a pointer or an address; a bit operator takes a bit string or BOOL`,
            side.sourceSpan.startLine,
            side.sourceSpan.startCol,
            side.sourceSpan.file,
          );
          return undefined;
        }
      }
    }
    if (this.refuseTemporalOperands(expr, scope)) return undefined;
    if (this.refuseTable35Operands(expr, scope)) return undefined;
    this.checkTemporalComparison(expr, scope);
    this.requireStructCompare(expr, leftType, rightType, scope);

    if (leftType === undefined || rightType === undefined) {
      // `p^ = 'b'`: a dereferenced CHAR or WCHAR takes a one-character literal
      // as that character; a string operand is refused as for a CHAR variable
      const [deref, other, otherType] =
        leftType === undefined
          ? [expr.left, expr.right, rightType]
          : [expr.right, expr.left, leftType];
      const accessed = this.accessedElementaryType(deref, scope);
      // `ps^ + b`, `ps^ = 1`: a dereferenced STRING beside a value of no
      // string type is refused as a STRING variable is.
      if (
        accessed !== undefined &&
        this.stringKindOf(accessed) !== undefined &&
        otherType?.typeKind === "elementary" &&
        this.stringKindOf(otherType) === undefined &&
        !isGenericGroupType(otherType)
      ) {
        this.refuseStringOperands(
          expr,
          leftType ?? accessed,
          rightType ?? accessed,
          scope,
        );
        return undefined;
      }
      const derefChar = this.charTypeOf(accessed);
      if (
        derefChar !== undefined &&
        !this.adaptCharLiteral(other, derefChar) &&
        otherType?.typeKind === "elementary" &&
        isStringBase(this.aliasBase((otherType as ElementaryType).name))
      ) {
        this.inferCharBinaryType(
          expr,
          leftType ?? accessed!,
          rightType ?? accessed!,
        );
      }
      // `ps^ + 'x'`: a dereferenced STRING or WSTRING is refused as a variable is
      if (
        this.stringKindOf(accessed) !== undefined &&
        (otherType !== undefined ||
          this.stringKindOf(this.accessedElementaryType(other, scope)) !==
            undefined)
      ) {
        const otherAccessed =
          otherType ?? this.accessedElementaryType(other, scope)!;
        const [l, r] =
          leftType === undefined
            ? [accessed!, otherAccessed]
            : [otherAccessed, accessed!];
        if (this.refuseStringOperands(expr, l, r, scope)) return undefined;
      }
      // `p^ MOD i`: an operand with no expression type is judged by its reads
      if (expr.operator === "MOD") {
        this.refuseRealMod(expr, leftType, rightType, scope);
      }
      // `b := pb^ + b`: --strict arithmetic on the BYTE a pointer reaches
      const l = leftType ?? this.accessedElementaryType(expr.left, scope);
      const r = rightType ?? this.accessedElementaryType(expr.right, scope);
      if (
        this.strict &&
        STRICT_ARITHMETIC_OPS.has(expr.operator) &&
        expr.addressArithmetic !== true &&
        l !== undefined &&
        r !== undefined
      ) {
        this.checkStrictArithmetic(expr, l, r);
      }
      return undefined;
    }

    // CHAR and WCHAR: compared only with their own type, no arithmetic.
    const leftChar = this.charTypeOf(leftType);
    const rightChar = this.charTypeOf(rightType);
    if (leftChar !== undefined || rightChar !== undefined) {
      if (this.adaptCharLiteral(expr.right, leftChar)) {
        rightType = expr.right.resolvedType!;
      } else if (this.adaptCharLiteral(expr.left, rightChar)) {
        leftType = expr.left.resolvedType!;
      }
      return this.inferCharBinaryType(expr, leftType, rightType);
    }

    if (this.refuseStringOperands(expr, leftType, rightType, scope)) {
      return undefined;
    }
    // `lrv < 2 ** 40 / 3`, `x + 2 ** 40 / 3`: beside a REAL, a power is real
    if (expr.operator !== "**") {
      if (this.isRealTarget(leftType)) this.markRealPowers(expr.right);
      if (this.isRealTarget(rightType)) this.markRealPowers(expr.left);
    }

    if (
      (expr.operator === "+" || expr.operator === "-") &&
      !this.innerChainNodes.has(expr)
    ) {
      this.refuseAddressArithmetic(expr, scope);
    }
    // `pb + 1` moves an address: no arithmetic on the BYTE it points to.
    if (
      this.strict &&
      STRICT_ARITHMETIC_OPS.has(expr.operator) &&
      expr.addressArithmetic !== true
    ) {
      this.checkStrictArithmetic(expr, leftType, rightType);
    }
    if (expr.operator === "**")
      this.checkPowerOperands(expr, leftType, rightType);
    // The result of arithmetic on an enumeration has no type to check further.
    if (this.checkEnumOperands(expr, leftType, rightType)) return undefined;
    if (expr.operator === "MOD") {
      this.refuseRealMod(expr, leftType, rightType, scope);
      // MOD's operands are integers: a `**` there is an exact integer power
      // in its own type, unless a target already widened it
      for (const [side, t] of [
        [expr.left, leftType],
        [expr.right, rightType],
      ] as const) {
        if (t?.typeKind === "elementary" && this.isIntegerType(t)) {
          this.markIntegerPowers(
            side,
            this.aliasBase((t as ElementaryType).name).toUpperCase(),
            true,
          );
        }
      }
    }

    let type: IECType | undefined;

    // Comparison operators always return BOOL
    if (["=", "<>", "<", ">", "<=", ">="].includes(expr.operator)) {
      this.refuseMixedStringComparison(expr, leftType, rightType);
      this.checkInterfaceComparison(expr, leftType, rightType);
      type = ELEMENTARY_TYPES["BOOL"];
    }
    // Logical operators return BOOL
    else if (["AND", "OR", "XOR"].includes(expr.operator)) {
      if (this.refuseLogicalOperandKinds(expr, leftType, rightType)) {
        return undefined;
      }
      this.refuseIntegerBitwise(expr, leftType, rightType);
      delete expr.computeAs;
      // Untyped constants only: typed by context, as before (BOOL here)
      // An untyped constant takes the type of the other operand when that is
      // an integer or a bit string (BOOL included); otherwise as before
      const ordinal = (t: IECType): boolean =>
        this.isIntegerType(t) ||
        (t.typeKind === "elementary" &&
          (STRICT_BIT_STRINGS.has(this.aliasBase((t as ElementaryType).name)) ||
            this.aliasBase((t as ElementaryType).name) === "BOOL"));
      type = this.isUntypedBitConstant(expr)
        ? ELEMENTARY_TYPES["BOOL"]
        : this.isUntypedBitConstant(expr.left) && ordinal(rightType)
          ? rightType
          : this.isUntypedBitConstant(expr.right) && ordinal(leftType)
            ? leftType
            : (this.bitwiseResultType(leftType, rightType) ??
              ELEMENTARY_TYPES["BOOL"]);
      // Mixed signedness: C++ computes in the widened type, not by its promotion
      const widened =
        this.isIntegerType(leftType) && this.isIntegerType(rightType)
          ? this.mixedSignCommonType(leftType, rightType)
          : undefined;
      if (widened !== undefined && type === widened) {
        expr.computeAs = (widened as ElementaryType).name.toUpperCase();
      }
      // A signed integer with a BYTE or WORD of its width: computed in that
      // bit string (C++ would promote both to int and keep the sign)
      if (
        type !== undefined &&
        type.typeKind === "elementary" &&
        ["BYTE", "WORD"].includes(
          this.aliasBase((type as ElementaryType).name).toUpperCase(),
        ) &&
        [
          [expr.left, leftType],
          [expr.right, rightType],
        ].some(
          ([e, t]) =>
            !this.isUntypedBitConstant(e as Expression) &&
            (t as IECType).typeKind === "elementary" &&
            ["SINT", "INT", "DINT", "LINT"].includes(
              this.aliasBase(
                (t as IECType as ElementaryType).name,
              ).toUpperCase(),
            ),
        ) &&
        [leftType, rightType].some(
          (t) =>
            t.typeKind === "elementary" &&
            STRICT_BIT_STRINGS.has(this.aliasBase((t as ElementaryType).name)),
        )
      ) {
        expr.computeAs = (type as ElementaryType).name.toUpperCase();
      }
      const names = [leftType, rightType].map((t) =>
        t.typeKind === "elementary"
          ? this.aliasBase((t as ElementaryType).name)
          : "",
      );
      if (
        names.includes("LINT") &&
        names.includes("ULINT") &&
        !this.strict &&
        !this.inOutErrors
      ) {
        this.addWarning(
          `LINT and ULINT have no common integer type: ${expr.operator} of them is ${article("LINT")} LINT`,
          expr.sourceSpan.startLine,
          expr.sourceSpan.startCol,
          expr.sourceSpan.file,
        );
      }
    }
    // IEC 61131-3 table 30 date/time arithmetic (int64_t in C++):
    //   DT/DATE/TOD - DT/DATE/TOD = TIME
    //   DT/DATE/TOD ± TIME       = DT/DATE/TOD
    // An alias operand (`TYPE MyDate : DATE`) counts as its base.
    else if (
      ["+", "-"].includes(expr.operator) &&
      isDateTimeArithmetic(
        this.elementaryAliasBase(leftType),
        this.elementaryAliasBase(rightType),
        expr.operator,
      )
    ) {
      type = resolveDateTimeArithmetic(
        this.elementaryAliasBase(leftType),
        this.elementaryAliasBase(rightType),
        expr.operator,
      );
    }
    // TOD or DT MOD a TIME: the time within that period, of the instant's type
    else if (expr.operator === "MOD" && this.temporalPeriodMod(expr, scope)) {
      type = leftType;
    }
    // A TIME or LTIME times a number, in either order, is the duration (Table 35)
    else if (
      expr.operator === "*" &&
      this.durationTimesNumber(leftType, rightType) !== undefined
    ) {
      type = this.durationTimesNumber(leftType, rightType);
    }
    // Arithmetic operators return the "wider" type
    else if (["+", "-", "*", "/", "MOD", "**"].includes(expr.operator)) {
      type =
        expr.addressArithmetic === true && this.isAddressValue(expr, scope)
          ? ELEMENTARY_TYPES["__XWORD"]
          : (this.xwordOffsetType(expr, leftType, rightType) ??
            this.numberBesideLongTemporal(expr, leftType, rightType) ??
            this.untypedWithBitString(expr, leftType, rightType) ??
            this.untypedWithInteger(expr, leftType, rightType) ??
            getCommonType(leftType, rightType) ??
            leftType);
    } else {
      type = leftType;
    }

    if (type) expr.resolvedType = type;
    return type;
  }

  /**
   * ADD or SUB of a date or time, and the typed names of IEC 61131-3 Table 35
   * with no runtime helper (`ADD_TOD_TIME`, `SUB_LDT_LDT`, ...): a call of a
   * row is built as `+` / `-` and has the operator's type. The result type
   * when the call is one; a typed name given other arguments is refused.
   */
  private temporalArithmeticCall(
    expr: FunctionCallExpression,
    nameUpper: string,
  ): IECType | undefined {
    delete expr.temporalWidenLeft;
    const typed = TABLE35_FUNCTIONS.get(nameUpper);
    if (typed === undefined && nameUpper !== "ADD" && nameUpper !== "SUB") {
      return undefined;
    }
    if (expr.instance || this.findUserFunction(nameUpper)) return undefined;
    // A library FUNCTION of the name is that FUNCTION
    const declared = this.symbolTables.lookupFunction(nameUpper);
    if (
      declared !== undefined &&
      declared.libraryName !== STD_FUNCTIONS_LIBRARY
    ) {
      return undefined;
    }
    if (this.ownMethod(nameUpper)) return undefined;
    const args = stripEnEno(expr.arguments);
    const named = (n: string): Argument | undefined =>
      args.find((a) => a.name?.toUpperCase() === n);
    const [in1, in2] = args.every((a) => a.name === undefined)
      ? [args[0], args[1]]
      : [named("IN1"), named("IN2")];
    const shape =
      args.length === 2 &&
      !args.some((a) => a.isOutput) &&
      in1 !== undefined &&
      in2 !== undefined;
    const nameOf = (a: Argument | undefined): string | undefined => {
      const t = a?.value.resolvedType;
      return t?.typeKind === "elementary"
        ? canonicalElementaryName(this.aliasBase((t as ElementaryType).name))
        : undefined;
    };
    const n1 = nameOf(in1);
    const n2 = nameOf(in2);
    if (typed === undefined) {
      // Overloaded ADD / SUB: a row by the operands' short kinds
      const operator = nameUpper === "ADD" ? "+" : "-";
      // A date or time with no row: the rows the name has
      const refuse = (given: string): undefined => {
        if (this.table35Refused.has(expr)) return undefined;
        this.table35Refused.add(expr);
        const rows = TABLE35_OVERLOADED_ROWS.filter(
          (r) => r.operator === operator,
        ).map((r) => `${r.in1} ${operator} ${r.in2}`);
        const list = `${rows.slice(0, -1).join(", ")} or ${rows[rows.length - 1]!}`;
        this.addError(
          `'${nameUpper}' has no IEC 61131-3 Table 35 row for ${given}; with a date or time it takes ${list} (or their long forms)`,
          expr.sourceSpan.startLine,
          expr.sourceSpan.startCol,
          expr.sourceSpan.file,
        );
        return undefined;
      };
      if (!shape) {
        const kinds = args.map((a) => nameOf(a));
        // SUB takes two inputs: its argument count is refused on its own
        if (
          nameUpper === "ADD" &&
          args.length > 2 &&
          !args.some((a) => a.isOutput) &&
          kinds.some((k) => k !== undefined && SHORT_TEMPORAL_KIND[k])
        ) {
          return refuse(`${args.length} inputs`);
        }
        return undefined;
      }
      if (n1 === undefined || n2 === undefined) return undefined;
      const k1 = SHORT_TEMPORAL_KIND[n1];
      const k2 = SHORT_TEMPORAL_KIND[n2];
      if (k1 === undefined && k2 === undefined) return undefined;
      const row = TABLE35_OVERLOADED_ROWS.find(
        (r) => r.operator === operator && r.in1 === k1 && r.in2 === k2,
      );
      if (row === undefined) {
        return refuse(
          `${typeNameUtil(in1.value.resolvedType!)} and ${typeNameUtil(in2.value.resolvedType!)}`,
        );
      }
      const kind = table35ResultKind(row);
      const long = LONG_TYPES.has(n1) || LONG_TYPES.has(n2);
      expr.durationOperator = operator;
      return ELEMENTARY_TYPES[long ? TABLE35_LONG[kind]! : kind];
    }
    // A typed name: each argument is its row's type (a long name also takes the short form)
    const accepts = (n: string | undefined, kind: string): boolean =>
      n === kind || (typed.long && n === TABLE35_LONG[kind]);
    const expected = (kind: string): string =>
      typed.long ? TABLE35_LONG[kind]! : kind;
    if (!shape) {
      if (!this.table35Refused.has(expr)) {
        this.table35Refused.add(expr);
        this.addError(
          `'${nameUpper}' takes two inputs, IN1 : ${expected(typed.in1)} and IN2 : ${expected(typed.in2)} (IEC 61131-3 Table 35)`,
          expr.sourceSpan.startLine,
          expr.sourceSpan.startCol,
          expr.sourceSpan.file,
        );
      }
      return undefined;
    }
    const wrong = [
      { arg: in1, n: n1, kind: typed.in1, param: "IN1" },
      { arg: in2, n: n2, kind: typed.in2, param: "IN2" },
    ].filter((a) => !accepts(a.n, a.kind));
    if (wrong.length > 0) {
      if (!this.table35Refused.has(expr)) {
        this.table35Refused.add(expr);
        for (const w of wrong) {
          const t = w.arg.value.resolvedType;
          const at = w.arg.value.sourceSpan;
          this.addError(
            `Argument '${w.param}' of '${nameUpper}' expects ${expected(w.kind)}, got ${t === undefined ? "a value of no known type" : typeNameUtil(t)}`,
            at.startLine,
            at.startCol,
            at.file,
          );
        }
      }
      return undefined;
    }
    const kind = table35ResultKind(typed);
    expr.durationOperator = typed.operator;
    // Both arguments short under a long name: IN1 is converted first
    if (typed.long && !LONG_TYPES.has(n1!) && !LONG_TYPES.has(n2!)) {
      expr.temporalWidenLeft = `${n1}_TO_${TABLE35_LONG[n1!]}`;
    }
    return ELEMENTARY_TYPES[typed.long ? TABLE35_LONG[kind]! : kind];
  }

  /**
   * MUL or DIV of a TIME or LTIME by a number (IEC 61131-3 Table 35, rows 10a
   * and 11a): the duration, built as `*` / `/` (a zero divisor faults). The
   * duration type when the call is one; marks it for code generation.
   */
  private durationByNumberCall(
    expr: FunctionCallExpression,
    nameUpper: string,
  ): IECType | undefined {
    delete expr.durationOperator;
    if (nameUpper !== "MUL" && nameUpper !== "DIV") return undefined;
    if (expr.instance || this.findUserFunction(nameUpper)) return undefined;
    if (this.ownMethod(nameUpper)) return undefined;
    // EN/ENO are wired around the call by code generation
    const args = stripEnEno(expr.arguments);
    if (args.length !== 2 || args.some((a) => a.isOutput)) return undefined;
    const named = (n: string): Argument | undefined =>
      args.find((a) => a.name?.toUpperCase() === n);
    const [in1, in2] = args.every((a) => a.name === undefined)
      ? [args[0], args[1]]
      : [named("IN1"), named("IN2")];
    const t1 = in1?.value.resolvedType;
    const t2 = in2?.value.resolvedType;
    if (t1?.typeKind !== "elementary" || t2?.typeKind !== "elementary") {
      return undefined;
    }
    const base = (t: IECType): string =>
      canonicalElementaryName(this.aliasBase((t as ElementaryType).name));
    if (base(t1) !== "TIME" && base(t1) !== "LTIME") {
      // A date or time elsewhere: the rows MUL and DIV have
      if (
        SHORT_TEMPORAL_KIND[base(t1)] !== undefined ||
        SHORT_TEMPORAL_KIND[base(t2)] !== undefined
      ) {
        if (!this.table35Refused.has(expr)) {
          this.table35Refused.add(expr);
          this.addError(
            `'${nameUpper}' has no IEC 61131-3 Table 35 row for ${typeNameUtil(t1)} and ${typeNameUtil(t2)}; with a date or time it takes IN1 : TIME or LTIME and IN2 : a number`,
            expr.sourceSpan.startLine,
            expr.sourceSpan.startCol,
            expr.sourceSpan.file,
          );
        }
      }
      return undefined;
    }
    if (!TABLE35_NUMBERS.has(base(t2))) {
      // The duration is right: the factor or divisor is the wrong argument
      if (!this.durationArgumentRefused.has(expr)) {
        this.durationArgumentRefused.add(expr);
        const at = in2!.value.sourceSpan;
        this.addError(
          `Argument 'IN2' of '${nameUpper}' expects ANY_NUM, got ${typeNameUtil(t2)}; ${base(t1) === "LTIME" ? "an" : "a"} ${base(t1)} is ${nameUpper === "MUL" ? "multiplied" : "divided"} by a number (IEC 61131-3 Table 35)`,
          at.startLine,
          at.startCol,
          at.file,
        );
      }
      return t1;
    }
    expr.durationOperator = nameUpper === "MUL" ? "*" : "/";
    // --strict: a bit-string factor is refused, as in `t * w`
    if (
      this.strict &&
      STRICT_BIT_STRINGS.has(base(t2)) &&
      !this.strictDurationRefused.has(expr)
    ) {
      this.strictDurationRefused.add(expr);
      this.addStrictError(
        `Arithmetic on ${base(t2)} is not allowed; convert it to an integer type first`,
        in2!.value,
      );
    }
    return t1;
  }

  /**
   * A number + or - an LTIME, LDATE, LTOD or LDT (in that type's unit, refused
   * under iec-3 and --strict by refuseTable35Operands) is of the temporal
   * type, whichever side the number is on.
   */
  private numberBesideLongTemporal(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): IECType | undefined {
    if (expr.operator !== "+" && expr.operator !== "-") return undefined;
    const name = (t: IECType): string =>
      t.typeKind === "elementary"
        ? canonicalElementaryName(this.aliasBase((t as ElementaryType).name))
        : "";
    const l = name(leftType);
    const r = name(rightType);
    if (TABLE35_NUMBERS.has(l) && TEMPORAL_ANY_NAMES.has(r)) {
      return TEMPORAL32_NAMES.has(r) ? undefined : rightType;
    }
    return undefined;
  }

  /**
   * MAX, MIN, LIMIT, the comparison functions, SEL and MUX on CHAR or WCHAR:
   * a one-character literal is that character, and every compared argument
   * is the same character type (no implicit conversion to a number).
   */
  private checkCharStdArguments(
    expr: FunctionCallExpression,
    scope?: Scope,
  ): void {
    const name = expr.functionName.toUpperCase();
    const skip = CHAR_COMPARE_FUNCTIONS.get(name);
    if (skip === undefined || this.findUserFunction(name)) return;
    if (
      this.symbolTables.lookupFunction(name) !== undefined &&
      this.symbolTables.lookupFunction(name)?.libraryName !==
        STD_FUNCTIONS_LIBRARY
    ) {
      return;
    }
    const args = stripEnEno(expr.arguments).slice(skip);
    // `EQ(p^, 'b')`: a dereference has no expression type; its declared one counts
    const charType = args
      .map((a) =>
        this.charTypeOf(
          a.value.resolvedType ??
            (scope && this.accessedElementaryType(a.value, scope)),
        ),
      )
      .find((t) => t !== undefined);
    if (charType === undefined) return;
    for (const arg of args) {
      this.adaptCharLiteral(arg.value, charType);
      const t = arg.value.resolvedType;
      if (
        t !== undefined &&
        this.charTypeOf(t) !== charType &&
        !this.reportedCharValues.has(arg.value)
      ) {
        this.reportedCharValues.add(arg.value);
        this.addError(
          `Argument of '${name}' is ${typeNameUtil(t)} where the others are ${charType}; ${charType} does not convert implicitly`,
          arg.value.sourceSpan.startLine,
          arg.value.sourceSpan.startCol,
          arg.value.sourceSpan.file,
        );
      }
    }
  }

  /**
   * A CHAR or WCHAR operand: comparison with the same character type only, and
   * no arithmetic or logic, as neither converts implicitly to a number.
   */
  private inferCharBinaryType(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): IECType | undefined {
    const fail = (message: string): undefined => {
      this.addError(
        message,
        expr.sourceSpan.startLine,
        expr.sourceSpan.startCol,
        expr.sourceSpan.file,
      );
      return undefined;
    };
    const charType = this.charTypeOf(leftType) ?? this.charTypeOf(rightType)!;
    if (!COMPARISON_OPS.has(expr.operator)) {
      return fail(`Operator '${expr.operator}' does not apply to ${charType}`);
    }
    if (this.charTypeOf(leftType) !== this.charTypeOf(rightType)) {
      fail(
        `Cannot compare ${typeNameUtil(leftType)} with ${typeNameUtil(rightType)}; a ${charType} compares only with a ${charType}`,
      );
    }
    const type = ELEMENTARY_TYPES["BOOL"]!;
    expr.resolvedType = type;
    return type;
  }

  /**
   * AND, OR or XOR with a bit-string operand (BYTE to LWORD): the wider
   * bit string of the two. Undefined otherwise (BOOL operands give BOOL).
   */
  private bitwiseResultType(
    leftType: IECType,
    rightType: IECType,
  ): IECType | undefined {
    const bits = [leftType, rightType].flatMap((t) => {
      if (t.typeKind !== "elementary") return [];
      const name = this.aliasBase((t as ElementaryType).name);
      return STRICT_BIT_STRINGS.has(name) ? [ELEMENTARY_TYPES[name]!] : [];
    });
    // A signed integer with a bit string: the wider type, the bit string
    // at equal width (INT with BYTE is an INT, DINT with DWORD a DWORD)
    if (bits.length === 1) {
      const other = STRICT_BIT_STRINGS.has(
        this.aliasBase(typeNameUtil(leftType)),
      )
        ? rightType
        : leftType;
      const otherName =
        other.typeKind === "elementary"
          ? this.aliasBase((other as ElementaryType).name).toUpperCase()
          : "";
      const signed = ELEMENTARY_TYPES[otherName];
      if (
        ["SINT", "INT", "DINT", "LINT"].includes(otherName) &&
        signed !== undefined &&
        signed.sizeBits > bits[0]!.sizeBits
      ) {
        return signed;
      }
    }
    if (bits.length > 0) {
      return bits.reduce((a, b) => (b.sizeBits > a.sizeBits ? b : a));
    }
    // Two integers (a vendor extension): their common integer type; a signed
    // and an unsigned one take the smallest signed type holding both (Figure 11)
    if (this.isIntegerType(leftType) && this.isIntegerType(rightType)) {
      return (
        this.mixedSignCommonType(leftType, rightType) ??
        getCommonType(leftType, rightType) ??
        leftType
      );
    }
    return undefined;
  }

  /**
   * A signed and an unsigned integer: the smallest signed type wider than the
   * unsigned one and at least as wide as the signed one (SINT and USINT give
   * INT). LINT and ULINT have none: LINT. Undefined for the same signedness.
   */
  private mixedSignCommonType(a: IECType, b: IECType): IECType | undefined {
    const name = (t: IECType): string =>
      this.aliasBase((t as ElementaryType).name).toUpperCase();
    const [an, bn] = [name(a), name(b)];
    const aUnsigned = an.startsWith("U");
    if (aUnsigned === bn.startsWith("U")) return undefined;
    const bitsOf: Record<string, number> = {
      SINT: 8,
      INT: 16,
      DINT: 32,
      LINT: 64,
    };
    const [signedName, unsignedName] = aUnsigned ? [bn, an] : [an, bn];
    const need = Math.max(
      bitsOf[signedName]!,
      bitsOf[unsignedName.slice(1)]! * 2,
    );
    const fit = ["SINT", "INT", "DINT", "LINT"].find((n) => bitsOf[n]! >= need);
    return ELEMENTARY_TYPES[fit ?? "LINT"];
  }

  private isIntegerType(t: IECType): boolean {
    return (
      t.typeKind === "elementary" &&
      /^U?(SINT|INT|DINT|LINT)$/.test(
        this.aliasBase((t as ElementaryType).name),
      )
    );
  }

  /**
   * AND, OR or XOR of a date or time operand (`t AND 16#F0`): no C++ operator
   * takes it. Refused at the operator, naming the operands, instead of letting
   * the BOOL fallback report `Cannot assign BOOL to TIME`. True when refused.
   */
  private refuseLogicalOperandKinds(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): boolean {
    if (this.refusedLogicalOperands.has(expr)) return true;
    const temporal = (t: IECType): boolean =>
      t.typeKind === "elementary" &&
      TEMPORAL_ANY_NAMES.has(
        this.aliasBase((t as ElementaryType).name).toUpperCase(),
      );
    if (!temporal(leftType) && !temporal(rightType)) return false;
    this.refusedLogicalOperands.add(expr);
    this.addError(
      `Operator '${expr.operator}' does not apply to ${typeNameUtil(leftType)} and ${typeNameUtil(rightType)}; AND, OR and XOR take no date or time operand`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    return true;
  }

  /**
   * IEC 61131-3 Ed. 3 Table 31 defines AND, OR and XOR on ANY_BIT only:
   * under iec-3 and `--strict` an integer operand is refused (an untyped
   * constant beside a bit string or BOOL adapts to it).
   */
  private refuseIntegerBitwise(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): void {
    if (!this.strict && !this.inOutErrors) return;
    for (const [operand, type] of [
      [expr.left, leftType],
      [expr.right, rightType],
    ] as const) {
      // An untyped constant adapts; only a typed integer operand is refused,
      // and an inner AND/OR/XOR was refused at its own operand already
      let inner: Expression = operand;
      while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
      if (
        !this.isIntegerType(type) ||
        this.isUntypedBitConstant(operand) ||
        (inner.kind === "BinaryExpression" &&
          ["AND", "OR", "XOR"].includes(inner.operator))
      ) {
        continue;
      }
      const base = this.aliasBase(typeNameUtil(type));
      this.addError(
        `${expr.operator} takes bit strings or BOOL (ANY_BIT, IEC 61131-3 Table 31), not ${base}; convert it with ${base}_TO_WORD or the like`,
        operand.sourceSpan.startLine,
        operand.sourceSpan.startCol,
        operand.sourceSpan.file,
      );
      return;
    }
  }

  /**
   * An untyped integer constant, or AND/OR/XOR/NOT of such constants only
   * (`16#F0 OR 16#0F`, `1 AND 0`): its type comes from where it is used.
   */
  /**
   * The type of AND/OR/XOR called with typed arguments of different integer
   * or bit-string types: the one the infix operators give, folded left to
   * right (an untyped constant adapts). Undefined when they agree.
   */
  private bitwiseCallType(args: Argument[]): IECType | undefined {
    const typed = args
      .filter((a) => !this.isUntypedBitConstant(a.value))
      .map((a) => a.value.resolvedType);
    if (typed.length < 2 || typed.some((t) => t === undefined)) {
      return undefined;
    }
    const types = typed as IECType[];
    const first = types[0]!;
    const name = (t: IECType): string => typeNameUtil(t).toUpperCase();
    if (types.every((t) => name(t) === name(first))) return undefined;
    let result: IECType | undefined = first;
    for (const t of types.slice(1)) {
      result = result && this.bitwiseResultType(result, t);
    }
    return result;
  }

  /**
   * SHL, SHR, ROL and ROR take a bit string (ANY_BIT, IEC 61131-3 Table 30).
   * A signed integer IN is refused under iec-3 and --strict. By default SHL
   * and SHR of one stay the vendor extension (SHR arithmetic) and ROL and ROR
   * rotate it as the bit string of its width, each with a warning.
   */
  private checkSignedShiftOperand(
    expr: FunctionCallExpression,
    nameUpper: string,
  ): void {
    if (!["SHL", "SHR", "ROL", "ROR"].includes(nameUpper)) return;
    if (this.signedShiftChecked.has(expr)) return;
    const args = stripEnEno(expr.arguments);
    const arg =
      args.find((a) => a.name?.toUpperCase() === "IN") ??
      (args[0]?.name === undefined ? args[0] : undefined);
    if (
      arg !== undefined &&
      this.noteNegativeRotate(expr, arg.value, nameUpper)
    ) {
      this.signedShiftChecked.add(expr);
      return;
    }
    const type = arg?.value.resolvedType;
    if (arg === undefined || type?.typeKind !== "elementary") return;
    const base = this.aliasBase((type as ElementaryType).name).toUpperCase();
    const bits = SIGNED_SHIFT_BIT_STRING[base];
    if (bits === undefined || this.isUntypedBitConstant(arg.value)) return;
    this.signedShiftChecked.add(expr);
    const { startLine, startCol, file } = arg.value.sourceSpan;
    if (this.strict || this.inOutErrors) {
      this.addError(
        `${nameUpper} takes a bit string (ANY_BIT, IEC 61131-3 Table 30), not ${base}; convert it with ${base}_TO_${bits}`,
        startLine,
        startCol,
        file,
      );
    } else if (nameUpper === "ROL" || nameUpper === "ROR") {
      this.addWarning(
        `${nameUpper} takes a bit string (ANY_BIT, IEC 61131-3 Table 30): the ${base} is rotated as ${article(bits)} ${bits}`,
        startLine,
        startCol,
        file,
      );
    } else if (
      !this.knownNonNegative(arg.value) ||
      (nameUpper === "SHL" && this.constantShlNegative(args, bits))
    ) {
      // A shift of a non-negative constant is that of its bit string, unless SHL sets the sign bit
      this.addWarning(
        nameUpper === "SHL"
          ? `SHL takes a bit string (ANY_BIT, IEC 61131-3 Table 30): the ${base} is shifted as ${article(bits)} ${bits} and read back as ${article(base)} ${base}`
          : `SHR takes a bit string (ANY_BIT, IEC 61131-3 Table 30): the ${base} is shifted arithmetically (its sign bit is copied in), not as ${article(bits)} ${bits}`,
        startLine,
        startCol,
        file,
      );
    }
  }

  /**
   * ROL/ROR of a negative untyped integer constant (`ROL(-2, 1)`): no bit
   * string (Table 30). Noted here, reported once the width it is rotated in
   * is known (reportNegativeRotates). True when noted.
   */
  private noteNegativeRotate(
    call: FunctionCallExpression,
    value: Expression,
    nameUpper: string,
  ): boolean {
    if (nameUpper !== "ROL" && nameUpper !== "ROR") return false;
    if (this.untypedConstantKind(value) !== "INT") return false;
    const v = this.constantIntegerValue(value);
    if (v === undefined || v >= 0n) return false;
    this.negativeRotates.push({ call, value, nameUpper, v });
    return true;
  }

  /** The calls noteNegativeRotate noted, reported at the end of check(). */
  private negativeRotates: Array<{
    call: FunctionCallExpression;
    value: Expression;
    nameUpper: string;
    v: bigint;
  }> = [];

  /**
   * Each noted negative rotation, naming the width it is rotated in: its
   * target's (markConstantRotate) or, with no target or one it does not fit,
   * a WORD. A warning by default, an error under iec-3 and --strict.
   */
  private reportNegativeRotates(): void {
    for (const { call, value, nameUpper, v } of this.negativeRotates) {
      const width = call.rotateWidth ?? "WORD";
      const message = `${nameUpper} takes a bit string (ANY_BIT, IEC 61131-3 Table 30), not the negative constant ${v}: it is rotated as its two's complement in ${article(width)} ${width}`;
      const { startLine, startCol, file } = value.sourceSpan;
      if (this.strict || this.inOutErrors) {
        this.addError(message, startLine, startCol, file);
      } else {
        this.addWarning(message, startLine, startCol, file);
      }
    }
    this.negativeRotates = [];
  }

  /** `e` is an integer constant (a named one too) of a value of zero or more. */
  private knownNonNegative(e: Expression): boolean {
    const v = this.knownIntegerValue(e);
    return v !== undefined && v >= 0n;
  }

  /** The value of integer constant `e` (a named one too), if known. */
  private knownIntegerValue(e: Expression): bigint | undefined {
    const bare = unparenthesized(e);
    const scope = this.lastResolvedScope;
    return (
      this.constantIntegerValue(bare) ??
      (bare.kind === "LiteralExpression" &&
      typeof bare.value === "number" &&
      Number.isInteger(bare.value)
        ? BigInt(bare.value)
        : undefined) ??
      (bare.kind === "VariableExpression" && scope !== undefined
        ? this.foldIntegerConstant(bare, scope, 0)
        : undefined)
    );
  }

  /**
   * SHL(IN, N) with both constant: true when the result, shifted as bit string
   * `bits` and read back signed, is negative (`SHL(INT#16#4000, 1)` = -32768).
   */
  private constantShlNegative(args: Argument[], bits: string): boolean {
    const inArg =
      args.find((a) => a.name?.toUpperCase() === "IN") ??
      (args[0]?.name === undefined ? args[0] : undefined);
    const nArg =
      args.find((a) => a.name?.toUpperCase() === "N") ??
      (args[1]?.name === undefined ? args[1] : undefined);
    const width = BIT_STRING_BITS[bits];
    if (inArg === undefined || nArg === undefined || width === undefined) {
      return false;
    }
    const value = this.knownIntegerValue(inArg.value);
    const n = this.knownIntegerValue(nArg.value);
    if (value === undefined || n === undefined || n < 0n) return false;
    if (n >= BigInt(width)) return false;
    return BigInt.asIntN(width, value << n) < 0n;
  }

  /** SHL/SHR/ROL/ROR calls checkSignedShiftOperand reported. */
  private signedShiftChecked = new WeakSet<FunctionCallExpression>();

  /** The functional AND/OR/XOR/NOT counterpart of refuseIntegerBitwise (Table 31). */
  private refuseIntegerBitwiseCall(
    expr: FunctionCallExpression,
    nameUpper: string,
  ): void {
    if (!this.strict && !this.inOutErrors) return;
    if (!["AND", "OR", "XOR", "NOT"].includes(nameUpper)) return;
    for (const arg of stripEnEno(expr.arguments)) {
      const type = arg.value.resolvedType;
      // An inner AND/OR/XOR/NOT was refused at its own operand already
      let inner: Expression = arg.value;
      while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
      if (
        !type ||
        !this.isIntegerType(type) ||
        this.isUntypedBitConstant(arg.value) ||
        (inner.kind === "BinaryExpression" &&
          ["AND", "OR", "XOR"].includes(inner.operator)) ||
        (inner.kind === "UnaryExpression" && inner.operator === "NOT") ||
        (inner.kind === "FunctionCallExpression" &&
          ["AND", "OR", "XOR", "NOT"].includes(
            inner.functionName.toUpperCase(),
          ))
      ) {
        continue;
      }
      const base = this.aliasBase(typeNameUtil(type));
      this.addError(
        `${nameUpper} takes bit strings or BOOL (ANY_BIT, IEC 61131-3 Table 31), not ${base}; convert it with ${base}_TO_WORD or the like`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
      return;
    }
  }

  private isUntypedBitConstant(expr: Expression): boolean {
    if (this.untypedConstantKind(expr) === "INT") return true;
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.isUntypedBitConstant(expr.expression);
      case "UnaryExpression":
        return (
          expr.operator === "NOT" && this.isUntypedBitConstant(expr.operand)
        );
      case "BinaryExpression":
        return (
          ["AND", "OR", "XOR"].includes(expr.operator) &&
          this.isUntypedBitConstant(expr.left) &&
          this.isUntypedBitConstant(expr.right)
        );
      default:
        return false;
    }
  }

  /**
   * `dw / 86400`, `3 + w`: an untyped integer constant with a bit string
   * (BYTE, WORD, DWORD, LWORD) takes its type. Undefined otherwise.
   */
  private untypedWithBitString(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): IECType | undefined {
    if (expr.operator === "**") return undefined;
    const bitString = (t: IECType): boolean =>
      t.typeKind === "elementary" &&
      STRICT_BIT_STRINGS.has(this.aliasBase((t as ElementaryType).name));
    if (this.untypedConstantKind(expr.left) === "INT" && bitString(rightType)) {
      return rightType;
    }
    if (this.untypedConstantKind(expr.right) === "INT" && bitString(leftType)) {
      return leftType;
    }
    return undefined;
  }

  /**
   * `si + 3`: an untyped integer constant beside a typed integer operand
   * takes that operand's type when its value fits it; undefined otherwise.
   */
  /**
   * `xw + n`, `n + xw` or `xw - n` with `xw` an `__XWORD` (an address) and `n`
   * an integer or bit string that is no `__XWORD`: still an address. `xw * n`,
   * `xw / n`, `xw MOD n` and `n - xw` are a ULINT.
   */
  private xwordOffsetType(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): IECType | undefined {
    const xword = (t: IECType): boolean =>
      t.typeKind === "elementary" &&
      this.aliasBase((t as ElementaryType).name).toUpperCase() === "__XWORD";
    const offset = (t: IECType): boolean =>
      !xword(t) &&
      (this.isIntegerType(t) ||
        (t.typeKind === "elementary" &&
          STRICT_BIT_STRINGS.has(
            this.aliasBase((t as ElementaryType).name).toUpperCase(),
          )));
    // An address difference (`ADR(x) - ADR(y)`) is an offset, no address
    const address = (e: Expression, t: IECType): boolean =>
      xword(t) && !this.isAddressOffset(e);
    const left = address(expr.left, leftType) && offset(rightType);
    const right = address(expr.right, rightType) && offset(leftType);
    if (expr.operator === "+" && (left || right)) {
      return ELEMENTARY_TYPES["__XWORD"];
    }
    if (expr.operator === "-" && left) return ELEMENTARY_TYPES["__XWORD"];
    // `xw * 2`, `xw MOD 4`, `10 - xw`: a 64-bit number, no address
    // Only an __XWORD variable: ADR(x) * 2 and (p - q) * 2 are checked as before
    const variable = (e: Expression, t: IECType): boolean =>
      xword(t) &&
      unparenthesized(e).kind === "VariableExpression" &&
      !this.isPointerRead(unparenthesized(e));
    const number =
      (variable(expr.left, leftType) && offset(rightType)) ||
      (variable(expr.right, rightType) && offset(leftType));
    if (!number || !["*", "/", "MOD", "-"].includes(expr.operator)) {
      return undefined;
    }
    const was = getCommonType(leftType, rightType) ?? leftType;
    if (was.typeKind === "elementary") {
      expr.xwordNumberBalance = (was as ElementaryType).name.toUpperCase();
    }
    return ELEMENTARY_TYPES["ULINT"];
  }

  private untypedWithInteger(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): IECType | undefined {
    if (!["+", "-", "*", "/", "MOD"].includes(expr.operator)) return undefined;
    const integerName = (t: IECType): string | undefined => {
      if (t.typeKind !== "elementary") return undefined;
      const name = canonicalElementaryName((t as ElementaryType).name);
      return integerTypeRange(name) !== undefined ? name : undefined;
    };
    const adapts = (constant: Expression, typed: IECType): boolean => {
      if (this.untypedConstantKind(constant) !== "INT") return false;
      const name = integerName(typed);
      if (name === undefined) return false;
      const v = this.constantIntegerValue(constant);
      const range = integerTypeRange(name)!;
      return v !== undefined && v >= range.min && v <= range.max;
    };
    const untypedLeft = this.untypedConstantKind(expr.left) !== undefined;
    const untypedRight = this.untypedConstantKind(expr.right) !== undefined;
    if (!untypedLeft && untypedRight && adapts(expr.right, leftType)) {
      return leftType;
    }
    if (untypedLeft && !untypedRight && adapts(expr.left, rightType)) {
      return rightType;
    }
    return undefined;
  }

  /**
   * A store into a CHAR or WCHAR reached through `^` (its target has no
   * expression type): a one-character literal is that character, and a STRING,
   * WSTRING or the other character type is refused, as for a CHAR variable.
   */
  private adaptDereferencedCharStore(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): void {
    const accessed = this.accessedElementaryType(target, scope);
    const charType = this.charTypeOf(accessed);
    if (charType === undefined || this.adaptCharLiteral(value, charType)) {
      return;
    }
    const valueType = value.resolvedType;
    const valueChar = this.charTypeOf(valueType);
    // `p^ := 65`: a number into a CHAR. C++ converts it, so a warning by
    // default and an error under iec-3 and --strict, as a CHAR variable refuses.
    if (
      valueType?.typeKind === "elementary" &&
      valueChar === undefined &&
      !isStringBase(this.aliasBase((valueType as ElementaryType).name)) &&
      !isGenericGroupType(valueType) &&
      !this.reportedCharValues.has(value)
    ) {
      this.reportedCharValues.add(value);
      const message = `Cannot assign ${typeNameUtil(valueType)} to ${charType}`;
      const span = value.sourceSpan;
      if (this.strict || this.inOutErrors) {
        this.addError(message, span.startLine, span.startCol, span.file);
      } else {
        this.addWarning(message, span.startLine, span.startCol, span.file);
      }
      return;
    }
    if (
      valueType?.typeKind !== "elementary" ||
      (!isStringBase(this.aliasBase((valueType as ElementaryType).name)) &&
        (valueChar === undefined || valueChar === charType)) ||
      this.reportedCharValues.has(value)
    ) {
      return;
    }
    this.reportedCharValues.add(value);
    this.addError(
      `Cannot assign ${typeNameUtil(valueType)} to ${charType}`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
  }

  /**
   * The elementary type a variable path names through `^`, fields, PROPERTYs
   * and subscripts, TYPE aliases (`TYPE PR : POINTER TO REAL`) expanded, if
   * any.
   */
  private accessedElementaryType(
    expr: Expression,
    scope: Scope,
  ): IECType | undefined {
    if (expr.kind === "ParenthesizedExpression") {
      return this.accessedElementaryType(expr.expression, scope);
    }
    if (expr.kind !== "VariableExpression") return undefined;
    const sym = scope.lookup(expr.name);
    if (sym?.kind !== "variable" && sym?.kind !== "constant") return undefined;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return undefined;
    const type = resolveAccessType(
      this.bitAliasTarget(declared.type),
      expr,
      this.aliasedMemberLookup,
    );
    if (
      type === undefined ||
      type.arrayDimensions !== undefined ||
      (type.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    const t = ELEMENTARY_TYPES[this.aliasBase(type.name)];
    return t;
  }

  /** `accessLookup` with PROPERTYs as members and TYPE aliases expanded. */
  private readonly aliasedMemberLookup: AccessLookup = {
    field: (typeName, fieldName) => {
      const owner = this.bitAliasTarget({
        name: typeName,
        referenceKind: "none",
      }).name;
      const decl = this.memberOrPropertyLookup.field(owner, fieldName);
      return decl && { ...decl, type: this.bitAliasTarget(decl.type) };
    },
    arrayElement: (typeName) => {
      const element = this.accessLookup.arrayElement(
        this.bitAliasTarget({ name: typeName, referenceKind: "none" }).name,
      );
      return element && this.bitAliasTarget(element);
    },
  };

  /** MOD operators and calls already refused for a REAL operand. */
  private refusedRealMods = new WeakSet<Expression>();

  /**
   * MOD takes integers (ANY_INT, IEC 61131-3 Table 29): a REAL or LREAL
   * operand is refused, in every mode, as the C++ build would fail. An
   * operand's type is its expression type when known, else what it reads
   * (see realOperandName).
   */
  private refuseRealMod(
    expr: BinaryExpression,
    leftType: IECType | undefined,
    rightType: IECType | undefined,
    scope: Scope,
  ): void {
    this.refuseRealModOperands(
      expr,
      [
        [expr.left, leftType],
        [expr.right, rightType],
      ],
      scope,
    );
  }

  /** The MOD refusal for `operands` of the operator or call `at`, once each. */
  private refuseRealModOperands(
    at: Expression,
    operands: ReadonlyArray<readonly [Expression, IECType | undefined]>,
    scope: Scope,
  ): void {
    if (this.refusedRealMods.has(at)) return;
    for (const [operand, type] of operands) {
      const name = this.realOperandName(operand, type, scope);
      if (name === undefined) continue;
      this.refusedRealMods.add(at);
      this.addError(
        `MOD takes integers (ANY_INT, IEC 61131-3 Table 29), not ${name}`,
        operand.sourceSpan.startLine,
        operand.sourceSpan.startCol,
        operand.sourceSpan.file,
      );
      return;
    }
  }

  /**
   * `MOD(a, b)`, the standard function, takes integers as the operator does:
   * a REAL or LREAL argument is refused in every mode.
   */
  private refuseRealModCall(expr: FunctionCallExpression, scope: Scope): void {
    if (expr.functionName.toUpperCase() !== "MOD" || expr.instance) return;
    const fn = this.symbolTables.lookupFunction("MOD");
    if (fn !== undefined && fn.libraryName !== STD_FUNCTIONS_LIBRARY) return;
    this.refuseRealModOperands(
      expr,
      stripEnEno(expr.arguments)
        .filter((a) => !a.isOutput)
        .map((a) => [a.value, a.value.resolvedType] as const),
      scope,
    );
  }

  /**
   * "REAL" or "LREAL" when an operand's value is of that type (see
   * numericOperandKind); undefined otherwise.
   */
  private realOperandName(
    expr: Expression,
    type: IECType | undefined,
    scope: Scope,
  ): "REAL" | "LREAL" | undefined {
    const kind = this.numericOperandKind(expr, type, scope);
    return kind === "REAL" || kind === "LREAL" ? kind : undefined;
  }

  /**
   * The numeric kind of an operand: by `type` or the type already known, else
   * through parentheses, unary +/-, `+ - * /` of two known numbers, a literal,
   * a variable path read through `^` and a call result (callResultKind).
   * "INT" stands for any integer or bit string. Undefined when not known or
   * not a number.
   */
  private numericOperandKind(
    expr: Expression,
    type: IECType | undefined,
    scope: Scope,
  ): "REAL" | "LREAL" | "INT" | undefined {
    const typed = type ?? this.knownOperandType(expr, scope);
    // A generic result (`ANY_NUM` of SEL, LIMIT) is judged by its inputs
    const known =
      typed !== undefined && isGenericGroupType(typed) ? undefined : typed;
    if (known !== undefined) {
      if (known.typeKind !== "elementary") return undefined;
      const name = this.aliasBase((known as ElementaryType).name);
      if (name === "REAL" || name === "LREAL") return name;
      const t = ELEMENTARY_TYPES[canonicalElementaryName(name)];
      return t !== undefined &&
        (_isTypeInCategory(t, "ANY_INT") || _isTypeInCategory(t, "ANY_BIT"))
        ? "INT"
        : undefined;
    }
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.numericOperandKind(expr.expression, undefined, scope);
      case "UnaryExpression":
        return expr.operator === "-" || expr.operator === "+"
          ? this.numericOperandKind(expr.operand, undefined, scope)
          : undefined;
      case "BinaryExpression": {
        if (!["+", "-", "*", "/"].includes(expr.operator)) return undefined;
        const l = this.numericOperandKind(expr.left, undefined, scope);
        const r = this.numericOperandKind(expr.right, undefined, scope);
        if (l === undefined || r === undefined) return undefined;
        if (l === "LREAL" || r === "LREAL") return "LREAL";
        return l === "REAL" || r === "REAL" ? "REAL" : "INT";
      }
      case "LiteralExpression": {
        const prefix = expr.typePrefix;
        if (prefix !== undefined) {
          const t = ELEMENTARY_TYPES[prefix.toUpperCase()];
          return t === undefined
            ? undefined
            : this.numericOperandKind(expr, t, scope);
        }
        if (expr.literalType === "REAL") return "REAL";
        return expr.literalType === "INT" ? "INT" : undefined;
      }
      case "VariableExpression": {
        const t = this.accessedElementaryType(expr, scope);
        return t === undefined
          ? undefined
          : this.numericOperandKind(expr, t, scope);
      }
      case "FunctionCallExpression":
        return this.callResultKind(expr, scope);
      default:
        return undefined;
    }
  }

  /**
   * The numeric kind of a call result no typing pass set: a FUNCTION's
   * declared result, or for the standard SEL, MUX, LIMIT, MAX and MIN the
   * common kind of their selectable inputs.
   */
  private callResultKind(
    expr: FunctionCallExpression,
    scope: Scope,
  ): "REAL" | "LREAL" | "INT" | undefined {
    const name = expr.functionName;
    if (expr.instance || name.includes(".") || this.ownMethod(name)) {
      return undefined;
    }
    if (scope.lookup(name)?.kind === "variable") return undefined;
    const upper = name.toUpperCase();
    const fn = this.symbolTables.lookupFunction(upper);
    if (fn !== undefined && fn.libraryName !== STD_FUNCTIONS_LIBRARY) {
      return isGenericGroupType(fn.returnType)
        ? undefined
        : this.numericOperandKind(expr, fn.returnType, scope);
    }
    if (!["SEL", "MUX", "LIMIT", "MAX", "MIN"].includes(upper)) {
      return undefined;
    }
    const selector = upper === "SEL" ? "G" : upper === "MUX" ? "K" : undefined;
    const inputs = stripEnEno(expr.arguments).filter(
      (a, i) =>
        !a.isOutput &&
        (selector === undefined ||
          (a.name === undefined ? i > 0 : a.name.toUpperCase() !== selector)),
    );
    if (inputs.length === 0) return undefined;
    const kinds = inputs.map((a) =>
      this.numericOperandKind(a.value, undefined, scope),
    );
    if (kinds.some((k) => k === undefined)) return undefined;
    if (kinds.includes("LREAL")) return "LREAL";
    return kinds.includes("REAL") ? "REAL" : "INT";
  }

  /** + / - nodes inside a chain, checked with the chain's top node. */
  private innerChainNodes = new WeakSet<Expression>();

  /** The signed terms of a + / - chain, through parentheses. */
  private chainTerms(e: Expression): Array<{ expr: Expression; sign: number }> {
    const terms: Array<{ expr: Expression; sign: number }> = [];
    const flatten = (x: Expression, sign: number): void => {
      if (x.kind === "ParenthesizedExpression") {
        flatten(x.expression, sign);
      } else if (
        x.kind === "BinaryExpression" &&
        (x.operator === "+" || x.operator === "-")
      ) {
        flatten(x.left, sign);
        flatten(x.right, x.operator === "-" ? -sign : sign);
      } else {
        terms.push({ expr: x, sign });
      }
    };
    flatten(e, 1);
    return terms;
  }

  /** ADR(x) of the standard function, or a POINTER TO variable or element: an address. */
  private isAddressTerm(e: Expression, scope: Scope): boolean {
    if (
      e.kind === "FunctionCallExpression" &&
      e.functionName.toUpperCase() === "ADR" &&
      e.libraryFunction === undefined
    ) {
      return (
        this.ast?.functions.some((f) => f.name.toUpperCase() === "ADR") !== true
      );
    }
    if (e.kind !== "VariableExpression") return false;
    const declared = this.declaredVariableType(e, scope);
    if (
      declared === undefined ||
      pointerReadTarget(declared, e) === undefined
    ) {
      return false;
    }
    this.pointerAddressReads.add(e);
    return true;
  }

  /** POINTER TO reads met as + / - chain terms (isAddressTerm). */
  private pointerAddressReads = new WeakSet<Expression>();

  /** A POINTER TO read of a + / - chain, through parentheses: an address. */
  private readonly isPointerRead = (e: Expression): boolean => {
    let v = e;
    while (v.kind === "ParenthesizedExpression") v = v.expression;
    return this.pointerAddressReads.has(v);
  };

  /**
   * `r + 1`, `REF(x) - 4`, `r - r2`, `r * 2`, `-r`: a REF_TO is no address to
   * compute with (IEC 61131-3 has no reference arithmetic, and C++ has no
   * operator for it); a POINTER TO is only offset by + or - (`p * 2`, `-p`,
   * `NOT p` are refused). True when refused; the error is the only one for the chain.
   */
  private refuseReferenceArithmetic(
    expr: BinaryExpression | UnaryExpression,
    scope: Scope,
  ): boolean {
    const sides =
      expr.kind === "UnaryExpression"
        ? [expr.operand]
        : [expr.left, expr.right];
    // `(r + 0) * p`: the inner refusal is the only error
    if (sides.some((side) => this.holdsRefusedReferenceArithmetic(side))) {
      return false;
    }
    const reference = sides.find((side) =>
      this.isRefToValue(unparenthesized(side), scope),
    );
    // `p * 2`, `-p`, `NOT p`: a POINTER TO is only offset by + or -
    const pointer =
      expr.kind === "UnaryExpression" || POINTER_REFUSED_OPS.has(expr.operator)
        ? sides.find((side) =>
            this.isPointerToValue(unparenthesized(side), scope),
          )
        : undefined;
    const operand = reference ?? pointer;
    if (operand === undefined) return false;
    // `NOT r` is told as `r AND 1` is
    this.addError(
      expr.operator === "NOT"
        ? "A NOT operand is a pointer or an address; a bit operator takes a bit string or BOOL"
        : reference !== undefined
          ? "There is no arithmetic on a REF_TO; use a POINTER TO and ADR(...) for address arithmetic"
          : "An address can only be offset by + or - an integer",
      operand.sourceSpan.startLine,
      operand.sourceSpan.startCol,
      operand.sourceSpan.file,
    );
    this.refusedReferenceArithmetic.add(expr);
    return true;
  }

  /**
   * `r > r2`, `REF(x) <= r`, `r < p`: a REF_TO has no order, and C++ no
   * operator for it; `=` and `<>` compare, and `r > 0` compares its address
   * as an integer. True when refused, with the only error for the statement.
   */
  private refuseReferenceOrdering(
    expr: BinaryExpression,
    scope: Scope,
  ): boolean {
    const sides = [expr.left, expr.right].map(unparenthesized);
    if (sides.some((side) => this.holdsRefusedReferenceArithmetic(side))) {
      return false;
    }
    const address = (e: Expression): boolean =>
      this.isRefToValue(e, scope) ||
      this.isPointerToValue(e, scope) ||
      this.isAddressValue(e, scope);
    const operand = sides.find((side) => this.isRefToValue(side, scope));
    if (operand === undefined || !sides.every(address)) return false;
    this.addError(
      "A REF_TO has no order; compare it with = or <>, or use a POINTER TO and ADR(...) to order addresses",
      operand.sourceSpan.startLine,
      operand.sourceSpan.startCol,
      operand.sourceSpan.file,
    );
    this.refusedReferenceArithmetic.add(expr);
    return true;
  }

  /** Operators refused by refuseReferenceArithmetic and refuseReferenceOrdering. */
  private refusedReferenceArithmetic = new WeakSet<Expression>();

  /** Whether `e` is, or holds through parentheses and operators, arithmetic refuseReferenceArithmetic refused. */
  private holdsRefusedReferenceArithmetic(e: Expression): boolean {
    switch (e.kind) {
      case "ParenthesizedExpression":
        return this.holdsRefusedReferenceArithmetic(e.expression);
      case "UnaryExpression":
        return (
          this.refusedReferenceArithmetic.has(e) ||
          this.holdsRefusedReferenceArithmetic(e.operand)
        );
      case "BinaryExpression":
        return (
          this.refusedReferenceArithmetic.has(e) ||
          this.holdsRefusedReferenceArithmetic(e.left) ||
          this.holdsRefusedReferenceArithmetic(e.right)
        );
      default:
        return false;
    }
  }

  /** A REF_TO value: `REF(x)`, or a REF_TO variable, member, call result or selection (a REFERENCE TO one included). */
  private isRefToValue(e: Expression, scope: Scope): boolean {
    if (e.kind === "RefExpression") return true;
    return this.outerReferenceKind(e, scope) === "ref_to";
  }

  /** A POINTER TO variable, member, call result or selection (a REFERENCE TO one included); not ADR(...). */
  private isPointerToValue(e: Expression, scope: Scope): boolean {
    return this.outerReferenceKind(e, scope) === "pointer_to";
  }

  /** The outer level of `e`'s declared reference shape, through aliases and a REFERENCE TO. */
  private outerReferenceKind(
    e: Expression,
    scope: Scope,
  ): ReferenceKind | undefined {
    const declared = this.declaredReferenceShape(e, scope);
    if (declared === undefined) return undefined;
    const shape =
      declared.chain.length === 0
        ? this.aliasExpandedShape(declared)
        : declared;
    const chain =
      shape.chain[0] === "reference_to" ? shape.chain.slice(1) : shape.chain;
    return chain[0];
  }

  /** + / - chains refused by refuseAddressArithmetic, with the error; a store's own refusal replaces it. */
  private addressArithmeticRefused = new WeakMap<Expression, CompileError>();

  /** The declared type of the variable an access starts from. */
  private declaredVariableType(
    e: VariableExpression,
    scope: Scope,
  ): TypeReference | undefined {
    const symbol = scope.lookup(e.name);
    return symbol?.kind === "variable" ? symbol.declaration?.type : undefined;
  }

  /**
   * A + / - chain of addresses: an address is offset by + or - an integer, or
   * subtracted from another address. One taken from a value, or two added,
   * is refused.
   */
  private refuseAddressArithmetic(expr: BinaryExpression, scope: Scope): void {
    const terms = this.chainTerms(expr);
    const addresses = terms.filter((t) => this.isAddressTerm(t.expr, scope));
    const net = addresses.reduce((n, t) => n + t.sign, 0);
    if (addresses.length === 0 || net === 0 || net === 1) return;
    // `xw - ADR(y)`: an __XWORD term is an address that balances the chain
    const xwordNet = terms
      .filter(
        (t) =>
          !addresses.includes(t) &&
          t.expr.resolvedType !== undefined &&
          typeNameUtil(t.expr.resolvedType).toUpperCase() === "__XWORD",
      )
      .reduce((n, t) => n + t.sign, net);
    if (xwordNet === 0 || xwordNet === 1) return;
    const at = addresses[0]!.expr;
    this.addError(
      "An address is offset by + or - an integer, or subtracted from another address: it cannot be subtracted from a value or added to an address",
      at.sourceSpan.startLine,
      at.sourceSpan.startCol,
      at.sourceSpan.file,
    );
    this.addressArithmeticRefused.set(
      expr,
      this.errors[this.errors.length - 1]!,
    );
  }

  /**
   * An address stored into a POINTER TO a multi-byte elementary type (any
   * store path, `declared` being the store target's type): when the address
   * is known to be aligned for that type (it points to a type at least as
   * wide) and the chain's net constant offset is not a multiple of its size,
   * a dereference would be misaligned: refused. A byte address (POINTER TO
   * BYTE, PVOID, an integer, MEMCPY) is never refused.
   */
  private refuseMisalignedPointerStore(
    declared: AccessType | undefined,
    value: Expression,
    scope: Scope,
  ): void {
    if (
      declared === undefined ||
      declared.referenceKind !== "pointer_to" ||
      (declared.referenceChain?.length ?? 1) !== 1
    ) {
      return;
    }
    // A POINTER TO ARRAY or STRUCT is aligned as its elements or fields are.
    const dest =
      declared.arrayDimensions === undefined
        ? (elementarySize(declared.name) ??
          this.compositeAlignment(declared.name))
        : this.arrayAlignment(declared.elementTypeName ?? declared.name);
    if (dest === undefined || dest.bytes <= 1n) return;
    const terms = this.chainTerms(value);
    if (terms.length < 2) return;
    const addresses = terms.filter((t) => this.isAddressTerm(t.expr, scope));
    if (addresses.length !== 1 || addresses[0]!.sign !== 1) return;
    const base =
      this.pointerTargetSize(addresses[0]!.expr, scope) ??
      this.addressedAlignment(addresses[0]!.expr, scope);
    if (base === undefined || base.bytes < dest.bytes) return;
    let offset = 0n;
    for (const t of terms) {
      if (t === addresses[0]) continue;
      const v = this.foldIntegerConstant(t.expr, scope, 0);
      if (v === undefined) return;
      offset += t.sign > 0 ? v : -v;
    }
    if (offset % dest.bytes === 0n) return;
    const span = value.sourceSpan;
    const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}`;
    if (this.misalignedReported.has(key)) return;
    this.misalignedReported.add(key);
    this.addError(
      `Moving a POINTER TO ${dest.name} by ${offset} byte(s) would make its dereference misaligned; move it by a multiple of ${dest.bytes} bytes`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /**
   * The alignment of a value of type `name` (through aliases): an elementary
   * type's size, a STRUCT's widest field, a named ARRAY's element; a pointer
   * is 8. Undefined when not known here (a STRING, a library type).
   */
  private typeAlignment(
    name: string,
    depth = 0,
  ): { name: string; bytes: bigint } | undefined {
    if (depth > 16) return undefined;
    const base = this.aliasBase(name);
    const size = elementarySize(base);
    if (size !== undefined) {
      return ELEMENTARY_TYPES[base]?.sizeBits === 0 ? undefined : size;
    }
    return this.compositeAlignment(base, depth);
  }

  /** typeAlignment of an ARRAY OF `element`, named as such. */
  private arrayAlignment(
    element: string,
  ): { name: string; bytes: bigint } | undefined {
    const a = this.typeAlignment(element);
    return a === undefined
      ? undefined
      : { name: `ARRAY OF ${element.toUpperCase()}`, bytes: a.bytes };
  }

  /** typeAlignment of a STRUCT or named ARRAY TYPE this unit declares. */
  private compositeAlignment(
    name: string,
    depth = 0,
  ): { name: string; bytes: bigint } | undefined {
    const upper = name.toUpperCase();
    const def = this.ast?.types.find(
      (t) => t.name.toUpperCase() === upper,
    )?.definition;
    if (def?.kind === "ArrayDefinition") {
      const el = def.elementType;
      if ((el.referenceKind ?? "none") !== "none")
        return { name: upper, bytes: 8n };
      const a = this.typeAlignment(el.name, depth + 1);
      return a === undefined ? undefined : { name: upper, bytes: a.bytes };
    }
    if (def?.kind !== "StructDefinition" || def.fields.length === 0) {
      return undefined;
    }
    let bytes = 1n;
    for (const field of def.fields) {
      const a =
        (field.type.referenceKind ?? "none") !== "none"
          ? { bytes: 8n }
          : this.typeAlignment(field.type.name, depth + 1);
      if (a === undefined) return undefined;
      if (a.bytes > bytes) bytes = a.bytes;
    }
    return { name: upper, bytes };
  }

  /** The alignment of what `ADR(x)` addresses when `x` is an ARRAY or STRUCT. */
  private addressedAlignment(
    e: Expression,
    scope: Scope,
  ): { name: string; bytes: bigint } | undefined {
    if (
      e.kind !== "FunctionCallExpression" ||
      e.functionName.toUpperCase() !== "ADR" ||
      e.arguments.length !== 1
    ) {
      return undefined;
    }
    const operand = e.arguments[0]!.value;
    const declared = this.accessedType(operand, scope);
    if (declared === undefined || declared.referenceKind !== "none") {
      return undefined;
    }
    return this.typeAlignment(declared.elementTypeName ?? declared.name);
  }

  /** Positions already refused by refuseMisalignedPointerStore. */
  private misalignedReported = new Set<string>();

  /** The elementary type an address term points to, and its size: a POINTER TO variable or element, or ADR(x). */
  private pointerTargetSize(
    e: Expression,
    scope: Scope,
  ): { name: string; bytes: bigint } | undefined {
    if (
      e.kind === "FunctionCallExpression" &&
      e.functionName.toUpperCase() === "ADR" &&
      e.arguments.length === 1
    ) {
      const operand = e.arguments[0]!.value;
      const target = operand.resolvedType;
      if (target !== undefined) {
        return target.typeKind === "elementary"
          ? elementarySize((target as ElementaryType).name)
          : undefined;
      }
      // Unresolved (a test file's statement): the declared type it reaches
      const declared = this.accessedType(operand, scope);
      return declared !== undefined &&
        declared.referenceKind === "none" &&
        declared.arrayDimensions === undefined
        ? elementarySize(declared.name)
        : undefined;
    }
    if (e.kind !== "VariableExpression") return undefined;
    const declared = this.declaredVariableType(e, scope);
    const name =
      declared !== undefined ? pointerReadTarget(declared, e) : undefined;
    return name !== undefined ? elementarySize(name) : undefined;
  }

  /** An integer constant expression's value: literals, constants, + - * and parentheses. */
  private foldIntegerConstant(
    e: Expression,
    scope: Scope,
    depth: number,
  ): bigint | undefined {
    if (depth > 16) return undefined;
    switch (e.kind) {
      case "LiteralExpression": {
        if (e.literalType !== "INT") return undefined;
        const v = e.value;
        return typeof v === "number" && Number.isSafeInteger(v)
          ? BigInt(v)
          : typeof v === "bigint"
            ? v
            : undefined;
      }
      case "ParenthesizedExpression":
        return this.foldIntegerConstant(e.expression, scope, depth + 1);
      case "UnaryExpression": {
        const v = this.foldIntegerConstant(e.operand, scope, depth + 1);
        if (v === undefined) return undefined;
        return e.operator === "-" ? -v : e.operator === "+" ? v : undefined;
      }
      case "BinaryExpression": {
        const l = this.foldIntegerConstant(e.left, scope, depth + 1);
        const r = this.foldIntegerConstant(e.right, scope, depth + 1);
        if (l === undefined || r === undefined) return undefined;
        if (e.operator === "+") return l + r;
        if (e.operator === "-") return l - r;
        if (e.operator === "*") return l * r;
        return undefined;
      }
      case "VariableExpression": {
        if (
          e.isDereference ||
          e.fieldAccess.length > 0 ||
          e.subscripts.length > 0
        ) {
          return undefined;
        }
        const symbol = scope.lookup(e.name);
        const value =
          symbol?.kind === "constant" || symbol?.kind === "variable"
            ? symbol.declaration?.initialValue
            : undefined;
        if (symbol?.kind !== "constant" || value === undefined) {
          return undefined;
        }
        return this.foldIntegerConstant(value, scope, depth + 1);
      }
      default:
        return undefined;
    }
  }

  /**
   * A STRING compared with a WSTRING (variables or literals): no comparison
   * of the two exists, so it is refused in every mode instead of failing the
   * C++ build.
   */
  /** Comparisons refused as STRING against WSTRING, so none is refused twice. */
  private refusedMixedComparisons = new WeakSet<BinaryExpression>();

  private refuseMixedStringComparison(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): void {
    const l = this.stringKindOf(leftType);
    const r = this.stringKindOf(rightType);
    if (l === undefined || r === undefined || l === r) return;
    this.refusedMixedComparisons.add(expr);
    this.addError(
      `Cannot compare ${l} with ${r}; convert one with STRING_TO_WSTRING or WSTRING_TO_STRING`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
  }

  /** True for a POINTER TO or REF_TO variable read as itself (not through `^`). */
  private isReferenceValue(e: Expression, scope: Scope): boolean {
    let v = e;
    while (v.kind === "ParenthesizedExpression") v = v.expression;
    if (v.kind !== "VariableExpression") return false;
    const declared = this.declaredVariableType(v, scope);
    if (declared === undefined) return false;
    const kind = resolveAccessType(
      declared,
      v,
      this.accessLookup,
    )?.referenceKind;
    return kind === "pointer_to" || kind === "ref_to";
  }

  /** A call whose declared result is a POINTER TO or REF_TO (typed as its target). */
  private callReturnsPointer(e: Expression, scope: Scope): boolean {
    const v = unparenthesized(e);
    if (
      v.kind !== "FunctionCallExpression" &&
      v.kind !== "MethodCallExpression"
    ) {
      return false;
    }
    const kind = this.callResultType(v, scope)?.referenceKind;
    return kind === "pointer_to" || kind === "ref_to";
  }

  /** STRING or WSTRING when the type is one of them (any length, through aliases). */
  private stringKindOf(
    t: IECType | undefined,
  ): "STRING" | "WSTRING" | undefined {
    if (t?.typeKind !== "elementary") return undefined;
    const name = this.aliasBase((t as ElementaryType).name).toUpperCase();
    return /^WSTRING\b/.test(name)
      ? "WSTRING"
      : /^STRING\b/.test(name)
        ? "STRING"
        : undefined;
  }

  /**
   * A STRING or WSTRING operand: compared only with its own string type, and
   * no arithmetic or logic (join strings with CONCAT). True when refused.
   */
  private refuseStringOperands(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
    scope: Scope,
  ): boolean {
    // A POINTER TO STRING read (`ps <> 0`) and an address are no strings here.
    const user = (name: string): boolean =>
      this.findUserFunction(name) !== undefined;
    if (
      [expr.left, expr.right].some(
        (e) =>
          this.isReferenceValue(e, scope) ||
          addressSource(e, user, this.isPointerRead) !== undefined,
      )
    ) {
      return false;
    }
    const l = this.stringKindOf(leftType);
    const r = this.stringKindOf(rightType);
    if (l === undefined && r === undefined) return false;
    const fail = (message: string): true => {
      this.addError(
        message,
        expr.sourceSpan.startLine,
        expr.sourceSpan.startCol,
        expr.sourceSpan.file,
      );
      return true;
    };
    if (!COMPARISON_OPS.has(expr.operator)) {
      return fail(
        `Operator '${expr.operator}' does not apply to ${l ?? r}${expr.operator === "+" ? "; join strings with CONCAT" : ""}`,
      );
    }
    // STRING against WSTRING has its own message (refuseMixedStringComparison).
    if (l !== undefined && r !== undefined) return false;
    const other = l === undefined ? leftType : rightType;
    if (isGenericGroupType(other)) return false;
    const kind = l ?? r;
    return fail(
      `Cannot compare ${typeNameUtil(leftType)} with ${typeNameUtil(rightType)}; a ${kind} compares only with a ${kind}`,
    );
  }

  /**
   * MAX, MIN, LIMIT, the comparison functions, SEL and MUX with a STRING or
   * WSTRING argument: every compared or selected argument is that same string
   * type (no implicit conversion), else the C++ build would fail.
   */
  private checkStringStdArguments(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const name = expr.functionName.toUpperCase();
    const skip = CHAR_COMPARE_FUNCTIONS.get(name);
    if (
      skip === undefined ||
      this.untypedDereferences ||
      expr.instance !== undefined ||
      !this.isStdCharFunction(name)
    ) {
      return;
    }
    const args = stripEnEno(expr.arguments)
      .slice(skip)
      .filter((a) => !a.isOutput);
    // A POINTER TO STRING read is typed as its target: left unchecked.
    const types = args.map((a) =>
      this.isReferenceValue(a.value, scope) ||
      this.callReturnsPointer(a.value, scope)
        ? undefined
        : (a.value.resolvedType ?? this.accessedElementaryType(a.value, scope)),
    );
    // CHAR among them: checkCharStdArguments reports the mismatch.
    if (types.some((t) => this.charTypeOf(t) !== undefined)) return;
    const kind = types
      .map((t) => this.stringKindOf(t))
      .find((k) => k !== undefined);
    if (kind === undefined) return;
    args.forEach((arg, i) => {
      const t = types[i];
      if (
        t === undefined ||
        isGenericGroupType(t) ||
        this.stringKindOf(t) === kind ||
        // MAX, MIN and LIMIT refuse an enumeration on their own.
        (t.typeKind === "enum" &&
          CHAR_SELECTION_FUNCTIONS.has(name) &&
          name !== "SEL" &&
          name !== "MUX")
      ) {
        return;
      }
      this.addError(
        `Argument of '${name}' is ${typeNameUtil(t)} where the others are ${kind}; ${kind} does not convert implicitly`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
    });
  }

  /**
   * An integer constant expression (`200 * 200`) whose value is outside the
   * integer or bit-string type it is stored in wraps at run time: a warning
   * under --strict, and also by default (iec-3 too) for an untyped one,
   * unless it is a based literal whose bit pattern fits the target (`16#FFFF`
   * into an INT). It stays a warning in every mode (literal-fit rule, no new
   * error), and a narrowing warning does not repeat it. A negative untyped
   * one into UDINT or ULINT is refused as an INT under iec-3 and --strict, so
   * it gives no warning there. A typed subexpression that wraps in its own
   * type warns under --strict only.
   */
  private warnConstantOverflow(
    targetType: IECType | undefined,
    value: Expression,
  ): void {
    if (targetType?.typeKind !== "elementary") return;
    if (this.overflowChecked.has(value)) return;
    this.overflowChecked.add(value);
    this.markConstantRotate(targetType as ElementaryType, value);
    this.markWideConstantShifts(targetType as ElementaryType, value);
    // A typed literal has its own range check
    if (value.kind === "LiteralExpression" && (value.typePrefix ?? "") !== "") {
      return;
    }
    // A typed DINT or LINT subexpression wraps in its own type, whatever the target
    const inner = this.typedConstantOverflow(value);
    if (inner !== undefined) {
      if (this.strict) this.warnOverflowAt(inner.at, inner.value, inner.type);
      return;
    }
    const name = this.aliasBase(
      (targetType as ElementaryType).name,
    ).toUpperCase();
    // Arithmetic on a constant shift in a 64-bit integer: wraps as the bare shift does
    const wide = this.wideShiftArithmeticValue(value);
    if (wide !== undefined) {
      if (
        integerTypeRange(name) !== undefined &&
        this.warnOverflowAt(value, wide, name)
      ) {
        this.wrapWarned.add(value);
      }
      return;
    }
    const shifted = this.constantIntegerValue(value) === undefined;
    const v =
      this.constantIntegerValue(value) ?? this.untypedConstantShift(value);
    // A nested constant shift into a 64-bit target: shifted there throughout
    if (
      v === undefined &&
      WIDE_SHIFT_TARGETS.has(name) &&
      this.untypedConstantShift(value, true) !== undefined
    ) {
      this.markShiftChain(value, name);
      return;
    }
    if (v === undefined) return;
    // Into a 64-bit target the constant shift is done in that width
    if (shifted && WIDE_SHIFT_TARGETS.has(name)) {
      let call = value;
      while (call.kind === "ParenthesizedExpression") call = call.expression;
      if (call.kind === "FunctionCallExpression") call.constantShiftType = name;
    }
    // A shift into a bit string drops the bits shifted out, as the typed form does
    if (shifted && bitStringRange(name) !== undefined) {
      this.wrapWarned.add(value);
      return;
    }
    const negativeIntoUnsigned32 =
      v < 0n &&
      (name === "UDINT" || name === "ULINT") &&
      this.untypedConstantKind(value) === "INT";
    if (this.strict) {
      if (negativeIntoUnsigned32) return;
      if (this.warnOverflowAt(value, v, name)) this.wrapWarned.add(value);
      return;
    }
    if (this.untypedConstantKind(value) !== "INT") return;
    if (negativeIntoUnsigned32 && this.inOutErrors) return;
    if (this.basedLiteralFitsWidth(value, v, name)) return;
    if (this.warnOverflowAt(value, v, name)) this.wrapWarned.add(value);
  }

  /**
   * `ROL(16#1, 40)` / `ROR` of an untyped integer constant stored in an
   * integer or bit string other than 16 bits wide rotates in the target's
   * width (a 16-bit one already does); a typed IN keeps its type. Also an
   * operand of arithmetic or logic stored there, the IN of MOVE, and the
   * argument of a conversion `X_TO_Y` (in X's width). Into a bit string it is
   * silent, as the typed form. A constant wider than the target is rotated
   * as before (as a WORD); a negative one is taken as its two's complement
   * in that width (checkSignedShiftOperand reports it).
   */
  private markConstantRotate(target: ElementaryType, value: Expression): void {
    const visit = (e: Expression, name: string): void => {
      switch (e.kind) {
        case "ParenthesizedExpression":
          return visit(e.expression, name);
        case "UnaryExpression":
          if (["-", "+", "NOT"].includes(e.operator)) visit(e.operand, name);
          return;
        case "BinaryExpression":
          if (!WIDE_SHIFT_OPERATORS.has(e.operator)) return;
          visit(e.left, name);
          visit(e.right, name);
          return;
        case "FunctionCallExpression":
          return this.markRotateCall(e, name, visit);
        default:
          return;
      }
    };
    const name = this.aliasBase(target.name).toUpperCase();
    visit(value, name);
    // Stored whole into a bit string: silent, as the typed form
    let top = value;
    while (top.kind === "ParenthesizedExpression") top = top.expression;
    if (
      top.kind === "FunctionCallExpression" &&
      top.rotateWidth !== undefined &&
      BIT_STRING_BITS[name] !== undefined
    ) {
      this.wrapWarned.add(value);
    }
  }

  /** One call of markConstantRotate: a rotation, or a MOVE or conversion it looks through. */
  private markRotateCall(
    call: FunctionCallExpression,
    name: string,
    visit: (e: Expression, name: string) => void,
  ): void {
    if (call.instance !== undefined) return;
    const upper = call.functionName.toUpperCase();
    if (this.findUserFunction(upper) || this.ownMethod(upper)) return;
    const args = stripEnEno(call.arguments);
    if (args.some((a) => a.isOutput)) return;
    if (upper === "MOVE" || /^[A-Z]+_TO_[A-Z]+$/.test(upper)) {
      if (args.length !== 1 || args[0]!.name !== undefined) return;
      const source = upper === "MOVE" ? name : upper.split("_TO_")[0]!;
      visit(args[0]!.value, source);
      return;
    }
    if (upper !== "ROL" && upper !== "ROR") return;
    if (args.length !== 2) return;
    const inArg =
      args.find((a) => a.name?.toUpperCase() === "IN") ??
      args.find((a) => a.name === undefined);
    if (inArg === undefined) return;
    if (this.untypedConstantKind(inArg.value) !== "INT") return;
    const v = this.constantIntegerValue(inArg.value);
    if (v === undefined) return;
    const bits = BIT_STRING_BITS[name] ?? ELEMENTARY_TYPES[name]?.sizeBits;
    if (
      bits === undefined ||
      bits === 16 ||
      (BIT_STRING_BITS[name] === undefined &&
        integerTypeRange(name) === undefined)
    ) {
      return;
    }
    const width = WIDTH_BIT_STRING[bits];
    // A constant wider than the target keeps the rotation it had
    if (
      width === undefined ||
      v >= 1n << BigInt(bits) ||
      v < -(1n << BigInt(bits - 1))
    ) {
      return;
    }
    call.rotateWidth = width;
  }

  /**
   * A comparison gives an untyped constant ROL/ROR or SHL/SHR (in arithmetic
   * too) no target: it takes the other operand's type where that is wider
   * than 16 bits, as a target would (markConstantRotate,
   * markWideConstantShifts). Two untyped constant operands keep theirs.
   */
  private widenComparedConstants(
    expr: BinaryExpression,
    leftType: IECType | undefined,
    rightType: IECType | undefined,
  ): void {
    for (const [one, other, otherType] of [
      [expr.left, expr.right, rightType],
      [expr.right, expr.left, leftType],
    ] as const) {
      if (otherType?.typeKind !== "elementary") continue;
      if (this.untypedConstantKind(other) !== undefined) continue;
      const name = this.subrangeBase(
        this.aliasBase((otherType as ElementaryType).name),
      ).toUpperCase();
      const bits = BIT_STRING_BITS[name] ?? ELEMENTARY_TYPES[name]?.sizeBits;
      if (bits === undefined || bits <= 16) continue;
      const resolved = ELEMENTARY_TYPES[name] ?? (otherType as ElementaryType);
      this.markConstantRotate(resolved, one);
      this.markWideConstantShifts(resolved, one);
    }
  }

  /** The widest typed operand of a comparison/selection function, which an untyped constant takes. */
  private widenFunctionCompareConstants(
    expr: FunctionCallExpression,
    nameUpper: string,
  ): void {
    if (
      !FUNCTION_COMPARISON_FUNCTIONS.has(nameUpper) ||
      !this.isStandardFunctionName(nameUpper)
    ) {
      return;
    }
    const args = stripEnEno([...expr.arguments]).filter((a) => !a.isOutput);
    const values =
      nameUpper === "SEL" || nameUpper === "MUX" ? args.slice(1) : args;
    let target: ElementaryType | undefined;
    let bits = 16;
    for (const arg of values) {
      if (this.untypedConstantKind(arg.value) !== undefined) continue;
      const type = arg.value.resolvedType;
      if (type?.typeKind !== "elementary") continue;
      const name = this.subrangeBase(
        this.aliasBase((type as ElementaryType).name),
      ).toUpperCase();
      const size =
        BIT_STRING_BITS[name] ?? ELEMENTARY_TYPES[name]?.sizeBits ?? 0;
      if (size > bits) {
        bits = size;
        target = ELEMENTARY_TYPES[name] ?? (type as ElementaryType);
      }
    }
    if (target === undefined) return;
    for (const arg of values) {
      if (this.untypedConstantKind(arg.value) === undefined) continue;
      this.markConstantRotate(target, arg.value);
      this.markWideConstantShifts(target, arg.value);
    }
  }

  /**
   * An untyped constant SHL/SHR past DINT (`SHL(1, 40)`), or one in a constant
   * subexpression that leaves DINT (`SHL(1, 30) * 4`), in the operands of
   * arithmetic or logic stored in a wide target (a 64-bit integer, or REAL
   * through LINT): shifted as an LWORD, and the arithmetic computed as for a
   * literal past DINT.
   */
  private markWideConstantShifts(
    target: ElementaryType,
    value: Expression,
  ): void {
    const name = this.aliasBase(target.name).toUpperCase();
    if (!WIDE_SHIFT_TARGETS.has(name)) return;
    const visit = (e: Expression, top: boolean): void => {
      switch (e.kind) {
        case "ParenthesizedExpression":
          return visit(e.expression, top);
        case "UnaryExpression":
          if (e.operator === "-" || e.operator === "+") visit(e.operand, false);
          return;
        case "BinaryExpression": {
          if (!WIDE_SHIFT_OPERATORS.has(e.operator)) return;
          // A constant subexpression that leaves DINT is computed wide:
          // `SHL(1, 30) * 4 / li` must not overflow DINT before the division
          const exact = this.constantShiftArithmetic(e);
          if (exact?.pastDint === true) {
            for (const shift of exact.shifts) this.markShiftChain(shift, name);
          }
          visit(e.left, false);
          visit(e.right, false);
          return;
        }
        case "FunctionCallExpression": {
          // At the top of a compared operand every untyped shift takes the
          // width; nested in arithmetic only one that leaves DINT is widened
          if (this.untypedConstantShift(e, true) !== undefined) {
            if (top || this.shiftChainPastDint(e)) {
              this.markShiftChain(e, name);
            }
            return;
          }
          // A selection call of untyped operands (`MAX(SHL(1, 40), 1)`) takes
          // the width as a whole: visit its value arguments
          const fnUpper = e.functionName.toUpperCase();
          if (
            FUNCTION_COMPARISON_FUNCTIONS.has(fnUpper) &&
            this.isStandardFunctionName(fnUpper)
          ) {
            const args = stripEnEno([...e.arguments]).filter(
              (a) => !a.isOutput,
            );
            const values =
              fnUpper === "SEL" || fnUpper === "MUX" ? args.slice(1) : args;
            for (const a of values) visit(a.value, top);
          }
          return;
        }
        default:
          return;
      }
    };
    visit(value, true);
  }

  /** An untyped constant shift (nested ones too) whose value or an inner shift's is past DINT. */
  private shiftChainPastDint(e: Expression): boolean {
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    const v = this.untypedConstantShift(e, true);
    if (v === undefined || e.kind !== "FunctionCallExpression") return false;
    if (v > 2147483647n) return true;
    const inArg = stripEnEno(e.arguments)[0]?.value;
    return inArg !== undefined && this.shiftChainPastDint(inArg);
  }

  /**
   * + - * / and unary +/- over untyped integer literals and untyped constant
   * shifts, at least one shift: those shifts, and whether a value on the way
   * (the result included) is past DINT. Undefined for anything else.
   */
  private constantShiftArithmetic(
    expr: Expression,
  ): { shifts: Expression[]; pastDint: boolean } | undefined {
    const shifts: Expression[] = [];
    let pastDint = false;
    const note = (v: bigint): bigint => {
      if (v > 2147483647n || v < -2147483648n) pastDint = true;
      return v;
    };
    const value = (e: Expression): bigint | undefined => {
      switch (e.kind) {
        case "LiteralExpression":
          return (e.typePrefix ?? "") === ""
            ? this.constantIntegerValue(e)
            : undefined;
        case "ParenthesizedExpression":
          return value(e.expression);
        case "UnaryExpression": {
          const v = value(e.operand);
          if (v === undefined) return undefined;
          return e.operator === "-"
            ? note(-v)
            : e.operator === "+"
              ? v
              : undefined;
        }
        case "BinaryExpression": {
          const l = value(e.left);
          const r = value(e.right);
          if (l === undefined || r === undefined) return undefined;
          switch (e.operator) {
            case "+":
              return note(l + r);
            case "-":
              return note(l - r);
            case "*":
              return note(l * r);
            case "/":
              return r === 0n ? undefined : note(l / r);
            default:
              return undefined;
          }
        }
        case "FunctionCallExpression": {
          const v = this.untypedConstantShift(e, true);
          if (v === undefined) return undefined;
          shifts.push(e);
          return note(v);
        }
        default:
          return undefined;
      }
    };
    return value(expr) !== undefined && shifts.length > 0
      ? { shifts, pastDint }
      : undefined;
  }

  /**
   * The exact value of + - * / and unary +/- over untyped integer literals
   * and the constant shifts markWideConstantShifts marked, at least one of
   * them; undefined for anything else (a bare shift included).
   */
  private wideShiftArithmeticValue(expr: Expression): bigint | undefined {
    let top = expr;
    while (top.kind === "ParenthesizedExpression") top = top.expression;
    if (top.kind !== "BinaryExpression" && top.kind !== "UnaryExpression") {
      return undefined;
    }
    let shifts = 0;
    const value = (e: Expression): bigint | undefined => {
      switch (e.kind) {
        case "LiteralExpression":
          return (e.typePrefix ?? "") === ""
            ? this.constantIntegerValue(e)
            : undefined;
        case "ParenthesizedExpression":
          return value(e.expression);
        case "UnaryExpression": {
          const v = value(e.operand);
          if (v === undefined) return undefined;
          return e.operator === "-" ? -v : e.operator === "+" ? v : undefined;
        }
        case "BinaryExpression": {
          const l = value(e.left);
          const r = value(e.right);
          if (l === undefined || r === undefined) return undefined;
          switch (e.operator) {
            case "+":
              return l + r;
            case "-":
              return l - r;
            case "*":
              return l * r;
            case "/":
              return r === 0n ? undefined : l / r;
            default:
              return undefined;
          }
        }
        case "FunctionCallExpression": {
          if (e.constantShiftType === undefined) return undefined;
          shifts++;
          return (
            this.untypedConstantShift(e) ?? this.untypedConstantShift(e, true)
          );
        }
        default:
          return undefined;
      }
    };
    const v = value(top);
    return shifts > 0 ? v : undefined;
  }

  /**
   * Under iec-3 and --strict, a negative untyped integer constant SEL or MUX
   * may return into a UDINT or ULINT is refused, as `u := -1` is.
   */
  private refuseNegativeIntoUnsigned(
    targetType: IECType | undefined,
    value: Expression,
  ): void {
    if (!this.strict && !this.inOutErrors) return;
    if (targetType?.typeKind !== "elementary") return;
    const name = this.aliasBase((targetType as ElementaryType).name);
    if (name.toUpperCase() !== "UDINT" && name.toUpperCase() !== "ULINT") {
      return;
    }
    const constant = untypedIntegerConstant(value);
    if (constant === undefined || constant.value >= 0n) return;
    const span = value.sourceSpan;
    this.addError(
      `Cannot assign INT to ${name.toUpperCase()}`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /**
   * Values given the default-mode wrap warning, and untyped constant shifts
   * into a bit string (silent, as the typed form): no narrowing warning.
   */
  private wrapWarned = new WeakSet<Expression>();

  /** `16#FFFF` into an INT: a based literal whose bit pattern fits the target's width. */
  private basedLiteralFitsWidth(
    value: Expression,
    v: bigint,
    name: string,
  ): boolean {
    let bare = value;
    while (bare.kind === "ParenthesizedExpression") bare = bare.expression;
    if (
      bare.kind !== "LiteralExpression" ||
      !/^(16|8|2)#/.test(bare.rawValue)
    ) {
      return false;
    }
    const bits = ELEMENTARY_TYPES[name]?.sizeBits;
    return bits !== undefined && v >= 0n && v < 1n << BigInt(bits);
  }

  /** Values warnConstantOverflow has checked (an argument is checked by two routes). */
  private overflowChecked = new WeakSet<Expression>();

  /** The wrap warning at `at` when `v` is outside the integer type `name`; true when given. */
  private warnOverflowAt(at: Expression, v: bigint, name: string): boolean {
    const range = integerTypeRange(name) ?? bitStringRange(name);
    if (range === undefined || (v >= range.min && v <= range.max)) {
      return false;
    }
    this.addWarning(
      `The constant expression is ${v}, outside ${name} (${range.min}..${range.max}): it wraps`,
      at.sourceSpan.startLine,
      at.sourceSpan.startCol,
      at.sourceSpan.file,
    );
    return true;
  }

  /**
   * The first subexpression of typed literals (`DINT#2147483647 + 1`) whose
   * value is outside the type it is computed in, with that value and type.
   * A binary expression is computed in the common type of its operands, at
   * least DINT, so a narrow one (`INT#32767 + 1`) overflows only its target.
   */
  private typedConstantOverflow(
    expr: Expression,
  ): { at: Expression; value: bigint; type: string } | undefined {
    let found: { at: Expression; value: bigint; type: string } | undefined;
    const typeOf = (e: Expression): string | undefined => {
      switch (e.kind) {
        case "LiteralExpression":
          return e.literalType === "INT" && (e.typePrefix ?? "") !== ""
            ? this.aliasBase(e.typePrefix!).toUpperCase()
            : undefined;
        case "ParenthesizedExpression":
          return typeOf(e.expression);
        case "UnaryExpression":
          return typeOf(e.operand);
        case "BinaryExpression": {
          if (!["+", "-", "*", "/"].includes(e.operator)) return undefined;
          const type = this.computedIntegerType(
            typeOf(e.left),
            typeOf(e.right),
          );
          if (found !== undefined) return undefined;
          const v = this.constantIntegerValue(e);
          const range = type === undefined ? undefined : integerTypeRange(type);
          if (
            type !== undefined &&
            v !== undefined &&
            range !== undefined &&
            (v < range.min || v > range.max)
          ) {
            found = { at: e, value: v, type };
          }
          return type;
        }
        default:
          return undefined;
      }
    };
    typeOf(expr);
    return found;
  }

  /**
   * The integer type a binary expression of operand types `l` and `r` is
   * computed in: their common type, a type narrower than DINT promoted to DINT.
   */
  private computedIntegerType(
    l: string | undefined,
    r: string | undefined,
  ): string | undefined {
    const lt = l === undefined ? undefined : ELEMENTARY_TYPES[l];
    const rt = r === undefined ? undefined : ELEMENTARY_TYPES[r];
    const common =
      lt !== undefined && rt !== undefined ? getCommonType(lt, rt) : undefined;
    const name =
      common?.typeKind === "elementary"
        ? (common as ElementaryType).name.toUpperCase()
        : (l ?? r);
    if (name === undefined) return undefined;
    const bits = ELEMENTARY_TYPES[name]?.sizeBits;
    return bits !== undefined && bits < 32 ? "DINT" : name;
  }

  /** The exact value of an integer constant expression of literals, if it is one. */
  /**
   * `SHL(16#4000, 1)` / `SHR` of untyped integer constants (the standard
   * ones): its value. With `nested`, IN may itself be such a shift
   * (`SHR(SHL(1, 40), 1)`), taken exactly.
   */
  private untypedConstantShift(
    expr: Expression,
    nested = false,
  ): bigint | undefined {
    while (expr.kind === "ParenthesizedExpression") expr = expr.expression;
    if (expr.kind !== "FunctionCallExpression" || expr.instance !== undefined) {
      return undefined;
    }
    const upper = expr.functionName.toUpperCase();
    if (upper !== "SHL" && upper !== "SHR") return undefined;
    if (this.findUserFunction(upper) || this.ownMethod(upper)) return undefined;
    const args = stripEnEno(expr.arguments);
    if (args.length !== 2 || args.some((a) => a.isOutput || a.name)) {
      return undefined;
    }
    const [inArg, nArg] = [args[0]!.value, args[1]!.value];
    const inner = nested ? this.untypedConstantShift(inArg, true) : undefined;
    if (inner === undefined && this.untypedConstantKind(inArg) !== "INT") {
      return undefined;
    }
    const value = inner ?? this.constantIntegerValue(inArg);
    const n = this.constantIntegerValue(nArg);
    if (value === undefined || n === undefined || value < 0n || n < 0n) {
      return undefined;
    }
    // Past every width: all bits shifted out
    if (n > 64n) return 0n;
    const shifted = upper === "SHL" ? value << n : value >> n;
    // A nested shift is done in an LWORD (markShiftChain)
    return nested ? BigInt.asUintN(64, shifted) : shifted;
  }

  /**
   * Marks the untyped constant shift `call` and the shifts nested in its IN
   * (`SHR(SHL(1, 40), 1)`) as shifted in the 64-bit target `name`.
   */
  private markShiftChain(call: Expression, name: string): void {
    while (call.kind === "ParenthesizedExpression") call = call.expression;
    if (call.kind !== "FunctionCallExpression") return;
    call.constantShiftType = name;
    const inArg = stripEnEno(call.arguments)[0]?.value;
    if (
      inArg !== undefined &&
      this.untypedConstantShift(inArg, true) !== undefined
    ) {
      this.markShiftChain(inArg, name);
    }
  }

  private constantIntegerValue(expr: Expression): bigint | undefined {
    switch (expr.kind) {
      case "LiteralExpression": {
        if (expr.literalType !== "INT") return undefined;
        const raw =
          (expr.typePrefix ?? "") !== ""
            ? expr.rawValue.slice(expr.rawValue.indexOf("#") + 1)
            : expr.rawValue;
        return exactIntegerLiteralValue(raw);
      }
      case "ParenthesizedExpression":
        return this.constantIntegerValue(expr.expression);
      case "UnaryExpression": {
        const v = this.constantIntegerValue(expr.operand);
        if (v === undefined) return undefined;
        return expr.operator === "-"
          ? -v
          : expr.operator === "+"
            ? v
            : undefined;
      }
      case "BinaryExpression": {
        const l = this.constantIntegerValue(expr.left);
        const r = this.constantIntegerValue(expr.right);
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
          case "**":
            return constantIntegerPower(l, r);
          default:
            return undefined;
        }
      }
      default:
        return undefined;
    }
  }

  /**
   * An enumeration is not a number: it has no arithmetic or logic, and it
   * compares only with its own enumeration. A named type that may alias the
   * enumeration is left alone. True when an arithmetic or logic operator was
   * refused.
   */
  private checkEnumOperands(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): boolean {
    const leftEnum = leftType.typeKind === "enum";
    const rightEnum = rightType.typeKind === "enum";
    if (!leftEnum && !rightEnum) return false;
    const fail = (message: string): void =>
      this.addError(
        message,
        expr.sourceSpan.startLine,
        expr.sourceSpan.startCol,
        expr.sourceSpan.file,
      );
    if (!COMPARISON_OPS.has(expr.operator)) {
      fail(enumOperatorMessage(expr.operator, leftEnum ? leftType : rightType));
      return true;
    }
    const other = leftEnum ? rightType : leftType;
    const differs =
      leftEnum && rightEnum
        ? typeNameUtil(leftType).toUpperCase() !==
          typeNameUtil(rightType).toUpperCase()
        : other.typeKind === "elementary" &&
          ELEMENTARY_TYPES[(other as ElementaryType).name.toUpperCase()] !==
            undefined;
    if (differs) {
      fail(
        `Cannot compare ${typeNameUtil(leftType)} with ${typeNameUtil(rightType)}; an enumeration compares only with a value of its own enumeration`,
      );
    }
    return false;
  }

  /**
   * `-T#5s`, `-C` (C a TIME constant, through aliases) or `-(T#5s - T#1s)`:
   * a negative TIME, refused as a negative TIME literal is. A value of 0 is
   * accepted; `-t` of a TIME variable wraps.
   */
  private refuseNegatedTimeConstant(expr: UnaryExpression, scope: Scope): void {
    if (expr.operator !== "-" || this.reportedCharValues.has(expr)) return;
    let operand: Expression = expr.operand;
    while (operand.kind === "ParenthesizedExpression") {
      operand = operand.expression;
    }
    const value = this.constantTimeNs(operand, scope);
    const constant = this.timeConstantDeclaration(operand, scope) !== undefined;
    if (value === undefined ? !constant : value <= 0n) return;
    const shown =
      operand.kind === "LiteralExpression"
        ? `TIME literal '-${operand.rawValue}'`
        : operand.kind === "VariableExpression"
          ? `TIME value '-${operand.name}'`
          : "The negated TIME expression";
    this.reportedCharValues.add(expr);
    this.addError(
      `${shown} is negative; a TIME holds T#0ms to T#49d17h2m47s295ms (an LTIME can be negative)`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
  }

  /**
   * `-d` of a DATE, TOD or DT (or an L form): Table 35 has no negation of a
   * point in time, and the C++ value wraps (`-D#2020-01-01` gave 2056-02-07).
   * Refused in every mode. True when refused.
   */
  private refuseNegatedDate(
    expr: UnaryExpression,
    operandType: IECType,
  ): boolean {
    if (operandType.typeKind !== "elementary") return false;
    const name = canonicalElementaryName(
      this.aliasBase((operandType as ElementaryType).name),
    );
    if (!["DATE", "TOD", "DT", "LDATE", "LTOD", "LDT"].includes(name)) {
      return false;
    }
    this.addError(
      `Unary '-' does not apply to ${name}: a date or time of day has no negation (IEC 61131-3 Table 35)`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    return true;
  }

  /**
   * The value in ns of a constant TIME expression: a TIME literal, a TIME
   * constant with such an initial value, and their sums, differences and
   * negations. Undefined when not known here.
   */
  private constantTimeNs(
    e: Expression,
    scope: Scope,
    depth = 0,
  ): bigint | undefined {
    if (depth > 16) return undefined;
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    switch (e.kind) {
      case "LiteralExpression":
        return e.literalType === "TIME"
          ? exactTimeLiteralNanoseconds(e.rawValue)
          : undefined;
      case "UnaryExpression": {
        if (e.operator !== "-") return undefined;
        const v = this.constantTimeNs(e.operand, scope, depth + 1);
        return v === undefined ? undefined : -v;
      }
      case "BinaryExpression": {
        if (e.operator !== "+" && e.operator !== "-") return undefined;
        const l = this.constantTimeNs(e.left, scope, depth + 1);
        const r = this.constantTimeNs(e.right, scope, depth + 1);
        if (l === undefined || r === undefined) return undefined;
        return e.operator === "+" ? l + r : l - r;
      }
      case "VariableExpression": {
        const init = this.timeConstantDeclaration(e, scope)?.initialValue;
        return init === undefined
          ? undefined
          : this.constantTimeNs(init, scope, depth + 1);
      }
      default:
        return undefined;
    }
  }

  /** The declaration `e` names when it is a TIME constant (through aliases). */
  private timeConstantDeclaration(
    e: Expression,
    scope: Scope,
  ): VarDeclaration | undefined {
    if (
      e.kind !== "VariableExpression" ||
      e.fieldAccess.length !== 0 ||
      e.subscripts.length !== 0 ||
      e.isDereference
    ) {
      return undefined;
    }
    const sym = scope.lookup(e.name);
    if (sym?.kind !== "constant") return undefined;
    const type = sym.declaration.type;
    if (
      (type.referenceKind ?? "none") !== "none" ||
      type.arrayDimensions !== undefined
    ) {
      return undefined;
    }
    return canonicalElementaryName(this.aliasBase(type.name)) === "TIME"
      ? sym.declaration
      : undefined;
  }

  /**
   * The canonical elementary type of an operand, through aliases,
   * parentheses, an implicit REFERENCE TO, `p^` of a POINTER TO or REF_TO
   * variable, and a standard SEL, MUX, LIMIT, MAX or MIN whose selected
   * operands share one type. Undefined when not known here.
   */
  private operandElementaryName(
    e: Expression,
    scope: Scope,
    depth = 0,
  ): string | undefined {
    if (depth > 16) return undefined;
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    let t = e.resolvedType;
    if (t?.typeKind === "reference" && (t as ReferenceType).isImplicitDeref) {
      t = (t as ReferenceType).referencedType;
    }
    if (t !== undefined) {
      return t.typeKind === "elementary"
        ? canonicalElementaryName(this.aliasBase((t as ElementaryType).name))
        : undefined;
    }
    if (e.kind === "FunctionCallExpression") {
      const name = e.functionName.toUpperCase();
      const skip = CHAR_COMPARE_FUNCTIONS.get(name);
      if (
        skip === undefined ||
        !CHAR_SELECTION_FUNCTIONS.has(name) ||
        e.instance !== undefined ||
        this.findUserFunction(name) ||
        this.ownMethod(name)
      ) {
        return undefined;
      }
      const kinds = stripEnEno([...e.arguments])
        .slice(skip)
        .map((a) => this.operandElementaryName(a.value, scope, depth + 1));
      return kinds.length > 0 && kinds.every((k) => k === kinds[0])
        ? kinds[0]
        : undefined;
    }
    if (
      e.kind !== "VariableExpression" ||
      !e.isDereference ||
      e.fieldAccess.length !== 0 ||
      e.subscripts.length !== 0 ||
      (e.accessChain !== undefined &&
        (e.accessChain.length !== 1 ||
          e.accessChain[0]!.kind !== "dereference"))
    ) {
      return undefined;
    }
    const sym = scope.lookup(e.name);
    if (sym?.kind !== "variable" && sym?.kind !== "constant") return undefined;
    const type = sym.declaration.type;
    if (
      (type.referenceKind !== "pointer_to" &&
        type.referenceKind !== "ref_to") ||
      (type.referenceChain?.length ?? 1) !== 1 ||
      type.arrayDimensions !== undefined
    ) {
      return undefined;
    }
    return canonicalElementaryName(this.aliasBase(type.name));
  }

  /** `tod MOD T#1h`, `dt MOD t`: a TOD or DT MOD a TIME. */
  private temporalPeriodMod(expr: BinaryExpression, scope: Scope): boolean {
    const l = this.operandElementaryName(expr.left, scope);
    return (
      (l === "TOD" || l === "DT") &&
      this.operandElementaryName(expr.right, scope) === "TIME"
    );
  }

  /** The TIME or LTIME operand of a duration and a number (`n * T#1s`), else undefined. */
  private durationTimesNumber(
    left: IECType,
    right: IECType,
  ): IECType | undefined {
    const name = (t: IECType): string =>
      t.typeKind === "elementary"
        ? canonicalElementaryName(this.aliasBase((t as ElementaryType).name))
        : "";
    const duration = (t: IECType): boolean =>
      name(t) === "TIME" || name(t) === "LTIME";
    if (duration(left) && TABLE35_NUMBERS.has(name(right))) return left;
    if (duration(right) && TABLE35_NUMBERS.has(name(left))) return right;
    return undefined;
  }

  /** Binary expressions refused by refuseTemporalOperands. */
  private refusedTemporalOperands = new WeakSet<BinaryExpression>();

  /** Binary expressions the logical-operand check already refused. */
  private refusedLogicalOperands = new WeakSet<BinaryExpression>();

  /**
   * `*`, `**`, `/` and MOD with a TIME, DATE, TOD or DT operand that mean
   * nothing: a product of two dates or times, any power, and `/` or MOD of a
   * number by one or of two different kinds. Kept: the same kind, TIME with
   * LTIME, and TOD or DT MOD a TIME. True when refused.
   */
  private refuseTemporalOperands(
    expr: BinaryExpression,
    scope: Scope,
  ): boolean {
    const op = expr.operator;
    if (op !== "*" && op !== "**" && op !== "/" && op !== "MOD") return false;
    if (this.refusedTemporalOperands.has(expr)) return true;
    const l = this.operandElementaryName(expr.left, scope);
    const r = this.operandElementaryName(expr.right, scope);
    const is32 = (k: string | undefined): boolean =>
      k !== undefined && TEMPORAL32_NAMES.has(k);
    if (!is32(l) && !is32(r)) return false;
    const lt = l !== undefined && TEMPORAL_ANY_NAMES.has(l);
    const rt = r !== undefined && TEMPORAL_ANY_NAMES.has(r);
    const duration = (k: string | undefined): boolean =>
      k === "TIME" || k === "LTIME";
    let message: string | undefined;
    if (op === "**") {
      message = `Operator '**' does not apply to ${is32(l) ? l! : r!}`;
    } else if ((l === "BOOL" && rt) || (r === "BOOL" && lt)) {
      // Same text in either order as refuseTable35Operands gives
      message = `Operator '${op}' does not apply to ${l} and ${r}; a BOOL has no arithmetic with a date or time`;
    } else if (op === "*") {
      if (lt && rt) {
        message = `Operator '*' does not apply to ${l} and ${r}; multiply a duration by a number`;
      }
    } else if (
      lt
        ? rt &&
          l !== r &&
          !(duration(l) && duration(r)) &&
          !(op === "MOD" && (l === "TOD" || l === "DT") && r === "TIME")
        : l !== undefined
    ) {
      message = `Operator '${op}' does not apply to ${l!} and ${r!}`;
    }
    if (message === undefined) return false;
    this.refusedTemporalOperands.add(expr);
    this.addError(
      message,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    return true;
  }

  /**
   * Date and time arithmetic outside IEC 61131-3 Table 35, in every mode:
   * `+` and `-` other than TIME +/- TIME, an instant +/- a TIME, a TIME + an
   * instant and the difference of two instants of one kind, so also a number
   * +/- a TIME, DATE, TOD or DT; an instant in `*`, `/` or `**`, or in MOD
   * other than TOD or DT MOD a TIME. A number +/- an LTIME, LDATE, LTOD or
   * LDT and TOD or DT MOD a number build, and are refused under iec-3 and
   * --strict only. Long forms count as their short kind. True when refused.
   */
  private refuseTable35Operands(expr: BinaryExpression, scope: Scope): boolean {
    const op = expr.operator;
    if (!["+", "-", "*", "/", "MOD", "**"].includes(op)) return false;
    if (expr.addressArithmetic === true) return false;
    if (this.refusedTemporalOperands.has(expr)) return true;
    const l = this.operandElementaryName(expr.left, scope);
    const r = this.operandElementaryName(expr.right, scope);
    if (l === undefined || r === undefined) return false;
    const kindOf = (k: string): string | undefined =>
      TEMPORAL_ANY_NAMES.has(k) ? SHORT_TEMPORAL_KIND[k] : undefined;
    const lk = kindOf(l);
    const rk = kindOf(r);
    if (lk === undefined && rk === undefined) return false;
    // A BOOL beside a date or time has no C++ operator: refused, naming both
    if (
      (lk === undefined && l === "BOOL") ||
      (rk === undefined && r === "BOOL")
    ) {
      this.refusedTemporalOperands.add(expr);
      this.addError(
        `Operator '${op}' does not apply to ${l} and ${r}; a BOOL has no arithmetic with a date or time`,
        expr.sourceSpan.startLine,
        expr.sourceSpan.startCol,
        expr.sourceSpan.file,
      );
      return true;
    }
    // The other operand must be a known number (not ANY, a STRING or a struct)
    if (
      (lk === undefined && !TABLE35_NUMBERS.has(l)) ||
      (rk === undefined && !TABLE35_NUMBERS.has(r))
    ) {
      return false;
    }
    const instant = (k: string | undefined): boolean =>
      k !== undefined && k !== "TIME";
    let allowed: boolean;
    switch (op) {
      case "+":
        allowed =
          (lk === "TIME" && rk !== undefined) || (instant(lk) && rk === "TIME");
        break;
      case "-":
        allowed =
          (lk === "TIME" && rk === "TIME") ||
          (instant(lk) && (rk === "TIME" || rk === lk));
        break;
      case "*":
        allowed =
          (lk === "TIME" && rk === undefined) ||
          (lk === undefined && rk === "TIME");
        break;
      case "/":
        allowed = lk === "TIME" && (rk === undefined || rk === "TIME");
        break;
      case "MOD":
        allowed =
          (lk === "TIME" && (rk === undefined || rk === "TIME")) ||
          ((lk === "TOD" || lk === "DT") && rk === "TIME");
        break;
      default:
        allowed = false;
    }
    if (allowed) return false;
    // A number +/- an L form, and TOD or DT MOD a number, build (in the
    // type's unit): refused under iec-3 and --strict only. A number +/- a
    // 32-bit TIME, DATE, TOD or DT has no C++ operator: refused in every mode.
    const withNumber =
      ((op === "+" || op === "-") &&
        (lk === undefined || rk === undefined) &&
        !TEMPORAL32_NAMES.has(lk === undefined ? r : l)) ||
      (op === "MOD" && (lk === "TOD" || lk === "DT") && rk === undefined);
    if (withNumber && !this.strict && !this.inOutErrors) {
      // A number minus a date or time builds, but is seldom meant
      if (op === "-" && lk === undefined && !this.numberMinusWarned.has(expr)) {
        this.numberMinusWarned.add(expr);
        this.addWarning(
          `${l} - ${r} subtracts the ${r} from a number (in its unit), giving a value of type ${r}; refused under iec-3 and --strict`,
          expr.sourceSpan.startLine,
          expr.sourceSpan.startCol,
          expr.sourceSpan.file,
        );
      }
      return false;
    }
    this.refusedTemporalOperands.add(expr);
    this.addError(
      `Operator '${op}' does not apply to ${l} and ${r}; ${TABLE35_FORMS}`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    return true;
  }

  /**
   * A date or time compared with a number, a bit string, BOOL or another
   * kind of date or time (an L form counts as its short one). A 32-bit TIME,
   * DATE, TOD or DT beside a number, a bit string, BOOL or another 32-bit
   * kind has no C++ operator: an error in every mode. The other forms (an L
   * form beside a number or another kind) compare their raw values: a
   * warning, refused under iec-3 and --strict.
   */
  private checkTemporalComparison(expr: BinaryExpression, scope: Scope): void {
    if (!COMPARISON_OPS.has(expr.operator)) return;
    if (this.refusedTemporalOperands.has(expr)) return;
    if (expr.comparesReferences === true) return;
    // A subrange compares as its base type
    const l = this.subrangeAsBase(this.operandElementaryName(expr.left, scope));
    const r = this.subrangeAsBase(
      this.operandElementaryName(expr.right, scope),
    );
    const verdict = temporalPairVerdict(l, r);
    if (verdict === undefined) return;
    const message = `Cannot compare ${l!} with ${r!}`;
    const span = expr.sourceSpan;
    this.refusedTemporalOperands.add(expr);
    if (verdict === "error" || this.strict || this.inOutErrors) {
      this.addError(
        `${message}; a date or time compares only with a date or time of its own kind`,
        span.startLine,
        span.startCol,
        span.file,
      );
    } else {
      this.addWarning(
        `${message}; it compares the raw values (in their units); refused under iec-3 and --strict`,
        span.startLine,
        span.startCol,
        span.file,
      );
    }
  }

  /** An elementary name through subranges (`INT(0..10)` is INT); undefined stays so. */
  private subrangeAsBase(name: string | undefined): string | undefined {
    return name === undefined
      ? undefined
      : canonicalElementaryName(this.ordinalBase(name));
  }

  /** Calls checkTemporalFunction has seen: true where it refused them. */
  private temporalCallVerdicts = new WeakMap<FunctionCallExpression, boolean>();

  /**
   * GT, GE, EQ, NE, LT, LE, MAX, MIN, LIMIT, SEL and MUX (the standard
   * functions) of a date or time beside a number, a bit string, BOOL or
   * another kind of date or time, as the comparison operators: an error
   * where a 32-bit form takes part (no C++ overload), else a warning (an
   * error under iec-3 and --strict). True when refused.
   */
  private checkTemporalFunction(
    expr: FunctionCallExpression,
    scope: Scope,
  ): boolean {
    const name = expr.functionName.toUpperCase();
    const skip = CHAR_COMPARE_FUNCTIONS.get(name);
    if (
      skip === undefined ||
      this.untypedDereferences ||
      expr.instance !== undefined ||
      this.findUserFunction(name) ||
      this.ownMethod(name) ||
      this.calledInstance(name, scope) ||
      // A library FUNCTION of a standard function's name: C++ picks it by its arguments
      !this.isStdCharFunction(name) ||
      this.symbolTables
        .libraryFunctionsNamed(name)
        .some((fn) => fn.libraryName !== STD_FUNCTIONS_LIBRARY)
    ) {
      return false;
    }
    const seen = this.temporalCallVerdicts.get(expr);
    if (seen !== undefined) return seen;
    this.temporalCallVerdicts.set(expr, false);
    const kinds = stripEnEno([...expr.arguments])
      .filter((a, i) =>
        a.name !== undefined
          ? !["G", "K"].includes(a.name.toUpperCase())
          : i >= skip,
      )
      .map((a) => this.operandElementaryName(a.value, scope));
    const selects =
      CHAR_SELECTION_FUNCTIONS.has(name) &&
      name !== "MAX" &&
      name !== "MIN" &&
      name !== "LIMIT";
    for (const [i, l] of kinds.entries()) {
      for (const r of kinds.slice(i + 1)) {
        // Unlike the operators, a 32-bit form beside an L form has no C++ overload either
        const verdict =
          temporalPairVerdict(l, r) === undefined
            ? undefined
            : TEMPORAL32_NAMES.has(l!) || TEMPORAL32_NAMES.has(r!)
              ? "error"
              : "warning";
        if (verdict === undefined) continue;
        const message = selects
          ? `${name} cannot select between ${l!} and ${r!}`
          : `${name} cannot compare ${l!} with ${r!}`;
        const span = expr.sourceSpan;
        if (verdict === "error" || this.strict || this.inOutErrors) {
          this.addError(message, span.startLine, span.startCol, span.file);
          this.temporalCallVerdicts.set(expr, true);
          return true;
        }
        this.addWarning(
          `${message}; it ${selects ? "returns" : "compares"} the raw values (in their units); refused under iec-3 and --strict`,
          span.startLine,
          span.startCol,
          span.file,
        );
        return false;
      }
    }
    return false;
  }

  /**
   * DIV_TIME and MUL_TIME take a duration and a number: a date or time as the
   * second argument is refused, as `/` and `*` refuse it (DIV_TIME of two
   * values of the same type is their quotient, as `/`).
   */
  private refuseTemporalTimeFunction(
    expr: FunctionCallExpression,
    scope: Scope,
  ): boolean {
    const name = expr.functionName.toUpperCase();
    if (
      (name !== "DIV_TIME" && name !== "MUL_TIME") ||
      expr.instance !== undefined ||
      this.findUserFunction(name) ||
      this.ownMethod(name)
    ) {
      return false;
    }
    const args = stripEnEno([...expr.arguments]);
    if (args.length !== 2) return false;
    const a = this.operandElementaryName(args[0]!.value, scope);
    const b = this.operandElementaryName(args[1]!.value, scope);
    if (
      b === undefined ||
      !TEMPORAL_ANY_NAMES.has(b) ||
      (!TEMPORAL32_NAMES.has(b) && !TEMPORAL32_NAMES.has(a ?? "")) ||
      (name === "DIV_TIME" && a === b)
    ) {
      return false;
    }
    this.addError(
      `${name} takes a duration and a number: got ${a ?? "an operand"} and ${b}`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    return true;
  }

  /**
   * Infer type of a unary expression.
   */
  private inferUnaryType(
    expr: UnaryExpression,
    scope: Scope,
  ): IECType | undefined {
    this.settleValueBesideNonElementaryGlobal(expr.operand, scope);
    const operandType = this.resolveExprType(expr.operand, scope);
    // `-r`, `NOT r`, `-p`: no operator on a REF_TO or a POINTER TO itself
    if (this.refuseReferenceArithmetic(expr, scope)) return undefined;
    if (this.refuseArrayOperand(expr.operator, [expr.operand], scope)) {
      return undefined;
    }

    if (operandType === undefined) {
      return undefined;
    }

    if (operandType.typeKind === "enum" && expr.operator !== "+") {
      this.addError(
        enumOperatorMessage(expr.operator, operandType),
        expr.sourceSpan.startLine,
        expr.sourceSpan.startCol,
        expr.sourceSpan.file,
      );
      return undefined;
    }

    if (expr.operator === "-") this.refuseNegatedTimeConstant(expr, scope);
    if (expr.operator === "-" && this.refuseNegatedDate(expr, operandType)) {
      return undefined;
    }

    let type: IECType | undefined;
    if (expr.operator === "NOT") {
      // NOT preserves the operand type for bit types (NOT BYTE returns BYTE)
      type = operandType;
      // Table 31: NOT on a typed integer is refused under iec-3 and --strict
      if (
        (this.strict || this.inOutErrors) &&
        this.isIntegerType(operandType) &&
        !isUntypedIntegerConstant(expr.operand)
      ) {
        const base = this.aliasBase(typeNameUtil(operandType));
        this.addError(
          `NOT takes bit strings or BOOL (ANY_BIT, IEC 61131-3 Table 31), not ${base}; convert it with ${base}_TO_WORD or the like`,
          expr.operand.sourceSpan.startLine,
          expr.operand.sourceSpan.startCol,
          expr.operand.sourceSpan.file,
        );
      }
    } else {
      // Unary + and - preserve the operand type
      type = operandType;
    }

    if (type) expr.resolvedType = type;
    return type;
  }

  /**
   * Infer type of a function call expression. SEL, MUX, LIMIT, MAX and MIN
   * of CHAR (or WCHAR) arguments yield that type, not their generic result.
   */
  private inferFunctionCallType(
    expr: FunctionCallExpression,
    scope: Scope,
  ): IECType | undefined {
    const type = this.inferCallType(expr, scope);
    if (this.refuseTemporalTimeFunction(expr, scope)) return undefined;
    if (this.checkTemporalFunction(expr, scope)) return undefined;
    const charType = this.charSelectionType(expr);
    if (charType === undefined) return type;
    expr.resolvedType = ELEMENTARY_TYPES[charType]!;
    return expr.resolvedType;
  }

  private inferCallType(
    expr: FunctionCallExpression,
    scope: Scope,
  ): IECType | undefined {
    this.bindStdFunctionCallArguments(expr, scope);
    // A bare value of a library enumeration an input's type is: its value
    // there, before the argument is typed (`LF(Blue)` beside a user `Blue`)
    if (expr.arguments.some((a) => a.value.kind === "VariableExpression")) {
      const inputs = this.argumentInputs(expr, scope);
      if (inputs !== undefined) {
        stripEnEno([...expr.arguments]).forEach((arg, i) => {
          if (arg.isOutput) return;
          const input = boundInput(inputs, arg, i);
          if (input === undefined) return;
          this.settleBareValue(arg.value, input.type.name, scope);
        });
      }
    }
    this.thisAsAddressArguments(expr, scope);
    // `EQ(THIS, p)`: THIS is the own instance's address, as in `THIS = p`
    if (
      COMPARISON_FUNCTION_OPERATORS[expr.functionName.toUpperCase()] !==
        undefined &&
      this.currentFBName !== undefined &&
      this.isStandardFunctionCall(expr, scope)
    ) {
      for (const arg of expr.arguments) {
        if (!arg.isOutput)
          this.thisOperandAsAddress(unparenthesized(arg.value));
      }
    }
    // `MAX(THIS, xw)`, `SEL(g, THIS, p)`: a selected THIS is its address too
    const selection = expr.functionName.toUpperCase();
    if (
      CHAR_SELECTION_FUNCTIONS.has(selection) &&
      this.currentFBName !== undefined &&
      this.isStandardFunctionCall(expr, scope)
    ) {
      const inputs = stripEnEno([...expr.arguments]).filter((a) => !a.isOutput);
      // SEL's G and MUX's K select; they are no selected value
      const selector = selection === "SEL" || selection === "MUX";
      for (const arg of selector ? inputs.slice(1) : inputs) {
        this.thisOperandAsAddress(unparenthesized(arg.value));
      }
    }
    // Resolve argument expressions
    for (const arg of expr.arguments) {
      this.resolveExprType(arg.value, scope);
    }
    const asOperator = this.comparisonAsOperator(expr, scope);
    if (asOperator !== undefined) return asOperator;
    // `EQ(o, o2)`: refused as `o = o2` is, in place of the argument checks
    const comparison =
      COMPARISON_FUNCTION_OPERATORS[expr.functionName.toUpperCase()];
    if (
      comparison !== undefined &&
      this.isStandardFunctionCall(expr, scope) &&
      this.refuseComparedInstance(
        comparison,
        stripEnEno([...expr.arguments])
          .filter((a) => !a.isOutput)
          .map((a) => a.value),
        scope,
        expr.functionName.toUpperCase(),
      )
    ) {
      return undefined;
    }
    if (this.refuseNullCompareArgument(expr, scope)) return undefined;
    this.refuseNarrowAddressArguments(expr, scope);
    this.markAddressValueArguments(expr, scope);
    this.refuseValueViewArguments(expr, scope);
    this.warnUnboundOutputView(expr);
    this.refuseBitMemberArguments(expr, scope);
    this.warnMemcpyOfFunctionBlock(expr, scope);
    // `MAX(2 ** 40 / 3, 1.0)`: a REAL compared value makes the others real
    const compared = this.realPowerOperands(expr);
    if (compared?.some((a) => this.isRealTarget(a.resolvedType)) === true) {
      for (const a of compared) this.markRealPowers(a);
    }
    this.checkCharStdArguments(expr, scope);
    this.checkStringStdArguments(expr, scope);
    this.adaptCharConversionArgument(expr);
    this.validateReferenceArguments(expr, scope);
    this.checkOutputBindings(expr, scope);
    this.checkDottedMethodCall(expr, scope);
    this.checkMethodCallArgumentNames(expr, scope);
    this.checkFunctionCallArgumentNames(expr, scope);
    const inputs =
      this.callInputs(expr, scope) ??
      this.dottedMethodInputs(expr.functionName, scope);
    this.adaptCharArguments(
      inputs ?? this.anyCallInputs(expr, scope),
      expr.arguments,
    );
    this.validateInterfaceArguments(inputs, expr.arguments);
    const pointerInputs =
      inputs ?? this.pointerInputsOfLibraryCall(expr, scope);
    this.markPointerZeroArguments(pointerInputs, expr.arguments);
    this.refuseIntegerPointerArguments(pointerInputs, expr.arguments, scope);
    this.refuseInstanceArguments(pointerInputs, expr.arguments, scope);
    // A library FUNCTION's STRUCT inputs too
    this.validateStructArguments(
      inputs ?? this.argumentInputs(expr, scope),
      expr.arguments,
    );
    this.validateEnumArguments(inputs, expr.arguments);
    this.validateReferenceToArguments(inputs, expr.arguments, scope);
    this.validateInOutArguments(
      inputs ?? this.stringInOutInputs(expr, scope),
      expr.arguments,
      scope,
      this.isFBInstanceCall(expr, scope),
      expr,
    );
    if (inputs === undefined) this.refuseLibraryArrayInOuts(expr, scope);
    {
      if (this.isFBInstanceCall(expr, scope)) {
        this.checkEnArgument(expr.arguments, scope);
      }
      this.checkStrictArguments(
        this.argumentInputs(expr, scope),
        expr.arguments,
        scope,
        this.isStdTimerType(this.calledFbType(expr, scope)),
      );
      if (this.strict) this.checkStrictConversionArgument(expr, scope);
      this.checkConversionArgument(expr, scope);
      this.refuseArrayConversion(expr, scope);
      this.checkAddressConversion(expr, scope);
    }

    const nameUpper = expr.functionName.toUpperCase();

    // `PRG_A.M(...)`: a method of a program's one instance (program_methods)
    const reachedMethod = this.reachedProgramMethod(expr.functionName, scope);
    if (reachedMethod) {
      const retType = this.methodReturnType(reachedMethod);
      if (retType) expr.resolvedType = retType;
      return retType;
    }

    // A bare call inside a PROGRAM to one of its own methods (the method
    // shadows a FUNCTION of the same name, as a C++ member does)
    const ownMethod = this.ownMethod(expr.functionName);
    if (ownMethod) {
      const retType = this.methodReturnType(ownMethod);
      if (retType) expr.resolvedType = retType;
      return retType;
    }

    // `fb.M()`, `THIS^.M()`, `SUPER^.M()`: the method's declared result
    const dottedMethod =
      expr.instance === undefined && expr.functionName.includes(".")
        ? this.dottedMethodAnywhere(expr.functionName, scope)
        : undefined;
    if (dottedMethod) {
      const retType = this.methodReturnType(dottedMethod);
      if (retType) expr.resolvedType = retType;
      return retType;
    }

    // An FB instance in scope is invoked (no return value)
    if (!expr.instance && this.calledInstance(expr.functionName, scope)) {
      this.refuseInstanceCallValue(expr, scope);
      return undefined;
    }

    this.checkBoundCall(expr, scope, false);

    this.checkMixedSignSelection(expr);
    this.checkMixedSignCompareCall(expr);

    // SEL / MUX of values of one enumeration yield that enumeration.
    const selected = this.selectionEnumResult(expr);
    if (selected !== undefined) {
      if (selected !== "refused") expr.resolvedType = selected;
      return selected === "refused" ? undefined : selected;
    }

    // A library FUNCTION named like a standard function, called with arguments
    // only its own signature takes (OSCAT's ROUND(IN, N)).
    const overload = this.libraryOverload(expr);
    if (overload) {
      expr.resolvedType = overload.returnType;
      return overload.returnType;
    }
    this.refuseRealModCall(expr, scope);

    const temporal = this.temporalArithmeticCall(expr, nameUpper);
    if (temporal !== undefined) {
      expr.resolvedType = temporal;
      return temporal;
    }
    const duration = this.durationByNumberCall(expr, nameUpper);
    if (duration !== undefined) {
      expr.resolvedType = duration;
      return duration;
    }
    // A Table 35 refusal says what the name takes: no generic one besides
    if (
      (TABLE35_FUNCTIONS.has(nameUpper) ||
        nameUpper === "ADD" ||
        nameUpper === "SUB" ||
        nameUpper === "MUL" ||
        nameUpper === "DIV") &&
      this.table35Refused.has(expr)
    ) {
      return undefined;
    }

    // Check user-defined functions in symbol tables
    const funcSymbol = this.symbolTables.lookupFunction(expr.functionName);
    if (funcSymbol !== undefined) {
      // A standard function listed by the std-function library keeps its constraints.
      if (funcSymbol.libraryName === STD_FUNCTIONS_LIBRARY) {
        this.validateFunctionCallArgs(expr, scope);
        if (this.enumArgumentCalls.has(expr)) return undefined;
      }
      if (
        funcSymbol.libraryName === STD_FUNCTIONS_LIBRARY &&
        !this.unboundStdFunctionCalls.has(expr)
      ) {
        const real = this.realFunctionOfInteger(expr, nameUpper);
        if (real !== undefined) {
          expr.resolvedType = real;
          return real;
        }
      }
      let returnType = this.libraryStructResult(funcSymbol.returnType);
      // A stdlib overload returns a generic constraint (NOT -> ANY_BIT). When
      // the result type follows the first argument, use the operand's
      // concrete type (NOT(BOOL) -> BOOL).
      if (returnType && isGenericGroupType(returnType) && this.stdRegistry) {
        const desc = this.unboundStdFunctionCalls.has(expr)
          ? undefined
          : this.stdRegistry.lookup(nameUpper);
        if (desc && this.refuseEnumOrderingArguments(expr, desc.params)) {
          return undefined;
        }
        const userArgs = stripEnEno(expr.arguments);
        const firstArgType = userArgs[0]?.value.resolvedType;
        const mappedName =
          desc?.returnTypeFor &&
          firstArgType &&
          "name" in firstArgType &&
          desc.returnTypeFor(
            (firstArgType.name as string).toUpperCase(),
            this.features,
          );
        if (mappedName && ELEMENTARY_TYPES[mappedName]) {
          returnType = ELEMENTARY_TYPES[mappedName];
        } else if (desc?.returnMatchesFirstParam) {
          if (firstArgType) returnType = firstArgType;
        } else if (desc && (nameUpper === "SEL" || nameUpper === "MUX")) {
          returnType =
            this.selectedInputsType(userArgs.slice(1), scope) ?? returnType;
        }
        if (desc && ["AND", "OR", "XOR"].includes(nameUpper)) {
          returnType = this.bitwiseCallType(userArgs) ?? returnType;
        }
      }
      expr.resolvedType = returnType;
      return returnType;
    }

    // A built-in operator of a dialect feature (__ISVALIDREF, XSIZEOF).
    const vendorType = this.vendorOperatorCallType(expr, nameUpper, scope);
    if (vendorType !== undefined) return vendorType;

    // Validate standard function argument types (after resolving args)
    this.validateFunctionCallArgs(expr, scope);
    if (this.enumArgumentCalls.has(expr)) return undefined;

    // Check standard function registry for return type
    if (this.stdRegistry) {
      // Check conversion functions (e.g., INT_TO_REAL → REAL)
      const conv = this.stdRegistry.resolveConversion(nameUpper);
      if (conv) {
        const retType = ELEMENTARY_TYPES[conv.toType.toUpperCase()];
        if (retType) {
          expr.resolvedType = retType;
          return retType;
        }
      }

      // Check standard functions (and typed truncation, TRUNC_INT)
      const desc =
        this.stdRegistry.lookup(nameUpper) ??
        this.stdRegistry.resolveTypedTrunc(nameUpper);
      if (desc && !this.unboundStdFunctionCalls.has(expr)) {
        const real = this.realFunctionOfInteger(expr, nameUpper);
        if (real !== undefined) {
          expr.resolvedType = real;
          return real;
        }
        // Specific return type
        if (desc.specificReturnType) {
          const retType =
            ELEMENTARY_TYPES[desc.specificReturnType.toUpperCase()];
          if (retType) {
            expr.resolvedType = retType;
            return retType;
          }
        }
        // Result type derived from the first argument's type (TRUNC).
        if (desc.returnTypeFor) {
          const first = stripEnEno(expr.arguments)[0]?.value.resolvedType;
          const name =
            first && "name" in first ? (first.name as string) : undefined;
          const mapped =
            name && desc.returnTypeFor(name.toUpperCase(), this.features);
          const retType = mapped ? ELEMENTARY_TYPES[mapped] : undefined;
          if (retType) {
            expr.resolvedType = retType;
            return retType;
          }
        }
        // AND / OR / XOR of several types: the type the infix form takes
        if (["AND", "OR", "XOR"].includes(nameUpper)) {
          const bitwise = this.bitwiseCallType(stripEnEno(expr.arguments));
          if (bitwise) {
            expr.resolvedType = bitwise;
            return bitwise;
          }
        }
        // SEL / MUX: the type of the inputs selected from
        if (nameUpper === "SEL" || nameUpper === "MUX") {
          const selected = this.selectedInputsType(
            stripEnEno(expr.arguments).slice(1),
            scope,
          );
          if (selected) {
            expr.resolvedType = selected;
            return selected;
          }
        }
        // Return matches first parameter (skipping EN/ENO — they're not part
        // of the declared signature).
        if (desc.returnMatchesFirstParam) {
          const userArgs = stripEnEno(expr.arguments);
          if (userArgs.length > 0) {
            const firstArgType = userArgs[0]!.value.resolvedType;
            if (firstArgType) {
              expr.resolvedType = firstArgType;
              return firstArgType;
            }
          }
        }
      }
    }

    // Could be a function block invocation (treated as statement, no return)
    const fbInstance = scope.lookup(expr.functionName);
    if (fbInstance?.kind === "variable") {
      return undefined;
    }

    // Check if it's a standard function even without the registry
    // (the function might be known via the symbol table from library loading)
    const globalSymbol = this.symbolTables.globalScope.lookup(
      expr.functionName,
    );
    if (globalSymbol?.kind === "functionBlock") {
      return undefined; // FB invocation, no direct return type
    }

    // Unknown function — don't error here, the undeclared-variable pass handles this
    return undefined;
  }

  /** The integer type `type` is, through TYPE aliases and subranges; undefined for any other. */
  private integerBaseOf(type: IECType): IECType | undefined {
    const base = this.elementaryAliasBase(type);
    if (base.typeKind !== "elementary") return undefined;
    if (_isTypeInCategory(base, "ANY_INT")) return base;
    const sub =
      ELEMENTARY_TYPES[
        this.subrangeBase(this.aliasBase((base as ElementaryType).name))
      ];
    return sub !== undefined && _isTypeInCategory(sub, "ANY_INT")
      ? sub
      : undefined;
  }

  /**
   * A standard function of IEC 61131-3 Table 29 (or ROUND, TRUNC) that takes
   * ANY_REAL, given an integer: by default the integer is passed as an LREAL
   * (`expr.integerAsLreal`) and the result type returned; under iec-3 and
   * --strict an error, but for an untyped literal. Undefined otherwise.
   */
  private realFunctionOfInteger(
    expr: FunctionCallExpression,
    nameUpper: string,
  ): IECType | undefined {
    delete expr.integerAsLreal;
    if (!REAL_OF_INTEGER.has(nameUpper) || expr.instance !== undefined) {
      return undefined;
    }
    const args = stripEnEno(expr.arguments);
    const arg = args[0];
    if (args.length !== 1 || arg === undefined || arg.isOutput) {
      return undefined;
    }
    const type = arg.value.resolvedType;
    if (type === undefined) return undefined;
    const base = this.integerBaseOf(type);
    if (base === undefined) return undefined;
    if (
      (this.strict || this.inOutErrors) &&
      !this.isUntypedNumericLiteral(arg.value)
    ) {
      const name = typeNameUtil(base);
      this.addError(
        `${nameUpper} takes ANY_REAL (IEC 61131-3 Table 29), not the integer ${typeNameUtil(type).startsWith("__INLINE_SUBRANGE") ? `subrange of ${name}` : typeNameUtil(type)}: convert it with ${name}_TO_LREAL or ${name}_TO_REAL`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
      return undefined;
    }
    expr.integerAsLreal = true;
    if (nameUpper === "TRUNC") {
      return ELEMENTARY_TYPES[
        this.features.has("trunc_dint") ? "DINT" : "LINT"
      ];
    }
    return ELEMENTARY_TYPES["LREAL"];
  }

  /**
   * Infer type of a method call expression (e.g., fb.method(args)).
   */
  private inferMethodCallType(
    expr: MethodCallExpression,
    scope: Scope,
  ): IECType | undefined {
    // Resolve the object expression
    const objType = this.resolveExprType(expr.object, scope);
    // `c.P.M()`: a call through a CONSTANT instance's interface property
    if (expr.object.kind === "VariableExpression") {
      this.refuseConstantInterfaceProperty(expr.object, scope);
    }

    // Resolve argument expressions
    for (const arg of expr.arguments) {
      this.resolveExprType(arg.value, scope);
    }

    // `F().M()`, `a.M().N()`, `F().b.M()`: the receiver is a call result.
    const resultOwner = this.callResultType(expr.object, scope);
    if (
      (expr.object.kind === "VariableExpression" &&
        this.isMemberChain(expr.object)) ||
      resultOwner !== undefined
    ) {
      const object = expr.object;
      const owner =
        object.kind === "VariableExpression"
          ? this.memberChainOwner(object, scope)
          : resultOwner;
      const method = this.checkMemberChainCall(
        expr,
        object.kind === "VariableExpression"
          ? { text: this.chainText(object), span: object.sourceSpan }
          : {
              text: this.callText(object),
              span: object.sourceSpan,
              callResult: true,
            },
        owner,
      );
      if (method) this.calledMethods.set(expr, method);
      const chainInputs = this.methodInputsOf(owner?.name, expr.methodName);
      if (owner?.name !== undefined) {
        this.checkMethodCallShapes(owner.name, expr, scope);
      }
      if (owner?.name !== undefined) {
        this.bindOutputs(
          this.callMethodParametersOf(owner.name, expr.methodName),
          expr.arguments,
          scope,
        );
      }
      this.checkMemberFbOutputBindings(expr, owner?.name, scope);
      this.adaptCharArguments(chainInputs, expr.arguments);
      this.validateInterfaceArguments(chainInputs, expr.arguments);
      this.validateStructArguments(chainInputs, expr.arguments);
      this.validateEnumArguments(chainInputs, expr.arguments);
      this.validateReferenceToArguments(chainInputs, expr.arguments, scope);
      this.validateInOutArguments(
        chainInputs,
        expr.arguments,
        scope,
        false,
        expr,
      );
      {
        this.checkStrictArguments(
          this.methodInputsOf(owner?.name, expr.methodName),
          expr.arguments,
          scope,
        );
      }
      const chainRet = method ? this.methodReturnType(method) : undefined;
      if (chainRet) expr.resolvedType = chainRet;
      return chainRet;
    }

    const methodInputs = this.methodInputs(objType, expr, scope);
    this.checkMethodOutputBindings(expr, objType, scope);
    if (objType?.typeKind === "elementary") {
      this.checkMethodCallShapes((objType as ElementaryType).name, expr, scope);
    }
    if (objType?.typeKind === "elementary") {
      this.checkMemberFbOutputBindings(
        expr,
        (objType as ElementaryType).name,
        scope,
      );
    }
    this.adaptCharArguments(
      methodInputs ??
        (objType?.typeKind === "elementary"
          ? this.interfaceMethodInputs(
              (objType as ElementaryType).name,
              expr.methodName,
            )
          : undefined),
      expr.arguments,
    );
    this.validateInterfaceArguments(methodInputs, expr.arguments);
    this.validateStructArguments(methodInputs, expr.arguments);
    this.validateEnumArguments(methodInputs, expr.arguments);
    this.validateReferenceToArguments(methodInputs, expr.arguments, scope);
    this.validateInOutArguments(
      methodInputs ??
        (objType?.typeKind === "elementary"
          ? this.onlyStringInOuts(
              this.interfaceMethodInputs(
                (objType as ElementaryType).name,
                expr.methodName,
              ) ??
                this.recordedOnly(
                  this.libraryMethodInputs(
                    (objType as ElementaryType).name,
                    expr.methodName,
                  ),
                ),
            )
          : undefined),
      expr.arguments,
      scope,
      false,
      expr,
    );
    {
      this.checkStrictArguments(
        this.methodInputs(objType, expr, scope),
        expr.arguments,
        scope,
      );
    }

    if (!objType || !this.ast) return undefined;

    // Get the type name for the object
    let objTypeName: string | undefined;
    if (objType.typeKind === "elementary") {
      objTypeName = (objType as ElementaryType).name;
    } else if (expr.object.kind === "VariableExpression") {
      const sym = scope.lookup(expr.object.name);
      if (sym?.kind === "variable") {
        objTypeName = sym.declaration?.type?.name;
      }
    }

    if (!objTypeName) return undefined;

    // Find the FB (or program) declaration and the method
    const method = this.methodsOfType(objTypeName)?.find(
      (m) => m.name.toUpperCase() === expr.methodName.toUpperCase(),
    );
    if (method) this.calledMethods.set(expr, method);
    // A library block's method (or a base's): its declared result type too
    const resultOf =
      method ?? this.libraryMethodOf(objTypeName, expr.methodName)?.method;
    const retType = resultOf ? this.methodReturnType(resultOf) : undefined;
    if (retType) expr.resolvedType = retType;
    return retType;
  }

  /** The method each method call of the unit resolved to, so a call on its result knows the result's declared type. */
  private calledMethods = new WeakMap<
    MethodCallExpression,
    MethodDeclaration
  >();

  /**
   * The declared result type of a call used as a receiver or with selectors:
   * a FUNCTION's, a method's (`inst.M()`, a chained call, a library block's),
   * or the type an access on a call result lands on. Undefined when unknown.
   */
  private callResultType(
    call: Expression,
    scope: Scope,
  ): AccessType | undefined {
    switch (call.kind) {
      case "FunctionCallExpression":
        if (call.instance !== undefined) return undefined;
        return call.functionName.includes(".")
          ? this.dottedMethodAnywhere(call.functionName, scope)?.returnType
          : this.symbolTables.lookupFunction(call.functionName)?.declaration
              .returnType;
      case "MethodCallExpression":
        return this.calledMethods.get(call)?.returnType;
      case "CallResultAccessExpression": {
        const type = call.resolvedType;
        if (type === undefined) return undefined;
        return type.typeKind === "reference"
          ? {
              name: typeNameUtil((type as ReferenceType).referencedType),
              referenceKind: "reference_to",
            }
          : { name: typeNameUtil(type), referenceKind: "none" };
      }
      default:
        return undefined;
    }
  }

  /** The method `inst.M` names, declared here or in a library block (or a base of one). */
  private dottedMethodAnywhere(
    functionName: string,
    scope: Scope,
  ): MethodDeclaration | undefined {
    const local = this.dottedMethod(functionName, scope);
    if (local !== undefined) return local;
    const parts = functionName.split(".");
    if (parts.length !== 2) return undefined;
    const sym = scope.lookup(parts[0]!);
    if (sym?.kind !== "variable") return undefined;
    const typeName = (sym.declaration as VarDeclaration | undefined)?.type.name;
    return (
      this.libraryMethod(typeName, parts[1]!) ??
      (typeName === undefined
        ? undefined
        : this.libraryMethodOf(typeName, parts[1]!)?.method)
    );
  }

  /** A method of a library function block or of one of its bases. */
  private libraryMethod(
    typeName: string | undefined,
    methodName: string,
  ): MethodDeclaration | undefined {
    const upper = methodName.toUpperCase();
    const seen = new Set<string>();
    let current = typeName;
    while (current !== undefined && !seen.has(current.toUpperCase())) {
      seen.add(current.toUpperCase());
      const fb = this.symbolTables.lookupFunctionBlock(current);
      if (fb?.libraryName === undefined) return undefined;
      const found = fb.declaration.methods.find(
        (m) => m.name.toUpperCase() === upper,
      );
      if (found) return found;
      current = fb.declaration.extends;
    }
    return undefined;
  }

  /** How a call is written in a message: `F()`, `fb.M()`, `F().a.M()`. */
  private callText(call: Expression): string {
    switch (call.kind) {
      case "FunctionCallExpression":
        return `${call.functionName}()`;
      case "MethodCallExpression":
        return `${this.callText(call.object)}.${call.methodName}()`;
      case "CallResultAccessExpression":
        return (
          this.callText(call.call) +
          call.accessChain
            .map((step) => (step.kind === "field" ? `.${step.name}` : "[...]"))
            .join("")
        );
      case "VariableExpression":
        return this.chainText(call);
      default:
        return "...";
    }
  }

  /** The object of `a.b.M()`, `arr[i].M()` or `THIS.f.M()`: a chain, not a bare name. */
  private isMemberChain(object: VariableExpression): boolean {
    const root = object.name.toUpperCase();
    return (
      (this.hasMemberAccess(object) && root !== "THIS" && root !== "SUPER") ||
      ((root === "THIS" || root === "SUPER") && object.fieldAccess.length > 0)
    );
  }

  /**
   * The declared type a member chain lands on, starting from the variable,
   * THIS (the enclosing FB) or SUPER (its base). A REFERENCE TO is used as its
   * target. Undefined when any step cannot be resolved.
   */
  private memberChainOwner(
    object: VariableExpression,
    scope: Scope,
  ): AccessType | undefined {
    const root = object.name.toUpperCase();
    let base: AccessType | undefined;
    if (root === "THIS" || root === "SUPER") {
      const fbName = this.currentFBName;
      const name =
        root === "THIS"
          ? fbName
          : this.ast?.functionBlocks.find(
              (f) => f.name.toUpperCase() === fbName?.toUpperCase(),
            )?.extends;
      base = name === undefined ? undefined : { name, referenceKind: "none" };
    } else {
      const sym = scope.lookup(object.name);
      base =
        sym?.kind === "variable"
          ? (sym.declaration as VarDeclaration | undefined)?.type
          : undefined;
    }
    if (!base) return undefined;
    const owner = resolveAccessType(base, object, this.accessLookup);
    if (owner?.referenceKind === "reference_to" && !owner.referenceChain) {
      return { name: owner.name, referenceKind: "none" };
    }
    return owner;
  }

  /** Dotted calls already checked, so an expression visited twice reports once. */
  private checkedDottedCalls = new WeakSet<FunctionCallExpression>();

  /**
   * Check `v.M(args)` on a variable: an instance of a function block or
   * interface of this compile must have the method (its own, a base's or an
   * action); a value that is no instance (elementary, STRING, STRUCT, enum,
   * array, POINTER TO, REF_TO) has no methods. A REFERENCE TO is checked as
   * its target. Library and unresolved types are not checked.
   */
  private checkDottedMethodCall(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const parts = expr.functionName.split(".");
    if (parts.length !== 2 || !this.ast) return;
    if (this.checkedDottedCalls.has(expr)) return;
    this.checkedDottedCalls.add(expr);
    const [prefix, methodName] = parts as [string, string];
    const prefixUpper = prefix.toUpperCase();
    if (prefixUpper === "THIS" || prefixUpper === "SUPER") return;
    const sym = scope.lookup(prefix);
    // A member the enclosing FB inherits is checked as its own
    const type =
      sym === undefined
        ? this.inheritedMemberType(prefix)
        : sym.kind === "variable"
          ? (sym.declaration as VarDeclaration | undefined)?.type
          : undefined;
    if (!type) return;
    const span = expr.sourceSpan;
    const notInstance = (): void =>
      this.addError(
        `Cannot call method '${methodName}' on '${prefix}': it is not a function block instance`,
        span.startLine,
        span.startCol,
        span.file,
      );
    const kind = this.callTargetKind(type);
    if (kind === undefined) {
      this.checkLibraryMethodCall(type, methodName, span);
      return;
    }
    const upper = this.aliasBase(type.name);
    if (
      kind !== "value" &&
      this.lookupChainMethod(upper, methodName) !== "missing"
    ) {
      return;
    }
    const direct =
      type.arrayDimensions === undefined &&
      (type.referenceKind === "none" || type.referenceKind === "reference_to");
    const member = direct ? this.lookupMember(upper, methodName) : undefined;
    if (member !== undefined) {
      // `inst.fb(...)` reaches the member: the same access rule as `inst.fb`.
      this.refuseInternalMember(upper, methodName, expr);
      if (this.callTargetKind(member.type) === "value") {
        this.addError(
          `Cannot call '${prefix}.${methodName}': it is a member that is not a function block instance, not a method`,
          span.startLine,
          span.startCol,
          span.file,
        );
      } else {
        this.checkFbCallArgumentNames(member.type, expr.arguments);
      }
      return;
    }
    if (kind === "value") {
      notInstance();
      return;
    }
    const isFb = kind === "fb";
    const owner =
      this.ast.functionBlocks.find((f) => f.name.toUpperCase() === upper)
        ?.name ??
      this.ast.interfaces.find((i) => i.name.toUpperCase() === upper)?.name ??
      upper;
    this.addError(
      `${isFb ? "Function block" : "Interface"} '${owner}' has no method '${methodName}'`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /**
   * `v.M()` on a library block whose archive lists all its members: M must be
   * a method or action of the block or of a base, or a member (an FB instance).
   */
  private checkLibraryMethodCall(
    type: VarDeclaration["type"],
    methodName: string,
    span: FunctionCallExpression["sourceSpan"],
  ): void {
    if (
      type.arrayDimensions !== undefined ||
      type.referenceChain !== undefined ||
      (type.referenceKind !== "none" && type.referenceKind !== "reference_to")
    ) {
      return;
    }
    const upper = this.aliasBase(type.name);
    if (
      this.ast?.functionBlocks.some((f) => f.name.toUpperCase() === upper) ===
      true
    ) {
      return;
    }
    if (this.resolveFieldTypeAnywhere(upper, methodName) !== undefined) return;
    const methodUpper = methodName.toUpperCase();
    const seen = new Set<string>();
    let current: string | undefined = upper;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const lib = this.symbolTables.lookupFunctionBlock(current);
      if (lib?.libraryMethodNames === undefined) return;
      if (lib.libraryMethodNames.some((m) => m.toUpperCase() === methodUpper)) {
        return;
      }
      current = lib.declaration.extends?.toUpperCase();
    }
    const owner = this.symbolTables.lookupFunctionBlock(upper)?.name ?? upper;
    this.addError(
      `Function block '${owner}' has no method '${methodName}'`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /**
   * What a declared type is as a call target: "value" when it surely has no
   * methods (elementary, STRING, STRUCT, enum, array, POINTER TO, REF_TO),
   * "fb" or "interface" when this compile declares it; undefined otherwise.
   * A REFERENCE TO is its target.
   */
  private callTargetKind(
    type: VarDeclaration["type"],
  ): "value" | "fb" | "interface" | undefined {
    if (!this.ast) return undefined;
    if (
      type.referenceKind === "pointer_to" ||
      type.referenceKind === "ref_to"
    ) {
      return "value";
    }
    if (type.referenceChain !== undefined) return undefined;
    if (type.arrayDimensions !== undefined) return "value";
    const upper = this.aliasBase(type.name);
    const def = this.ast.types.find(
      (td) => td.name.toUpperCase() === upper,
    )?.definition;
    if (
      ELEMENTARY_TYPES[upper] !== undefined ||
      upper === "STRING" ||
      upper === "WSTRING" ||
      (def !== undefined && def.kind !== "TypeReference")
    ) {
      return "value";
    }
    if (this.ast.functionBlocks.some((f) => f.name.toUpperCase() === upper)) {
      return "fb";
    }
    if (this.ast.interfaces.some((i) => i.name.toUpperCase() === upper)) {
      return "interface";
    }
    return undefined;
  }

  /** The named arguments of a call of `method` that name none of its parameters. */
  private unknownMethodArguments(
    method: MethodDeclaration,
    args: readonly Argument[],
  ): Argument[] {
    const params = new Set(
      method.varBlocks
        .filter(
          (b) =>
            b.blockType === "VAR_INPUT" ||
            b.blockType === "VAR_IN_OUT" ||
            b.blockType === "VAR_OUTPUT",
        )
        .flatMap((b) => b.declarations.flatMap((d) => d.names))
        .map((n) => n.toUpperCase()),
    );
    return stripEnEno([...args]).filter(
      (a) => a.name !== undefined && !params.has(a.name.toUpperCase()),
    );
  }

  /** Method calls whose argument names were already checked. */
  private checkedMethodCallNames = new WeakSet<FunctionCallExpression>();

  /**
   * `inst.M(name := v)`, `THIS.M(...)`, `SUPER.M(...)`, `PRG.M(...)` and a bare
   * `M(...)` of the enclosing block or program: each named argument must name
   * a parameter of the method, which the generated C++ binds by name and
   * would otherwise drop. Methods this compile does not declare are skipped.
   */
  private checkMethodCallArgumentNames(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (expr.instance || this.checkedMethodCallNames.has(expr)) return;
    this.checkedMethodCallNames.add(expr);
    if (!expr.arguments.some((a) => a.name !== undefined)) return;
    const parts = expr.functionName.split(".");
    const enclosing = this.currentFBName ?? this.currentProgram?.name;
    let owner: string | undefined;
    let methodName: string;
    if (parts.length === 1) {
      methodName = parts[0]!;
      // A FUNCTION or a variable (an FB instance) of that name is called
      // instead, unless the enclosing block has a method of that name.
      // A method of the enclosing block hides a global of its name, not a local.
      const own = this.ownMethod(methodName) !== undefined;
      const sym = scope.lookup(methodName);
      const global =
        sym !== undefined &&
        sym === this.symbolTables.globalScope.lookup(methodName);
      if (!own && this.symbolTables.lookupFunction(methodName) !== undefined) {
        return;
      }
      if (sym?.kind === "variable" && !(own && global)) return;
      if (!own && this.calledInstance(methodName, scope)) return;
      owner = enclosing;
    } else if (parts.length === 2) {
      methodName = parts[1]!;
      const prefix = parts[0]!.toUpperCase();
      if (prefix === "THIS") {
        owner = enclosing;
      } else if (prefix === "SUPER") {
        owner =
          this.currentFBName === undefined
            ? undefined
            : this.ast?.functionBlocks.find(
                (f) =>
                  f.name.toUpperCase() === this.currentFBName!.toUpperCase(),
              )?.extends;
      } else {
        const sym = scope.lookup(parts[0]!);
        if (sym?.kind === "program") {
          owner = sym.name;
        } else if (sym?.kind === "variable") {
          const type = (sym.declaration as VarDeclaration | undefined)?.type;
          if (
            type !== undefined &&
            type.arrayDimensions === undefined &&
            (type.referenceKind === "none" ||
              type.referenceKind === "reference_to")
          ) {
            owner = this.aliasBase(type.name);
          }
        }
      }
    } else {
      return;
    }
    if (owner === undefined) return;
    const ownerUpper = owner.toUpperCase();
    const isProgram =
      this.ast?.programs.some((p) => p.name.toUpperCase() === ownerUpper) ===
      true;
    const found = isProgram
      ? this.methodsOfType(owner)?.find(
          (m) => m.name.toUpperCase() === methodName.toUpperCase(),
        )
      : (this.lookupChainMethod(owner, methodName) ??
        this.libraryChainMethod(owner, methodName));
    if (found === undefined || typeof found === "string") return;
    const ownerName =
      [
        ...(this.ast?.functionBlocks ?? []),
        ...(this.ast?.programs ?? []),
        ...(this.ast?.interfaces ?? []),
      ].find((d) => d.name.toUpperCase() === ownerUpper)?.name ?? owner;
    for (const arg of this.unknownMethodArguments(found, expr.arguments)) {
      this.addError(
        `Method '${found.name}' of '${ownerName}' has no parameter named '${arg.name ?? ""}'`,
        arg.sourceSpan.startLine,
        arg.sourceSpan.startCol,
        arg.sourceSpan.file,
      );
    }
  }

  /** Calls of a standard function's name resolved to a library FUNCTION of it. */
  private libraryOverloads = new WeakMap<
    FunctionCallExpression,
    FunctionSymbol | null
  >();

  /** The library FUNCTION this call resolves to instead of the standard one. */
  private libraryOverload(
    expr: FunctionCallExpression,
  ): FunctionSymbol | undefined {
    let found = this.libraryOverloads.get(expr);
    if (found === undefined) {
      found =
        (this.findUserFunction(expr.functionName)
          ? undefined
          : libraryOverloadFor(expr, this.symbolTables, this.stdRegistry)) ??
        null;
      this.libraryOverloads.set(expr, found);
      if (found?.libraryName !== undefined) {
        expr.libraryFunction = found.libraryName;
      }
    }
    return found ?? undefined;
  }

  /** Standard function calls whose arguments were already bound. */
  private boundStdFunctionCalls = new WeakSet<FunctionCallExpression>();
  /** Standard function calls whose named arguments could not be bound. */
  private unboundStdFunctionCalls = new WeakSet<FunctionCallExpression>();

  /** True when the arguments of standard function call `expr` were refused (repeated, missing or unknown). */
  isUnboundStdCall(expr: FunctionCallExpression): boolean {
    return this.unboundStdFunctionCalls.has(expr);
  }
  /** Calls whose enumeration ordering arguments were checked, and whether one was refused. */
  private enumOrderingChecked = new WeakMap<FunctionCallExpression, boolean>();

  /**
   * A standard function call with named arguments: put its arguments in the
   * IEC parameter order every later pass and the C++ call rely on, and refuse
   * names the function does not declare. A user FUNCTION of the name, an FB
   * instance or an own program method is not a standard function call.
   */
  private bindStdFunctionCallArguments(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (!this.stdRegistry || expr.instance) return;
    if (this.boundStdFunctionCalls.has(expr)) return;
    this.boundStdFunctionCalls.add(expr);
    const name = expr.functionName;
    if (name.includes(".") || this.findUserFunction(name)) return;
    if (scope.lookup(name)?.kind === "variable") return;
    if (this.calledInstance(name, scope)) return;
    if (this.ownMethod(name)) return;
    if (this.libraryOverload(expr)) return;
    const upper = name.toUpperCase();
    const desc = this.stdRegistry.lookup(upper);
    let params = desc?.params;
    let variadic = desc?.isVariadic === true;
    if (!params && this.stdRegistry.resolveConversion(upper)) {
      params = [{ name: "IN", constraint: "ANY", isByRef: false }];
      variadic = false;
    }
    if (!params && this.symbolTables.lookupFunction(upper) === undefined) {
      params = this.stdRegistry.resolveTypedTrunc(upper)?.params;
    }
    if (!params) return;
    const binding = bindStdFunctionArguments(
      desc?.name ?? upper,
      params,
      variadic,
      expr.arguments,
    );
    for (const issue of binding.issues) {
      const span = issue.argument?.sourceSpan ?? expr.sourceSpan;
      if (issue.severity === "error") {
        this.addError(issue.message, span.startLine, span.startCol, span.file);
      } else {
        this.addWarning(
          issue.message,
          span.startLine,
          span.startCol,
          span.file,
        );
      }
    }
    if (binding.ordered) expr.arguments = binding.ordered;
    if (binding.failed) this.unboundStdFunctionCalls.add(expr);
    // A conversion's or ANY_* input's argument needs an elementary value
    const conversion =
      desc === undefined ||
      desc.name.toUpperCase().startsWith("TO_") ||
      this.stdRegistry.resolveConversion(upper) !== undefined;
    const inputs = stripEnEno([...expr.arguments]).filter((a) => !a.isOutput);
    inputs.forEach((arg, i) => {
      const param =
        arg.name !== undefined
          ? params.find((p) => p.name.toUpperCase() === arg.name!.toUpperCase())
          : params[Math.min(i, params.length - 1)];
      if (
        conversion ||
        (param !== undefined && !param.isByRef && param.constraint !== "ANY")
      ) {
        this.settleValueBesideNonElementaryGlobal(arg.value, scope);
      }
    });
  }

  /** Function calls whose argument names were already checked. */
  private checkedFunctionCallNames = new WeakSet<FunctionCallExpression>();
  /** Function calls → how many of their named arguments name no parameter (reported here). */
  private misnamedArgumentCalls = new WeakMap<FunctionCallExpression, number>();

  /** How many named arguments of `expr` name no parameter of the function it calls. */
  misnamedArgumentCount(expr: FunctionCallExpression): number {
    return this.misnamedArgumentCalls.get(expr) ?? 0;
  }

  /**
   * `F(name := v)` of a user or library FUNCTION: each named argument must
   * name a VAR_INPUT, VAR_IN_OUT or VAR_OUTPUT of F, which the generated C++
   * binds by name and would otherwise drop. Standard functions, FB instances
   * and the enclosing program's methods are bound elsewhere and skipped.
   */
  private checkFunctionCallArgumentNames(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (expr.instance || this.checkedFunctionCallNames.has(expr)) return;
    this.checkedFunctionCallNames.add(expr);
    if (!expr.arguments.some((a) => a.name !== undefined)) return;
    const name = expr.functionName;
    if (name.includes(".")) return;
    if (scope.lookup(name)?.kind === "variable") return;
    if (this.calledInstance(name, scope)) return;
    if (this.ownMethod(name)) return;
    let declaredName: string;
    let params: string[];
    let library: string | undefined;
    const userFn = this.findUserFunction(name);
    if (userFn) {
      declaredName = userFn.name;
      params = userFn.varBlocks
        .filter(
          (b) =>
            b.blockType === "VAR_INPUT" ||
            b.blockType === "VAR_IN_OUT" ||
            b.blockType === "VAR_OUTPUT",
        )
        .flatMap((b) => b.declarations.flatMap((d) => d.names));
    } else {
      const upper = name.toUpperCase();
      const overload = this.libraryOverload(expr);
      if (
        overload === undefined &&
        (this.stdRegistry?.lookup(upper) !== undefined ||
          this.stdRegistry?.resolveConversion(upper) !== undefined)
      ) {
        return;
      }
      const libFn = overload ?? this.symbolTables.lookupFunction(name);
      if (libFn === undefined) return;
      declaredName = libFn.name;
      params = libFn.parameters.map((p) => p.name);
      library = libFn.libraryName;
    }
    const known = new Set(params.map((p) => p.toUpperCase()));
    for (const arg of stripEnEno([...expr.arguments])) {
      if (arg.name === undefined || known.has(arg.name.toUpperCase())) continue;
      this.misnamedArgumentCalls.set(
        expr,
        this.misnamedArgumentCount(expr) + 1,
      );
      // A library FUNCTION (one that replaces a standard function of its
      // name, say) names its library and parameters.
      const detail =
        library === undefined || library === STD_FUNCTIONS_LIBRARY
          ? ""
          : ` (the FUNCTION of library ${library}; its parameters: ${params.join(", ") || "none"})`;
      this.addError(
        `Function '${declaredName}' has no parameter named '${arg.name}'${detail}`,
        arg.sourceSpan.startLine,
        arg.sourceSpan.startCol,
        arg.sourceSpan.file,
      );
    }
  }

  /** Member-chain calls already checked, so an expression visited twice reports once. */
  private checkedChainCalls = new WeakSet<MethodCallExpression>();

  /**
   * Check `a.b.M(args)` against the type the chain lands on: it must be a
   * function block (or interface) instance that has the method, and named or
   * positional arguments must fit its parameters. Nothing is reported for a
   * type this compile does not declare. Returns the method when found.
   */
  private checkMemberChainCall(
    expr: MethodCallExpression,
    object: { text: string; span: SourceSpan; callResult?: true },
    owner: AccessType | undefined,
  ): MethodDeclaration | undefined {
    if (!owner || !this.ast) return undefined;
    const report = !this.checkedChainCalls.has(expr);
    this.checkedChainCalls.add(expr);
    const error = (message: string, span: SourceSpan): void => {
      if (report) {
        this.addError(message, span.startLine, span.startCol, span.file);
      }
    };
    const upper = owner.name.toUpperCase();
    // A call result held by reference or address: `^` cannot follow a call.
    if (object.callResult === true && owner.referenceKind !== "none") {
      error(
        `Cannot call method '${expr.methodName}' on '${object.text}': its result is a REFERENCE TO or POINTER TO; assign the result to a variable first`,
        object.span,
      );
      return undefined;
    }
    // A METHOD of the block wins over a member of its name (`pa^.X()`)
    const ownMethod = this.lookupChainMethod(
      owner.name.toUpperCase(),
      expr.methodName,
    );
    const member =
      owner.referenceKind === "none" &&
      (ownMethod === undefined || ownMethod === "missing") &&
      !this.libraryChainHasMethod(owner.name, expr.methodName)
        ? this.lookupMember(owner.name, expr.methodName)
        : undefined;
    if (member !== undefined && object.callResult === true) {
      error(
        `'${object.text}.${expr.methodName}' is a member of a call result, not a method; assign the result to a variable first`,
        expr.methodNameSpan ?? expr.sourceSpan,
      );
      return undefined;
    }
    // `a.b.fb(args)`: invoking a function block instance held in a member
    if (
      member !== undefined &&
      member.type.referenceKind === "none" &&
      member.type.arrayDimensions === undefined &&
      (this.callTargetKind(member.type) === "fb" ||
        this.symbolTables.lookupFunctionBlock(member.type.name) !== undefined)
    ) {
      expr.fbInstanceCall = true;
      if (report) this.checkFbCallArgumentNames(member.type, expr.arguments);
      return undefined;
    }
    if (member !== undefined) {
      error(
        `'${object.text}.${expr.methodName}' is a member that is not a function block instance, not a method`,
        expr.methodNameSpan ?? expr.sourceSpan,
      );
      return undefined;
    }
    const isFb = this.ast.functionBlocks.some(
      (f) => f.name.toUpperCase() === upper,
    );
    const isInterface = this.ast.interfaces.some(
      (i) => i.name.toUpperCase() === upper,
    );
    const isPlainValue =
      owner.referenceKind !== "none" ||
      owner.arrayDimensions !== undefined ||
      ELEMENTARY_TYPES[upper] !== undefined ||
      this.ast.types.some((t) => t.name.toUpperCase() === upper);
    if ((!isFb && !isInterface) || isPlainValue) {
      if (isPlainValue) {
        error(
          `Cannot call method '${expr.methodName}' on '${object.text}': it is not a function block instance`,
          object.span,
        );
      }
      return undefined;
    }

    const found = this.lookupChainMethod(upper, expr.methodName);
    if (found === "missing") {
      error(
        `${isFb ? "Function block" : "Interface"} '${owner.name}' has no method '${expr.methodName}'`,
        expr.methodNameSpan ?? expr.sourceSpan,
      );
      return undefined;
    }
    if (found === undefined || found === "action") return undefined;
    this.checkChainMethodAccess(found, expr.sourceSpan, error);

    const params = found.varBlocks
      .filter(
        (b) =>
          b.blockType === "VAR_INPUT" ||
          b.blockType === "VAR_IN_OUT" ||
          b.blockType === "VAR_OUTPUT",
      )
      .flatMap((b) => b.declarations)
      .flatMap((d) => d.names.map((n) => n.toUpperCase()));
    const args = stripEnEno(expr.arguments);
    for (const arg of this.unknownMethodArguments(found, args)) {
      error(
        `Method '${found.name}' of '${owner.name}' has no parameter named '${arg.name ?? ""}'`,
        arg.sourceSpan,
      );
    }
    const positional = args.filter((a) => a.name === undefined);
    const extra = positional[params.length];
    if (extra) {
      error(
        `Method '${found.name}' of '${owner.name}' takes ${params.length} argument${params.length === 1 ? "" : "s"}, got ${positional.length}`,
        extra.sourceSpan,
      );
    }
    return found;
  }

  /**
   * A PRIVATE or PROTECTED method reached through a member chain is called on
   * another instance, which only the declaring function block may do (a
   * derived block may not; the C++ would not build). Same messages as `inst.M()`,
   * but a PROTECTED one called from a derived block names the other instance.
   */
  private checkChainMethodAccess(
    method: MethodDeclaration,
    span: SourceSpan,
    error: (message: string, span: SourceSpan) => void,
  ): void {
    if (method.visibility === "PUBLIC" || !this.ast) return;
    const declaring = this.ast.functionBlocks.find((f) =>
      f.methods.includes(method),
    );
    if (!declaring) return;
    if (this.currentFBName?.toUpperCase() === declaring.name.toUpperCase()) {
      return;
    }
    // A derived block may call it on itself, not on another instance
    const derived =
      this.currentFBName !== undefined &&
      this.fbLineage(this.currentFBName).has(declaring.name.toUpperCase());
    error(
      method.visibility === "PRIVATE"
        ? `Cannot call PRIVATE method '${method.name}' of '${declaring.name}' from outside '${declaring.name}'.`
        : derived
          ? `Cannot call PROTECTED method '${method.name}' of '${declaring.name}' on another instance from '${this.currentFBName!}'; a derived block calls it on itself only`
          : `Cannot call PROTECTED method '${method.name}' of '${declaring.name}' from '${this.currentFBName ?? "PROGRAM"}'.`,
      span,
    );
  }

  /**
   * A method or action of a function block or interface this compile
   * declares, base types included: "missing" when every type on the way is
   * declared here and none has it, undefined when a base is not declared here.
   */
  private lookupChainMethod(
    typeName: string,
    methodName: string,
    depth = 0,
  ): MethodDeclaration | "action" | "missing" | undefined {
    if (!this.ast || depth >= 32) return undefined;
    const upper = typeName.toUpperCase();
    const methodUpper = methodName.toUpperCase();
    const fb = this.ast.functionBlocks.find(
      (f) => f.name.toUpperCase() === upper,
    );
    if (fb) {
      const own = fb.methods.find((m) => m.name.toUpperCase() === methodUpper);
      if (own) return own;
      if (fb.actions.some((a) => a.name.toUpperCase() === methodUpper)) {
        return "action";
      }
      return fb.extends === undefined
        ? "missing"
        : this.lookupChainMethod(fb.extends, methodName, depth + 1);
    }
    const itf = this.ast.interfaces.find((i) => i.name.toUpperCase() === upper);
    if (!itf) return undefined;
    const own = itf.methods.find((m) => m.name.toUpperCase() === methodUpper);
    if (own) return own;
    let unknownBase = false;
    for (const base of itf.extends ?? []) {
      if (isQueryInterfaceBase(base)) continue;
      const found = this.lookupChainMethod(base, methodName, depth + 1);
      if (found === undefined) unknownBase = true;
      else if (found !== "missing") return found;
    }
    return unknownBase ? undefined : "missing";
  }

  /**
   * A METHOD `method` of a library FB on the chain of `typeName` (a block of
   * this compile extending one included), from archives that list methods.
   */
  private libraryChainHasMethod(typeName: string, method: string): boolean {
    const upper = method.toUpperCase();
    const seen = new Set<string>();
    let current: string | undefined = typeName.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const name: string = current;
      const own = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === name,
      );
      if (own !== undefined) {
        current = own.extends?.toUpperCase();
        continue;
      }
      const sym = this.symbolTables.lookupFunctionBlock(name);
      if (sym?.libraryName === undefined) return false;
      const names =
        sym.libraryMethodNames ??
        sym.libraryMethods?.()?.map((m) => m.name) ??
        [];
      if (names.some((n) => n.toUpperCase() === upper)) return true;
      current = sym.declaration.extends?.toUpperCase();
    }
    return false;
  }

  /** The declaration of METHOD `method` of a library FB on the chain of `typeName`, when its archive lists it. */
  private libraryChainMethod(
    typeName: string,
    method: string,
  ): MethodDeclaration | undefined {
    const upper = method.toUpperCase();
    const seen = new Set<string>();
    let current: string | undefined = typeName.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const name: string = current;
      const own = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === name,
      );
      if (own !== undefined) {
        current = own.extends?.toUpperCase();
        continue;
      }
      const sym = this.symbolTables.lookupFunctionBlock(name);
      if (sym?.libraryName === undefined) return undefined;
      const methods = sym.libraryMethods?.();
      const found = methods?.find((m) => m.name.toUpperCase() === upper);
      if (found !== undefined) return found;
      // Listed by name only (no signature): this FB declares it, unresolved
      if (
        sym.libraryMethodNames?.some((n) => n.toUpperCase() === upper) === true
      ) {
        return undefined;
      }
      current = sym.declaration.extends?.toUpperCase();
    }
    return undefined;
  }

  /** `a.b[...].c^` as written, for messages. */
  private chainText(object: VariableExpression): string {
    const steps = object.accessChain ?? [
      ...(object.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: object.subscripts }]
        : []),
      ...object.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ];
    return (
      object.name +
      steps
        .map((step) =>
          step.kind === "field"
            ? `.${step.name}`
            : step.kind === "subscript"
              ? "[...]"
              : "^",
        )
        .join("")
    );
  }

  /** The methods of the FB or PROGRAM named `typeName` (not inherited ones). */
  private methodsOfType(typeName: string): MethodDeclaration[] | undefined {
    const upper = typeName.toUpperCase();
    return (
      this.ast?.functionBlocks.find((f) => f.name.toUpperCase() === upper)
        ?.methods ??
      this.ast?.programs.find((p) => p.name.toUpperCase() === upper)?.methods
    );
  }

  /** The method `PRG_A.M` names when `PRG_A` is a program (feature program_methods). */
  private reachedProgramMethod(
    name: string,
    scope: Scope,
  ): MethodDeclaration | undefined {
    const parts = name.split(".");
    if (parts.length !== 2 || !this.features.has("program_methods")) {
      return undefined;
    }
    const sym = scope.lookup(parts[0]!);
    if (sym?.kind !== "program") return undefined;
    const upper = parts[1]!.toUpperCase();
    return this.methodsOfType(sym.name)?.find(
      (m) => m.name.toUpperCase() === upper,
    );
  }

  /**
   * `__ISVALIDREF` and `XSIZEOF` in a top-level or CONFIGURATION global's
   * initial value; the initial value of an elementary global is checked as
   * an assignment to the global, as a POU variable's is.
   */
  private markGlobalVendorOperators(ast: CompilationUnit): void {
    const scopes: Array<{ blocks: VarBlock[]; scope: Scope }> = [
      { blocks: ast.globalVarBlocks, scope: this.symbolTables.globalScope },
      ...ast.configurations.map((c) => ({
        blocks: c.varBlocks,
        scope: this.configurationGlobalScope(c.varBlocks),
      })),
    ];
    for (const { blocks, scope } of scopes) {
      for (const block of blocks) {
        for (const decl of block.declarations) {
          const value = decl.initialValue;
          if (!value) continue;
          let hasOperator = false;
          walkAST(value, (node) => {
            if (node.kind !== "FunctionCallExpression") return;
            const call = node as FunctionCallExpression;
            this.vendorOperatorCallType(
              call,
              call.functionName.toUpperCase(),
              scope,
            );
            if (call.vendorOperator !== undefined) hasOperator = true;
          });
          const targetType = ELEMENTARY_TYPES[decl.type.name.toUpperCase()];
          // NOT of an untyped constant takes the global's bit string type
          if (decl.type.arrayDimensions === undefined) {
            typeUntypedNot(value, this.aliasBase(decl.type.name).toUpperCase());
          }
          // Checked as a POU variable's initial value is (checkVarBlocks); an
          // address stored is refuseNarrowAddressInGlobals's, a CHAR value
          // checkCharInitialValue's.
          const valueType =
            targetType !== undefined &&
            (decl.type.referenceKind ?? "none") === "none" &&
            decl.type.referenceChain === undefined &&
            decl.type.arrayDimensions === undefined &&
            !this.reportedCharValues.has(value) &&
            (hasOperator || !this.storesAddress(value))
              ? this.resolveExprType(value, scope)
              : undefined;
          if (targetType !== undefined && valueType !== undefined) {
            this.ltimeStores.add(value);
            this.validateAssignment(
              targetType,
              valueType,
              {
                kind: "VariableExpression",
                sourceSpan: decl.sourceSpan,
                name: decl.names[0] ?? "<unnamed>",
                fieldAccess: [],
                subscripts: [],
                isDereference: false,
              },
              value,
            );
          }
        }
      }
    }
  }

  /** A scope holding a CONFIGURATION's globals, over the global scope. */
  private configurationGlobalScope(blocks: readonly VarBlock[]): Scope {
    const scope = new SymbolScope(
      "configuration",
      this.symbolTables.globalScope,
    );
    for (const block of blocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          try {
            scope.define({
              name,
              kind: "variable",
              declaration: decl,
              isInput: false,
              isOutput: false,
              isInOut: false,
              isExternal: false,
              isGlobal: true,
              isRetain: block.isRetain,
            });
          } catch {
            // A duplicate is reported by the analyzer.
          }
        }
      }
    }
    return scope;
  }

  /** The declared type of a query operator argument (`THIS^.a`, parenthesized). */
  private queryAccessType(
    expr: Expression,
    scope: Scope,
  ): AccessType | undefined {
    const inner = unparenthesized(expr);
    if (inner.kind !== "VariableExpression") return undefined;
    if (this.isSelfMember(inner)) {
      return resolveAccessType(
        { name: this.currentFBName!, referenceKind: "none" },
        inner,
        this.accessLookup,
      );
    }
    return this.accessedType(inner, scope);
  }

  /** The source or destination interface a query operator argument names. */
  private queryInterfaceName(
    expr: Expression,
    scope: Scope,
  ): string | undefined {
    const type = this.queryAccessType(expr, scope);
    if (
      type === undefined ||
      (type.referenceKind ?? "none") !== "none" ||
      type.arrayDimensions !== undefined
    ) {
      return undefined;
    }
    return this.interfaceNamed(type.name)?.name;
  }

  /** `dest` points at FB `pointee` or a base of it, for `__QUERYPOINTER`. */
  private pointerPointeeReaches(pointee: string, implementer: string): boolean {
    let current: string | undefined = implementer.toUpperCase();
    const want = this.aliasBase(pointee).toUpperCase();
    for (let depth = 0; depth < 32 && current !== undefined; depth++) {
      if (current === want) return true;
      current = this.symbolTables
        .lookupFunctionBlock(current)
        ?.declaration.extends?.toUpperCase();
    }
    return false;
  }

  /**
   * `__QUERYINTERFACE(itfSource, itfDest)` and `__QUERYPOINTER(itfSource,
   * pDest)`: the source must be a queryable interface; the destination of the
   * first must be one too (a warning by default), the second a pointer to a
   * function block the source's instances derive from (a warning by default).
   */
  private checkQueryOperator(
    expr: FunctionCallExpression,
    op: "__QUERYINTERFACE" | "__QUERYPOINTER",
    scope: Scope,
  ): void {
    const span = expr.sourceSpan;
    const report = (message: string, error = true): void => {
      if (error) {
        this.addError(message, span.startLine, span.startCol, span.file);
      } else {
        this.addWarning(message, span.startLine, span.startCol, span.file);
      }
    };
    const args = stripEnEno([...expr.arguments]).filter((a) => !a.isOutput);
    if (args.length !== 2) {
      report(
        `${op} takes two arguments: the source interface and the destination`,
      );
      return;
    }
    const sourceItf = this.queryInterfaceName(args[0]!.value, scope);
    if (sourceItf === undefined) {
      report(`${op} needs an interface variable as its source`);
      return;
    }
    const sourceDecl = interfaceNamedIn(sourceItf, this.ast!);
    if (
      sourceDecl === undefined ||
      !interfaceIsQueryable(sourceDecl, this.ast!)
    ) {
      report(
        `The source interface '${sourceItf}' of ${op} must EXTEND __SYSTEM.IQueryInterface; TwinCAT XAE refuses the query`,
        this.strict,
      );
      if (this.strict) return;
    }
    if (op === "__QUERYINTERFACE") {
      const destItf = this.queryInterfaceName(args[1]!.value, scope);
      if (destItf === undefined) {
        report(`${op} needs an interface variable as its destination`);
        return;
      }
      const destDecl = interfaceNamedIn(destItf, this.ast!);
      if (
        destDecl === undefined ||
        !interfaceIsQueryable(destDecl, this.ast!)
      ) {
        report(
          `The destination interface '${destItf}' of __QUERYINTERFACE does not EXTEND __SYSTEM.IQueryInterface; the query is not portable`,
          this.strict,
        );
      }
      return;
    }
    const dest = this.queryAccessType(args[1]!.value, scope);
    const kind = dest?.referenceKind ?? "none";
    // `p : PFB` with `TYPE PFB : POINTER TO FB`: a typed pointer through its alias
    const aliased =
      dest !== undefined &&
      kind === "none" &&
      dest.arrayDimensions === undefined
        ? this.pointerAliasDefinition(dest.name)
        : undefined;
    if (aliased !== undefined) {
      const single =
        (aliased.referenceChain?.length ?? 1) === 1 &&
        aliased.arrayDimensions === undefined;
      this.checkQueryPointee(
        expr,
        single ? this.aliasBase(aliased.name) : undefined,
        this.queryPointeeSpelling(aliased),
        sourceItf,
        report,
      );
      return;
    }
    if (dest === undefined || (kind !== "pointer_to" && kind !== "ref_to")) {
      report(
        `The destination of __QUERYPOINTER must be a typed POINTER TO or REF_TO, not ${dest === undefined ? "an expression" : "PVOID or a value"}`,
      );
      return;
    }
    // XAE does not check the pointee: any typed pointer builds and receives
    // ADR(instance). A pointee the instance cannot be is a warning.
    const pointee =
      (dest.referenceChain?.length ?? 1) === 1 &&
      dest.arrayDimensions === undefined
        ? this.aliasBase(dest.name)
        : undefined;
    this.checkQueryPointee(
      expr,
      pointee,
      this.queryPointeeSpelling(dest),
      sourceItf,
      report,
    );
  }

  /** A `__QUERYPOINTER` pointee the source's instances cannot be: a warning, an error under --strict. */
  private checkQueryPointee(
    expr: FunctionCallExpression,
    pointee: string | undefined,
    spelling: string,
    sourceItf: string,
    report: (message: string, error?: boolean) => void,
  ): void {
    const isFb =
      pointee !== undefined &&
      this.symbolTables.lookupFunctionBlock(pointee) !== undefined;
    if (isFb) delete expr.queryPointerAddress;
    else expr.queryPointerAddress = true;
    const implementers = (this.ast?.functionBlocks ?? [])
      .filter((fb) => this.fbImplements(fb.name, sourceItf) === true)
      .map((fb) => fb.name);
    if (
      !isFb ||
      (implementers.length > 0 &&
        !implementers.some((fb) => this.pointerPointeeReaches(pointee, fb)))
    ) {
      report(
        `The destination '${spelling}' of __QUERYPOINTER is no FUNCTION_BLOCK that implements '${sourceItf}' or a base of one; the query returns TRUE with a pointer of that type to the instance`,
        this.strict,
      );
    }
  }

  /** The pointee of a `__QUERYPOINTER` destination as the source declares it. */
  private queryPointeeSpelling(dest: {
    name: string;
    referenceChain?: readonly string[];
    arrayDimensions?: unknown;
  }): string {
    const inner = dest.arrayDimensions === undefined ? dest.name : "ARRAY";
    return (
      (dest.referenceChain ?? [])
        .slice(1)
        .map((k) => (k === "ref_to" ? "REF_TO " : "POINTER TO "))
        .join("") + inner
    );
  }

  /**
   * The result type of a call of a built-in operator whose feature is on and
   * whose name nothing in scope declares; marks the call for codegen.
   */
  private vendorOperatorCallType(
    expr: FunctionCallExpression,
    nameUpper: string,
    scope: Scope,
  ): IECType | undefined {
    const op = vendorOperatorNamed(nameUpper);
    if (op === undefined || !this.features.has(vendorOperatorFeature(op))) {
      return undefined;
    }
    const shadow = scope.lookup(nameUpper);
    if (expr.instance || shadow !== undefined) {
      // A variable (not an FB instance) of the operator's name shadows it, and a
      // call of it is no call: the operator stays unreachable until it is renamed
      if (
        (shadow?.kind === "variable" || shadow?.kind === "constant") &&
        !this.calledInstance(nameUpper, scope)
      ) {
        this.addError(
          `Cannot call '${nameUpper}': it is a variable here, not a function; rename the variable to use the system operator`,
          expr.sourceSpan.startLine,
          expr.sourceSpan.startCol,
          expr.sourceSpan.file,
        );
      }
      return undefined;
    }
    expr.vendorOperator = op;
    if (op === "__QUERYINTERFACE" || op === "__QUERYPOINTER") {
      this.checkQueryOperator(expr, op, scope);
      const type = ELEMENTARY_TYPES["BOOL"]!;
      expr.resolvedType = type;
      return type;
    }
    const error = vendorOperatorArgumentError(expr, op, (arg) => {
      const value = arg.value;
      if (value.kind !== "VariableExpression")
        return "an expression is not one";
      const name = [value.name, ...value.fieldAccess].join(".").toUpperCase();
      // `THIS.r` / `THIS^.r`: a member of the enclosing FB.
      if (this.isSelfMember(value)) {
        const type = resolveAccessType(
          { name: this.currentFBName!, referenceKind: "none" },
          value,
          this.accessLookup,
        );
        if (
          type?.referenceKind === "reference_to" &&
          (type.referenceChain?.length ?? 1) === 1
        ) {
          return true;
        }
        return type === undefined
          ? `'${name}' is not a variable here`
          : `'${name}' is declared ${describeReferenceShape(referenceShapeOf(type as TypeReference) ?? { chain: [], base: type.name })}`;
      }
      const shape = this.declaredReferenceShape(value, scope);
      if (shape?.chain.length === 1 && shape.chain[0] === "reference_to") {
        return true;
      }
      return shape === undefined
        ? `'${name}' is not a variable here`
        : `'${name}' is declared ${describeReferenceShape(shape)}`;
    });
    if (error !== undefined) {
      this.addError(
        error,
        expr.sourceSpan.startLine,
        expr.sourceSpan.startCol,
        expr.sourceSpan.file,
      );
    }
    const type = ELEMENTARY_TYPES[vendorOperatorResultType(op)]!;
    expr.resolvedType = type;
    return type;
  }

  /**
   * A bare `Name(...)` inside a PROGRAM or FUNCTION_BLOCK that names one of
   * its methods, inherited ones included. The method is called, as the C++
   * member shadows a FUNCTION or standard function of the same name.
   */
  private ownMethod(name: string): MethodDeclaration | undefined {
    if (name.includes(".")) return undefined;
    const upper = name.toUpperCase();
    if (this.currentFBName !== undefined) {
      const found = this.lookupChainMethod(this.currentFBName, name);
      if (typeof found === "object") return found;
      // A METHOD a library base declares
      return found === undefined
        ? this.libraryChainMethod(this.currentFBName, name)
        : undefined;
    }
    return this.currentProgram?.methods.find(
      (m) => m.name.toUpperCase() === upper,
    );
  }

  /**
   * A bare `name(...)` that invokes a PROGRAM, or a variable in scope of a
   * FUNCTION_BLOCK or PROGRAM type: it shadows a FUNCTION or standard
   * function of its name, as the C++ member does.
   */
  private calledInstance(name: string, scope: Scope): boolean {
    if (name.includes(".")) return false;
    const sym = scope.lookup(name);
    if (sym?.kind === "program") return true;
    const type =
      sym?.kind === "variable"
        ? (sym.declaration as VarDeclaration | undefined)?.type
        : this.inheritedMemberType(name);
    if (type === undefined || type.arrayDimensions !== undefined) return false;
    const upper = this.aliasBase(type.name).toUpperCase();
    return (
      this.ast?.functionBlocks.some((f) => f.name.toUpperCase() === upper) ===
        true ||
      this.ast?.programs.some((p) => p.name.toUpperCase() === upper) === true ||
      this.symbolTables.lookupFunctionBlock(upper) !== undefined
    );
  }

  /**
   * `THIS^.x`, `SUPER^.x` and a member or PROPERTY of the enclosing FB reached
   * by its bare name from a base: the declared type, set on the expression
   * when it is an elementary number, bit string, BOOL or duration/date.
   */
  private selfMemberType(expr: VariableExpression): IECType | undefined {
    const fbName = this.currentFBName;
    if (fbName === undefined || !this.ast) return undefined;
    const root = expr.name.toUpperCase();
    let base: AccessType | undefined;
    if (root === "THIS" || root === "SUPER") {
      const owner = root === "THIS" ? fbName : this.fbExtends(fbName);
      base =
        owner === undefined
          ? undefined
          : { name: owner, referenceKind: "none" };
    } else {
      base =
        this.inheritedMemberType(expr.name) ??
        this.fbPropertyType(fbName, expr.name);
    }
    if (base === undefined) return undefined;
    const reached = resolveAccessType(base, expr, this.memberOrPropertyLookup);
    // A REFERENCE TO is read as its target
    const type =
      reached?.referenceKind === "reference_to" &&
      (reached.referenceChain?.length ?? 1) === 1
        ? { ...reached, referenceKind: "none" as const }
        : reached;
    if (
      type === undefined ||
      type.arrayDimensions !== undefined ||
      (type.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    const elementary = this.nonTextElementary(type.name);
    if (elementary === undefined) return undefined;
    const resolved = this.resolveNamedType(type.name);
    expr.resolvedType =
      resolved.typeKind === "elementary" ? resolved : elementary;
    return expr.resolvedType;
  }

  /** A PROPERTY of an FB of this compile whose type is elementary and no text: its type name. */
  private numericPropertyType(
    ownerName: string,
    propertyName: string,
  ): string | undefined {
    const name = this.fbPropertyType(ownerName, propertyName)?.name;
    return name !== undefined && this.nonTextElementary(name) !== undefined
      ? name
      : undefined;
  }

  /** The elementary type `name` is or aliases, when it is no STRING, WSTRING, CHAR or WCHAR. */
  private nonTextElementary(name: string): ElementaryType | undefined {
    const elementary = ELEMENTARY_TYPES[this.aliasBase(name)];
    return elementary === undefined ||
      /^W?(STRING|CHAR)$/.test(elementary.name.toUpperCase())
      ? undefined
      : elementary;
  }

  /** The base an FB of this compile EXTENDS, if any. */
  private fbExtends(fbName: string): string | undefined {
    const upper = fbName.toUpperCase();
    return this.ast?.functionBlocks.find((f) => f.name.toUpperCase() === upper)
      ?.extends;
  }

  /** The declared type of a PROPERTY of an FB or interface of this compile, or of a base of it. */
  private fbPropertyType(
    ownerName: string,
    propertyName: string,
  ): TypeReference | undefined {
    if (!this.ast) return undefined;
    const prop = propertyName.toUpperCase();
    const pending = [ownerName.toUpperCase()];
    const seen = new Set<string>();
    while (pending.length > 0) {
      const name = pending.shift()!;
      if (seen.has(name) || seen.size > 64) continue;
      seen.add(name);
      const fb = this.ast.functionBlocks.find(
        (f) => f.name.toUpperCase() === name,
      );
      const itf = this.ast.interfaces.find(
        (i) => i.name.toUpperCase() === name,
      );
      const found = (fb?.properties ?? itf?.properties ?? []).find(
        (p) => p.name.toUpperCase() === prop,
      );
      if (found) return found.type;
      if (fb?.extends !== undefined) pending.push(fb.extends.toUpperCase());
      for (const b of itf?.extends ?? []) pending.push(b.toUpperCase());
    }
    return undefined;
  }

  /** `accessLookup`, with a PROPERTY of an FB of this compile read as a member of its type. */
  private readonly memberOrPropertyLookup: AccessLookup = {
    field: (typeName, fieldName) => {
      const member = this.lookupMember(typeName, fieldName);
      if (member) return member;
      const type = this.fbPropertyType(typeName, fieldName);
      return type === undefined ? undefined : { type };
    },
    arrayElement: (typeName) => this.accessLookup.arrayElement(typeName),
  };

  /** The declared type of a member the enclosing FB inherits from a base. */
  private inheritedMemberType(name: string): TypeReference | undefined {
    const upper = name.toUpperCase();
    const seen = new Set<string>();
    let current = this.ast?.functionBlocks.find(
      (f) => f.name.toUpperCase() === this.currentFBName?.toUpperCase(),
    )?.extends;
    while (current !== undefined && !seen.has(current.toUpperCase())) {
      const base = current.toUpperCase();
      seen.add(base);
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === base,
      );
      if (!fb) return undefined;
      for (const block of fb.varBlocks) {
        for (const d of block.declarations) {
          if (d.names.some((n) => n.toUpperCase() === upper)) return d.type;
        }
      }
      current = fb.extends;
    }
    return undefined;
  }

  /** The declared return type of a method, or undefined when it has none. */
  private methodReturnType(method: MethodDeclaration): IECType | undefined {
    if (!method.returnType) return undefined;
    return this.resolveNamedType(method.returnType.name);
  }

  // ===========================================================================
  // Statement Type Validation (Sub-Phase C)
  // ===========================================================================

  /**
   * Walk variable declarations and validate every initialiser against the
   * declared type. Without this pass, nonsense like `WSTRING := 'foo'`
   * (STRING literal into a WSTRING variable) reaches codegen unchecked,
   * surfacing as a confusing C++ "no matching function for call to
   * IECWStringVar(const char[N])" instead of a proper IEC type error
   * pointing at the declaration.
   *
   * The check delegates to the same `validateAssignment` used for
   * assignment statements — no separate compatibility rules — so anything
   * the standard considers an implicit assignment also passes here.
   */
  /**
   * Globals are created in dependency order (see global-order.ts), so only
   * initial values that depend on each other cannot be created.
   */
  private checkGlobalInitialCycles(ast: CompilationUnit): void {
    // File-level and CONFIGURATION globals are created as one graph
    const all = orderAllGlobals(ast, this.features.has("fb_init"));
    this.reportGlobalInitialCycles(all);
    this.refuseUnorderedGlobalCalls(all);
    const later: Array<{ message: string; span: SourceSpan }> = [];
    if (this.features.has("fb_init")) {
      this.refuseReadsBeforeFbInit(ast, all, later);
    }
    if (this.strict || this.inOutErrors) {
      const topLevel = orderGlobals(ast);
      for (const [ordered, outer] of [
        [topLevel, []] as const,
        // A CONFIGURATION global also sees the top-level globals
        ...ast.configurations.map(
          (c) => [orderConfigurationGlobals(c), topLevel.order] as const,
        ),
      ]) {
        this.refuseDependentGlobalInitials(ordered, outer);
      }
    }
    // Not where an error inside the same initial value already refuses it (iec-3, --strict)
    for (const { message, span } of later) {
      const refused = this.errors.some(
        (e) =>
          e.file === span.file &&
          (e.line > span.startLine ||
            (e.line === span.startLine && e.column >= span.startCol)) &&
          (e.line < span.endLine ||
            (e.line === span.endLine && e.column <= span.endCol)),
      );
      if (!refused) {
        this.addError(message, span.startLine, span.startCol, span.file);
      }
    }
    if (this.features.has("fb_init")) this.warnStaleFbInitReads(ast, all);
    // After the FB_init refusals, which these do not repeat
    this.warnUnboundReferenceReads(ast, all);
    this.warnUnboundInstanceReferenceReads(ast);
  }

  /**
   * A VAR_INPUT ARRAY[*] is a view of the caller's array (Ed. 3 6.5.3 gives
   * ARRAY[*] for in/out use): storing into it (whole, an element, a field of
   * one, an output capture) would change the caller's array, which an input
   * never does. Refused in every mode; reading it stays allowed.
   */
  private refuseInputViewStores(
    varBlocks: readonly VarBlock[],
    body: readonly Statement[],
  ): void {
    const inputs = new Map<string, string>();
    for (const block of varBlocks) {
      if (block.blockType !== "VAR_INPUT") continue;
      for (const decl of block.declarations) {
        if (!this.isVariableLengthType(decl.type)) continue;
        for (const n of decl.names) inputs.set(n.toUpperCase(), n);
      }
    }
    if (inputs.size === 0) return;
    const check = (target: Expression): void => {
      if (target.kind !== "VariableExpression") return;
      const name = inputs.get(target.name.toUpperCase());
      if (
        name === undefined ||
        target.isDereference ||
        target.accessChain?.some((st) => st.kind === "dereference") === true
      ) {
        return;
      }
      this.addError(
        `'${name}' is a VAR_INPUT ARRAY[*]: it refers to the caller's array, which an input cannot change; declare it VAR_IN_OUT to write it`,
        target.sourceSpan.startLine,
        target.sourceSpan.startCol,
        target.sourceSpan.file,
      );
    };
    for (const statement of body) {
      walkAST(statement, (node) => {
        if (node.kind === "AssignmentStatement") {
          check((node as AssignmentStatement).target);
        } else if (node.kind === "RefAssignStatement") {
          check((node as RefAssignStatement).target);
        } else if (node.kind === "Argument" && (node as Argument).isOutput) {
          check((node as Argument).value);
        } else if (node.kind === "RefExpression") {
          check((node as RefExpression).operand);
        } else if (node.kind === "FunctionCallExpression") {
          // ADR(a) / REF(a): writes through the address reach the caller's array
          const call = node as FunctionCallExpression;
          const upper = call.functionName.toUpperCase();
          if (
            (upper === "ADR" || upper === "REF") &&
            call.arguments.length === 1
          ) {
            check(call.arguments[0]!.value);
          }
        }
        if (node.kind === "RefAssignStatement") {
          check((node as RefAssignStatement).source);
        }
      });
    }
  }

  /**
   * A store into a member of a PROPERTY's value (`pp.x := 1`, `fb.pp.x := 1`):
   * the getter returns a copy, so the store would be lost. Refused.
   */
  private refuseStoreIntoPropertyValue(target: Expression, scope: Scope): void {
    if (target.kind !== "VariableExpression") return;
    if (target.subscripts.length > 0 || target.isDereference) return;
    const steps = target.accessChain ?? [
      ...target.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ];
    if (steps.length === 0 || steps.some((st) => st.kind !== "field")) return;
    const fields = steps.map((st) => (st.kind === "field" ? st.name : ""));
    const fbName = this.currentFBName;
    const root = target.name.toUpperCase();
    const sym = scope.lookup(target.name);
    let typeName: string | undefined;
    // A property whose value (no reference, no interface) has the next field as a data member
    const copiedProperty = (
      ownerType: string,
      name: string,
      next: string | undefined,
    ): boolean => {
      const type = this.fbPropertyType(ownerType, name);
      return (
        type !== undefined &&
        next !== undefined &&
        (type.referenceKind ?? "none") === "none" &&
        type.arrayDimensions === undefined &&
        this.lookupMember(type.name, next) !== undefined
      );
    };
    let property: string | undefined;
    if (fbName !== undefined && (root === "THIS" || root === "SUPER")) {
      typeName = root === "THIS" ? fbName : this.fbExtends(fbName);
    } else if (sym === undefined && fbName !== undefined) {
      if (copiedProperty(fbName, target.name, fields[0])) {
        property = target.name;
      } else {
        typeName = this.inheritedMemberType(target.name)?.name;
      }
    } else if (sym?.kind === "variable") {
      const type = (sym.declaration as VarDeclaration | undefined)?.type;
      if (type !== undefined && (type.referenceKind ?? "none") === "none") {
        typeName = type.name;
      }
    }
    for (let i = 0; i < fields.length - 1; i++) {
      if (property !== undefined || typeName === undefined) break;
      const field = fields[i]!;
      if (copiedProperty(typeName, field, fields[i + 1])) {
        property = field;
        break;
      }
      const member = this.lookupMember(typeName, field);
      typeName =
        member !== undefined && (member.type.referenceKind ?? "none") === "none"
          ? member.type.name
          : undefined;
    }
    if (property === undefined) return;
    this.addError(
      `Cannot store into a member of the value of PROPERTY '${property}': its getter returns a copy; assign the whole property instead`,
      target.sourceSpan.startLine,
      target.sourceSpan.startCol,
      target.sourceSpan.file,
    );
  }

  /**
   * A bare `THIS` stored in, or passed to, a POINTER TO is the own instance's
   * address (`p := THIS`, `RD(THIS)`): the node becomes `ADR(THIS)` in place.
   * So also into an elementary type (`xw := THIS`, `lw := THIS`), which then
   * takes or refuses it as it does `ADR(THIS)`.
   */
  private thisAsAddress(
    type:
      | Pick<
          AccessType,
          "name" | "referenceKind" | "referenceChain" | "arrayDimensions"
        >
      | undefined,
    value: Expression,
  ): void {
    if (type === undefined) return;
    const pointer =
      type.referenceKind === "pointer_to" &&
      (type.referenceChain?.length ?? 1) === 1;
    const elementary =
      (type.referenceKind ?? "none") === "none" &&
      type.arrayDimensions === undefined &&
      ELEMENTARY_TYPES[canonicalElementaryName(this.aliasBase(type.name))] !==
        undefined;
    if (!pointer && !elementary) return;
    // Without pointer_to THIS stays the instance, which no elementary type holds
    const bare = unparenthesized(value);
    if (
      elementary &&
      !this.features.has("pointer_to") &&
      this.currentFBName !== undefined &&
      isBareThis(bare)
    ) {
      this.addError(
        `THIS is the instance of FUNCTION_BLOCK '${this.currentFBName}', which ${type.name} cannot hold; its address needs the feature pointer_to`,
        bare.sourceSpan.startLine,
        bare.sourceSpan.startCol,
        bare.sourceSpan.file,
      );
      return;
    }
    this.thisOperandAsAddress(value);
  }

  /**
   * A bare `THIS` in a block becomes `ADR(THIS)` in place: the own instance's
   * address, a POINTER TO the block. Also for a comparison operand
   * (`THIS <> 0`, `THIS = p`, `EQ(THIS, p)`), which then compares as an address.
   */
  private thisOperandAsAddress(value: Expression): void {
    if (!this.features.has("pointer_to") || !isBareThis(value)) return;
    const span = value.sourceSpan;
    const original = { ...value } as Expression;
    const node = value as unknown as Record<string, unknown>;
    for (const key of Object.keys(node)) delete node[key];
    const call: FunctionCallExpression = {
      kind: "FunctionCallExpression",
      sourceSpan: span,
      functionName: "ADR",
      arguments: [
        {
          kind: "Argument",
          sourceSpan: span,
          isOutput: false,
          value: original,
        },
      ],
    };
    Object.assign(node, call);
  }

  /**
   * What a compared operand is that no comparison takes: an instance of a
   * FUNCTION_BLOCK (`o`, `THIS` where it stays one, `THIS.o`) or an ARRAY.
   */
  private uncomparableOperand(
    operand: Expression,
    scope: Scope,
  ): { fb: string } | { array: true } | undefined {
    const e = unparenthesized(operand);
    if (isBareThis(e) && this.currentFBName !== undefined) {
      return { fb: this.currentFBName };
    }
    // Only a variable access; a pointer (often typed as its pointee) is none
    if (e.kind !== "VariableExpression" || this.isPointerValued(e, scope)) {
      return undefined;
    }
    // A typed operand by its type (`GF` an enumeration value, not a global)
    const type = e.resolvedType;
    if (type !== undefined) {
      if (type.typeKind === "array") return { array: true };
      if (type.typeKind === "functionBlock") {
        return { fb: (type as FunctionBlockType).name };
      }
      if (type.typeKind !== "elementary") return undefined;
      const name = this.aliasBase((type as ElementaryType).name);
      if (this.isFbTypeName(name)) return { fb: name };
      // `TYPE Arr : ARRAY[1..2] OF INT`: a named ARRAY type
      if (this.isArrayTypeName(name)) return { array: true };
    }
    // `THIS.o`: the member `o` of the own block
    const own =
      e.name.toUpperCase() === "THIS" &&
      e.fieldAccess.length > 0 &&
      e.subscripts.length === 0 &&
      !e.isDereference &&
      e.accessChain === undefined
        ? { ...e, name: e.fieldAccess[0]!, fieldAccess: e.fieldAccess.slice(1) }
        : e;
    const access = this.accessedType(own, scope);
    if (access !== undefined) {
      const kind = access.referenceKind ?? "none";
      // A REFERENCE TO compares what it refers to; a POINTER TO, an address
      if (kind !== "none" && kind !== "reference_to") return undefined;
      if (
        access.arrayDimensions !== undefined ||
        this.isArrayTypeName(access.name)
      ) {
        return { array: true };
      }
      const name = this.aliasBase(access.name);
      // Typed as no instance (an enumeration value of that name), it is none
      if (type === undefined && this.isFbTypeName(name)) return { fb: name };
    }
    return undefined;
  }

  /**
   * `o = o2`, `o <> 0`, `EQ(o, o2)`, `a1 = a2`: a FUNCTION_BLOCK instance or
   * an ARRAY has no comparison (C++ has none either). Refused at the first
   * such operand; true when refused.
   */
  private refuseComparedInstance(
    operator: string,
    operands: readonly Expression[],
    scope: Scope,
    functionName?: string,
  ): boolean {
    const kinds = operands.map((o) => this.uncomparableOperand(o, scope));
    const at = kinds.findIndex((k) => k !== undefined);
    if (at < 0) return false;
    // Only beside operands of known kinds: `itf = fb` compares the instance
    const known = operands.every((o, i) => {
      if (kinds[i] !== undefined) return true;
      const inner = unparenthesized(o);
      const t = inner.resolvedType;
      return (
        inner.kind === "LiteralExpression" ||
        t?.typeKind === "reference" ||
        (t?.typeKind === "elementary" &&
          this.interfaceTypeOf(t) === undefined &&
          ELEMENTARY_TYPES[
            canonicalElementaryName(this.aliasBase((t as ElementaryType).name))
          ] !== undefined)
      );
    });
    if (!known) return false;
    const kind = kinds[at]!;
    const operand = operands[at]!;
    const text = (e: Expression): string => {
      const inner = unparenthesized(e);
      if (inner.kind === "LiteralExpression") return inner.rawValue;
      return inner.kind === "VariableExpression"
        ? this.chainText(inner)
        : this.callText(inner);
    };
    let message: string;
    if ("array" in kind) {
      message = `'${text(operand)}' is an ARRAY, which ${functionName ?? operator} cannot compare; compare its elements`;
    } else {
      message = `'${text(operand)}' is an instance of FUNCTION_BLOCK '${kind.fb}', which ${functionName ?? operator} cannot compare`;
      if (this.features.has("pointer_to") && operands.length === 2) {
        const [l, r] = operands.map((o, i) => {
          const k = kinds[i];
          return k !== undefined && !("array" in k)
            ? `ADR(${text(o)})`
            : text(o);
        });
        message +=
          functionName === undefined
            ? `; compare their addresses instead: ${l} ${operator} ${r}`
            : `; compare their addresses instead: ${functionName}(${l}, ${r})`;
      }
    }
    const span = operand.sourceSpan;
    this.addError(message, span.startLine, span.startCol, span.file);
    return true;
  }

  /** {@link thisAsAddress} for the inputs of a call. */
  private thisAsAddressArguments(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const inputs =
      this.callInputs(expr, scope) ??
      this.dottedMethodInputs(expr.functionName, scope);
    if (!inputs) return;
    let positional = 0;
    for (const arg of stripEnEno(expr.arguments)) {
      if (arg.isOutput) continue;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[positional++]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (input === undefined || input.inOut) continue;
      this.thisAsAddress(input.type, arg.value);
    }
  }

  /**
   * A VAR_INPUT ARRAY[*] is a view of the caller's array: an array literal or
   * a call result (`F([1, 2])`, `F(Mk())`) is no array it can refer to.
   */
  private refuseValueViewArguments(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const inputs = this.argumentInputs(expr, scope);
    if (!inputs) return;
    let positional = 0;
    for (const arg of stripEnEno(expr.arguments)) {
      if (arg.isOutput) continue;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[positional++]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (input === undefined || input.inOut) continue;
      if (!this.isVariableLengthType(input.type)) continue;
      const value = unparenthesized(arg.value);
      // A view of another element type or rank: no C++ view of it exists
      if (value.kind === "VariableExpression") {
        this.refuseArrayBinding(
          `VAR_INPUT '${input.name}'`,
          input.type,
          value,
          scope,
          false,
          true,
        );
        this.refuseViewElementSpelling(input.name, input.type, value, scope);
        continue;
      }
      const what =
        value.kind === "ArrayLiteralExpression"
          ? "an array literal"
          : value.kind === "FunctionCallExpression" ||
              value.kind === "MethodCallExpression"
            ? "a call result"
            : undefined;
      if (what === undefined) continue;
      // A FUNCTION's or METHOD's ARRAY result of the view's rank and element:
      // viewed while the call runs
      if (
        (value.kind === "FunctionCallExpression" ||
          value.kind === "MethodCallExpression") &&
        this.viewableResult(input.type, value, scope)
      ) {
        value.viewedResult = true;
        continue;
      }
      // A library's archive keeps no spelling: as the call writes the name
      const callee = scope.lookup(expr.functionName);
      const shown =
        callee?.kind === "function" &&
        callee.libraryName !== undefined &&
        arg.name !== undefined
          ? (this.nameLocator?.(arg.name, arg.sourceSpan).spelling ??
            input.name)
          : input.name;
      this.addError(
        `'${shown}' is a VAR_INPUT ARRAY[*], a view of the caller's array: it cannot take ${what}; store it in an array variable first`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
    }
  }

  /**
   * A FUNCTION call leaving a VAR_OUTPUT ARRAY[*] unbound, where the
   * function stores into it in a statement of its body that always runs (at
   * its top level, before any RETURN): the store faults at run time. A
   * warning by default, an error under iec-3 and --strict.
   */
  private warnUnboundOutputView(expr: FunctionCallExpression): void {
    if (expr.instance !== undefined || expr.functionName.includes(".")) return;
    if (this.unboundViewChecked.has(expr)) return;
    this.unboundViewChecked.add(expr);
    const fn = this.findUserFunction(expr.functionName);
    if (fn === undefined) return;
    // Positional arguments bind the parameters in declaration order
    const parameters = fn.varBlocks
      .filter(
        (b) =>
          b.blockType === "VAR_INPUT" ||
          b.blockType === "VAR_IN_OUT" ||
          b.blockType === "VAR_OUTPUT",
      )
      .flatMap((b) => b.declarations.flatMap((d) => d.names))
      .map((n) => n.toUpperCase());
    const positional = stripEnEno(expr.arguments).filter(
      (a) => a.name === undefined,
    ).length;
    // An EN input other than the literal TRUE may keep the call from running
    const enabled = expr.arguments.every((a) => {
      if (a.name?.toUpperCase() !== "EN" || a.isOutput) return true;
      const v = unparenthesized(a.value);
      return (
        v.kind === "LiteralExpression" &&
        v.literalType === "BOOL" &&
        String(v.value).toUpperCase() === "TRUE"
      );
    });
    for (const block of fn.varBlocks) {
      if (block.blockType !== "VAR_OUTPUT") continue;
      for (const decl of block.declarations) {
        if (!this.isVariableLengthType(decl.type)) continue;
        for (const n of decl.names) {
          const upper = n.toUpperCase();
          // Unproven: an output capture of it, a positional argument that
          // reaches it, or an EN input that may be FALSE
          const unproven =
            !enabled ||
            positional > parameters.indexOf(upper) ||
            expr.arguments.some(
              (a) => a.isOutput && a.name?.toUpperCase() === upper,
            );
          if (unproven || !this.alwaysStoresInto(fn.body, upper)) continue;
          const message = `'${fn.name}' always stores into its VAR_OUTPUT ARRAY[*] '${n}', which this call leaves unbound: the store faults at run time; bind it to an array with an output capture`;
          const span = expr.sourceSpan;
          if (this.strict || this.inOutErrors) {
            this.addError(message, span.startLine, span.startCol, span.file);
          } else {
            this.addWarning(message, span.startLine, span.startCol, span.file);
          }
        }
      }
    }
  }

  /**
   * A top-level statement of `body` assigns `upper` (whole or a part) with no
   * RETURN before it, also none nested in an earlier statement.
   */
  private alwaysStoresInto(body: readonly Statement[], upper: string): boolean {
    for (const statement of body) {
      let returns = false;
      walkAST(statement, (node) => {
        if (node.kind === "ReturnStatement") returns = true;
      });
      if (returns) return false;
      if (statement.kind !== "AssignmentStatement") continue;
      const target = statement.target;
      if (
        target.kind === "VariableExpression" &&
        target.name.toUpperCase() === upper &&
        !target.isDereference &&
        target.accessChain?.some((st) => st.kind === "dereference") !== true
      ) {
        return true;
      }
    }
    return false;
  }

  /** An inline `ARRAY[*]` or a TYPE of one. */
  private isVariableLengthType(type: Pick<TypeReference, "name">): boolean {
    if (type.name.toUpperCase().startsWith("__VLA_")) return true;
    const def = this.ast?.types.find(
      (t) => t.name.toUpperCase() === type.name.toUpperCase(),
    )?.definition;
    return (
      def?.kind === "ArrayDefinition" &&
      def.dimensions.some((d) => d.isVariableLength)
    );
  }

  /**
   * Feature fb_init: the FB_init of the global instances runs right after
   * the globals of their storage segment are created (codegen.ts
   * emitFbInitSegment), so a global's creation reading an instance of its
   * own segment whose FB_init changes what may be read (a member its code
   * reads, or one read from outside) would see it before. That is refused.
   */
  private refuseReadsBeforeFbInit(
    ast: CompilationUnit,
    all: GlobalOrder,
    /** Receives the refusals of reads another instance's FB_init stores, reported last. */
    later: Array<{ message: string; span: SourceSpan }>,
  ): void {
    const plan = new FbInitPlan(
      ast,
      symbolTableFbInitLookup(this.symbolTables),
    );
    const fbs = fbIndex(ast);
    const decls = new Map(all.order.map((i) => [i.name.toUpperCase(), i]));
    const memo = new Map<string, boolean | "library">();
    const changes = (upper: string): boolean | "library" => {
      const item = decls.get(upper);
      const stored = item && plan.storedInstance(item.decl.type);
      if (stored === undefined || !plan.needs(stored.name)) return false;
      const key = stored.name.toUpperCase();
      let result = memo.get(key);
      if (result === undefined) {
        result = this.fbInitChangesReadable(fbs, plan, key);
        memo.set(key, result);
      }
      return result;
    };
    const visible = (upper: string): boolean => changes(upper) === true;
    for (const item of all.order) {
      const value = item.decl.initialValue;
      if (item.decl.names[0] !== item.name) continue;
      const span = (value ?? item.decl).sourceSpan;
      const reads = all.reads.get(item.name.toUpperCase()) ?? [];
      // A global created after a PROGRAM instance it uses comes after the
      // FB_init of the instances created before that PROGRAM instance
      const after = all.programUsers.has(item.name.toUpperCase());
      const read = reads.find(
        (r) => visible(r) && (!after || all.programUsers.has(r)),
      );
      let message: string | undefined;
      if (read !== undefined) {
        message = `The initial value of global '${item.name}' reads '${decls.get(read)!.name}' before its FB_init runs (right after the globals created with it); assign '${item.name}' in a program instead`;
      }
      // A library's global instances run their FB_init after every global of the program is created
      const libraryRead = after
        ? undefined
        : this.libraryFbInitRead(ast, fbs, item.decl, decls);
      if (message === undefined && libraryRead !== undefined) {
        message = `The initial value of global '${item.name}' reads '${libraryRead}' before its FB_init runs (after the globals of the program are created); assign '${item.name}' in a program instead`;
      }
      // A global another instance's FB_init stores into, read before that runs
      const stored = all.fbInitStoreReads.get(item.name.toUpperCase());
      if (message === undefined && stored !== undefined) {
        later.push({
          message: `The initial value of global '${item.name}' reads '${decls.get(stored.read)?.name ?? stored.read}' before the FB_init of '${decls.get(stored.writer)?.name ?? stored.writer}' stores into it (right after the globals created with it); assign '${item.name}' in a program instead`,
          span,
        });
      }
      if (message !== undefined) {
        this.addError(message, span.startLine, span.startCol, span.file);
        continue;
      }
      // A library FB_init's stores are not known: a warning, an error under --strict
      const unknown = reads.find(
        (r) => changes(r) === "library" && (!after || all.programUsers.has(r)),
      );
      if (unknown !== undefined) {
        const text = `The initial value of global '${item.name}' reads '${decls.get(unknown)!.name}' before its FB_init runs (right after the globals created with it), and what a library block's FB_init changes is not known; assign '${item.name}' in a program instead`;
        if (this.strict || this.inOutErrors) {
          this.addError(text, span.startLine, span.startCol, span.file);
        } else {
          this.addWarning(text, span.startLine, span.startCol, span.file);
        }
      }
    }
  }

  /**
   * A library's global instance whose FB_init the program's start-up runs
   * (manifest `fbInit`) that creating `decl` reads, as written: in its
   * initial value, or in the initial values of the members and fields its
   * type's FUNCTION_BLOCKs and STRUCTs of the unit declare.
   */
  private libraryFbInitRead(
    ast: CompilationUnit,
    fbs: ReadonlyMap<string, FunctionBlockDeclaration>,
    decl: VarDeclaration,
    unitGlobals: ReadonlyMap<string, unknown>,
  ): string | undefined {
    const roots: Array<{ node: Expression; locals: ReadonlySet<string> }> = [];
    const none = new Set<string>();
    if (decl.initialValue)
      roots.push({ node: decl.initialValue, locals: none });
    const seen = new Set<string>();
    const addType = (ref: TypeReference): void => {
      const upper = (ref.elementTypeName ?? ref.name).toUpperCase();
      if (seen.has(upper)) return;
      seen.add(upper);
      const chain = fbChain(fbs, upper);
      const members = chain.flatMap((fb) =>
        fb.varBlocks
          .filter((b) =>
            ["VAR", "VAR_INPUT", "VAR_OUTPUT"].includes(b.blockType),
          )
          .flatMap((b) => b.declarations),
      );
      const locals = new Set(
        chain.flatMap((fb) =>
          fb.varBlocks.flatMap((b) =>
            b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
          ),
        ),
      );
      const def = ast.types.find(
        (t) => t.name.toUpperCase() === upper,
      )?.definition;
      if (def?.kind === "StructDefinition") members.push(...def.fields);
      if (def?.kind === "ArrayDefinition") addType(def.elementType);
      for (const m of members) {
        if (m.initialValue) roots.push({ node: m.initialValue, locals });
        addType(m.type);
      }
    };
    addType(decl.type);
    for (const { node, locals } of roots) {
      let found: string | undefined;
      walkAST(node, (n) => {
        if (found !== undefined || n.kind !== "VariableExpression") return;
        const name = (n as VariableExpression).name;
        const upper = name.toUpperCase();
        if (locals.has(upper) || unitGlobals.has(upper)) return;
        const sym = this.symbolTables.globalScope.lookup(upper);
        if (sym?.kind === "variable" && sym.libraryFbInit === true) {
          found = name;
        }
      });
      if (found !== undefined) return found;
    }
    return undefined;
  }

  /**
   * A bare name that is both a variable in scope and an enumerator: the
   * variable in a statement, the enumerator in an initial value of a variable
   * of that enumeration (settled here as its value) and in a CASE label of an
   * enumeration selector (settled with the label). A warning, an error under
   * iec-3 and --strict.
   */
  private warnEnumNameClashes(ast: CompilationUnit): void {
    this.caseLabelClashes.clear();
    const global = this.symbolTables.globalScope;
    const library: LibraryNames = {
      valueOwner: (upper) => {
        const sym = global.lookup(upper);
        if (sym?.kind !== "enumValue" || !global.definedByLibrary(upper)) {
          return undefined;
        }
        const type = this.symbolTables.lookupType(sym.enumType)?.resolvedType;
        const member =
          type?.typeKind === "enum"
            ? (type as EnumType).values.find((v) => v.toUpperCase() === upper)
            : undefined;
        return { enumType: sym.enumType, member: member ?? sym.name };
      },
      enumNamed: (upper) => {
        const type = this.symbolTables.lookupType(upper)?.resolvedType;
        return type?.typeKind === "enum" && global.definedByLibrary(upper)
          ? (type as EnumType).name
          : undefined;
      },
      functionBlock: (upper) => {
        const sym = this.symbolTables.lookupFunctionBlock(upper);
        if (sym === undefined || !global.definedByLibrary(upper)) {
          return undefined;
        }
        const declarations = [
          ...sym.inputs,
          ...sym.outputs,
          ...sym.inouts,
          ...sym.locals,
          ...(sym.temps ?? []),
        ].map((m) => m.declaration);
        return {
          declarations: [...new Set(declarations)],
          ...(sym.declaration.extends !== undefined
            ? { extends: sym.declaration.extends }
            : {}),
        };
      },
    };
    for (const hit of enumNameClashes(ast, library)) {
      if (hit.caseLabel) {
        this.caseLabelClashes.set(hit.expression, hit);
        continue;
      }
      if (hit.initialValue) {
        hit.expression.enumType = hit.enumerators[0]!.enumType.name;
      }
      this.reportEnumNameClash(hit, hit.initialValue ? "initial" : "variable");
    }
  }

  /** Bare CASE labels that are a variable and an enumerator, to settle with their selector. */
  private caseLabelClashes = new Map<Expression, EnumNameClash>();

  /**
   * A CASE label that is both a variable and an enumerator: of an enumeration
   * selector whose enumeration has that value, the value (a label is a
   * constant); else the variable. Either warns.
   */
  private settleCaseLabelClash(
    label: Expression,
    selectorType: IECType | undefined,
  ): void {
    const hit = this.caseLabelClashes.get(label);
    if (hit === undefined) return;
    this.caseLabelClashes.delete(label);
    const selector =
      selectorType?.typeKind === "enum"
        ? (selectorType as EnumType).name.toUpperCase()
        : undefined;
    const its = hit.enumerators.find(
      (e) => e.enumType.name.toUpperCase() === selector,
    );
    if (its === undefined) {
      this.reportEnumNameClash(hit, "variable");
      return;
    }
    hit.expression.enumType = its.enumType.name;
    this.reportEnumNameClash({ ...hit, enumerators: [its] }, "case");
  }

  /** Warn on `hit`, an error under iec-3 and --strict, by the meaning given. */
  private reportEnumNameClash(
    hit: EnumNameClash,
    meaning: "variable" | "initial" | "case",
  ): void {
    const spell = (n: SpelledName): string =>
      n.span === undefined
        ? n.name
        : (this.nameLocator?.(n.name, n.span).spelling ?? n.name);
    const name = spell(hit.name);
    const variable = spell(hit.variable);
    const literals = hit.enumerators.map(
      (e) => `${spell(e.enumType)}#${spell(e.member)}`,
    );
    const both =
      literals.length === 1
        ? `the enumerator ${literals[0]!}`
        : `the enumerators ${literals.slice(0, -1).join(", ")} and ${literals[literals.length - 1]!}`;
    const head = `'${name}' names both the variable '${variable}' and ${both}`;
    const message =
      meaning === "initial"
        ? `${head}; in an initial value it means the enumerator — write ${literals[0]!} to say so, or rename the variable`
        : meaning === "case"
          ? `${head}; in a CASE label it means the enumerator — write ${literals[0]!} to say so, or rename the variable`
          : `${head}; it means the variable here — write ${literals.join(" or ")} for the enumerator, or rename the variable`;
    const span = hit.span;
    if (this.strict || this.inOutErrors) {
      this.addError(message, span.startLine, span.startCol, span.file);
    } else {
      this.addWarning(message, span.startLine, span.startCol, span.file);
    }
  }

  /**
   * Feature fb_init: the declaration order of FB_init is kept, so an FB_init
   * reading a global the FB_init of a later instance stores, or (under a
   * CONFIGURATION) a global's initial value reading what a PROGRAM instance
   * member's FB_init stores, sees the value before. A warning by default, an
   * error under iec-3 and --strict where no error already lies there (a read
   * whose path is not known stays a warning).
   */
  private warnStaleFbInitReads(
    ast: CompilationUnit,
    all: AllGlobalsOrder,
  ): void {
    for (const hit of staleFbInitReads(ast, all)) {
      const message = hit.byFbInit
        ? hit.prior
          ? `The FB_init of '${hit.reader}' reads '${hit.read}', which the FB_init of '${hit.writer}' before it may not store (an index is not constant): the read may be stale`
          : hit.wildcard
            ? `The FB_init of '${hit.reader}' reads '${hit.read}' before the FB_init of '${hit.writer}', declared after it, which may not store it (an index is not constant): the read may be stale`
            : hit.inexact === true
              ? `The FB_init of '${hit.reader}' may read '${hit.read}' through a pointer or reference (or a type it cannot resolve) before the FB_init of '${hit.writer}', declared after it, stores into it: the read may be stale`
              : `The FB_init of '${hit.reader}' reads '${hit.read}' before the FB_init of '${hit.writer}', declared after it, stores into it: FB_init runs in declaration order`
        : `The initial value of global '${hit.reader}' reads '${hit.read}' before the FB_init of '${hit.writer}' stores into it (the PROGRAM instances are created after the globals); assign '${hit.reader}' in a program instead`;
      const span = hit.span;
      // A read whose path is not known is only ever a warning
      if ((!this.strict && !this.inOutErrors) || hit.inexact === true) {
        this.addWarning(message, span.startLine, span.startCol, span.file);
        continue;
      }
      const refused = this.errors.some(
        (e) =>
          e.file === span.file &&
          (e.line > span.startLine ||
            (e.line === span.startLine && e.column >= span.startCol)) &&
          (e.line < span.endLine ||
            (e.line === span.endLine && e.column <= span.endCol)),
      );
      if (!refused) {
        this.addError(message, span.startLine, span.startCol, span.file);
      }
    }
  }

  /**
   * A global's initial value reading through a REFERENCE TO member (`gfb.r.v`,
   * an FB's or a STRUCT's) of a global that start-up code cannot bind: the
   * global has no initial value, no FB_init on the path, and no FUNCTION, FB,
   * method or other initial value names it. The read faults when the globals
   * are created. A warning by default, an error under iec-3 and --strict.
   */
  private warnUnboundReferenceReads(
    ast: CompilationUnit,
    all: GlobalOrder,
  ): void {
    const decls = new Map(all.order.map((i) => [i.name.toUpperCase(), i]));
    const fbs = fbIndex(ast);
    // The globals start-up code may reach: named outside PROGRAM bodies, or
    // their address taken in an initial value
    const reached = new Set<string>();
    const outside: ASTNode[] = [
      ...ast.functions.flatMap((f) => f.body),
      ...ast.functionBlocks.flatMap((fb) => [
        ...fb.body,
        ...fb.methods.filter((m) => m !== ownFbInit(fb)).flatMap((m) => m.body),
        ...fb.actions.flatMap((a) => a.body),
        ...fb.properties.flatMap((pr) => [
          ...(pr.getter ?? []),
          ...(pr.setter ?? []),
        ]),
      ]),
      ...ast.programs.flatMap((pg) => [
        ...pg.methods.flatMap((m) => m.body),
        ...pg.actions.flatMap((a) => a.body),
      ]),
    ];
    for (const root of outside) {
      walkAST(root, (node) => {
        if (node.kind === "VariableExpression") {
          reached.add((node as VariableExpression).name.toUpperCase());
        }
      });
    }
    // Named by an FB_init only: it runs once every global exists
    const inFbInit = new Set<string>();
    for (const fb of ast.functionBlocks) {
      for (const stmt of ownFbInit(fb)?.body ?? []) {
        walkAST(stmt, (node) => {
          if (node.kind === "VariableExpression") {
            inFbInit.add((node as VariableExpression).name.toUpperCase());
          }
        });
      }
    }
    // The operand of an ADR or REF of an initial value
    const addressed = (node: ASTNode): Expression | undefined =>
      node.kind === "RefExpression"
        ? (node as RefExpression).operand
        : node.kind === "FunctionCallExpression" &&
            ["ADR", "REF", "__QUERYINTERFACE", "__QUERYPOINTER"].includes(
              (node as FunctionCallExpression).functionName.toUpperCase(),
            )
          ? (node as FunctionCallExpression).arguments[0]?.value
          : undefined;
    // The never-bound REFERENCE TO whose referent `v` names, if any
    const unboundPath = (v: VariableExpression): string | undefined => {
      const global = decls.get(v.name.toUpperCase());
      if (global === undefined || global.decl.initialValue !== undefined) {
        return undefined;
      }
      return this.unboundReferencePath(ast, fbs, global, v);
    };
    for (const item of all.order) {
      const value = item.decl.initialValue;
      if (value === undefined) continue;
      walkAST(value, (node) => {
        const operand = addressed(node);
        // The address of a reference's referent cannot bind the reference
        if (
          operand?.kind === "VariableExpression" &&
          unboundPath(operand) === undefined
        ) {
          reached.add(operand.name.toUpperCase());
        }
      });
    }
    for (const item of all.order) {
      const value = item.decl.initialValue;
      if (value === undefined || item.decl.names[0] !== item.name) continue;
      walkAST(value, (node): boolean | void => {
        if (node.kind === "FunctionCallExpression") {
          const n = (node as FunctionCallExpression).functionName.toUpperCase();
          // A validity test or a size reads no referent
          if (
            n === "__ISVALIDREF" ||
            n === "ISVALIDREF" ||
            n === "SIZEOF" ||
            n === "XSIZEOF"
          ) {
            return false;
          }
        }
        const operand = addressed(node);
        const v =
          operand?.kind === "VariableExpression"
            ? operand
            : node.kind === "VariableExpression"
              ? (node as VariableExpression)
              : undefined;
        if (v === undefined) return;
        const root = v.name.toUpperCase();
        if (reached.has(root)) return;
        const path = unboundPath(v);
        if (path === undefined) return;
        if (inFbInit.has(root)) this.unboundViaFbInit = true;
        // Created after the FB_init work (it reads what an FB_init stores)
        if (
          this.unboundViaFbInit &&
          this.features.has("fb_init") &&
          all.programUsers.has(item.name.toUpperCase())
        ) {
          return false;
        }
        // Already refused as a read before the instance's FB_init runs
        const at = v.sourceSpan;
        if (
          this.errors.some(
            (e) =>
              e.line === at.startLine &&
              e.column === at.startCol &&
              e.message.includes("before its FB_init runs"),
          )
        ) {
          return false;
        }
        // ADR(r) of a global REFERENCE TO itself takes the reference's own
        // storage in the C++, which reads no referent
        if (v === operand && !path.includes(".")) return false;
        const why = this.unboundReason("the globals are created");
        const message =
          v === operand &&
          path.split(".").length ===
            1 + (v.accessChain?.length ?? v.fieldAccess.length)
            ? `The initial value of global '${item.name}' takes the address of what the REFERENCE TO '${path}' refers to, ${why}: it faults at start-up; assign '${item.name}' in a program instead`
            : `The initial value of global '${item.name}' reads through the REFERENCE TO '${path}', ${why}: it faults at start-up; assign '${item.name}' in a program instead`;
        const span = v.sourceSpan;
        if (this.strict || this.inOutErrors) {
          this.addError(message, span.startLine, span.startCol, span.file);
        } else {
          this.addWarning(message, span.startLine, span.startCol, span.file);
        }
        return false;
      });
    }
  }

  /**
   * A PROGRAM's or FUNCTION_BLOCK's initial value reading through a REFERENCE
   * TO member of one of its own variables (`R1 : INT := f.r.v`) that nothing
   * binds before it is created: the variable has no initial value and no other
   * initial value of the POU names it. A warning by default, an error under
   * iec-3 and --strict, as for a global.
   */
  private warnUnboundInstanceReferenceReads(ast: CompilationUnit): void {
    const fbs = fbIndex(ast);
    // Only an instantiated block's constructor can fault. Reached: a derived
    // instance's base, TYPE aliases, STRUCT fields, named ARRAY types; not
    // FUNCTION/METHOD locals.
    const structs = new Map<string, VarDeclaration[]>();
    for (const t of ast.types) {
      if (t.definition.kind === "StructDefinition") {
        structs.set(t.name.toUpperCase(), t.definition.fields);
      }
    }
    const resolveName = (name: string): string | undefined => {
      let upper = name.toUpperCase();
      const seen = new Set<string>();
      for (;;) {
        if (seen.has(upper)) return undefined;
        seen.add(upper);
        if (fbs.has(upper) || structs.has(upper)) return upper;
        const def = ast.types.find(
          (t) => t.name.toUpperCase() === upper,
        )?.definition;
        // An alias of a named ARRAY type: follow its element
        if (def?.kind === "ArrayDefinition") {
          const element = def.elementType;
          if ((element.referenceKind ?? "none") !== "none") return undefined;
          return resolveName(element.elementTypeName ?? element.name);
        }
        if (
          def?.kind !== "TypeReference" ||
          def.arrayDimensions !== undefined ||
          (def.referenceKind ?? "none") !== "none" ||
          def.referenceChain !== undefined
        ) {
          return undefined;
        }
        upper = def.name.toUpperCase();
      }
    };
    const targets = (blocks: readonly VarBlock[]): Set<string> => {
      const out = new Set<string>();
      for (const block of blocks) {
        walkAST(block, (node) => {
          if (node.kind !== "VarDeclaration") return;
          const stored = storedInstance(ast, (node as VarDeclaration).type);
          const resolved =
            stored === undefined ? undefined : resolveName(stored.name);
          if (resolved !== undefined) out.add(resolved);
        });
      }
      return out;
    };
    const structEdges = new Map<string, Set<string>>();
    for (const [name, fields] of structs) {
      const out = new Set<string>();
      for (const field of fields) {
        const stored = storedInstance(ast, field.type);
        const resolved =
          stored === undefined ? undefined : resolveName(stored.name);
        if (resolved !== undefined) out.add(resolved);
      }
      structEdges.set(name, out);
    }
    const fbEdges = new Map<string, Set<string>>();
    for (const fb of ast.functionBlocks) {
      const own = targets(fb.varBlocks);
      const base = resolveName(fb.extends ?? "");
      if (base !== undefined) own.add(base);
      fbEdges.set(fb.name.toUpperCase(), own);
    }
    const instantiated = new Set<string>();
    const seen = new Set<string>();
    const queue: string[] = [];
    const note = (blocks: readonly VarBlock[]): void => {
      for (const n of targets(blocks)) {
        if (!seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    };
    note(ast.globalVarBlocks);
    for (const prog of ast.programs) note(prog.varBlocks);
    for (const config of ast.configurations) note(config.varBlocks);
    while (queue.length > 0) {
      const name = queue.pop()!;
      const out = fbs.has(name) ? fbEdges.get(name) : structEdges.get(name);
      for (const next of out ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
      if (fbs.has(name)) instantiated.add(name);
    }
    const containers = [
      ...ast.programs.map((p) => ({
        kind: "PROGRAM",
        name: p.name,
        varBlocks: p.varBlocks,
      })),
      ...ast.functionBlocks
        .filter((f) => instantiated.has(f.name.toUpperCase()))
        .map((f) => ({
          kind: "FUNCTION_BLOCK",
          name: f.name,
          varBlocks: f.varBlocks,
        })),
    ];
    for (const container of containers) {
      const locals = new Map<string, GlobalItem>();
      for (const block of container.varBlocks) {
        if (block.blockType === "VAR_EXTERNAL") continue;
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            locals.set(name.toUpperCase(), { block, decl, name });
          }
        }
      }
      // The references each initial value reads through, and the variables it names otherwise
      const reads: Array<{
        item: GlobalItem;
        v: VariableExpression;
        path: string;
        viaFbInit: boolean;
      }> = [];
      const named = new Set<string>();
      for (const item of locals.values()) {
        const value = item.decl.initialValue;
        if (value === undefined || item.decl.names[0] !== item.name) continue;
        walkAST(value, (node): boolean | void => {
          if (node.kind === "FunctionCallExpression") {
            const n = (
              node as FunctionCallExpression
            ).functionName.toUpperCase();
            if (
              n === "__ISVALIDREF" ||
              n === "ISVALIDREF" ||
              n === "SIZEOF" ||
              n === "XSIZEOF"
            ) {
              return false;
            }
          }
          // ADR / REF of the reference itself: its own storage, as before
          const operand =
            node.kind === "RefExpression"
              ? (node as RefExpression).operand
              : node.kind === "FunctionCallExpression" &&
                  ["ADR", "REF"].includes(
                    (node as FunctionCallExpression).functionName.toUpperCase(),
                  )
                ? (node as FunctionCallExpression).arguments[0]?.value
                : undefined;
          const v =
            operand?.kind === "VariableExpression"
              ? operand
              : node.kind === "VariableExpression"
                ? (node as VariableExpression)
                : undefined;
          if (v === undefined) return;
          delete v.keepsReference;
          const root = locals.get(v.name.toUpperCase());
          if (root === undefined) return;
          const path =
            root.decl.initialValue === undefined
              ? this.unboundReferencePath(ast, fbs, root, v)
              : undefined;
          const viaFbInit = this.unboundViaFbInit;
          if (path === undefined) named.add(v.name.toUpperCase());
          else if (
            v === operand &&
            path.split(".").length ===
              1 + (v.accessChain?.length ?? v.fieldAccess.length)
          ) {
            v.keepsReference = true;
          } else reads.push({ item, v, path, viaFbInit });
          return false;
        });
      }
      for (const { item, v, path, viaFbInit } of reads) {
        if (named.has(v.name.toUpperCase())) continue;
        this.unboundViaFbInit = viaFbInit;
        const body = container.kind === "PROGRAM" ? "program's" : "FB's";
        const message = `The initial value of '${item.name}' reads through the REFERENCE TO '${path}', ${this.unboundReason(`${container.kind} '${container.name}' is created`)}: it faults at start-up; assign '${item.name}' in the ${body} body instead`;
        const span = v.sourceSpan;
        if (this.strict || this.inOutErrors) {
          this.addError(message, span.startLine, span.startCol, span.file);
        } else {
          this.addWarning(message, span.startLine, span.startCol, span.file);
        }
      }
    }
  }

  /**
   * Set by {@link unboundReferencePath}: the path passes an instance with an
   * FB_init, or (set by the caller) only an FB_init names the global.
   */
  private unboundViaFbInit = false;

  /**
   * Why a never-bound REFERENCE TO read in an initial value faults: nothing
   * binds it before `created`, or only an FB_init does, which runs after.
   */
  private unboundReason(created: string): string {
    return this.unboundViaFbInit && this.features.has("fb_init")
      ? `which only an FB_init binds, and FB_init runs after ${created}`
      : `which nothing binds before ${created}`;
  }

  /**
   * The spelled path (`gfb.r`) of the first REFERENCE TO member `v` reads
   * through from `global`, by fields of project FBs (no library base, no
   * FB_init in the chain) and STRUCTs, when that member has no initial value;
   * `global` itself when it is a REFERENCE TO with no initial value.
   */
  private unboundReferencePath(
    ast: CompilationUnit,
    fbs: Map<string, FunctionBlockDeclaration>,
    global: GlobalItem,
    v: VariableExpression,
  ): string | undefined {
    this.unboundViaFbInit = false;
    const fields =
      v.accessChain !== undefined && v.accessChain.length > 0
        ? v.accessChain
        : v.subscripts.length === 0 && !v.isDereference
          ? v.fieldAccess.map((name) => ({ kind: "field" as const, name }))
          : undefined;
    if (fields === undefined) return undefined;
    let type: TypeReference = global.decl.type;
    let path = global.name;
    // The global is itself a REFERENCE TO (`gx : INT := r`)
    if (type.referenceKind === "reference_to") {
      return (type.referenceChain?.length ?? 1) === 1 &&
        type.arrayDimensions === undefined &&
        global.decl.initialValue === undefined
        ? path
        : undefined;
    }
    for (const step of fields) {
      if (step.kind !== "field") return undefined;
      if (
        (type.referenceKind ?? "none") !== "none" ||
        type.arrayDimensions !== undefined
      ) {
        return undefined;
      }
      const upper = type.name.toUpperCase();
      let members: VarDeclaration[] | undefined;
      const chain = fbChain(fbs, upper);
      if (chain.length > 0) {
        if (chain[0]!.extends !== undefined) return undefined;
        // Its FB_init runs after the initial values: it binds nothing before them
        if (this.fbInitBindsMember(chain, step.name)) {
          this.unboundViaFbInit = true;
        }
        members = chain.flatMap((fb) =>
          fb.varBlocks.flatMap((b) => b.declarations),
        );
      } else {
        const def = ast.types.find(
          (t) => t.name.toUpperCase() === upper,
        )?.definition;
        if (def?.kind !== "StructDefinition") return undefined;
        members = def.fields;
      }
      const field = step.name.toUpperCase();
      const decl = members.find((d) =>
        d.names.some((n) => n.toUpperCase() === field),
      );
      if (decl === undefined) return undefined;
      path += `.${decl.names.find((n) => n.toUpperCase() === field)!}`;
      if (decl.type.referenceKind === "reference_to") {
        return (decl.type.referenceChain?.length ?? 1) === 1 &&
          decl.initialValue === undefined
          ? path
          : undefined;
      }
      if (decl.initialValue !== undefined) return undefined;
      type = decl.type;
    }
    return undefined;
  }

  /**
   * True when the FB_init of an FB in `chain` binds its own member `member`
   * (`r REF= x` or `r := REF(x)`). An FB_init that binds nothing must not make
   * the initial-value warning say it does.
   */
  private fbInitBindsMember(
    chain: readonly FunctionBlockDeclaration[],
    member: string,
  ): boolean {
    const upper = member.toUpperCase();
    const isMember = (e: Expression): boolean => {
      if (e.kind !== "VariableExpression" || e.subscripts.length > 0) {
        return false;
      }
      if (e.isDereference) return false;
      if (e.fieldAccess.length === 0) return e.name.toUpperCase() === upper;
      return (
        e.name.toUpperCase() === "THIS" &&
        e.fieldAccess.length === 1 &&
        e.fieldAccess[0]!.toUpperCase() === upper
      );
    };
    for (const fb of chain) {
      const init = ownFbInit(fb);
      if (init === undefined) continue;
      let binds = false;
      for (const stmt of init.body) {
        walkAST(stmt, (node): boolean | void => {
          if (
            node.kind === "RefAssignStatement" &&
            isMember((node as RefAssignStatement).target)
          ) {
            binds = true;
            return false;
          }
          const assigned =
            node.kind === "AssignmentStatement"
              ? (node as AssignmentStatement)
              : undefined;
          if (
            assigned !== undefined &&
            isMember(assigned.target) &&
            assigned.value.kind === "FunctionCallExpression" &&
            ["REF", "REF_LINK"].includes(
              assigned.value.functionName.toUpperCase(),
            )
          ) {
            binds = true;
            return false;
          }
        });
        if (binds) return true;
      }
    }
    return false;
  }

  /**
   * A call in an FB_init that stores into no member: a type conversion
   * (`INT_TO_DINT`, `TO_INT`), or a project FUNCTION with no VAR_EXTERNAL,
   * VAR_IN_OUT or VAR_OUTPUT, no pointer, reference or interface parameter,
   * naming nothing but its own variables and calling only such functions;
   * its arguments take no address and capture no output.
   */
  private storesNothing(
    call: FunctionCallExpression,
    locals: ReadonlySet<string>,
    members: ReadonlyMap<string, string>,
    seen = new Set<string>(),
    methods?: ReadonlySet<string>,
  ): boolean {
    const upper = call.functionName.toUpperCase();
    if (call.instance !== undefined || upper.includes(".")) return false;
    // An FB instance called by name (a local or member) runs its body
    if (locals.has(upper) || members.has(upper)) return false;
    // A METHOD or ACTION of the block (own, inherited, or of a library base)
    if (methods === undefined || methods.has(upper)) return false;
    if (call.arguments.some((a) => a.isOutput)) return false;
    let addressed = false;
    for (const a of call.arguments) {
      walkAST(a.value, (node) => {
        if (node.kind === "RefExpression") addressed = true;
        if (node.kind === "FunctionCallExpression") {
          const n = (node as FunctionCallExpression).functionName.toUpperCase();
          if (n === "ADR" || n === "REF") addressed = true;
        }
      });
    }
    if (addressed) return false;
    const fn = this.ast?.functions.find((f) => f.name.toUpperCase() === upper);
    if (fn === undefined) {
      // A library FUNCTION is not followed
      const declared = this.symbolTables.lookupFunction(upper);
      if (
        declared !== undefined &&
        declared.libraryName !== STD_FUNCTIONS_LIBRARY
      ) {
        return false;
      }
      if (/^[A-Z0-9]+_TO_[A-Z0-9]+$|^TO_[A-Z0-9]+$/.test(upper)) return true;
      // A standard function of values only (not ADR, SIZEOF, MEMCPY and the like)
      const std = this.stdRegistry?.lookup(upper);
      return (
        std !== undefined &&
        std.category !== "system" &&
        std.params.every((p) => !p.isByRef)
      );
    }
    if (seen.has(upper)) return true;
    seen.add(upper);
    const own = new Set([upper]);
    for (const block of fn.varBlocks) {
      if (
        block.blockType === "VAR_EXTERNAL" ||
        block.blockType === "VAR_IN_OUT" ||
        block.blockType === "VAR_OUTPUT"
      ) {
        return false;
      }
      for (const d of block.declarations) {
        if (
          (d.type.referenceKind ?? "none") !== "none" ||
          d.type.referenceChain !== undefined ||
          this.ast?.interfaces.some(
            (i) => i.name.toUpperCase() === d.type.name.toUpperCase(),
          ) === true
        ) {
          return false;
        }
        for (const n of d.names) own.add(n.toUpperCase());
      }
    }
    let pure = true;
    for (const statement of fn.body) {
      walkAST(statement, (node): boolean | void => {
        if (!pure) return false;
        if (node.kind === "VariableExpression") {
          if (!own.has((node as VariableExpression).name.toUpperCase())) {
            pure = false;
          }
        } else if (node.kind === "FunctionCallExpression") {
          if (
            !this.storesNothing(
              node as FunctionCallExpression,
              new Set(),
              new Map(),
              seen,
              new Set(),
            )
          ) {
            pure = false;
          }
        } else if (node.kind === "MethodCallExpression") {
          pure = false;
        }
      });
    }
    return pure;
  }

  /**
   * The upper-case METHOD and ACTION names of `chain` (base first, project blocks);
   * undefined when its base extends a block outside the project, whose
   * methods are not listed here.
   */
  private chainMethodNames(
    chain: readonly FunctionBlockDeclaration[],
  ): Set<string> | undefined {
    const root = chain[0];
    if (root?.extends !== undefined) return undefined;
    return new Set(
      chain.flatMap((fb) =>
        [...fb.methods, ...fb.actions].map((m) => m.name.toUpperCase()),
      ),
    );
  }

  /**
   * The METHOD or ACTION `upper` of `chain` that runs on an instance of its
   * last block: the most derived declaration. An ACTION has no VAR blocks.
   */
  private chainRoutine(
    chain: readonly FunctionBlockDeclaration[],
    upper: string,
  ): { varBlocks: VarBlock[]; body: Statement[] } | undefined {
    for (const fb of [...chain].reverse()) {
      const method = fb.methods.find((m) => m.name.toUpperCase() === upper);
      if (method !== undefined) return method;
      const action = fb.actions.find((a) => a.name.toUpperCase() === upper);
      if (action !== undefined) return { varBlocks: [], body: action.body };
    }
    return undefined;
  }

  /**
   * An FB of the project whose calls change nothing outside its instance: no
   * library base, VAR_EXTERNAL, VAR_IN_OUT, pointer, reference or interface
   * (in members, methods or accessors), no dereference or address in its code,
   * calling only its own methods, its FB variables (also self-contained) and
   * functions that store nothing (storesNothing).
   */
  private selfContainedFb(
    fbs: Map<string, FunctionBlockDeclaration>,
    type: TypeReference,
    seen: Set<string>,
  ): boolean {
    const upper = type.name.toUpperCase();
    if (seen.has(upper)) return true;
    seen.add(upper);
    const chain = fbChain(fbs, upper);
    const methods = this.chainMethodNames(chain);
    if (chain.length === 0 || methods === undefined) return false;
    const variables = new Set<string>();
    const instances = new Set<string>();
    for (const fb of chain) {
      const blocks = [
        ...fb.varBlocks,
        ...fb.methods.flatMap((m) => m.varBlocks),
        ...fb.properties.flatMap((p) => [
          ...(p.getterVarBlocks ?? []),
          ...(p.setterVarBlocks ?? []),
        ]),
      ];
      for (const block of blocks) {
        if (
          block.blockType === "VAR_EXTERNAL" ||
          block.blockType === "VAR_IN_OUT"
        ) {
          return false;
        }
        for (const decl of block.declarations) {
          const t = decl.type;
          if (
            this.declaresReference(t) ||
            this.ast?.interfaces.some(
              (i) => i.name.toUpperCase() === t.name.toUpperCase(),
            ) === true
          ) {
            return false;
          }
          const stored = storedInstance(this.ast!, t);
          if (stored === undefined) return false;
          if (fbs.has(stored.name.toUpperCase())) {
            if (!this.selfContainedFb(fbs, { ...t, name: stored.name }, seen)) {
              return false;
            }
            for (const n of decl.names) instances.add(n.toUpperCase());
          } else if (
            this.symbolTables.lookupFunctionBlock(stored.name) !== undefined
          ) {
            return false;
          }
          for (const n of decl.names) variables.add(n.toUpperCase());
        }
      }
    }
    const properties = new Set(
      chain.flatMap((fb) => fb.properties.map((p) => p.name.toUpperCase())),
    );
    let contained = true;
    for (const fb of chain) {
      const roots: ASTNode[] = [
        ...fb.body,
        ...fb.methods.flatMap((m) => m.body),
        ...fb.actions.flatMap((a) => a.body),
        ...fb.properties.flatMap((p) => [
          ...(p.getter ?? []),
          ...(p.setter ?? []),
        ]),
      ];
      for (const root of roots) {
        walkAST(root, (node): boolean | void => {
          if (!contained) return false;
          if (
            node.kind === "RefAssignStatement" ||
            node.kind === "RefExpression"
          ) {
            contained = false;
          } else if (node.kind === "VariableExpression") {
            const v = node as VariableExpression;
            const root = v.name.toUpperCase();
            if (
              v.isDereference ||
              v.accessChain?.some((st) => st.kind === "dereference") === true ||
              // Only its own names: no global, enumeration value or other POU
              (v.typedLiteral !== true &&
                !variables.has(root) &&
                !methods.has(root) &&
                !properties.has(root) &&
                root !== "THIS" &&
                root !== "SUPER")
            ) {
              contained = false;
            }
          } else if (node.kind === "FunctionCallExpression") {
            const call = node as FunctionCallExpression;
            const name = call.functionName.toUpperCase();
            if (
              !instances.has(name) &&
              !methods.has(name) &&
              !this.storesNothing(
                call,
                variables,
                new Map(),
                undefined,
                methods,
              )
            ) {
              contained = false;
            }
          } else if (node.kind === "MethodCallExpression") {
            const object = unparenthesized(
              (node as MethodCallExpression).object,
            );
            if (
              object.kind !== "VariableExpression" ||
              object.fieldAccess.length > 0 ||
              object.subscripts.length > 0 ||
              (object.accessChain?.length ?? 0) > 0 ||
              !instances.has(object.name.toUpperCase())
            ) {
              contained = false;
            }
          }
        });
      }
    }
    return contained;
  }

  /** `type` is a REFERENCE TO or a pointer, directly or through TYPE aliases. */
  private declaresReference(type: TypeReference): boolean {
    const seen = new Set<string>();
    let t: TypeReference | undefined = type;
    while (t !== undefined) {
      if (
        (t.referenceKind ?? "none") !== "none" ||
        t.referenceChain !== undefined
      ) {
        return true;
      }
      const upper: string = t.name.toUpperCase();
      if (seen.has(upper)) return false;
      seen.add(upper);
      const def:
        | NonNullable<CompilationUnit["types"][number]>["definition"]
        | undefined = this.ast?.types.find(
        (d) => d.name.toUpperCase() === upper,
      )?.definition;
      t = def?.kind === "TypeReference" ? def : undefined;
    }
    return false;
  }

  /**
   * Whether the FB_init work of an instance of `upper` (its chain's FB_init,
   * and that of its FB members) may change what is read of it: a member the
   * FB_init stores into (all, when it calls anything) that the block's own
   * code names or that is read from outside (an input, output or in/out).
   */
  private fbInitChangesReadable(
    fbs: Map<string, FunctionBlockDeclaration>,
    plan: FbInitPlan,
    upper: string,
  ): boolean | "library" {
    const chain = fbChain(fbs, upper);
    // A library FB's FB_init work is not known: "library", unless the
    // project's own part already changes what is read
    const base = chain[0]?.extends ?? (chain.length === 0 ? upper : undefined);
    const library = base !== undefined && plan.needs(base);
    if (chain.length === 0) return library ? "library" : false;
    const own = this.fbInitOwnChangesReadable(fbs, plan, upper, chain);
    return own || (library ? "library" : false);
  }

  /** {@link fbInitChangesReadable} for the project blocks of `chain`. */
  private fbInitOwnChangesReadable(
    fbs: Map<string, FunctionBlockDeclaration>,
    plan: FbInitPlan,
    upper: string,
    chain: FunctionBlockDeclaration[],
  ): boolean {
    const members = new Map<string, string>();
    const readable = new Set<string>();
    for (const fb of chain) {
      for (const block of fb.varBlocks) {
        for (const decl of block.declarations) {
          for (const n of decl.names) {
            members.set(n.toUpperCase(), block.blockType);
            if (
              block.blockType === "VAR_INPUT" ||
              block.blockType === "VAR_OUTPUT" ||
              block.blockType === "VAR_IN_OUT"
            ) {
              readable.add(n.toUpperCase());
            }
          }
        }
      }
    }
    const written = new Set<string>();
    let everything = false;
    // Methods of the chain; undefined (any name may be one) under a library base
    const methods = this.chainMethodNames(chain);
    const memberTypes = new Map<string, TypeReference>();
    for (const fb of chain) {
      for (const block of fb.varBlocks) {
        for (const decl of block.declarations) {
          for (const n of decl.names)
            memberTypes.set(n.toUpperCase(), decl.type);
        }
      }
    }
    const scanned = new Set<string>();
    // A call storing what can be followed: an own METHOD or ACTION (its body
    // is scanned) or a self-contained FB instance (it changes as a whole)
    const follow = (
      call: FunctionCallExpression,
      localTypes: ReadonlyMap<string, TypeReference>,
      externals: ReadonlySet<string>,
      followed: boolean,
    ): boolean => {
      const name = call.functionName.toUpperCase();
      if (methods === undefined || call.instance !== undefined) return false;
      if (name.includes(".")) return false;
      if (call.arguments.some((a) => takesAddress(a.value))) return false;
      const local = localTypes.get(name);
      const method =
        local === undefined && methods.has(name)
          ? this.chainRoutine(chain, name)
          : undefined;
      const instanceType =
        local ?? (method ? undefined : memberTypes.get(name));
      if (method === undefined) {
        if (instanceType === undefined) return false;
        if (instanceType.arrayDimensions !== undefined) return false;
        if (!this.selfContainedFb(fbs, instanceType, new Set())) return false;
      }
      const inOut =
        method?.varBlocks.some((b) => b.blockType === "VAR_IN_OUT") === true;
      for (const arg of call.arguments) {
        if (arg.isOutput !== true && !inOut) continue;
        const value = unparenthesized(arg.value);
        if (value.kind !== "VariableExpression") return false;
        const root = value.name.toUpperCase();
        if (root === "THIS" || root === "SUPER") return false;
        // In a followed routine only its own variables and members are known
        if (
          followed &&
          (externals.has(root) || (!localTypes.has(root) && !members.has(root)))
        ) {
          return false;
        }
        if (!localTypes.has(root) && members.has(root)) written.add(root);
      }
      if (local === undefined && method === undefined) written.add(name);
      if (method !== undefined && !scanned.has(name)) {
        scanned.add(name);
        scan(method.varBlocks, method.body, true, name);
      }
      return true;
    };
    // A store into an own PROPERTY (`P := 9`): its setter's body is scanned
    // as a followed routine; false when no setter of the chain is known
    const followSetter = (prop: string): boolean => {
      if (methods === undefined) return false;
      const declared = [...chain]
        .reverse()
        .flatMap((fb) => fb.properties)
        .find((p) => p.name.toUpperCase() === prop);
      if (declared === undefined) return false;
      const lowered =
        declared.setterMethod === undefined
          ? undefined
          : this.chainRoutine(chain, declared.setterMethod.toUpperCase());
      const key = `SET ${prop}`;
      if (scanned.has(key)) return true;
      scanned.add(key);
      if (lowered !== undefined) {
        scan(lowered.varBlocks, lowered.body, true, prop);
      } else {
        scan(declared.setterVarBlocks ?? [], declared.setter ?? [], true, prop);
      }
      return true;
    };
    // `followed`: a METHOD or ACTION FB_init calls, where a store into
    // anything but its own variables and the members (a global, a
    // VAR_EXTERNAL, a PROPERTY) counts as storing every member
    const scan = (
      varBlocks: readonly VarBlock[],
      body: readonly Statement[],
      followed = false,
      /** A followed METHOD's own name: its result. */
      result?: string,
    ): void => {
      const localTypes = new Map<string, TypeReference>();
      for (const b of varBlocks) {
        for (const d of b.declarations) {
          for (const n of d.names) localTypes.set(n.toUpperCase(), d.type);
        }
      }
      const locals = new Set(localTypes.keys());
      if (result !== undefined) locals.add(result);
      const externals = new Set(
        varBlocks
          .filter((b) => b.blockType === "VAR_EXTERNAL")
          .flatMap((b) =>
            b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
          ),
      );
      const referenceLocals = new Set(
        varBlocks.flatMap((b) =>
          b.declarations
            .filter((d) => this.declaresReference(d.type))
            .flatMap((d) => d.names.map((n) => n.toUpperCase())),
        ),
      );
      for (const statement of body) {
        walkAST(statement, (node) => {
          if (
            (node.kind === "FunctionCallExpression" &&
              !this.storesNothing(
                node as FunctionCallExpression,
                locals,
                members,
                undefined,
                methods,
              ) &&
              !follow(
                node as FunctionCallExpression,
                localTypes,
                externals,
                followed,
              )) ||
            node.kind === "MethodCallExpression"
          ) {
            everything = true;
          }
          const target =
            node.kind === "AssignmentStatement"
              ? (node as AssignmentStatement).target
              : node.kind === "RefAssignStatement"
                ? (node as RefAssignStatement).target
                : undefined;
          // A member bound to a reference (`r REF= n`, REF(n)) may be written through it
          const bound =
            node.kind === "RefAssignStatement"
              ? (node as RefAssignStatement).source
              : node.kind === "RefExpression"
                ? (node as RefExpression).operand
                : undefined;
          if (bound?.kind === "VariableExpression") {
            const b = bound.name.toUpperCase();
            if (b === "THIS" || b === "SUPER") everything = true;
            else if (!locals.has(b) && members.has(b)) written.add(b);
          }
          if (target?.kind !== "VariableExpression") return;
          const name = target.name.toUpperCase();
          // A store through a pointer or reference may reach any member
          if (
            target.isDereference ||
            target.accessChain?.some((st) => st.kind === "dereference") ===
              true ||
            (node.kind === "AssignmentStatement" && referenceLocals.has(name))
          ) {
            everything = true;
            return;
          }
          if (name === "THIS" || name === "SUPER") {
            const first =
              target.accessChain?.find((st) => st.kind === "field") ??
              (target.fieldAccess[0] !== undefined
                ? { kind: "field" as const, name: target.fieldAccess[0] }
                : undefined);
            if (
              first?.kind === "field" &&
              !members.has(first.name.toUpperCase()) &&
              followSetter(first.name.toUpperCase())
            ) {
              return;
            }
            if (
              first?.kind !== "field" ||
              (followed && !members.has(first.name.toUpperCase()))
            ) {
              everything = true;
            } else {
              written.add(first.name.toUpperCase());
            }
          } else if (
            !locals.has(name) &&
            !members.has(name) &&
            !externals.has(name) &&
            followSetter(name)
          ) {
            return;
          } else if (
            followed &&
            (externals.has(name) || (!locals.has(name) && !members.has(name)))
          ) {
            everything = true;
          } else if (!locals.has(name) && members.has(name)) {
            written.add(name);
          }
        });
      }
    };
    for (const { method } of fbInitChain(fbs, upper)) {
      scan(method.varBlocks, method.body);
    }
    // FB members with FB_init work of their own change as a whole
    for (const fb of chain) {
      for (const decl of plan.memberDeclarations(fb)) {
        const stored = plan.storedInstance(decl.type);
        if (stored !== undefined && plan.needs(stored.name)) {
          for (const n of decl.names) written.add(n.toUpperCase());
        }
      }
    }
    if (everything) return true;
    if (written.size === 0) return false;
    if ([...written].some((w) => readable.has(w))) return true;
    // The block's own code (bodies, methods, accessors) naming the member
    let named = false;
    for (const fb of chain) {
      const roots: ASTNode[] = [
        ...fb.body,
        ...fb.methods
          .filter((m) => m.name.toUpperCase() !== "FB_INIT")
          .flatMap((m) => m.body),
        ...fb.properties.flatMap((p) => [
          ...(p.getter ?? []),
          ...(p.setter ?? []),
        ]),
      ];
      for (const root of roots) {
        walkAST(root, (node) => {
          if (
            node.kind === "VariableExpression" &&
            written.has((node as VariableExpression).name.toUpperCase())
          ) {
            named = true;
          }
        });
      }
    }
    return named;
  }

  /**
   * A global's initial value calling code whose reads of other globals cannot
   * be followed (global-order.ts): it is refused, as no creation order can be
   * shown right. One already refused at the call is not reported again.
   */
  private refuseUnorderedGlobalCalls({ order, unresolved }: GlobalOrder): void {
    for (const item of order) {
      const found = unresolved.get(item.name.toUpperCase());
      const value = item.decl.initialValue;
      if (
        found === undefined ||
        value === undefined ||
        item.decl.names[0] !== item.name
      ) {
        continue;
      }
      const span = value.sourceSpan;
      const at = found.node.sourceSpan;
      if (
        this.errors.some(
          (e) =>
            e.line === span.startLine &&
            e.column === span.startCol &&
            e.file === span.file,
        )
      ) {
        continue;
      }
      this.addError(
        found.reason.startsWith("PROGRAM ")
          ? `The initial value of global '${item.name}' runs ${found.reason}, whose instance needs a global that is created after it: the globals cannot be created in a known order; assign '${item.name}' in a program instead`
          : `The initial value of global '${item.name}' leads to ${found.reason} (line ${at.startLine}), whose reads of other globals cannot be followed: the globals cannot be created in a known order; assign '${item.name}' in a program instead`,
        span.startLine,
        span.startCol,
        span.file,
      );
    }
  }

  /**
   * Under iec-3 and `--strict`: an initial value is a constant expression, so
   * a global's initial value reading another global that is no CONSTANT (as a
   * value; ADR() of it is an address) is refused. No dialect flag keeps the
   * automatic creation order.
   */
  private refuseDependentGlobalInitials(
    { order, duplicates }: GlobalOrder,
    outer: readonly GlobalItem[],
  ): void {
    const own = new Set(order.map((i) => i.name.toUpperCase()));
    // The scope's own globals hide outer ones of the same name
    const visible = [
      ...order,
      ...outer.filter((i) => !own.has(i.name.toUpperCase())),
    ];
    const constant = new Set(
      visible
        .filter((i) => i.block.isConstant === true)
        .map((i) => i.name.toUpperCase()),
    );
    const known = new Set(visible.map((i) => i.name.toUpperCase()));
    // A name declared twice is reported as such; which one is read is moot
    const duplicated = new Set([
      ...duplicates,
      ...outer.map((i) => i.name.toUpperCase()).filter((n) => own.has(n)),
    ]);
    const declared = new Map(
      visible.map((i) => [i.name.toUpperCase(), i.decl.type] as const),
    );
    for (const item of order) {
      const value = item.decl.initialValue;
      if (value === undefined || item.decl.names[0] !== item.name) continue;
      const reported = new Set<string>();
      const visit = (node: ASTNode): boolean | void => {
        // ADR(g) and REF(g) take an address, SIZEOF(g) a size: none reads g
        if (node.kind === "RefExpression") {
          this.walkOperandIndices((node as RefExpression).operand, visit);
          return false;
        }
        if (node.kind === "FunctionCallExpression") {
          const call = node as FunctionCallExpression;
          const upper = call.functionName.toUpperCase();
          if (NOT_READING_CALLS.has(upper)) {
            if (ADDRESS_CALLS.has(upper)) {
              for (const a of call.arguments) {
                this.walkOperandIndices(a.value, visit);
              }
            }
            return false;
          }
          // UPPER_BOUND(arr, n) of a fixed array: a constant, arr is not read
          const args = stripEnEno([...call.arguments]);
          const arr =
            args.find((a) => a.name?.toUpperCase() === "ARR") ??
            (args[0]?.name === undefined ? args[0] : undefined);
          const rest = args.filter((a) => a !== arr);
          if (
            BOUND_CALLS.has(upper) &&
            !call.instance &&
            arr?.value.kind === "VariableExpression" &&
            this.hasFixedGlobalBounds(arr.value, declared)
          ) {
            this.walkOperandIndices(arr.value, visit);
            for (const a of rest) walkAST(a.value, visit);
            return false;
          }
        }
        // `f.M()` calls a method of the global f: it reads f
        const callee =
          node.kind === "FunctionCallExpression"
            ? (node as FunctionCallExpression).functionName.split(".")
            : [];
        const name =
          node.kind === "VariableExpression"
            ? (node as VariableExpression).name
            : callee.length > 1
              ? callee[0]!
              : undefined;
        if (name === undefined) return;
        const upper = name.toUpperCase();
        // A name settled as an enumerator reads no global
        if (
          (node.kind === "VariableExpression" &&
            (node as VariableExpression).enumType !== undefined) ||
          !known.has(upper) ||
          constant.has(upper) ||
          reported.has(upper) ||
          duplicated.has(upper)
        ) {
          return;
        }
        reported.add(upper);
        this.addError(
          `The initial value of global '${item.name}' reads global '${name}', which is no CONSTANT: an initial value is a constant expression`,
          node.sourceSpan.startLine,
          node.sourceSpan.startCol,
          node.sourceSpan.file,
        );
      };
      walkAST(value, visit);
    }
  }

  /**
   * Walk what an address operand evaluates: its indices, and its base when a
   * dereference reads it (`ADR(p^)`, `ADR(pa^[1])` read `p` and `pa`).
   */
  private walkOperandIndices(
    operand: Expression,
    visit: (node: ASTNode) => boolean | void,
  ): void {
    if (operand.kind !== "VariableExpression") return;
    if (
      operand.isDereference ||
      operand.accessChain?.some((s) => s.kind === "dereference") === true
    ) {
      visit(operand);
    }
    for (const index of accessIndices(operand)) {
      walkAST(index, visit);
    }
  }

  /**
   * `expr` reaches, with no dereference, an array of fixed bounds through a
   * global of `declared` (upper-case names): its bounds are constants.
   */
  private hasFixedGlobalBounds(
    expr: VariableExpression,
    declared: ReadonlyMap<string, TypeReference>,
  ): boolean {
    const base = declared.get(expr.name.toUpperCase());
    if (
      base === undefined ||
      expr.isDereference ||
      expr.accessChain?.some((s) => s.kind === "dereference") === true
    ) {
      return false;
    }
    const type = this.hasMemberAccess(expr)
      ? resolveAccessType(base, expr, this.accessLookup)
      : base;
    if (type === undefined || (type.referenceKind ?? "none") !== "none") {
      return false;
    }
    if (type.arrayDimensions !== undefined) {
      return type.arrayDimensions.length > 0;
    }
    const shape = this.ast
      ? resolveArrayShapeByName(type.name, this.ast)
      : undefined;
    return shape !== undefined && shape.dims.every((d) => d !== null);
  }

  /** Report each cycle of `ordered`, at its first global. */
  private reportGlobalInitialCycles({ cycles, order }: GlobalOrder): void {
    for (const cycle of cycles) {
      const quoted = cycle.map((n) => `'${n}'`);
      const list =
        quoted.length > 1
          ? `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]!}`
          : quoted[0]!;
      const span = order.find((i) => i.name.toUpperCase() === cycle[0])?.decl
        .sourceSpan;
      this.addError(
        cycle.length === 1
          ? `The initial value of global ${list} reads ${list} itself, through the code it calls`
          : `The initial values of the globals ${list} depend on each other (${[...cycle, cycle[0]!].join(" -> ")})`,
        span?.startLine ?? 0,
        span?.startCol ?? 0,
        span?.file,
      );
    }
  }

  /** A STRUCT field's integer constant default outside its type wraps (see warnConstantOverflow). */
  private checkStructDefaultOverflow(ast: CompilationUnit): void {
    for (const type of ast.types) {
      if (type.definition.kind !== "StructDefinition") continue;
      for (const field of type.definition.fields) {
        const value = field.initialValue;
        if (
          value === undefined ||
          field.type.arrayDimensions !== undefined ||
          (field.type.referenceKind ?? "none") !== "none"
        ) {
          continue;
        }
        const fieldType = this.resolveNamedType(field.type.name);
        this.warnConstantOverflow(fieldType, value);
        if (this.isRealTarget(fieldType)) this.markRealPowers(value);
      }
    }
  }

  /**
   * A POINTER TO, REF_TO or REFERENCE TO field of a STRUCT takes no address
   * or reference as its default: the type is created before any variable, and a copy of the
   * STRUCT would keep the address of the instance it was copied from.
   */
  private checkStructReferenceDefaults(ast: CompilationUnit): void {
    for (const type of ast.types) {
      if (type.definition.kind !== "StructDefinition") continue;
      for (const field of type.definition.fields) {
        const value = field.initialValue;
        if (
          this.bindReferenceInitializer(
            field,
            field.type.referenceKind === "reference_to" ||
              this.isReferenceToAlias(field.type),
          )
        ) {
          continue;
        }
        const kind = field.type.referenceChain?.[0] ?? field.type.referenceKind;
        const spelled = {
          pointer_to: "POINTER TO",
          ref_to: "REF_TO",
          reference_to: "REFERENCE TO",
        }[kind as "pointer_to" | "ref_to" | "reference_to"] as
          | string
          | undefined;
        if (
          value === undefined ||
          spelled === undefined ||
          (kind !== "reference_to" && isNullInitializer(value))
        ) {
          continue;
        }
        this.addError(
          `${spelled} initializers are not supported in a STRUCT; assign '${type.name.toUpperCase()}.${(field.names[0] ?? "").toUpperCase()}' in the body instead`,
          value.sourceSpan.startLine,
          value.sourceSpan.startCol,
          value.sourceSpan.file,
        );
      }
    }
  }

  /**
   * Where variables are created one after another (the locals of a FUNCTION
   * or METHOD), `p : POINTER TO T := ADR(x);` cannot take the address of a
   * variable of the same blocks declared after `p`. Parameters exist before
   * any local. Members of a PROGRAM or FB are not checked: a member's address
   * is known before the member is initialised. Globals are ordered instead.
   */
  private checkAddressInitialOrder(blocks: readonly VarBlock[]): void {
    const declared = new Set<string>();
    const created = new Set<string>();
    for (const block of blocks) {
      const parameter =
        block.blockType === "VAR_INPUT" ||
        block.blockType === "VAR_OUTPUT" ||
        block.blockType === "VAR_IN_OUT";
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          declared.add(name.toUpperCase());
          if (parameter) created.add(name.toUpperCase());
        }
      }
    }
    for (const block of blocks) {
      for (const decl of block.declarations) {
        const value = decl.initialValue;
        const operand =
          value !== undefined &&
          decl.type.referenceKind === "pointer_to" &&
          isAddressOf(value)
            ? value.arguments[0]?.value
            : undefined;
        const target =
          operand?.kind === "VariableExpression"
            ? operand.name.toUpperCase()
            : undefined;
        if (
          target !== undefined &&
          operand !== undefined &&
          declared.has(target) &&
          !created.has(target)
        ) {
          const name = (decl.names[0] ?? "").toUpperCase();
          this.addError(
            `The initial value of '${name}' takes the address of '${target}', which is declared after it; declare '${target}' first or assign '${name}' in the body`,
            operand.sourceSpan.startLine,
            operand.sourceSpan.startCol,
            operand.sourceSpan.file,
          );
        }
        for (const name of decl.names) created.add(name.toUpperCase());
      }
    }
  }

  private checkVarBlocks(
    blocks: VarBlock[],
    scope: Scope,
    /** Where init arguments resolve, when not `scope` (an FB's members). */
    argumentScope: Scope = scope,
  ): void {
    for (const block of blocks) {
      for (const decl of block.declarations) {
        if (decl.fbInitArguments) {
          this.checkFbInitArguments(decl, argumentScope);
        }
        if (!decl.initialValue) continue;
        if (
          this.bindReferenceInitializer(
            decl,
            decl.type.referenceKind === "reference_to" ||
              this.isReferenceToAlias(decl.type),
          )
        ) {
          continue;
        }
        if (this.refuseInOutInInitialValue(blocks, decl, scope)) continue;
        if (
          this.refuseInterfaceAddress(decl.type, decl.initialValue, scope) ||
          this.refuseInterfaceAddressNested(decl.type, decl.initialValue, scope)
        ) {
          continue;
        }
        const outerKind = decl.type.referenceKind;
        // A TYPE alias of a REF_TO: its initial value is refused as an inline one's
        if (
          (outerKind ?? "none") === "none" &&
          !isNullInitializer(decl.initialValue)
        ) {
          const aliasShape = this.aliasExpandedShape(
            referenceShapeOf(decl.type) ?? {
              chain: [],
              base: decl.type.name,
            },
          );
          if (aliasShape.chain[0] === "ref_to") {
            this.addError(
              `REF_TO initializers are not supported; assign '${decl.names[0] ?? ""}' in the body instead`,
              decl.initialValue.sourceSpan.startLine,
              decl.initialValue.sourceSpan.startCol,
              decl.initialValue.sourceSpan.file,
            );
            continue;
          }
        }
        if (
          (outerKind === "ref_to" || outerKind === "pointer_to") &&
          !isNullInitializer(decl.initialValue) &&
          !(outerKind === "pointer_to" && isAddressOf(decl.initialValue))
        ) {
          const kindText = outerKind === "ref_to" ? "REF_TO" : "POINTER TO";
          this.addError(
            `${kindText} initializers are not supported; assign '${decl.names[0] ?? ""}' in the body instead`,
            decl.initialValue.sourceSpan.startLine,
            decl.initialValue.sourceSpan.startCol,
            decl.initialValue.sourceSpan.file,
          );
          continue;
        }
        // `pz : PINT := 5`: no integer initialises a POINTER TO alias; 0 is NULL.
        if (this.isPointerAlias(decl.type)) {
          if (isUntypedZero(decl.initialValue)) {
            decl.initialValue.asNull = true;
          } else if (this.isIntegerValue(decl.initialValue, scope)) {
            this.addError(
              `An integer cannot initialise the POINTER TO '${(decl.names[0] ?? "").toUpperCase()}'; use 0 or ADR(...), or assign it in the body`,
              decl.initialValue.sourceSpan.startLine,
              decl.initialValue.sourceSpan.startCol,
              decl.initialValue.sourceSpan.file,
            );
            continue;
          }
        }
        // An address stored in an integer, also in an array literal or
        // structure initializer at any depth.
        if ((outerKind ?? "none") === "none") {
          if (
            decl.initialValue.kind === "ArrayLiteralExpression" ||
            decl.initialValue.kind === "StructInitializerExpression"
          ) {
            this.refuseNarrowAddressNested(decl.type, decl.initialValue);
          } else if (
            this.checkAddressStore(decl.type.name, decl.initialValue)
          ) {
            continue;
          }
        }
        // `p : POINTER TO T := ADR(x);` takes an address of any target type.
        if (outerKind === "pointer_to" && isAddressOf(decl.initialValue)) {
          this.resolveExprType(decl.initialValue, scope);
          const shape = referenceShapeOf(decl.type);
          if (shape) {
            this.refuseAdrLevelMismatch(shape, decl.initialValue, scope);
          }
          continue;
        }
        if (
          this.isInterfaceDeclType(decl.type) &&
          isUntypedZero(decl.initialValue)
        ) {
          this.checkInterfaceZero(decl.type.name, decl.initialValue);
          continue;
        }
        if (
          this.isInterfaceDeclType(decl.type) &&
          !(
            decl.initialValue.kind === "LiteralExpression" &&
            decl.initialValue.literalType === "NULL"
          )
        ) {
          this.addError(
            `Interface initializers other than NULL are not supported; assign '${decl.names[0] ?? ""}' in the body instead`,
            decl.initialValue.sourceSpan.startLine,
            decl.initialValue.sourceSpan.startCol,
            decl.initialValue.sourceSpan.file,
          );
          continue;
        }
        // `r : REFERENCE TO T := REF(x)` binds r to x, checked as `r REF= x`;
        // also through a TYPE alias of a REFERENCE TO.
        const referenceTo =
          outerKind === "reference_to" || this.isReferenceToAlias(decl.type);
        if (referenceTo && decl.initialValue.kind === "RefExpression") {
          this.checkReferenceToInitializer(decl, decl.initialValue, scope);
          continue;
        }
        if (referenceTo && this.refuseReferenceToValue(decl)) {
          continue;
        }
        const targetType = ELEMENTARY_TYPES[decl.type.name.toUpperCase()];
        if (!targetType) continue; // Non-elementary types — handled elsewhere
        // A CHAR initial value refused already (checkCharInitialValue).
        if (this.reportedCharValues.has(decl.initialValue)) continue;
        const valueType = this.resolveExprType(decl.initialValue, scope);
        if (!valueType) continue;
        this.ltimeStores.add(decl.initialValue);
        this.validateAssignment(
          targetType,
          valueType,
          // Synthetic VariableExpression for the diagnostic anchor: gives
          // validateAssignment a target.name to mention in the error.
          {
            kind: "VariableExpression",
            sourceSpan: decl.sourceSpan,
            name: decl.names[0] ?? "<unnamed>",
            fieldAccess: [],
            subscripts: [],
            isDereference: false,
          },
          decl.initialValue,
        );
      }
    }
  }

  /**
   * A structure initializer element for a REFERENCE TO member other than
   * REF(x) or NULL (`(r := x)`) would copy into the unbound reference, not
   * bind it. True when refused.
   */
  private refuseReferenceToElement(
    owner: string,
    field: VarDeclaration,
    el: { name: string; value: Expression },
  ): boolean {
    const value = el.value;
    const fieldShape = this.aliasExpandedShape(
      referenceShapeOf(field.type) ?? { chain: [], base: field.type.name },
    );
    if (fieldShape.chain[0] === "ref_to" && fieldShape.chain.length === 1) {
      if (
        value.kind === "LiteralExpression" &&
        (value.literalType === "NULL" || isUntypedZero(value))
      ) {
        return false;
      }
      this.addError(
        `Element '${el.name}' of ${owner} is a REF_TO: an initializer takes only 0`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return true;
    }
    if (field.type.referenceKind !== "reference_to") return false;
    // REF(x) binds as a declaration's REF(x) initial value does, checked so
    if (value.kind === "RefExpression") {
      const errors = this.errors.length;
      this.checkReferenceToInitializer(
        field,
        value,
        this.initializerScope ?? this.symbolTables.globalScope,
      );
      return this.errors.length > errors;
    }
    if (value.kind === "LiteralExpression" && value.literalType === "NULL") {
      return false;
    }
    this.addError(
      `Element '${el.name}' of ${owner} is a REFERENCE TO: an initializer binds it only with REF(x); use REF(x)`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  /**
   * A REFERENCE TO initial value other than REF(x) or NULL would copy into the
   * reference, not bind it. True when refused.
   */
  /**
   * `REF= x` is refused on a declaration that is no REFERENCE TO; on a TYPE
   * alias of one, `REF= x` and `:= x` of a variable bind as `:= REF(x)` (the
   * builder does so for a direct REFERENCE TO). True when refused.
   */
  private bindReferenceInitializer(
    decl: VarDeclaration,
    referenceTo: boolean,
  ): boolean {
    const value = decl.initialValue;
    if (value === undefined) return false;
    if (decl.refAssign === true && !referenceTo) {
      this.addError(
        `REF= binds only a REFERENCE TO; '${(decl.names[0] ?? "").toUpperCase()}' is not one`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return true;
    }
    if (
      referenceTo &&
      value.kind !== "RefExpression" &&
      (decl.refAssign === true ||
        (value.kind === "VariableExpression" && value.typedLiteral !== true))
    ) {
      decl.initialValue = {
        kind: "RefExpression",
        sourceSpan: value.sourceSpan,
        operand: value,
      };
    }
    return false;
  }

  private refuseReferenceToValue(decl: VarDeclaration): boolean {
    const value = decl.initialValue;
    if (
      value === undefined ||
      value.kind === "RefExpression" ||
      (value.kind === "LiteralExpression" && value.literalType === "NULL")
    ) {
      return false;
    }
    this.addError(
      `REFERENCE TO '${(decl.names[0] ?? "").toUpperCase()}' is bound by its initial value only to a variable: REF= x, := x or := REF(x)`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  /**
   * An FB member's initial value is evaluated when the FB is created, before
   * any call binds its VAR_IN_OUT: one that reads or addresses it is refused
   * (`REF(io)` is refused by checkReferenceToInitializer). True when refused.
   */
  private refuseInOutInInitialValue(
    blocks: readonly VarBlock[],
    decl: VarDeclaration,
    scope: Scope,
  ): boolean {
    const value = decl.initialValue;
    if (value === undefined || value.kind === "RefExpression") return false;
    const fb = this.ast?.functionBlocks.find(
      (f) => f.name.toUpperCase() === this.currentFBName?.toUpperCase(),
    );
    if (fb === undefined || fb.varBlocks !== blocks) return false;
    let found: VariableExpression | undefined;
    walkAST(value, (node) => {
      if (found !== undefined || node.kind !== "VariableExpression") return;
      const v = node as VariableExpression;
      const sym = scope.lookup(v.name);
      if (sym?.kind === "variable" && sym.isInOut) found = v;
    });
    if (found === undefined) return false;
    this.addError(
      `The initial value of '${(decl.names[0] ?? "").toUpperCase()}' cannot use the VAR_IN_OUT '${found.name.toUpperCase()}': it is bound only by a call; assign it in the body`,
      found.sourceSpan.startLine,
      found.sourceSpan.startCol,
      found.sourceSpan.file,
    );
    return true;
  }

  /** The definition of a TYPE alias (through aliases) of one REF_TO or REFERENCE TO level. */
  private aliasReferenceDefinition(name: string): TypeReference | undefined {
    let upper = name.toUpperCase();
    for (let depth = 0; depth < 16 && this.ast; depth++) {
      const def =
        this.ast.types.find((t) => t.name.toUpperCase() === upper)
          ?.definition ?? this.libraryReferenceDefinition(upper);
      if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
        return undefined;
      }
      if (
        (def.referenceKind === "reference_to" ||
          def.referenceKind === "ref_to") &&
        (def.referenceChain?.length ?? 1) === 1
      ) {
        return def;
      }
      if ((def.referenceKind ?? "none") !== "none") return undefined;
      upper = def.name.toUpperCase();
    }
    return undefined;
  }

  /**
   * A FUNCTION's or METHOD's VAR_OUTPUT of type REFERENCE TO (TwinCAT and
   * CODESYS refuse any such output): capturing it is refused in
   * checkOutputBinding, so it warns here, an error under iec-3 and --strict.
   * An FB's or PROGRAM's builds and is read as a member, so it is left alone.
   */
  private warnReferenceOutputs(ast: CompilationUnit): void {
    if (!this.features.has("reference_to")) return;
    const pous: Array<{ name: string; varBlocks: readonly VarBlock[] }> = [
      ...ast.functions,
      ...ast.functionBlocks.flatMap((fb) =>
        fb.methods.map((m) => ({ ...m, name: `${fb.name}.${m.name}` })),
      ),
      ...ast.programs.flatMap((p) =>
        p.methods.map((m) => ({ ...m, name: `${p.name}.${m.name}` })),
      ),
      ...ast.interfaces
        .filter((i) => i.library === undefined)
        .flatMap((i) =>
          i.methods.map((m) => ({ ...m, name: `${i.name}.${m.name}` })),
        ),
    ];
    for (const pou of pous) {
      for (const block of pou.varBlocks) {
        if (block.blockType !== "VAR_OUTPUT") continue;
        for (const decl of block.declarations) {
          if (
            decl.type.referenceKind !== "reference_to" &&
            !this.isReferenceToAlias(decl.type)
          ) {
            continue;
          }
          const message = `VAR_OUTPUT '${decl.names[0]}' of '${pou.name}' is a REFERENCE TO, which an output cannot be; declare it REF_TO or POINTER TO`;
          const span = decl.sourceSpan;
          if (this.strict || this.inOutErrors) {
            this.addError(message, span.startLine, span.startCol, span.file);
          } else {
            this.addWarning(message, span.startLine, span.startCol, span.file);
          }
        }
      }
    }
  }

  /** A TYPE alias (through aliases) of a REFERENCE TO. */
  private isReferenceToAlias(type: TypeReference): boolean {
    if ((type.referenceKind ?? "none") !== "none") return false;
    let name = type.name.toUpperCase();
    for (let depth = 0; depth < 16; depth++) {
      const def =
        this.ast?.types.find((t) => t.name.toUpperCase() === name)
          ?.definition ?? this.libraryReferenceDefinition(name);
      if (def?.kind !== "TypeReference") return false;
      if (def.referenceKind === "reference_to") return true;
      if ((def.referenceKind ?? "none") !== "none") return false;
      name = def.name.toUpperCase();
    }
    return false;
  }

  /** Two shapes declare the same reference levels, target and STRING length. */
  private sameReferenceShape(
    target: ReferenceShape,
    value: ReferenceShape,
    allowDerived = true,
  ): boolean {
    return (
      target.chain.length === value.chain.length &&
      target.chain.every((kind, i) => kind === value.chain[i]) &&
      (canonicalElementaryName(target.base.toUpperCase()) ===
        canonicalElementaryName(value.base.toUpperCase()) ||
        (allowDerived &&
          target.chain.length === 1 &&
          this.fbReferenceDerived(target.base, value.base))) &&
      !stringLengthsDiffer(target, value)
    );
  }

  /** A REF_TO initial value that names another reference of the same target. */
  private refToInitializerMatches(
    target: ReferenceShape,
    value: Expression,
  ): boolean {
    if (value.kind !== "VariableExpression") return false;
    const declared = this.declaredReferenceShape(
      value,
      this.symbolTables.globalScope,
    );
    const shape =
      declared === undefined ? undefined : this.aliasExpandedShape(declared);
    return (
      shape !== undefined &&
      shape.chain[0] === "ref_to" &&
      this.sameReferenceShape(target, shape, false)
    );
  }

  /** Top-level and CONFIGURATION globals: a REFERENCE TO bound by a non-REF value. */
  private refuseGlobalReferenceToValues(ast: CompilationUnit): void {
    const lists: Array<{ blocks: readonly VarBlock[]; scope: Scope }> = [
      { blocks: ast.globalVarBlocks, scope: this.symbolTables.globalScope },
      ...ast.configurations.map((c) => ({
        blocks: c.varBlocks,
        scope: this.configurationGlobalScope(c.varBlocks),
      })),
    ];
    for (const { blocks, scope } of lists) {
      for (const decl of blocks.flatMap((b) => b.declarations)) {
        const referenceTo =
          decl.type.referenceKind === "reference_to" ||
          this.isReferenceToAlias(decl.type);
        if (this.bindReferenceInitializer(decl, referenceTo)) continue;
        if (referenceTo) {
          const operand =
            decl.initialValue?.kind === "RefExpression"
              ? decl.initialValue.operand
              : undefined;
          // The analyzer does not resolve a CONFIGURATION global's initial value
          if (
            scope !== this.symbolTables.globalScope &&
            operand?.kind === "VariableExpression" &&
            scope.lookup(operand.name) === undefined &&
            !this.isEnumValueName(operand.name)
          ) {
            this.addError(
              `Undeclared variable '${operand.name}'`,
              operand.sourceSpan.startLine,
              operand.sourceSpan.startCol,
              operand.sourceSpan.file,
            );
            continue;
          }
          if (decl.initialValue?.kind === "RefExpression") {
            this.checkReferenceToInitializer(decl, decl.initialValue, scope);
          } else {
            this.refuseReferenceToValue(decl);
          }
          continue;
        }
        const shape = this.aliasExpandedShape(
          referenceShapeOf(decl.type) ?? { chain: [], base: decl.type.name },
        );
        if (shape.chain[0] === "ref_to") {
          // A computed zero is NULL, as `:= 0` is
          if (
            decl.initialValue !== undefined &&
            !isNullInitializer(decl.initialValue) &&
            this.foldIntegerConstant(
              decl.initialValue,
              this.symbolTables.globalScope,
              0,
            ) === 0n
          ) {
            const span = decl.initialValue.sourceSpan;
            decl.initialValue = {
              kind: "LiteralExpression",
              sourceSpan: span,
              literalType: "NULL",
              value: 0,
              rawValue: "NULL",
            };
          }
        }
        if (
          shape.chain[0] === "ref_to" &&
          decl.initialValue !== undefined &&
          !isNullInitializer(decl.initialValue) &&
          !this.refToInitializerMatches(shape, decl.initialValue) &&
          decl.initialValue.kind !== "RefExpression" &&
          decl.initialValue.kind !== "MethodCallExpression" &&
          decl.initialValue.kind !== "FunctionCallExpression"
        ) {
          this.addError(
            `A global REF_TO initial value takes only NULL, REF(...), ADR(...) or a REF_TO value of the same type; assign '${decl.names[0] ?? ""}' in the body instead`,
            decl.initialValue.sourceSpan.startLine,
            decl.initialValue.sourceSpan.startCol,
            decl.initialValue.sourceSpan.file,
          );
        }
      }
    }
  }

  /**
   * A constant has no writable storage to refer to, and (in an initial value)
   * a VAR_IN_OUT is bound only by a call. True when refused.
   */
  private refuseReferenceToUnbindable(
    source: VariableExpression,
    what: string,
    scope: Scope,
    initialValue: boolean,
  ): boolean {
    const sym = scope.lookup(source.name);
    const fail = (message: string): true => {
      this.addError(
        message,
        source.sourceSpan.startLine,
        source.sourceSpan.startCol,
        source.sourceSpan.file,
      );
      return true;
    };
    if (sym?.kind === "constant") {
      return fail(
        `${what} cannot be bound to the constant '${source.name.toUpperCase()}'`,
      );
    }
    const enumValue =
      sym?.kind === "type"
        ? source.fieldAccess.length === 1
        : sym?.kind === "enumValue" ||
          (sym === undefined && this.isEnumValueName(source.name));
    if (enumValue) {
      const spelled = [source.name, ...source.fieldAccess].join(".");
      return fail(
        `${what} cannot be bound to the enumeration value '${spelled.toUpperCase()}'`,
      );
    }
    if (initialValue && sym?.kind === "variable" && sym.isInOut) {
      return fail(
        `${what} cannot be bound to the VAR_IN_OUT '${source.name.toUpperCase()}' in its initial value: it is bound only by a call; use REF= in the body`,
      );
    }
    return false;
  }

  /** `REF(w.3)` or `r REF= w.3`: a bit has no address of its own. True when refused. */
  private refuseReferenceToBit(
    source: VariableExpression,
    what: string,
  ): boolean {
    const steps =
      source.accessChain?.map((s) => (s.kind === "field" ? s.name : "")) ??
      source.fieldAccess;
    const last = steps[steps.length - 1] ?? "";
    if (!/^\d+$/.test(last) && source.namedBitIndex !== true) return false;
    this.addError(
      `${what} cannot be bound to a bit of a variable: a bit has no address of its own`,
      source.sourceSpan.startLine,
      source.sourceSpan.startCol,
      source.sourceSpan.file,
    );
    return true;
  }

  /** The variable `REF(x)` binds a REFERENCE TO initial value to, checked as a REF= source. */
  private checkReferenceToInitializer(
    decl: VarDeclaration,
    value: Extract<Expression, { kind: "RefExpression" }>,
    scope: Scope,
  ): void {
    this.resolveExprType(value, scope);
    const source = value.operand;
    if (source.kind !== "VariableExpression") {
      this.addError(
        `REFERENCE TO '${decl.names[0] ?? ""}' must be bound to a variable, not an expression`,
        source.sourceSpan.startLine,
        source.sourceSpan.startCol,
        source.sourceSpan.file,
      );
      return;
    }
    if (
      this.refuseReferenceToUnbindable(
        source,
        `REFERENCE TO '${(decl.names[0] ?? "").toUpperCase()}'`,
        scope,
        true,
      )
    ) {
      return;
    }
    if (
      this.refuseReferenceToBit(
        source,
        `REFERENCE TO '${(decl.names[0] ?? "").toUpperCase()}'`,
      )
    ) {
      return;
    }
    delete source.aliasReferenceBinding;
    const array = this.arrayReferenceBinding(decl.type, source, scope);
    if (array !== undefined) {
      if (array !== "ok") {
        const span = source.sourceSpan;
        this.addError(array.message, span.startLine, span.startCol, span.file);
      }
      return;
    }
    const targetShape = referenceShapeOf(decl.type);
    const sourceShape = this.declaredReferenceShape(source, scope);
    if (
      targetShape === undefined ||
      (targetShape.chain.length !== 1 &&
        targetShape.chain[0] !== "reference_to") ||
      sourceShape === undefined
    ) {
      return;
    }
    this.markAliasReferenceBinding(targetShape, sourceShape, source);
    const mismatch = this.referenceBindingMismatch(
      targetShape,
      sourceShape,
      source,
    );
    if (mismatch !== undefined) {
      this.addError(
        mismatch,
        source.sourceSpan.startLine,
        source.sourceSpan.startCol,
        source.sourceSpan.file,
      );
    }
  }

  /** A user FUNCTION named ADR, which a call of ADR reaches; a library's ADR is the operator. */
  private userAddressFunction(): boolean {
    return (
      this.findUserFunction("ADR") !== undefined ||
      (this.symbolTables.lookupFunction("ADR") !== undefined &&
        !this.symbolTables.globalScope.definedByLibrary("ADR"))
    );
  }

  /** Positions already refused by checkAddressStore (a repeated literal element is one). */
  private addressStoresReported = new Set<string>();

  /**
   * `value` holds an address or a pointer read (ADR, REF, an address offset,
   * a POINTER TO value): its store into an integer is checkAddressStore's.
   */
  private storesAddress(value: Expression): boolean {
    const user = (name: string): boolean =>
      this.findUserFunction(name) !== undefined;
    if (
      addressMisuse(value, user, this.isPointerRead) ||
      addressSource(value, user, this.isPointerRead) !== undefined
    ) {
      return true;
    }
    let found = false;
    walkAST(value, (node) => {
      if (
        node.kind === "RefExpression" ||
        node.kind === "NewExpression" ||
        (node.kind === "FunctionCallExpression" &&
          ADDRESS_CALLS.has(
            (node as FunctionCallExpression).functionName.toUpperCase(),
          )) ||
        (node.kind === "VariableExpression" &&
          this.isPointerRead(node as VariableExpression))
      ) {
        found = true;
      }
    });
    return found;
  }

  /**
   * The one check of an address (`ADR(x)`, `ADR(x) ± n`, `REF(x)`) stored into
   * a value of type `typeName`: refused when the type, through aliases and
   * subranges, is an integer narrower than 64 bits. With pointer_to off, or an
   * operand that is not a variable, the refusal of the ADR itself is the only
   * one. True when the store was decided here (refused, or an address into a
   * 64-bit integer), so the caller adds no other type error.
   */
  private checkAddressStore(
    typeName: string | undefined,
    value: Expression,
    scope?: Scope,
    assignmentScope?: Scope,
  ): boolean {
    if (typeName === undefined) return false;
    const user = (name: string): boolean =>
      this.findUserFunction(name) !== undefined;
    let top = value;
    while (top.kind === "ParenthesizedExpression") top = top.expression;
    // `i := __NEW(INT)`: the pointer __NEW returns is an address too.
    if (top.kind === "NewExpression") return this.checkNewStore(typeName, top);
    if (this.holdsRefusedReferenceArithmetic(top)) return true;
    const chainError = this.addressArithmeticRefused.get(top);
    // `ADR(x) * 2` into an integer: no address, no offset of one.
    if (
      addressMisuse(value, user, this.isPointerRead) &&
      this.addressFitOf(typeName) !== undefined &&
      !this.userAddressFunction()
    ) {
      if (chainError !== undefined) {
        this.errors = this.errors.filter((e) => e !== chainError);
        this.addressArithmeticRefused.delete(top);
      }
      this.addError(
        "An address can only be offset by + or - an integer",
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return true;
    }
    if (chainError !== undefined) return true;
    // `lw := SEL(g, r, ADR(x))`: the selected pointer or REF_TO, not the ADR
    const selectionScope = scope ?? assignmentScope;
    const source =
      selectionScope !== undefined &&
      this.selectionResultAccessType(top, selectionScope) !== undefined
        ? undefined
        : addressSource(value, user, this.isPointerRead);
    if (source === undefined) {
      return (
        this.checkPointerValueStore(typeName, value, scope, assignmentScope) ||
        this.checkXwordStore(typeName, value)
      );
    }
    // A user FUNCTION named ADR is called, not the operator.
    if (source.op === "ADR" && this.userAddressFunction()) return false;
    const fit = this.addressFitOf(typeName);
    if (source.op === "ADR" && !this.features.has("pointer_to")) {
      return fit !== undefined;
    }
    const span = source.node.sourceSpan;
    const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}`;
    if (source.operand?.kind !== "VariableExpression") {
      if (fit !== undefined && !this.addressStoresReported.has(key)) {
        this.addressStoresReported.add(key);
        this.addError(
          `${source.op}() requires a variable reference, not an expression`,
          span.startLine,
          span.startCol,
          span.file,
        );
      }
      return fit !== undefined;
    }
    if (fit === undefined) return false;
    if (fit === "wide") {
      // An alias or subrange is a plain integer in C++, and a REF no pointer.
      if (source.op === "REF" || addressFit(typeName, []) !== "wide") {
        value.addressInto = typeName;
      }
      return true;
    }
    if (this.addressStoresReported.has(key)) return true;
    this.addressStoresReported.add(key);
    this.addError(
      narrowAddressMessage(source.op, fit.narrow),
      span.startLine,
      span.startCol,
      span.file,
    );
    return true;
  }

  /** The pointer `__NEW` returns stored into `typeName`: refused when that is no 64-bit integer. */
  private checkNewStore(typeName: string, value: Expression): boolean {
    const fit = this.addressFitOf(typeName);
    if (fit === undefined) return false;
    if (fit === "wide") {
      value.addressInto = typeName;
      return true;
    }
    const span = value.sourceSpan;
    this.addError(
      narrowAddressMessage("__NEW", fit.narrow),
      span.startLine,
      span.startCol,
      span.file,
    );
    return true;
  }

  /** addressFit of `typeName`, a library alias (`TYPE TDw2 : DWORD` in an archive) through its base. */
  private addressFitOf(
    typeName: string,
  ): ReturnType<typeof addressFit> | undefined {
    const fit = addressFit(typeName, this.ast?.types ?? []);
    if (fit !== undefined) return fit;
    const base = this.aliasBase(typeName);
    return base !== typeName.toUpperCase()
      ? addressFit(base, this.ast?.types ?? [])
      : undefined;
  }

  /**
   * A POINTER TO or REF_TO variable passed to an input (`LEFT(s, p)`): refused
   * as an ADR is when the input is an integer narrower than 64 bits or a
   * non-integer; a 64-bit integer input takes it as its address. Only `scope`
   * (inputs) enables it: bundled OSCAT stores a pointer into a DWORD.
   */
  private checkPointerValueStore(
    typeName: string,
    value: Expression,
    inputScope: Scope | undefined,
    assignmentScope?: Scope,
  ): boolean {
    let v = value;
    while (v.kind === "ParenthesizedExpression") v = v.expression;
    const scope = inputScope ?? assignmentScope;
    if (scope === undefined) return false;
    // `lw := SEL(g, r, ADR(x))`: the selection is its pointer or REF_TO
    let type: AccessType | undefined;
    if (v.kind === "FunctionCallExpression") {
      type = this.selectionResultAccessType(v, scope);
    } else if (v.kind === "VariableExpression") {
      const declared = this.declaredVariableType(v, scope);
      if (declared === undefined) return false;
      type = resolveAccessType(declared, v, this.accessLookup);
    }
    const kind = type?.referenceKind;
    // A POINTER TO ARRAY is a pointer too: its dimensions are its target's.
    if (
      type === undefined ||
      (type.arrayDimensions !== undefined && kind !== "pointer_to") ||
      (kind !== "pointer_to" && kind !== "ref_to")
    ) {
      return false;
    }
    const fit = this.addressFitOf(typeName);
    if (fit === undefined) return false;
    const assignment = inputScope === undefined;
    if (fit === "wide") {
      // An input takes it as its 64-bit integer; so does an assignment of a
      // REF_TO (a POINTER TO converts in C++ as it is).
      if (!assignment || kind === "ref_to") value.addressInto ??= typeName;
      return true;
    }
    const span = value.sourceSpan;
    const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}`;
    if (this.addressStoresReported.has(key)) return true;
    this.addressStoresReported.add(key);
    const message = narrowAddressMessage(
      `A ${kind === "pointer_to" ? "POINTER TO" : "REF_TO"} value`,
      fit.narrow,
    );
    // `n := p` truncates the address: a warning by default (bundled OSCAT
    // does it), an error under iec-3 and --strict; an input refuses it.
    if (assignment && !this.strict && !this.inOutErrors) {
      if (kind === "ref_to") value.addressInto ??= typeName;
      this.addWarning(message, span.startLine, span.startCol, span.file);
      return true;
    }
    this.addError(message, span.startLine, span.startCol, span.file);
    return true;
  }

  /**
   * An `__XWORD` value (a PVOID, an XWORD), which holds an address, stored
   * into an integer narrower than 64 bits: refused as an ADR is. So is one
   * computed from a pointer offset, then offset by an integer
   * (`MAX(p + 1, p) + 0 * pi^`).
   */
  private checkXwordStore(typeName: string, value: Expression): boolean {
    const valueType = value.resolvedType;
    const isXword =
      valueType !== undefined &&
      typeNameUtil(valueType).toUpperCase() === "__XWORD";
    if (
      (!isXword && !this.isOffsetComputedAddress(value)) ||
      this.isAddressDifference(value)
    ) {
      return false;
    }
    const fit = this.addressFitOf(typeName);
    if (typeof fit !== "object" || !isNarrowInteger(fit.narrow)) return false;
    const span = value.sourceSpan;
    const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}`;
    if (!this.addressStoresReported.has(key)) {
      this.addressStoresReported.add(key);
      this.addError(
        narrowAddressMessage("__XWORD", fit.narrow),
        span.startLine,
        span.startCol,
        span.file,
      );
    }
    return true;
  }

  /**
   * `value` is an address computed from a pointer offset (`p + 1`, also
   * through SEL, MUX, MOVE, MIN, MAX or LIMIT) and offset by + or - a value
   * that is no address, at any depth.
   */
  private isOffsetComputedAddress(value: Expression): boolean {
    const user = (name: string): boolean =>
      this.findUserFunction(name) !== undefined;
    const fromPointer = (e: Expression): boolean => {
      const v = unparenthesized(e);
      if (v.kind === "BinaryExpression") return v.addressArithmetic === true;
      if (v.kind !== "FunctionCallExpression") return false;
      return passThroughArguments(v, user)?.some(fromPointer) === true;
    };
    const computed = (e: Expression): boolean => {
      const v = unparenthesized(e);
      if (
        v.resolvedType !== undefined &&
        typeNameUtil(v.resolvedType).toUpperCase() === "__XWORD" &&
        !this.isAddressDifference(v) &&
        fromPointer(v)
      ) {
        return true;
      }
      if (v.kind !== "BinaryExpression") return false;
      if (v.operator === "+") {
        return (
          (computed(v.left) && !this.isAddressOperandOfDifference(v.right)) ||
          (computed(v.right) && !this.isAddressOperandOfDifference(v.left))
        );
      }
      return (
        v.operator === "-" &&
        computed(v.left) &&
        !this.isAddressOperandOfDifference(v.right)
      );
    };
    const v = unparenthesized(value);
    return v.kind === "BinaryExpression" && computed(v);
  }

  /** `a - b` of two addresses (ADR, REF or __XWORD values): an offset, no address. */
  private isAddressDifference(value: Expression): boolean {
    let v = value;
    while (v.kind === "ParenthesizedExpression") v = v.expression;
    if (v.kind !== "BinaryExpression" || v.operator !== "-") return false;
    return (
      this.isAddressOperandOfDifference(v.left) &&
      this.isAddressOperandOfDifference(v.right)
    );
  }

  /** An ADR, REF, pointer read or __XWORD value. */
  private isAddressOperandOfDifference(e: Expression): boolean {
    const user = (name: string): boolean =>
      this.findUserFunction(name) !== undefined;
    return (
      addressSource(e, user, this.isPointerRead) !== undefined ||
      this.isPointerRead(e) ||
      (e.resolvedType !== undefined &&
        typeNameUtil(e.resolvedType).toUpperCase() === "__XWORD")
    );
  }

  /**
   * An address difference, alone or plus or minus a typed value that is no
   * address (`ADR(x) - ADR(y) + 0 * plt^`): an offset, not an address.
   */
  private isAddressOffset(value: Expression): boolean {
    const v = unparenthesized(value);
    if (this.isAddressDifference(v)) return true;
    if (
      v.kind !== "BinaryExpression" ||
      (v.operator !== "+" && v.operator !== "-")
    ) {
      return false;
    }
    const plain = (e: Expression): boolean =>
      e.resolvedType?.typeKind === "elementary" &&
      !this.isAddressOperandOfDifference(e);
    return (
      (this.isAddressDifference(v.left) && plain(v.right)) ||
      (v.operator === "+" && this.isAddressDifference(v.right) && plain(v.left))
    );
  }

  /**
   * An address as a CASE selector (`CASE ADR(x) OF`), refused once per
   * position; the feature gate and the operand check come first, as for a
   * store (checkAddressStore). True when refused.
   */
  private refuseAddressSelector(selector: Expression): boolean {
    const user = (name: string): boolean =>
      this.findUserFunction(name) !== undefined;
    const source = addressSource(selector, user, this.isPointerRead);
    if (
      source === undefined &&
      !addressMisuse(selector, user, this.isPointerRead)
    ) {
      return false;
    }
    if (this.userAddressFunction()) return false;
    if (source?.op === "ADR" && !this.features.has("pointer_to")) return true;
    if (source !== undefined && source.operand?.kind !== "VariableExpression") {
      return true;
    }
    const span = selector.sourceSpan;
    const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}`;
    if (!this.addressStoresReported.has(key)) {
      this.addressStoresReported.add(key);
      this.addError(
        "A CASE selector cannot be an address",
        span.startLine,
        span.startCol,
        span.file,
      );
    }
    return true;
  }

  /** The type name an assignment stores into: resolved, the result, a variable access or a property. */
  /**
   * `r := REF(g)` / `r := ADR(g)` into a REFERENCE TO: the assignment would
   * write the address into what `r` refers to; REF= rebinds it. True when refused.
   */
  private refuseAddressIntoReference(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): boolean {
    // A 64-bit integer referent takes the address (checkAddressStore)
    // Only into an elementary referent no address fits (a 64-bit integer
    // or a pointer takes it: checkAddressStore)
    const referent = this.storeTargetDeclaredType(target, scope)?.name;
    const fit =
      referent === undefined ? undefined : this.addressFitOf(referent);
    if (fit === undefined || fit === "wide") return false;
    if (target.kind !== "VariableExpression") return false;
    const source = addressSource(
      value,
      (name) => this.findUserFunction(name) !== undefined,
      this.isPointerRead,
    );
    let what = source === undefined ? undefined : `${source.op}()`;
    if (source?.op === "ADR" && this.userAddressFunction()) return false;
    // A POINTER TO or REF_TO variable's value: an address as well
    let v = value;
    while (v.kind === "ParenthesizedExpression") v = v.expression;
    if (what === undefined && v.kind === "VariableExpression") {
      const declared = this.declaredVariableType(v, scope);
      const type =
        declared === undefined
          ? undefined
          : resolveAccessType(declared, v, this.accessLookup);
      if (
        type !== undefined &&
        (type.referenceKind === "pointer_to" || type.referenceKind === "ref_to")
      ) {
        what = `a ${type.referenceKind === "pointer_to" ? "POINTER TO" : "REF_TO"} value`;
      }
    }
    if (what === undefined) return false;
    const name = [target.name, ...target.fieldAccess].join(".");
    this.addError(
      `'${name}' is a REFERENCE TO: assigning ${what} to it writes the address into what it refers to; rebind it with REF=`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  private storeTargetTypeName(
    target: Expression,
    resolved: IECType | undefined,
    scope: Scope,
  ): string | undefined {
    const declared = this.storeTargetDeclaredType(target, scope);
    // A store into a REFERENCE TO T lands in the T it refers to
    if (
      declared?.referenceKind === "reference_to" &&
      (declared.referenceChain?.length ?? 1) === 1 &&
      declared.arrayDimensions === undefined &&
      !this.reachesThroughDereference(target)
    ) {
      return declared.name;
    }
    // A POINTER TO or REF_TO takes an address whole.
    if (
      (declared?.referenceKind ?? "none") !== "none" ||
      resolved?.typeKind === "reference"
    ) {
      return undefined;
    }
    // `pm^` with `pm : POINTER TO MyL`: the alias, which `p^`'s type gives as its base
    if (
      !this.untypedDereferences &&
      declared !== undefined &&
      this.dereferencedType(target, scope) !== undefined
    ) {
      return declared.name;
    }
    return resolved !== undefined ? typeNameUtil(resolved) : declared?.name;
  }

  /**
   * The declared type, references included, that a store reaches: the
   * FUNCTION or METHOD result, a variable access (`p`, `s.f`, `pu^`) or a
   * PROPERTY.
   */
  private storeTargetDeclaredType(
    target: Expression,
    scope: Scope,
  ): AccessType | undefined {
    return (
      this.resultTargetType(target) ??
      this.accessedType(target, scope) ??
      this.propertyTargetType(target, scope)
    );
  }

  /** The type of a PROPERTY set by `fb.Pr :=`, `itf.Pr :=` or `THIS^.Pr :=`. */
  private propertyTargetType(
    target: Expression,
    scope: Scope,
  ): TypeReference | undefined {
    if (
      target.kind !== "VariableExpression" ||
      target.fieldAccess.length !== 1 ||
      target.subscripts.length > 0 ||
      (target.accessChain ?? []).some((st) => st.kind !== "field") ||
      !this.ast
    ) {
      return undefined;
    }
    const sym = scope.lookup(target.name);
    const owner =
      target.name.toUpperCase() === "THIS"
        ? this.currentFBName
        : sym?.kind === "variable"
          ? (sym.declaration as VarDeclaration | undefined)?.type.name
          : undefined;
    return owner === undefined
      ? undefined
      : this.fbPropertyType(owner, target.fieldAccess[0]!);
  }

  /** The declared type a variable access reaches (`p`, `pu^`, `s.pu^`). */
  private accessedType(
    target: Expression,
    scope: Scope,
  ): AccessType | undefined {
    if (target.kind !== "VariableExpression") return undefined;
    const sym = scope.lookup(target.name);
    const declared =
      sym?.kind === "variable"
        ? (sym.declaration as VarDeclaration | undefined)?.type
        : undefined;
    if (declared === undefined) return undefined;
    return resolveAccessType(declared, target, this.accessLookup);
  }

  /** `p^`, `s.p^`, `p^.x`: a store that reaches through a dereference. */
  private reachesThroughDereference(target: Expression): boolean {
    return (
      target.kind === "VariableExpression" &&
      (target.isDereference ||
        target.accessChain?.some((st) => st.kind === "dereference") === true)
    );
  }

  /** Assigned dereferences and the type each reaches, for the --strict conversion rules. */
  private dereferencedStores = new WeakMap<Expression, IECType>();

  /** Output-binding temporaries built here: their name is a formal, not the caller's variable. */
  private syntheticOutputs = new WeakSet<Expression>();

  /** The elementary type `p^` (or `p^.x`, `ps^[1]`) reaches, from declarations; undefined for any other value. */
  private dereferencedValueType(
    value: Expression,
    scope: Scope,
  ): IECType | undefined {
    const bare = unparenthesized(value);
    if (!this.reachesThroughDereference(bare)) return undefined;
    const elementary = this.accessedElementaryType(bare, scope);
    if (elementary !== undefined) return elementary;
    // An enumeration the pointer reaches (`i := pe^`)
    const reached = this.accessedType(bare, scope);
    if (
      reached === undefined ||
      (reached.referenceKind ?? "none") !== "none" ||
      reached.arrayDimensions !== undefined
    ) {
      return undefined;
    }
    const type = this.resolveNamedType(this.aliasBase(reached.name));
    return type?.typeKind === "enum" ? type : undefined;
  }

  /**
   * The errors of `v := p^` (see dereferencedValueType) past `before` are
   * warnings by default where the C++ builds anyway: a number, BOOL, bit
   * string, CHAR or 64-bit date and time kind into another (and LTIME into
   * TIME, a 32-bit date and time kind into LINT). A STRING kind or a 32-bit date and time kind otherwise fails the
   * C++ build and stays an error, as under iec-3 and --strict.
   */
  private softenDereferencedStore(
    before: number,
    targetType: IECType | undefined,
    reached: IECType,
  ): void {
    if (this.errors.length === before) return;
    if (targetType?.typeKind !== "elementary") return;
    const name = (t: IECType): string =>
      canonicalElementaryName(
        this.aliasBase((t as ElementaryType).name).toUpperCase(),
      );
    const to = name(targetType);
    const from = name(reached);
    const short32 = (n: string): boolean => TEMPORAL32_NAMES.has(n);
    const builds =
      this.stringKindOf(targetType) === undefined &&
      this.stringKindOf(reached) === undefined &&
      (short32(to)
        ? to === "TIME" && from === "LTIME"
        : !short32(from) ||
          ["LTIME", "LDATE", "LTOD", "LDT", "LINT"].includes(to)) &&
      ELEMENTARY_TYPES[to] !== undefined &&
      ELEMENTARY_TYPES[from] !== undefined;
    if (!builds || dereferenceCopyRunsWrong(to, from)) return;
    const refused = this.strict || this.inOutErrors;
    for (const e of refused
      ? this.errors.slice(before)
      : this.errors.splice(before)) {
      // `Cannot assign LTIME to INT`: with the conversion that says what is meant
      const plain = /^Cannot assign ([A-Z_]+) to ([A-Z_]+)$/.exec(e.message);
      if (plain !== null) {
        const conversion = `${plain[1]!}_TO_${plain[2]!}`;
        if (this.stdRegistry?.resolveConversion(conversion) !== undefined) {
          e.message = `${e.message} without a conversion; use ${conversion}`;
        }
      }
      if (!refused) this.warnings.push(e);
    }
  }

  /** The declared result type when `target` is the bare FUNCTION or METHOD result. */
  private resultTargetType(target: Expression): TypeReference | undefined {
    return this.currentReturn !== undefined &&
      target.kind === "VariableExpression" &&
      target.fieldAccess.length === 0 &&
      target.subscripts.length === 0 &&
      !target.isDereference &&
      target.name.toUpperCase() === this.currentReturn.name.toUpperCase()
      ? this.currentReturn.type
      : undefined;
  }

  /**
   * `ADR(x)` for an integer narrower than an address anywhere in an initial
   * value: the value itself, an array literal element, a structure
   * initializer element, nested.
   */
  private refuseNarrowAddressNested(
    type: Pick<TypeReference, "name"> &
      Partial<
        Pick<
          TypeReference,
          | "arrayDimensions"
          | "elementTypeName"
          | "referenceKind"
          | "elementReferenceChain"
        >
      >,
    value: Expression,
  ): void {
    // A POINTER TO (or an ARRAY OF POINTER TO) holds the address whole.
    if (
      (type.referenceKind ?? "none") !== "none" ||
      (type.arrayDimensions !== undefined &&
        (type.elementReferenceChain?.length ?? 0) > 0)
    ) {
      return;
    }
    if (value.kind === "ArrayLiteralExpression") {
      const element =
        type.arrayDimensions !== undefined && type.elementTypeName !== undefined
          ? { name: type.elementTypeName }
          : this.namedArrayElementType(type.name);
      if (element === undefined) return;
      for (const e of value.elements)
        this.refuseNarrowAddressNested(element, e);
    } else if (value.kind === "StructInitializerExpression") {
      for (const el of value.elements) {
        const field = this.lookupMember(type.name, el.name);
        if (field) this.refuseNarrowAddressNested(field.type, el.value);
      }
    } else {
      this.checkAddressStore(type.name, value);
    }
  }

  /** The element type of a named ARRAY type, through aliases. */
  private namedArrayElementType(
    name: string,
  ):
    | Pick<TypeReference, "name" | "arrayDimensions" | "elementTypeName">
    | undefined {
    let current = name.toUpperCase();
    for (let depth = 0; depth < 16 && this.ast; depth++) {
      const decl = this.ast.types.find((t) => t.name.toUpperCase() === current);
      const def = decl?.definition;
      if (def?.kind === "ArrayDefinition") return def.elementType;
      if (def?.kind !== "TypeReference") return undefined;
      if (def.arrayDimensions !== undefined) {
        return def.elementTypeName === undefined
          ? undefined
          : { name: def.elementTypeName };
      }
      current = def.name.toUpperCase();
    }
    return undefined;
  }

  /** ADR into a narrower integer in a top-level or CONFIGURATION global's initial value. */
  private refuseNarrowAddressInGlobals(ast: CompilationUnit): void {
    const blocks = [
      ...ast.globalVarBlocks,
      ...ast.configurations.flatMap((c) => c.varBlocks),
    ];
    for (const block of blocks) {
      for (const decl of block.declarations) {
        if (!decl.initialValue) continue;
        if (
          this.refuseInterfaceAddress(
            decl.type,
            decl.initialValue,
            this.symbolTables.globalScope,
          ) ||
          this.refuseInterfaceAddressNested(
            decl.type,
            decl.initialValue,
            this.symbolTables.globalScope,
          )
        ) {
          continue;
        }
        // `gp : POINTER TO DINT := ADR(gd) + 1` misaligns as its assignment does.
        if (decl.type.referenceKind === "pointer_to") {
          this.refuseMisalignedPointerStore(
            decl.type,
            decl.initialValue,
            this.symbolTables.globalScope,
          );
        }
        if ((decl.type.referenceKind ?? "none") !== "none") continue;
        this.refuseNarrowAddressNested(decl.type, decl.initialValue);
      }
    }
  }

  /**
   * An address passed to an input (`F(ADR(x))`, `fb.M(ADR(x))`,
   * `fb(d := ADR(x))`) and a POINTER TO or REF_TO output captured
   * (`fb(o => u)`), each stored through checkAddressStore's rule.
   */
  private refuseNarrowAddressArguments(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const args = stripEnEno(expr.arguments);
    const method = this.dottedMethod(expr.functionName, scope);
    const methodParams = method ? this.methodParameters(method) : undefined;
    const inputs =
      this.callInputs(expr, scope) ??
      this.dottedMethodInputs(expr.functionName, scope) ??
      methodParams?.filter((p) => !p.output) ??
      this.libraryShapedFunctionInputs(expr, scope) ??
      this.stdSpecificInputs(expr, scope);
    if (inputs) {
      let positional = 0;
      for (const arg of args) {
        if (arg.isOutput) continue;
        const argName = arg.name?.toUpperCase();
        const input =
          argName === undefined
            ? inputs[positional++]
            : inputs.find((p) => p.name.toUpperCase() === argName);
        // A VAR_IN_OUT binds, it stores nothing (the binding check refuses an ADR).
        // A generic standard input (no type name) is not checked here.
        if (input === undefined || input.inOut || input.type.name === "") {
          continue;
        }
        if (this.refuseInterfaceAddress(input.type, arg.value, scope)) continue;
        this.refuseMisalignedPointerStore(input.type, arg.value, scope);
        if ((input.type.referenceKind ?? "none") !== "none") continue;
        this.checkAddressStore(input.type.name, arg.value, scope);
      }
    }
    if (!this.ast) return;
    const fbType = this.calledFbType(expr, scope);
    const params =
      fbType !== undefined
        ? undefined
        : (this.calledFunctionParameters(expr.functionName) ??
          methodParams ??
          this.libraryMethodParameters(expr, scope));
    this.refusePositionalOutputValues(args, params, expr.functionName);
    this.capturePointerOutputs(args, params, fbType, scope);
  }

  /**
   * A positional argument of a FUNCTION or METHOD call that lands on a
   * VAR_OUTPUT (`F(5)` where the first parameter is an output) binds the
   * output by reference: it needs a variable, not a literal or an expression.
   */
  private refusePositionalOutputValues(
    args: readonly Argument[],
    params: OutputParams | undefined,
    callee: string,
  ): void {
    if (params === undefined || !args.some((a) => a.name === undefined)) {
      return;
    }
    const claimed = new Set(
      args.flatMap((a) => (a.name === undefined ? [] : [a.name.toUpperCase()])),
    );
    const free = params.filter((p) => !claimed.has(p.name.toUpperCase()));
    let index = 0;
    for (const arg of args) {
      if (arg.name !== undefined) continue;
      const param = free[index++];
      if (param?.output !== true) continue;
      const value = unparenthesized(arg.value);
      if (value.kind === "VariableExpression") continue;
      const what =
        value.kind === "LiteralExpression" ? "a literal" : "an expression";
      this.addError(
        `Positional argument ${index} of '${callee}' lands on its VAR_OUTPUT '${param.name}', which needs a variable to store into, not ${what}`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
    }
  }

  /**
   * `obj.M(...)` on an instance reached through an index or a member
   * (`fa[1].M`, `s.f.M`): its POINTER TO outputs are captured as a named
   * call's are, and a library METHOD's ARRAY in/outs and outputs checked.
   */
  private checkMethodCallShapes(
    ownerType: string,
    expr: MethodCallExpression,
    scope: Scope,
  ): void {
    const local = this.methodParametersOf(ownerType, expr.methodName);
    const library =
      local === undefined
        ? this.libraryMethodOf(this.aliasBase(ownerType), expr.methodName)
        : undefined;
    const params =
      local ??
      (library !== undefined
        ? this.methodParameters(library.method)
        : undefined);
    if (params === undefined) return;
    const inputs = params
      .filter((p) => !p.output)
      .map((p) => ({
        name: p.name,
        type: p.type,
        inOut: "inOut" in p && p.inOut === true,
      }));
    this.refuseIntegerPointerArguments(inputs, expr.arguments, scope);
    this.refuseInstanceArguments(inputs, expr.arguments, scope);
    this.capturePointerOutputs(
      stripEnEno([...expr.arguments]),
      params,
      undefined,
      scope,
    );
    if (library !== undefined) {
      this.refuseLibraryArrayArguments(
        this.methodParameters(library.method),
        expr.arguments,
        scope,
        true,
      );
    }
  }

  /**
   * The POINTER TO and REF_TO outputs of a call bound to an integer, named
   * (`o => lw`) or by position (`F(x, lw)`, slots bound as codegen binds them):
   * captured as the address when it fits, else refused. `params` are a
   * FUNCTION's or METHOD's, in order; `fbType` an FB instance call's block.
   */
  private capturePointerOutputs(
    args: readonly Argument[],
    params: OutputParams | undefined,
    fbType: string | undefined,
    scope: Scope,
  ): void {
    if (!this.ast) return;
    const positionalOutputs = new Map<Argument, string>();
    if (params !== undefined && args.some((a) => a.name === undefined)) {
      const claimed = new Set(
        args.flatMap((a) =>
          a.name === undefined ? [] : [a.name.toUpperCase()],
        ),
      );
      const free = params.filter((p) => !claimed.has(p.name.toUpperCase()));
      let index = 0;
      for (const arg of args) {
        if (arg.name !== undefined) continue;
        const param = free[index++];
        if (param?.output === true) positionalOutputs.set(arg, param.name);
      }
    }
    if (!args.some((a) => a.isOutput) && positionalOutputs.size === 0) return;
    const outputs =
      fbType !== undefined
        ? this.fbOutputsOf(fbType).map((o) => ({
            name: o.name,
            kind: o.referenceKind ?? "none",
          }))
        : (params ?? [])
            .filter((p) => p.output)
            .map((p) => ({
              name: p.name,
              kind: p.type.referenceKind ?? "none",
            }));
    for (const arg of args) {
      const outName =
        arg.isOutput && arg.name !== undefined
          ? arg.name
          : positionalOutputs.get(arg);
      if (outName === undefined) continue;
      const out = outputs.find(
        (o) => o.name.toUpperCase() === outName.toUpperCase(),
      );
      if (
        out === undefined ||
        (out.kind !== "pointer_to" && out.kind !== "ref_to")
      ) {
        continue;
      }
      const target = this.storeTargetTypeName(
        arg.value,
        this.resolveExprType(arg.value, scope),
        scope,
      );
      if (target === undefined) continue;
      const fit = this.addressFitOf(target);
      if (fit === undefined) continue;
      if (fit === "wide") {
        // A FUNCTION's output binds by reference: an integer takes a copy.
        if (fbType === undefined) {
          arg.inOutCopy = true;
          arg.addressInto = target;
        } else if (out.kind === "ref_to" || addressFit(target, []) !== "wide") {
          arg.addressInto = target;
        }
        continue;
      }
      this.addError(
        narrowAddressMessage(`The output '${out.name}'`, fit.narrow),
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
    }
  }

  /**
   * Resolve each named init argument of an FB instance (feature fb_init) and
   * check it against every FB_init input of that name in the chain; the
   * other init argument rules are the analyzer's (fb-init.ts).
   */
  private checkFbInitArguments(decl: VarDeclaration, scope: Scope): void {
    if (!this.features.has("fb_init") || !this.ast) return;
    const plan = this.libraryFbInitPlan();
    const stored = plan.storedInstance(decl.type);
    const inits = stored ? fbInitChain(plan.chainFbs, stored.name) : [];
    for (const arg of decl.fbInitArguments ?? []) {
      const valueType = this.resolveExprType(arg.value, scope);
      if (arg.name === undefined || arg.isOutput || !valueType) continue;
      const name = arg.name.toUpperCase();
      for (const { method } of inits) {
        const input = fbInitInput(method, name);
        if (!input) continue;
        const target =
          ELEMENTARY_TYPES[input.type.name.toUpperCase()] ??
          this.symbolTables.lookupType(input.type.name)?.resolvedType;
        // An LTIME into a TIME input: converted (LTIME_TO_TIME), a warning by default
        this.ltimeCaptures.add(arg.value);
        // The target names no variable: an input named like a function (`LT`) is checked too
        this.validateAssignment(
          target,
          valueType,
          { ...ARGUMENT_TARGET, sourceSpan: arg.sourceSpan },
          arg.value,
        );
      }
    }
  }

  /**
   * Walk statements, resolve all sub-expressions, and validate type rules.
   */
  private checkStatements(stmts: Statement[], scope: Scope): void {
    for (const stmt of stmts) {
      this.checkStatement(stmt, scope);
    }
  }

  /**
   * `r := ST;`: a type or function block name (of the sources or a library)
   * stored as a value, alone or as an operand, has no C++ value. True when
   * refused.
   */
  private refuseTypeAsValue(
    value: Expression,
    scope: Scope,
    /** The declared type of the variable stored in, when known. */
    targetTypeName?: string,
  ): boolean {
    let refused = false;
    const visit = (e: Expression, context: string | undefined): void => {
      switch (e.kind) {
        case "ParenthesizedExpression":
          visit(e.expression, context);
          return;
        case "UnaryExpression":
          visit(e.operand, context);
          return;
        case "BinaryExpression":
          // `k = Pump`: each side of a comparison has the other's type as context
          if (e.operator === "=" || e.operator === "<>") {
            visit(e.left, this.contextTypeNameOf(e.right, scope));
            visit(e.right, this.contextTypeNameOf(e.left, scope));
            return;
          }
          visit(e.left, context);
          visit(e.right, context);
          return;
        case "VariableExpression": {
          if (
            e.fieldAccess.length > 0 ||
            e.subscripts.length > 0 ||
            e.isDereference ||
            (e.accessChain?.length ?? 0) > 0
          ) {
            return;
          }
          const sym = scope.lookup(e.name);
          const kind = sym?.kind;
          if (kind !== "type" && kind !== "functionBlock") return;
          // Only a POU-level type, not one a POU's own scope declares (an
          // accessor's property), nor a member of the block being checked,
          // nor the name of an enumeration value (`k := Motor`)
          if (this.symbolTables.globalScope.lookup(e.name) !== sym) return;
          // An enumeration value of the name: the one the target's type is,
          // or one no TYPE or FB of the sources shares its name with
          if (
            this.enumValueOfTarget(e.name, context) ||
            (this.isEnumValueName(e.name) && !this.isSourceTypeName(e.name))
          ) {
            return;
          }
          if (
            this.currentFBName !== undefined &&
            (this.fbMemberNames(this.currentFBName)?.has(
              e.name.toUpperCase(),
            ) ??
              true)
          ) {
            return;
          }
          refused = true;
          this.addError(
            `'${e.name}' names a ${kind === "type" ? "type" : "function block"}, not a value`,
            e.sourceSpan.startLine,
            e.sourceSpan.startCol,
            e.sourceSpan.file,
          );
          return;
        }
        default:
          return;
      }
    };
    visit(value, targetTypeName);
    return refused;
  }

  /**
   * A bare value of a library enumeration `typeName` is (through aliases),
   * stored there, that an enumeration of the sources also has (`c : LColor
   * := Red` beside a user `Red`): it is the library enumeration's.
   */
  private settleLibraryEnumValue(
    value: Expression,
    typeName: string | undefined,
    scope: Scope,
  ): void {
    if (
      typeName === undefined ||
      value.kind !== "VariableExpression" ||
      // A variable of the sources always wins over a value of its name
      this.isSourceVariable(value.name, scope) ||
      value.enumType !== undefined ||
      value.fieldAccess.length > 0 ||
      value.subscripts.length > 0 ||
      value.isDereference ||
      (value.accessChain?.length ?? 0) > 0
    ) {
      return;
    }
    const upper = value.name.toUpperCase();
    let current = typeName.toUpperCase();
    for (let depth = 0; depth < 32; depth++) {
      const sym = this.symbolTables.lookupType(current);
      if (sym === undefined) return;
      if (sym.resolvedType?.typeKind === "enum") {
        const type = sym.resolvedType as EnumType;
        if (
          (this.symbolTables.globalScope.definedByLibrary(type.name) ||
            this.isLibraryValueName(upper)) &&
          type.values.some((v) => v.toUpperCase() === upper)
        ) {
          value.enumType = type.name;
        }
        return;
      }
      const def = sym.declaration?.definition;
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        def.referenceKind !== "none" ||
        def.name.toUpperCase() === current
      ) {
        return;
      }
      current = def.name.toUpperCase();
    }
  }

  /** `upper` names a global or constant of a library (`LK` of `VAR_GLOBAL CONSTANT`). */
  private isLibraryValueName(upper: string): boolean {
    const sym = this.symbolTables.globalScope.lookup(upper);
    return (
      (sym?.kind === "variable" || sym?.kind === "constant") &&
      this.symbolTables.globalScope.definedByLibrary(upper)
    );
  }

  /** A bare name: no member, index or dereference. */
  private isBareName(e: Expression): e is VariableExpression {
    return e.kind === "VariableExpression" && !this.hasMemberAccess(e);
  }

  /** `name` is a variable or constant this compile declares (not a library's). */
  private isSourceVariable(name: string, scope: Scope): boolean {
    const sym = scope.lookup(name);
    if (sym?.kind !== "variable" && sym?.kind !== "constant") return false;
    // A local, or a global the library did not register
    return (
      this.symbolTables.globalScope.lookup(name) !== sym ||
      !this.symbolTables.globalScope.definedByLibrary(name)
    );
  }

  /**
   * The type name of `e` as a context for a value stored in or compared with
   * it (a variable, member, element or call), typed silently; undefined when
   * it has no named type.
   */
  private contextTypeNameOf(e: Expression, scope: Scope): string | undefined {
    // Read from declarations only: typing `e` here would report its errors
    // before the check that owns them
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    if (e.kind === "FunctionCallExpression") {
      if (e.instance !== undefined || e.functionName.includes(".")) {
        return undefined;
      }
      const declared =
        this.findUserFunction(e.functionName)?.returnType ??
        this.symbolTables.lookupFunction(e.functionName)?.declaration
          ?.returnType;
      return declared !== undefined &&
        (declared.referenceKind ?? "none") === "none" &&
        declared.arrayDimensions === undefined
        ? declared.name
        : undefined;
    }
    if (e.kind !== "VariableExpression") return undefined;
    const result = this.resultTargetType(e);
    if (result !== undefined) return result.name;
    if (this.isBareName(e)) {
      if (e.enumType !== undefined) return e.enumType;
      if (e.libraryGlobal !== true && this.isEnumGlobalName(e, scope)) {
        return undefined;
      }
      const sym = scope.lookup(e.name);
      if (sym?.kind === "enumValue") return sym.enumType;
      if (sym?.kind !== "variable" && sym?.kind !== "constant")
        return undefined;
    }
    const type =
      this.accessedType(e, scope) ?? this.propertyTargetType(e, scope);
    // A REFERENCE TO stands for its target
    return type !== undefined &&
      ["none", "reference_to"].includes(type.referenceKind ?? "none") &&
      type.referenceChain === undefined &&
      type.arrayDimensions === undefined
      ? type.name
      : undefined;
  }

  /**
   * A bare value stored in, compared with or passed as `typeName`: a value of
   * a library enumeration hidden by one of the sources (`c : LColor := Red`),
   * or a name that is both a value of an enumeration of the sources and a
   * library's global (`LK`). The latter is the value where `typeName` is that
   * enumeration, the global where it is the global's own enumeration, STRUCT,
   * FB or ARRAY type, the value where an elementary value is needed and the
   * global is not elementary; anywhere else `reportEnumGlobalNames` refuses it.
   */
  private settleBareValue(
    value: Expression,
    typeName: string | undefined,
    scope: Scope,
  ): void {
    while (value.kind === "ParenthesizedExpression") value = value.expression;
    // SEL, MUX, MAX, MIN and LIMIT give one of their inputs: each is stored there too
    if (value.kind === "FunctionCallExpression") {
      const name = value.functionName.toUpperCase();
      if (
        typeName !== undefined &&
        ["SEL", "MUX", "MAX", "MIN", "LIMIT"].includes(name)
      ) {
        for (const input of this.realPowerOperands(value) ?? []) {
          this.settleBareValue(input, typeName, scope);
        }
      }
      return;
    }
    this.settleLibraryEnumValue(value, typeName, scope);
    if (
      typeName === undefined ||
      !this.isEnumGlobalName(value, scope) ||
      value.enumType !== undefined
    ) {
      return;
    }
    const global = this.libraryGlobalShape(value.name);
    if (global === undefined) return;
    if (
      (global.kind === "enum" ||
        global.kind === "struct" ||
        global.kind === "functionBlock" ||
        global.kind === "array") &&
      this.aliasBase(typeName) === global.name
    ) {
      value.libraryGlobal = true;
      return;
    }
    // An elementary context: not a STRUCT, FB or ARRAY global
    if (
      ELEMENTARY_TYPES[canonicalElementaryName(this.aliasBase(typeName))] !==
      undefined
    ) {
      this.settleValueBesideNonElementaryGlobal(value, scope);
    }
  }

  /**
   * A name that is both a value of an enumeration of the sources and a
   * library global of no elementary or enumeration type (`MATH` of
   * CONSTANTS_MATH), where an elementary value is needed (`TO_INT(MATH)`): the
   * global cannot be it, so it is the enumeration's value.
   */
  private settleValueBesideNonElementaryGlobal(
    value: Expression,
    scope: Scope,
  ): void {
    while (value.kind === "ParenthesizedExpression") value = value.expression;
    if (
      !this.isEnumGlobalName(value, scope) ||
      value.enumType !== undefined ||
      value.libraryGlobal === true
    ) {
      return;
    }
    const kind = this.libraryGlobalShape(value.name)?.kind;
    if (kind === undefined || kind === "elementary" || kind === "enum") return;
    const owner = this.sourceEnumOwning(value.name);
    if (owner !== undefined) value.enumType = owner;
  }

  /**
   * The declared type of library global `name` (through aliases) and its
   * kind: elementary, enum, struct, functionBlock or array (an inline or a
   * named ARRAY); undefined for a reference or a type not known here.
   */
  private libraryGlobalShape(
    name: string,
  ): { name: string; kind: string } | undefined {
    const global = this.symbolTables.globalScope.lookup(name);
    if (global?.kind !== "variable" && global?.kind !== "constant") {
      return undefined;
    }
    const declared = (global.declaration as VarDeclaration | undefined)?.type;
    if (declared === undefined) return undefined;
    // A library manifest names an inline array `__INLINE_ARRAY_<element>`
    if (
      declared.arrayDimensions !== undefined ||
      /^__(INLINE_ARRAY|VLA_\d+D)_/i.test(declared.name)
    ) {
      return { name: declared.name.toUpperCase(), kind: "array" };
    }
    if ((declared.referenceKind ?? "none") !== "none") return undefined;
    const base = this.aliasBase(declared.name);
    if (ELEMENTARY_TYPES[canonicalElementaryName(base)] !== undefined) {
      return { name: base, kind: "elementary" };
    }
    if (this.symbolTables.globalScope.lookup(base)?.kind === "functionBlock") {
      return { name: base, kind: "functionBlock" };
    }
    const sym = this.symbolTables.lookupType(base);
    // A named ARRAY type (`TYPE LA : ARRAY[0..2] OF INT`), also of a library
    const def = sym?.declaration?.definition;
    if (
      def?.kind === "ArrayDefinition" ||
      (def?.kind === "TypeReference" && def.arrayDimensions !== undefined)
    ) {
      return { name: base, kind: "array" };
    }
    const resolved = sym?.resolvedType;
    if (resolved === undefined) return undefined;
    return { name: base, kind: resolved.typeKind };
  }

  /**
   * A bare name that is both a value of an enumeration of the sources and a
   * library's global (`LK`), where no variable of the sources hides it.
   */
  private isEnumGlobalName(
    e: Expression,
    scope: Scope,
  ): e is VariableExpression {
    return (
      this.isBareName(e) &&
      e.typedLiteral !== true &&
      this.isLibraryValueName(e.name.toUpperCase()) &&
      !this.isSourceVariable(e.name, scope) &&
      this.sourceEnumOwning(e.name) !== undefined
    );
  }

  /**
   * Refuse each bare name that is both a value of an enumeration of the
   * sources and a library's global where no context settled which one it is
   * (`settleBareValue`), once at the name, in every dialect.
   */
  private reportEnumGlobalNames(ast: CompilationUnit): void {
    const global = this.symbolTables.globalScope;
    const reported = new Set<string>();
    const walk = (
      root: ASTNode | undefined,
      scope: Scope | undefined,
    ): void => {
      if (root === undefined) return;
      const within = scope ?? global;
      walkAST(root, (node): boolean | void => {
        // A method, property or action is walked with its own scope
        if (
          node !== root &&
          (node.kind === "MethodDeclaration" ||
            node.kind === "PropertyDeclaration" ||
            node.kind === "ActionDeclaration")
        ) {
          return false;
        }
        if (node.kind !== "VariableExpression") return;
        const e = node as VariableExpression;
        if (
          e.enumType !== undefined ||
          e.libraryGlobal === true ||
          !this.isEnumGlobalName(e, within)
        ) {
          return;
        }
        const span = e.sourceSpan;
        const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}`;
        if (reported.has(key)) return;
        reported.add(key);
        // As declared: the enumeration's name is not quoted, so not re-spelled later
        const spelled = (n: string): string =>
          (this.ast === undefined
            ? undefined
            : spellingsOf(this.ast)?.spellings().get(n.toUpperCase())) ?? n;
        const owner = spelled(this.sourceEnumOwning(e.name) ?? "");
        const value = spelled(e.name);
        this.addError(
          `'${value}' is both a value of enumeration ${owner} and a library global; write ${owner}#${value} for the value`,
          span.startLine,
          span.startCol,
          span.file,
        );
      });
    };
    for (const block of ast.globalVarBlocks) walk(block, global);
    for (const c of ast.configurations) walk(c, global);
    for (const t of ast.types) walk(t, global);
    for (const prog of ast.programs) {
      const scope = this.symbolTables.getProgramScope(prog.name);
      walk(prog, scope);
      for (const m of prog.methods) {
        walk(m, this.symbolTables.getMethodScope(prog.name, m.name) ?? scope);
      }
    }
    for (const f of ast.functions) {
      walk(f, this.symbolTables.getFunctionScope(f.name));
    }
    for (const fb of ast.functionBlocks) {
      const scope = this.symbolTables.getFBScope(fb.name);
      walk(fb, scope);
      for (const m of fb.methods) {
        walk(m, this.symbolTables.getMethodScope(fb.name, m.name) ?? scope);
      }
      for (const p of fb.properties) walk(p, scope);
      for (const a of fb.actions) walk(a, scope);
    }
  }

  /** The enumeration of the sources that has the value `name`; undefined otherwise. */
  private sourceEnumOwning(name: string): string | undefined {
    const upper = name.toUpperCase();
    return (this.ast?.types ?? []).find(
      (t) =>
        t.definition.kind === "EnumDefinition" &&
        t.definition.members.some((m) => m.name.toUpperCase() === upper),
    )?.name;
  }

  /** A TYPE, FB, FUNCTION or PROGRAM of the sources has the name `name`. */
  private isSourceTypeName(name: string): boolean {
    const upper = name.toUpperCase();
    const ast = this.ast;
    if (ast === undefined) return false;
    return [
      ...ast.types,
      ...ast.functionBlocks,
      ...ast.functions,
      ...ast.programs,
      ...ast.interfaces,
    ].some((d) => d.name.toUpperCase() === upper);
  }

  /** `typeName` (through aliases) is an enumeration that has the value `name`. */
  private enumValueOfTarget(
    name: string,
    typeName: string | undefined,
  ): boolean {
    if (typeName === undefined) return false;
    const upper = name.toUpperCase();
    let current = typeName.toUpperCase();
    for (let depth = 0; depth < 32; depth++) {
      const sym = this.symbolTables.lookupType(current);
      if (sym === undefined) return false;
      if (sym.resolvedType?.typeKind === "enum") {
        return (sym.resolvedType as EnumType).values.some(
          (v) => v.toUpperCase() === upper,
        );
      }
      const def = sym.declaration?.definition;
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        def.referenceKind !== "none" ||
        def.name.toUpperCase() === current
      ) {
        return false;
      }
      current = def.name.toUpperCase();
    }
    return false;
  }

  /** `name` is a value of an enumeration of this compile or a library. */
  private isEnumValueName(name: string): boolean {
    const upper = name.toUpperCase();
    const named = (values: readonly string[]): boolean =>
      values.some((v) => v.toUpperCase() === upper);
    if (
      this.ast?.types.some(
        (t) =>
          t.definition.kind === "EnumDefinition" &&
          named(t.definition.members.map((m) => m.name)),
      ) === true
    ) {
      return true;
    }
    return this.symbolTables.globalScope
      .getAllSymbols()
      .some(
        (sym) =>
          sym.kind === "type" &&
          sym.resolvedType?.typeKind === "enum" &&
          named((sym.resolvedType as EnumType).values),
      );
  }

  /** Nesting depth of FOR/WHILE/REPEAT bodies (for CONTINUE). */
  private loopDepth = 0;

  private checkLoopBody(stmts: Statement[], scope: Scope): void {
    this.loopDepth++;
    try {
      this.checkStatements(stmts, scope);
    } finally {
      this.loopDepth--;
    }
  }

  /** Per statement being checked: how many `p^` its own expressions typed by their pointee. */
  private dereferenceFrames: { typed: number }[] = [];

  /** Errors a statement nested in the one being checked already settled. */
  private settledStatementErrors = new WeakSet<CompileError>();

  private checkStatement(stmt: Statement, scope: Scope): void {
    const frame = { typed: 0 };
    const before = this.errors.length;
    // The statement as it is before this check, for untypedStatementErrors
    const copies = new Map<object, object>();
    // Its own parts only: each nested statement is re-checked on its own
    const own =
      !this.strict && !this.inOutErrors && !this.untypedDereferences
        ? ownParts(stmt)
        : undefined;
    const pristine =
      own !== undefined && containsDereference(own)
        ? (cloneAstNode(own, copies) as Statement)
        : undefined;
    this.dereferenceFrames.push(frame);
    try {
      this.checkStatementKind(stmt, scope);
    } finally {
      this.dereferenceFrames.pop();
    }
    if (frame.typed > 0 && pristine !== undefined) {
      this.softenTypedDereferences(before, stmt, scope, pristine, copies);
    }
    for (const e of this.errors.slice(before)) {
      this.settledStatementErrors.add(e);
    }
  }

  /**
   * A statement whose `p^` (a POINTER TO or REF_TO variable declared inline)
   * is typed by its pointee: its new type errors are warnings by default
   * where the C++ built while `p^` was untyped (refused under iec-3 and
   * --strict): a store between numbers, BOOL, bit strings and 64-bit date and
   * time kinds, such a condition, a CASE selector or ANY_NUM/ANY_BIT argument
   * of a 64-bit date and time kind, and a TIME result its C++ gives raw (a
   * MOD, or beside a 64-bit date and time kind) stored in a number, and an
   * address offset such a pointee makes an __XWORD stored in a narrow
   * integer. Only
   * errors the statement does not get with `p^` untyped are softened, and a
   * statement refused with `p^` untyped stays refused.
   */
  private softenTypedDereferences(
    before: number,
    stmt: Statement,
    scope: Scope,
    pristine: Statement,
    copies: Map<object, object>,
  ): void {
    if (this.strict || this.inOutErrors) return;
    const base = (name: string): string =>
      canonicalElementaryName(this.aliasBase(name));
    const long = (name: string): boolean =>
      ["LTIME", "LDATE", "LTOD", "LDT"].includes(base(name));
    const raw = (name: string): boolean => {
      const b = base(name);
      return (
        ELEMENTARY_TYPES[b] !== undefined &&
        !TEMPORAL32_NAMES.has(b) &&
        this.stringKindOf(ELEMENTARY_TYPES[b]) === undefined &&
        b !== "CHAR" &&
        b !== "WCHAR"
      );
    };
    const value =
      stmt.kind === "AssignmentStatement"
        ? unparenthesized(stmt.value)
        : undefined;
    // `OUT := pt^ MOD 3`, `OUTR := MAX(pt^, lt)`: C++ gives the raw value
    const rawDuration =
      value !== undefined &&
      ((value.kind === "BinaryExpression" && value.operator === "MOD") ||
        ((value.kind === "BinaryExpression" ||
          value.kind === "FunctionCallExpression") &&
          (value.kind === "BinaryExpression"
            ? [value.left, value.right]
            : stripEnEno([...value.arguments]).map((a) => a.value)
          ).some((o) => long(this.operandElementaryName(o, scope) ?? ""))));
    const builds = (message: string): boolean => {
      let m = /^Cannot assign (\w+) to (\w+)$/.exec(message);
      if (m !== null) {
        return (
          raw(m[2]!) && (raw(m[1]!) || (rawDuration && base(m[1]!) === "TIME"))
        );
      }
      m = /^Condition must be a boolean or bit type, got (\w+)$/.exec(message);
      if (m !== null) return raw(m[1]!);
      m =
        /^CASE selector must be an integer, bit, or enum type, got (\w+)$/.exec(
          message,
        );
      if (m !== null) return long(m[1]!);
      // `k := ADR(x) - ADR(x) + 0 * plt^`: the 64-bit pointee makes it an __XWORD; an address plus an offset stays refused
      if (
        /^__XWORD gives a 64-bit address, which \w+ cannot hold;/.test(message)
      ) {
        return value !== undefined && this.isAddressOffset(value);
      }
      m = /^Argument '\w+' of '\w+' expects ANY_(NUM|BIT|INT), got (\w+)$/.exec(
        message,
      );
      return m !== null && long(m[2]!);
    };
    const own = this.errors
      .slice(before)
      .filter((e) => !this.settledStatementErrors.has(e));
    const candidates = own.filter((e) => builds(e.message));
    if (candidates.length === 0) return;
    // Only what `p^` untyped does not refuse at the same place is softened
    const at = (e: CompileError): string => `${e.file}:${e.line}:${e.column}`;
    const untyped = this.untypedStatementErrors(pristine, copies, scope);
    const refusedUntyped = new Set(untyped.map(at));
    const soften = new Set(
      candidates.filter((e) => !refusedUntyped.has(at(e))),
    );
    // A statement refused with `p^` untyped stays refused
    if (untyped.length > 0 && own.every((e) => soften.has(e))) return;
    for (let i = before; i < this.errors.length; ) {
      const e = this.errors[i]!;
      if (!soften.has(e)) {
        i++;
        continue;
      }
      this.errors.splice(i, 1);
      this.warnings.push({
        ...e,
        message: `${e.message} (through a pointer dereference; refused under iec-3 and --strict)`,
      });
    }
  }

  /** Set while untypedStatementErrors checks a copy: `p^` keeps no type of its pointee. */
  private untypedDereferences = false;

  /**
   * The errors a statement itself (not one nested in it) gets with every
   * `p^` untyped, checked on `copy`, a copy of its tree taken before it was
   * checked (`copies` maps its nodes to theirs); the checker's own state is
   * restored afterwards, so nothing of that check reaches the result.
   */
  private untypedStatementErrors(
    copy: Statement,
    copies: Map<object, object>,
    scope: Scope,
  ): CompileError[] {
    const fields = this as unknown as Record<string, unknown>;
    const saved = Object.keys(fields).map((key) => {
      const value = fields[key];
      const copy =
        value instanceof Set
          ? new Set(value)
          : value instanceof Map
            ? new Map(value)
            : Array.isArray(value)
              ? [...(value as unknown[])]
              : undefined;
      return { key, value, copy };
    });
    const withCopies = (set: ReadonlySet<Expression>): Set<Expression> => {
      const out = new Set(set);
      for (const [from, to] of copies) {
        if (set.has(from as Expression)) out.add(to as Expression);
      }
      return out;
    };
    // Reported once per position: the real check's reports must not hide the re-check's
    this.unknownMemberReported = new Set();
    this.misalignedReported = new Set();
    this.addressStoresReported = new Set();
    this.strictReported = new Set();
    this.writeTargets = withCopies(this.writeTargets);
    this.referenceSources = withCopies(this.referenceSources);
    this.typeDefaults = withCopies(this.typeDefaults);
    this.scalarTypeDefaults = withCopies(this.scalarTypeDefaults);
    const start = this.errors.length;
    this.untypedDereferences = true;
    let found: CompileError[] = [];
    try {
      this.checkStatementKind(copy, scope);
      found = this.errors
        .slice(start)
        .filter((e) => !this.settledStatementErrors.has(e));
    } finally {
      this.untypedDereferences = false;
      for (const { key, value, copy: contents } of saved) {
        fields[key] = value;
        if (value instanceof Set && contents instanceof Set) {
          value.clear();
          for (const v of contents) value.add(v);
        } else if (value instanceof Map && contents instanceof Map) {
          value.clear();
          for (const [k, v] of contents) value.set(k, v);
        } else if (Array.isArray(value) && Array.isArray(contents)) {
          value.length = 0;
          value.push(...contents);
        }
      }
    }
    return found;
  }

  private checkStatementKind(stmt: Statement, scope: Scope): void {
    switch (stmt.kind) {
      case "AssignmentStatement": {
        this.refuseStoreIntoPropertyValue(stmt.target, scope);
        this.thisAsAddress(
          this.storeTargetDeclaredType(stmt.target, scope),
          stmt.value,
        );
        // The stored value's context is the target's type, whatever it is
        const targetContext = this.contextTypeNameOf(stmt.target, scope);
        if (this.refuseTypeAsValue(stmt.value, scope, targetContext)) break;
        this.settleBareValue(stmt.value, targetContext, scope);
        if (this.checkWholeViewStore(stmt.target, stmt.value, scope)) break;
        let targetType = this.resolveExprType(stmt.target, scope);
        const valueType = this.resolveExprType(stmt.value, scope);
        if (
          this.refuseInterfaceAddress(
            this.storeTargetDeclaredType(stmt.target, scope),
            stmt.value,
            scope,
          )
        ) {
          break;
        }
        this.refuseMisalignedPointerStore(
          this.storeTargetDeclaredType(stmt.target, scope),
          stmt.value,
          scope,
        );
        if (
          targetType === undefined &&
          this.currentReturn !== undefined &&
          stmt.target.kind === "VariableExpression" &&
          stmt.target.fieldAccess.length === 0 &&
          stmt.target.subscripts.length === 0 &&
          !stmt.target.isDereference &&
          stmt.target.name.toUpperCase() ===
            this.currentReturn.name.toUpperCase()
        ) {
          // Assigning the return value: `Fn := x;` is checked against the declared type
          // (a plain named one; a POINTER TO, REFERENCE TO or ARRAY result as before).
          const ret = this.currentReturn.type;
          targetType =
            (this.strict
              ? ELEMENTARY_TYPES[ret.name.toUpperCase()]
              : undefined) ??
            ((ret.referenceKind === undefined ||
              ret.referenceKind === "none") &&
            ret.arrayDimensions === undefined
              ? this.resolveNamedType(ret.name)
              : undefined);
        }
        // `F := 'A'` in a FUNCTION returning CHAR: the literal is a CHAR.
        if (
          targetType === undefined &&
          this.currentReturn !== undefined &&
          stmt.target.kind === "VariableExpression" &&
          stmt.target.name.toUpperCase() ===
            this.currentReturn.name.toUpperCase()
        ) {
          this.adaptCharLiteral(
            stmt.value,
            this.charTypeOf(
              this.resolveNamedType(this.currentReturn.type.name),
            ),
          );
        }
        // `p^ := 'b'` into a CHAR or WCHAR: the literal is that character; a string is refused
        if (targetType === undefined) {
          this.adaptDereferencedCharStore(stmt.target, stmt.value, scope);
        }
        // NOT of an untyped constant into a result or through `p^`
        if (targetType === undefined) {
          this.typeNotFromExpected(
            stmt.value,
            stmt.target.kind === "VariableExpression" &&
              this.currentReturn !== undefined &&
              stmt.target.fieldAccess.length === 0 &&
              stmt.target.subscripts.length === 0 &&
              !stmt.target.isDereference &&
              stmt.target.name.toUpperCase() ===
                this.currentReturn.name.toUpperCase()
              ? this.currentReturn.type.name
              : this.dereferencedType(stmt.target, scope),
          );
        }
        this.validateInOutMemberWrite(stmt.target, scope);
        // An address stored in an integer, also through a dereference (a
        // POINTER TO or reference target takes it whole).
        const targetChain =
          this.declaredReferenceShape(stmt.target, scope)?.chain ?? [];
        if (
          targetChain.length === 1 &&
          targetChain[0] === "reference_to" &&
          !this.reachesThroughDereference(stmt.target) &&
          this.refuseAddressIntoReference(stmt.target, stmt.value, scope)
        ) {
          break;
        }
        if (
          (this.reachesThroughDereference(stmt.target) ||
            targetChain.length === 0 ||
            // A store through a REFERENCE TO lands in what it refers to
            (targetChain.length === 1 && targetChain[0] === "reference_to")) &&
          this.checkAddressStore(
            this.storeTargetTypeName(stmt.target, targetType, scope),
            stmt.value,
            undefined,
            scope,
          )
        ) {
          break;
        }
        if (this.refuseRefToIntoPointer(stmt.target, stmt.value, scope)) {
          break;
        }
        if (this.warnIntegerIntoPointer(stmt.target, stmt.value, scope)) break;
        if (this.refuseValueIntoPointerAlias(stmt.target, stmt.value, scope)) {
          break;
        }
        if (this.refuseIntegerIntoReference(stmt.target, stmt.value, scope)) {
          break;
        }
        const pointerShape = this.declaredReferenceShape(stmt.target, scope);
        if (
          pointerShape !== undefined &&
          this.refuseAdrLevelMismatch(pointerShape, stmt.value, scope)
        ) {
          break;
        }
        if (this.isAddressIntoPointer(stmt.target, valueType, scope)) break;
        if (this.isAddressIntoRefTo(stmt.target, stmt.value, scope)) {
          this.validateReferenceAssignment(stmt.target, stmt.value, scope);
          break;
        }
        if (this.isZeroIntoPointer(stmt.target, stmt.value, scope)) break;
        if (this.checkArrayScalarAssignment(stmt.target, stmt.value, scope)) {
          break;
        }
        {
          const declared = this.accessedType(stmt.target, scope);
          if (
            declared !== undefined &&
            this.checkArrayValue(undefined, declared, stmt.value, scope)
          ) {
            break;
          }
        }
        if (this.isTimerPresetTakingLtime(stmt.target, valueType, scope)) {
          break;
        }
        const errorsBefore = this.errors.length;
        this.ltimeStores.add(stmt.value);
        // `v := p^`: typed by what the pointer reaches (no type of its own here)
        const reached =
          valueType === undefined ||
          (!this.untypedDereferences &&
            this.reachesThroughDereference(unparenthesized(stmt.value)))
            ? this.dereferencedValueType(stmt.value, scope)
            : undefined;
        if (reached !== undefined) {
          this.dereferencedStores.set(stmt.value, reached);
        }
        this.validateAssignment(
          targetType,
          valueType ?? reached,
          stmt.target,
          stmt.value,
        );
        if (reached !== undefined) {
          this.softenDereferencedStore(errorsBefore, targetType, reached);
          // What it keeps an error stays one (softenTypedDereferences)
          for (const e of this.errors.slice(errorsBefore)) {
            this.settledStatementErrors.add(e);
          }
        }
        this.softenResultStore(
          errorsBefore,
          stmt.target,
          stmt.value,
          targetType,
          valueType,
        );
        // One error per mistake: the REF_TO check only adds what the general one missed.
        if (this.errors.length === errorsBefore) {
          this.validateReferenceAssignment(stmt.target, stmt.value, scope);
        }
        break;
      }

      case "RefAssignStatement": {
        this.resolveExprType(stmt.target, scope);
        this.resolveExprType(stmt.source, scope);
        this.warnInterfaceRebind(stmt.source, scope);
        this.refuseBitMember(stmt.source, "REF= cannot bind to", scope);
        if (
          stmt.source.kind === "VariableExpression" &&
          (this.refuseReferenceToBit(stmt.source, "REF=") ||
            this.refuseReferenceToUnbindable(stmt.source, "REF=", scope, false))
        ) {
          break;
        }
        // REF= rebinds a reference, so the target must be declared
        // REF_TO / REFERENCE TO. Catch `plainVar REF= x` here with a clear
        // message rather than letting it fall through to a confusing C++
        // error (e.g. `IEC_INT` has no member `bind`).
        if (stmt.target.kind === "VariableExpression") {
          const sym = scope.lookup(stmt.target.name);
          // A member or element target is checked by its own declaration; one
          // that cannot be resolved falls back to the variable holding it.
          const base =
            sym?.kind === "variable"
              ? (sym.declaration as VarDeclaration | undefined)?.type
              : undefined;
          const reached = this.isSelfMember(stmt.target)
            ? resolveAccessType(
                { name: this.currentFBName!, referenceKind: "none" },
                stmt.target,
                this.accessLookup,
              )
            : base === undefined || !this.hasMemberAccess(stmt.target)
              ? base
              : (resolveAccessType(base, stmt.target, this.accessLookup) ??
                base);
          // A variable of a TYPE alias of REF_TO / REFERENCE TO is that reference
          const declared =
            reached !== undefined &&
            (reached.referenceKind ?? "none") === "none" &&
            reached.arrayDimensions === undefined
              ? (this.aliasReferenceDefinition(reached.name) ?? reached)
              : reached;
          if (stmt.source.kind === "VariableExpression") {
            delete stmt.source.aliasReferenceBinding;
          }
          const arrayBinding =
            declared !== undefined
              ? this.arrayReferenceBinding(declared, stmt.source, scope)
              : undefined;
          if (arrayBinding !== undefined && arrayBinding !== "ok") {
            this.addError(
              arrayBinding.message,
              stmt.source.sourceSpan.startLine,
              stmt.source.sourceSpan.startCol,
              stmt.source.sourceSpan.file,
            );
          }
          const targetShape =
            declared && arrayBinding === undefined
              ? referenceShapeOf(declared)
              : undefined;
          const sourceShape = this.declaredReferenceShape(stmt.source, scope);
          if (
            targetShape?.chain.length === 1 &&
            targetShape.chain[0] === "reference_to" &&
            sourceShape !== undefined &&
            stmt.source.kind === "VariableExpression"
          ) {
            this.markAliasReferenceBinding(
              targetShape,
              sourceShape,
              stmt.source,
            );
          }
          if (
            (targetShape?.chain.length === 1 ||
              targetShape?.chain[0] === "reference_to") &&
            (targetShape.chain[0] === "ref_to" ||
              targetShape.chain[0] === "reference_to") &&
            sourceShape !== undefined &&
            stmt.source.kind === "VariableExpression"
          ) {
            const mismatch = this.referenceBindingMismatch(
              targetShape,
              sourceShape,
              stmt.source,
            );
            if (mismatch !== undefined) {
              this.addError(
                mismatch,
                stmt.source.sourceSpan.startLine,
                stmt.source.sourceSpan.startCol,
                stmt.source.sourceSpan.file,
              );
            }
          }
          if (declared) {
            const refKind = declared.referenceKind;
            if (refKind !== "ref_to" && refKind !== "reference_to") {
              this.addError(
                `REF= requires a REF_TO or REFERENCE TO target; '${[stmt.target.name, ...stmt.target.fieldAccess].join(".")}' is not a reference`,
                stmt.target.sourceSpan.startLine,
                stmt.target.sourceSpan.startCol,
                stmt.target.sourceSpan.file,
              );
            }
          }
        }
        break;
      }

      case "IfStatement": {
        this.checkStrictTerminator(stmt);
        const condType = this.resolveExprType(stmt.condition, scope);
        this.validateCondition(condType, stmt.condition);
        this.checkStatements(stmt.thenStatements, scope);
        for (const clause of stmt.elsifClauses) {
          const clauseCondType = this.resolveExprType(clause.condition, scope);
          this.validateCondition(clauseCondType, clause.condition);
          this.checkStatements(clause.statements, scope);
        }
        this.checkStatements(stmt.elseStatements, scope);
        break;
      }

      case "CaseStatement": {
        this.checkStrictTerminator(stmt);
        const selectorType = this.resolveExprType(stmt.selector, scope);
        // An address selector is refused once, not also as a non-integer.
        if (!this.refuseAddressSelector(stmt.selector) && selectorType) {
          this.validateCaseSelector(selectorType, stmt.selector);
        }
        // `CASE p^ OF`: a dereference has no expression type; its declared one counts
        const selectorChar = this.charTypeOf(
          selectorType ?? this.accessedElementaryType(stmt.selector, scope),
        );
        const selectorTypeName =
          selectorType?.typeKind === "enum"
            ? typeNameUtil(selectorType)
            : undefined;
        for (const c of stmt.cases) {
          for (const label of c.labels) {
            // A label of an enumeration selector is that enumeration's value
            this.settleCaseLabelClash(label.start, selectorType);
            if (label.end) this.settleCaseLabelClash(label.end, selectorType);
            this.settleBareValue(label.start, selectorTypeName, scope);
            this.resolveExprType(label.start, scope);
            if (label.end) this.resolveExprType(label.end, scope);
            this.typeNotFromExpected(label.start, selectorType);
            if (label.end) this.typeNotFromExpected(label.end, selectorType);
            // A CHAR selector takes 'a' and CHAR#'a' labels, of its own type only.
            if (selectorChar !== undefined) {
              for (const bound of label.end
                ? [label.start, label.end]
                : [label.start]) {
                this.adaptCharLiteral(bound, selectorChar);
                if (this.charTypeOf(bound.resolvedType) !== selectorChar) {
                  this.addError(
                    `CASE label of type ${bound.resolvedType ? typeNameUtil(bound.resolvedType) : "?"} does not match the selector of type ${selectorChar}`,
                    bound.sourceSpan.startLine,
                    bound.sourceSpan.startCol,
                    bound.sourceSpan.file,
                  );
                }
              }
              continue;
            }
            this.validateCaseLabelType(selectorType, label.start);
            if (label.end) this.validateCaseLabelType(selectorType, label.end);
          }
          this.checkStatements(c.statements, scope);
        }
        this.checkDuplicateLabels(stmt, scope);
        this.checkStatements(stmt.elseStatements, scope);
        break;
      }

      case "ForStatement": {
        this.checkStrictTerminator(stmt);
        // An empty statement (`DO ; END_FOR`) is a body; no statement is not.
        if (
          this.strict &&
          stmt.body.length === 0 &&
          stmt.emptyStatementBody !== true
        ) {
          this.addStrictErrorAt("A FOR loop must have a body", stmt.sourceSpan);
        }
        const startType = this.resolveExprType(stmt.start, scope);
        const endType = this.resolveExprType(stmt.end, scope);
        const stepType = stmt.step
          ? this.resolveExprType(stmt.step, scope)
          : undefined;
        // An enumeration bound does not fit the integer control variable.
        const bounds: Array<[Expression | undefined, IECType | undefined]> = [
          [stmt.start, startType],
          [stmt.end, endType],
          [stmt.step, stepType],
        ];
        for (const [bound, boundType] of bounds) {
          if (bound === undefined || boundType?.typeKind !== "enum") continue;
          const control = scope.lookup(stmt.controlVariable);
          const controlType =
            control?.kind === "variable" || control?.kind === "constant"
              ? control.type
              : undefined;
          this.addError(
            `Cannot assign ${typeNameUtil(boundType)} to ${controlType ? typeNameUtil(controlType) : "the control variable"}`,
            bound.sourceSpan.startLine,
            bound.sourceSpan.startCol,
            bound.sourceSpan.file,
          );
        }

        // Validate control variable type
        const controlSym = scope.lookup(stmt.controlVariable);
        // Start, end and step are stored in the control variable.
        const addressBound = new Set<Expression>();
        const controlDeclared =
          controlSym?.kind === "variable"
            ? (controlSym.declaration as VarDeclaration | undefined)?.type
            : undefined;
        if (
          controlSym?.kind === "variable" &&
          controlSym.type &&
          (controlDeclared?.referenceKind ?? "none") === "none"
        ) {
          for (const bound of [stmt.start, stmt.end, stmt.step]) {
            if (
              bound !== undefined &&
              this.checkAddressStore(typeNameUtil(controlSym.type), bound)
            ) {
              addressBound.add(bound);
            }
          }
        }
        if (
          controlSym?.kind === "variable" ||
          controlSym?.kind === "constant"
        ) {
          const ctrlType = controlSym.type;
          // A REF_TO, or a REFERENCE TO without BY, cannot step (g++ refused
          // the loop); a POINTER TO stepped up to an integer is warned
          const level = controlDeclared?.referenceKind ?? "none";
          const spelled =
            this.nameLocator?.(stmt.controlVariable, stmt.sourceSpan)
              .spelling ?? stmt.controlVariable;
          if (
            ctrlType &&
            (level === "ref_to" ||
              (level === "reference_to" && stmt.step === undefined))
          ) {
            this.addError(
              level === "ref_to"
                ? `FOR control variable '${spelled}' must be an integer type, got REF_TO ${typeNameUtil(ctrlType)}`
                : `FOR control variable '${spelled}' is a REFERENCE TO ${typeNameUtil(ctrlType)}: it steps only with BY`,
              stmt.sourceSpan.startLine,
              stmt.sourceSpan.startCol,
              stmt.sourceSpan.file,
            );
          } else if (
            ctrlType &&
            level === "pointer_to" &&
            this.isIntegerEnd(stmt.end, scope)
          ) {
            this.addWarning(
              `FOR control variable '${spelled}' is a POINTER TO ${typeNameUtil(ctrlType)}, not an integer, and its end value is not an address`,
              stmt.sourceSpan.startLine,
              stmt.sourceSpan.startCol,
              stmt.sourceSpan.file,
            );
          } else if (
            level === "none" &&
            ctrlType &&
            !_isTypeInCategory(ctrlType, "ANY_INT")
          ) {
            this.addError(
              `FOR control variable '${stmt.controlVariable}' must be an integer type, got ${typeNameUtil(ctrlType)}`,
              stmt.sourceSpan.startLine,
              stmt.sourceSpan.startCol,
              stmt.sourceSpan.file,
            );
          }
          // A POINTER TO control variable takes an address (`e : PINT` included).
          if (level === "pointer_to") {
            for (const bound of [stmt.start, stmt.end]) {
              if (
                this.isAddressArgument(bound, scope) ||
                this.isPointerAliasTarget(bound, scope)
              ) {
                addressBound.add(bound);
              }
            }
          }
          // A date, time or string bound has no integer value (Table 72)
          const refusedBound = new Set<Expression>();
          if (
            level === "none" &&
            ctrlType &&
            _isTypeInCategory(ctrlType, "ANY_INT")
          ) {
            for (const [label, bound, boundType] of [
              ["start", stmt.start, startType],
              ["end", stmt.end, endType],
              ["step", stmt.step, stepType],
            ] as const) {
              if (bound === undefined || boundType === undefined) continue;
              const base = this.elementaryAliasBase(boundType);
              if (
                base.typeKind !== "elementary" ||
                !NO_INTEGER_VALUE.has(
                  (base as ElementaryType).name.toUpperCase(),
                )
              ) {
                continue;
              }
              // An LTIME, LTOD or LDT counts as its raw value by default
              const baseName = (base as ElementaryType).name.toUpperCase();
              if (RAW_COUNT_TEMPORAL.has(baseName)) {
                if (!this.strict && !this.inOutErrors) continue;
                refusedBound.add(bound);
                this.addError(
                  `FOR ${label} value of type ${typeNameUtil(boundType)} is no integer for control variable '${spelled}' (${typeNameUtil(ctrlType)}); convert it with ${canonicalElementaryName(baseName)}_TO_LINT`,
                  bound.sourceSpan.startLine,
                  bound.sourceSpan.startCol,
                  bound.sourceSpan.file,
                );
                continue;
              }
              refusedBound.add(bound);
              this.addError(
                `FOR ${label} value of type ${typeNameUtil(boundType)} has no integer value for control variable '${spelled}' (${typeNameUtil(ctrlType)}); FOR takes integer start, end and step values`,
                bound.sourceSpan.startLine,
                bound.sourceSpan.startCol,
                bound.sourceSpan.file,
              );
            }
          }
          // Validate start/end compatibility with control variable
          // Use warnings instead of errors — CODESYS is lenient with FOR bounds
          if (
            ctrlType &&
            startType &&
            !addressBound.has(stmt.start) &&
            !refusedBound.has(stmt.start) &&
            !this.isUntypedNumericLiteral(stmt.start)
          ) {
            if (
              ctrlType.typeKind === "elementary" &&
              startType.typeKind === "elementary" &&
              !_isAssignable(ctrlType, startType)
            ) {
              this.addWarning(
                `FOR start value type ${typeNameUtil(startType)} is not compatible with control variable type ${typeNameUtil(ctrlType)}`,
                stmt.start.sourceSpan.startLine,
                stmt.start.sourceSpan.startCol,
                stmt.start.sourceSpan.file,
              );
            }
          }
          if (
            ctrlType &&
            endType &&
            !addressBound.has(stmt.end) &&
            !refusedBound.has(stmt.end) &&
            !this.isUntypedNumericLiteral(stmt.end)
          ) {
            if (
              ctrlType.typeKind === "elementary" &&
              endType.typeKind === "elementary" &&
              !_isAssignable(ctrlType, endType)
            ) {
              this.addWarning(
                `FOR end value type ${typeNameUtil(endType)} is not compatible with control variable type ${typeNameUtil(ctrlType)}`,
                stmt.end.sourceSpan.startLine,
                stmt.end.sourceSpan.startCol,
                stmt.end.sourceSpan.file,
              );
            }
          }
        }
        this.checkLoopBody(stmt.body, scope);
        this.checkForAlterations(stmt, scope);
        break;
      }

      case "WhileStatement": {
        this.checkStrictTerminator(stmt);
        const condType = this.resolveExprType(stmt.condition, scope);
        this.validateCondition(condType, stmt.condition);
        this.checkLoopBody(stmt.body, scope);
        break;
      }

      case "RepeatStatement": {
        this.checkStrictTerminator(stmt);
        this.checkLoopBody(stmt.body, scope);
        const condType = this.resolveExprType(stmt.condition, scope);
        this.validateCondition(condType, stmt.condition);
        break;
      }

      case "FunctionCallStatement": {
        if (
          stmt.call.kind === "FunctionCallExpression" ||
          stmt.call.kind === "MethodCallExpression"
        ) {
          this.statementCalls.add(stmt.call);
        }
        // resolveExprType already validates function call args
        this.resolveExprType(stmt.call, scope);
        if (this.strict && stmt.call.kind === "FunctionCallExpression") {
          this.checkStrictDiscardedResult(stmt.call, scope);
          this.checkStrictFbParameters(stmt.call, scope);
        }
        if (stmt.call.kind === "FunctionCallExpression") {
          this.checkFbInstanceCallNames(stmt.call, scope);
        }
        break;
      }

      case "ContinueStatement":
        if (this.loopDepth === 0) {
          this.addError(
            "CONTINUE must be inside a FOR, WHILE or REPEAT loop",
            stmt.sourceSpan.startLine,
            stmt.sourceSpan.startCol,
            stmt.sourceSpan.file,
          );
        }
        break;

      case "ReturnStatement":
      case "ExitStatement":
      case "ExternalCodePragma":
        // No expressions to validate
        break;

      case "DeleteStatement": {
        this.resolveExprType(stmt.pointer, scope);
        this.refuseDeleteOperand(stmt.pointer, scope);
        break;
      }

      case "AssertCall": {
        // Assert calls may have conditions
        break;
      }
    }
  }

  // ===========================================================================
  // Validation Helpers
  // ===========================================================================

  /**
   * `__DELETE(p)` frees what `__NEW` returned, a POINTER TO: its operand is a
   * variable declared POINTER TO (aliases expanded, `POINTER TO ARRAY` too),
   * also through a REFERENCE TO. A REF_TO, any other type, a PROPERTY and a
   * computed value are refused; a path whose declaration is not known here is
   * left alone.
   */
  private refuseDeleteOperand(operand: Expression, scope: Scope): void {
    const inner = unparenthesized(operand);
    const refuse = (what: string): void =>
      this.addError(
        `__DELETE takes a POINTER TO variable (what __NEW returns), not ${what}`,
        operand.sourceSpan.startLine,
        operand.sourceSpan.startCol,
        operand.sourceSpan.file,
      );
    if (inner.kind !== "VariableExpression") {
      refuse("a computed value");
      return;
    }
    // A PROPERTY is read through its getter: a value, not the variable
    if (this.namesProperty(inner, scope)) {
      refuse("a PROPERTY");
      return;
    }
    const sym = scope.lookup(inner.name);
    if (sym?.kind !== "variable" && sym?.kind !== "constant") return;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return;
    const type = resolveAccessType(
      this.bitAliasTarget(declared.type),
      inner,
      this.aliasedMemberLookup,
    );
    if (type === undefined) return;
    const levels =
      type.referenceChain ??
      ((type.referenceKind ?? "none") === "none" ? [] : [type.referenceKind]);
    const chain = levels[0] === "reference_to" ? levels.slice(1) : levels;
    if (chain[0] === "pointer_to") return;
    if (type.arrayDimensions !== undefined) {
      refuse("an ARRAY");
      return;
    }
    const shape = referenceShapeOf(type);
    if (shape === undefined) return;
    // A REFERENCE TO an alias of a POINTER TO is that pointer.
    if (chain.length === 0) {
      const target = this.bitAliasTarget({
        name: shape.base,
        referenceKind: "none",
      });
      if (
        (target.referenceChain?.[0] ?? target.referenceKind) === "pointer_to"
      ) {
        return;
      }
    }
    refuse(describeReferenceShape(shape));
  }

  /**
   * Whether a variable path ends at a PROPERTY of an FB of this compile: the
   * enclosing FB's by its bare name or through THIS^/SUPER^, or a member's.
   */
  private namesProperty(expr: VariableExpression, scope: Scope): boolean {
    const steps: AccessStep[] = expr.accessChain ?? [
      ...(expr.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: expr.subscripts }]
        : []),
      ...expr.fieldAccess.map((name) => ({ kind: "field" as const, name })),
      ...(expr.isDereference ? [{ kind: "dereference" as const }] : []),
    ];
    const fbName = this.currentFBName;
    const root = expr.name.toUpperCase();
    const sym = scope.lookup(expr.name);
    if (steps.length === 0) {
      return (
        sym === undefined &&
        fbName !== undefined &&
        this.fbPropertyType(fbName, expr.name) !== undefined
      );
    }
    const last = steps[steps.length - 1]!;
    if (last.kind !== "field") return false;
    let base: AccessType | undefined;
    if (fbName !== undefined && (root === "THIS" || root === "SUPER")) {
      const owner =
        fbName === undefined
          ? undefined
          : root === "THIS"
            ? fbName
            : this.fbExtends(fbName);
      // `THIS^.x` is parsed with its caret folded in (no dereference step)
      if (owner !== undefined) {
        base = {
          name: owner,
          referenceKind:
            steps[0]?.kind === "dereference" ? "pointer_to" : "none",
        };
      }
    } else if (sym?.kind === "variable" || sym?.kind === "constant") {
      const declared = sym.declaration as VarDeclaration | undefined;
      if (declared) base = this.bitAliasTarget(declared.type);
    }
    if (base === undefined) return false;
    const owner = resolveAccessType(
      base,
      { ...expr, accessChain: steps.slice(0, -1) },
      this.aliasedMemberLookup,
    );
    if (
      owner === undefined ||
      owner.arrayDimensions !== undefined ||
      (owner.referenceKind ?? "none") !== "none"
    ) {
      return false;
    }
    return (
      this.lookupMember(owner.name, last.name) === undefined &&
      this.fbPropertyType(owner.name, last.name) !== undefined
    );
  }

  /** Integer powers reportZeroToNegativePower has seen (a value is marked by two routes). */
  private zeroPowersChecked = new WeakSet<BinaryExpression>();

  /**
   * An integer `**` of constants 0 and a negative exponent (`0 ** -1`) is a
   * division by zero, a fault at run time: a warning by default, an error
   * under iec-3 and --strict.
   */
  private reportZeroToNegativePower(power: BinaryExpression): void {
    if (this.zeroPowersChecked.has(power)) return;
    this.zeroPowersChecked.add(power);
    const valueOf = (e: Expression): bigint | undefined => {
      const v = this.constantIntegerValue(e);
      if (v !== undefined) return v;
      const bare = unparenthesized(e);
      const scope = this.lastResolvedScope;
      return bare.kind === "VariableExpression" && scope !== undefined
        ? this.foldIntegerConstant(bare, scope, 0)
        : undefined;
    };
    const exponent = valueOf(power.right);
    if (
      exponent === undefined ||
      exponent >= 0n ||
      valueOf(power.left) !== 0n
    ) {
      return;
    }
    const message = `0 ** ${String(exponent)} divides by zero (an integer power of 0 to a negative exponent): it faults at run time`;
    const { startLine, startCol, file } = power.sourceSpan;
    if (this.strict || this.inOutErrors) {
      this.addError(message, startLine, startCol, file);
    } else {
      this.addWarning(message, startLine, startCol, file);
    }
  }

  /**
   * Marks each integer `**` whose result is stored in the integer or bit-string
   * `target` (through parentheses, unary +/- and integer arithmetic) with an
   * integer exponent: it is an exact integer power,
   * computed in the wider of `target` and its own type (narrower than 32 bits
   * in DINT), so it wraps only at the target's width.
   */
  private markIntegerPowers(
    value: Expression,
    target: string,
    /** Leave a power already marked (by a wider target) as it is. */
    keep = false,
  ): void {
    switch (value.kind) {
      case "ParenthesizedExpression":
        this.markIntegerPowers(value.expression, target, keep);
        return;
      case "UnaryExpression":
        if (value.operator !== "NOT") {
          this.markIntegerPowers(value.operand, target, keep);
        }
        return;
      case "BinaryExpression": {
        const integer = (e: Expression): boolean =>
          e.resolvedType !== undefined && this.isIntegerType(e.resolvedType);
        if (!integer(value)) return;
        if (value.operator === "**") {
          // A negative exponent too: the exact integer result is 0, 1 or -1.
          if (
            integer(value.left) &&
            integer(value.right) &&
            !(keep && value.integerPower !== undefined)
          ) {
            value.integerPower = this.powerComputeType(
              target,
              this.aliasBase(
                (value.resolvedType as ElementaryType).name,
              ).toUpperCase(),
            );
            this.reportZeroToNegativePower(value);
            this.markIntegerPowers(value.left, target, keep);
          }
          return;
        }
        if (["+", "-", "*", "/", "MOD"].includes(value.operator)) {
          this.markIntegerPowers(value.left, target, keep);
          this.markIntegerPowers(value.right, target, keep);
        }
        return;
      }
      default:
        return;
    }
  }

  /** `type` is BYTE, WORD, DWORD or LWORD (an alias of one too): an integer `**` stored there is exact too. */
  private isBitStringTarget(type: IECType): boolean {
    if (type.typeKind !== "elementary") return false;
    const name = this.aliasBase((type as ElementaryType).name).toUpperCase();
    return ["BYTE", "WORD", "DWORD", "LWORD"].includes(name);
  }

  /** `type` is REAL or LREAL (an alias of one too). */
  private isRealTarget(type: IECType | undefined): boolean {
    if (type?.typeKind !== "elementary") return false;
    const name = this.aliasBase((type as ElementaryType).name).toUpperCase();
    return name === "REAL" || name === "LREAL";
  }

  /**
   * Marks each integer `**` whose result is stored in a REAL or LREAL
   * (through parentheses, unary +/- and + - * /) as a real power: computed
   * with `pow` and not folded as an integer (`2 ** 40 / 3` divides as reals).
   */
  private markRealPowers(value: Expression): void {
    switch (value.kind) {
      case "ParenthesizedExpression":
        this.markRealPowers(value.expression);
        return;
      case "UnaryExpression":
        if (value.operator !== "NOT") this.markRealPowers(value.operand);
        return;
      case "BinaryExpression":
        if (value.operator === "**") {
          // Untyped operands where nothing typed it (a STRUCT field default)
          if (
            (value.resolvedType !== undefined &&
              this.isIntegerType(value.resolvedType)) ||
            (this.untypedConstantKind(value.left) === "INT" &&
              this.untypedConstantKind(value.right) === "INT")
          ) {
            value.realPower = true;
          }
          return;
        }
        if (["+", "-", "*", "/"].includes(value.operator)) {
          this.markRealPowers(value.left);
          this.markRealPowers(value.right);
        }
        return;
      case "FunctionCallExpression":
        for (const a of this.realPowerOperands(value) ?? []) {
          this.markRealPowers(a);
        }
        return;
      default:
        return;
    }
  }

  /**
   * The values a standard generic function returns one of or computes from
   * (MAX, MIN, LIMIT, SEL and MUX past the selector, ABS, ADD, SUB, MUL,
   * DIV, MOVE): they take the result's type. Undefined for any other call.
   */
  private realPowerOperands(
    call: FunctionCallExpression,
  ): Expression[] | undefined {
    if (
      call.instance !== undefined ||
      this.findUserFunction(call.functionName)
    ) {
      return undefined;
    }
    const name = call.functionName.toUpperCase();
    const skip =
      name === "SEL" || name === "MUX"
        ? 1
        : [
              "MAX",
              "MIN",
              "LIMIT",
              "ABS",
              "ADD",
              "SUB",
              "MUL",
              "DIV",
              "MOVE",
            ].includes(name)
          ? 0
          : undefined;
    if (skip === undefined) return undefined;
    return stripEnEno(call.arguments)
      .filter((a) => !a.isOutput)
      .slice(skip)
      .map((a) => a.value);
  }

  /** The wider of the integer types `target` and `own` (`target` on a tie); DINT when both are narrower. */
  private powerComputeType(target: string, own: string): string {
    const bits = (n: string): number => ELEMENTARY_TYPES[n]?.sizeBits ?? 32;
    const wider = bits(own) > bits(target) ? own : target;
    return bits(wider) < 32 ? "DINT" : wider;
  }

  /**
   * IEC 61131-3 7.3.3.4.2: the repeated statements of a FOR loop do not alter
   * its control variable, or a variable its final value or increment reads
   * (not as the argument of UPPER_BOUND, LOWER_BOUND or SIZEOF). Only a
   * provable store by name in the body counts: an assignment, a nested FOR,
   * an output captured into it, or a VAR_IN_OUT bound to it whose callee
   * assigns that parameter. A warning, an error under iec-3 and --strict;
   * under iec-3 it replaces the Ed. 3 warning at the same place.
   */
  private checkForAlterations(stmt: ForStatement, scope: Scope): void {
    const bare = (e: Expression): string | undefined =>
      e.kind === "VariableExpression" &&
      e.subscripts.length === 0 &&
      e.fieldAccess.length === 0 &&
      !e.isDereference &&
      (e.accessChain?.length ?? 0) === 0
        ? e.name.toUpperCase()
        : undefined;
    const control = stmt.controlVariable.toUpperCase();
    const boundReads = new Set<string>();
    for (const bound of [stmt.end, stmt.step]) {
      if (bound === undefined) continue;
      walkAST(bound, (node) => {
        if (node.kind === "FunctionCallExpression") {
          const upper = (
            node as FunctionCallExpression
          ).functionName.toUpperCase();
          if (
            MEASURING_FUNCTIONS.has(upper) &&
            this.findUserFunction(upper) === undefined
          ) {
            return false;
          }
        }
        const name = bare(node as Expression);
        if (name !== undefined) boundReads.add(name);
        return undefined;
      });
    }
    boundReads.delete(control);
    const reported = new Set<string>();
    const report = (name: string, node: { sourceSpan: SourceSpan }): void => {
      const site = `${node.sourceSpan.startLine}:${node.sourceSpan.startCol}`;
      if (reported.has(site)) return;
      reported.add(site);
      const message =
        name === control
          ? `The FOR loop alters its control variable '${stmt.controlVariable}' (IEC 61131-3 7.3.3.4.2)`
          : `The FOR loop alters '${name}', which its final value or increment reads (IEC 61131-3 7.3.3.4.2)`;
      const span = node.sourceSpan;
      if (this.strict || this.inOutErrors) {
        this.addError(message, span.startLine, span.startCol, span.file);
        if (name === control) {
          this.forAlterationSites.add(
            `${span.file ?? ""}:${span.startLine}:${span.startCol}`,
          );
        }
      } else {
        this.addWarning(
          `${message}; the loop runs as written`,
          span.startLine,
          span.startCol,
          span.file,
        );
      }
    };
    const watched = (name: string | undefined): name is string =>
      name !== undefined && (name === control || boundReads.has(name));
    for (const root of stmt.body) {
      walkAST(root, (node) => {
        if (node.kind === "AssignmentStatement") {
          const target = (node as AssignmentStatement).target;
          const name = bare(target);
          if (watched(name)) report(name, target);
        } else if (node.kind === "ForStatement") {
          const inner = node as ForStatement;
          const name = inner.controlVariable.toUpperCase();
          if (watched(name)) report(name, inner);
        } else if (
          node.kind === "FunctionCallExpression" ||
          node.kind === "MethodCallExpression"
        ) {
          const call = node as FunctionCallExpression | MethodCallExpression;
          const callee = this.forCalleeOf(call, scope);
          const params = callee ? callInputsOfBlocks(callee.varBlocks) : [];
          stripEnEno(call.arguments).forEach((arg, i) => {
            const name = bare(arg.value);
            if (!watched(name)) return;
            if (arg.isOutput) {
              report(name, arg.value);
              return;
            }
            if (callee === undefined) return;
            const param =
              arg.name === undefined
                ? params.find((p) => p.position === i)
                : params.find(
                    (p) => p.name.toUpperCase() === arg.name!.toUpperCase(),
                  );
            if (param?.inOut === true && assignsName(callee.body, param.name)) {
              report(name, arg.value);
            }
          });
        }
      });
    }
  }

  /** Control-variable alterations reported as errors (iec-3 drops its Ed. 3 warning there). */
  readonly forAlterationSites = new Set<string>();

  /** The declaration a call in a FOR body runs, when this compile has it. */
  private forCalleeOf(
    call: FunctionCallExpression | MethodCallExpression,
    scope: Scope,
  ):
    | { varBlocks: readonly VarBlock[]; body: readonly Statement[] }
    | undefined {
    if (!this.ast) return undefined;
    const fbNamed = (
      name: string | undefined,
    ): FunctionBlockDeclaration | undefined =>
      name === undefined
        ? undefined
        : this.ast!.functionBlocks.find(
            (f) => f.name.toUpperCase() === name.toUpperCase(),
          );
    const methodOf = (
      fbName: string | undefined,
      method: string,
    ): MethodDeclaration | undefined =>
      fbNamed(fbName)?.methods.find(
        (m) => m.name.toUpperCase() === method.toUpperCase(),
      );
    const typeOfVar = (name: string): string | undefined => {
      const sym = scope.lookup(name);
      const t =
        sym?.kind === "variable"
          ? (sym.declaration as VarDeclaration | undefined)?.type
          : undefined;
      return t !== undefined &&
        (t.referenceKind ?? "none") === "none" &&
        t.arrayDimensions === undefined
        ? t.name
        : undefined;
    };
    if (call.kind === "MethodCallExpression") {
      const o = call.object;
      if (o.kind !== "VariableExpression" || bareName(o) === undefined) {
        return undefined;
      }
      const upper = o.name.toUpperCase();
      const owner = upper === "THIS" ? this.currentFBName : typeOfVar(o.name);
      return methodOf(owner, call.methodName);
    }
    if (call.instance !== undefined) return undefined;
    const name = call.functionName;
    if (name.includes(".")) {
      const [head, method] = name.split(".");
      if (head === undefined || method === undefined) return undefined;
      const owner =
        head.toUpperCase() === "THIS" ? this.currentFBName : typeOfVar(head);
      return methodOf(owner, method);
    }
    const instanceType = typeOfVar(name);
    if (instanceType !== undefined) {
      const fb = fbNamed(instanceType);
      return fb === undefined
        ? undefined
        : { varBlocks: fb.varBlocks, body: fb.body };
    }
    return this.ownMethod(name) ?? this.findUserFunction(name);
  }

  /** The scope of the POU whose initial values are being checked. */
  private initializerScope: Scope | undefined;

  /** The inputs SEL or MUX `value` may return as is, through nested SEL and MUX calls too. */
  private selectedInputs(value: Expression, depth = 0): Expression[] {
    const selection = unparenthesized(value);
    if (
      depth > 32 ||
      selection.kind !== "FunctionCallExpression" ||
      !["SEL", "MUX"].includes(selection.functionName.toUpperCase())
    ) {
      return [];
    }
    return (this.realPowerOperands(selection) ?? []).flatMap((input) => {
      const inner = this.selectedInputs(input, depth + 1);
      return inner.length > 0 ? inner : [input];
    });
  }

  /**
   * `SEL(g, ADR(x), ADR(y))`, `MUX(k, ADR(x), n, ...)`: a standard SEL/MUX
   * with an ADR among the inputs it may return and no pointer, REF_TO or REF
   * input. The ADRs' operands (`ADR(x) + n` too) and the other inputs.
   */
  private addressSelectionInputs(
    value: Expression,
    scope: Scope,
  ): { addresses: Expression[]; others: Expression[] } | undefined {
    const inner = unparenthesized(value);
    if (
      inner.kind !== "FunctionCallExpression" ||
      inner.instance !== undefined ||
      !["SEL", "MUX"].includes(inner.functionName.toUpperCase()) ||
      !this.isStandardFunctionName(inner.functionName.toUpperCase()) ||
      this.refusedSelections.has(inner) ||
      this.selectionResultAccessType(inner, scope) !== undefined
    ) {
      return undefined;
    }
    const user = (n: string): boolean => this.findUserFunction(n) !== undefined;
    const addresses: Expression[] = [];
    const others: Expression[] = [];
    for (const input of this.selectedInputs(inner)) {
      const source = addressSource(input, user, this.isPointerRead);
      if (source === undefined) {
        others.push(input);
      } else if (source.op === "ADR" && source.operand !== undefined) {
        addresses.push(source.operand);
      } else {
        return undefined;
      }
    }
    return addresses.length > 0 ? { addresses, others } : undefined;
  }

  /** Stored values (statements, initial values) an LTIME into TIME converts in. */
  private ltimeStores = new WeakSet<Expression>();
  /** FB outputs captured with `=>`, which codegen converts from LTIME into TIME. */
  private ltimeCaptures = new WeakSet<Expression>();

  /** See {@link libraryFbInitPlan}. */
  private fbInitPlanWithLibraries: FbInitPlan | undefined;

  /** The FB_init plan of the unit that follows the libraries' blocks and TYPEs too. */
  private libraryFbInitPlan(): FbInitPlan {
    let plan = this.fbInitPlanWithLibraries;
    if (plan === undefined || plan.ast !== this.ast) {
      plan = new FbInitPlan(
        this.ast!,
        symbolTableFbInitLookup(this.symbolTables),
      );
      this.fbInitPlanWithLibraries = plan;
    }
    return plan;
  }

  /**
   * A REF_TO target takes `REF(...)`, another reference or 0, never a value:
   * a STRUCT, FB, UNION, ARRAY or STRING stored into it fails g++. Integers and
   * addresses keep their own checks. True when reported; "alias" for a store
   * of the same reference shape where either side is a TYPE alias of it.
   */
  private refuseValueIntoReference(
    target: Expression,
    value: Expression,
    valueType: IECType | undefined,
  ): boolean | "alias" {
    const scope = this.lastResolvedScope;
    if (scope === undefined) return false;
    // `r2 := r + 0`: the arithmetic's own error is the only one
    if (this.holdsRefusedReferenceArithmetic(value)) return true;
    const declared = this.declaredReferenceShape(
      unparenthesized(target),
      scope,
    );
    const shape =
      declared === undefined
        ? undefined
        : declared.chain.length === 0
          ? this.aliasExpandedShape(declared)
          : declared;
    if (shape?.chain[0] !== "ref_to") {
      return false;
    }
    const valueExpr = unparenthesized(value);
    const synthetic = this.syntheticOutputs.has(value);
    if (
      valueExpr.kind === "RefExpression" ||
      valueExpr.kind === "NewExpression"
    ) {
      return false;
    }
    if (valueExpr.kind === "FunctionCallExpression") {
      const fn = valueExpr.functionName.toUpperCase();
      // A user FUNCTION ADR/REF of the name returns a value, not an address
      if (
        !this.findUserFunction(fn) &&
        (fn === "ADR" || fn === "REF" || fn === "DREF" || fn === "__NEW")
      ) {
        return false;
      }
    }
    // A declared reference (or an alias of one) of the same shape is what a
    // REF_TO takes; another reference shape is a cross-type store
    const valueShape = synthetic
      ? undefined
      : this.declaredReferenceShape(valueExpr, scope);
    if (valueShape !== undefined) {
      const expanded = this.aliasExpandedShape(valueShape);
      if (expanded.chain.length > 0) {
        if (this.sameReferenceShape(shape, expanded)) {
          // `RFD` vs `REF_TO FDer` resolve to different names but one C++ type
          return declared!.chain.length === 0 || valueShape.chain.length === 0
            ? "alias"
            : false;
        }
        this.addError(
          `Cannot assign ${describeReferenceShape(expanded)} to ${describeReferenceShape(shape)}: a REF_TO can only hold a reference to its declared type${this.selfPointerHint(valueExpr, "REF(THIS^)")}`,
          value.sourceSpan.startLine,
          value.sourceSpan.startCol,
          value.sourceSpan.file,
        );
        return true;
      }
    }
    const userFunction = (name: string): boolean =>
      this.findUserFunction(name) !== undefined;
    const trueAddress =
      !synthetic &&
      valueExpr.kind !== "UnaryExpression" &&
      !this.isAddressDifference(valueExpr) &&
      !addressMisuse(valueExpr, userFunction, this.isPointerRead) &&
      this.isAddressArgument(valueExpr, scope);
    if (
      (valueExpr.kind === "LiteralExpression" &&
        valueExpr.literalType === "NULL") ||
      isUntypedZero(value) ||
      this.foldIntegerConstant(value, scope, 0) === 0n ||
      trueAddress
    ) {
      return false;
    }
    // An integer output captured into a REF_TO is a value, not an address
    const integer = synthetic
      ? valueType?.typeKind === "elementary" &&
        (INTEGER_STORAGE[
          canonicalElementaryName(this.aliasBase(typeNameUtil(valueType)))
        ] !== undefined ||
          XWORD_NAMES.includes(this.aliasBase(typeNameUtil(valueType))))
      : this.integerValueBase(valueExpr, scope) !== undefined;
    if (integer) {
      this.addError(
        "An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return true;
    }
    const what =
      valueType === undefined
        ? "a value"
        : valueType.typeKind === "array"
          ? "an ARRAY"
          : this.aliasBase(typeNameUtil(valueType));
    this.addError(
      `Cannot assign ${what} to ${describeReferenceShape(shape)}: a REF_TO takes REF(...), another reference or 0`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  /**
   * `t(rt := f)`, `F(rs := s)`, `fb.M(f)`: a value (an FB instance, STRUCT,
   * ARRAY, STRING, REAL, ...) bound to a REF_TO input, refused as the
   * assignment `rt := f` is (C++ has no conversion; an FB input stores its
   * bits as an address). Integers have their own check. True when refused.
   */
  private refuseValueIntoRefToArgument(
    input: CallInput,
    value: Expression,
    scope: Scope,
  ): boolean {
    const what = this.plainValueText(unparenthesized(value), scope);
    if (what === undefined) return false;
    const shape = referenceShapeOf(input.type);
    if (shape === undefined) return false;
    this.addError(
      `Cannot pass ${what} to the ${describeReferenceShape(shape)} input '${input.name}': a REF_TO takes REF(...), another reference or 0`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  /**
   * The type of `expr` when it is known to be a value and no reference or
   * integer: a non-integer literal, or a variable, member, element or
   * dereference declared (through aliases) as an FB, STRUCT, UNION, ARRAY,
   * enumeration or non-integer elementary type. Undefined otherwise.
   */
  private plainValueText(expr: Expression, scope: Scope): string | undefined {
    if (expr.kind === "LiteralExpression") {
      return expr.literalType === "INT" || expr.literalType === "NULL"
        ? undefined
        : expr.literalType;
    }
    if (expr.kind !== "VariableExpression") return undefined;
    const type = this.plainValueType(expr, scope);
    if (type === undefined || (type.referenceKind ?? "none") !== "none") {
      return undefined;
    }
    if (type.arrayDimensions !== undefined) return "an ARRAY";
    const shape = referenceShapeOf(type);
    if (
      shape === undefined ||
      this.aliasExpandedShape(shape).chain.length > 0
    ) {
      return undefined;
    }
    const name = this.aliasBase(type.name);
    const base = canonicalElementaryName(name);
    if (INTEGER_STORAGE[base] !== undefined || XWORD_NAMES.includes(base)) {
      return undefined;
    }
    return this.isExactlyKnownType(name) ||
      this.compositeTypeKind(name) !== undefined ||
      this.isUnionType(name)
      ? name
      : undefined;
  }

  /**
   * The declared type of a variable, member, element or dereference, or of
   * the own instance inside a FUNCTION_BLOCK: `THIS^`, `THIS.x`, and bare
   * THIS where it is the instance (no pointer_to; else a pointer, checked as
   * one). Undefined for a result variable or what does not resolve.
   */
  private plainValueType(
    expr: VariableExpression,
    scope: Scope,
  ): AccessType | undefined {
    if (expr.name.toUpperCase() === "THIS") {
      const fb = this.currentFBName;
      if (fb === undefined) return undefined;
      const self: AccessType = { name: fb, referenceKind: "none" };
      if (
        expr.fieldAccess.length === 0 &&
        (expr.accessChain ?? []).length === 0
      ) {
        if (expr.subscripts.length > 0) return undefined;
        return expr.isDereference || !this.features.has("pointer_to")
          ? self
          : undefined;
      }
      return resolveAccessType(self, expr, this.accessLookup);
    }
    if (!this.hasMemberAccess(expr) && this.resultVariableType(expr.name)) {
      return undefined;
    }
    const sym = scope.lookup(expr.name);
    if (sym?.kind !== "variable" && sym?.kind !== "constant") return undefined;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return undefined;
    return this.hasMemberAccess(expr)
      ? resolveAccessType(declared.type, expr, this.accessLookup)
      : declared.type;
  }

  /**
   * `pi := pp^` with `pp : POINTER TO POINTER TO DINT`: the dereferenced
   * POINTER TO stored into a POINTER TO is typed by its elementary pointee,
   * as `pi := pd` is (a POINTER TO variable is typed so). Undefined otherwise.
   */
  private dereferencedPointerPointee(
    target: Expression,
    value: Expression,
  ): IECType | undefined {
    const scope = this.lastResolvedScope;
    const inner = unparenthesized(value);
    if (
      scope === undefined ||
      inner.kind !== "VariableExpression" ||
      !(
        inner.isDereference ||
        (inner.accessChain?.some((s) => s.kind === "dereference") ?? false)
      )
    ) {
      return undefined;
    }
    const isPointer = (shape: ReferenceShape | undefined): boolean =>
      shape !== undefined &&
      shape.chain.length === 1 &&
      shape.chain[0] === "pointer_to";
    const targetShape = this.declaredReferenceShape(
      unparenthesized(target),
      scope,
    );
    const shape = this.declaredReferenceShape(inner, scope);
    if (!isPointer(targetShape) || !isPointer(shape)) return undefined;
    const base = canonicalElementaryName(
      this.subrangeBase(this.aliasBase(shape!.base)),
    ).toUpperCase();
    // A STRING pointee's length is not compared here
    if (ELEMENTARY_TYPES[base] === undefined || isStringBase(base)) {
      return undefined;
    }
    return ELEMENTARY_TYPES[base];
  }

  private validateAssignment(
    targetType: IECType | undefined,
    valueType: IECType | undefined,
    target: Expression,
    value: Expression,
    argument?: ArgumentAssignment,
  ): void {
    if (this.refuseValueIntoReference(target, value, valueType) !== false) {
      return;
    }
    if (this.adaptCharLiteral(value, this.charTypeOf(targetType))) {
      valueType = value.resolvedType;
    }
    // `w := NOT 16#00F0`: NOT of an untyped constant takes the target's type
    if (this.typeNotFromExpected(value, targetType)) {
      valueType = value.resolvedType;
    }
    this.warnConstantOverflow(targetType, value);
    // SEL or MUX returns one of its inputs as is: a constant input stored here wraps as itself
    for (const input of this.selectedInputs(value)) {
      this.warnConstantOverflow(targetType, input);
      this.refuseNegativeIntoUnsigned(targetType, input);
    }
    if (
      targetType !== undefined &&
      (this.isIntegerType(targetType) || this.isBitStringTarget(targetType))
    ) {
      this.markIntegerPowers(
        value,
        this.aliasBase((targetType as ElementaryType).name).toUpperCase(),
      );
    }
    if (this.isRealTarget(targetType)) this.markRealPowers(value);
    const targetInterface = this.interfaceTypeOf(targetType);
    if (targetInterface !== undefined) {
      this.checkInterfaceValue(targetInterface, valueType, value);
      return;
    }
    if (
      targetType !== undefined &&
      valueType !== undefined &&
      isGenericGroupType(valueType)
    ) {
      const selected = this.selectedStringKind(value);
      const target = this.elementaryAliasBase(targetType);
      if (
        selected !== undefined &&
        target.typeKind === "elementary" &&
        ELEMENTARY_TYPES[(target as ElementaryType).name.toUpperCase()] !==
          undefined &&
        this.stringKindOf(target) === undefined &&
        this.charTypeOf(target) === undefined
      ) {
        this.addError(
          `Cannot assign ${selected} to ${typeNameUtil(targetType)}`,
          value.sourceSpan.startLine,
          value.sourceSpan.startCol,
          value.sourceSpan.file,
        );
        return;
      }
    }
    if (targetType !== undefined && valueType === undefined) {
      valueType = this.dereferencedPointerPointee(target, value);
      // --strict judges it by that pointee too
      if (valueType !== undefined)
        this.dereferencedStores.set(value, valueType);
    }
    if (!targetType || !valueType) return;
    // A target of an alias of an elementary type (`TYPE TB : BOOL`) is checked
    // as its base; an alias-typed value is not (alias arithmetic keeps the alias).
    targetType = this.elementaryAliasBase(targetType);
    // A subrange takes values of its base: a duration, date or string into
    // one is checked as into that base (C++ has no conversion)
    if (
      targetType.typeKind === "elementary" &&
      ELEMENTARY_TYPES[(targetType as ElementaryType).name.toUpperCase()] ===
        undefined &&
      valueType.typeKind === "elementary" &&
      (_isTypeInCategory(valueType, "ANY_DATE") ||
        _isTypeInCategory(valueType, "ANY_STRING"))
    ) {
      const base =
        ELEMENTARY_TYPES[
          this.ordinalBase((targetType as ElementaryType).name).toUpperCase()
        ];
      if (base !== undefined && _isTypeInCategory(base, "ANY_INT")) {
        targetType = base;
      }
    }
    // A subrange into a duration, date or string is checked as its base
    if (
      valueType.typeKind === "elementary" &&
      ELEMENTARY_TYPES[(valueType as ElementaryType).name.toUpperCase()] ===
        undefined &&
      targetType.typeKind === "elementary" &&
      (_isTypeInCategory(targetType, "ANY_DATE") ||
        _isTypeInCategory(targetType, "ANY_STRING"))
    ) {
      const base =
        ELEMENTARY_TYPES[
          this.subrangeBase(
            this.aliasBase((valueType as ElementaryType).name),
          ).toUpperCase()
        ];
      if (base !== undefined && _isTypeInCategory(base, "ANY_INT")) {
        valueType = base;
      }
    }

    const related = this.structRelation(
      typeNameUtil(targetType),
      typeNameUtil(valueType),
    );
    if (related !== undefined) {
      this.addError(
        `Cannot assign ${typeNameUtil(valueType)} to ${typeNameUtil(targetType)}: ${related}`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return;
    }

    if (this.isSameStructuredType(targetType, valueType)) return;

    if (this.strict && this.checkStrictConversion(targetType, value)) return;

    // Integer/real/bool literals without explicit type prefix are polymorphic:
    // they can be assigned to any compatible numeric or bit type.
    if (this.isUntypedNumericLiteral(value)) {
      if (targetType.typeKind === "elementary") {
        // INT/REAL literals → any numeric or bit type
        if (
          _isTypeInCategory(targetType, "ANY_NUM") ||
          _isTypeInCategory(targetType, "ANY_BIT")
        ) {
          return;
        }
      }
    }

    // Check assignment compatibility
    if (!_isAssignable(targetType, valueType)) {
      // A function's name other than the result being assigned here; a
      // variable named like a standard function (`lt`) is checked
      if (
        target.kind === "VariableExpression" &&
        this.resultTargetType(target) === undefined &&
        this.lastResolvedScope?.lookup(target.name)?.kind !== "variable"
      ) {
        const funcSym = this.symbolTables.lookupFunction(target.name);
        if (funcSym) return;
      }

      // Allow reference/pointer assignments to non-reference types (CODESYS pattern)
      if (
        valueType.typeKind === "reference" ||
        targetType.typeKind === "reference"
      ) {
        return;
      }

      // A REF_TO a base FB takes a REF_TO a derived FB (TwinCAT)
      if (argument === undefined && this.derivedReferenceStore(target, value)) {
        return;
      }

      // For elementary types, check if this is narrowing (warning) vs truly incompatible (error)
      if (
        targetType.typeKind === "elementary" &&
        valueType.typeKind === "elementary"
      ) {
        const tDisplay = (targetType as ElementaryType).name;
        const vDisplay = (valueType as ElementaryType).name;
        // An alias of an elementary type is checked as its base (`TYPE MyA : STRING(10)`)
        const tName = this.elementaryAliasName(tDisplay);
        const vName = this.elementaryAliasName(vDisplay);

        // If either side is a FB or struct type, it's definitely incompatible
        // with a scalar type — fall through to the error report.
        // Otherwise, skip validation for user-defined types we can't
        // fully resolve.
        const tIsFbOrStruct = this.isKnownCompositeType(tDisplay);
        const vIsFbOrStruct = this.isKnownCompositeType(vDisplay);
        if (!tIsFbOrStruct && !vIsFbOrStruct) {
          if (
            !ELEMENTARY_TYPES[tName] ||
            !ELEMENTARY_TYPES[vName] ||
            this.isUserTypeOfEd3Name(tDisplay) ||
            this.isUserTypeOfEd3Name(vDisplay)
          ) {
            return;
          }
          if (
            (tName !== tDisplay.toUpperCase() ||
              vName !== vDisplay.toUpperCase()) &&
            _isAssignable(ELEMENTARY_TYPES[tName], ELEMENTARY_TYPES[vName])
          ) {
            return;
          }
        }

        // Narrowing conversions are warnings, not errors
        if (isNarrowingConversion(tName, vName)) {
          if (argument?.narrowingWarning(tName) === false) return;
          if (this.valueFitsNarrowTarget(value, tName)) return;
          // The wrap warning already names it (`ui : UINT := -1`)
          if (this.wrapWarned.has(value)) return;
          this.addWarning(
            `Implicit narrowing conversion from ${vName} to ${tName}`,
            value.sourceSpan.startLine,
            value.sourceSpan.startCol,
            value.sourceSpan.file,
          );
          return;
        }
      }

      // `1 + 1`, `4294967295 + 1` into a UDINT: a non-negative untyped integer constant expression adapts as a literal does
      const shift = this.untypedConstantShift(value);
      const constant =
        untypedIntegerConstant(value) ??
        (shift !== undefined ? { value: shift, pastDint: false } : undefined);
      // `-1` into a UDINT or ULINT wraps (the warning says so); refused under iec-3 and --strict
      if (
        constant !== undefined &&
        constant.value < 0n &&
        this.wrapWarned.has(value) &&
        !this.strict &&
        !this.inOutErrors
      ) {
        return;
      }
      if (
        constant !== undefined &&
        constant.value >= 0n &&
        targetType.typeKind === "elementary" &&
        this.aliasBase((targetType as ElementaryType).name) !== "BOOL" &&
        (_isTypeInCategory(targetType, "ANY_NUM") ||
          _isTypeInCategory(targetType, "ANY_BIT"))
      ) {
        return;
      }

      const tName = typeNameUtil(targetType);
      const vName = typeNameUtil(valueType);
      // An LTIME stored in a TIME is converted (LTIME_TO_TIME): a warning by
      // default, an error under iec-3 and --strict
      if (
        argument === undefined &&
        (this.ltimeStores.has(value) || this.ltimeCaptures.has(value)) &&
        targetType.typeKind === "elementary" &&
        valueType.typeKind === "elementary" &&
        this.elementaryAliasName(tName) === "TIME" &&
        this.elementaryAliasName(vName) === "LTIME"
      ) {
        const message = `Cannot assign LTIME to ${tName} without a conversion; use LTIME_TO_TIME`;
        const span = value.sourceSpan;
        if (this.strict || this.inOutErrors) {
          this.addError(message, span.startLine, span.startCol, span.file);
        } else {
          this.addWarning(message, span.startLine, span.startCol, span.file);
          if (this.ltimeStores.has(value)) this.convertLtimeInPlace(value);
        }
        return;
      }
      if (argument?.warnOnly(tName, vName) === true) {
        this.addWarning(
          `Cannot pass ${vName} to an input of type ${tName} without a conversion; use ${vName}_TO_${tName}`,
          value.sourceSpan.startLine,
          value.sourceSpan.startCol,
          value.sourceSpan.file,
        );
        return;
      }
      this.addError(
        `Cannot assign ${vName} to ${tName}`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return;
    }
  }

  /**
   * A value the narrowing warning into integer type `target` leaves alone: a
   * constant (`-1`, a named constant) whose value fits it, or arithmetic of a
   * value no wider than it with an untyped constant that fits it (`s + 1` is
   * a SINT, the literal taking its operand's type).
   */
  private valueFitsNarrowTarget(value: Expression, target: string): boolean {
    let masked = value;
    while (masked.kind === "ParenthesizedExpression")
      masked = masked.expression;
    if (this.maskedByBitString(masked, target)) return true;
    const range = integerTypeRange(target);
    if (range === undefined) return false;
    const scope = this.lastResolvedScope;
    // A typed literal (`DINT#5`) keeps its type; an untyped constant or a
    // named constant is judged by its value.
    let bare = value;
    while (bare.kind === "ParenthesizedExpression") bare = bare.expression;
    const v =
      this.untypedConstantKind(value) === "INT"
        ? this.constantIntegerValue(value)
        : bare.kind === "VariableExpression" && scope !== undefined
          ? this.foldIntegerConstant(bare, scope, 0)
          : undefined;
    if (v !== undefined) return v >= range.min && v <= range.max;
    const adapted = this.adaptedIntegerType(value, range);
    return adapted !== undefined && !isNarrowingConversion(target, adapted);
  }

  /**
   * AND (operator or function) with a bit-string operand no wider than the
   * unsigned or bit-string `target`: its bits are within that operand's, so
   * it fits (`i AND BYTE#16#FF` into a BYTE).
   */
  private maskedByBitString(value: Expression, target: string): boolean {
    const t = target.toUpperCase();
    const targetBits = ELEMENTARY_TYPES[t]?.sizeBits;
    if (
      targetBits === undefined ||
      !(
        STRICT_BIT_STRINGS.has(t) ||
        ["USINT", "UINT", "UDINT", "ULINT"].includes(t)
      )
    ) {
      return false;
    }
    const operands =
      value.kind === "BinaryExpression" && value.operator === "AND"
        ? [value.left, value.right]
        : value.kind === "FunctionCallExpression" &&
            value.functionName.toUpperCase() === "AND"
          ? stripEnEno(value.arguments).map((a) => a.value)
          : [];
    return operands.some((o) => {
      const ot = o.resolvedType;
      if (ot?.typeKind !== "elementary") return false;
      const name = this.aliasBase((ot as ElementaryType).name).toUpperCase();
      return (
        STRICT_BIT_STRINGS.has(name) &&
        (ELEMENTARY_TYPES[name]?.sizeBits ?? 64) <= targetBits
      );
    });
  }

  /**
   * The integer type of `e` when an untyped constant in it takes the type of
   * the other operand: `s + 1` with a SINT `s` is a SINT. Undefined when no
   * constant adapts or one does not fit `range`.
   */
  private adaptedIntegerType(
    e: Expression,
    range: { min: bigint; max: bigint },
    depth = 0,
  ): string | undefined {
    if (depth > 16) return undefined;
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    if (
      e.kind !== "BinaryExpression" ||
      !["+", "-", "*", "/", "MOD"].includes(e.operator)
    ) {
      return undefined;
    }
    const typed = (x: Expression): string | undefined => {
      const inner = this.adaptedIntegerType(x, range, depth + 1);
      if (inner !== undefined) return inner;
      const t = x.resolvedType;
      if (t?.typeKind !== "elementary") return undefined;
      const name = canonicalElementaryName((t as ElementaryType).name);
      return integerTypeRange(name) !== undefined ? name : undefined;
    };
    const fits = (x: Expression): boolean => {
      if (this.untypedConstantKind(x) !== "INT") return false;
      const v = this.constantIntegerValue(x);
      return v !== undefined && v >= range.min && v <= range.max;
    };
    if (fits(e.right)) return typed(e.left);
    if (fits(e.left)) return typed(e.right);
    return undefined;
  }

  /** The elementary type an alias of one names (through aliases); `type` otherwise. */
  private elementaryAliasBase(type: IECType): IECType {
    if (type.typeKind !== "elementary") return type;
    const name = (type as ElementaryType).name;
    if (ELEMENTARY_TYPES[name.toUpperCase()] !== undefined) return type;
    if (this.isUserTypeOfEd3Name(name)) return type;
    const base = this.aliasBase(name);
    if (base === name.toUpperCase() || this.isUserTypeOfEd3Name(base)) {
      return type;
    }
    return ELEMENTARY_TYPES[base] ?? type;
  }

  /** The interface this compile declares under `name`. */
  private interfaceNamed(name: string): InterfaceDeclaration | undefined {
    const upper = name.toUpperCase();
    return this.ast?.interfaces.find((i) => i.name.toUpperCase() === upper);
  }

  /** The interface name when `type` is a plain interface type (not a reference or array). */
  private interfaceTypeOf(type: IECType | undefined): string | undefined {
    if (type?.typeKind !== "elementary") return undefined;
    const name = (type as ElementaryType).name;
    return this.interfaceNamed(name) ? name : undefined;
  }

  /** A declared type that is a plain interface: the variable refers to an instance. */
  private isInterfaceDeclType(type: AccessType): boolean {
    return (
      (type.referenceKind === undefined || type.referenceKind === "none") &&
      type.arrayDimensions === undefined &&
      this.interfaceNamed(type.name) !== undefined
    );
  }

  /**
   * Interface `source` is `target` or extends it, directly or through a base.
   * Undefined when an interface on the way is not declared in this compile.
   */
  private interfaceExtends(
    source: string,
    target: string,
    depth = 0,
  ): boolean | undefined {
    if (source.toUpperCase() === target.toUpperCase()) return true;
    const itf = this.interfaceNamed(source);
    if (!itf || depth >= 32) return undefined;
    let unknown = false;
    for (const base of itf.extends ?? []) {
      if (isQueryInterfaceBase(base)) {
        if (isQueryInterfaceBase(target)) return true;
        continue;
      }
      const found = this.interfaceExtends(base, target, depth + 1);
      if (found === true) return true;
      if (found === undefined) unknown = true;
    }
    return unknown ? undefined : false;
  }

  /**
   * Function block `fbName`, or a base it extends, implements `target` or an
   * interface extending it. Undefined when a type on the way is not declared here.
   */
  private fbImplements(fbName: string, target: string): boolean | undefined {
    let current: string | undefined = fbName.toUpperCase();
    let unknown = false;
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const upper: string = current;
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === upper,
      );
      if (!fb) return undefined;
      for (const itf of fb.implements ?? []) {
        const found = this.interfaceExtends(itf, target);
        if (found === true) return true;
        if (found === undefined) unknown = true;
      }
      current = fb.extends?.toUpperCase();
    }
    return unknown || current !== undefined ? undefined : false;
  }

  /**
   * A value stored in a variable of interface `target`: NULL, an instance of
   * an implementing FB (THIS included) or a variable of the same or an
   * extending interface. Anything this compile cannot resolve passes.
   */
  private checkInterfaceValue(
    target: string,
    valueType: IECType | undefined,
    value: Expression,
  ): void {
    if (isUntypedZero(value)) {
      this.checkInterfaceZero(target, value);
      return;
    }
    // `i := c.P`: binding a CONSTANT instance's interface property
    if (value.kind === "VariableExpression" && this.lastResolvedScope) {
      this.refuseConstantInterfaceProperty(value, this.lastResolvedScope);
    }
    let source: string | undefined;
    if (valueType === undefined) {
      const bareThis =
        value.kind === "VariableExpression" &&
        value.name.toUpperCase() === "THIS" &&
        value.fieldAccess.length === 0 &&
        (value.accessChain === undefined || value.accessChain.length === 0);
      if (!bareThis || this.currentFBName === undefined) return;
      source = this.currentFBName;
    } else if (valueType.typeKind === "reference") {
      return;
    } else {
      source = typeNameUtil(valueType);
    }
    const fail = (detail: string): void => {
      this.addError(
        `Cannot assign ${source} to ${target}${detail}`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
    };
    const mismatch = this.interfaceMismatch(target, source);
    if (mismatch !== undefined) {
      fail(mismatch);
      return;
    }
    // A CONSTANT instance is const in C++; a call through the interface could change it
    if (
      this.isFbTypeName(source) &&
      value.kind === "VariableExpression" &&
      !value.isDereference &&
      this.lastResolvedScope?.lookup(value.name)?.kind === "constant"
    ) {
      this.addError(
        `The CONSTANT instance '${value.name}' cannot be bound to interface ${target}: a method called through it could change it`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
    }
  }

  /** FB `source` EXTENDS FB `target`, directly or through bases of this compile. */
  private fbDerivesFrom(source: string, target: string): boolean {
    if (!this.ast || source.toUpperCase() === target.toUpperCase()) {
      return false;
    }
    const seen = new Set<string>();
    let current: string | undefined = source.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const upper: string = current;
      const fb = this.ast.functionBlocks.find(
        (f) => f.name.toUpperCase() === upper,
      );
      current = fb?.extends?.toUpperCase();
      if (current === target.toUpperCase()) return true;
    }
    return false;
  }

  /** Library block `fbName`, or a library base it extends, records that it implements `target` or an interface extending it. */
  private libraryFbImplements(fbName: string, target: string): boolean {
    let current: string | undefined = fbName;
    const seen = new Set<string>();
    while (current !== undefined && !seen.has(current.toUpperCase())) {
      seen.add(current.toUpperCase());
      const decl: FunctionBlockDeclaration | undefined =
        this.symbolTables.lookupFunctionBlock(current)?.declaration;
      if (decl === undefined) return false;
      for (const itf of decl.implements ?? []) {
        if (this.interfaceExtends(itf, target) === true) return true;
      }
      current = decl.extends;
    }
    return false;
  }

  /** A function block type, of this compile or a library. */
  private isFbTypeName(name: string): boolean {
    const upper = name.toUpperCase();
    return (
      this.ast?.functionBlocks.some((f) => f.name.toUpperCase() === upper) ===
        true || this.symbolTables.lookupFunctionBlock(name) !== undefined
    );
  }

  /**
   * Why a value of type `source` cannot refer to (or be compared with) an
   * instance of interface `target`: a detail to append (possibly ""), or
   * undefined when it can or this compile cannot tell.
   */
  private interfaceMismatch(
    target: string,
    source: string,
  ): string | undefined {
    const upper = source.toUpperCase();
    if (this.interfaceNamed(source)) {
      return this.interfaceExtends(source, target) === false
        ? `: ${source} does not extend ${target}`
        : undefined;
    }
    if (this.ast?.functionBlocks.some((f) => f.name.toUpperCase() === upper)) {
      return this.fbImplements(source, target) === false
        ? `: ${source} does not implement ${target}`
        : undefined;
    }
    // A library block implements only the interfaces its archive records
    if (
      this.interfaceNamed(target) &&
      this.symbolTables.lookupFunctionBlock(source) !== undefined
    ) {
      return this.libraryFbImplements(source, target)
        ? undefined
        : `: ${source} does not implement ${target}`;
    }
    const isStruct =
      (this.ast?.types.some(
        (t) =>
          t.name.toUpperCase() === upper &&
          t.definition.kind === "StructDefinition",
      ) ??
        false) ||
      this.symbolTables.lookupType(source)?.resolvedType?.typeKind === "struct";
    return ELEMENTARY_TYPES[upper] !== undefined || isStruct ? "" : undefined;
  }

  /**
   * `F := v` into a FUNCTION's result, refused as for a variable of its type:
   * by default an error only where the C++ store fails or converts the value
   * wrongly (resultStoreFailsCpp); else a warning. Strict and iec-3 keep errors.
   */
  private softenResultStore(
    errorsBefore: number,
    target: Expression,
    value: Expression,
    targetType: IECType | undefined,
    valueType: IECType | undefined,
  ): void {
    if (this.strict || this.inOutErrors) return;
    if (this.errors.length === errorsBefore || targetType === undefined) return;
    if (
      valueType === undefined ||
      this.resultTargetType(target) === undefined
    ) {
      return;
    }
    // `F := 0` into an interface result builds as NULL: the feature refusal
    // warns, for a METHOD's result too
    const zeroIntoInterface =
      isUntypedZero(value) && this.interfaceTypeOf(targetType) !== undefined;
    if (
      !zeroIntoInterface &&
      this.symbolTables.lookupFunction(
        target.kind === "VariableExpression" ? target.name : "",
      ) === undefined
    ) {
      return;
    }
    // A derived FB into a base-type result builds and copies the base part
    // (a derived STRUCT does not build: it stays an error)
    const derived = this.fbDerivesFrom(
      typeNameUtil(valueType),
      typeNameUtil(targetType),
    );
    if (
      !zeroIntoInterface &&
      !derived &&
      resultStoreFailsCpp(targetType, valueType, (n) => this.aliasBase(n))
    ) {
      return;
    }
    const added = this.errors.splice(errorsBefore);
    for (const e of added) {
      if (!zeroIntoInterface && !e.message.startsWith("Cannot assign")) {
        this.errors.push(e);
        continue;
      }
      this.warnings.push({ ...e, severity: "warning" });
    }
  }

  /**
   * `itf = x` / `itf <> x` compares the instance the interface refers to: `x`
   * must be an instance of an implementing FB or an interface; a value of
   * another kind, or an FB that does not implement it, is refused.
   */
  private checkInterfaceComparison(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): void {
    if (expr.operator !== "=" && expr.operator !== "<>") return;
    const leftItf = this.interfaceTypeOf(leftType);
    const rightItf = this.interfaceTypeOf(rightType);
    if ((leftItf === undefined) === (rightItf === undefined)) return;
    const [target, other, otherType] =
      leftItf !== undefined
        ? [leftItf, expr.right, rightType]
        : [rightItf!, expr.left, leftType];
    if (isUntypedZero(other) || otherType.typeKind === "reference") return;
    const source = typeNameUtil(otherType);
    const mismatch = this.interfaceMismatch(target, source);
    if (mismatch !== undefined) {
      this.addError(
        `Cannot compare ${target} with ${source}${mismatch}`,
        expr.sourceSpan.startLine,
        expr.sourceSpan.startCol,
        expr.sourceSpan.file,
      );
    }
  }

  /**
   * A `0` stored in interface `target`: NULL with the feature interface_zero
   * (marked for codegen), else refused naming the feature.
   */
  private checkInterfaceZero(target: string, value: LiteralExpression): void {
    if (this.features.has("interface_zero")) {
      value.asNull = true;
      return;
    }
    this.addError(
      this.featureMessage(
        "interface_zero",
        `Assigning 0 to interface ${target}`,
      ),
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
  }

  /**
   * Why a value of STRUCT `source` cannot be stored in STRUCT `target` when one
   * extends the other (IEC 61131-3 6.4.4.6: only the same type); else undefined.
   */
  private structRelation(
    targetName: string,
    sourceName: string,
  ): string | undefined {
    // Through aliases: `TYPE AB : ST_B;` relates as ST_B does.
    const target = this.aliasTarget(targetName);
    const source = this.aliasTarget(sourceName);
    if (!this.ast || target.toUpperCase() === source.toUpperCase()) {
      return undefined;
    }
    const pair = this.structExtendsAny(source, target)
      ? `${source} EXTENDS ${target}`
      : this.structExtendsAny(target, source)
        ? `${target} EXTENDS ${source}`
        : undefined;
    return pair === undefined
      ? undefined
      : `a structured variable is assignment-compatible only with the same type (${pair})`;
  }

  /**
   * True when STRUCT `derived` EXTENDS `base`, through the unit's own TYPEs or
   * a library's recorded base (`TYPE LB EXTENDS LS` in an archive).
   */
  private structExtendsAny(derived: string, base: string): boolean {
    const target = base.toUpperCase();
    const seen = new Set<string>();
    let current = derived.toUpperCase();
    for (;;) {
      if (seen.has(current)) return false;
      seen.add(current);
      const local = this.ast?.types.find(
        (t) => t.name.toUpperCase() === current,
      );
      const decl = local ?? this.symbolTables.lookupType(current)?.declaration;
      let next: string | undefined;
      if (decl?.definition.kind === "StructDefinition" && decl.extends) {
        next = decl.extends.name;
      }
      if (next === undefined) return false;
      current = next.toUpperCase();
      if (current === target) return true;
    }
  }

  /** A UNION TYPE of this unit (feature union). */
  private isUnionType(name: string): boolean {
    const upper = name.toUpperCase();
    return (
      this.ast?.types.some(
        (t) =>
          t.name.toUpperCase() === upper &&
          t.definition.kind === "StructDefinition" &&
          t.definition.isUnion === true,
      ) ?? false
    );
  }

  /**
   * A UNION, also through aliases or from a library: its members live in the
   * UNION's storage, so code generation reads and writes them through it.
   */
  private isUnionStorageType(name: string): boolean {
    const target = this.aliasTarget(name);
    if (this.isUnionType(target)) return true;
    const def = this.symbolTables.lookupType(target)?.declaration?.definition;
    return def?.kind === "StructDefinition" && def.isUnion === true;
  }

  /**
   * A UNION is assignment-compatible only with the same UNION: an argument of
   * another type for a UNION input, or a UNION for an elementary or STRUCT one.
   * Generic inputs (ANY...) are left alone. Names are known to differ.
   */
  private isUnionArgumentMismatch(
    sourceName: string,
    targetName: string,
  ): boolean {
    const source = this.aliasTarget(sourceName);
    const target = this.aliasTarget(targetName);
    if (source.toUpperCase() === target.toUpperCase()) return false;
    if (this.isUnionType(target)) return true;
    if (!this.isUnionType(source)) return false;
    return (
      ELEMENTARY_TYPES[target.toUpperCase()] !== undefined ||
      this.isStructType(target)
    );
  }

  /**
   * Two names for one STRUCT or UNION: an alias (`TYPE T_A : ST_A;`, also
   * chained) names the same type, so either side may stand for the other.
   */
  private isSameStructuredType(a: IECType, b: IECType): boolean {
    const target = this.aliasTarget(typeNameUtil(a));
    if (
      target.toUpperCase() !== this.aliasTarget(typeNameUtil(b)).toUpperCase()
    )
      return false;
    // Also a library's STRUCT (`cm := MATH` of a CONSTANTS_MATH global)
    return (
      this.isStructType(target) ||
      this.symbolTables.lookupType(target)?.resolvedType?.typeKind === "struct"
    );
  }

  /** {@link isSameStructuredType} for two declared types without reference levels. */
  private isSameStructuredAccess(a: AccessType, b: AccessType): boolean {
    if ((referenceShapeOf(a)?.chain ?? []).length > 0) return false;
    if ((referenceShapeOf(b)?.chain ?? []).length > 0) return false;
    const target = this.aliasTarget(a.name);
    if (target.toUpperCase() !== this.aliasTarget(b.name).toUpperCase())
      return false;
    return this.isStructType(target);
  }

  /** The type a chain of plain aliases (`TYPE T : U;`) of this unit ends on. */
  private aliasTarget(name: string): string {
    const seen = new Set<string>();
    let current = name;
    for (;;) {
      const upper = current.toUpperCase();
      if (seen.has(upper)) return current;
      seen.add(upper);
      const def = this.ast?.types.find(
        (t) => t.name.toUpperCase() === upper,
      )?.definition;
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        (def.referenceKind ?? "none") !== "none"
      ) {
        return current;
      }
      current = def.name;
    }
  }

  /**
   * True when `expr` is certainly an integer, not an address: an integer
   * value other than an untyped 0 (literal, variable, member or element, or
   * arithmetic of them), or a call of a user FUNCTION with an integer result.
   */
  private isIntegerEnd(expr: Expression, scope: Scope): boolean {
    const bare = unparenthesized(expr);
    if (isUntypedZero(bare)) return false;
    if (this.isIntegerValue(bare, scope)) return true;
    if (bare.kind !== "FunctionCallExpression") return false;
    const result = this.findUserFunction(bare.functionName)?.returnType;
    if (
      result === undefined ||
      result.arrayDimensions !== undefined ||
      (result.referenceKind ?? "none") !== "none" ||
      this.isPointerAlias(result)
    ) {
      return false;
    }
    const base = canonicalElementaryName(this.aliasBase(result.name));
    return INTEGER_STORAGE[base] !== undefined;
  }

  /** `=` or `<>` of two STRUCT values (compared field by field) needs the feature struct_compare. */
  private requireStructCompare(
    expr: BinaryExpression,
    left: IECType | undefined,
    right: IECType | undefined,
    scope: Scope,
  ): void {
    if (this.features.has("struct_compare")) return;
    if (expr.operator !== "=" && expr.operator !== "<>") return;
    // A POINTER TO or REF_TO itself compares the reference, not the STRUCT.
    if (
      this.isReferenceItself(unparenthesized(expr.left), scope) ||
      this.isReferenceItself(unparenthesized(expr.right), scope)
    ) {
      return;
    }
    const leftName = this.structOperandName(expr.left, left, scope);
    if (
      leftName === undefined ||
      this.structOperandName(expr.right, right, scope) === undefined
    ) {
      return;
    }
    const upper = leftName.toUpperCase();
    const isUnion =
      this.ast?.types.some(
        (t) =>
          t.name.toUpperCase() === upper &&
          t.definition.kind === "StructDefinition" &&
          t.definition.isUnion === true,
      ) ?? false;
    this.addError(
      this.featureMessage(
        "struct_compare",
        `${expr.operator} of two ${isUnion ? "UNION" : "STRUCT"} values`,
      ),
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    const added = this.errors[this.errors.length - 1];
    if (added !== undefined) this.refusals.add(added);
  }

  /**
   * The STRUCT type name of an operand: by its expression type, or, where
   * that is unknown (`r^`), by the declared type of the access.
   */
  private structOperandName(
    expr: Expression,
    type: IECType | undefined,
    scope: Scope,
  ): string | undefined {
    if (type?.typeKind === "struct") return (type as StructType).name;
    let name: string | undefined;
    if (type?.typeKind === "elementary") {
      name = (type as ElementaryType).name;
    } else if (type === undefined) {
      const inner = unparenthesized(expr);
      if (inner.kind !== "VariableExpression") return undefined;
      const sym = scope.lookup(inner.name);
      if (sym?.kind !== "variable") return undefined;
      const declared = sym.declaration as VarDeclaration | undefined;
      if (!declared) return undefined;
      const access = resolveAccessType(declared.type, inner, this.accessLookup);
      if (
        access === undefined ||
        access.arrayDimensions !== undefined ||
        (access.referenceKind ?? "none") !== "none"
      ) {
        return undefined;
      }
      name = access.name;
    }
    if (name === undefined) return undefined;
    const target = this.aliasTarget(name);
    return this.isStructType(target) ||
      this.symbolTables.lookupType(target)?.resolvedType?.typeKind === "struct"
      ? target
      : undefined;
  }

  /** A STRUCT (or UNION) TYPE of this unit. */
  /** A library STRUCT (not a UNION) whose archive records its fields, no TYPE here hiding it. */
  private isLibraryStructType(name: string): boolean {
    const upper = name.toUpperCase();
    if (this.ast?.types.some((t) => t.name.toUpperCase() === upper) === true) {
      return false;
    }
    const def = this.symbolTables.lookupType(upper)?.declaration?.definition;
    return def?.kind === "StructDefinition" && def.isUnion !== true;
  }

  private isStructType(name: string): boolean {
    const upper = name.toUpperCase();
    return (
      this.ast?.types.some(
        (t) =>
          t.name.toUpperCase() === upper &&
          t.definition.kind === "StructDefinition",
      ) ?? false
    );
  }

  /**
   * An argument of one STRUCT type bound to a VAR_INPUT or VAR_IN_OUT of
   * another (aliases name the same type). Only STRUCTs this compile declares.
   */
  /**
   * An enumeration value bound to an input of another type (an integer, or
   * another enumeration), or a value of another type bound to an enumeration
   * input: the C++ enum class converts neither way.
   */
  private validateEnumArguments(
    inputs: CallInput[] | undefined,
    args: readonly Argument[],
  ): void {
    if (!inputs) return;
    stripEnEno([...args]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (!input || input.inOut) return;
      const refKind = input.type.referenceKind;
      if (refKind !== undefined && refKind !== "none") return;
      if (input.type.arrayDimensions !== undefined) return;
      const valueType = arg.value.resolvedType;
      if (valueType === undefined) return;
      const paramType = this.resolveNamedType(input.type.name);
      if (paramType === undefined) return;
      const argEnum = valueType.typeKind === "enum";
      const paramEnum = paramType.typeKind === "enum";
      if (!argEnum && !paramEnum) return;
      if (
        argEnum &&
        paramEnum &&
        typeNameUtil(valueType).toUpperCase() ===
          typeNameUtil(paramType).toUpperCase()
      ) {
        return;
      }
      // Only an elementary value against an enumeration, or the reverse.
      const other = argEnum ? paramType : valueType;
      if (other.typeKind !== "enum" && other.typeKind !== "elementary") return;
      this.addError(
        `Cannot assign ${typeNameUtil(valueType)} to parameter '${input.name}' of type ${typeNameUtil(paramType)}`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
    });
  }

  private validateStructArguments(
    inputs: CallInput[] | undefined,
    args: readonly Argument[],
  ): void {
    if (!inputs) return;
    stripEnEno([...args]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      const valueType = arg.value.resolvedType;
      if (!input || !valueType) return;
      const refKind = input.type.referenceKind;
      if (refKind !== undefined && refKind !== "none") return;
      if (input.type.arrayDimensions !== undefined) return;
      const source = typeNameUtil(valueType);
      const target = input.type.name;
      if (source.toUpperCase() === target.toUpperCase()) return;
      if (this.isUnionArgumentMismatch(source, target)) {
        this.addError(
          `Cannot assign ${source} to parameter '${input.name}' of type ${target}`,
          arg.value.sourceSpan.startLine,
          arg.value.sourceSpan.startCol,
          arg.value.sourceSpan.file,
        );
        return;
      }
      if (
        this.aliasTarget(source).toUpperCase() ===
        this.aliasTarget(target).toUpperCase()
      ) {
        return;
      }
      // A STRUCT this compile declares, or a library's whose archive records its fields
      const isStruct = (name: string): boolean =>
        this.isStructType(name) || this.isLibraryStructType(name);
      if (
        !isStruct(this.aliasTarget(source)) ||
        !isStruct(this.aliasTarget(target))
      ) {
        return;
      }
      const related = this.structRelation(target, source);
      this.addError(
        `Cannot assign ${source} to parameter '${input.name}' of type ${target}${related === undefined ? "" : `: ${related}`}`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
    });
  }

  /**
   * An argument bound to a REFERENCE TO input becomes what the input refers
   * to, so it must be a variable (not an expression or a constant) of exactly
   * the referenced type, or a REFERENCE TO that type. Types are compared by
   * name, so an alias or subrange of INT is not INT. Only types this compile
   * knows are compared; an array or an unresolved argument is left alone.
   */
  private validateReferenceToArguments(
    inputs: CallInput[] | undefined,
    args: readonly Argument[],
    scope: Scope,
  ): void {
    if (!inputs) return;
    stripEnEno([...args]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (!input || input.inOut) return;
      // A value, not a variable, for a REFERENCE TO ARRAY: nothing to refer to
      if (
        REFERENCE_VALUE_KINDS.has(arg.value.kind) &&
        input.type.referenceKind === "reference_to" &&
        (input.type.referenceChain?.length ?? 1) === 1 &&
        this.ast !== undefined &&
        resolveArrayShape(input.type, this.ast) !== undefined
      ) {
        const span = arg.value.sourceSpan;
        this.addError(
          `REFERENCE TO input '${input.name}' needs a variable to refer to, not an expression`,
          span.startLine,
          span.startCol,
          span.file,
        );
        return;
      }
      const array = this.arrayReferenceBinding(input.type, arg.value, scope);
      if (array !== undefined) {
        if (array !== "ok") {
          const span = arg.value.sourceSpan;
          this.addError(
            array.message,
            span.startLine,
            span.startCol,
            span.file,
          );
        }
        return;
      }
      const target = referenceShapeOf(input.type);
      if (target?.chain[0] !== "reference_to") return;
      const value = arg.value;
      if (value.kind === "VariableExpression") {
        delete value.aliasReferenceBinding;
      }
      const fail = (message: string): void =>
        this.addError(
          message,
          value.sourceSpan.startLine,
          value.sourceSpan.startCol,
          value.sourceSpan.file,
        );
      if (value.kind !== "VariableExpression") {
        fail(
          `REFERENCE TO input '${input.name}' needs a variable to refer to, not an expression`,
        );
        return;
      }
      if (scope.lookup(value.name)?.kind === "constant") {
        fail(
          `REFERENCE TO input '${input.name}' needs a variable to refer to, not a constant`,
        );
        return;
      }
      const source = this.declaredReferenceShape(value, scope);
      if (!source) return;
      const mismatch = this.referenceBindingMismatch(target, source, value);
      if (mismatch !== undefined) fail(mismatch);
    });
  }

  /**
   * A REFERENCE TO an ARRAY (`REFERENCE TO ARRAY[0..2] OF INT`, or of an ARRAY
   * alias) bound to `source`: "ok" when it is an array of the same bounds and
   * element type, the refusal when it is known not to be, else undefined.
   */
  private arrayReferenceBinding(
    target: AccessType,
    source: Expression,
    scope: Scope,
  ): "ok" | { message: string } | undefined {
    if (
      target.referenceKind !== "reference_to" ||
      (target.referenceChain?.length ?? 1) !== 1 ||
      !this.ast
    ) {
      return undefined;
    }
    const want = resolveArrayShape(target, this.ast);
    if (want === undefined || want.dims.some((d) => d === null)) {
      return undefined;
    }
    const declared = this.accessedType(source, scope);
    if (declared === undefined) return undefined;
    const kind = declared.referenceKind ?? "none";
    const have =
      kind === "none" || kind === "reference_to"
        ? resolveArrayShape(declared, this.ast)
        : undefined;
    const describe = (t: AccessType, shape: typeof have): string =>
      t.arrayDimensions !== undefined && shape !== undefined
        ? `ARRAY[${shape.dims.map((d) => `${d!.start}..${d!.end}`).join(", ")}] OF ${shape.elementTypeName}`
        : t.name;
    if (have !== undefined) {
      if (have.dims.some((d) => d === null)) return undefined;
      // A STRING element's length is compared only where both declare it inline.
      if (
        (target.elementMaxLength !== undefined ||
          declared.elementMaxLength !== undefined) &&
        (target.arrayDimensions === undefined ||
          declared.arrayDimensions === undefined)
      ) {
        return undefined;
      }
      const same =
        have.dims.length === want.dims.length &&
        have.dims.every(
          (d, i) =>
            d!.start === want.dims[i]!.start && d!.end === want.dims[i]!.end,
        ) &&
        canonicalElementaryName(have.elementTypeName.toUpperCase()) ===
          canonicalElementaryName(want.elementTypeName.toUpperCase()) &&
        String(declared.elementMaxLength ?? "") ===
          String(target.elementMaxLength ?? "") &&
        (declared.elementReferenceChain ?? []).join() ===
          (target.elementReferenceChain ?? []).join();
      if (same) return "ok";
    } else if (
      kind === "none" &&
      declared.arrayDimensions === undefined &&
      !this.isReferableType(declared.name)
    ) {
      return undefined;
    }
    const sourceText =
      kind === "none" || kind === "reference_to"
        ? describe(declared, have)
        : describeReferenceShape(
            referenceShapeOf(declared) ?? {
              chain: [kind],
              base: declared.name,
            },
          );
    return {
      message: `REFERENCE TO ${describe(target, want)} cannot refer to ${withArticle(sourceText.toUpperCase())} variable`,
    };
  }

  /** FB type `derivedName` derives from FB type `baseName` through EXTENDS (TwinCAT). */
  private fbReferenceDerived(targetBase: string, sourceBase: string): boolean {
    const want = this.aliasBase(targetBase).toUpperCase();
    let name: string | undefined = this.aliasBase(sourceBase).toUpperCase();
    for (let depth = 0; depth < 32 && name !== undefined; depth++) {
      if (name === want) return true;
      name = this.symbolTables
        .lookupFunctionBlock(name)
        ?.declaration.extends?.toUpperCase();
    }
    return false;
  }

  /**
   * Why a REF_TO or REFERENCE TO (one level, or a REFERENCE TO over more, `target`) cannot refer to the
   * variable `value` of shape `source` (a plain variable or a REFERENCE TO,
   * which refers on): another type, or another STRING length. Undefined
   * when it can or the types are not known here; an alias source is marked.
   */
  private referenceBindingMismatch(
    target: ReferenceShape,
    source: ReferenceShape,
    value: VariableExpression,
  ): string | undefined {
    // A TYPE alias of REFERENCE TO refers on, as the inline spelling does
    if (source.chain.length === 0) {
      const expanded = this.aliasExpandedShape(source);
      if (expanded.chain[0] === "reference_to") source = expanded;
    }
    // `REFERENCE TO POINTER TO INT` refers to a POINTER TO INT variable.
    const want = target.chain.slice(1);
    const have =
      source.chain[0] === "reference_to" ? source.chain.slice(1) : source.chain;
    const levelsOk =
      have.length === want.length && have.every((k, i) => k === want[i]);
    if (levelsOk) {
      if (
        !this.isReferableType(target.base) ||
        !this.isReferableType(source.base)
      ) {
        return undefined;
      }
      if (
        canonicalElementaryName(this.aliasBase(target.base)) ===
          canonicalElementaryName(this.aliasBase(source.base)) ||
        this.fbReferenceDerived(target.base, source.base)
      ) {
        const t = this.stringAliasResolved(target);
        const v = this.stringAliasResolved(source);
        if (isStringBase(t.base) && stringLengthsDiffer(t, v)) {
          return `${describeReferenceShape(t)} cannot refer to ${withArticle(stringText(v))} variable`;
        }
        if (target.chain[0] === "reference_to") {
          this.markAliasReferenceBinding(target, source, value);
        }
        return undefined;
      }
    }
    return `${describeReferenceShape(target)} cannot refer to ${withArticle(describeReferenceShape(source))} variable${levelsOk ? this.referenceMismatchReason(this.aliasBase(source.base)) : ""}${this.selfPointerHint(value, "THIS^")}`;
  }

  /**
   * `shape` with an alias of STRING(n) / WSTRING(n) (chained) as its base
   * replaced by the string type and its length; any other shape unchanged.
   */
  private stringAliasResolved(shape: ReferenceShape): ReferenceShape {
    let base = shape.base.toUpperCase();
    let length = shape.length;
    for (let i = 0; i < 32; i++) {
      const upper = base;
      // This compile's TYPE, else a library's alias (`TS : STRING(20)` in an archive)
      const def =
        this.ast?.types.find((td) => td.name.toUpperCase() === upper)
          ?.definition ?? this.libraryAliasDefinition(upper);
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        (def.referenceKind !== undefined && def.referenceKind !== "none")
      ) {
        break;
      }
      base = def.name.toUpperCase();
      length ??= def.maxLength;
    }
    if (!isStringBase(base) || base === shape.base.toUpperCase()) return shape;
    return {
      ...shape,
      base,
      ...(length !== undefined ? { length } : {}),
    };
  }

  /** A call of a function-block instance (`fb(...)`, `arr[i](...)`). */
  private isFBInstanceCall(
    expr: FunctionCallExpression,
    scope: Scope,
  ): boolean {
    if (expr.instance !== undefined) return true;
    if (this.ownMethod(expr.functionName)) return false;
    if (this.calledInstance(expr.functionName, scope)) return true;
    if (this.findUserFunction(expr.functionName)) return false;
    return scope.lookup(expr.functionName)?.kind === "variable";
  }

  /**
   * A binding form IEC forbids but that compiles: an error under the IEC
   * profile, else a warning that says what the generated code does instead.
   */
  private inOutDiagnostic(
    message: string,
    fallback: string,
    node: { sourceSpan: SourceSpan },
  ): void {
    const span = node.sourceSpan;
    if (this.inOutErrors) {
      this.addError(message, span.startLine, span.startCol, span.file);
    } else {
      this.addWarning(
        `${message}; ${fallback}`,
        span.startLine,
        span.startCol,
        span.file,
      );
    }
  }

  /**
   * Arguments bound to VAR_IN_OUT parameters (IEC 61131-3 6.6.1.4.1 rule 2,
   * 6.6.1.6): each in-out is assigned in the call, to a writable variable of
   * its own type. A non-variable (expression, literal, bit of a variable)
   * cannot be referred to and is always an error. The other forms compile
   * (by copy, or with the previous binding) and are diagnosed by
   * inOutDiagnostic.
   */
  private validateInOutArguments(
    inputs: CallInput[] | undefined,
    args: readonly Argument[],
    scope: Scope,
    fbCall: boolean,
    call: { sourceSpan: SourceSpan },
  ): void {
    if (inputs?.some((p) => p.inOut || p.pointerInOutOnly === true) !== true) {
      return;
    }
    const userArgs = stripEnEno([...args]);
    const bound = new Set<string>();
    userArgs.forEach((arg, i) => {
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (!input) return;
      bound.add(input.name.toUpperCase());
      if (input.pointerInOutOnly === true && !arg.isOutput) {
        this.refusePointerInOutValue(input, arg.value, scope);
      }
      if (!input.inOut || arg.isOutput) return;
      if (
        this.refuseStringElement(
          arg.value,
          `VAR_IN_OUT '${input.name}' cannot be bound to`,
        )
      ) {
        return;
      }
      if (
        this.refuseBitMember(
          arg.value,
          `VAR_IN_OUT '${input.name}' cannot be bound to`,
          scope,
        )
      ) {
        return;
      }
      this.validateInOutArgument(input, arg, scope);
    });
    for (const input of inputs) {
      if (!input.inOut || bound.has(input.name.toUpperCase())) continue;
      this.inOutDiagnostic(
        `VAR_IN_OUT '${input.name}' is not assigned in this call`,
        fbCall
          ? "the call keeps the binding of the previous call"
          : "a temporary is passed in its place",
        call,
      );
    }
  }

  /** One argument bound to an in-out (see validateInOutArguments). */
  private validateInOutArgument(
    input: CallInput,
    arg: Argument,
    scope: Scope,
  ): void {
    delete arg.inOutCopy;
    delete arg.inOutBindsTarget;
    const value = arg.value;
    if (value.kind === "VariableExpression") {
      delete value.inOutInterfaceHold;
      delete value.inOutReference;
      // An interface in-out given anything not known to be that interface's
      // variable (an instance by any path, THIS^, another interface): the
      // C++ binds the variable itself, or a temporary referring to the instance
      if (this.isInterfaceDeclType(input.type)) {
        const t = value.resolvedType ?? this.resolveExprType(value, scope);
        if (
          t === undefined ||
          this.interfaceTypeOf(t)?.toUpperCase() !==
            input.type.name.toUpperCase()
        ) {
          value.inOutInterfaceHold = input.type.name;
        }
      }
    }
    const fail = (what: string): void =>
      this.addError(
        `VAR_IN_OUT '${input.name}' must be bound to a variable, not ${what}`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
    if (value.kind !== "VariableExpression") {
      fail(value.kind === "LiteralExpression" ? "a literal" : "an expression");
      return;
    }
    const steps =
      value.accessChain?.map((s) => (s.kind === "field" ? s.name : "")) ??
      value.fieldAccess;
    if (/^\d+$/.test(steps[steps.length - 1] ?? "")) {
      fail("a bit of a variable");
      return;
    }
    const upper = value.name.toUpperCase();
    if (upper === "THIS" || upper === "SUPER") return;
    const sym = scope.lookup(value.name);
    if (!sym) {
      if (value.resolvedType?.typeKind === "enum") fail("an enumeration value");
      return;
    }
    if (sym.kind === "constant") {
      fail(
        (sym.declaration as VarDeclaration | undefined) !== undefined
          ? `the constant '${value.name}'`
          : "a constant value",
      );
      return;
    }
    if (sym.kind !== "variable") return;
    if (
      sym.isInput &&
      !sym.isGlobal &&
      !sym.isExternal &&
      (sym.declaration as VarDeclaration | undefined)?.type.referenceKind !==
        "reference_to"
    ) {
      const inputType = (sym.declaration as VarDeclaration | undefined)?.type;
      if (inputType !== undefined && this.isVariableLengthType(inputType)) {
        // An ARRAY[*] input is the caller's array: the callee would write it
        this.addError(
          `'${value.name}' is a VAR_INPUT ARRAY[*]: it refers to the caller's array, which an input cannot change; declare it VAR_IN_OUT to pass it to VAR_IN_OUT '${input.name}'`,
          value.sourceSpan.startLine,
          value.sourceSpan.startCol,
          value.sourceSpan.file,
        );
      } else {
        this.inOutDiagnostic(
          `VAR_IN_OUT '${input.name}' is bound to the input '${value.name}', which this POU may not modify`,
          "the callee writes the input",
          value,
        );
      }
    }
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return;
    const argType = this.hasMemberAccess(value)
      ? resolveAccessType(declared.type, value, this.accessLookup)
      : declared.type;
    if (!argType) return;
    this.refuseArrayBinding(
      `VAR_IN_OUT '${input.name}'`,
      input.type,
      value,
      scope,
      true,
    );
    if (this.stringElementLengthsDiffer(input.type, argType)) {
      // Another C++ element type: passed by copy, as before lengths were kept.
      arg.inOutCopy = true;
      return;
    }
    // A REFERENCE TO T in-out given a T: the reference refers to the variable
    if (
      input.type.referenceKind === "reference_to" &&
      (input.type.referenceChain?.length ?? 1) === 1 &&
      (argType.referenceKind ?? "none") === "none" &&
      input.type.arrayDimensions === undefined &&
      argType.arrayDimensions === undefined &&
      input.type.name.toUpperCase() === argType.name.toUpperCase() &&
      (input.type.maxLength ?? "") === (argType.maxLength ?? "")
    ) {
      arg.inOutBindsTarget = true;
      return;
    }
    // A REFERENCE TO S in-out given a variable of another STRUCT: no reference to S
    if (
      input.type.referenceKind === "reference_to" &&
      (input.type.referenceChain?.length ?? 1) === 1 &&
      (argType.referenceKind ?? "none") === "none" &&
      input.type.arrayDimensions === undefined &&
      argType.arrayDimensions === undefined &&
      this.isStructType(this.aliasBase(input.type.name)) &&
      this.isStructType(this.aliasBase(argType.name)) &&
      this.aliasBase(input.type.name) !== this.aliasBase(argType.name)
    ) {
      this.addError(
        `VAR_IN_OUT '${input.name}' of type REFERENCE TO ${input.type.name.toUpperCase()} cannot refer to a variable of type ${argType.name.toUpperCase()}`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return;
    }
    if (this.checkReferenceInOut(input, argType, value)) return;
    if (this.checkPointerInOut(input, argType, value)) return;
    const mismatch = this.inOutTypeMismatch(
      input.type,
      argType,
      input.fromLibrary === true,
      // A member or a library global may be a library's unrecorded STRING(n).
      this.hasMemberAccess(value) ||
        this.symbolTables.globalScope.definedByLibrary(value.name),
    );
    if (mismatch === undefined) {
      // `p^` of an elementary or enumeration target is a raw C++ value: bound as the variable it is
      delete value.inOutPointee;
      const base = this.aliasBase(argType.name).toUpperCase();
      if (
        this.endsWithDereference(value) &&
        argType.arrayDimensions === undefined &&
        (argType.referenceKind ?? "none") === "none" &&
        ((argType.name.toUpperCase() === base &&
          ELEMENTARY_TYPES[base] !== undefined) ||
          this.resolveNamedType(argType.name).typeKind === "enum")
      ) {
        value.inOutPointee = true;
      }
      return;
    }
    // STRING and STRING of two default lengths (80 and 254): copied, unremarked
    if (defaultStringsOnly(input.type, argType)) {
      arg.inOutCopy = true;
      return;
    }
    if (
      this.isAliasOfItsArgument(input.type, argType) &&
      this.bindsAliasValue(value, sym.isExternal, declared)
    ) {
      // A TYPE alias in-out given a variable of its base type: one C++ value type
      this.inOutDiagnostic(
        `VAR_IN_OUT '${input.name}' of type ${mismatch.param} is bound to a variable of type ${mismatch.arg}`,
        `${mismatch.arg} is the base type of ${mismatch.param}, so it is bound by reference`,
        value,
      );
      arg.inOutCopy = true;
      arg.inOutAliasBase = true;
      return;
    }
    this.inOutDiagnostic(
      `VAR_IN_OUT '${input.name}' of type ${mismatch.param} is bound to a variable of type ${mismatch.arg}`,
      "it is passed by copy-in / copy-out, not by reference",
      value,
    );
    arg.inOutCopy = true;
  }

  /**
   * A VAR_IN_OUT REFERENCE TO T given a reference or a pointer: a REFERENCE TO
   * T is aliased (the callee's REF= rebinds it); a POINTER TO or REF_TO, or a
   * FUNCTION_BLOCK or STRUCT of another type (a derived one included), is
   * refused. Returns true when it decided the argument.
   */
  private checkReferenceInOut(
    input: CallInput,
    argType: AccessType,
    value: VariableExpression,
  ): boolean {
    const single = (t: AccessType): boolean =>
      (t.referenceChain?.length ?? 1) === 1 && t.arrayDimensions === undefined;
    if (input.type.referenceKind !== "reference_to" || !single(input.type)) {
      return false;
    }
    const target = input.type.name.toUpperCase();
    const kind = argType.referenceKind ?? "none";
    const refuse = (what: string): true => {
      this.addError(
        `VAR_IN_OUT '${input.name}' of type REFERENCE TO ${target} cannot be bound to '${value.name}', ${what}`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return true;
    };
    if (kind === "pointer_to" || kind === "ref_to") {
      return refuse(
        `a ${kind === "ref_to" ? "REF_TO" : "POINTER TO"}: pass the variable it points to`,
      );
    }
    if (argType.arrayDimensions !== undefined) return false;
    const argTarget = argType.name.toUpperCase();
    if (
      kind === "reference_to" &&
      single(argType) &&
      argTarget === target &&
      (input.type.maxLength ?? "") === (argType.maxLength ?? "")
    ) {
      // The parameter refers to the argument's reference itself
      value.inOutReference = true;
      return true;
    }
    if (kind !== "none" && kind !== "reference_to") return false;
    const composite = (name: string): boolean =>
      this.isFbTypeName(this.aliasBase(name)) ||
      this.isStructType(this.aliasBase(name));
    if (
      argTarget !== target &&
      (composite(input.type.name) || composite(argType.name))
    ) {
      return refuse(
        `of type ${kind === "reference_to" ? "REFERENCE TO " : ""}${argTarget}: it refers only to a ${target}`,
      );
    }
    return false;
  }

  /** checkPointerInOut for a library's in-out not otherwise checked: a variable argument only. */
  private refusePointerInOutValue(
    input: CallInput,
    value: Expression,
    scope: Scope,
  ): void {
    if (value.kind !== "VariableExpression") return;
    const sym = scope.lookup(value.name);
    if (sym?.kind !== "variable") return;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return;
    const argType = this.hasMemberAccess(value)
      ? resolveAccessType(declared.type, value, this.accessLookup)
      : declared.type;
    if (argType) this.checkPointerInOut(input, argType, value);
  }

  /**
   * A VAR_IN_OUT POINTER TO T or REF_TO T given a value, not an address: a
   * REFERENCE TO or a variable of a known type that is no address-width
   * integer (its value would be copied into the pointer), or a pointer to
   * another known type that is not derived from T. Refused; a REF_TO in-out
   * given a reference or pointer is left to validateReferenceValue. Returns
   * true when it refused the argument.
   */
  private checkPointerInOut(
    input: CallInput,
    argType: AccessType,
    value: VariableExpression,
  ): boolean {
    const kind = input.type.referenceKind ?? "none";
    if (
      (kind !== "pointer_to" && kind !== "ref_to") ||
      (input.type.referenceChain?.length ?? 1) !== 1 ||
      input.type.arrayDimensions !== undefined ||
      argType.arrayDimensions !== undefined ||
      (argType.referenceChain?.length ?? 1) !== 1
    ) {
      return false;
    }
    const known = (name: string): boolean =>
      this.isExactlyKnownType(this.aliasBase(name));
    if (!known(input.type.name) || !known(argType.name)) return false;
    const level = kind === "ref_to" ? "REF_TO" : "POINTER TO";
    const target = input.type.name.toUpperCase();
    const argKind = argType.referenceKind ?? "none";
    const argBase = this.aliasBase(argType.name).toUpperCase();
    let what: string;
    if (argKind === "none") {
      if (
        addressFit(argBase, this.ast?.types ?? []) === "wide" ||
        XWORD_NAMES.includes(argBase)
      ) {
        return false;
      }
      what = `of type ${argType.name.toUpperCase()}`;
    } else if (kind === "ref_to") {
      return false;
    } else if (argKind === "reference_to") {
      if (addressFit(argBase, this.ast?.types ?? []) === "wide") return false;
      what = `a REFERENCE TO ${argType.name.toUpperCase()}`;
    } else if (
      canonicalElementaryName(this.aliasBase(target)) ===
        canonicalElementaryName(argBase) ||
      this.fbReferenceDerived(target, argType.name)
    ) {
      return false;
    } else {
      what = `a ${argKind === "ref_to" ? "REF_TO" : "POINTER TO"} ${argType.name.toUpperCase()}`;
    }
    this.addError(
      `VAR_IN_OUT '${input.name}' of type ${level} ${target} cannot be bound to '${this.chainText(value)}', ${what}: pass a ${level} ${target} variable, set with ${kind === "ref_to" ? "REF" : "ADR"}(...)`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  /** `v` ends in a dereference (`p^`, `s.p^`). */
  private endsWithDereference(v: VariableExpression): boolean {
    const chain = v.accessChain;
    if (chain !== undefined && chain.length > 0) {
      return chain[chain.length - 1]!.kind === "dereference";
    }
    return (
      v.isDereference && v.fieldAccess.length === 0 && v.subscripts.length === 0
    );
  }

  /**
   * `value` can be referred to by an alias in-out of its type (codegen
   * bindAliasValue binds it, else it is copied): no UNION member, no bit, no
   * member of a composite VAR_EXTERNAL (read under the global's lock).
   */
  private bindsAliasValue(
    value: VariableExpression,
    external: boolean,
    declared: VarDeclaration,
  ): boolean {
    if (value.unionMember === true) return false;
    const last =
      value.accessChain !== undefined && value.accessChain.length > 0
        ? value.accessChain[value.accessChain.length - 1]
        : undefined;
    const lastField =
      last !== undefined
        ? last.kind === "field"
          ? last.name
          : undefined
        : value.fieldAccess[value.fieldAccess.length - 1];
    if (lastField !== undefined && /^\d+$/.test(lastField)) return false;
    if (!external) return true;
    const type = declared.type;
    return (
      type.arrayDimensions === undefined &&
      ELEMENTARY_TYPES[canonicalElementaryName(this.aliasBase(type.name))] !==
        undefined
    );
  }

  /**
   * An in-out of a TYPE alias (through any chain of aliases) of an elementary
   * type or STRING / WSTRING given a variable of that base type itself, a
   * string of the same literal length.
   */
  private isAliasOfItsArgument(param: AccessType, arg: AccessType): boolean {
    const plain = (t: AccessType): boolean =>
      (t.referenceKind ?? "none") === "none" &&
      t.referenceChain === undefined &&
      t.arrayDimensions === undefined;
    if (!plain(param) || !plain(arg)) return false;
    const argName = canonicalElementaryName(arg.name.toUpperCase());
    if (ELEMENTARY_TYPES[argName] === undefined) return false;
    // The alias chain (this compile's TYPEs, else a library's): base and length
    let upper = param.name.toUpperCase();
    let length: number | string | undefined = param.maxLength;
    let library = false;
    let steps = 0;
    for (; steps < 32; steps++) {
      const current = upper;
      const own = this.ast?.types.find(
        (td) => td.name.toUpperCase() === current,
      )?.definition;
      const def = own ?? this.libraryAliasDefinition(current);
      if (def?.kind !== "TypeReference" || !plain(def)) break;
      if (own === undefined) library = true;
      length ??= def.maxLength;
      upper = def.name.toUpperCase();
    }
    if (steps === 0 || canonicalElementaryName(upper) !== argName) {
      return false;
    }
    if (argName !== "STRING" && argName !== "WSTRING") {
      return length === undefined && arg.maxLength === undefined;
    }
    // A library's plain STRING may be an unrecorded STRING(n)
    if (library && length === undefined) return false;
    const literal = (n: number | string | undefined): number | undefined =>
      n === undefined
        ? IEC_DEFAULT_STRING_LENGTH
        : typeof n === "number"
          ? n
          : undefined;
    const a = literal(length);
    return a !== undefined && a === literal(arg.maxLength);
  }

  /**
   * The two type names when an in-out of type `param` cannot refer to a
   * variable of type `arg`: elementary, STRING / WSTRING (with length), enum
   * and alias types compared by name, reference levels included. Arrays,
   * STRUCTs, FBs, interfaces and types this unit cannot see are left alone.
   */
  private inOutTypeMismatch(
    param: AccessType,
    arg: AccessType,
    libraryParam = false,
    libraryArg = false,
  ): { param: string; arg: string } | undefined {
    if (
      param.arrayDimensions !== undefined ||
      arg.arrayDimensions !== undefined
    ) {
      return undefined;
    }
    const simple = (t: AccessType): boolean => {
      const upper = t.name.toUpperCase();
      if (ELEMENTARY_TYPES[canonicalElementaryName(upper)]) return true;
      // This compile's TYPE, else a library's.
      const def =
        this.ast?.types.find((td) => td.name.toUpperCase() === upper)
          ?.definition ??
        this.symbolTables.lookupType(upper)?.declaration?.definition;
      return (
        def?.kind === "EnumDefinition" ||
        (def?.kind === "TypeReference" && def.arrayDimensions === undefined) ||
        def?.kind === "SubrangeDefinition"
      );
    };
    if (!simple(param) || !simple(arg)) return undefined;
    if (this.isSameStructuredAccess(param, arg)) return undefined;
    const describe = (t: AccessType): string => {
      const levels = referenceShapeOf(t)?.chain ?? [];
      const length = t.maxLength;
      const base =
        length !== undefined ? `${t.name}(${String(length)})` : t.name;
      return describeReferenceShape({ chain: levels, base });
    };
    // A STRING / WSTRING a variable of this compile declares without a length
    // is one of 254 (the feature string_default_80 gives every plain one its
    // length before this); a library's or a member's may be an unrecorded STRING(n).
    const constants = this.symbolTables.globalConstants;
    // A length naming a supplied constant compares by its value.
    const resolved = (t: AccessType): AccessType => {
      const length = t.maxLength;
      if (typeof length !== "string") return t;
      const known = Object.entries(constants).find(
        ([k]) => k.toUpperCase() === length.toUpperCase(),
      );
      return known === undefined ? t : { ...t, maxLength: known[1] };
    };
    const key = (written: AccessType, library: boolean): string => {
      const t = resolved(written);
      const name = canonicalElementaryName(t.name.toUpperCase());
      const plainString =
        !library &&
        (name === "STRING" || name === "WSTRING") &&
        t.maxLength === undefined;
      return describe({
        ...t,
        name,
        ...(plainString ? { maxLength: IEC_DEFAULT_STRING_LENGTH } : {}),
      });
    };
    if (key(param, true) === key(arg, true)) return undefined;
    if (key(param, libraryParam) === key(arg, libraryArg)) return undefined;
    return {
      param: describe(param).toUpperCase(),
      arg: describe(arg).toUpperCase(),
    };
  }

  /**
   * Two ARRAYs of STRING (or of WSTRING) whose elements differ only in length:
   * distinct C++ types, so an in-out between them is passed by copy.
   */
  private stringElementLengthsDiffer(a: AccessType, b: AccessType): boolean {
    const element = (
      t: AccessType,
    ): { name: string; length: string } | undefined => {
      if (t.referenceKind !== undefined && t.referenceKind !== "none") {
        return undefined;
      }
      let name: string | undefined;
      let length: number | string | undefined;
      if (t.arrayDimensions !== undefined) {
        if (t.elementReferenceChain !== undefined) return undefined;
        name = t.elementTypeName;
        length = t.elementMaxLength;
      } else {
        const upper = t.name.toUpperCase();
        const def = this.ast?.types.find(
          (td) => td.name.toUpperCase() === upper,
        )?.definition;
        if (def?.kind !== "ArrayDefinition") return undefined;
        if (
          def.elementType.referenceKind !== undefined &&
          def.elementType.referenceKind !== "none"
        ) {
          return undefined;
        }
        name = def.elementType.name;
        length = def.elementType.maxLength;
      }
      const upper = name?.toUpperCase();
      if (upper !== "STRING" && upper !== "WSTRING") return undefined;
      return { name: upper, length: String(length ?? 254).toUpperCase() };
    };
    const x = element(a);
    const y = element(b);
    return (
      x !== undefined &&
      y !== undefined &&
      x.name === y.name &&
      x.length !== y.length
    );
  }

  /**
   * `inst.x := v` where `x` is a VAR_IN_OUT of the instance's block: written
   * from outside the block (IEC 61131-3 Figure 13, 6b).
   */
  private validateInOutMemberWrite(target: Expression, scope: Scope): void {
    if (target.kind !== "VariableExpression") return;
    const upper = target.name.toUpperCase();
    if (upper === "THIS" || upper === "SUPER") return;
    const sym = scope.lookup(target.name);
    if (sym?.kind !== "variable") return;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return;
    const steps: AccessStep[] = target.accessChain ?? [
      ...(target.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: target.subscripts }]
        : []),
      ...target.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ];
    let current: AccessType | undefined = declared.type;
    for (const step of steps) {
      if (current === undefined) return;
      if (step.kind === "field") {
        if (this.isInOutMemberOf(current.name, step.name)) {
          // From outside the block it is refused as an access (refuseInternalMember).
          const inside =
            this.currentFBName !== undefined &&
            this.fbLineage(this.currentFBName).has(current.name.toUpperCase());
          if (!inside) return;
          this.inOutDiagnostic(
            `'${step.name}' is a VAR_IN_OUT of '${current.name}' and cannot be written from outside the function block`,
            "the write goes to the variable the last call bound",
            target,
          );
          return;
        }
        current = this.accessLookup.field(current.name, step.name)?.type;
      } else if (step.kind === "subscript") {
        current =
          this.accessLookup.arrayElement(current.name) ??
          (current.elementTypeName !== undefined
            ? { name: current.elementTypeName, referenceKind: "none" }
            : undefined);
      } else {
        return;
      }
    }
  }

  /** `field` is declared VAR_IN_OUT by function block `typeName` or a base of it. */
  private isInOutMemberOf(typeName: string, field: string): boolean {
    const upper = field.toUpperCase();
    let current: string | undefined = typeName.toUpperCase();
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const owner: string = current;
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === owner,
      );
      if (!fb) {
        const lib = this.symbolTables.lookupFunctionBlock(owner);
        return lib?.inouts.some((m) => m.name.toUpperCase() === upper) ?? false;
      }
      for (const block of fb.varBlocks) {
        for (const decl of block.declarations) {
          if (decl.names.some((n) => n.toUpperCase() === upper)) {
            return block.blockType === "VAR_IN_OUT";
          }
        }
      }
      current = fb.extends?.toUpperCase();
    }
    return false;
  }

  /**
   * The type an alias chain (`TYPE A : B; END_TYPE`, plain, no reference or
   * array) ends at, upper case; `name` itself when it is not an alias.
   */
  /**
   * A user TYPE named like an elementary type Ed. 3 added (`LTIME_OF_DAY`),
   * which programs declared before the type existed: the user's type stays.
   */
  private isUserTypeOfEd3Name(name: string): boolean {
    const upper = name.toUpperCase();
    return (
      ED3_ELEMENTARY_NAMES.has(upper) &&
      this.ast?.types.some((t) => t.name.toUpperCase() === upper) === true
    );
  }

  /**
   * `x.PT := ltimeValue` on a TP, TON or TOF of the standard library, held in
   * a variable, an array element or a member: Table 46 overloads those timers
   * on TIME and LTIME, and both have one representation.
   */
  private isTimerPresetTakingLtime(
    target: Expression,
    valueType: IECType | undefined,
    scope: Scope,
  ): boolean {
    if (
      valueType === undefined ||
      target.kind !== "VariableExpression" ||
      valueType.typeKind !== "elementary" ||
      (valueType as ElementaryType).name.toUpperCase() !== "LTIME"
    ) {
      return false;
    }
    const v = target;
    const chain = v.accessChain ?? [];
    const last = chain[chain.length - 1];
    const lastField =
      last !== undefined
        ? last.kind === "field"
          ? last.name
          : undefined
        : v.subscripts.length === 0
          ? v.fieldAccess[v.fieldAccess.length - 1]
          : undefined;
    if (lastField?.toUpperCase() !== "PT") return false;
    // The type holding PT: the target without its last step, typed silently.
    const owner: VariableExpression = {
      ...v,
      fieldAccess: v.fieldAccess.slice(0, -1),
    };
    if (chain.length > 0) owner.accessChain = chain.slice(0, -1);
    else delete owner.accessChain;
    const errors = this.errors.length;
    const warnings = this.warnings.length;
    const ownerType = this.inferType(owner, scope);
    this.errors.length = errors;
    this.warnings.length = warnings;
    const typeName =
      ownerType !== undefined
        ? typeNameUtil(ownerType).toUpperCase()
        : undefined;
    if (typeName !== "TP" && typeName !== "TON" && typeName !== "TOF") {
      return false;
    }
    return (
      this.symbolTables.lookupFunctionBlock(typeName)?.libraryName ===
      "iec-standard-fb"
    );
  }

  /**
   * A BIT member of a STRUCT (feature bit_type) has no address of its own: it
   * cannot be referenced or bound to an in/out. True when it was refused.
   */
  private refuseBitMember(
    expr: Expression,
    what: string,
    scope: Scope,
  ): boolean {
    let e = expr;
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    if (e.kind !== "VariableExpression" || !this.hasMemberAccess(e)) {
      return false;
    }
    let base: AccessType | undefined;
    if (this.isSelfMember(e)) {
      base = { name: this.currentFBName!, referenceKind: "none" };
    } else {
      const sym = scope.lookup(e.name);
      base =
        sym?.kind === "variable"
          ? (sym.declaration as VarDeclaration | undefined)?.type
          : undefined;
      base ??= this.resultVariableType(e.name);
    }
    const type =
      base === undefined
        ? undefined
        : resolveAccessType(this.bitAliasTarget(base), e, this.bitAccessLookup);
    if ((type as TypeReference | undefined)?.bit !== true) return false;
    const path = bitAccessPath(e);
    this.addError(
      `${what} the BIT member ${path}: a BIT has no address of its own; copy it to a BOOL variable first`,
      e.sourceSpan.startLine,
      e.sourceSpan.startCol,
      e.sourceSpan.file,
    );
    return true;
  }

  /** The type of the FUNCTION or METHOD result, or the PROPERTY value, `name` is here. */
  private resultVariableType(name: string): TypeReference | undefined {
    const upper = name.toUpperCase();
    if (this.currentReturn?.name.toUpperCase() === upper) {
      return this.currentReturn.type;
    }
    return this.currentPropertyName === upper
      ? this.currentPropertyType
      : undefined;
  }

  /** A type with its TYPE aliases (`T : ST_B`, `T : POINTER TO ST_B`) expanded. */
  private bitAliasTarget<T extends AccessType>(type: T): AccessType {
    let current: AccessType = type;
    for (let depth = 0; depth < 16 && this.ast; depth++) {
      if (
        (current.referenceKind ?? "none") !== "none" ||
        current.arrayDimensions !== undefined
      ) {
        return current;
      }
      const upper = current.name.toUpperCase();
      // This compile's TYPE, else a library's alias (`TYPE LSP : POINTER TO LS`)
      const def =
        this.ast.types.find((t) => t.name.toUpperCase() === upper)
          ?.definition ?? this.libraryAliasDefinition(upper);
      if (def?.kind !== "TypeReference") return current;
      current = def;
    }
    return current;
  }

  /** Member lookup through TYPE aliases, to find a BIT member behind one. */
  private readonly bitAccessLookup: AccessLookup = {
    field: (typeName, fieldName) => {
      const owner = this.bitAliasTarget({
        name: typeName,
        referenceKind: "none",
      }).name;
      const decl = this.accessLookup.field(owner, fieldName);
      return decl && { ...decl, type: this.bitAliasTarget(decl.type) };
    },
    arrayElement: (typeName) => {
      const element = this.accessLookup.arrayElement(
        this.bitAliasTarget({ name: typeName, referenceKind: "none" }).name,
      );
      return element && this.bitAliasTarget(element);
    },
  };

  /** `ADR(s.bit)`, `REF_LINK(s.bit)` and a BIT member bound to a REFERENCE TO input. */
  private refuseBitMemberArguments(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const name = expr.functionName.toUpperCase();
    const args = stripEnEno(expr.arguments);
    if (
      (name === "ADR" || name === "REF_LINK") &&
      !this.findUserFunction(name) &&
      args.length > 0
    ) {
      this.refuseBitMember(args[0]!.value, `${name}() cannot take`, scope);
      return;
    }
    const inputs =
      this.callInputs(expr, scope) ??
      this.dottedMethodInputs(expr.functionName, scope);
    // A FUNCTION or METHOD output is passed by reference; an FB call assigns it.
    if (!this.isFBInstanceCall(expr, scope)) {
      for (const arg of args) {
        if (!arg.isOutput) continue;
        this.refuseBitMember(
          arg.value,
          `VAR_OUTPUT '${(arg.name ?? "").toUpperCase()}' cannot be bound to`,
          scope,
        );
      }
    }
    if (!inputs) return;
    args.forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (input?.type.referenceKind !== "reference_to") return;
      this.refuseBitMember(
        arg.value,
        `REFERENCE TO input '${input.name}' cannot be bound to`,
        scope,
      );
    });
  }

  /**
   * `s[i]` is a character of a string, not a variable: it cannot be bound to
   * an in/out or referenced. True when it was refused.
   */
  private refuseStringElement(expr: Expression, what: string): boolean {
    let e = expr;
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    if (e.kind !== "VariableExpression" || e.stringElement !== true) {
      return false;
    }
    this.addError(
      `${what} a character of a string (${e.name}[...]); assign it to a CHAR or WCHAR variable first`,
      e.sourceSpan.startLine,
      e.sourceSpan.startCol,
      e.sourceSpan.file,
    );
    return true;
  }

  /** `CHAR_TO_INT('A')`: the literal source of a CHAR or WCHAR conversion is that character. */
  private adaptCharConversionArgument(expr: FunctionCallExpression): void {
    const name = expr.functionName.toUpperCase();
    const from = /^(W?CHAR)_TO_/.exec(name)?.[1] as
      | "CHAR"
      | "WCHAR"
      | undefined;
    if (from === undefined || this.findUserFunction(name)) return;
    const arg = stripEnEno(expr.arguments)[0];
    if (arg !== undefined) this.adaptCharLiteral(arg.value, from);
  }

  /** CHAR or WCHAR when the named type is one of them, through aliases. */
  private charTypeOfName(name: string): "CHAR" | "WCHAR" | undefined {
    const base = this.aliasBase(name);
    return base === "CHAR" || base === "WCHAR" ? base : undefined;
  }

  /**
   * The initial value of a CHAR or WCHAR (through aliases, as an array element
   * or STRUCT field too): a one-character literal is that character, and a
   * literal of any other type is refused, as its assignment is.
   */
  private checkCharInitialValue(typeName: string, value: Expression): void {
    const charType = this.charTypeOfName(typeName);
    if (charType === undefined || this.adaptCharLiteral(value, charType)) {
      return;
    }
    if (value.kind !== "LiteralExpression") return;
    const literalType = this.charLiteralSourceType(value);
    if (literalType === charType || this.reportedCharValues.has(value)) return;
    this.reportedCharValues.add(value);
    this.addError(
      `Cannot assign ${literalType} to ${typeName.toUpperCase()}`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
  }

  /** The type a literal names: its prefix when typed, else its literal type. */
  private charLiteralSourceType(lit: LiteralExpression): string {
    return lit.typePrefix !== undefined && lit.typePrefix !== ""
      ? lit.typePrefix.toUpperCase()
      : lit.literalType;
  }

  /**
   * A one-character literal passed to a CHAR or WCHAR input is that character;
   * under --strict an overflowing constant argument warns.
   */
  private adaptCharArguments(
    inputs: CallInput[] | undefined,
    args: readonly Argument[],
  ): void {
    if (!inputs) return;
    // `F(NOT 16#00F0)` into a WORD input: NOT takes the input's type
    stripEnEno([...args]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (!input || input.inOut || input.type.arrayDimensions !== undefined) {
        return;
      }
      typeUntypedNot(arg.value, this.aliasBase(input.type.name).toUpperCase());
    });
    stripEnEno([...args]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (!input || input.inOut || input.type.arrayDimensions !== undefined) {
        return;
      }
      const refKind = input.type.referenceKind;
      if (refKind !== undefined && refKind !== "none") return;
      // An overflowing constant argument wraps as its assignment would
      this.warnConstantOverflow(
        this.resolveNamedType(input.type.name),
        arg.value,
      );
      const charType = this.charTypeOfName(input.type.name);
      if (charType === undefined) return;
      this.adaptCharLiteral(arg.value, charType);
      const value = arg.value;
      // A member inherited from a base FB is not typed on the expression.
      const inherited =
        value.resolvedType === undefined &&
        value.kind === "VariableExpression" &&
        !this.hasMemberAccess(value)
          ? this.inheritedMemberType(value.name)
          : undefined;
      const valueType =
        inherited !== undefined &&
        inherited.arrayDimensions === undefined &&
        (inherited.referenceKind ?? "none") === "none"
          ? this.resolveNamedType(inherited.name)
          : value.resolvedType;
      if (
        valueType === undefined ||
        isGenericGroupType(valueType) ||
        this.charTypeOf(valueType) === charType
      ) {
        return;
      }
      this.addError(
        `Cannot assign ${typeNameUtil(valueType)} to parameter '${input.name}' of type ${input.type.name.toUpperCase()}`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
    });
  }

  /**
   * The CHAR or WCHAR a standard SEL, MUX, LIMIT, MAX or MIN call yields when
   * its compared or selected arguments are all of that type.
   */
  private charSelectionType(
    expr: FunctionCallExpression,
  ): "CHAR" | "WCHAR" | undefined {
    const name = expr.functionName.toUpperCase();
    if (!CHAR_SELECTION_FUNCTIONS.has(name) || !this.isStdCharFunction(name)) {
      return undefined;
    }
    const args = stripEnEno(expr.arguments).slice(
      CHAR_COMPARE_FUNCTIONS.get(name) ?? 0,
    );
    const first = this.charTypeOf(args[0]?.value.resolvedType);
    if (first === undefined) return undefined;
    return args.every((a) => this.charTypeOf(a.value.resolvedType) === first)
      ? first
      : undefined;
  }

  /**
   * True when the call is a standard MAX, MIN, LIMIT, comparison, SEL or MUX
   * with a CHAR or WCHAR operand: its EN/ENO also works nested in an
   * expression. Valid after `check` has resolved the operand types.
   */
  isCharStdCall(expr: FunctionCallExpression): boolean {
    const name = expr.functionName.toUpperCase();
    if (
      !CHAR_COMPARE_FUNCTIONS.has(name) ||
      expr.instance !== undefined ||
      expr.libraryFunction !== undefined ||
      !this.isStdCharFunction(name)
    ) {
      return false;
    }
    return stripEnEno(expr.arguments).some(
      (a) => this.charTypeOf(a.value.resolvedType) !== undefined,
    );
  }

  /** True when `name` is the standard function, not a user or library one. */
  private isStdCharFunction(name: string): boolean {
    if (this.findUserFunction(name)) return false;
    const fn = this.symbolTables.lookupFunction(name);
    return fn === undefined || fn.libraryName === STD_FUNCTIONS_LIBRARY;
  }

  /** CHAR or WCHAR when the type is one of them, through aliases. */
  private charTypeOf(type: IECType | undefined): "CHAR" | "WCHAR" | undefined {
    if (type?.typeKind !== "elementary") return undefined;
    const base = this.aliasBase((type as ElementaryType).name);
    return base === "CHAR" || base === "WCHAR" ? base : undefined;
  }

  /**
   * A one-character string literal where a CHAR (`'A'`) or WCHAR (`"A"`) is
   * expected is that character (Ed. 3 Table 6). True when it was adapted.
   */
  private adaptCharLiteral(
    expr: Expression,
    charType: "CHAR" | "WCHAR" | undefined,
  ): boolean {
    if (charType === undefined) return false;
    if (expr.kind === "ParenthesizedExpression") {
      if (!this.adaptCharLiteral(expr.expression, charType)) return false;
      expr.resolvedType = ELEMENTARY_TYPES[charType]!;
      return true;
    }
    if (expr.kind === "FunctionCallExpression") {
      const name = expr.functionName.toUpperCase();
      if (!CHAR_SELECTION_FUNCTIONS.has(name)) return false;
      if (!this.isStdCharFunction(name)) return false;
      const args = stripEnEno(expr.arguments).slice(
        CHAR_COMPARE_FUNCTIONS.get(name) ?? 0,
      );
      for (const a of args) this.adaptCharLiteral(a.value, charType);
      if (this.charSelectionType(expr) !== charType) {
        this.checkCharStdArguments(expr);
        return false;
      }
      expr.resolvedType = ELEMENTARY_TYPES[charType]!;
      return true;
    }
    if (expr.kind !== "LiteralExpression") return false;
    const lit = expr;
    const want = charType === "CHAR" ? "STRING" : "WSTRING";
    if (lit.literalType !== want || (lit.typePrefix ?? "") !== "") return false;
    const raw = `${charType}#${lit.rawValue}`;
    if (charLiteralUnits(raw).units.length !== 1) return false;
    lit.literalType = charType;
    lit.rawValue = raw;
    lit.value = raw;
    lit.resolvedType = ELEMENTARY_TYPES[charType]!;
    return true;
  }

  /** A STRING or WSTRING (not an ARRAY of them) takes exactly one index. */
  private refuseStringIndexCount(
    typeName: string,
    indexCount: number,
    expr: VariableExpression,
  ): void {
    if (indexCount === 1 || !this.ast) return;
    if (resolveArrayElementType(typeName, this.ast) !== undefined) return;
    const base = this.aliasBase(typeName);
    if (base !== "STRING" && base !== "WSTRING") return;
    this.addError(
      `A ${base} takes one index (a character position), not ${indexCount}`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
  }

  /** CHAR or WCHAR for one index into a STRING or WSTRING (Ed. 3 `s[i]`). */
  private stringElementType(
    typeName: string,
    indexCount: number,
  ): string | undefined {
    if (indexCount !== 1) return undefined;
    const base = this.aliasBase(typeName);
    return base === "STRING"
      ? "CHAR"
      : base === "WSTRING"
        ? "WCHAR"
        : undefined;
  }

  /**
   * `F(o => v)` or `F(a, v)` binding F's VAR_OUTPUT `o` to the variable `v`:
   * checked as the assignment `v := o`, and copied out through a temporary of
   * the output's type where the two C++ types differ (USINT into INT, or an
   * alias variable, which is not stored as its base type).
   */
  private checkOutputBindings(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    this.checkFbOutputBindings(expr, scope);
    if (expr.instance) return;
    let params: OutputParams | undefined;
    if (expr.functionName.includes(".")) {
      params = this.dottedMethodParameters(expr.functionName, scope);
    } else {
      if (this.calledInstance(expr.functionName, scope)) return;
      params = this.calledFunctionParameters(expr.functionName);
    }
    this.bindOutputs(params, expr.arguments, scope);
  }

  /** `obj.M(o => v)` (a method call on an array element or member): see checkOutputBindings. */
  private checkMethodOutputBindings(
    expr: MethodCallExpression,
    objType: IECType | undefined,
    scope: Scope,
  ): void {
    if (objType?.typeKind !== "elementary") return;
    this.bindOutputs(
      this.callMethodParametersOf(
        (objType as ElementaryType).name,
        expr.methodName,
      ),
      expr.arguments,
      scope,
    );
  }

  /** The parameters of `owner.M`: a method of a FUNCTION_BLOCK this unit declares. */
  private dottedMethodParameters(
    functionName: string,
    scope: Scope,
  ): OutputParams | undefined {
    const parts = functionName.split(".");
    if (parts.length !== 2) return undefined;
    const owner = this.callOwnerType(parts[0]!, scope);
    return owner === undefined
      ? undefined
      : this.callMethodParametersOf(owner, parts[1]!);
  }

  /**
   * methodParametersOf, else the parameters of a library block's METHOD whose
   * archive records its parameter shapes (flagged `fromLibrary`).
   */
  private callMethodParametersOf(
    fbType: string,
    methodName: string,
  ): OutputParams | undefined {
    const local = this.methodParametersOf(fbType, methodName);
    if (local !== undefined) return local;
    const found = this.libraryMethodOf(this.aliasBase(fbType), methodName);
    if (found === undefined || !found.recorded) return undefined;
    return this.parametersOfBlocks(found.method.varBlocks).map((p) => ({
      ...p,
      fromLibrary: true,
    }));
  }

  /** The parameters of method `methodName` of FB or interface `fbType` or a base; undefined otherwise. */
  private methodParametersOf(
    fbType: string,
    methodName: string,
  ): OutputParams | undefined {
    const upper = this.aliasBase(fbType).toUpperCase();
    const owned = (
      pous: ReadonlyArray<{ name: string }> | undefined,
    ): boolean => pous?.some((f) => f.name.toUpperCase() === upper) === true;
    if (!owned(this.ast?.functionBlocks) && !owned(this.ast?.interfaces)) {
      return undefined;
    }
    const method = this.lookupChainMethod(upper, methodName);
    return typeof method === "object"
      ? this.parametersOfBlocks(method.varBlocks)
      : undefined;
  }

  /** VAR_INPUT, VAR_IN_OUT and VAR_OUTPUT of a POU's blocks, in order. */
  private parametersOfBlocks(blocks: readonly VarBlock[]): OutputParams {
    return blocks
      .filter(
        (b) =>
          b.blockType === "VAR_INPUT" ||
          b.blockType === "VAR_IN_OUT" ||
          b.blockType === "VAR_OUTPUT",
      )
      .flatMap((b) =>
        b.declarations.flatMap((d) =>
          d.names.map((n) => ({
            name: n,
            type: d.type as AccessType,
            output: b.blockType === "VAR_OUTPUT",
          })),
        ),
      );
  }

  /** Check each output argument against its parameter (see checkOutputBinding). */
  private bindOutputs(
    params: OutputParams | undefined,
    args: readonly Argument[],
    scope: Scope,
  ): void {
    if (params === undefined || !params.some((p) => p.output)) return;
    const expr = { arguments: args };
    const claimed = new Set(
      expr.arguments.flatMap((a) =>
        a.name === undefined ? [] : [a.name.toUpperCase()],
      ),
    );
    const free = params.filter((p) => !claimed.has(p.name.toUpperCase()));
    let positional = 0;
    for (const arg of expr.arguments) {
      const param =
        arg.name === undefined
          ? free[positional++]
          : params.find(
              (p) => p.name.toUpperCase() === arg.name!.toUpperCase(),
            );
      if (param?.output !== true) continue;
      if (arg.name !== undefined && !arg.isOutput) continue;
      // A library METHOD's ARRAY outputs: refuseLibraryArrayArguments
      if (param.fromLibrary !== true) {
        this.refuseArrayBinding(
          `VAR_OUTPUT '${param.name}'`,
          param.type,
          arg.value,
          scope,
          false,
        );
      }
      this.checkOutputBinding(param.type, arg, scope);
    }
  }

  /**
   * The ARRAY in/outs of a library FUNCTION whose archive records parameter
   * shapes, and the ARRAY in/outs and outputs of a library block's METHOD
   * (`inst.M(...)`), checked as refuseArrayBinding checks a local one's.
   */
  private refuseLibraryArrayInOuts(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const method = this.libraryMethodParameters(expr, scope);
    if (method !== undefined) {
      this.refuseLibraryArrayArguments(method, expr.arguments, scope, true);
      return;
    }
    if (this.libraryShapedFunctionInputs(expr, scope) === undefined) return;
    const fn = this.symbolTables.lookupFunction(expr.functionName);
    if (fn === undefined) return;
    const params: MethodParams = [];
    for (const p of fn.parameters) {
      const type = p.declaration?.type;
      if (type === undefined) return;
      params.push({
        name: p.name,
        type,
        output: p.isOutput && !p.isInput && !p.isInOut,
        inOut: p.isInOut,
      });
    }
    // A library FUNCTION's outputs are checked by bindOutputs.
    this.refuseLibraryArrayArguments(params, expr.arguments, scope, false);
  }

  /**
   * refuseArrayBinding for each argument bound to an in/out of `params` (in
   * declaration order), and to an output when `outputs`.
   */
  private refuseLibraryArrayArguments(
    params: MethodParams,
    callArgs: readonly Argument[],
    scope: Scope,
    outputs: boolean,
  ): void {
    const args = stripEnEno([...callArgs]);
    const claimed = new Set(
      args.flatMap((a) => (a.name === undefined ? [] : [a.name.toUpperCase()])),
    );
    const free = params.filter((p) => !claimed.has(p.name.toUpperCase()));
    let index = 0;
    for (const arg of args) {
      const argName = arg.name?.toUpperCase();
      const param =
        argName === undefined
          ? free[index++]
          : params.find((p) => p.name.toUpperCase() === argName);
      if (param === undefined) continue;
      if (param.inOut && !arg.isOutput) {
        this.refuseArrayBinding(
          `VAR_IN_OUT '${param.name}'`,
          param.type,
          arg.value,
          scope,
          true,
        );
      } else if (
        outputs &&
        param.output &&
        (argName === undefined || arg.isOutput)
      ) {
        this.refuseArrayBinding(
          `VAR_OUTPUT '${param.name}'`,
          param.type,
          arg.value,
          scope,
          false,
        );
      }
    }
  }

  /**
   * An ARRAY or ARRAY[*] output or in/out bound to a variable that cannot be
   * one: an elementary scalar, or an array of other bounds, rank or element
   * type. Elements of one C++ storage under two names (WORD and UINT) bind
   * unless the scalar binding of that pair is refused in this mode.
   */
  private refuseArrayBinding(
    what: string,
    param: AccessType,
    value: Expression,
    scope: Scope,
    inOut: boolean,
    /** A VAR_INPUT ARRAY[*] view: elements of one storage bind in every mode. */
    view = false,
  ): void {
    if ((param.referenceKind ?? "none") !== "none") return;
    const expected = this.bindingShapeOf(param);
    if (expected === undefined || expected.kind === "scalar") return;
    if (value.kind !== "VariableExpression" || value.isDereference) return;
    if (value.accessChain?.some((st) => st.kind === "dereference") === true) {
      return;
    }
    const sym = scope.lookup(value.name);
    if (sym?.kind !== "variable") return;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return;
    const arg = this.hasMemberAccess(value)
      ? resolveAccessType(declared.type, value, this.accessLookup)
      : declared.type;
    if (arg === undefined) return;
    const argLevels = arg.referenceChain ?? [arg.referenceKind ?? "none"];
    if (argLevels.some((k) => k !== "none")) return;
    const actual = this.bindingShapeOf(arg);
    if (actual === undefined) return;
    const describe = (shape: ArrayShape): string =>
      shape.kind === "scalar"
        ? shape.text
        : `ARRAY[${
            shape.dims === undefined
              ? Array(
                  Number.isFinite(shape.rank)
                    ? Math.min(Math.max(shape.rank, 1), 32)
                    : 32,
                )
                  .fill("*")
                  .join(", ")
              : shape.dims.map((d) => `${d.start}..${d.end}`).join(", ")
          }] OF ${describeReferenceShape({ chain: shape.chain, base: shape.base })}`;
    let refused = actual.kind === "scalar";
    if (actual.kind === "array") {
      const dims =
        expected.dims === undefined
          ? actual.rank === expected.rank
          : actual.dims !== undefined &&
            actual.dims.length === expected.dims.length &&
            actual.dims.every(
              (d, i) =>
                d.start === expected.dims![i]!.start &&
                d.end === expected.dims![i]!.end,
            );
      const sameChain = actual.chain.join(" ") === expected.chain.join(" ");
      const storage = (base: string): string | undefined =>
        INTEGER_STORAGE[base];
      const elements =
        sameChain && actual.base === expected.base
          ? "same"
          : sameChain &&
              actual.chain.length === 0 &&
              storage(actual.base) !== undefined &&
              storage(actual.base) === storage(expected.base)
            ? "storage"
            : "other";
      // Where the scalar binding of the pair is an error, so is the array's.
      const modeRefuses = !view && (this.strict || (inOut && this.inOutErrors));
      refused =
        !dims ||
        elements === "other" ||
        (elements === "storage" && modeRefuses);
    }
    if (!refused) return;
    this.addError(
      `${what} of type ${describe(expected)} cannot be bound to a variable of type ${describe(actual)}`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
  }

  /**
   * `a := b` with `a` an ARRAY[*] parameter: the elements of `b` are copied
   * into the array `a` refers to. `b` must be an array of the same rank; its
   * elements are checked as scalar stores (a narrowing warns, an error under
   * --strict). An array literal or anything else is refused. True when the
   * store was checked here.
   */
  private checkWholeViewStore(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): boolean {
    if (target.kind !== "VariableExpression" || this.hasMemberAccess(target)) {
      return false;
    }
    if (target.isDereference) return false;
    const sym = scope.lookup(target.name);
    const declared =
      sym?.kind === "variable"
        ? (sym.declaration as VarDeclaration | undefined)
        : undefined;
    if (declared === undefined || !this.isVariableLengthType(declared.type)) {
      return false;
    }
    const expected = this.bindingShapeOf(declared.type);
    if (expected === undefined || expected.kind === "scalar") return false;
    const refuse = (what: string): true => {
      this.addError(
        `Cannot store ${what} into '${target.name}', a variable-length ARRAY[*] of rank ${expected.rank}: only an array of that rank, element by element`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return true;
    };
    if (value.kind === "ArrayLiteralExpression")
      return refuse("an array literal");
    this.resolveExprType(value, scope);
    if (
      value.kind !== "VariableExpression" ||
      value.isDereference ||
      value.accessChain?.some((st) => st.kind === "dereference") === true
    ) {
      return false;
    }
    const valueSym = scope.lookup(value.name);
    const valueDecl =
      valueSym?.kind === "variable"
        ? (valueSym.declaration as VarDeclaration | undefined)
        : undefined;
    if (valueDecl === undefined) return false;
    const source = this.hasMemberAccess(value)
      ? resolveAccessType(valueDecl.type, value, this.accessLookup)
      : valueDecl.type;
    const actual =
      source === undefined ? undefined : this.bindingShapeOf(source);
    if (actual === undefined) return false;
    // A single value is the ordinary assignment check's to report
    if (actual.kind === "scalar") return false;
    if (actual.rank !== expected.rank) {
      return refuse(`an array of rank ${actual.rank}`);
    }
    if (actual.chain.join(" ") !== expected.chain.join(" ")) {
      return refuse("an array of another element type");
    }
    if (actual.base !== expected.base) {
      const to = this.resolveNamedType(expected.base);
      const from = this.resolveNamedType(actual.base);
      if (
        this.strict &&
        to?.typeKind === "elementary" &&
        from?.typeKind === "elementary" &&
        strictKind((to as ElementaryType).name.toUpperCase()) !== undefined &&
        strictKind((from as ElementaryType).name.toUpperCase()) !== undefined
      ) {
        const t = (to as ElementaryType).name.toUpperCase();
        const v = (from as ElementaryType).name.toUpperCase();
        if (!strictIsExactWidening(v, t)) {
          this.addStrictError(
            `Implicit conversion of each element from ${v} to ${t} is not allowed; convert each element with ${conversionFunctionFor(v, t)}`,
            value,
          );
        }
      } else {
        this.validateAssignment(to, from, target, value);
      }
    }
    return true;
  }

  /**
   * An ARRAY variable stored in a fixed-size ARRAY (an assignment, or input
   * `input` by value). Other bounds or rank do not build: an error. Another
   * element type is an error under --strict; else checked as an element
   * stored on its own: one that narrows (DINT into INT) warns, one with no
   * C++ conversion is an error. True when reported.
   */
  private checkArrayValue(
    input: string | undefined,
    target: AccessType,
    value: Expression,
    scope: Scope,
  ): boolean {
    if ((target.referenceKind ?? "none") !== "none") return false;
    const expected = this.bindingShapeOf(target);
    if (expected?.kind !== "array" || expected.dims === undefined) return false;
    let arg: AccessType | undefined;
    if (value.kind === "FunctionCallExpression") {
      arg = this.arrayCallResult(value, scope);
    } else {
      if (value.kind !== "VariableExpression" || value.isDereference)
        return false;
      if (value.accessChain?.some((st) => st.kind === "dereference") === true) {
        return false;
      }
      arg = this.accessedType(value, scope);
    }
    if (arg === undefined) return false;
    const levels = arg.referenceChain ?? [arg.referenceKind ?? "none"];
    if (levels.some((k) => k !== "none")) return false;
    const actual = this.bindingShapeOf(arg);
    if (actual?.kind !== "array" || actual.dims === undefined) return false;
    const describe = (shape: typeof expected): string =>
      `ARRAY[${shape.dims!.map((d) => `${d.start}..${d.end}`).join(", ")}] OF ${describeReferenceShape({ chain: shape.chain, base: shape.base })}`;
    const dims =
      actual.dims.length === expected.dims.length &&
      actual.dims.every(
        (d, i) =>
          d.start === expected.dims![i]!.start &&
          d.end === expected.dims![i]!.end,
      );
    // A subrange element counts as its base type, as a scalar does
    const tBase = this.subrangeBase(expected.base);
    const vBase = this.subrangeBase(actual.base);
    const same =
      actual.chain.join(" ") === expected.chain.join(" ") && tBase === vBase;
    if (dims && same) return false;
    // --strict: only an exact widening of each element (SINT into INT, REAL
    // into LREAL) passes, as for a scalar
    if (
      dims &&
      this.strict &&
      actual.chain.length === 0 &&
      expected.chain.length === 0 &&
      strictIsExactWidening(vBase, tBase)
    ) {
      return false;
    }
    let error = !dims || this.strict;
    if (!error) {
      const t = ELEMENTARY_TYPES[tBase];
      const v = ELEMENTARY_TYPES[vBase];
      if (
        expected.chain.length !== 0 ||
        actual.chain.length !== 0 ||
        t === undefined ||
        v === undefined
      ) {
        // Elements of other STRUCT, FB, pointer or alias types: left as before.
        return false;
      }
      // As an element stored on its own: a widening (INT into DINT) and one
      // C++ storage (WORD, UINT) pass, a narrowing warns
      if (_isAssignable(t, v)) return false;
      if (
        INTEGER_STORAGE[tBase] !== undefined &&
        INTEGER_STORAGE[tBase] === INTEGER_STORAGE[vBase]
      ) {
        return false;
      }
      error = !isNarrowingConversion(tBase, vBase);
    }
    const into =
      input === undefined
        ? `a variable of type ${describe(expected)}`
        : `input '${input}' of type ${describe(expected)}`;
    const span = value.sourceSpan;
    if (error) {
      const message = `Cannot store ${describe(actual)} in ${into}${
        dims ? "" : "; the bounds differ"
      }`;
      this.addError(message, span.startLine, span.startCol, span.file);
    } else {
      const message = `Implicit narrowing conversion of each element: ${describe(actual)} stored in ${into}`;
      this.addWarning(message, span.startLine, span.startCol, span.file);
    }
    return true;
  }

  /**
   * The declared result of the FUNCTION `value` calls, when it is an ARRAY
   * (inline or an ARRAY type) with no reference level; undefined otherwise.
   */
  private arrayCallResult(
    value: Expression,
    scope: Scope,
  ): TypeReference | undefined {
    let result: TypeReference | undefined;
    if (value.kind === "FunctionCallExpression") {
      if (value.functionName.includes(".")) {
        // `fb.M()`: the parser keeps a dotted call a FUNCTION call
        result = this.dottedMethodAnywhere(
          value.functionName,
          scope,
        )?.returnType;
      } else {
        const sym = scope.lookup(value.functionName);
        if (sym?.kind !== "function") return undefined;
        result = sym.declaration.returnType;
      }
    } else if (value.kind === "MethodCallExpression") {
      result = this.methodCallReturnType(value, scope);
    }
    if (result === undefined) return undefined;
    if (
      result.referenceKind !== "none" ||
      result.referenceChain !== undefined
    ) {
      return undefined;
    }
    return this.bindingShapeOf(result)?.kind === "array" ? result : undefined;
  }

  /** The declared result type of `fb.M()`, for a method of an FB or a library FB. */
  private methodCallReturnType(
    value: MethodCallExpression,
    scope: Scope,
  ): TypeReference | undefined {
    // Every receiver form the parser builds a MethodCallExpression for
    // (`arr[i].M()`, `a.b.M()`, `p^.M()`, `F().M()`) was resolved when the
    // call was checked
    const known = this.calledMethods.get(value);
    if (known !== undefined) return known.returnType;
    let object = value.object;
    while (object.kind === "ParenthesizedExpression")
      object = object.expression;
    if (
      object.kind !== "VariableExpression" ||
      object.fieldAccess.length > 0 ||
      object.subscripts.length > 0 ||
      object.isDereference
    ) {
      return undefined;
    }
    return this.dottedMethodAnywhere(
      `${object.name}.${value.methodName}`,
      scope,
    )?.returnType;
  }

  /**
   * A FUNCTION's or METHOD's ARRAY result that an ARRAY[*] `view` can refer
   * to: the same rank and element (STRING and WSTRING elements aside, whose
   * lengths a view does not convert).
   */
  private viewableResult(
    view: AccessType,
    value: FunctionCallExpression | MethodCallExpression,
    scope: Scope,
  ): boolean {
    const result = this.arrayCallResult(value, scope);
    if (result === undefined) return false;
    const want = this.bindingShapeOf(view);
    const have = this.bindingShapeOf(result);
    if (want?.kind !== "array" || have?.kind !== "array") return false;
    if (have.dims === undefined || want.rank !== have.rank) return false;
    if (want.base === "STRING" || want.base === "WSTRING") return false;
    // One C++ element: the element as written (an alias of INT is no INT there)
    const element = (t: AccessType): string | undefined => {
      const name = this.writtenElementName(t);
      return name === undefined ? undefined : canonicalElementaryName(name);
    };
    return (
      want.base === have.base &&
      want.chain.join(" ") === have.chain.join(" ") &&
      element(view) !== undefined &&
      element(view) === element(result)
    );
  }

  /**
   * A VAR_INPUT ARRAY[*] view given an array whose elements are another C++
   * type of the same values: a TYPE alias of the view's elementary element
   * (`ARRAY OF MyInt` for `ARRAY[*] OF INT`, or the reverse) or a STRING of
   * another length. No C++ view of it exists: refused in every mode.
   */
  private refuseViewElementSpelling(
    inputName: string,
    view: AccessType,
    value: VariableExpression,
    scope: Scope,
  ): void {
    const declared = this.declaredVariableType(value, scope);
    if (declared === undefined) return;
    const arg = resolveAccessType(declared, value, this.accessLookup);
    if (arg === undefined || arg.arrayDimensions === undefined) return;
    if ((arg.referenceKind ?? "none") !== "none") return;
    if (arg.elementReferenceChain !== undefined) return;
    const want = this.writtenElementName(view);
    const have = arg.elementTypeName?.toUpperCase();
    if (want === undefined || have === undefined) return;
    const wantBase = canonicalElementaryName(this.aliasBase(want));
    const haveBase = canonicalElementaryName(this.aliasBase(have));
    if (wantBase !== haveBase || ELEMENTARY_TYPES[wantBase] === undefined) {
      return;
    }
    const spellingDiffers =
      canonicalElementaryName(want) !== canonicalElementaryName(have);
    const isString = wantBase === "STRING" || wantBase === "WSTRING";
    const defaultLength = this.features.has("string_default_80") ? 80 : 254;
    const length = (n: number | string | undefined): string =>
      String(n ?? defaultLength);
    const lengthDiffers =
      isString &&
      !spellingDiffers &&
      length(view.elementMaxLength ?? view.maxLength) !==
        length(arg.elementMaxLength);
    if (!spellingDiffers && !lengthDiffers) return;
    const describe = (name: string, n: number | string | undefined): string =>
      isString && n !== undefined ? `${name}(${n})` : name;
    this.addError(
      `VAR_INPUT '${inputName}' of type ARRAY[*] OF ${describe(want, view.elementMaxLength ?? view.maxLength)} cannot view an array of ${describe(have, arg.elementMaxLength)}: its elements are another C++ type; declare the array of ${describe(want, view.elementMaxLength ?? view.maxLength)} or pass a copy`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
  }

  /** The element type an ARRAY (inline, ARRAY[*] or an ARRAY TYPE through aliases) names, upper-cased. */
  private writtenElementName(t: AccessType): string | undefined {
    const vla = VLA_PARAM_NAME.exec(t.name);
    if (vla !== null) return vla[2]!.toUpperCase();
    if (t.arrayDimensions !== undefined)
      return t.elementTypeName?.toUpperCase();
    let name = t.name.toUpperCase();
    for (let depth = 0; depth < 32; depth++) {
      const current = name;
      const def =
        this.ast?.types.find((td) => td.name.toUpperCase() === current)
          ?.definition ??
        this.symbolTables.lookupType(current)?.declaration?.definition;
      if (def?.kind === "ArrayDefinition") {
        return def.elementType.name.toUpperCase();
      }
      if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
        return undefined;
      }
      name = def.name.toUpperCase();
    }
    return undefined;
  }

  /** The elementary type a subrange TYPE (through aliases) restricts; `name` otherwise. */
  private subrangeBase(name: string): string {
    let upper = name.toUpperCase();
    for (let depth = 0; depth < 32; depth++) {
      const current = upper;
      const def = this.ast?.types.find(
        (t) => t.name.toUpperCase() === current,
      )?.definition;
      if (def?.kind === "SubrangeDefinition") {
        upper = canonicalElementaryName(this.aliasBase(def.baseType.name));
        continue;
      }
      return upper;
    }
    return upper;
  }

  /**
   * The array shape of a declared type (inline, ARRAY[*], or a TYPE of an
   * ARRAY with constant bounds, through aliases), an elementary type as a
   * scalar, or undefined when it is neither or cannot be told.
   */
  private bindingShapeOf(t: AccessType): ArrayShape | undefined {
    const vla = VLA_PARAM_NAME.exec(t.name);
    if (vla !== null) {
      return {
        kind: "array",
        rank: Number(vla[1]),
        ...this.elementKey(t.elementReferenceChain ?? [], vla[2]!),
      };
    }
    if (t.arrayDimensions !== undefined) {
      if (t.elementTypeName === undefined) return undefined;
      return {
        kind: "array",
        rank: t.arrayDimensions.length,
        dims: t.arrayDimensions,
        ...this.elementKey(t.elementReferenceChain ?? [], t.elementTypeName),
      };
    }
    let name = t.name.toUpperCase();
    for (let depth = 0; depth < 32; depth++) {
      const current = name;
      const def =
        this.ast?.types.find((td) => td.name.toUpperCase() === current)
          ?.definition ??
        this.symbolTables.lookupType(current)?.declaration?.definition;
      if (def?.kind === "ArrayDefinition") {
        const element = def.elementType;
        const elementChain =
          element.referenceChain ??
          (element.referenceKind !== undefined &&
          element.referenceKind !== "none"
            ? [element.referenceKind]
            : []);
        const key = this.elementKey(elementChain, element.name);
        if (def.dimensions.some((d) => d.isVariableLength)) return undefined;
        const dims: Array<{ start: number; end: number }> = [];
        for (const d of def.dimensions) {
          const start =
            d.start === undefined
              ? undefined
              : this.constantIntegerValue(d.start);
          const end =
            d.end === undefined ? undefined : this.constantIntegerValue(d.end);
          if (start === undefined || end === undefined) return undefined;
          dims.push({ start: Number(start), end: Number(end) });
        }
        return { kind: "array", rank: dims.length, dims, ...key };
      }
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        (def.referenceKind ?? "none") !== "none"
      ) {
        break;
      }
      name = def.name.toUpperCase();
    }
    const base = canonicalElementaryName(this.aliasBase(t.name));
    if (ELEMENTARY_TYPES[base] === undefined) return undefined;
    return {
      kind: "scalar",
      text: describeReferenceShape({
        chain: [],
        base: t.name,
        ...(t.maxLength !== undefined ? { length: t.maxLength } : {}),
      }),
    };
  }

  /**
   * An array element's reference levels and base type, a single-level
   * POINTER TO alias read as its target (`PINT` is `POINTER TO INT`) and an
   * elementary alias as its base.
   */
  private elementKey(
    chain: readonly ReferenceKind[],
    name: string,
  ): { chain: ReferenceKind[]; base: string } {
    let levels = [...chain];
    let base = name.toUpperCase();
    if (levels.length === 0) {
      const def =
        this.ast?.types.find((td) => td.name.toUpperCase() === base)
          ?.definition ??
        this.symbolTables.lookupType(base)?.declaration?.definition;
      if (
        def?.kind === "TypeReference" &&
        def.arrayDimensions === undefined &&
        def.referenceKind === "pointer_to" &&
        (def.referenceChain?.length ?? 1) === 1
      ) {
        levels = ["pointer_to"];
        base = def.name.toUpperCase();
      }
    }
    return {
      chain: levels,
      base: canonicalElementaryName(this.aliasBase(base)),
    };
  }

  /** VAR_INPUT, VAR_IN_OUT and VAR_OUTPUT of a user or library FUNCTION, in order. */
  private calledFunctionParameters(
    name: string,
  ): Array<{ name: string; type: AccessType; output: boolean }> | undefined {
    // A bare call of a method of this FB, its bases or this PROGRAM reaches
    // the method, not a FUNCTION of its name.
    const userFn = this.ownMethod(name) ?? this.findUserFunction(name);
    if (userFn) {
      return userFn.varBlocks
        .filter(
          (b) =>
            b.blockType === "VAR_INPUT" ||
            b.blockType === "VAR_IN_OUT" ||
            b.blockType === "VAR_OUTPUT",
        )
        .flatMap((b) =>
          b.declarations.flatMap((d) =>
            d.names.map((n) => ({
              name: n,
              type: d.type as AccessType,
              output: b.blockType === "VAR_OUTPUT",
            })),
          ),
        );
    }
    const fn = this.symbolTables.lookupFunction(name);
    if (fn === undefined || fn.libraryName === STD_FUNCTIONS_LIBRARY) {
      return undefined;
    }
    const params: Array<{ name: string; type: AccessType; output: boolean }> =
      [];
    for (const p of fn.parameters) {
      const type = (p.declaration as VarDeclaration | undefined)?.type;
      if (type === undefined) return undefined;
      params.push({
        name: p.name,
        type,
        output: p.isOutput && !p.isInput && !p.isInOut,
      });
    }
    return params;
  }

  /**
   * `o => v` with a REF_TO output `o` of type `declared`: `v` must be a REF_TO
   * of the same target (a derived FB only when `allowDerived`) or a 64-bit
   * integer. `producer` and `outputText` word the diagnostics; `outputText`
   * defaults to the output's alias-expanded shape.
   */
  private checkRefToOutputCapture(
    declared: AccessType,
    base: string,
    value: VariableExpression,
    scope: Scope,
    producer: string,
    allowDerived: boolean,
    outputText?: string,
  ): void {
    const target = this.declaredReferenceShape(value, scope);
    const targetShape =
      target === undefined ? undefined : this.aliasExpandedShape(target);
    const outShape = this.aliasExpandedShape(
      referenceShapeOf(declared) ?? { chain: ["ref_to"], base },
    );
    if (targetShape !== undefined && targetShape.chain[0] === "ref_to") {
      if (!this.sameReferenceShape(targetShape, outShape, allowDerived)) {
        this.addError(
          `Cannot assign ${describeReferenceShape(outShape)} to ${describeReferenceShape(targetShape)}: ${producer} REF_TO output can only be captured into a REF_TO of its declared type`,
          value.sourceSpan.startLine,
          value.sourceSpan.startCol,
          value.sourceSpan.file,
        );
      }
      return;
    }
    const t = value.resolvedType;
    const name =
      t?.typeKind === "elementary"
        ? this.aliasBase(typeNameUtil(t))
        : undefined;
    const composite =
      name === undefined ||
      this.isKnownCompositeType(name) ||
      isStringBase(name) ||
      (targetShape !== undefined && targetShape.chain.length > 0);
    if (composite) {
      this.addError(
        `Cannot assign ${outputText ?? describeReferenceShape(outShape)} to '${value.name}': ${producer} REF_TO output needs a REF_TO variable or a 64-bit integer`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
    }
  }

  /** A plain type naming (through aliases) a REF_TO: `RI` of `TYPE RI : REF_TO DINT`. */
  private isRefToAliasType(type: AccessType): boolean {
    if ((type.referenceKind ?? "none") !== "none") return false;
    if (type.arrayDimensions !== undefined) return false;
    return (
      this.aliasExpandedShape({ chain: [], base: type.name }).chain[0] ===
      "ref_to"
    );
  }

  /**
   * `o => v` with `o` of a REF_TO alias type: `v` must be a REF_TO (or an
   * alias of one) of the same target; an integer cannot take it (no copy).
   */
  private checkRefToAliasCapture(
    declared: AccessType,
    value: VariableExpression,
    scope: Scope,
    producer: string,
    allowDerived: boolean,
  ): void {
    const target = this.declaredReferenceShape(value, scope);
    const shape =
      target === undefined ? undefined : this.aliasExpandedShape(target);
    if (shape?.chain[0] !== "ref_to") {
      this.addError(
        `Cannot assign ${declared.name} to '${value.name}': ${producer} output of the REF_TO type ${declared.name} can only be captured into a REF_TO of its target`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return;
    }
    this.checkRefToOutputCapture(
      declared,
      declared.name,
      value,
      scope,
      producer,
      allowDerived,
    );
  }

  /** One output binding (see checkOutputBindings). */
  private checkOutputBinding(
    param: AccessType,
    arg: Argument,
    scope: Scope,
  ): void {
    const value = arg.value;
    if (value.kind !== "VariableExpression") return;
    // A POINTER TO ARRAY carries the pointee's dimensions; a plain ARRAY is checked by refuseArrayBinding
    if (
      param.arrayDimensions !== undefined &&
      param.referenceKind !== "pointer_to"
    ) {
      return;
    }
    // Bound by C++ reference to the caller's REFERENCE TO's target: fails g++
    if (
      param.referenceKind === "reference_to" ||
      this.isReferenceToAlias(param as TypeReference)
    ) {
      this.addError(
        `Cannot capture '${value.name}' from a REFERENCE TO output: a function or method's REFERENCE TO output cannot be captured with =>; declare it REF_TO or POINTER TO`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return;
    }
    // A TYPE alias of a REF_TO (`o : RI`) is captured as the REF_TO it names
    if (this.isRefToAliasType(param)) {
      this.checkRefToAliasCapture(
        param,
        value,
        scope,
        "a function or method's",
        false,
      );
      return;
    }
    if (param.referenceKind !== undefined && param.referenceKind !== "none") {
      if (param.referenceKind === "pointer_to") {
        // The output binds by C++ reference: only a POINTER TO of the exact type builds.
        const target = this.declaredReferenceShape(value, scope);
        const targetShape =
          target === undefined ? undefined : this.aliasExpandedShape(target);
        const paramShape = this.aliasExpandedShape(
          referenceShapeOf(param) ?? {
            chain: ["pointer_to"],
            base: param.name,
          },
        );
        const paramKey = this.outputPointerKey(param);
        const valueType = this.selectionAccessType(value, scope);
        const targetKey =
          valueType === undefined
            ? undefined
            : this.outputPointerKey(valueType);
        const arrays =
          paramKey?.includes("ARRAY[") === true ||
          targetKey?.includes("ARRAY[") === true;
        // Array pointees have no reference shape: compare the declared types as text
        const arrayMismatch =
          arrays &&
          paramKey !== undefined &&
          targetKey !== undefined &&
          paramKey !== targetKey;
        const shapeMismatch =
          !arrays &&
          targetShape !== undefined &&
          targetShape.chain.length > 0 &&
          (targetShape.chain[0] !== "pointer_to" ||
            !this.sameReferenceShape(targetShape, paramShape, false));
        if (arrayMismatch || shapeMismatch) {
          const from = arrayMismatch
            ? paramKey
            : describeReferenceShape(paramShape);
          const to =
            arrayMismatch || targetShape === undefined
              ? targetKey
              : describeReferenceShape(targetShape);
          this.addError(
            `Cannot assign ${from} to ${to}: a function or method's POINTER TO output can only be captured into a POINTER TO of its declared type`,
            value.sourceSpan.startLine,
            value.sourceSpan.startCol,
            value.sourceSpan.file,
          );
        }
        return;
      }
      if (param.referenceKind === "ref_to") {
        // No derived FB: the output binds by C++ reference, so only the exact type builds.
        this.checkRefToOutputCapture(
          param,
          param.name,
          value,
          scope,
          "a function or method's",
          false,
        );
      }
      return;
    }
    const sym = scope.lookup(value.name);
    if (sym?.kind === "constant") {
      this.addError(
        `Cannot assign to CONSTANT variable '${value.name}'`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
      return;
    }
    // A bit, a dereference or a REFERENCE TO cannot bind the output's reference.
    const steps =
      value.accessChain?.map((st) => (st.kind === "field" ? st.name : "")) ??
      value.fieldAccess;
    const indirect =
      /^\d+$/.test(steps[steps.length - 1] ?? "") ||
      value.isDereference ||
      value.accessChain?.some((st) => st.kind === "dereference") === true ||
      (sym?.kind === "variable" &&
        !this.hasMemberAccess(value) &&
        (sym.declaration as VarDeclaration | undefined)?.type.referenceKind ===
          "reference_to");
    const bound = indirect ? undefined : this.boundAccessType(value, scope);
    const boundName = bound?.name;
    const paramType = this.resolveNamedType(param.name);
    const boundType =
      boundName === undefined
        ? (value.resolvedType ?? this.dereferencedValueType(value, scope))
        : this.resolveNamedType(boundName);
    // An ARRAY[*] output is a view: it binds whatever array the access reaches
    if (indirect && !param.name.startsWith("__VLA_")) arg.inOutCopy = true;
    if (boundType === undefined) return;
    delete arg.ltimeIntoTime;
    const output: VariableExpression = {
      kind: "VariableExpression",
      sourceSpan: value.sourceSpan,
      name: param.name,
      fieldAccess: [],
      subscripts: [],
      isDereference: false,
      resolvedType: paramType,
    };
    // An LTIME output captured into a TIME: converted through a copy, a warning by default
    const ltimeIntoTime =
      boundType.typeKind === "elementary" &&
      paramType?.typeKind === "elementary" &&
      this.elementaryAliasName((boundType as ElementaryType).name) === "TIME" &&
      this.elementaryAliasName((paramType as ElementaryType).name) === "LTIME";
    if (ltimeIntoTime) this.ltimeCaptures.add(output);
    this.syntheticOutputs.add(output);
    this.validateAssignment(boundType, paramType, value, output);
    if (ltimeIntoTime && !this.strict && !this.inOutErrors) {
      arg.ltimeIntoTime = true;
      arg.inOutCopy = true;
      return;
    }
    if (bound === undefined || boundName === undefined) return;
    const paramKey = this.storageKey(param.name);
    const boundKey = this.storageKey(boundName);
    if (
      (paramKey !== undefined &&
        boundKey !== undefined &&
        paramKey !== boundKey) ||
      this.defaultStringIntoSized(param, bound)
    ) {
      arg.inOutCopy = true;
    }
  }

  /** A STRING or WSTRING output of the default length bound to one declared with a length. */
  private defaultStringIntoSized(
    param: AccessType,
    bound: AccessType,
  ): boolean {
    const p = this.aliasBase(param.name);
    if ((p !== "STRING" && p !== "WSTRING") || param.maxLength !== undefined) {
      return false;
    }
    return (
      this.aliasBase(bound.name) === p &&
      bound.maxLength !== undefined &&
      String(bound.maxLength) !== "254"
    );
  }

  /** The declared type of a bound variable, a member or THIS.x one. */
  private boundAccessType(
    value: VariableExpression,
    scope: Scope,
  ): AccessType | undefined {
    const root = value.name.toUpperCase();
    if (root === "THIS" || root === "SUPER") {
      const field = value.fieldAccess[0];
      if (
        this.currentFBName === undefined ||
        value.fieldAccess.length !== 1 ||
        field === undefined ||
        value.subscripts.length > 0 ||
        value.accessChain?.some((s) => s.kind !== "field") === true
      ) {
        return undefined;
      }
      const owner =
        root === "THIS"
          ? this.currentFBName
          : this.ast?.functionBlocks.find(
              (f) => f.name.toUpperCase() === this.currentFBName!.toUpperCase(),
            )?.extends;
      const name =
        owner === undefined
          ? undefined
          : this.resolveFieldTypeAnywhere(this.aliasBase(owner), field);
      return name === undefined ? undefined : { name, referenceKind: "none" };
    }
    const sym = scope.lookup(value.name);
    if (sym?.kind !== "variable") return undefined;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return undefined;
    const type = this.hasMemberAccess(value)
      ? resolveAccessType(declared.type, value, this.accessLookup)
      : declared.type;
    if (
      type === undefined ||
      type.arrayDimensions !== undefined ||
      (type.referenceKind !== undefined && type.referenceKind !== "none")
    ) {
      return undefined;
    }
    return type;
  }

  /**
   * The C++ storage of an elementary type, or undefined for any other (a
   * STRING keeps its own copy rule): an alias is stored as its base's raw
   * value, not as the base's IEC variable type.
   */
  private storageKey(name: string): string | undefined {
    const base = this.aliasBase(name);
    if (ELEMENTARY_TYPES[base] === undefined) {
      // A type a library declares (`TYPE LU : USINT` of a -L library): its
      // manifest gives no base, so it is its own storage.
      const resolved = this.symbolTables.lookupType(base)?.resolvedType;
      return resolved?.typeKind === "elementary" ? `lib:${base}` : undefined;
    }
    if (base === "STRING" || base === "WSTRING") return undefined;
    const storage = INTEGER_STORAGE[base] ?? TEMPORAL_STORAGE[base] ?? base;
    return `${base === name.toUpperCase() ? "iec" : "raw"}:${storage}`;
  }

  /** A type name through aliases and subranges (`TYPE SR : INT (0..10)` is INT). */
  private ordinalBase(name: string): string {
    let upper = this.aliasBase(name);
    for (let i = 0; i < 32; i++) {
      const current = upper;
      const def = this.ast?.types.find(
        (td) => td.name.toUpperCase() === current,
      )?.definition;
      if (def?.kind !== "SubrangeDefinition") return upper;
      upper = this.aliasBase(def.baseType.name);
    }
    return upper;
  }

  /**
   * Type each NOT of an untyped constant in `value` from the type the context
   * expects of it. True when `value` itself is such a NOT, now typed.
   */
  private typeNotFromExpected(
    value: Expression,
    expected: IECType | string | undefined,
  ): boolean {
    if (expected === undefined) return false;
    const name =
      typeof expected === "string" ? expected : typeNameUtil(expected);
    typeUntypedNot(value, this.aliasBase(name).toUpperCase());
    return untypedNotTarget(value) !== undefined;
  }

  /**
   * Type the NOTs of an initial value from its declared type, element by
   * element through ARRAY and STRUCT initialisers.
   */
  private typeInitializerNots(
    type: AccessType | undefined,
    value: Expression,
  ): void {
    if (
      !this.ast ||
      !type ||
      type.referenceKind !== "none" ||
      type.referenceChain !== undefined
    ) {
      return;
    }
    if (value.kind === "ArrayLiteralExpression") {
      const element: AccessType | undefined =
        type.arrayDimensions !== undefined
          ? type.elementTypeName !== undefined &&
            type.elementReferenceChain === undefined
            ? { name: type.elementTypeName, referenceKind: "none" }
            : undefined
          : resolveArrayElementAccessType(type.name, this.ast);
      for (const e of value.elements) this.typeInitializerNots(element, e);
      return;
    }
    if (type.arrayDimensions !== undefined) return;
    if (value.kind !== "StructInitializerExpression") {
      this.typeNotFromExpected(value, type.name);
      return;
    }
    const upper = this.aliasBase(type.name);
    for (const el of value.elements) {
      const field = resolveFieldDeclaration(upper, el.name, this.ast);
      if (field) this.typeInitializerNots(field.type, el.value);
    }
  }

  /** The type `p^` designates, for a pointer or REF_TO variable `p`. */
  private dereferencedType(
    target: Expression,
    scope: Scope,
  ): string | undefined {
    if (
      target.kind !== "VariableExpression" ||
      !target.isDereference ||
      target.fieldAccess.length > 0 ||
      target.subscripts.length > 0 ||
      (target.accessChain !== undefined &&
        (target.accessChain.length !== 1 ||
          target.accessChain[0]!.kind !== "dereference"))
    ) {
      return undefined;
    }
    const sym = scope.lookup(target.name);
    if (sym?.kind !== "variable") return undefined;
    const type = (sym.declaration as VarDeclaration | undefined)?.type;
    return type !== undefined &&
      (type.referenceKind === "pointer_to" ||
        type.referenceKind === "ref_to") &&
      type.referenceChain === undefined &&
      type.arrayDimensions === undefined
      ? type.name
      : undefined;
  }

  private aliasBase(name: string): string {
    let upper = name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = upper;
      // This compile's TYPE, else a library's alias (archives with `baseType`).
      const def =
        this.ast?.types.find((td) => td.name.toUpperCase() === current)
          ?.definition ?? this.libraryAliasDefinition(current);
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        (def.referenceKind !== undefined && def.referenceKind !== "none")
      ) {
        return upper;
      }
      upper = def.name.toUpperCase();
    }
    return upper;
  }

  /** The elementary type an alias stands for (upper-cased), else the name upper-cased. */
  private elementaryAliasName(name: string): string {
    const base = canonicalElementaryName(this.aliasBase(name));
    return ELEMENTARY_TYPES[base] !== undefined ? base : name.toUpperCase();
  }

  /** A library type's alias definition, when it records its base; undefined otherwise. */
  private libraryAliasDefinition(name: string): TypeReference | undefined {
    if (!this.symbolTables.globalScope.definedByLibrary(name)) return undefined;
    const def = this.symbolTables.lookupType(name)?.declaration?.definition;
    return def?.kind === "TypeReference" && def.name.toUpperCase() !== name
      ? def
      : undefined;
  }

  /** `name` (upper case) is an enumeration TYPE: this compile's, else a library's. */
  private isEnumerationTypeName(name: string): boolean {
    const def =
      this.ast?.types.find((td) => td.name.toUpperCase() === name)
        ?.definition ??
      this.symbolTables.lookupType(name)?.declaration?.definition;
    return def?.kind === "EnumDefinition";
  }

  /**
   * An alias-typed variable is not stored as its base type, so compile cannot
   * bind a REFERENCE TO to it yet: mark it for compile to refuse (analysis accepts).
   */
  private markAliasReferenceBinding(
    target: { chain: ReferenceKind[]; base: string },
    source: { chain: ReferenceKind[]; base: string },
    value: VariableExpression,
  ): void {
    if (source.chain.length !== 0) return;
    const alias = source.base.toUpperCase();
    if (this.aliasBase(alias) === alias) return;
    // An alias of a subrange is held as the subrange is: a reference to that subrange binds it
    const subrange = this.subrangeThroughAliases(alias);
    if (
      subrange !== undefined &&
      target.chain.length === 1 &&
      this.subrangeThroughAliases(target.base) === subrange
    ) {
      return;
    }
    // An elementary alias's variable is held raw: a reference binds it as its base's (`iec_var_at`)
    if (
      subrange === undefined &&
      target.chain.length === 1 &&
      this.subrangeThroughAliases(target.base) === undefined &&
      REFERABLE_ALIAS_BASES.has(canonicalElementaryName(this.aliasBase(alias)))
    ) {
      return;
    }
    // An enumeration alias's variable is the enumeration's IEC_ENUM_Var, which a reference to either binds
    const base = this.aliasBase(alias);
    if (
      target.chain.length === 1 &&
      this.aliasBase(target.base) === base &&
      this.isEnumerationTypeName(base)
    ) {
      return;
    }
    value.aliasReferenceBinding = `binding a ${describeReferenceShape(target)} to a variable of alias type '${alias}' is not supported yet`;
  }

  /**
   * The subrange TYPE `name` is, upper case, through aliases: this unit's, or a
   * library's whose archive records its lower bound; undefined for any other.
   */
  private subrangeThroughAliases(name: string): string | undefined {
    let upper = name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = upper;
      const local = this.ast?.types.find(
        (td) => td.name.toUpperCase() === current,
      )?.definition;
      if (local?.kind === "SubrangeDefinition") return upper;
      if (
        local === undefined &&
        this.symbolTables.globalScope.definedByLibrary(upper) &&
        this.symbolTables.lookupType(upper)?.declaration?.librarySubrange ===
          true
      ) {
        return upper;
      }
      const def = local ?? this.libraryAliasDefinition(upper);
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        (def.referenceKind !== undefined && def.referenceKind !== "none")
      ) {
        return undefined;
      }
      upper = def.name.toUpperCase();
    }
    return undefined;
  }

  /** Why a variable of declared type `name` cannot back a REFERENCE TO of another name. */
  private referenceMismatchReason(name: string): string {
    const upper = name.toUpperCase();
    const def = this.ast?.types.find(
      (td) => td.name.toUpperCase() === upper,
    )?.definition;
    if (def?.kind === "SubrangeDefinition") {
      return ": writes through the reference would not be checked against the subrange";
    }
    return "";
  }

  /** A type a REFERENCE TO argument check can compare: known, or a TYPE declared here. */
  private isReferableType(name: string): boolean {
    if (this.isExactlyKnownType(name)) return true;
    const upper = name.toUpperCase();
    return (
      (this.ast?.types.some((td) => td.name.toUpperCase() === upper) ??
        false) ||
      // A library alias whose archive records its base (`TS : STRING(20)`)
      this.libraryAliasDefinition(upper) !== undefined
    );
  }

  /** Arguments bound to an interface-typed input are checked like an assignment. */
  private validateInterfaceArguments(
    inputs: CallInput[] | undefined,
    args: readonly Argument[],
  ): void {
    if (!inputs) return;
    stripEnEno([...args]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (!input || input.inOut || !this.isInterfaceDeclType(input.type)) {
        return;
      }
      this.checkInterfaceValue(
        input.type.name,
        arg.value.resolvedType,
        arg.value,
      );
    });
  }

  /**
   * Check if an expression is an untyped numeric literal (no explicit type prefix).
   * These are polymorphic and can be assigned to any compatible numeric type.
   */
  private isUntypedNumericLiteral(expr: Expression): boolean {
    if (expr.kind !== "LiteralExpression") return false;
    // If there's an explicit type prefix (e.g., DINT#42), it's not polymorphic
    if (expr.typePrefix) return false;
    return (
      expr.literalType === "INT" ||
      expr.literalType === "REAL" ||
      expr.literalType === "BOOL"
    );
  }

  /**
   * A REF_TO T holds only a reference to a T (IEC 61131-3), so the declared
   * reference levels and target type must match exactly.
   *
   * Only a REF_TO target is checked, and only when both sides are fully known:
   * POINTER TO keeps its CODESYS cross-type assignment, REFERENCE TO assigns
   * through the reference, and an alias or unknown type is left to the
   * general check.
   */
  /** `p := q` where both declare the same reference levels and `q`'s FB derives from `p`'s. */
  private derivedReferenceStore(
    target: Expression,
    value: Expression,
  ): boolean {
    // An output binding's value is a temporary named after the formal
    if (this.syntheticOutputs.has(value)) return false;
    const scope = this.lastResolvedScope;
    if (scope === undefined) return false;
    const t = this.declaredReferenceShape(unparenthesized(target), scope);
    const valueExpr = unparenthesized(value);
    const v = this.declaredReferenceShape(valueExpr, scope);
    // A synthetic output binding carries the formal's type: the caller symbol
    // of the same name must not decide it
    if (valueExpr.kind === "VariableExpression") {
      const resolved = valueExpr.resolvedType;
      if (
        resolved?.typeKind !== "elementary" ||
        v === undefined ||
        this.aliasBase((resolved as ElementaryType).name).toUpperCase() !==
          this.aliasBase(v.base).toUpperCase()
      ) {
        return false;
      }
    }
    return (
      t !== undefined &&
      v !== undefined &&
      t.chain.length === 1 &&
      (t.chain[0] === "ref_to" || t.chain[0] === "pointer_to") &&
      v.chain.length === 1 &&
      v.chain[0] === t.chain[0] &&
      this.fbReferenceDerived(t.base, v.base)
    );
  }

  private validateReferenceAssignment(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): void {
    let t = this.declaredReferenceShape(target, scope);
    if (t !== undefined && t.chain.length === 0) {
      const expanded = this.aliasExpandedShape(t);
      if (expanded.chain.length > 0) t = expanded;
    }
    if (t) this.validateReferenceValue(t, value, scope);
  }

  /**
   * `p := ADR(x)`: an address (__XWORD) into a POINTER TO of any target type.
   * The checker types `p` as its target type, which a STRUCT, UNION or FB
   * target would refuse; an elementary one already accepts __XWORD.
   */
  private isAddressIntoPointer(
    target: Expression,
    valueType: IECType | undefined,
    scope: Scope,
  ): boolean {
    if (valueType?.typeKind !== "elementary") return false;
    if ((valueType as ElementaryType).name.toUpperCase() !== "__XWORD") {
      return false;
    }
    return (
      this.declaredReferenceShape(target, scope)?.chain[0] === "pointer_to"
    );
  }

  /**
   * `r := ADR(x)` into a REF_TO: taken as `REF(x)` and checked by the
   * referenced type alone (validateReferenceValue); the checker types `r` as
   * that type, which a STRUCT or FB target would refuse as a value.
   */
  private isAddressIntoRefTo(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): boolean {
    const inner = unparenthesized(value);
    if (
      inner.kind !== "FunctionCallExpression" ||
      inner.functionName.toUpperCase() !== "ADR" ||
      this.findUserFunction("ADR") !== undefined
    ) {
      return false;
    }
    const declared = this.declaredReferenceShape(target, scope);
    if (declared === undefined) return false;
    const shape =
      declared.chain.length === 0
        ? this.aliasExpandedShape(declared)
        : declared;
    return shape.chain[0] === "ref_to";
  }

  /** An address operand of `+` / `-`: ADR(), a POINTER TO or REF_TO itself, or address arithmetic. */
  private isAddressOperand(expr: Expression, scope: Scope): boolean {
    if (expr.kind === "ParenthesizedExpression") {
      return this.isAddressOperand(expr.expression, scope);
    }
    if (expr.kind === "BinaryExpression")
      return expr.addressArithmetic === true;
    if (isAddressOf(expr) && !this.isUserAdrCall(expr)) return true;
    return this.isReferenceItself(expr, scope);
  }

  /** A call of a user FUNCTION named ADR: a value, not an address. */
  private isUserAdrCall(expr: Expression): boolean {
    return (
      expr.kind === "FunctionCallExpression" &&
      expr.functionName.toUpperCase() === "ADR" &&
      this.findUserFunction("ADR") !== undefined
    );
  }

  /**
   * An address itself: ADR(), REF(), a POINTER TO or REF_TO variable, or one
   * offset by + or - an integer. A difference of two addresses is a byte
   * count, not an address, and neither is arithmetic on one.
   */
  private isAddressValue(expr: Expression, scope: Scope): boolean {
    if (expr.kind === "ParenthesizedExpression") {
      return this.isAddressValue(expr.expression, scope);
    }
    if (expr.kind === "BinaryExpression") {
      if (expr.addressArithmetic !== true) return false;
      const left = this.isAddressValue(expr.left, scope);
      const right = this.isAddressValue(expr.right, scope);
      return expr.operator === "-" ? left && !right : left !== right;
    }
    if (isAddressOf(expr) && !this.isUserAdrCall(expr)) return true;
    return this.isReferenceItself(expr, scope);
  }

  /**
   * `EQ(NULL, 0)`, `MAX(NULL, 0)`: NULL is no number a standard comparison
   * function compares. True when refused. A pointer argument beside it keeps
   * its own refusal.
   */
  private refuseNullCompareArgument(
    expr: FunctionCallExpression,
    scope: Scope,
  ): boolean {
    const name = expr.functionName.toUpperCase();
    if (
      !NULL_REFUSING_FUNCTIONS.has(name) ||
      expr.instance !== undefined ||
      !this.isStandardFunctionName(name) ||
      this.findUserFunction(name) !== undefined ||
      this.ownMethod(name) !== undefined
    ) {
      return false;
    }
    const isNull = (e: Expression): boolean => {
      const v = unparenthesized(e);
      return v.kind === "LiteralExpression" && v.literalType === "NULL";
    };
    const args = stripEnEno([...expr.arguments]);
    const arg = args.find((a) => isNull(a.value));
    if (arg === undefined) return false;
    if (
      args.some(
        (a) =>
          !isNull(a.value) &&
          this.pointerOperandInfo(unparenthesized(a.value), scope).pointerish,
      )
    ) {
      return false;
    }
    this.addError(
      `NULL is not an argument of '${name}'; compare a pointer with NULL by = or <>`,
      arg.value.sourceSpan.startLine,
      arg.value.sourceSpan.startCol,
      arg.value.sourceSpan.file,
    );
    return true;
  }

  /**
   * `p = 1.5`, `ADR(x) > 'a'`, `p = TRUE`, `p < T#1s`: a pointer or an address
   * compares only with another address or an integer, not with a STRUCT or
   * FB either. True when refused. A POINTER TO variable beside a BOOL
   * variable (`p = b`) compares it as 0 or 1: a warning, an error under iec-3
   * and --strict.
   */
  private refuseAddressComparedWithValue(
    expr: BinaryExpression,
    leftType: IECType | undefined,
    rightType: IECType | undefined,
    scope: Scope,
  ): boolean {
    const typeOf = (e: Expression): IECType | undefined =>
      e === expr.left ? leftType : rightType;
    const user = (name: string): boolean =>
      this.findUserFunction(name) !== undefined ||
      this.ownMethod(name) !== undefined;
    const isAddress = (e: Expression): boolean => {
      if (
        this.isReferenceValue(e, scope) ||
        this.isPointerAliasTarget(e, scope) ||
        addressSource(e, user, this.isPointerRead) !== undefined
      ) {
        return true;
      }
      // A call giving a pointer, where its resolved type keeps the shape
      const t = unparenthesized(e).resolvedType;
      if (
        t?.typeKind === "reference" &&
        !(t as ReferenceType).isImplicitDeref
      ) {
        return true;
      }
      return this.isPointerValued(e, scope);
    };
    // A value no address compares with (`1.5`, `st`, `f`): its type's name
    const valueName = (e: Expression): string | undefined => {
      const t = typeOf(e);
      const name =
        this.operandElementaryName(e, scope) ??
        (t?.typeKind === "elementary"
          ? canonicalElementaryName(this.aliasBase((t as ElementaryType).name))
          : undefined);
      if (name === undefined) return undefined;
      if (NON_ADDRESS_OPERANDS.test(name)) return name;
      return this.isStructType(name) ||
        this.isLibraryStructType(name) ||
        this.isFunctionBlockName(name)
        ? name
        : undefined;
    };
    for (const [a, b] of [
      [expr.left, expr.right],
      [expr.right, expr.left],
    ] as const) {
      if (!isAddress(a) || isAddress(b)) continue;
      const name = valueName(b);
      if (name === undefined) continue;
      const message = `A pointer or an address cannot be compared with ${name}; it compares only with another address or an integer`;
      const at = expr.sourceSpan;
      // `p = b` built (IEC_Ptr's operators take an integer); `ADR(x) = b` did not
      const pointerVariable =
        a === expr.left &&
        unparenthesized(a).kind === "VariableExpression" &&
        unparenthesized(b).kind !== "LiteralExpression";
      if (
        name === "BOOL" &&
        pointerVariable &&
        !this.strict &&
        !this.inOutErrors
      ) {
        this.addWarning(message, at.startLine, at.startCol, at.file);
        return false;
      }
      this.addError(message, at.startLine, at.startCol, at.file);
      return true;
    }
    return false;
  }

  /**
   * `GetP(a)`, `f.GetP()`, `f.PP`, `THIS`, `p * 2`, `SEL(c, p, q)`: a value of
   * POINTER TO or REF_TO type, though its expression type may be the target's.
   * A REFERENCE TO is read as its target, so it is not one.
   */
  private isPointerValued(e: Expression, scope: Scope): boolean {
    const v = unparenthesized(e);
    const info = this.pointerOperandInfo(v, scope);
    if (info.pointerish && info.chain[0] !== "reference_to") return true;
    const pointer = (t: AccessType | undefined): boolean => {
      const kind = t?.referenceChain?.[0] ?? t?.referenceKind ?? "none";
      return kind === "pointer_to" || kind === "ref_to";
    };
    switch (v.kind) {
      case "FunctionCallExpression":
      case "MethodCallExpression":
        return pointer(this.callResultType(v, scope));
      case "VariableExpression": {
        if (v.isDereference) return false;
        if (!this.hasMemberAccess(v)) {
          return (
            v.name.toUpperCase() === "THIS" && this.currentFBName !== undefined
          );
        }
        const declared = this.declaredVariableType(v, scope);
        return (
          declared !== undefined &&
          pointer(resolveAccessType(declared, v, this.memberOrPropertyLookup))
        );
      }
      case "BinaryExpression":
        return (
          POINTER_ARITHMETIC_OPS.has(v.operator) &&
          (this.isPointerValued(v.left, scope) ||
            this.isPointerValued(v.right, scope))
        );
      default:
        return false;
    }
  }

  /**
   * `rb = ro`, `rd = ADR(f)`, `rb = pb`, `EQ(rb, REF(i))`: a REF_TO compared
   * by = or <> with another REF_TO, a POINTER TO, ADR(...) or REF(...) whose
   * target is neither the same type (an alias of it, a subrange and its
   * base) nor a block derived from, or a base of, its own; an ARRAY of other
   * bounds or elements; or another number of reference levels
   * (`rb = REF(rb)`). Types C++ holds alike but IEC names apart
   * (`rdw = rud`, DWORD and UDINT) are refused, as `rdw := rud` is. Below the
   * first level the targets must be one C++ type. True when refused.
   */
  private refuseUnrelatedAddressComparison(
    expr: BinaryExpression,
    scope: Scope,
  ): boolean {
    if (this.refuseInterfaceVariableComparison(expr, scope)) return true;
    const left = this.comparedAddressShape(expr.left, scope);
    const right = this.comparedAddressShape(expr.right, scope);
    if (left === undefined || right === undefined) return false;
    if (left.chain[0] !== "ref_to" && right.chain[0] !== "ref_to") return false;
    const a = this.stringAliasResolved(left);
    const b = this.stringAliasResolved(right);
    const ka = this.comparedTargetKey(a);
    const kb = this.comparedTargetKey(b);
    if (ka === undefined || kb === undefined) return false;
    const inner = (s: ReferenceShape): string => s.chain.slice(1).join(" ");
    let related: boolean;
    if (a.chain.length !== b.chain.length || inner(a) !== inner(b)) {
      related = false;
    } else if (a.chain.length === 1) {
      related =
        ka.storage === kb.storage ||
        this.fbReferenceDerived(a.base, b.base) ||
        this.fbReferenceDerived(b.base, a.base);
    } else {
      related = ka.exact === kb.exact;
    }
    if (related && !stringLengthsDiffer(a, b)) return false;
    this.addError(
      `Cannot compare ${describeReferenceShape(a)} with ${describeReferenceShape(b)}: the targets are unrelated types`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    return true;
  }

  /**
   * The target of a compared address: `storage` is what a first-level
   * comparison needs alike (the IEC type, a subrange's base), `exact` the one
   * C++ type a deeper level needs (a subrange is held raw). Undefined when the
   * target is not known exactly (a library subrange, an interface, a
   * pointer-sized integer).
   */
  private comparedTargetKey(
    shape: ReferenceShape,
  ): { storage: string; exact: string } | undefined {
    if (shape.arrayKey !== undefined) {
      return { storage: shape.arrayKey, exact: shape.arrayKey };
    }
    const subrange = this.subrangeThroughAliases(shape.base);
    if (subrange !== undefined) {
      const base = this.subrangeBase(subrange).toUpperCase();
      if (ELEMENTARY_TYPES[base] === undefined) return undefined;
      const canonical = canonicalElementaryName(base).toUpperCase();
      return { storage: canonical, exact: `RAW ${canonical}` };
    }
    const name = this.aliasBase(shape.base);
    const array = this.arrayTargetKey(name);
    if (array !== undefined) return { storage: array, exact: array };
    if (!this.isExactlyKnownType(name)) return undefined;
    const canonical = canonicalElementaryName(name).toUpperCase();
    // A pointer-sized integer's width is the target's
    if (XWORD_NAMES.includes(canonical)) return undefined;
    return { storage: canonical, exact: canonical };
  }

  /**
   * `ARRAY[1..3] OF INT` for an ARRAY TYPE of this unit with literal bounds
   * and an elementary or STRING(n) element; undefined for anything else.
   */
  private arrayTargetKey(name: string): string | undefined {
    const upper = name.toUpperCase();
    const def = this.ast?.types.find(
      (t) => t.name.toUpperCase() === upper,
    )?.definition;
    if (def?.kind !== "ArrayDefinition") return undefined;
    if (accessLevels(def.elementType).length > 0) return undefined;
    const bounds = def.dimensions.map((d) => {
      const lo = literalBound(d.start);
      const hi = literalBound(d.end);
      return lo === undefined || hi === undefined ? undefined : `${lo}..${hi}`;
    });
    if (bounds.some((x) => x === undefined)) return undefined;
    const element = this.arrayElementKey(
      def.elementType.name,
      def.elementType.maxLength,
    );
    return element === undefined
      ? undefined
      : `ARRAY[${bounds.join(", ")}] OF ${element}`;
  }

  /** An array element's key for {@link arrayTargetKey}; undefined when not elementary. */
  private arrayElementKey(
    name: string,
    maxLength: number | string | undefined,
  ): string | undefined {
    // A subrange element may be held raw: not judged
    if (this.subrangeThroughAliases(name) !== undefined) return undefined;
    const base = this.stringAliasResolved({ chain: [], base: name });
    const upper = canonicalElementaryName(
      this.aliasBase(base.base),
    ).toUpperCase();
    if (ELEMENTARY_TYPES[upper] === undefined) return undefined;
    if (XWORD_NAMES.includes(upper)) return undefined;
    if (upper === "STRING" || upper === "WSTRING") {
      const length =
        base.length ??
        maxLength ??
        (this.features.has("string_default_80") ? undefined : 254);
      return typeof length === "number" ? `${upper}(${length})` : undefined;
    }
    return upper;
  }

  /**
   * `ritf = REF(itf)`, `rf <> REF(itf)`: REF of an interface variable points
   * at the variable, which only REF of another variable of that interface
   * compares with (C++ has no other comparison). True when refused.
   */
  private refuseInterfaceVariableComparison(
    expr: BinaryExpression,
    scope: Scope,
  ): boolean {
    // The interface of the variable REF(v) or ADR(v) takes the address of
    const interfaceOf = (e: Expression): string | undefined => {
      const inner = unparenthesized(e);
      let operand: Expression | undefined;
      if (inner.kind === "RefExpression") operand = inner.operand;
      else if (
        inner.kind === "FunctionCallExpression" &&
        isAdrCall(inner, this.findUserFunction("ADR") !== undefined)
      ) {
        operand = stripEnEno([...inner.arguments])[0]?.value;
      }
      const type =
        operand === undefined ? undefined : this.accessedType(operand, scope);
      return type !== undefined && this.isInterfaceDeclType(type)
        ? type.name.toUpperCase()
        : undefined;
    };
    const left = interfaceOf(expr.left);
    const right = interfaceOf(expr.right);
    if (left === right) return false;
    // ADR(itf) beside a REF_TO has its own check: only REF(itf) is judged here
    const isRef = (e: Expression): boolean =>
      unparenthesized(e).kind === "RefExpression";
    const leftRef = left !== undefined && isRef(expr.left);
    const rightRef = right !== undefined && isRef(expr.right);
    if (!leftRef && !rightRef) return false;
    const ref = unparenthesized(leftRef ? expr.left : expr.right);
    const other = leftRef ? expr.right : expr.left;
    if (
      (leftRef ? right : left) === undefined &&
      this.comparedAddressShape(other, scope) === undefined
    ) {
      return false;
    }
    if (this.interfaceAddressReported.has(ref)) return true;
    this.interfaceAddressReported.add(ref);
    this.addError(
      `REF of a variable of interface ${(leftRef ? left : right) ?? ""} cannot give a REF_TO: take REF of the FUNCTION_BLOCK instance, or use the interface variable itself`,
      ref.sourceSpan.startLine,
      ref.sourceSpan.startCol,
      ref.sourceSpan.file,
    );
    return true;
  }

  /**
   * The address an = or <> operand is: a REF_TO or POINTER TO variable,
   * member, call result or selection (any levels, aliases expanded),
   * `REF(x)`, or `ADR(x)` as a POINTER TO x's type; an inline ARRAY target
   * carries its key. Undefined for anything else and for an operand compared
   * as an integer (`SEL(c, ADR(x), ADR(y))`).
   */
  private comparedAddressShape(
    e: Expression,
    scope: Scope,
  ): ReferenceShape | undefined {
    const inner = unparenthesized(e);
    if (inner.addressInto !== undefined) return undefined;
    let operand: Expression | undefined;
    let level: ReferenceKind | undefined;
    if (inner.kind === "FunctionCallExpression") {
      // A selection whose ADR inputs were taken as integers yields an integer
      if (
        stripEnEno([...inner.arguments]).some(
          (a) => unparenthesized(a.value).addressInto !== undefined,
        )
      ) {
        return undefined;
      }
      if (isAdrCall(inner, this.findUserFunction("ADR") !== undefined)) {
        const args = stripEnEno([...inner.arguments]);
        if (args.length !== 1) return undefined;
        operand = args[0]!.value;
        level = "pointer_to";
      }
    } else if (inner.kind === "RefExpression") {
      operand = inner.operand;
      level = "ref_to";
    }
    if (operand !== undefined && level !== undefined) {
      const arrayKey = this.inlineArrayKey(operand, scope);
      if (arrayKey !== undefined) {
        return { chain: [level], base: arrayKey, arrayKey };
      }
      // `ADR(THIS)` is the own instance's address, as `ADR(THIS^)` is
      if (
        level === "pointer_to" &&
        isBareThis(operand) &&
        this.currentFBName !== undefined
      ) {
        return { chain: [level], base: this.currentFBName };
      }
      let target = this.declaredReferenceShape(operand, scope);
      if (target === undefined) return undefined;
      target = this.aliasExpandedShape(target);
      // REF / ADR of a REFERENCE TO takes its referent
      if (target.chain[0] === "reference_to") return undefined;
      return { ...target, chain: [level, ...target.chain] };
    }
    let shape = this.declaredReferenceShape(inner, scope);
    if (shape === undefined) return undefined;
    shape = this.aliasExpandedShape(shape);
    // A REFERENCE TO a pointer is read as that pointer
    const chain =
      shape.chain[0] === "reference_to" ? shape.chain.slice(1) : shape.chain;
    if (
      chain.length === 0 ||
      (chain[0] !== "ref_to" && chain[0] !== "pointer_to") ||
      chain.includes("reference_to")
    ) {
      return undefined;
    }
    return { ...shape, chain };
  }

  /**
   * `SEL(c, ADR(x), ADR(y))`, `MAX(ADR(x), xw)`: a standard selection whose
   * address operands were taken as integers (`markAddressValueArguments`), so
   * its result is an integer, not a pointer.
   */
  private selectsAddressBits(e: Expression): boolean {
    const v = unparenthesized(e);
    if (v.kind !== "FunctionCallExpression") return false;
    const args = passThroughArguments(
      v,
      (n) => this.findUserFunction(n) !== undefined,
    );
    return (
      args !== undefined &&
      ADDRESS_VALUE_FUNCTIONS.has(v.functionName.toUpperCase()) &&
      args.some(
        (a) => a.addressInto !== undefined || this.selectsAddressBits(a),
      )
    );
  }

  /** `ARRAY[1..4] OF INT` for a variable of an inline ARRAY with literal bounds. */
  private inlineArrayKey(e: Expression, scope: Scope): string | undefined {
    const type = this.accessedType(e, scope);
    if (
      type?.arrayDimensions === undefined ||
      type.elementTypeName === undefined ||
      type.elementReferenceChain !== undefined ||
      (type.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    const element = this.arrayElementKey(
      type.elementTypeName,
      type.elementMaxLength,
    );
    if (element === undefined) return undefined;
    const bounds = type.arrayDimensions
      .map((d) => `${d.start}..${d.end}`)
      .join(", ");
    return `ARRAY[${bounds}] OF ${element}`;
  }

  /** Whether `expr` denotes a POINTER TO or REF_TO variable, not its target. */
  /**
   * `lw = ADR(x)`, `ps > 0`: an address compared with an integer is compared
   * as a 64-bit integer (`p = 0` / `p <> 0` stay a NULL test of the pointer).
   */
  private markAddressComparison(expr: BinaryExpression, scope: Scope): void {
    const user = (name: string): boolean =>
      this.findUserFunction(name) !== undefined;
    const isAddress = (e: Expression): boolean =>
      this.isReferenceItself(e, scope) ||
      this.isPointerAliasTarget(e, scope) ||
      addressSource(e, user, this.isPointerRead) !== undefined;
    const equality = expr.operator === "=" || expr.operator === "<>";
    // `SEL(c, ADR(x), ADR(y)) = ADR(x)`: the selection yields an integer, so both sides compare at width
    if (
      isAddress(expr.left) &&
      isAddress(expr.right) &&
      (this.selectsAddressBits(expr.left) ||
        this.selectsAddressBits(expr.right))
    ) {
      expr.left.addressInto ??= "LWORD";
      expr.right.addressInto ??= "LWORD";
      return;
    }
    for (const [a, b] of [
      [expr.left, expr.right],
      [expr.right, expr.left],
    ] as const) {
      if (!isAddress(a) || isAddress(b)) continue;
      // A __XWORD variable already holds an address: compare the two at width
      const xword = (e: Expression): boolean => {
        const t = e.resolvedType;
        return (
          t?.typeKind === "elementary" &&
          XWORD_NAMES.includes(this.aliasBase((t as ElementaryType).name))
        );
      };
      if (xword(b)) {
        a.addressInto ??= "LWORD";
        b.addressInto ??= "LWORD";
        continue;
      }
      // A POINTER TO variable on the left compares with an integer as it is (IEC_Ptr's operators).
      if (
        a === expr.left &&
        addressSource(a, user, this.isPointerRead) === undefined &&
        (this.declaredReferenceShape(a, scope)?.chain[0] === "pointer_to" ||
          this.isPointerAliasTarget(a, scope))
      ) {
        continue;
      }
      if (
        isUntypedZero(b)
          ? equality
          : this.integerValueBase(b, scope) === undefined
      ) {
        continue;
      }
      a.addressInto ??= "LWORD";
    }
  }

  /**
   * `MAX(ADR(x), 0)`, `SHL(ADR(x), 1)`, `AND(ADR(x), m)`, `TO_UDINT(ADR(x))`,
   * `TO_LWORD(p)`: an address operand of a standard selection, shift, bitwise,
   * arithmetic, comparison or conversion function is its integer value.
   */
  private markAddressValueArguments(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const name = expr.functionName.toUpperCase();
    const conversion = /^(?:[A-Z_]+_)?TO_[A-Z_]+$/.test(name);
    if (!ADDRESS_VALUE_FUNCTIONS.has(name) && !conversion) return;
    if (expr.instance || !this.isStandardFunctionName(name)) return;
    const user = (n: string): boolean => this.findUserFunction(n) !== undefined;
    // `SEL(g, p, ADR(x))`: the ADR stays a pointer beside a pointer input
    const selection = name === "SEL" || name === "MUX";
    const beside =
      selection &&
      stripEnEno([...expr.arguments])
        .filter((a) => !a.isOutput)
        .slice(1)
        .some(
          (a) => this.selectionPointerSignature(a.value, scope) !== undefined,
        );
    for (const arg of stripEnEno([...expr.arguments])) {
      if (arg.isOutput) continue;
      if (
        beside &&
        (this.selectionAddressSignature(arg.value, scope) !== undefined ||
          unparenthesized(arg.value).kind === "RefExpression")
      ) {
        continue;
      }
      if (
        addressSource(arg.value, user, this.isPointerRead) !== undefined ||
        // `TO_UDINT(p)`: a POINTER TO or REF_TO variable converts by its address
        (conversion &&
          (this.isReferenceItself(unparenthesized(arg.value), scope) ||
            this.isPointerAliasTarget(arg.value, scope)))
      ) {
        arg.value.addressInto ??= "__XWORD";
      }
    }
  }

  private isReferenceItself(expr: Expression, scope: Scope): boolean {
    if (expr.kind !== "VariableExpression") return false;
    const outer = this.declaredReferenceShape(expr, scope)?.chain[0];
    return outer === "pointer_to" || outer === "ref_to";
  }

  /**
   * An integer (a literal other than 0, or an integer variable, member or
   * arithmetic of them) bound to a POINTER TO input, its alias's included:
   * refused, as no integer converts to a pointer argument.
   */
  private refuseIntegerPointerArguments(
    inputs: CallInput[] | undefined,
    args: readonly Argument[],
    scope: Scope,
  ): void {
    if (!inputs) return;
    stripEnEno([...args]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (!input || input.inOut) return;
      const level = referenceShapeOf(input.type)?.chain[0];
      if (
        level !== "pointer_to" &&
        level !== "ref_to" &&
        !this.isPointerAlias(input.type)
      ) {
        return;
      }
      // One error for a selection already refused
      if (this.refusedSelections.has(unparenthesized(arg.value))) return;
      const selected = this.addressSelectionInputs(arg.value, scope);
      if (selected !== undefined) {
        this.passAddressSelection(input, arg.value, selected, scope);
        return;
      }
      // A pointer or REF_TO selection is checked as a reference value
      if (
        this.selectionResultAccessType(unparenthesized(arg.value), scope) !==
          undefined &&
        level === "ref_to"
      ) {
        return;
      }
      if (level !== "ref_to") {
        const ref = this.refToValueText(arg.value, scope);
        if (ref !== undefined) {
          this.addError(
            `Cannot pass ${ref} to the POINTER TO input '${input.name}': a POINTER TO takes ADR(...) or a pointer, not a REF_TO`,
            arg.value.sourceSpan.startLine,
            arg.value.sourceSpan.startCol,
            arg.value.sourceSpan.file,
          );
          return;
        }
      }
      if (
        level === "ref_to" &&
        this.refuseValueIntoRefToArgument(input, arg.value, scope)
      ) {
        return;
      }
      if (
        isUntypedZero(arg.value) ||
        // A function result, conversion or dereference of an integer too
        (!this.isIntegerValue(arg.value, scope) &&
          this.integerValueBase(arg.value, scope) === undefined)
      ) {
        return;
      }
      this.addError(
        level === "ref_to"
          ? `An integer cannot be passed to the REF_TO input '${input.name}'; pass REF(...) or 0`
          : `An integer cannot be passed to the POINTER TO input '${input.name}'; pass an address (ADR) or 0`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
    });
  }

  /**
   * `F(SEL(g, ADR(x), ADR(y)))` into a POINTER TO or REF_TO `input`: built
   * as the input's pointer. An integer beside an ADR (0 aside) is refused;
   * into a REF_TO, so is an ADR of another type. A POINTER TO takes any
   * address, as `F(ADR(i))` does.
   */
  private passAddressSelection(
    input: CallInput,
    value: Expression,
    selected: { addresses: Expression[]; others: Expression[] },
    scope: Scope,
  ): void {
    const selection = unparenthesized(value);
    const name =
      selection.kind === "FunctionCallExpression"
        ? selection.functionName.toUpperCase()
        : "SEL";
    const target = this.aliasExpandedShape(
      referenceShapeOf(input.type) ?? { chain: [], base: input.type.name },
    );
    const level = target.chain[0];
    if (level !== "pointer_to" && level !== "ref_to") return;
    const levelText = level === "ref_to" ? "REF_TO" : "POINTER TO";
    const span = value.sourceSpan;
    const others = selected.others.filter((o) => !isUntypedZero(o));
    if (others.length > 0) {
      if (
        others.some(
          (o) =>
            this.isIntegerValue(o, scope) ||
            this.integerValueBase(o, scope) !== undefined,
        )
      ) {
        this.addError(
          `'${name}' selects an address or an integer: an integer cannot be passed to the ${levelText} input '${input.name}'; select addresses (ADR) only`,
          span.startLine,
          span.startCol,
          span.file,
        );
        this.refusedSelections.add(selection);
      }
      return;
    }
    for (const operand of level === "ref_to" ? selected.addresses : []) {
      const shape = this.declaredReferenceShape(operand, scope);
      if (shape === undefined) continue;
      const v = this.referenceShapeMismatch(target, {
        ...shape,
        chain: [level, ...shape.chain],
      });
      if (v === undefined) continue;
      this.addError(
        `Cannot pass ${describeReferenceShape(v)} to the ${describeReferenceShape(this.stringAliasResolved(target))} input '${input.name}': every address '${name}' selects must be of the input's type`,
        span.startLine,
        span.startCol,
        span.file,
      );
      this.refusedSelections.add(selection);
      return;
    }
    value.selectedAddress = true;
  }

  /**
   * `F(x := o)`, `F(o)`, `fb(x := o)`, `f.M(o)`: a FUNCTION_BLOCK instance
   * given to an elementary input that is no pointer (LWORD, DINT, STRING, ...)
   * is refused; a 64-bit integer input is hinted at `ADR(o)`.
   */
  private refuseInstanceArguments(
    inputs: CallInput[] | undefined,
    args: readonly Argument[],
    scope: Scope,
  ): void {
    if (!inputs) return;
    stripEnEno([...args]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (!input || input.inOut) return;
      const type = input.type;
      const base = canonicalElementaryName(this.aliasBase(type.name));
      if (
        (type.referenceKind ?? "none") !== "none" ||
        type.arrayDimensions !== undefined ||
        ELEMENTARY_TYPES[base] === undefined ||
        this.isPointerAlias(type)
      ) {
        return;
      }
      // A bare THIS is taken as its address or refused by thisAsAddress
      const value = unparenthesized(arg.value);
      if (value.kind !== "VariableExpression" || isBareThis(value)) return;
      const kind = this.uncomparableOperand(value, scope);
      if (kind === undefined || "array" in kind) return;
      const text = this.chainText(value);
      const wide = ["LWORD", "ULINT", "LINT", ...XWORD_NAMES].includes(base);
      const span = arg.value.sourceSpan;
      this.addError(
        `'${text}' is an instance of FUNCTION_BLOCK '${kind.fb}', which the ${type.name} input '${input.name}' cannot take` +
          (wide && this.features.has("pointer_to") && !text.includes("[")
            ? `; pass its address: ADR(${text})`
            : ""),
        span.startLine,
        span.startCol,
        span.file,
      );
    });
  }

  /**
   * An integer value that is not a pointer: an integer literal, an integer or
   * bit-string variable or member (not a POINTER TO or its alias), or `-`, `+`,
   * `-`, `*`, `/`, MOD, AND, OR, XOR of those.
   */
  private isIntegerValue(expr: Expression, scope: Scope): boolean {
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.isIntegerValue(expr.expression, scope);
      case "UnaryExpression":
        return (
          expr.operator === "-" && this.isIntegerValue(expr.operand, scope)
        );
      case "LiteralExpression":
        return expr.literalType === "INT";
      case "BinaryExpression":
        return (
          ["+", "-", "*", "/", "MOD", "AND", "OR", "XOR"].includes(
            expr.operator,
          ) &&
          this.isIntegerValue(expr.left, scope) &&
          this.isIntegerValue(expr.right, scope)
        );
      case "VariableExpression": {
        if (expr.isDereference) return false;
        if (
          expr.accessChain?.some((st) => st.kind === "dereference") === true
        ) {
          return false;
        }
        const sym = scope.lookup(expr.name);
        if (sym?.kind !== "variable" && sym?.kind !== "constant") return false;
        const declared = sym.declaration as VarDeclaration | undefined;
        if (!declared) return false;
        const type = this.hasMemberAccess(expr)
          ? resolveAccessType(declared.type, expr, this.accessLookup)
          : declared.type;
        if (type === undefined || type.arrayDimensions !== undefined) {
          return false;
        }
        if ((type.referenceKind ?? "none") !== "none") return false;
        if (this.isPointerAlias(type)) return false;
        const base = canonicalElementaryName(this.aliasBase(type.name));
        return (
          INTEGER_STORAGE[base] !== undefined || XWORD_NAMES.includes(base)
        );
      }
      default:
        return false;
    }
  }

  /** The inputs of a library FUNCTION (shaped archive) or of a library block's METHOD (`inst.M`). */
  private pointerInputsOfLibraryCall(
    expr: FunctionCallExpression,
    scope: Scope,
  ): CallInput[] | undefined {
    const shaped = this.libraryShapedFunctionInputs(expr, scope);
    if (shaped !== undefined) return shaped;
    const method = this.libraryMethodParameters(expr, scope);
    return method
      ?.filter((p) => !p.output)
      .map((p) => ({ name: p.name, type: p.type, inOut: p.inOut }));
  }

  /** Mark an untyped `0` bound to a POINTER TO input as NULL. */
  private markPointerZeroArguments(
    inputs: CallInput[] | undefined,
    args: readonly Argument[],
  ): void {
    if (!inputs) return;
    stripEnEno([...args]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (!input || input.inOut) return;
      if (
        referenceShapeOf(input.type)?.chain[0] !== "pointer_to" &&
        !this.isPointerAlias(input.type)
      ) {
        return;
      }
      if (isUntypedZero(arg.value)) arg.value.asNull = true;
    });
  }

  /**
   * `p := 0`: the untyped literal 0 stored in a POINTER TO or REF_TO of any
   * target type is NULL, as it already is for an elementary target.
   */
  private isZeroIntoPointer(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): boolean {
    if (!isUntypedZero(value)) return false;
    const level = this.declaredReferenceShape(target, scope)?.chain[0];
    if (level !== "pointer_to" && level !== "ref_to") {
      // A POINTER TO alias of this unit: NULL too, checked as before.
      if (this.isPointerAliasTarget(target, scope)) value.asNull = true;
      return false;
    }
    value.asNull = true;
    return true;
  }

  /**
   * `r := i` or `r := 5` into a REF_TO: an integer is no reference. One
   * narrower than an address, or a literal, makes a reference to no variable
   * (an error in every mode); a 64-bit one may hold an address (a warning by
   * default, an error under iec-3 and --strict). True when reported.
   */
  private refuseIntegerIntoReference(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): boolean {
    let shape = this.declaredReferenceShape(target, scope);
    if (shape !== undefined && shape.chain.length === 0) {
      const expanded = this.aliasExpandedShape(shape);
      if (expanded.chain.length > 0) shape = expanded;
    }
    if (shape?.chain[0] !== "ref_to" || isUntypedZero(value)) return false;
    // One error for a selection already refused
    if (this.refusedSelections.has(unparenthesized(value))) return true;
    // A constant 0 (`1 - 1`) is NULL too.
    if (this.foldIntegerConstant(value, scope, 0) === 0n) return false;
    let integer = this.storedIntegerBase(value, scope);
    if (integer === undefined && value.kind === "VariableExpression") {
      // An alias of REFERENCE TO an integer is used as its referent
      const declared = this.declaredReferenceShape(value, scope);
      const shape =
        declared !== undefined && declared.chain.length === 0
          ? this.aliasExpandedShape(declared)
          : declared;
      if (shape?.chain.length === 1 && shape.chain[0] === "reference_to") {
        const base = canonicalElementaryName(this.aliasBase(shape.base));
        if (INTEGER_STORAGE[base] !== undefined) integer = base;
      }
    }
    if (integer === undefined) return false;
    const span = value.sourceSpan;
    const message =
      "An integer is not a reference; a REF_TO takes REF(...), another reference or 0";
    const wide =
      unparenthesized(value).kind !== "LiteralExpression" &&
      (addressFit(integer, []) === "wide" || XWORD_NAMES.includes(integer));
    if (wide && !this.strict && !this.inOutErrors) {
      this.addWarning(message, span.startLine, span.startCol, span.file);
    } else {
      this.addError(message, span.startLine, span.startCol, span.file);
    }
    return true;
  }

  /**
   * The REF_TO type of `value` (a REF_TO variable or member, `REF(x)`, a
   * call returning one, SEL/MUX selecting one), else undefined.
   */
  private refToValueText(value: Expression, scope: Scope): string | undefined {
    const inner = unparenthesized(value);
    if (
      inner.kind === "FunctionCallExpression" &&
      (inner.functionName.toUpperCase() === "SEL" ||
        inner.functionName.toUpperCase() === "MUX") &&
      this.isStandardFunctionName(inner.functionName.toUpperCase())
    ) {
      return stripEnEno([...inner.arguments])
        .filter((a) => !a.isOutput)
        .slice(1)
        .map((a) => this.selectionPointerSignature(a.value, scope))
        .find((x) => x?.startsWith("REF_TO ") === true);
    }
    const declared = this.declaredReferenceShape(inner, scope);
    const shape =
      declared !== undefined && declared.chain.length === 0
        ? this.aliasExpandedShape(declared)
        : declared;
    return shape?.chain[0] === "ref_to"
      ? describeReferenceShape(shape)
      : undefined;
  }

  /**
   * `p := r` with a POINTER TO (or its alias) `p` and a REF_TO value: no C++
   * conversion, refused in every mode.
   */
  private refuseRefToIntoPointer(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): boolean {
    const declared = this.declaredReferenceShape(target, scope);
    const shape =
      declared !== undefined && declared.chain.length === 0
        ? this.aliasExpandedShape(declared)
        : declared;
    if (shape?.chain[0] !== "pointer_to") return false;
    // One error for a selection already refused
    if (this.refusedSelections.has(unparenthesized(value))) return true;
    const ref = this.refToValueText(value, scope);
    if (ref === undefined) return false;
    this.addError(
      `Cannot assign ${ref} to ${describeReferenceShape(shape)}: a POINTER TO takes ADR(...) or a pointer, not a REF_TO`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  /**
   * `p := i + 4` or `p := ADR(a) - ADR(b)`: an integer narrower than an
   * address, or a byte count, stored into a POINTER TO (or its alias). C++
   * converts it, so a warning by default, an error under iec-3 and --strict.
   * A 64-bit integer (`p := lw`) may hold an address and is accepted (true,
   * with no narrowing warning to the target's type).
   */
  private warnIntegerIntoPointer(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): boolean {
    const alias = this.isPointerAliasTarget(target, scope);
    const shape = this.declaredReferenceShape(target, scope);
    if (shape?.chain[0] !== "pointer_to" && !alias) return false;
    if (isUntypedZero(value)) return false;
    // One diagnostic for a selection already refused
    if (this.refusedSelections.has(unparenthesized(value))) return true;
    // A STRUCT or FB target refuses an integer through the assignment check.
    if (
      !alias &&
      (shape?.chain.length !== 1 ||
        ELEMENTARY_TYPES[
          canonicalElementaryName(this.aliasBase(shape.base))
        ] === undefined)
    ) {
      return false;
    }
    const difference = this.isAddressDifference(value);
    const integer = difference
      ? undefined
      : this.storedIntegerBase(value, scope);
    if (!difference && integer === undefined) return false;
    const span = value.sourceSpan;
    // A 64-bit integer may hold an address: no narrowing to the target type.
    if (
      integer !== undefined &&
      (addressFit(integer, []) === "wide" || XWORD_NAMES.includes(integer))
    ) {
      return true;
    }
    const message = difference
      ? "A difference of two addresses is a byte count, not an address; a POINTER TO takes ADR(...), another pointer or 0"
      : "An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0";
    if (this.strict || this.inOutErrors) {
      this.addError(message, span.startLine, span.startCol, span.file);
    } else {
      this.addWarning(message, span.startLine, span.startCol, span.file);
    }
    return true;
  }

  /**
   * `p := s` or `pp^ := t` into a POINTER TO alias (`TYPE PI : POINTER TO
   * INT`): a STRING, WSTRING or 32-bit date/time value is no address and
   * fails in C++.
   * True when reported.
   */
  private refuseValueIntoPointerAlias(
    target: Expression,
    value: Expression,
    scope: Scope,
  ): boolean {
    if (!this.isPointerAliasTarget(target, scope)) return false;
    const t = value.resolvedType ?? this.resolveExprType(value, scope);
    if (t?.typeKind !== "elementary") return false;
    const base = canonicalElementaryName(
      this.aliasBase((t as ElementaryType).name),
    );
    const alias = this.storeTargetDeclaredType(target, scope)?.name ?? "";
    // `pp^ := lt` (a POINTER TO the alias): checked against the alias's
    // target type, as before the dereference was typed as the alias
    if (
      DEREFERENCED_ALIAS_CHECKS.has(base) &&
      this.reachesThroughDereference(target)
    ) {
      const pointee = this.pointerAliasTarget(alias);
      if (pointee === undefined) return false;
      this.validateAssignment(this.resolveNamedType(pointee), t, target, value);
      return true;
    }
    if (!NO_ADDRESS_VALUES.has(base)) return false;
    const span = value.sourceSpan;
    this.addError(
      `Cannot assign ${base} to ${alias.toUpperCase()}`,
      span.startLine,
      span.startCol,
      span.file,
    );
    return true;
  }

  /**
   * The canonical integer type of a value that is an integer, not an address:
   * a literal, an integer variable, member, dereference, function result or
   * arithmetic of them. Undefined otherwise.
   */
  private integerValueBase(
    value: Expression,
    scope: Scope,
  ): string | undefined {
    if (this.isAddressArgument(value, scope)) return undefined;
    // A pointer or REF_TO selection is typed by its target, not an integer
    if (this.selectionResultAccessType(unparenthesized(value), scope)) {
      return undefined;
    }
    if (!this.isIntegerValue(value, scope)) {
      let v = value;
      while (v.kind === "ParenthesizedExpression") v = v.expression;
      if (
        v.kind !== "FunctionCallExpression" &&
        v.kind !== "VariableExpression"
      ) {
        return undefined;
      }
    }
    const t = value.resolvedType;
    if (t?.typeKind !== "elementary") return undefined;
    const base = canonicalElementaryName(
      this.aliasBase((t as ElementaryType).name),
    );
    return INTEGER_STORAGE[base] !== undefined || XWORD_NAMES.includes(base)
      ? base
      : undefined;
  }

  /**
   * integerValueBase, or for `TO_LWORD(p) + 4`, `ABS(i) - 1` (arithmetic over
   * integer function results) the arithmetic's integer type, so a store into a
   * POINTER TO or REF_TO checks it as `lw + 4`. Undefined otherwise.
   */
  private storedIntegerBase(
    value: Expression,
    scope: Scope,
  ): string | undefined {
    const base = this.integerValueBase(value, scope);
    if (base !== undefined || this.isAddressArgument(value, scope)) {
      return base;
    }
    const operand = (e: Expression): boolean => {
      const v = unparenthesized(e);
      if (v.kind === "BinaryExpression") {
        return (
          ["+", "-", "*", "/", "MOD"].includes(v.operator) &&
          operand(v.left) &&
          operand(v.right)
        );
      }
      return this.integerValueBase(e, scope) !== undefined;
    };
    const v = unparenthesized(value);
    if (v.kind !== "BinaryExpression" || !operand(v)) return undefined;
    const t = value.resolvedType;
    if (t?.typeKind !== "elementary") return undefined;
    const name = canonicalElementaryName(
      this.aliasBase((t as ElementaryType).name),
    );
    return INTEGER_STORAGE[name] !== undefined || XWORD_NAMES.includes(name)
      ? name
      : undefined;
  }

  /** `target` is a variable or member declared with a POINTER TO alias of this unit (`p : PINT`). */
  private isPointerAliasTarget(target: Expression, scope: Scope): boolean {
    if (target.kind !== "VariableExpression") return false;
    const sym = scope.lookup(target.name);
    if (sym?.kind !== "variable") return false;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return false;
    const type = this.hasMemberAccess(target)
      ? resolveAccessType(declared.type, target, this.accessLookup)
      : declared.type;
    return type !== undefined && this.isPointerAlias(type);
  }

  /** `X` of a variable declared `POINTER TO X` (one level, no array); else undefined. */
  private pointerToAliasName(symbol: AnySymbol): string | undefined {
    if (symbol.kind !== "variable") return undefined;
    const declared = (symbol.declaration as VarDeclaration | undefined)?.type;
    if (
      declared?.referenceKind !== "pointer_to" ||
      (declared.referenceChain?.length ?? 1) !== 1 ||
      declared.arrayDimensions !== undefined
    ) {
      return undefined;
    }
    return declared.name;
  }

  /**
   * The type a dereference of a variable of type `name` reaches when `name` is
   * (through plain aliases) a single-level POINTER TO / REF_TO alias of a
   * scalar or named type; undefined otherwise.
   */
  /** The POINTER TO / REF_TO a TYPE alias `name` declares (any depth, ARRAY pointees too). */
  private pointerAliasDefinition(name: string): TypeReference | undefined {
    const upper = this.aliasBase(name);
    const def =
      this.ast?.types.find((td) => td.name.toUpperCase() === upper)
        ?.definition ?? this.libraryReferenceDefinition(upper);
    return def?.kind === "TypeReference" &&
      (def.referenceKind === "pointer_to" || def.referenceKind === "ref_to")
      ? def
      : undefined;
  }

  private pointerAliasTarget(name: string | undefined): string | undefined {
    if (name === undefined) return undefined;
    const upper = this.aliasBase(name);
    const def =
      this.ast?.types.find((td) => td.name.toUpperCase() === upper)
        ?.definition ?? this.libraryReferenceDefinition(upper);
    if (
      def?.kind !== "TypeReference" ||
      def.arrayDimensions !== undefined ||
      (def.referenceKind !== "pointer_to" && def.referenceKind !== "ref_to") ||
      (def.referenceChain?.length ?? 1) !== 1
    ) {
      return undefined;
    }
    return def.name;
  }

  /** declaredPointee, counted for the statement being checked (softenTypedDereferences). */
  private typedPointee(declaration: unknown): string | undefined {
    if (this.untypedDereferences) return undefined;
    const pointee = this.declaredPointee(declaration);
    const frame = this.dereferenceFrames[this.dereferenceFrames.length - 1];
    if (pointee !== undefined && frame !== undefined) frame.typed++;
    return pointee;
  }

  /**
   * `ar[i]^`, `s.a[i]^`, `pa^[i]^`: the type a dereference reaches past a
   * subscript, a member or a pointer to an ARRAY, from the declarations. As
   * the last step an elementary target as for `p^` (typedPointee), before
   * another step a non-elementary target or an ARRAY.
   */
  private reachedPointee(
    symbol: AnySymbol,
    expr: VariableExpression,
    index: number,
    last: boolean,
  ): string | undefined {
    const declared =
      symbol.kind === "variable"
        ? (symbol.declaration as VarDeclaration | undefined)?.type
        : undefined;
    if (declared === undefined || expr.accessChain === undefined) {
      return undefined;
    }
    const reached = resolveAccessType(
      declared,
      { ...expr, accessChain: expr.accessChain.slice(0, index + 1) },
      this.accessLookup,
    );
    if (reached === undefined || (reached.referenceKind ?? "none") !== "none") {
      return undefined;
    }
    if (!last) {
      if (reached.arrayDimensions !== undefined) return reached.name;
      const base = this.aliasBase(reached.name);
      return ELEMENTARY_TYPES[base] === undefined ? base : undefined;
    }
    if (this.untypedDereferences || reached.arrayDimensions !== undefined) {
      return undefined;
    }
    const pointee = this.elementaryPointee(reached.name);
    const frame = this.dereferenceFrames[this.dereferenceFrames.length - 1];
    if (pointee !== undefined && frame !== undefined) frame.typed++;
    return pointee;
  }

  /**
   * `p^` with `p : POINTER TO T` or `REF_TO T` declared inline (one level,
   * no ARRAY): T when it is an elementary type, the base of a TYPE alias of
   * one (alias arithmetic keeps the alias, which `p^` never did).
   */
  private declaredPointee(declaration: unknown): string | undefined {
    const type = (declaration as VarDeclaration | undefined)?.type;
    if (
      type === undefined ||
      (type.referenceKind !== "pointer_to" &&
        type.referenceKind !== "ref_to") ||
      (type.referenceChain?.length ?? 1) !== 1 ||
      type.arrayDimensions !== undefined
    ) {
      return undefined;
    }
    return this.elementaryPointee(type.name);
  }

  /** declaredPointee's rule for a target `name`: an elementary type other than CHAR/WCHAR. */
  private elementaryPointee(name: string): string | undefined {
    const base = canonicalElementaryName(this.aliasBase(name));
    // A CHAR pointee keeps its own store rules (adaptDereferencedCharStore)
    return ELEMENTARY_TYPES[base] !== undefined &&
      base !== "CHAR" &&
      base !== "WCHAR"
      ? base
      : undefined;
  }

  /** A library type's definition when it records a reference level; undefined otherwise. */
  private libraryReferenceDefinition(name: string): TypeReference | undefined {
    if (!this.symbolTables.globalScope.definedByLibrary(name)) return undefined;
    const def = this.symbolTables.lookupType(name)?.declaration?.definition;
    return def?.kind === "TypeReference" ? def : undefined;
  }

  /** A type declared by name as a single-level POINTER TO alias (of this unit or a library). */
  private isPointerAlias(type: AccessType): boolean {
    if ((type.referenceKind ?? "none") !== "none") return false;
    if (type.arrayDimensions !== undefined) return false;
    const upper = type.name.toUpperCase();
    // This unit's TYPE, else a library's (archives with `pointerTarget`).
    const def =
      this.ast?.types.find((td) => td.name.toUpperCase() === upper)
        ?.definition ??
      (this.symbolTables.globalScope.definedByLibrary(upper)
        ? this.symbolTables.lookupType(upper)?.declaration?.definition
        : undefined);
    return (
      def?.kind === "TypeReference" &&
      def.arrayDimensions === undefined &&
      def.referenceKind === "pointer_to" &&
      (def.referenceChain?.length ?? 1) === 1
    );
  }

  /** `shape` with every TYPE alias of this unit naming reference levels expanded into its chain. */
  private aliasExpandedShape(shape: ReferenceShape): ReferenceShape {
    let { chain, base, length } = shape;
    for (let depth = 0; depth < 16; depth++) {
      const upper = base.toUpperCase();
      const def =
        this.ast?.types.find((td) => td.name.toUpperCase() === upper)
          ?.definition ?? this.libraryReferenceDefinition(upper);
      if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
        break;
      }
      const levels =
        def.referenceChain ??
        ((def.referenceKind ?? "none") === "none" ? [] : [def.referenceKind]);
      chain = [...chain, ...levels];
      base = def.name;
      // A `REFERENCE TO STRING(20)` alias carries the length on its definition
      length ??= def.maxLength;
    }
    if (chain === shape.chain) return shape;
    return {
      ...shape,
      chain,
      base,
      ...(length !== undefined ? { length } : {}),
    };
  }

  /** The type a reference shape denotes, folding its levels over the base. */
  private referenceShapeType(shape: ReferenceShape): IECType {
    let type: IECType = this.resolveNamedType(shape.base);
    for (let i = shape.chain.length - 1; i >= 0; i--) {
      type = {
        typeKind: "reference",
        referencedType: type,
        isImplicitDeref: false,
      } as ReferenceType;
    }
    return type;
  }

  /**
   * `ADR(i)` of a value that is no pointer into a POINTER TO POINTER TO
   * (`pp := ADR(i)`): the INT would be read as an address. A warning by
   * default, an error under iec-3 and --strict. True when reported.
   */
  private refuseAdrLevelMismatch(
    target: ReferenceShape,
    value: Expression,
    scope: Scope,
  ): boolean {
    // `TYPE PPI : POINTER TO PI` and `POINTER TO PI` are POINTER TO POINTER TO INT.
    target = this.aliasExpandedShape(target);
    if (target.chain.length < 2 || target.chain[0] !== "pointer_to") {
      return false;
    }
    const inner = unparenthesized(value);
    if (
      inner.kind !== "FunctionCallExpression" ||
      inner.functionName.toUpperCase() !== "ADR" ||
      this.findUserFunction("ADR") !== undefined
    ) {
      return false;
    }
    const operand = stripEnEno(inner.arguments)[0]?.value;
    if (operand === undefined) return false;
    const shape = this.declaredReferenceShape(operand, scope);
    if (shape === undefined || shape.chain.length !== 0) return false;
    // An alias of a pointer is a pointer; only a known non-pointer is refused.
    if (
      this.pointerAliasTarget(shape.base) !== undefined ||
      this.aliasBase(shape.base) !== shape.base.toUpperCase() ||
      !this.isExactlyKnownType(shape.base)
    ) {
      return false;
    }
    const span = value.sourceSpan;
    // It goes wrong only when dereferenced: a warning by default.
    const message = `${describeReferenceShape(target)} holds the address of ${withArticle(describeReferenceShape({ chain: target.chain.slice(1), base: target.base }))}, not of a value of type ${shape.base.toUpperCase()}`;
    if (this.strict || this.inOutErrors) {
      this.addError(message, span.startLine, span.startCol, span.file);
    } else {
      this.addWarning(message, span.startLine, span.startCol, span.file);
    }
    return true;
  }

  /**
   * `ri := REF(s)`, `rsr := REF(i)`, `rai := REF(ai4)`: a REF_TO given the
   * address of a subrange beside its base (one held raw, the other not), of
   * a subrange of another base, or of an ARRAY of other bounds or elements.
   * C++ converts none of them (and a subrange's range would be bypassed).
   */
  private refuseHeldApartReferenceValue(
    t: ReferenceShape,
    value: Expression,
    scope: Scope,
    declared?: ReferenceShape,
  ): void {
    const inner = unparenthesized(value);
    if (
      inner.kind !== "RefExpression" &&
      inner.kind !== "FunctionCallExpression"
    ) {
      return;
    }
    const v = declared ?? this.comparedAddressShape(inner, scope);
    if (v === undefined || t.chain.length !== 1 || v.chain.length !== 1) return;
    const held = (s: ReferenceShape): boolean =>
      s.arrayKey !== undefined ||
      this.subrangeThroughAliases(s.base) !== undefined ||
      this.arrayTargetKey(this.aliasBase(s.base)) !== undefined;
    if (!held(t) && !held(v)) return;
    const kt = this.comparedTargetKey(t);
    const kv = this.comparedTargetKey(v);
    if (kt === undefined || kv === undefined || kt.exact === kv.exact) return;
    this.addError(
      `Cannot assign ${describeReferenceShape({ ...v, chain: ["ref_to"] })} to ${describeReferenceShape(t)}: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
  }

  /** Report `value` when it cannot be held by a target of shape `t`. */
  private validateReferenceValue(
    declaredTarget: ReferenceShape,
    value: Expression,
    scope: Scope,
  ): void {
    const t = declaredTarget;
    const inner = unparenthesized(value);
    // One error for a selection already refused
    if (this.refusedSelections.has(inner)) return;
    if (this.refuseAdrLevelMismatch(t, value, scope)) return;
    if (t.chain[0] !== "ref_to") return;
    // `SEL(g, ADR(x), ADR(i))`: every ADR is checked, whatever the order
    const selected = this.addressSelectionInputs(inner, scope);
    if (selected !== undefined) {
      for (const operand of selected.addresses) {
        const shape = this.declaredReferenceShape(operand, scope);
        if (shape === undefined) continue;
        const v: ReferenceShape = {
          ...shape,
          chain: ["ref_to", ...shape.chain],
        };
        if (this.reportReferenceMismatch(t, v, value)) {
          this.refusedSelections.add(inner);
          return;
        }
      }
      return;
    }
    // `__NEW(T)` returns a POINTER TO T.
    // `ADR(x)` into a REF_TO is taken as `REF(x)`: C++ converts only that.
    let adrOperand =
      inner.kind === "FunctionCallExpression" &&
      inner.functionName.toUpperCase() === "ADR" &&
      this.findUserFunction("ADR") === undefined
        ? stripEnEno(inner.arguments)[0]?.value
        : undefined;
    // `ADR(x) ± n` names the same variable as `ADR(x)`; a selection is its pointer
    if (
      adrOperand === undefined &&
      this.selectionResultAccessType(inner, scope) === undefined
    ) {
      const user = (name: string): boolean =>
        this.findUserFunction(name) !== undefined;
      const source = addressSource(inner, user, this.isPointerRead);
      if (source?.op === "ADR" && source.operand !== undefined) {
        adrOperand = source.operand;
      }
    }
    // `ADR(THIS)` is the own instance's address, as `ADR(THIS^)` is
    const adrShape =
      adrOperand === undefined
        ? undefined
        : isBareThis(adrOperand) && this.currentFBName !== undefined
          ? { chain: [], base: this.currentFBName }
          : this.declaredReferenceShape(adrOperand, scope);
    const declaredValue: ReferenceShape | undefined =
      inner.kind === "NewExpression"
        ? { chain: ["pointer_to"], base: inner.allocationType.name }
        : adrShape !== undefined
          ? { ...adrShape, chain: ["ref_to", ...adrShape.chain] }
          : this.declaredReferenceShape(value, scope);
    if (!declaredValue || declaredValue.chain.length === 0) {
      this.refuseHeldApartReferenceValue(t, value, scope);
      return;
    }
    if (this.reportReferenceMismatch(t, declaredValue, value)) return;
    // A subrange or ARRAY target is not exactly known: judged by its storage
    const rt = this.stringAliasResolved(t);
    const rv = this.stringAliasResolved(declaredValue);
    if (
      !this.isExactlyKnownType(rt.base) ||
      !this.isExactlyKnownType(rv.base)
    ) {
      this.refuseHeldApartReferenceValue(rt, value, scope, rv);
    }
  }

  /** Report `value` of shape `declared` into a REF_TO of shape `target` when they differ. True when reported. */
  private reportReferenceMismatch(
    target: ReferenceShape,
    declared: ReferenceShape,
    value: Expression,
  ): boolean {
    const v = this.referenceShapeMismatch(target, declared);
    if (v === undefined) return false;
    this.addError(
      `Cannot assign ${describeReferenceShape(v)} to ${describeReferenceShape(this.stringAliasResolved(target))}: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type${this.selfPointerHint(value, "REF(THIS^)")}`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  /**
   * `declared`, string aliases resolved, when it is not the shape `target`
   * holds; undefined when they match or either type is not exactly known.
   */
  private referenceShapeMismatch(
    target: ReferenceShape,
    declared: ReferenceShape,
  ): ReferenceShape | undefined {
    // An alias of a STRING(n) is that STRING(n).
    const t = this.stringAliasResolved(target);
    const v = this.stringAliasResolved(declared);
    if (!this.isExactlyKnownType(t.base) || !this.isExactlyKnownType(v.base)) {
      return undefined;
    }
    const sameLevels =
      t.chain.length === v.chain.length &&
      t.chain.every((kind, i) => kind === v.chain[i]);
    const sameBase =
      canonicalElementaryName(t.base.toUpperCase()) ===
        canonicalElementaryName(v.base.toUpperCase()) ||
      this.fbReferenceDerived(t.base, v.base);
    return sameLevels && sameBase && !stringLengthsDiffer(t, v) ? undefined : v;
  }

  /**
   * The declared reference levels and target type of a plain variable, or of
   * `REF(variable)`, which adds a REF_TO level. Undefined for anything else.
   */
  private declaredReferenceShape(
    expr: Expression,
    scope: Scope,
  ): ReferenceShape | undefined {
    if (expr.kind === "RefExpression") {
      let inner = this.declaredReferenceShape(expr.operand, scope);
      if (inner === undefined) return undefined;
      // A TYPE alias declares its levels (`TYPE MR : REFERENCE TO INT`)
      if (inner.chain.length === 0) {
        const expanded = this.aliasExpandedShape(inner);
        if (expanded.chain.length > 0) inner = expanded;
      }
      // REF of a REFERENCE TO takes the referent
      const chain =
        inner.chain[0] === "reference_to" ? inner.chain.slice(1) : inner.chain;
      return { ...inner, chain: ["ref_to", ...chain] };
    }
    if (expr.kind === "FunctionCallExpression") {
      const fn = this.findUserFunction(expr.functionName);
      if (fn) return referenceShapeOf(fn.returnType);
      // `SEL(g, p, ADR(x))`: the pointer or REF_TO it selects
      const selected = this.selectionResultAccessType(expr, scope);
      return selected ? referenceShapeOf(selected) : undefined;
    }
    if (expr.kind !== "VariableExpression") return undefined;
    if (expr.name.toUpperCase() === "THIS") return this.selfShape(expr);
    // The METHOD / FUNCTION result or PROPERTY value itself, by its declared type
    if (!this.hasMemberAccess(expr) && !expr.isDereference) {
      const result = this.resultVariableType(expr.name);
      if (result !== undefined) return referenceShapeOf(result);
    }
    const sym = scope.lookup(expr.name);
    if (!sym || (sym.kind !== "variable" && sym.kind !== "constant")) {
      return undefined;
    }
    // A member (`s.r`) is shaped by its own declaration.
    // Some symbols (a method's return variable) carry no declaration.
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return undefined;
    const type = this.hasMemberAccess(expr)
      ? resolveAccessType(declared.type, expr, this.accessLookup)
      : declared.type;
    const shape = type ? referenceShapeOf(type) : undefined;
    // An element of an array declared here (`a[i]`) has its string length;
    // one reached through any other path may not carry it.
    if (
      shape &&
      this.hasSubscript(expr) &&
      !this.isDirectElementOfDeclaredArray(expr, declared.type)
    ) {
      shape.lengthUnknown = true;
    }
    return shape;
  }

  /**
   * The shape of a THIS operand inside a FUNCTION_BLOCK: bare THIS is a
   * POINTER TO the block (the block itself without pointer_to), `THIS^` the
   * block, and `THIS.x` / `THIS^.x` the member as declared. Undefined
   * outside a FUNCTION_BLOCK.
   */
  private selfShape(expr: VariableExpression): ReferenceShape | undefined {
    const fb = this.currentFBName;
    if (fb === undefined) return undefined;
    if (
      expr.fieldAccess.length === 0 &&
      (expr.accessChain ?? []).length === 0
    ) {
      if (expr.subscripts.length > 0) return undefined;
      return expr.isDereference || !this.features.has("pointer_to")
        ? { chain: [], base: fb }
        : { chain: ["pointer_to"], base: fb };
    }
    const type = resolveAccessType(
      { name: fb, referenceKind: "none" },
      expr,
      this.accessLookup,
    );
    return type ? referenceShapeOf(type) : undefined;
  }

  /**
   * The hint for a bare THIS (or `REF(THIS)`) given where the instance is
   * meant: THIS is a pointer to it, so `form` names the instance instead.
   */
  private selfPointerHint(value: Expression, form: string): string {
    const e = unparenthesized(value);
    const operand = e.kind === "RefExpression" ? unparenthesized(e.operand) : e;
    return isBareThis(operand) &&
      this.features.has("pointer_to") &&
      this.currentFBName !== undefined
      ? `; THIS is a pointer to the instance, use ${form}`
      : "";
  }

  /**
   * `a[i]`: one subscript straight on a variable of an inline ARRAY or an
   * ARRAY type declared in this compile, whose element carries its length.
   */
  private isDirectElementOfDeclaredArray(
    expr: VariableExpression,
    type: TypeReference,
  ): boolean {
    const steps = expr.accessChain ?? [
      ...(expr.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: expr.subscripts }]
        : []),
      ...expr.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ];
    if (steps.length !== 1 || steps[0]!.kind !== "subscript") return false;
    if (type.referenceKind !== undefined && type.referenceKind !== "none") {
      return false;
    }
    if (type.arrayDimensions !== undefined) return true;
    const upper = type.name.toUpperCase();
    return (
      this.ast?.types.some(
        (t) =>
          t.name.toUpperCase() === upper &&
          t.definition.kind === "ArrayDefinition",
      ) === true
    );
  }

  /** Whether an access path indexes an array anywhere. */
  private hasSubscript(expr: VariableExpression): boolean {
    return (
      expr.subscripts.length > 0 ||
      (expr.accessChain?.some((step) => step.kind === "subscript") ?? false)
    );
  }

  /** Whether `MOVE` names the standard function here: no symbol, or the bundled standard one. */
  private isStandardMove(scope: Scope): boolean {
    const sym = scope.lookup("MOVE");
    return (
      sym === undefined ||
      (sym.kind === "function" && sym.libraryName === STD_FUNCTIONS_LIBRARY)
    );
  }

  private findUserFunction(name: string): FunctionDeclaration | undefined {
    const upper = name.toUpperCase();
    return this.ast?.functions.find((f) => f.name.toUpperCase() === upper);
  }

  /**
   * The inputs of a user function or FB instance call, in declaration order,
   * with an FB's inherited inputs first. Undefined when the callee is unknown.
   */
  private callInputs(
    expr: FunctionCallExpression,
    scope: Scope,
  ): CallInput[] | undefined {
    const fromBlocks = callInputsOfBlocks;
    const ownMethod = this.ownMethod(expr.functionName);
    if (ownMethod) return fromBlocks(ownMethod.varBlocks);
    const fn = this.calledInstance(expr.functionName, scope)
      ? undefined
      : this.findUserFunction(expr.functionName);
    if (fn) return fromBlocks(fn.varBlocks);
    const libraryInputs = this.libraryReferenceFunctionInputs(expr, scope);
    if (libraryInputs) return libraryInputs;
    const sym = scope.lookup(expr.functionName);
    if (sym?.kind !== "variable" || expr.instance) return undefined;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return undefined;
    return this.fbInputsOf(declared.type.name);
  }

  /**
   * The inputs a call's arguments are checked against: a user callable's, an
   * FB or interface method's through any receiver (`it.M`, `SUPER^.M`,
   * `p^(...)`, `s.f(...)`), a shaped library FUNCTION's or a library METHOD's.
   */
  private argumentInputs(
    expr: FunctionCallExpression,
    scope: Scope,
  ): CallInput[] | undefined {
    const parts = expr.functionName.split(".");
    const sym =
      parts.length === 2 && expr.instance === undefined
        ? scope.lookup(parts[0]!)
        : undefined;
    const typeName =
      sym?.kind === "variable"
        ? (sym.declaration as VarDeclaration | undefined)?.type.name
        : undefined;
    return (
      this.callInputs(expr, scope) ??
      this.dottedMethodInputs(expr.functionName, scope) ??
      this.anyCallInputs(expr, scope) ??
      this.libraryShapedFunctionInputs(expr, scope) ??
      (typeName !== undefined
        ? this.libraryMethodInputs(typeName, parts[1]!)
        : undefined)
    );
  }

  /**
   * An FB call's `o => v` follows the rules of the assignment `v := o`, as a
   * FUNCTION's output does (checkOutputBindings): its refusals, its narrowing
   * warning, and its `--strict` errors. The value is copied out by assignment.
   */
  private checkFbOutputBindings(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (!expr.arguments.some((a) => a.isOutput)) return;
    const fbType = this.calledFbType(expr, scope);
    if (fbType === undefined) return;
    this.checkFbOutputs(fbType, expr.arguments, scope, true);
  }

  /**
   * `a.b.inst(o => v)`, `arr[i].inst(o => v)`: a call of an FB instance that
   * is a member of `ownerType`, checked as `checkFbOutputBindings` does.
   */
  private checkMemberFbOutputBindings(
    expr: MethodCallExpression,
    ownerType: string | undefined,
    scope: Scope,
  ): void {
    if (ownerType === undefined) return;
    if (!expr.arguments.some((a) => a.isOutput)) return;
    if (this.methodParametersOf(ownerType, expr.methodName) !== undefined) {
      return;
    }
    const fbType = this.resolveFieldTypeAnywhere(
      this.aliasBase(ownerType),
      expr.methodName,
    );
    if (fbType === undefined || !this.isFunctionBlockName(fbType)) return;
    this.checkFbOutputs(fbType, expr.arguments, scope, true);
  }

  /** True when `name` (through aliases) is a FUNCTION_BLOCK this unit declares. */
  private isFunctionBlockName(name: string): boolean {
    const upper = this.aliasBase(name).toUpperCase();
    return (
      this.ast?.functionBlocks.some((f) => f.name.toUpperCase() === upper) ===
      true
    );
  }

  /** Each `o => v` of a call of FB type `fbType`, checked as `v := o`. */
  private checkFbOutputs(
    fbType: string,
    args: readonly Argument[],
    scope: Scope,
    /** An LTIME output captured into a TIME is converted (codegen): it warns. */
    convertsLtime = false,
  ): void {
    const outputs = this.fbOutputsOf(fbType);
    for (const arg of args) {
      if (!arg.isOutput || arg.name === undefined) continue;
      if (arg.value.kind !== "VariableExpression") continue;
      const upper = arg.name.toUpperCase();
      if (upper === "ENO") continue;
      const out = outputs.find((o) => o.name.toUpperCase() === upper);
      if (out !== undefined) {
        this.refuseArrayBinding(
          `VAR_OUTPUT '${out.name}'`,
          out.type,
          arg.value,
          scope,
          false,
        );
      }
      if (out !== undefined && out.referenceKind === "ref_to") {
        this.checkRefToOutputCapture(
          out.type,
          out.typeName,
          arg.value,
          scope,
          "a function block's",
          true,
          `REF_TO ${out.typeName}`,
        );
        continue;
      }
      if (out !== undefined && this.isRefToAliasType(out.type)) {
        this.checkRefToAliasCapture(
          out.type,
          arg.value,
          scope,
          "a function block's",
          true,
        );
        continue;
      }
      if (
        out === undefined ||
        out.arrayDimensions !== undefined ||
        (out.referenceKind ?? "none") !== "none"
      ) {
        continue;
      }
      if (scope.lookup(arg.value.name)?.kind === "constant") {
        this.addError(
          `Cannot assign to CONSTANT variable '${arg.value.name}'`,
          arg.value.sourceSpan.startLine,
          arg.value.sourceSpan.startCol,
          arg.value.sourceSpan.file,
        );
        continue;
      }
      const bound = this.boundAccessType(arg.value, scope);
      const boundType =
        bound === undefined
          ? arg.value.resolvedType
          : this.resolveNamedType(bound.name);
      if (boundType === undefined) continue;
      const outType = this.resolveNamedType(out.typeName);
      const output: VariableExpression = {
        kind: "VariableExpression",
        sourceSpan: arg.value.sourceSpan,
        name: out.name,
        fieldAccess: [],
        subscripts: [],
        isDereference: false,
        resolvedType: outType,
      };
      if (convertsLtime) this.ltimeCaptures.add(output);
      this.syntheticOutputs.add(output);
      this.validateAssignment(boundType, outType, arg.value, output);
    }
  }

  /** The FB type an instance call invokes: `fb(...)`, `arr[i](...)`, `s.f(...)`. */
  private calledFbType(
    expr: FunctionCallExpression,
    scope: Scope,
  ): string | undefined {
    if (expr.instance !== undefined) {
      const t = this.resolveExprType(expr.instance, scope);
      if (t?.typeKind === "elementary") return (t as ElementaryType).name;
      // `p^(...)`: the type the pointer is declared to
      const inst = expr.instance;
      if (
        inst.kind !== "VariableExpression" ||
        !inst.isDereference ||
        inst.fieldAccess.length > 0 ||
        inst.subscripts.length > 0
      ) {
        return undefined;
      }
      const sym = scope.lookup(inst.name);
      return sym?.kind === "variable"
        ? (sym.declaration as VarDeclaration | undefined)?.type.name
        : undefined;
    }
    const parts = expr.functionName.split(".");
    if (parts.length === 1) {
      if (!this.calledInstance(expr.functionName, scope)) return undefined;
      const sym = scope.lookup(expr.functionName);
      return sym?.kind === "variable"
        ? (sym.declaration as VarDeclaration | undefined)?.type.name
        : this.inheritedMemberType(expr.functionName)?.name;
    }
    if (parts.length !== 2) return undefined;
    const owner = this.callOwnerType(parts[0]!, scope);
    return owner === undefined
      ? undefined
      : this.resolveFieldTypeAnywhere(this.aliasBase(owner), parts[1]!);
  }

  /** The VAR_OUTPUTs of a function block type and its bases, a library's too. */
  private fbOutputsOf(fbTypeName: string): Array<{
    name: string;
    typeName: string;
    arrayDimensions?: unknown;
    referenceKind?: string;
    type: AccessType;
  }> {
    const upper = this.aliasBase(fbTypeName).toUpperCase();
    const out: Array<{
      name: string;
      typeName: string;
      arrayDimensions?: unknown;
      referenceKind?: string;
      type: AccessType;
    }> = [];
    let current: string | undefined = upper;
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const name: string = current;
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === name,
      );
      if (!fb) {
        const lib = this.symbolTables.lookupFunctionBlock(name);
        for (const m of lib?.outputs ?? []) {
          const t = m.declaration.type;
          out.push({
            name: m.name,
            typeName: t.name,
            arrayDimensions: t.arrayDimensions,
            referenceKind: t.referenceKind,
            type: t,
          });
        }
        break;
      }
      for (const b of fb.varBlocks) {
        if (b.blockType !== "VAR_OUTPUT") continue;
        for (const d of b.declarations) {
          for (const n of d.names) {
            out.push({
              name: n,
              typeName: d.type.name,
              arrayDimensions: d.type.arrayDimensions,
              referenceKind: d.type.referenceKind,
              type: d.type,
            });
          }
        }
      }
      current = fb.extends?.toUpperCase();
    }
    return out;
  }

  /** The VAR_INPUT and VAR_IN_OUT of a function block type, its bases' first; a library's too. */
  private fbInputsOf(fbTypeName: string): CallInput[] | undefined {
    const fromBlocks = (blocks: readonly VarBlock[]): CallInput[] =>
      blocks
        .filter(
          (b) => b.blockType === "VAR_INPUT" || b.blockType === "VAR_IN_OUT",
        )
        .flatMap((b) =>
          b.declarations.flatMap((d) =>
            d.names.map((name) => ({
              name,
              type: d.type,
              inOut: b.blockType === "VAR_IN_OUT",
            })),
          ),
        );
    const typeName = this.aliasBase(fbTypeName).toUpperCase();
    const chain: FunctionBlockDeclaration[] = [];
    let current: string | undefined = typeName;
    while (current !== undefined && chain.length < 32) {
      const upper: string = current;
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === upper,
      );
      if (!fb) break;
      chain.unshift(fb);
      current = fb.extends?.toUpperCase();
    }
    // A library block, or the library block the chain extends, with its
    // own library bases: theirs come first
    const library = this.libraryFbInputs(current);
    if (chain.length > 0) {
      return [
        ...(current !== undefined ? (library ?? []) : []),
        ...chain.flatMap((fb) => fromBlocks(fb.varBlocks)),
      ];
    }
    return library;
  }

  /** The inputs and in/outs of library block `name` and its library bases, bases first. */
  private libraryFbInputs(name: string | undefined): CallInput[] | undefined {
    const blocks: FunctionBlockSymbol[] = [];
    let current = name;
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const fb = this.symbolTables.lookupFunctionBlock(current);
      if (!fb || fb.libraryName === undefined) break;
      blocks.unshift(fb);
      current = fb.declaration.extends?.toUpperCase();
    }
    if (blocks.length === 0) return undefined;
    return blocks.flatMap((libraryFb) =>
      [
        ...libraryFb.inputs.map((m) => ({ m, inOut: false })),
        ...libraryFb.inouts.map((m) => ({ m, inOut: true })),
      ].map(({ m, inOut }) => ({
        name: m.name,
        type: m.declaration.type,
        inOut,
        fromLibrary:
          libraryFb.stringLengthsRecorded !== true &&
          libraryFb.inOutLengthsRecovered !== true,
      })),
    );
  }

  /**
   * The inputs and in/outs of a library FUNCTION that has a REFERENCE TO
   * input (an archive that records it), so its arguments are checked as a
   * user function's are. Undefined for any other callee.
   */
  private libraryReferenceFunctionInputs(
    expr: FunctionCallExpression,
    scope: Scope,
  ): CallInput[] | undefined {
    const name = expr.functionName;
    if (expr.instance || name.includes(".")) return undefined;
    if (this.calledInstance(name, scope) || this.ownMethod(name)) {
      return undefined;
    }
    const fn = this.symbolTables.lookupFunction(name);
    if (fn === undefined || this.findUserFunction(name)) return undefined;
    const params = fn.parameters.filter((p) => p.isInput || p.isInOut);
    if (
      !params.some(
        (p) =>
          (p.declaration as VarDeclaration | undefined)?.type.referenceKind ===
          "reference_to",
      )
    ) {
      return undefined;
    }
    return params.flatMap((p) => {
      const type = (p.declaration as VarDeclaration | undefined)?.type;
      return type
        ? [
            {
              name: p.name,
              type,
              inOut: p.isInOut,
              lengthUnrecorded: true,
              fromLibrary: fn.stringLengthsRecorded !== true,
            },
          ]
        : [];
    });
  }

  /**
   * The inputs of a standard function that take one elementary type (`L` and
   * `P` of LEFT, MID, INSERT: INT), from the registry, as the standard
   * library records no parameter shapes; generic inputs are left out.
   */
  private stdSpecificInputs(
    expr: FunctionCallExpression,
    scope: Scope,
  ): CallInput[] | undefined {
    const name = expr.functionName;
    if (!this.stdRegistry || expr.instance || name.includes(".")) {
      return undefined;
    }
    if (this.calledInstance(name, scope) || this.ownMethod(name)) {
      return undefined;
    }
    if (!this.isStdCharFunction(name.toUpperCase())) return undefined;
    const desc = this.stdRegistry.lookup(name.toUpperCase());
    if (!desc) return undefined;
    // Each parameter keeps its place; a generic one has no type name.
    return desc.params.map((p) => ({
      name: p.name,
      type: {
        name: p.constraint === "specific" ? (p.specificType ?? "") : "",
        referenceKind: "none",
      },
      inOut: false,
    }));
  }

  /**
   * The inputs and in-outs of a library FUNCTION whose archive records its
   * parameters' POINTER TO, REF_TO and ARRAY shapes; undefined otherwise.
   */
  private libraryShapedFunctionInputs(
    expr: FunctionCallExpression,
    scope: Scope,
  ): CallInput[] | undefined {
    const name = expr.functionName;
    if (expr.instance || name.includes(".")) return undefined;
    if (this.calledInstance(name, scope) || this.ownMethod(name)) {
      return undefined;
    }
    const fn = this.symbolTables.lookupFunction(name);
    if (fn?.parameterShapes !== true || this.findUserFunction(name)) {
      return undefined;
    }
    return fn.parameters
      .filter((p) => p.isInput || p.isInOut)
      .flatMap((p) => {
        const type = (p.declaration as VarDeclaration | undefined)?.type;
        return type
          ? [
              {
                name: p.name,
                type,
                inOut: p.isInOut,
                lengthUnrecorded: true,
                fromLibrary: fn.stringLengthsRecorded !== true,
              },
            ]
          : [];
      });
  }

  /**
   * The inputs of a call the other resolvers leave out, with only its STRING,
   * WSTRING and library alias in-outs marked as in-outs: a library FUNCTION,
   * a library block's METHOD (`inst.M`) or an interface's (`itf.M`). Those
   * in-outs are then checked, warned about and copied as a local POU's are.
   */
  private stringInOutInputs(
    expr: FunctionCallExpression,
    scope: Scope,
  ): CallInput[] | undefined {
    const parts = expr.functionName.split(".");
    const sym =
      parts.length === 2 && expr.instance === undefined
        ? scope.lookup(parts[0]!)
        : undefined;
    const typeName =
      sym?.kind === "variable"
        ? (sym.declaration as VarDeclaration | undefined)?.type.name
        : undefined;
    const library =
      this.libraryShapedFunctionInputs(expr, scope) ??
      (typeName !== undefined
        ? this.libraryMethodInputs(typeName, parts[1]!)
        : undefined);
    if (library !== undefined) {
      return this.onlyStringInOuts(this.recordedOnly(library));
    }
    return this.onlyStringInOuts(
      typeName !== undefined
        ? this.interfaceMethodInputs(typeName, parts[1]!)
        : undefined,
    );
  }

  /** `inputs`, unless an archive that does not record every length declares them (left unchecked, as before). */
  private recordedOnly(
    inputs: CallInput[] | undefined,
  ): CallInput[] | undefined {
    return inputs?.some((input) => input.fromLibrary === true) === true
      ? undefined
      : inputs;
  }

  /** The inputs of METHOD `methodName` of library block `typeName` (or a base of it). */
  private libraryMethodInputs(
    typeName: string,
    methodName: string,
  ): CallInput[] | undefined {
    const found = this.libraryMethodOf(typeName, methodName);
    return found === undefined
      ? undefined
      : callInputsOfBlocks(found.method.varBlocks).map((input) => ({
          ...input,
          fromLibrary: !found.recorded,
        }));
  }

  /** The parameters of `inst.M(...)` where `inst` is an instance of a library block. */
  private libraryMethodParameters(
    expr: FunctionCallExpression,
    scope: Scope,
  ): MethodParams | undefined {
    const parts = expr.functionName.split(".");
    if (parts.length !== 2 || expr.instance !== undefined) return undefined;
    const sym = scope.lookup(parts[0]!);
    if (sym?.kind !== "variable") return undefined;
    const type = (sym.declaration as VarDeclaration | undefined)?.type;
    if (type === undefined || (type.referenceKind ?? "none") !== "none") {
      return undefined;
    }
    const found = this.libraryMethodOf(type.name, parts[1]!);
    return found === undefined
      ? undefined
      : this.methodParameters(found.method);
  }

  /**
   * METHOD `methodName` of library block `typeName` (or a base of it), with
   * whether its archive records every STRING length; undefined when a block
   * of this compile declares it or it is not found.
   */
  private libraryMethodOf(
    typeName: string,
    methodName: string,
  ): { method: MethodDeclaration; recorded: boolean } | undefined {
    const upper = methodName.toUpperCase();
    const seen = new Set<string>();
    let method: MethodDeclaration | undefined;
    let recorded = false;
    let current: string | undefined = typeName;
    while (method === undefined && current !== undefined) {
      if (seen.has(current.toUpperCase())) break;
      seen.add(current.toUpperCase());
      const name: string = current.toUpperCase();
      // A block of this compile that does not declare it: its base's.
      const own: FunctionBlockDeclaration | undefined =
        this.ast?.functionBlocks.find((f) => f.name.toUpperCase() === name);
      if (own !== undefined) {
        if (own.methods.some((m) => m.name.toUpperCase() === upper)) {
          return undefined;
        }
        current = own.extends;
        continue;
      }
      const fb = this.symbolTables.lookupFunctionBlock(current);
      if (fb?.libraryName === undefined) return undefined;
      method = fb
        .libraryMethods?.()
        ?.find((m) => m.name.toUpperCase() === upper);
      recorded =
        fb.stringLengthsRecorded === true ||
        fb.prototypeShapedMethods?.includes(upper) === true;
      current = fb.declaration.extends;
    }
    return method === undefined ? undefined : { method, recorded };
  }

  /** `inputs` with only its elementary (STRING included), library alias and REFERENCE TO in-outs marked; undefined without one. */
  private onlyStringInOuts(
    inputs: CallInput[] | undefined,
  ): CallInput[] | undefined {
    const checked = (input: CallInput): boolean => {
      if (!input.inOut) return false;
      // REFERENCE TO T: bound as checkReferenceInOut and inOutBindsTarget say
      if (
        input.type.referenceKind === "reference_to" &&
        (input.type.referenceChain?.length ?? 1) === 1 &&
        input.type.arrayDimensions === undefined
      ) {
        return true;
      }
      if ((input.type.referenceKind ?? "none") !== "none") return false;
      if (input.type.arrayDimensions !== undefined) return false;
      const upper = input.type.name.toUpperCase();
      return (
        isStringBase(upper) ||
        ELEMENTARY_TYPES[upper] !== undefined ||
        this.libraryAliasDefinition(upper) !== undefined
      );
    };
    const pointer = (input: CallInput): boolean =>
      input.inOut &&
      (input.type.referenceKind === "pointer_to" ||
        input.type.referenceKind === "ref_to");
    if (inputs?.some((i) => checked(i) || pointer(i)) !== true) {
      return undefined;
    }
    return inputs.map((input) =>
      checked(input)
        ? input
        : pointer(input)
          ? { ...input, inOut: false, pointerInOutOnly: true }
          : { ...input, inOut: false },
    );
  }

  /** The REF_TO check for each argument passed to a REF_TO input. */
  private validateReferenceArguments(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const inputs =
      this.callInputs(expr, scope) ??
      this.libraryShapedFunctionInputs(expr, scope);
    if (!inputs) return;
    stripEnEno(expr.arguments).forEach((arg, i) => {
      if (arg.isOutput) return;
      const argName = arg.name?.toUpperCase();
      const input =
        argName === undefined
          ? inputs[i]
          : inputs.find((p) => p.name.toUpperCase() === argName);
      if (!input) return;
      const shape = referenceShapeOf(input.type);
      if (!shape) return;
      // A manifest's REF_TO STRING carries no length: compare the base only.
      const unrecorded =
        input.lengthUnrecorded === true &&
        shape.length === undefined &&
        isStringBase(shape.base);
      this.validateReferenceValue(
        unrecorded ? { ...shape, lengthUnknown: true } : shape,
        arg.value,
        scope,
      );
    });
  }

  /**
   * One member of a struct, FB or program: from this compile's AST, or from a
   * library function block, whose members the symbol tables carry.
   */
  private readonly accessLookup: AccessLookup = {
    field: (typeName, fieldName) => this.lookupMember(typeName, fieldName),
    arrayElement: (typeName) =>
      this.ast ? resolveArrayElementAccessType(typeName, this.ast) : undefined,
  };

  private readonly lookupMember = (
    typeName: string,
    fieldName: string,
  ): VarDeclaration | undefined => {
    const local = this.ast
      ? resolveFieldDeclaration(typeName, fieldName, this.ast)
      : undefined;
    if (local) return local;
    const upper = fieldName.toUpperCase();
    // A library STRUCT, registered with its fields.
    const def = this.symbolTables.lookupType(typeName)?.declaration?.definition;
    if (def?.kind === "StructDefinition") {
      return def.fields.find((f) =>
        f.names.some((n) => n.toUpperCase() === upper),
      );
    }
    // A library block, or the one a block declared here extends, and its bases.
    let name: string | undefined =
      (this.ast && undeclaredFbAncestor(typeName, this.ast)) ?? typeName;
    for (let depth = 0; name !== undefined && depth < 32; depth++) {
      const fb = this.symbolTables.lookupFunctionBlock(name);
      if (!fb) return undefined;
      const member = [
        ...fb.inputs,
        ...fb.outputs,
        ...fb.inouts,
        ...fb.locals,
      ].find((m) => m.name.toUpperCase() === upper)?.declaration;
      if (member !== undefined) return member;
      name = fb.libraryName !== undefined ? fb.declaration.extends : undefined;
    }
    return undefined;
  };

  /** `THIS.member` (or `THIS^.member`) inside a function block. */
  private isSelfMember(expr: VariableExpression): boolean {
    return (
      expr.name.toUpperCase() === "THIS" &&
      expr.fieldAccess.length > 0 &&
      this.currentFBName !== undefined
    );
  }

  /** The expression reaches into a member: `s.r`, `a[1]`, `p^`. */
  private hasMemberAccess(expr: VariableExpression): boolean {
    return (
      expr.subscripts.length > 0 ||
      expr.fieldAccess.length > 0 ||
      expr.isDereference ||
      (expr.accessChain !== undefined && expr.accessChain.length > 0)
    );
  }

  /** An elementary type, or a struct, FB or enum this compile declares. */
  private isExactlyKnownType(name: string): boolean {
    if (ELEMENTARY_TYPES[canonicalElementaryName(name.toUpperCase())]) {
      return true;
    }
    if (this.isKnownCompositeType(name)) return true;
    const upper = name.toUpperCase();
    return (
      this.ast?.types.some(
        (td) =>
          td.name.toUpperCase() === upper &&
          td.definition.kind === "EnumDefinition",
      ) ?? false
    );
  }

  /**
   * Check if a type name refers to a known function block or struct type.
   */
  private isKnownCompositeType(name: string): boolean {
    if (!this.ast) return false;
    const upper = name.toUpperCase();
    if (this.ast.functionBlocks.some((fb) => fb.name.toUpperCase() === upper)) {
      return true;
    }
    if (
      this.ast.types.some(
        (td) =>
          td.name.toUpperCase() === upper &&
          td.definition.kind === "StructDefinition",
      )
    ) {
      return true;
    }
    // Also check library FBs via symbol tables
    if (this.symbolTables.lookupFunctionBlock(name)) {
      return true;
    }
    return false;
  }

  private validateCondition(
    condType: IECType | undefined,
    condExpr: Expression,
  ): void {
    if (!condType) return;

    // Conditions must be ANY_BIT (BOOL, BYTE, WORD, etc.)
    if (!_isTypeInCategory(condType, "ANY_BIT")) {
      this.addError(
        `Condition must be a boolean or bit type, got ${typeNameUtil(condType)}`,
        condExpr.sourceSpan.startLine,
        condExpr.sourceSpan.startCol,
        condExpr.sourceSpan.file,
      );
      return;
    }
    // --strict: a condition is a BOOL, not a bit string.
    if (
      this.strict &&
      condType.typeKind === "elementary" &&
      this.aliasBase((condType as ElementaryType).name) !== "BOOL"
    ) {
      this.addError(
        `Condition must be BOOL under --strict, got ${typeNameUtil(condType)}; compare it, e.g. ${typeNameUtil(condType)} <> 0`,
        condExpr.sourceSpan.startLine,
        condExpr.sourceSpan.startCol,
        condExpr.sourceSpan.file,
      );
    }
  }

  /** Calls written as statements (their value, if any, is discarded). */
  private statementCalls = new WeakSet<
    FunctionCallExpression | MethodCallExpression
  >();
  /** Calls already checked by refuseValuelessMethodCall. */
  private checkedValuelessCalls = new WeakSet<Expression>();

  /**
   * `x := M(k := 2)`: a METHOD without a result type, or an ACTION, called
   * as a value (own, inherited, a library base's or an instance's); g++
   * refused the `void`.
   */
  private refuseValuelessMethodCall(
    expr: FunctionCallExpression | MethodCallExpression,
    scope: Scope,
  ): void {
    if (this.statementCalls.has(expr)) return;
    if (this.checkedValuelessCalls.has(expr)) return;
    this.checkedValuelessCalls.add(expr);
    let method: MethodDeclaration | undefined;
    let name: string;
    if (expr.kind === "MethodCallExpression") {
      method = this.calledMethods.get(expr);
      name = expr.methodName;
    } else {
      if (expr.instance !== undefined) return;
      name = expr.functionName;
      const parts = name.split(".");
      method =
        parts.length === 2 && parts[0]!.toUpperCase() === "THIS"
          ? this.ownMethod(parts[1]!)
          : name.includes(".")
            ? this.dottedMethodAnywhere(name, scope)
            : this.ownMethod(name);
    }
    if (method === undefined || method.returnType !== undefined) return;
    this.addError(
      `${method.fromAction === true ? "ACTION" : "METHOD"} '${method.name}' returns no value: call it as a statement`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
  }
  /** Calls already checked by refuseInstanceCallValue. */
  private checkedInstanceCallValues = new WeakSet<FunctionCallExpression>();

  /**
   * `x := fb(...)`: a FUNCTION_BLOCK instance call used as a value, which it
   * has none of (also where a FUNCTION of its name exists, which the
   * instance hides).
   */
  private refuseInstanceCallValue(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (this.statementCalls.has(expr)) return;
    if (this.checkedInstanceCallValues.has(expr)) return;
    this.checkedInstanceCallValues.add(expr);
    const sym = scope.lookup(expr.functionName);
    if (sym?.kind === "program") return;
    this.addError(
      `'${expr.functionName}' is a FUNCTION_BLOCK instance: its call has no value`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
  }

  /** Calls already checked by checkBoundCall. */
  private checkedBoundCalls = new WeakSet<FunctionCallExpression>();

  /**
   * LOWER_BOUND / UPPER_BOUND (ARR, DIM), named or positional: ARR must be an
   * array (a dereferenced pointer or reference is), and a constant DIM
   * outside 1..rank is refused when the array's rank is known (a variable DIM
   * outside it faults at run time). A DIM of a known
   * enumeration is refused; with `checkDimType` (the call is not typed
   * otherwise) so is any other known type that is no integer. The argument
   * count is the analyzer's.
   */
  private checkBoundCall(
    expr: FunctionCallExpression,
    scope: Scope,
    checkDimType: boolean,
  ): void {
    const upper = expr.functionName.toUpperCase();
    if (upper !== "LOWER_BOUND" && upper !== "UPPER_BOUND") return;
    if (expr.instance || this.findUserFunction(upper)) return;
    if (this.ownMethod(upper) || this.libraryOverload(expr)) return;
    if (scope.lookup(upper)?.kind === "variable") return;
    if (this.checkedBoundCalls.has(expr)) return;
    this.checkedBoundCalls.add(expr);
    const args = stripEnEno([...expr.arguments]);
    if (args.length !== 2) return;
    const pick = (name: string, idx: number): Expression | undefined =>
      args.find((a) => a.name?.toUpperCase() === name)?.value ??
      (args[idx]?.name === undefined ? args[idx]?.value : undefined);
    const arr = pick("ARR", 0);
    const dim = pick("DIM", 1);
    if (arr === undefined || dim === undefined) return;
    const operand = this.boundOperand(arr, scope);
    if (operand !== undefined && "refused" in operand) {
      this.addError(
        `ARR of ${upper} must be an array, got ${operand.refused}`,
        arr.sourceSpan.startLine,
        arr.sourceSpan.startCol,
        arr.sourceSpan.file,
      );
    }
    const dimType =
      dim.kind === "LiteralExpression" && dim.literalType !== "INT"
        ? { name: dim.literalType, isEnum: false }
        : this.knownDimType(dim, scope);
    // validateFunctionCallArgs checks a typed call's elementary arguments; one
    // it found no type for (a test file's variable) is checked here
    if (
      dimType !== undefined &&
      (checkDimType || dimType.isEnum || dim.resolvedType === undefined)
    ) {
      this.addError(
        `Argument 'DIM' of '${upper}' expects ANY_INT, got ${dimType.name}`,
        dim.sourceSpan.startLine,
        dim.sourceSpan.startCol,
        dim.sourceSpan.file,
      );
      return;
    }
    if (operand !== undefined && "refused" in operand) return;
    const rank = operand?.rank;
    const value =
      this.constantIntegerValue(dim) ?? this.foldIntegerConstant(dim, scope, 0);
    if (value === undefined) return;
    // A constant DIM outside 1..rank of an array of a known rank
    const outOfShape = rank !== undefined && value > BigInt(rank);
    if (!outOfShape && value >= 1n) return;
    const shown = String(value);
    this.addError(
      rank !== undefined
        ? `${upper} has no dimension ${shown}: the array has ${rank}`
        : `${upper} has no dimension ${shown}: dimensions count from 1`,
      dim.sourceSpan.startLine,
      dim.sourceSpan.startCol,
      dim.sourceSpan.file,
    );
  }

  /**
   * A known type of DIM that is no integer; undefined otherwise. An
   * enumeration is also known untyped: a typed value (`E#A`) or a variable
   * declared of the type.
   */
  private knownDimType(
    dim: Expression,
    scope: Scope,
  ): { name: string; isEnum: boolean } | undefined {
    let e = dim;
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    const enumNamed = (name: string): IECType | undefined => {
      const sym = scope.lookup(name);
      return sym?.kind === "type" && sym.resolvedType.typeKind === "enum"
        ? sym.resolvedType
        : undefined;
    };
    let type = this.knownOperandType(dim, scope);
    if (type === undefined && e.kind === "VariableExpression") {
      if (e.typedLiteral === true) {
        type = enumNamed(e.name);
      } else if (
        e.fieldAccess.length === 0 &&
        e.subscripts.length === 0 &&
        !e.isDereference
      ) {
        const sym = scope.lookup(e.name);
        const declared =
          sym?.kind === "variable" || sym?.kind === "constant"
            ? (sym.declaration as VarDeclaration | undefined)?.type
            : undefined;
        if (
          declared !== undefined &&
          declared.arrayDimensions === undefined &&
          (declared.referenceKind ?? "none") === "none"
        ) {
          // A test file's variables carry their declaration only
          type =
            enumNamed(declared.name) ??
            ELEMENTARY_TYPES[
              canonicalElementaryName(this.aliasBase(declared.name))
            ];
        }
      }
    }
    if (type === undefined) return undefined;
    if (type.typeKind === "enum") {
      return { name: typeNameUtil(type), isEnum: true };
    }
    if (type.typeKind !== "elementary") return undefined;
    return _isTypeInCategory(type, "ANY_INT")
      ? undefined
      : { name: typeNameUtil(type), isEnum: false };
  }

  /**
   * The ARR operand of LOWER_BOUND / UPPER_BOUND: an array of a rank, or what
   * it is instead. Undefined when not known here (a call's result, a library
   * type).
   */
  private boundOperand(
    arr: Expression,
    scope: Scope,
  ): { rank: number } | { refused: string } | undefined {
    let e = arr;
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    if (
      e.kind === "LiteralExpression" ||
      e.kind === "ArrayLiteralExpression" ||
      e.kind === "StructInitializerExpression"
    ) {
      return { refused: "a literal" };
    }
    if (e.kind !== "VariableExpression") return undefined;
    const sym = scope.lookup(e.name);
    if (sym?.kind !== "variable" && sym?.kind !== "constant") return undefined;
    const declared = (sym.declaration as VarDeclaration | undefined)?.type;
    if (declared === undefined) return undefined;
    const type = this.hasMemberAccess(e)
      ? resolveAccessType(declared, e, this.accessLookup)
      : declared;
    return type === undefined ? undefined : this.arrayShapeOf(type);
  }

  /**
   * The rank of an array type through aliases, or what the type is instead.
   */
  private arrayShapeOf(
    type: AccessType,
  ): { rank: number } | { refused: string } | undefined {
    let current: AccessType = type;
    for (let depth = 0; depth < 32; depth++) {
      const kind = current.referenceKind ?? "none";
      if (kind === "pointer_to" || kind === "ref_to") {
        const shown = kind === "pointer_to" ? "POINTER TO" : "REF_TO";
        return { refused: `a ${shown}: dereference it with ^` };
      }
      if (kind !== "none") return undefined;
      if (current.arrayDimensions !== undefined) {
        return { rank: current.arrayDimensions.length };
      }
      const upper = current.name.toUpperCase();
      const vla = /^__VLA_(\d+)D_/.exec(upper);
      if (vla) return { rank: Number(vla[1]) };
      const def = this.ast?.types.find(
        (t) => t.name.toUpperCase() === upper,
      )?.definition;
      if (def === undefined) {
        const elementary = ELEMENTARY_TYPES[canonicalElementaryName(upper)];
        return elementary ? { refused: elementary.name } : undefined;
      }
      if (def.kind === "ArrayDefinition") {
        return { rank: def.dimensions.length };
      }
      if (def.kind !== "TypeReference") return { refused: current.name };
      current = def;
    }
    return undefined;
  }

  /**
   * A LOWER_BOUND / UPPER_BOUND call in an initial value that no typing
   * reached: its named arguments are bound and the call checked.
   */
  private checkInitialBoundCall(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const upper = expr.functionName.toUpperCase();
    if (upper !== "LOWER_BOUND" && upper !== "UPPER_BOUND") return;
    if (this.checkedBoundCalls.has(expr)) return;
    this.bindStdFunctionCallArguments(expr, scope);
    this.checkBoundCall(expr, scope, true);
  }

  /**
   * The type of the inputs SEL or MUX selects from: the one type of its typed
   * inputs (untyped constants adapt); else undefined (left generic).
   */
  /**
   * The string kind SEL, MUX, MOVE, MIN, MAX or LIMIT returns when every input
   * it selects from is a STRING, or every one a WSTRING; undefined otherwise.
   */
  private selectedStringKind(
    value: Expression,
  ): "STRING" | "WSTRING" | undefined {
    const v = unparenthesized(value);
    if (v.kind !== "FunctionCallExpression") return undefined;
    const inputs = passThroughArguments(
      v,
      (name) => this.findUserFunction(name) !== undefined,
    );
    if (inputs === undefined || inputs.length === 0) return undefined;
    const kinds = new Set(inputs.map((e) => this.stringKindOf(e.resolvedType)));
    const [kind] = kinds;
    return kinds.size === 1 ? kind : undefined;
  }

  private selectedInputsType(
    values: Argument[],
    scope: Scope,
  ): IECType | undefined {
    // `SEL(g, p, ADR(x))`: typed as `p` is, by its target, whatever the order
    const selected = this.selectedPointerType(values, scope);
    if (selected !== undefined && accessLevels(selected).length === 1) {
      const target = this.resolveNamedType(selected.name);
      if (target !== undefined) return target;
    }
    const types = values.map((a) => a.value.resolvedType);
    // Strings and characters keep their own rules (checkCharStdArguments)
    if (
      types.some(
        (t) =>
          t === undefined ||
          isGenericGroupType(t) ||
          this.stringKindOf(t) !== undefined ||
          this.charTypeOf(t) !== undefined,
      )
    ) {
      return undefined;
    }
    const typed = values
      .filter((a) => this.untypedConstantKind(a.value) === undefined)
      .map((a) => a.value.resolvedType!);
    // Constants only: left generic, as the constants take their type from the use.
    const candidates = typed;
    const first = candidates[0];
    if (first === undefined) return undefined;
    const name = typeNameUtil(first).toUpperCase();
    if (candidates.every((t) => typeNameUtil(t).toUpperCase() === name)) {
      return first;
    }
    // A date or time beside its long form: the long one (Ed. 3 implicit conversion)
    const names = new Set(
      candidates.map((t) =>
        canonicalElementaryName(
          typeNameUtil(this.elementaryAliasBase(t)).toUpperCase(),
        ),
      ),
    );
    if (names.size !== 2) return undefined;
    const [a, b] = [...names] as [string, string];
    const long =
      LONG_TEMPORAL_OF[a] === b ? b : LONG_TEMPORAL_OF[b] === a ? a : undefined;
    return long !== undefined ? ELEMENTARY_TYPES[long] : undefined;
  }

  /** `5 - ldt` already warned. */
  private numberMinusWarned = new WeakSet<BinaryExpression>();

  /** MUL/DIV calls of a duration whose second argument was refused. */
  private durationArgumentRefused = new WeakSet<FunctionCallExpression>();
  /** Calls checked for an unbound VAR_OUTPUT ARRAY[*] (reported once). */
  private unboundViewChecked = new WeakSet<FunctionCallExpression>();
  /** Table 35 typed-name calls refused already (reported once). */
  private table35Refused = new WeakSet<FunctionCallExpression>();

  /** MUL/DIV duration calls whose bit-string factor --strict refused. */
  private strictDurationRefused = new WeakSet<FunctionCallExpression>();

  /** Standard-function calls with an enumeration argument refused by refuseEnumNumericArgument. */
  private enumArgumentCalls = new WeakSet<FunctionCallExpression>();

  /** Calls whose enumeration selector refuseEnumSelector checked: true when refused. */
  private enumSelectorChecked = new WeakMap<FunctionCallExpression, boolean>();

  /**
   * SEL's G (a BOOL) or MUX's K (an integer) of an enumeration: refused in
   * every mode, once per call (no C++ overload takes it). True when refused.
   */
  private refuseEnumSelector(expr: FunctionCallExpression): boolean {
    const known = this.enumSelectorChecked.get(expr);
    if (known !== undefined) return known;
    const upper = expr.functionName.toUpperCase();
    const selector = stripEnEno([...expr.arguments])[0]?.value;
    const type = selector?.resolvedType;
    const refused =
      (upper === "SEL" || upper === "MUX") &&
      selector !== undefined &&
      type?.typeKind === "enum";
    this.enumSelectorChecked.set(expr, refused);
    if (refused) {
      const [name, expected, advice] =
        upper === "SEL"
          ? ["G", "BOOL", "no BOOL: compare it with one of its values"]
          : ["K", "INT", "no integer: convert it with TO_INT or the like"];
      this.addError(
        `Argument '${name}' of '${upper}' expects ${expected}, got ${typeNameUtil(type)}; an enumeration is ${advice}`,
        selector.sourceSpan.startLine,
        selector.sourceSpan.startCol,
        selector.sourceSpan.file,
      );
    }
    return refused;
  }

  /**
   * MIN, MAX or LIMIT of an unsigned operand of 32 bits or more, or a bit
   * string, beside a signed one no wider: the C++ compares them unsigned, so
   * `MAX(ud, d)` with `d = -5` is the negative one. A warning for a signed
   * variable (an error under --strict); an error for a negative constant
   * beside 64 bits.
   */
  private checkMixedSignSelection(expr: FunctionCallExpression): void {
    const upper = expr.functionName.toUpperCase();
    if (upper !== "MAX" && upper !== "MIN" && upper !== "LIMIT") return;
    if (
      expr.instance ||
      this.findUserFunction(upper) ||
      this.ownMethod(upper)
    ) {
      return;
    }
    const args = stripEnEno([...expr.arguments]).map((a) => a.value);
    const nameOf = (e: Expression): string | undefined => {
      const t = e.resolvedType;
      return t?.typeKind === "elementary"
        ? this.aliasBase(typeNameUtil(t)).toUpperCase()
        : undefined;
    };
    const constant = (e: Expression): boolean => {
      const inner = unparenthesized(e);
      return (
        inner.kind === "LiteralExpression" ||
        (inner.kind === "UnaryExpression" &&
          unparenthesized(inner.operand).kind === "LiteralExpression")
      );
    };
    const negative = (e: Expression): boolean => {
      const inner = unparenthesized(e);
      return (
        inner.kind === "UnaryExpression" &&
        inner.operator === "-" &&
        unparenthesized(inner.operand).kind === "LiteralExpression"
      );
    };
    const first = args
      .map((e, i) => {
        const inner = unparenthesized(e);
        // An __XWORD product balanced by its old type (xwordNumberBalance)
        const balanced =
          inner.kind === "BinaryExpression" &&
          inner.xwordNumberBalance !== undefined;
        return { e, i, n: constant(e) || balanced ? undefined : nameOf(e) };
      })
      .filter(
        (o): o is { e: Expression; i: number; n: string } =>
          o.n !== undefined &&
          UNSIGNED_BITS[o.n] !== undefined &&
          (UNSIGNED_BITS[o.n]! >= 32 || BIT_STRING_NAMES.has(o.n)),
      )
      .sort((a, b) => UNSIGNED_BITS[b.n]! - UNSIGNED_BITS[a.n]!)[0];
    if (first === undefined) return;
    const unsigned = first.n;
    const bits = UNSIGNED_BITS[unsigned]!;
    for (const [i, e] of args.entries()) {
      if (constant(e)) {
        if (!negative(e) || bits < 64) continue;
      } else {
        const n = nameOf(e);
        if (n === undefined || SIGNED_BITS[n] === undefined) continue;
        if (SIGNED_BITS[n] > bits) continue;
        // Of one width, the first operand's type is the one compared in: a signed one before a bit string
        if (
          SIGNED_BITS[n] === bits &&
          BIT_STRING_NAMES.has(unsigned) &&
          i < first.i
        ) {
          continue;
        }
      }
      const signedName = constant(e) ? "negative constant" : nameOf(e)!;
      const message = `${upper} compares ${unsigned} and ${signedName} as unsigned: a negative value counts as a large ${unsigned}; convert one of them`;
      const at = e.sourceSpan;
      if (constant(e) || this.strict || this.inOutErrors) {
        this.addError(message, at.startLine, at.startCol, at.file);
      } else {
        this.addWarning(message, at.startLine, at.startCol, at.file);
      }
      return;
    }
  }

  /** Comparisons already reported by {@link checkMixedSignComparison}. */
  private mixedSignCompareReported = new WeakSet<Expression>();

  /**
   * Two compared operands mixing an unsigned integer of 32 bits or more
   * (DWORD and LWORD among them) and a signed one no wider, or a negative
   * constant: the unsigned type, the other operand's description and node.
   */
  private mixedSignPair(
    a: Expression,
    b: Expression,
  ): { unsigned: string; signed: string; at: Expression } | undefined {
    const nameOf = (e: Expression): string | undefined => {
      const t = e.resolvedType;
      return t?.typeKind === "elementary"
        ? this.aliasBase(typeNameUtil(t)).toUpperCase()
        : undefined;
    };
    const constant = (e: Expression): boolean => {
      const inner = unparenthesized(e);
      return (
        inner.kind === "LiteralExpression" ||
        (inner.kind === "UnaryExpression" &&
          unparenthesized(inner.operand).kind === "LiteralExpression")
      );
    };
    const negative = (e: Expression): boolean => {
      const inner = unparenthesized(e);
      if (inner.kind === "LiteralExpression") {
        return typeof inner.value === "number" && inner.value < 0;
      }
      return (
        inner.kind === "UnaryExpression" &&
        inner.operator === "-" &&
        unparenthesized(inner.operand).kind === "LiteralExpression"
      );
    };
    // An __XWORD product balanced by its old type (xwordNumberBalance)
    const balanced = (e: Expression): boolean => {
      const inner = unparenthesized(e);
      return (
        inner.kind === "BinaryExpression" &&
        inner.xwordNumberBalance !== undefined
      );
    };
    for (const [one, other] of [
      [a, b],
      [b, a],
    ] as const) {
      // An untyped constant expression (`SHL(1, 40)`) takes the other operand's type
      if (
        constant(one) ||
        balanced(one) ||
        this.untypedConstantKind(one) !== undefined
      ) {
        continue;
      }
      const unsigned = nameOf(one);
      if (unsigned === undefined || (UNSIGNED_BITS[unsigned] ?? 0) < 32) {
        continue;
      }
      if (constant(other)) {
        return negative(other)
          ? { unsigned, signed: "a negative constant", at: other }
          : undefined;
      }
      if (balanced(other) || this.untypedConstantKind(other) !== undefined) {
        return undefined;
      }
      const n = nameOf(other);
      if (n === undefined || SIGNED_BITS[n] === undefined) return undefined;
      if (SIGNED_BITS[n] > UNSIGNED_BITS[unsigned]!) return undefined;
      return { unsigned, signed: `signed ${n}`, at: other };
    }
    return undefined;
  }

  /**
   * A comparison operator of an unsigned integer of 32 bits or more and a
   * signed one, or a negative constant: C++ compares them unsigned. Of 32
   * bits, both are compared as LINT (`compareAs`); of 64 bits, through the
   * runtime's by-value `iec_cmp_*` (`compareByValue`). Either gives the value,
   * and it warns (an error under --strict).
   */
  private checkMixedSignComparison(expr: BinaryExpression): void {
    const pair = this.mixedSignPair(expr.left, expr.right);
    if (pair === undefined) return;
    const wide = UNSIGNED_BITS[pair.unsigned]! < 64;
    if (wide) expr.compareAs = "LINT";
    else expr.compareByValue = pair.at === expr.left ? "right" : "left";
    if (this.mixedSignCompareReported.has(expr)) return;
    this.mixedSignCompareReported.add(expr);
    const message = `'${expr.operator}' mixes unsigned ${pair.unsigned} and ${pair.signed}: compared by value${wide ? " as LINT" : ""}; convert one of them`;
    const at = pair.at.sourceSpan;
    if (this.strict || this.inOutErrors) {
      this.addError(message, at.startLine, at.startCol, at.file);
    } else {
      this.addWarning(message, at.startLine, at.startCol, at.file);
    }
  }

  /**
   * The standard GT, GE, EQ, LE, LT or NE of adjacent operands that mix an
   * unsigned integer of 32 bits or more and a signed one: the runtime
   * compares them by value, and it warns as the operators do (an error
   * under --strict).
   */
  private checkMixedSignCompareCall(expr: FunctionCallExpression): void {
    const upper = expr.functionName.toUpperCase();
    if (!["GT", "GE", "EQ", "LE", "LT", "NE"].includes(upper)) return;
    if (
      expr.instance ||
      this.findUserFunction(upper) ||
      this.ownMethod(upper)
    ) {
      return;
    }
    const args = stripEnEno([...expr.arguments])
      .filter((a) => !a.isOutput)
      .map((a) => a.value);
    for (let k = 0; k + 1 < args.length; k++) {
      const pair = this.mixedSignPair(args[k]!, args[k + 1]!);
      if (pair === undefined) continue;
      if (this.mixedSignCompareReported.has(expr)) return;
      this.mixedSignCompareReported.add(expr);
      const message = `${upper} mixes unsigned ${pair.unsigned} and ${pair.signed}: compared by value; convert one of them`;
      const at = pair.at.sourceSpan;
      if (this.strict || this.inOutErrors) {
        this.addError(message, at.startLine, at.startCol, at.file);
      } else {
        this.addWarning(message, at.startLine, at.startCol, at.file);
      }
      return;
    }
  }

  /**
   * The result of the standard SEL or MUX when any selected input is an
   * enumeration: that enumeration when every one is of it (aliases are the
   * enumeration), else "refused" after an error. Undefined otherwise.
   */
  private selectionEnumResult(
    expr: FunctionCallExpression,
  ): IECType | "refused" | undefined {
    const upper = expr.functionName.toUpperCase();
    // MAX, MIN or LIMIT of one enumeration's values (outside iec-3 and --strict)
    if (
      (upper === "MAX" || upper === "MIN" || upper === "LIMIT") &&
      !expr.instance &&
      !this.findUserFunction(upper) &&
      !this.ownMethod(upper) &&
      !this.strict &&
      !this.inOutErrors &&
      this.sameEnumOrdering(expr)
    ) {
      return stripEnEno([...expr.arguments])[0]!.value.resolvedType;
    }
    if (upper !== "SEL" && upper !== "MUX") return undefined;
    if (expr.instance || this.findUserFunction(upper)) return undefined;
    if (this.ownMethod(upper)) return undefined;
    if (this.unboundStdFunctionCalls.has(expr)) return undefined;
    if (this.refuseEnumSelector(expr)) return "refused";
    const values = stripEnEno([...expr.arguments]).slice(1);
    // Pointers to an enumeration: refuseMixedPointerSelection judges them
    const scope = this.lastResolvedScope;
    if (
      scope !== undefined &&
      values.some(
        (a) => this.selectionPointerSignature(a.value, scope) !== undefined,
      )
    ) {
      return undefined;
    }
    const types = values.map((a) => a.value.resolvedType);
    const enumType = types.find((t) => t?.typeKind === "enum");
    if (enumType === undefined) return undefined;
    const name = typeNameUtil(enumType).toUpperCase();
    const at = types.findIndex(
      (t) =>
        t !== undefined &&
        (t.typeKind !== "enum" || typeNameUtil(t).toUpperCase() !== name),
    );
    const other = values[at];
    if (other === undefined) return enumType;
    this.addError(
      `The inputs of ${upper} must be of one type: got ${typeNameUtil(enumType)} and ${typeNameUtil(other.value.resolvedType!)}`,
      other.value.sourceSpan.startLine,
      other.value.sourceSpan.startCol,
      other.value.sourceSpan.file,
    );
    return "refused";
  }

  /** Indices already checked by refuseEnumIndex. */
  private checkedEnumIndices = new WeakSet<Expression>();

  /** An enumeration value or an address as an array index: neither is a C++ index. */
  private refuseEnumIndex(index: Expression, scope: Scope): void {
    if (this.checkedEnumIndices.has(index)) return;
    this.checkedEnumIndices.add(index);
    const type = index.resolvedType;
    // `a[ADR(x)]`: an address is no index (the C++ subscript takes an integer)
    // A REF_TO is refused in every dialect; an ADR form or a POINTER TO only
    // with pointer_to (refused already without it), a user FUNCTION ADR's call never
    const inner = unparenthesized(index);
    const refTo =
      inner.kind === "RefExpression" ||
      (inner.kind === "VariableExpression" &&
        this.declaredReferenceShape(inner, scope)?.chain[0] === "ref_to");
    const pointer =
      this.features.has("pointer_to") &&
      !(isAddressOf(inner) && this.findUserFunction("ADR") !== undefined) &&
      this.isAddressValue(index, scope);
    if (refTo || pointer) {
      this.addError(
        "Array index must be an integer, got an address; convert it explicitly",
        index.sourceSpan.startLine,
        index.sourceSpan.startCol,
        index.sourceSpan.file,
      );
      return;
    }
    if (type?.typeKind !== "enum") return;
    this.addError(
      `Array index must be an integer, got ${typeNameUtil(type)}`,
      index.sourceSpan.startLine,
      index.sourceSpan.startCol,
      index.sourceSpan.file,
    );
  }

  /**
   * A CASE label of another type than an enumeration selector, or an
   * enumeration label of an integer selector: never equal in the C++.
   */
  private validateCaseLabelType(
    selectorType: IECType | undefined,
    label: Expression,
  ): void {
    const labelType = label.resolvedType;
    if (selectorType === undefined || labelType === undefined) return;
    const selectorEnum = selectorType.typeKind === "enum";
    const labelEnum = labelType.typeKind === "enum";
    if (!selectorEnum && !labelEnum) return;
    if (
      selectorEnum &&
      labelEnum &&
      typeNameUtil(selectorType).toUpperCase() ===
        typeNameUtil(labelType).toUpperCase()
    ) {
      return;
    }
    const other = selectorEnum ? labelType : selectorType;
    if (other.typeKind !== "enum" && other.typeKind !== "elementary") return;
    this.addError(
      `CASE label of type ${typeNameUtil(labelType)} does not match the selector of type ${typeNameUtil(selectorType)}`,
      label.sourceSpan.startLine,
      label.sourceSpan.startCol,
      label.sourceSpan.file,
    );
  }

  private validateCaseSelector(
    selectorType: IECType,
    selectorExpr: Expression,
  ): void {
    // CASE selector must be ANY_INT, ANY_BIT, or enum (IEC 61131-3: ordinal types)
    // An alias of an elementary type is checked as that type.
    const base =
      selectorType.typeKind === "elementary"
        ? (ELEMENTARY_TYPES[
            this.ordinalBase((selectorType as ElementaryType).name)
          ] ?? selectorType)
        : selectorType;
    if (
      !_isTypeInCategory(base, "ANY_INT") &&
      !_isTypeInCategory(base, "ANY_BIT") &&
      selectorType.typeKind !== "enum" &&
      this.charTypeOf(selectorType) === undefined
    ) {
      this.addError(
        `CASE selector must be an integer, bit, or enum type, got ${typeNameUtil(selectorType)}`,
        selectorExpr.sourceSpan.startLine,
        selectorExpr.sourceSpan.startCol,
        selectorExpr.sourceSpan.file,
      );
    }
  }

  /**
   * MAX, MIN and LIMIT order numbers, strings and times, not enumerations.
   * True when an enumeration argument was refused.
   */
  /** MAX, MIN or LIMIT whose every input is a value of one enumeration. */
  private sameEnumOrdering(expr: FunctionCallExpression): boolean {
    const upper = expr.functionName.toUpperCase();
    if (upper !== "MAX" && upper !== "MIN" && upper !== "LIMIT") return false;
    const args = stripEnEno(expr.arguments);
    if (args.length < 2 || args.some((a) => a.isOutput)) return false;
    const names = args.map((a) =>
      a.value.resolvedType?.typeKind === "enum"
        ? typeNameUtil(a.value.resolvedType).toUpperCase()
        : undefined,
    );
    return names[0] !== undefined && names.every((n) => n === names[0]);
  }

  /**
   * A POINTER TO, REF_TO or REFERENCE TO operand of a standard function: its
   * C++ type, whether an overload can take it, and the spelling for a message.
   * A bare REFERENCE TO is dereferenced by codegen, so its target is the value.
   */
  private pointerOperandInfo(
    value: Expression,
    scope: Scope,
  ): {
    pointerish: boolean;
    allowedRefToElementary: boolean;
    signature: string | undefined;
    targetSignature: string | undefined;
    chain: ReferenceKind[];
    canonicalBase: string;
  } {
    let inner = value;
    while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
    // A pointer offset (`p + 2`) is still the pointer's C++ type
    if (inner.kind === "BinaryExpression") {
      const left = this.pointerOperandInfo(inner.left, scope);
      const right = this.pointerOperandInfo(inner.right, scope);
      const lp = left.pointerish || left.chain.length > 0;
      const rp = right.pointerish || right.chain.length > 0;
      if (inner.operator === "+") {
        if (lp) return left;
        if (rp) return right;
      } else if (inner.operator === "-") {
        // `p - n` offsets a pointer; `p - q` is a byte count
        if (lp && !rp) return left;
        if (rp && !lp) return right;
      }
    }
    const type = inner.resolvedType;
    const shape = this.declaredReferenceShape(inner, scope);
    let chain = shape?.chain ?? [];
    let base = shape?.base ?? "";
    // A variable declared through a TYPE alias of a pointer keeps no shape
    if (
      chain.length === 0 &&
      inner.kind === "VariableExpression" &&
      inner.fieldAccess.length === 0 &&
      inner.subscripts.length === 0 &&
      !inner.isDereference
    ) {
      let ref = this.declaredVariableType(inner, scope);
      const seen = new Set<string>();
      while (ref !== undefined && !seen.has(ref.name.toUpperCase())) {
        seen.add(ref.name.toUpperCase());
        if ((ref.referenceKind ?? "none") !== "none") {
          chain = ref.referenceChain ?? [ref.referenceKind];
          base = ref.name;
          break;
        }
        const def = this.ast?.types.find(
          (t) => t.name.toUpperCase() === ref!.name.toUpperCase(),
        )?.definition;
        if (def?.kind !== "TypeReference") break;
        ref = def;
      }
    }
    const lengthSuffix = shape?.length !== undefined ? `(${shape.length})` : "";
    const canonicalBase =
      base === ""
        ? ""
        : canonicalElementaryName(
            this.subrangeBase(this.aliasBase(base)),
          ).toUpperCase();
    const baseText = `${canonicalBase}${lengthSuffix}`;
    const baseElementary =
      canonicalBase !== "" && ELEMENTARY_TYPES[canonicalBase] !== undefined;
    const resolved =
      type?.typeKind === "elementary"
        ? (this.resolveNamedType(typeNameUtil(type)) ?? type)
        : type;
    const allowedRefToElementary =
      chain.length === 1 && chain[0] === "reference_to" && baseElementary;
    const valueName =
      resolved === undefined ? undefined : typeNameUtil(resolved).toUpperCase();
    const canonicalValue =
      valueName === undefined
        ? undefined
        : ELEMENTARY_TYPES[
              canonicalElementaryName(
                this.subrangeBase(this.aliasBase(valueName)),
              ).toUpperCase()
            ] !== undefined
          ? canonicalElementaryName(
              this.subrangeBase(this.aliasBase(valueName)),
            ).toUpperCase()
          : valueName;
    const written =
      chain.length > 0 ? referenceChainText(chain, baseText) : canonicalValue;
    const target =
      chain.length > 0 && chain[0] === "reference_to"
        ? chain.length > 1
          ? referenceChainText(chain.slice(1), baseText)
          : baseText
        : written;
    return {
      pointerish:
        !allowedRefToElementary &&
        (chain.length > 0 || resolved?.typeKind === "reference"),
      allowedRefToElementary,
      signature: written,
      targetSignature: target,
      chain,
      canonicalBase,
    };
  }

  private refusePointerOperandArguments(
    expr: FunctionCallExpression,
    nameUpper: string,
    desc: { params: ReadonlyArray<{ name: string; constraint: string }> },
    scope: Scope,
  ): boolean {
    if (
      !POINTER_OPERAND_FUNCTIONS.has(nameUpper) ||
      !this.isStandardFunctionName(nameUpper)
    ) {
      return false;
    }
    const args = stripEnEno([...expr.arguments]).filter((a) => !a.isOutput);
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!;
      let value = arg.value;
      while (value.kind === "ParenthesizedExpression") {
        value = value.expression;
      }
      // `MAX(r + 4, 0)`: the arithmetic's own error is the only one
      if (this.holdsRefusedReferenceArithmetic(value)) return true;
      const info = this.pointerOperandInfo(value, scope);
      const user = (name: string): boolean =>
        this.findUserFunction(name) !== undefined;
      const address =
        !this.isAddressDifference(value) &&
        (addressSource(value, user, this.isPointerRead) !== undefined ||
          addressMisuse(value, user, this.isPointerRead));
      const named =
        arg.name === undefined
          ? undefined
          : desc.params.find(
              (p) => p.name.toUpperCase() === arg.name!.toUpperCase(),
            );
      const param = named ?? desc.params[i];
      const constraint =
        param?.constraint ??
        desc.params[desc.params.length - 1]?.constraint ??
        "ANY_ELEMENTARY";
      // Only the math functions have no other check for an address operand
      if (address && !["ABS", "NEG"].includes(nameUpper)) continue;
      // An address beside an INT input (SHL's N, MID's P) has its own check
      const slot = constraint.toUpperCase();
      const integerSlot =
        slot === "SPECIFIC" ||
        /^(ANY_)?(SINT|INT|DINT|LINT|USINT|UINT|UDINT|ULINT)$/.test(slot);
      if (integerSlot) continue;
      if (!address && (!info.pointerish || info.allowedRefToElementary)) {
        continue;
      }
      const got = info.pointerish
        ? (info.signature ?? "a pointer-like type")
        : "__XWORD (an address)";
      const name = param?.name ?? `IN${i + 1}`;
      this.addError(
        `Argument '${name}' of '${nameUpper}' expects ${constraint}, got ${got}`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
      return true;
    }
    return false;
  }

  /**
   * SEL and MUX of POINTER TO values: one type only. Same-type pointers build;
   * mixing pointer types (or a pointer and a value) has no C++ common type.
   * `ADR(x)` beside a pointer is `POINTER TO` x's type.
   */
  private refuseMixedPointerSelection(
    expr: FunctionCallExpression,
    nameUpper: string,
    scope: Scope,
  ): boolean {
    if (
      (nameUpper !== "SEL" && nameUpper !== "MUX") ||
      !this.isStandardFunctionName(nameUpper)
    ) {
      return false;
    }
    const values = stripEnEno([...expr.arguments])
      .filter((a) => !a.isOutput)
      .slice(1)
      .map((a) => a.value);
    if (values.length < 2) return false;
    // `SEL(g, p, r + 4)`: the arithmetic's own error is the only one
    if (values.some((v) => this.holdsRefusedReferenceArithmetic(v))) {
      this.refusedSelections.add(expr);
      return true;
    }
    // Declared types where every input has one, else the expression shapes
    const exact = values.map((v) => this.selectionKey(v, scope));
    const legacy = exact.every((k) => k !== undefined) ? undefined : true;
    const pointerSignatures = values.map((v) =>
      this.selectionPointerSignature(v, scope, legacy),
    );
    const first = pointerSignatures.find((x) => x !== undefined);
    if (first === undefined) return false;
    // Name the value beside a pointer by its type
    const signatures = values.map(
      (value, i) =>
        pointerSignatures[i] ??
        this.selectionAddressSignature(value, scope, legacy) ??
        this.pointerOperandInfo(value, scope).signature ??
        "a value",
    );
    if (signatures.every((x) => x === first)) return false;
    // `SEL(g, r, ADR(x))`: C++ selects a REF_TO; only a REF_TO stores it
    const refTo = signatures.find((x) => x.startsWith("REF_TO "));
    if (
      refTo !== undefined &&
      signatures.every(
        (x, i) =>
          x === refTo ||
          (isAdrCall(values[i]!, this.findUserFunction("ADR") !== undefined) &&
            x === `POINTER TO ${refTo.slice("REF_TO ".length)}` &&
            // `ADR(px^)` is a raw address C++ does not convert to a REF_TO
            !adrThroughDereference(values[i]!)),
      )
    ) {
      const message = `'${nameUpper}' mixes ${signatures.join(" and ")} through ADR; the selection is a ${refTo}`;
      const span = expr.sourceSpan;
      if (this.strict) {
        this.addError(message, span.startLine, span.startCol, span.file);
        this.refusedSelections.add(expr);
        return true;
      }
      this.addWarning(message, span.startLine, span.startCol, span.file);
      return false;
    }
    this.addError(
      `'${nameUpper}' mixes ${signatures.join(" and ")}; a selection takes one type`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    this.refusedSelections.add(expr);
    return true;
  }

  /**
   * SEL and MUX of a FUNCTION_BLOCK instance: only beside instances of that
   * same block (`SEL(g, o, o2)`); beside a value or another block's instance
   * (`SEL(g, o, xw)`) there is no C++ common type. MAX, MIN and LIMIT take
   * none: `MAX(THIS, xw)` where THIS stays an instance (the argument check
   * refuses a declared instance).
   */
  private refuseInstanceSelection(
    expr: FunctionCallExpression,
    nameUpper: string,
    desc: { params: ReadonlyArray<{ name: string; constraint: string }> },
    scope: Scope,
  ): boolean {
    if (nameUpper === "MAX" || nameUpper === "MIN" || nameUpper === "LIMIT") {
      let refused = false;
      stripEnEno(expr.arguments).forEach((arg, i) => {
        const kind = arg.isOutput
          ? undefined
          : this.uncomparableOperand(arg.value, scope);
        if (
          kind === undefined ||
          !("fb" in kind) ||
          arg.value.resolvedType?.typeKind === "elementary"
        ) {
          return;
        }
        const param = desc.params[i];
        this.addError(
          `Argument '${param?.name ?? `IN${i + 1}`}' of '${nameUpper}' expects ${param?.constraint ?? "ANY_ELEMENTARY"}, got ${kind.fb}`,
          arg.value.sourceSpan.startLine,
          arg.value.sourceSpan.startCol,
          arg.value.sourceSpan.file,
        );
        refused = true;
      });
      return refused;
    }
    if (nameUpper !== "SEL" && nameUpper !== "MUX") return false;
    const values = stripEnEno([...expr.arguments])
      .filter((a) => !a.isOutput)
      .slice(1)
      .map((a) => a.value);
    const kinds = values.map((v) => this.uncomparableOperand(v, scope));
    const blocks = kinds.map((k) =>
      k !== undefined && "fb" in k ? k.fb.toUpperCase() : undefined,
    );
    const first = blocks.find((b) => b !== undefined);
    if (first === undefined || blocks.every((b) => b === first)) return false;
    const signatures = values.map((v, i) => {
      const k = kinds[i];
      if (k !== undefined && "fb" in k) return k.fb;
      return v.resolvedType !== undefined
        ? typeNameUtil(v.resolvedType)
        : "a value";
    });
    this.addError(
      `'${nameUpper}' mixes ${[...new Set(signatures)].join(" and ")}; a selection of an instance takes instances of its FUNCTION_BLOCK only`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    this.refusedSelections.add(expr);
    return true;
  }

  /**
   * The standard `ADR(x)` of an address offset by an integer (`ADR(x) + n`,
   * `n + ADR(x)`, `ADR(x) - n`, at any depth); undefined for anything else,
   * a plain `ADR(x)` included. The offset keeps x's pointer type in C++.
   */
  private adrOffsetCall(
    value: Expression,
    scope: Scope,
  ): Expression | undefined {
    const inner = unparenthesized(value);
    if (
      inner.kind !== "BinaryExpression" ||
      (inner.operator !== "+" && inner.operator !== "-")
    ) {
      return undefined;
    }
    const userAdr = this.findUserFunction("ADR") !== undefined;
    const address = (e: Expression): Expression | undefined =>
      isAdrCall(e, userAdr) ? unparenthesized(e) : this.adrOffsetCall(e, scope);
    // A POINTER TO read is typed by its pointee: no offset
    const integer = (e: Expression): boolean =>
      e.resolvedType !== undefined &&
      this.isIntegerType(e.resolvedType) &&
      !this.isAddressOperand(e, scope) &&
      !this.isPointerRead(e) &&
      address(e) === undefined;
    const left = address(inner.left);
    if (left !== undefined && integer(inner.right)) return left;
    if (inner.operator !== "+") return undefined;
    const right = address(inner.right);
    return right !== undefined && integer(inner.left) ? right : undefined;
  }

  /**
   * `a1 + 1`, `-a1`, `NOT a1`, `a1 AND m`: an ARRAY operand of an arithmetic,
   * bitwise or unary operator (C++ has no such operator). Refused at the first
   * such operand; true when refused.
   */
  private refuseArrayOperand(
    operator: string,
    operands: readonly Expression[],
    scope: Scope,
  ): boolean {
    const operand = operands.map(unparenthesized).find((o) => {
      const kind = this.uncomparableOperand(o, scope);
      return kind !== undefined && "array" in kind;
    });
    if (operand?.kind !== "VariableExpression") return false;
    const span = operand.sourceSpan;
    this.addError(
      `'${this.chainText(operand)}' is an ARRAY, which ${operator} cannot take; apply it to its elements`,
      span.startLine,
      span.startCol,
      span.file,
    );
    return true;
  }

  /**
   * ARRAY operands no C++ overload takes: `MAX(THIS.a1, 1)`, `ADD(THIS.a1, 1)`
   * (an operand typed as an ARRAY is refused by the constraint check), and a
   * SEL/MUX of an ARRAY beside a scalar or an ARRAY of other bounds or
   * element (`SEL(c, a1, i)`, `SEL(c, a1, a4)`). Only operands of known
   * declared shape are judged; true when refused.
   */
  private refuseArrayArguments(
    expr: FunctionCallExpression,
    nameUpper: string,
    desc: {
      params: ReadonlyArray<{
        name: string;
        constraint: string;
        specificType?: string;
      }>;
    },
    scope: Scope,
  ): boolean {
    if (!this.isStandardFunctionName(nameUpper)) return false;
    const isArray = (v: Expression): boolean => {
      const kind = this.uncomparableOperand(v, scope);
      return kind !== undefined && "array" in kind;
    };
    if (ARRAY_REFUSING_FUNCTIONS.has(nameUpper)) {
      let refused = false;
      stripEnEno(expr.arguments).forEach((arg, i) => {
        const t = arg.value.resolvedType;
        // Typed as an ARRAY: the constraint check reports it
        if (
          arg.isOutput ||
          t?.typeKind === "array" ||
          (t?.typeKind === "elementary" &&
            /^__(INLINE_ARRAY_|VLA_)/i.test((t as ElementaryType).name)) ||
          !isArray(arg.value)
        ) {
          return;
        }
        const param = desc.params[i] ?? desc.params[desc.params.length - 1];
        const expected =
          param?.constraint === "specific"
            ? (param.specificType ?? "a value")
            : (param?.constraint ?? "ANY_ELEMENTARY");
        this.addError(
          `Argument '${param?.name ?? `IN${i + 1}`}' of '${nameUpper}' expects ${expected}, got an ARRAY`,
          arg.value.sourceSpan.startLine,
          arg.value.sourceSpan.startCol,
          arg.value.sourceSpan.file,
        );
        refused = true;
      });
      return refused;
    }
    if (nameUpper !== "SEL" && nameUpper !== "MUX") return false;
    const values = stripEnEno([...expr.arguments])
      .filter((a) => !a.isOutput)
      .slice(1)
      .map((a) => unparenthesized(a.value));
    if (!values.some(isArray)) return false;
    // An ARRAY's bounds and element (name, reference levels, STRING length),
    // a named one of unknown shape "array", a scalar's "scalar"
    const shape = (v: Expression): string | undefined => {
      if (v.kind === "LiteralExpression") return "scalar";
      if (v.kind !== "VariableExpression" || v.isDereference) return undefined;
      const access = this.accessedType(v, scope);
      if (access === undefined || (access.referenceKind ?? "none") !== "none") {
        return undefined;
      }
      if (isArray(v)) {
        if (access.arrayDimensions === undefined) {
          return this.namedArrayShape(access.name) ?? "array";
        }
        const element = arrayElementKey(
          access.elementTypeName,
          access.elementReferenceChain,
          access.elementMaxLength,
        );
        return element === undefined
          ? undefined
          : JSON.stringify([access.arrayDimensions, element]);
      }
      return access.arrayDimensions === undefined &&
        ELEMENTARY_TYPES[
          canonicalElementaryName(this.aliasBase(access.name))
        ] !== undefined
        ? "scalar"
        : undefined;
    };
    const shapes = values.map(shape);
    if (shapes.some((s) => s === undefined)) return false;
    const scalar = shapes.includes("scalar");
    // Two ARRAYs are judged only by inline bounds both declare
    if (!scalar && (shapes.includes("array") || new Set(shapes).size === 1)) {
      return false;
    }
    this.addError(
      `'${nameUpper}' mixes an ARRAY with ${scalar ? "a value" : "an ARRAY of other bounds or element type"}; a selection of an ARRAY takes ARRAYs of its declared type only`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
    this.refusedSelections.add(expr);
    return true;
  }

  /**
   * A named ARRAY type's shape as `refuseArrayArguments` keys an inline one
   * (bounds and element), TYPE aliases followed; undefined unless every bound
   * is a literal and the element a named type, its pointer or reference, or
   * a STRING of numeric length.
   */
  private namedArrayShape(name: string): string | undefined {
    let upper = name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = upper;
      const def = this.ast?.types.find(
        (t) => t.name.toUpperCase() === current,
      )?.definition;
      if (def?.kind === "ArrayDefinition") {
        const element = arrayElementKey(
          def.elementType.name,
          accessLevels(def.elementType),
          def.elementType.maxLength,
        );
        if (
          def.elementType.arrayDimensions !== undefined ||
          element === undefined
        ) {
          return undefined;
        }
        const bounds: Array<{ start: number; end: number }> = [];
        for (const d of def.dimensions) {
          const start = literalBound(d.start);
          const end = literalBound(d.end);
          if (d.isVariableLength || start === undefined || end === undefined) {
            return undefined;
          }
          bounds.push({ start, end });
        }
        return JSON.stringify([bounds, element]);
      }
      if (def?.kind !== "TypeReference" || accessLevels(def).length > 0) {
        return undefined;
      }
      if (def.arrayDimensions !== undefined) {
        const element = arrayElementKey(
          def.elementTypeName,
          def.elementReferenceChain,
          def.elementMaxLength,
        );
        return element === undefined
          ? undefined
          : JSON.stringify([def.arrayDimensions, element]);
      }
      upper = def.name.toUpperCase();
    }
    return undefined;
  }

  /** SEL/MUX calls refuseMixedPointerSelection refused. */
  private refusedSelections = new WeakSet<Expression>();

  /**
   * The declared type of a variable access path (`p`, `s.p`, `ap[0]`, `pp^`),
   * of `ADR(...)` or `REF(...)` of one, or of a user FUNCTION's result.
   */
  private selectionAccessType(
    value: Expression,
    scope: Scope,
  ): AccessType | undefined {
    const offset = this.adrOffsetCall(value, scope);
    if (offset !== undefined) return this.selectionAccessType(offset, scope);
    const inner = unparenthesized(value);
    if (inner.kind === "RefExpression") {
      const operand = unparenthesized(inner.operand);
      if (operand.kind !== "VariableExpression") return undefined;
      const target = this.selectionAccessType(operand, scope);
      if (target === undefined) return undefined;
      const levels = accessLevels(target);
      const rest = levels[0] === "reference_to" ? levels.slice(1) : levels;
      return {
        ...target,
        referenceKind: "ref_to",
        referenceChain: ["ref_to", ...rest],
      };
    }
    if (inner.kind === "FunctionCallExpression") {
      if (!isAdrCall(inner, this.findUserFunction("ADR") !== undefined)) {
        const fn =
          inner.instance === undefined
            ? this.findUserFunction(inner.functionName)
            : undefined;
        return fn !== undefined && accessLevels(fn.returnType).length > 0
          ? fn.returnType
          : undefined;
      }
      const args = stripEnEno([...inner.arguments]);
      if (args.length !== 1) return undefined;
      const operand = unparenthesized(args[0]!.value);
      if (operand.kind !== "VariableExpression") return undefined;
      const target = this.selectionAccessType(operand, scope);
      if (target === undefined) return undefined;
      // ADR of a REFERENCE TO is the address of its referent
      const levels = accessLevels(target);
      const rest = levels[0] === "reference_to" ? levels.slice(1) : levels;
      return {
        ...target,
        referenceKind: "pointer_to",
        referenceChain: ["pointer_to", ...rest],
      };
    }
    if (inner.kind !== "VariableExpression") return undefined;
    const symbol = scope.lookup(inner.name);
    if (symbol?.kind !== "variable") return undefined;
    const declared = (symbol.declaration as VarDeclaration | undefined)?.type;
    if (declared === undefined) return undefined;
    return this.hasMemberAccess(inner)
      ? resolveAccessType(declared, inner, this.accessLookup)
      : declared;
  }

  /**
   * A SEL/MUX input's declared type as text, levels first and TYPE aliases
   * expanded (`POINTER TO STRING(254)`), else undefined.
   */
  private selectionKey(value: Expression, scope: Scope): string | undefined {
    let type = this.selectionAccessType(value, scope);
    // A TYPE alias of a pointer (`TYPE PI : POINTER TO INT`) is its levels
    for (let i = 0; i < 32 && type !== undefined; i++) {
      if (accessLevels(type).length > 0 || type.arrayDimensions !== undefined) {
        break;
      }
      const name = type.name.toUpperCase();
      const def = this.ast?.types.find(
        (t) => t.name.toUpperCase() === name,
      )?.definition;
      if (def?.kind !== "TypeReference" || accessLevels(def).length === 0) {
        break;
      }
      type = def;
    }
    if (type === undefined) return undefined;
    const base = this.selectionBaseKey(type, 0);
    if (base === undefined) return undefined;
    const levels = accessLevels(type).map((k) =>
      k === "pointer_to"
        ? "POINTER TO "
        : k === "ref_to"
          ? "REF_TO "
          : "REFERENCE TO ",
    );
    return `${levels.join("")}${base}`;
  }

  /**
   * A POINTER TO output's declared type as text (see selectionKey), an ARRAY
   * alias with literal bounds expanded; undefined when unknown.
   */
  private outputPointerKey(type: AccessType): string | undefined {
    const levels = accessLevels(type);
    if (levels.length === 0) return undefined;
    let base: string | undefined;
    const upper = type.name.toUpperCase();
    const def = this.ast?.types.find(
      (t) => t.name.toUpperCase() === upper,
    )?.definition;
    if (type.arrayDimensions === undefined && def?.kind === "ArrayDefinition") {
      const bounds = def.dimensions.map((d) => {
        const a = literalBound(d.start);
        const b = literalBound(d.end);
        return a === undefined || b === undefined ? undefined : `${a}..${b}`;
      });
      const element = this.selectionBaseKey(def.elementType, 0);
      base =
        bounds.some((b) => b === undefined) ||
        element === undefined ||
        accessLevels(def.elementType).length > 0
          ? undefined
          : `ARRAY[${bounds.join(", ")}] OF ${element}`;
    } else {
      base = this.selectionBaseKey(type, 0);
    }
    if (base === undefined) return undefined;
    const words = levels.map((k) =>
      k === "pointer_to"
        ? "POINTER TO "
        : k === "ref_to"
          ? "REF_TO "
          : "REFERENCE TO ",
    );
    return `${words.join("")}${base}`;
  }

  /** The base type of `selectionKey`: a STRING with its length, an ARRAY with its bounds. */
  private selectionBaseKey(
    type: Pick<
      AccessType,
      | "name"
      | "maxLength"
      | "arrayDimensions"
      | "elementTypeName"
      | "elementMaxLength"
      | "elementReferenceChain"
    >,
    depth: number,
  ): string | undefined {
    if (depth > 32) return undefined;
    if (type.arrayDimensions !== undefined) {
      if (
        type.elementTypeName === undefined ||
        type.elementReferenceChain !== undefined
      ) {
        return undefined;
      }
      const element = this.selectionBaseKey(
        {
          name: type.elementTypeName,
          ...(type.elementMaxLength !== undefined
            ? { maxLength: type.elementMaxLength }
            : {}),
        },
        depth + 1,
      );
      const bounds = type.arrayDimensions
        .map((d) => `${d.start}..${d.end}`)
        .join(", ");
      return element === undefined
        ? undefined
        : `ARRAY[${bounds}] OF ${element}`;
    }
    const upper = type.name.toUpperCase();
    if (upper === "STRING" || upper === "WSTRING") {
      // None written is 254; string_default_80 writes its 80 before this
      const length =
        type.maxLength ??
        (this.features.has("string_default_80") ? undefined : 254);
      return typeof length === "number" ? `${upper}(${length})` : undefined;
    }
    const def = this.ast?.types.find(
      (t) => t.name.toUpperCase() === upper,
    )?.definition;
    if (def?.kind === "TypeReference") {
      return accessLevels(def).length > 0
        ? undefined
        : this.selectionBaseKey(def, depth + 1);
    }
    const elementary = canonicalElementaryName(
      this.subrangeBase(upper),
    ).toUpperCase();
    return ELEMENTARY_TYPES[elementary] !== undefined ? elementary : upper;
  }

  /**
   * The pointer type of a SEL/MUX input, or undefined for a value. With
   * `legacy`, or no declared type, only direct variables are judged.
   */
  private selectionPointerSignature(
    value: Expression,
    scope: Scope,
    legacy?: true,
  ): string | undefined {
    let inner = value;
    while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
    // A user FUNCTION's result has its declared type, a STRING's length included
    const declaredCall =
      inner.kind === "FunctionCallExpression" &&
      !isAdrCall(inner, this.findUserFunction("ADR") !== undefined);
    if (
      legacy === undefined &&
      (inner.kind === "VariableExpression" || declaredCall)
    ) {
      const key = this.selectionKey(inner, scope);
      if (key !== undefined) {
        // A REFERENCE TO a pointer is used as the pointer
        const target = key.startsWith("REFERENCE TO ")
          ? key.slice("REFERENCE TO ".length)
          : key;
        const pointer =
          target.startsWith("POINTER TO ") || target.startsWith("REF_TO ");
        return pointer ? target : undefined;
      }
    }
    if (inner.kind !== "VariableExpression") {
      // A pointer offset (`p + 2`) is the pointer's type
      const info = this.pointerOperandInfo(inner, scope);
      return info.pointerish || info.chain.length > 0
        ? info.targetSignature
        : undefined;
    }
    if (
      inner.fieldAccess.length > 0 ||
      inner.subscripts.length > 0 ||
      inner.isDereference ||
      this.declaredVariableType(inner, scope) === undefined
    ) {
      return undefined;
    }
    const info = this.pointerOperandInfo(inner, scope);
    const kind = info.chain[0];
    const pointer =
      kind === "pointer_to" ||
      kind === "ref_to" ||
      (kind === "reference_to" && info.chain.length > 1);
    return pointer ? info.targetSignature : undefined;
  }

  /**
   * `ADR(x)` as `POINTER TO` x's type, or undefined when that is not known.
   * With `legacy`, x's expression type, a STRING or ARRAY's from its declaration.
   */
  private selectionAddressSignature(
    value: Expression,
    scope: Scope,
    legacy?: true,
  ): string | undefined {
    const offset = this.adrOffsetCall(value, scope);
    if (offset !== undefined) {
      return this.selectionAddressSignature(offset, scope, legacy);
    }
    const inner = unparenthesized(value);
    if (
      inner.kind !== "FunctionCallExpression" ||
      !isAdrCall(inner, this.findUserFunction("ADR") !== undefined)
    ) {
      return undefined;
    }
    const key = this.selectionKey(inner, scope);
    if (legacy === undefined && key !== undefined) return key;
    const args = stripEnEno([...inner.arguments]);
    if (args.length !== 1) return undefined;
    const operand = args[0]!.value;
    if (operand.resolvedType === undefined) return undefined;
    const signature = this.pointerOperandInfo(operand, scope).signature;
    if (signature === undefined) return undefined;
    // A STRING's length and an ARRAY's bounds come only from a declaration
    return /^W?STRING(\(|$)|^__INLINE_ARRAY_|^__VLA_/.test(signature)
      ? key
      : `POINTER TO ${signature}`;
  }

  /**
   * ADD, SUB, MUL, DIV or MOD of a BOOL beside BOOL or a value codegen cannot
   * convert to the same type: no C++ overload takes it, while a plain typed
   * variable beside the BOOL is converted (`ADD(b, i)` builds). Refused in
   * every mode.
   */
  private refuseBoolArithmeticCall(
    expr: FunctionCallExpression,
    nameUpper: string,
    desc: { params: ReadonlyArray<{ name: string }> },
    scope: Scope,
  ): boolean {
    if (
      !BOOL_ARITHMETIC_FUNCTIONS.has(nameUpper) ||
      !this.isStandardFunctionName(nameUpper)
    ) {
      return false;
    }
    const args = stripEnEno([...expr.arguments]).filter((a) => !a.isOutput);
    const bases = args.map((arg) => {
      const type = arg.value.resolvedType;
      if (type?.typeKind !== "elementary") return undefined;
      return canonicalElementaryName(
        this.aliasBase((type as ElementaryType).name),
      ).toUpperCase();
    });
    if (bases.some((b) => b === undefined)) return false;
    const boolIndex = bases.indexOf("BOOL");
    if (boolIndex < 0) return false;
    // With a typed value beside the BOOL, the harmonizer casts the BOOL to the
    // dominant type. Only BOOL plus literals/constant-only expressions fails.
    const safe = args.some(
      (arg, i) =>
        i !== boolIndex &&
        bases[i] !== "BOOL" &&
        (this.containsCanonicalVariable(arg.value, scope) ||
          this.containsFunctionCall(arg.value) ||
          this.isComputedIntegerValue(arg.value)),
    );
    if (safe) return false;
    const arg = args[boolIndex]!;
    const named =
      arg.name === undefined
        ? undefined
        : desc.params.find(
            (p) => p.name.toUpperCase() === arg.name!.toUpperCase(),
          );
    const name =
      named?.name ?? desc.params[boolIndex]?.name ?? `IN${boolIndex + 1}`;
    this.addError(
      `Argument '${name}' of '${nameUpper}' expects ANY_NUM, got BOOL; arithmetic on BOOL is not allowed`,
      arg.value.sourceSpan.startLine,
      arg.value.sourceSpan.startCol,
      arg.value.sourceSpan.file,
    );
    return true;
  }

  /** True when `expr` reads a variable of a canonical elementary type. */
  private containsCanonicalVariable(expr: Expression, scope: Scope): boolean {
    let found = false;
    walkAST(expr, (node): boolean | void => {
      if (found) return false;
      if (node.kind !== "VariableExpression") return;
      const v = node as VariableExpression;
      const type = v.resolvedType;
      if (type?.typeKind !== "elementary") return;
      // A plain variable is its declared type; an element/member is resolved
      const plain =
        v.fieldAccess.length === 0 &&
        v.subscripts.length === 0 &&
        !v.isDereference;
      const declared =
        (plain ? this.declaredVariableType(v, scope)?.name : undefined) ??
        typeNameUtil(type);
      const upper = declared.toUpperCase();
      const canonical = canonicalElementaryName(
        this.subrangeBase(this.aliasBase(upper)),
      ).toUpperCase();
      if (canonical === upper) {
        found = true;
        return false;
      }
    });
    return found;
  }

  /** A computed expression of an integer type (not a literal), which codegen casts. */
  private isComputedIntegerValue(expr: Expression): boolean {
    const parenthesized = expr.kind === "ParenthesizedExpression";
    let inner = expr;
    while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
    if (inner.kind === "LiteralExpression") return parenthesized;
    if (
      inner.kind === "VariableExpression" ||
      inner.kind === "FunctionCallExpression" ||
      inner.kind === "UnaryExpression"
    ) {
      return false;
    }
    const type = inner.resolvedType;
    return type?.typeKind === "elementary" && this.isIntegerType(type);
  }

  /** True when `expr` calls a function (a typed result the harmonizer can use). */
  private containsFunctionCall(expr: Expression): boolean {
    let found = false;
    walkAST(expr, (node): boolean | void => {
      if (found) return false;
      if (node.kind !== "FunctionCallExpression") return;
      const type = (node as FunctionCallExpression).resolvedType;
      if (type?.typeKind !== "elementary") return;
      const name = typeNameUtil(type).toUpperCase();
      const canonical = canonicalElementaryName(
        this.subrangeBase(this.aliasBase(name)),
      ).toUpperCase();
      if (canonical === name) {
        found = true;
        return false;
      }
    });
    return found;
  }

  /** The standard function of this name (not a user or library one). */
  private isStandardFunctionName(name: string): boolean {
    if (this.findUserFunction(name)) return false;
    const fn = this.symbolTables.lookupFunction(name);
    return fn === undefined || fn.libraryName === STD_FUNCTIONS_LIBRARY;
  }

  private refuseEnumOrderingArguments(
    expr: FunctionCallExpression,
    params: ReadonlyArray<{ name: string; constraint: string }>,
  ): boolean {
    const known = this.enumOrderingChecked.get(expr);
    if (known !== undefined) return known;
    // Outside iec-3 and --strict a vendor form: values of one enumeration,
    // ordered by their values
    if (!this.strict && !this.inOutErrors && this.sameEnumOrdering(expr)) {
      this.enumOrderingChecked.set(expr, false);
      return false;
    }
    let refused = false;
    stripEnEno(expr.arguments).forEach((arg, i) => {
      const param = params[i];
      const argType = arg.value.resolvedType;
      // One report per call
      if (
        refused ||
        param?.constraint !== "ANY_ELEMENTARY" ||
        argType?.typeKind !== "enum"
      ) {
        return;
      }
      refused = true;
      this.addError(
        `Argument '${param.name}' of '${expr.functionName.toUpperCase()}' expects ${param.constraint}, got ${typeNameUtil(argType)}; an enumeration is not ANY_ELEMENTARY: convert it with TO_INT or the like`,
        arg.value.sourceSpan.startLine,
        arg.value.sourceSpan.startCol,
        arg.value.sourceSpan.file,
      );
    });
    this.enumOrderingChecked.set(expr, refused);
    return refused;
  }

  private validateFunctionCallArgs(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (!this.stdRegistry) return;

    const nameUpper = expr.functionName.toUpperCase();
    const desc =
      this.stdRegistry.lookup(nameUpper) ??
      this.stdRegistry.resolveTypedTrunc(nameUpper);
    if (!desc) return; // User-defined or unknown — skip constraint checking
    // Already refused: the arguments are in no parameter order.
    if (this.unboundStdFunctionCalls.has(expr)) return;
    this.widenFunctionCompareConstants(expr, nameUpper);
    this.refuseEnumOrderingArguments(expr, desc.params);
    if (this.refusePointerOperandArguments(expr, nameUpper, desc, scope))
      return;
    if (this.refuseInstanceSelection(expr, nameUpper, desc, scope)) return;
    if (this.refuseArrayArguments(expr, nameUpper, desc, scope)) return;
    if (this.refuseMixedPointerSelection(expr, nameUpper, scope)) return;
    if (this.refuseBoolArithmeticCall(expr, nameUpper, desc, scope)) return;
    this.refuseIntegerBitwiseCall(expr, nameUpper);
    this.checkSignedShiftOperand(expr, nameUpper);

    // Argument types against parameter constraints. EN/ENO are stripped:
    // they are not in the declared signature and would shift positions.
    const userArgs = stripEnEno(expr.arguments);
    for (let i = 0; i < userArgs.length && i < desc.params.length; i++) {
      const arg = userArgs[i]!;
      const param = desc.params[i]!;
      const argType = arg.value.resolvedType;

      // UPPER_BOUND / LOWER_BOUND refuse an enumeration DIM on their own.
      if (
        argType?.typeKind === "enum" &&
        nameUpper !== "UPPER_BOUND" &&
        nameUpper !== "LOWER_BOUND"
      ) {
        if ((nameUpper === "SEL" || nameUpper === "MUX") && i === 0) {
          this.refuseEnumSelector(expr);
        } else {
          this.refuseEnumNumericArgument(expr, nameUpper, param, arg);
        }
        continue;
      }

      // A generic result left unrefined (ANY_ELEMENTARY) is not checked.
      if (
        !argType ||
        argType.typeKind !== "elementary" ||
        isGenericGroupType(argType)
      ) {
        continue;
      }
      // A POINTER TO ARRAY value is an address, refused by the address check.
      if (
        arg.value.kind === "VariableExpression" &&
        this.declaredReferenceShape(arg.value, scope) === undefined &&
        this.accessedType(arg.value, scope)?.referenceKind === "pointer_to"
      ) {
        continue;
      }

      // An alias (`TYPE TS : STRING(20)`) or subrange is checked as its base type.
      const argDisplay = (argType as ElementaryType).name;
      const argTypeName = this.subrangeBase(this.aliasBase(argDisplay));

      // Check specific type constraint
      if (param.constraint === "specific" && param.specificType) {
        const specUpper = param.specificType.toUpperCase();
        if (argTypeName.toUpperCase() !== specUpper) {
          const specType = ELEMENTARY_TYPES[specUpper];
          // Allow implicit widening to the specific type
          if (specType && !_isAssignable(specType, argType)) {
            // Check if it's a narrowing (warning) vs truly incompatible (error)
            if (specType && isNarrowingConversion(specUpper, argTypeName)) {
              if (this.strict) {
                this.addStrictError(
                  strictConversionMessage(argTypeName, specUpper),
                  arg.value,
                );
                continue;
              }
              this.addWarning(
                `Argument '${param.name}' of '${nameUpper}' expects ${param.specificType}, got ${argDisplay} (narrowing)`,
                arg.value.sourceSpan.startLine,
                arg.value.sourceSpan.startCol,
                arg.value.sourceSpan.file,
              );
            } else {
              this.addError(
                `Argument '${param.name}' of '${nameUpper}' expects ${param.specificType}, got ${argDisplay}`,
                arg.value.sourceSpan.startLine,
                arg.value.sourceSpan.startCol,
                arg.value.sourceSpan.file,
              );
            }
          }
        }
      } else if (
        REAL_OF_INTEGER.has(nameUpper) &&
        param.constraint === "ANY_REAL" &&
        this.integerBaseOf(argType) !== undefined
      ) {
        // An integer subrange: realFunctionOfInteger takes it as an integer
        continue;
      } else if (!matchesConstraint(argTypeName, param.constraint)) {
        // Allow implicit widening: INT→REAL for ANY_REAL constraints, etc.
        // Check if the argument type can be implicitly widened to a type in the constraint category
        const message = `Argument '${param.name}' of '${nameUpper}' expects ${param.constraint}, got ${argDisplay}${this.realArgumentHint(nameUpper, param.constraint, argTypeName)}`;
        const { startLine, startCol, file } = arg.value.sourceSpan;
        // EXPT of a bit string builds as a number, as `w ** 2` does
        if (
          nameUpper === "EXPT" &&
          BIT_STRING_BITS[argTypeName.toUpperCase()] !== undefined
        ) {
          if (this.strict || this.inOutErrors) {
            this.addError(message, startLine, startCol, file);
          } else {
            this.addWarning(message, startLine, startCol, file);
          }
          continue;
        }
        // A BOOL is no number to EXPT, ABS or NEG (no C++ overload takes it)
        const canWiden =
          this.canWidenToConstraint(argTypeName, param.constraint) &&
          !(
            (nameUpper === "EXPT" ||
              nameUpper === "ABS" ||
              nameUpper === "NEG") &&
            argTypeName.toUpperCase() === "BOOL"
          );
        if (!canWiden) this.addError(message, startLine, startCol, file);
      }
    }
  }

  /**
   * An enumeration given where a standard function takes a number or a bit
   * string (MUX's selector K): it is no integer, as in an assignment, and the
   * C++ overloads take none.
   */
  private refuseEnumNumericArgument(
    expr: FunctionCallExpression,
    nameUpper: string,
    param: { name: string; constraint: string; specificType?: string },
    arg: Argument,
  ): void {
    const expected =
      param.constraint === "specific"
        ? param.specificType
        : ENUM_REFUSING_CONSTRAINTS.has(param.constraint)
          ? param.constraint
          : undefined;
    if (expected === undefined) return;
    // The call has no result type then: no second error where it is stored
    this.enumArgumentCalls.add(expr);
    const argType = arg.value.resolvedType!;
    const kind = expected === "ANY_BIT" ? "bit string" : "number";
    this.addError(
      `Argument '${param.name}' of '${nameUpper}' expects ${expected}, got ${typeNameUtil(argType)}; an enumeration is no ${kind}: convert it with TO_INT or the like`,
      arg.value.sourceSpan.startLine,
      arg.value.sourceSpan.startCol,
      arg.value.sourceSpan.file,
    );
  }

  /**
   * The advice after a bit string given to an ANY_REAL parameter: a bit string
   * is not a number (no implicit conversion to REAL), so it is converted first.
   */
  private realArgumentHint(
    nameUpper: string,
    constraint: string,
    argTypeName: string,
  ): string {
    const upper = argTypeName.toUpperCase();
    if (!["BYTE", "WORD", "DWORD", "LWORD"].includes(upper)) return "";
    if (constraint === "ANY_NUM" && nameUpper === "EXPT") {
      return `; a bit string is not a number (the exponent of EXPT is ANY_NUM, IEC 61131-3 Table 29): convert it with ${upper}_TO_DINT or the like`;
    }
    if (constraint !== "ANY_REAL") return "";
    const rule =
      nameUpper === "EXPT"
        ? " (the base of EXPT is ANY_REAL, IEC 61131-3 Table 29 note f)"
        : "";
    return `; a bit string is not a number${rule}: convert it with ${upper}_TO_REAL or ${upper}_TO_LREAL`;
  }

  /**
   * Check if a type can be implicitly widened to match a constraint.
   * E.g., INT can match ANY_REAL because INT→REAL is a valid widening.
   */
  private canWidenToConstraint(
    typeName: string,
    constraint: import("./std-function-registry.js").TypeConstraint,
  ): boolean {
    const upper = typeName.toUpperCase();
    // ANY_REAL: integer types can be implicitly promoted to REAL
    if (constraint === "ANY_REAL") {
      const elemType: ElementaryType = ELEMENTARY_TYPES[upper] ?? {
        typeKind: "elementary" as const,
        name: upper,
        sizeBits: 0,
      };
      return _isTypeInCategory(elemType, "ANY_INT");
    }
    // ANY_NUM: bit types can be promoted to numeric
    if (constraint === "ANY_NUM") {
      const elemType: ElementaryType = ELEMENTARY_TYPES[upper] ?? {
        typeKind: "elementary" as const,
        name: upper,
        sizeBits: 0,
      };
      return _isTypeInCategory(elemType, "ANY_BIT");
    }
    // ANY_BIT: integer types can be used in bit operations (CODESYS compat)
    if (constraint === "ANY_BIT") {
      const elemType: ElementaryType = ELEMENTARY_TYPES[upper] ?? {
        typeKind: "elementary" as const,
        name: upper,
        sizeBits: 0,
      };
      return _isTypeInCategory(elemType, "ANY_INT");
    }
    return false;
  }

  // ===========================================================================
  // Strict mode (--strict)
  // ===========================================================================

  /** The function or method whose body is being checked (strict return values). */
  private currentReturn: { name: string; type: TypeReference } | undefined;

  /** The FUNCTION_BLOCK whose body, method or property is being checked (`THIS.member`). */
  private currentFBName: string | undefined;
  /** CHAR initial values already refused (a declaration is visited more than once). */
  private reportedCharValues = new Set<Expression>();
  /** The default values declared on types (`TYPE T : ... := value`). */
  private typeDefaults: ReadonlySet<Expression> = new Set();
  /** The defaults of TYPEs that are a plain type reference, checked by their own TYPE's check. */
  private scalarTypeDefaults: ReadonlySet<Expression> = new Set();
  /** The property whose GET or SET body is being checked, upper-cased. */
  private currentPropertyName: string | undefined;
  /** The declared type of that property. */
  private currentPropertyType: TypeReference | undefined;

  /** The PROGRAM whose body or method is being checked (bare method calls). */
  private currentProgram: ProgramDeclaration | undefined;

  /**
   * A CASE label value may appear once; ranges are compared by their bounds.
   * Under `--strict` an overlap is an error (the C++ switch fails with
   * "duplicate case value" for literals). One whose bound is a constant or an
   * enumeration value runs the first label that matches: a warning by default.
   */
  private checkDuplicateLabels(
    stmt: Extract<Statement, { kind: "CaseStatement" }>,
    scope: Scope,
  ): void {
    // Mark first: a library constant label lowers the CASE to comparisons
    for (const c of stmt.cases) {
      for (const label of c.labels) {
        this.markLibraryConstantLabel(label.start, scope);
        if (label.end !== undefined) {
          this.markLibraryConstantLabel(label.end, scope);
        }
      }
    }
    const libraryConstant = (e: Expression | undefined): boolean =>
      e?.kind === "VariableExpression" && e.caseLibraryConstant === true;
    const comparisons = stmt.cases.some((c) =>
      c.labels.some(
        (l) =>
          libraryConstant(l.start) ||
          libraryConstant(l.end) ||
          (l.end !== undefined &&
            (!this.isLiteralLabel(l.start) || !this.isLiteralLabel(l.end))),
      ),
    );
    const enums = new Set<string>();
    const ranges: Array<{ lo: number; hi: number; named: boolean }> = [];
    for (const c of stmt.cases) {
      for (const label of c.labels) {
        this.markLibraryConstantLabel(label.start, scope);
        // A range of non-literal bounds lowers to runtime comparisons, not switch
        if (!comparisons) this.refuseNonConstantCaseLabel(label.start, scope);
        if (label.end !== undefined) {
          this.markLibraryConstantLabel(label.end, scope);
          if (!comparisons) this.refuseNonConstantCaseLabel(label.end, scope);
        }
        let named =
          !this.isLiteralLabel(label.start) ||
          (label.end !== undefined && !this.isLiteralLabel(label.end));
        const lo =
          this.caseLabelValue(label.start, scope) ??
          this.namedLabelValue(label.start, scope);
        const hi = label.end
          ? (this.caseLabelValue(label.end, scope) ??
            this.namedLabelValue(label.end, scope))
          : lo;
        // An enumeration value compared numerically once a range is involved
        const num = (
          v: number | string | undefined,
          e: Expression,
        ): number | undefined =>
          typeof v === "string" ? this.namedLabelValue(e, scope) : v;
        let duplicate = false;
        let text = "";
        if (typeof lo === "string" && lo === hi && label.end === undefined) {
          const value = this.namedLabelValue(label.start, scope);
          const over = ranges.filter(
            (r) => value !== undefined && value >= r.lo && value <= r.hi,
          );
          duplicate = enums.has(lo) || over.length > 0;
          named ||= over.some((r) => r.named);
          enums.add(lo);
          if (value !== undefined) ranges.push({ lo: value, hi: value, named });
          text = lo;
        } else {
          const l = num(lo, label.start);
          const h = label.end ? num(hi, label.end) : l;
          if (typeof l !== "number" || typeof h !== "number" || h < l) continue;
          const over = ranges.filter((r) => l <= r.hi && r.lo <= h);
          duplicate = over.length > 0;
          named ||= over.some((r) => r.named);
          ranges.push({ lo: l, hi: h, named });
          text = l === h ? String(l) : `${l}..${h}`;
        }
        if (!duplicate) continue;
        if (this.strict) {
          this.addStrictErrorAt(
            `Duplicate CASE label ${text}`,
            label.sourceSpan,
          );
        } else if (named) {
          this.addWarning(
            `CASE label ${text} overlaps an earlier label; only the first that matches runs`,
            label.sourceSpan.startLine,
            label.sourceSpan.startCol,
            label.sourceSpan.file,
          );
        }
      }
    }
  }

  /**
   * A CASE label must be a C++ constant expression. A shift or rotate call —
   * or a constant whose initial value uses one — makes the switch fail g++.
   */
  private refuseNonConstantCaseLabel(expr: Expression, scope: Scope): void {
    const call = this.shiftRotateCallIn(expr, scope, 0);
    if (call === undefined) return;
    this.addError(
      `CASE label is not a constant expression: '${call}' is not a C++ constant`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
  }

  private shiftRotateCallIn(
    expr: Expression,
    scope: Scope,
    depth: number,
  ): string | undefined {
    if (depth > 32) return undefined;
    let found: string | undefined;
    walkAST(expr, (node): boolean | void => {
      if (found !== undefined) return false;
      if (node.kind === "FunctionCallExpression") {
        const name = (node as FunctionCallExpression).functionName;
        if (SHIFT_ROTATE_FUNCTIONS.has(name.toUpperCase())) {
          found = name;
          return false;
        }
      }
      if (node.kind !== "VariableExpression") return;
      const v = node as VariableExpression;
      if (
        v.fieldAccess.length > 0 ||
        v.subscripts.length > 0 ||
        v.isDereference
      ) {
        return;
      }
      const sym = scope.lookup(v.name);
      if (sym?.kind !== "constant") return;
      const initial = sym.declaration?.initialValue;
      if (initial === undefined) return;
      const inner = this.shiftRotateCallIn(initial, scope, depth + 1);
      if (inner !== undefined) {
        found = inner;
        return false;
      }
    });
    return found;
  }

  /** `e` names `sym`, the global a library registered (no declaration hides it). */
  private isLibraryGlobal(e: VariableExpression, sym: AnySymbol): boolean {
    const global = this.symbolTables.globalScope;
    return (
      global.definedByLibrary(e.name) && global.lookupLocal(e.name) === sym
    );
  }

  /**
   * Mark a CASE label naming a library constant whose archive records its
   * value: the C++ `case` cannot name the global, so codegen compares.
   */
  private markLibraryConstantLabel(e: Expression, scope: Scope): void {
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    if (
      e.kind !== "VariableExpression" ||
      e.subscripts.length > 0 ||
      e.fieldAccess.length > 0
    ) {
      return;
    }
    const sym = scope.lookup(e.name);
    if (sym?.kind !== "variable" || !this.isLibraryGlobal(e, sym)) return;
    const decl = sym.declaration as VarDeclaration | undefined;
    if (decl?.initialValue !== undefined) e.caseLibraryConstant = true;
  }

  /** A CASE label written as an integer literal (or a negated one). */
  private isLiteralLabel(e: Expression): boolean {
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    if (e.kind === "UnaryExpression") e = e.operand;
    return e.kind === "LiteralExpression";
  }

  /**
   * The value of a CASE label naming a constant of an integer literal value
   * or a value of an enumeration of this compile (explicit values, else the
   * one after the previous); undefined otherwise.
   */
  private namedLabelValue(e: Expression, scope: Scope): number | undefined {
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    if (e.kind !== "VariableExpression" || e.subscripts.length > 0) {
      return undefined;
    }
    if (e.fieldAccess.length === 0) {
      const sym = scope.lookup(e.name);
      if (sym?.kind === "constant" || sym?.kind === "variable") {
        const decl = sym.declaration as VarDeclaration | undefined;
        // A library CONSTANT carries the value its archive records
        const constant =
          sym.kind === "constant" || this.isLibraryGlobal(e, sym);
        return constant && decl?.initialValue !== undefined
          ? evalIntConst(decl.initialValue)
          : undefined;
      }
    }
    const typed =
      e.resolvedType?.typeKind === "enum" ? e.resolvedType : undefined;
    const typeName =
      typed !== undefined
        ? typeNameUtil(typed)
        : e.fieldAccess.length === 1
          ? e.name
          : undefined;
    const member = (
      e.fieldAccess.length === 1 ? e.fieldAccess[0]! : e.name
    ).toUpperCase();
    // This compile's enumeration, else a library's (its symbol's declaration)
    const def =
      this.ast?.types.find(
        (t) => t.name.toUpperCase() === typeName?.toUpperCase(),
      )?.definition ??
      (typeName === undefined
        ? undefined
        : this.symbolTables.lookupType(typeName)?.declaration?.definition);
    if (def?.kind !== "EnumDefinition") return undefined;
    let next = 0;
    for (const m of def.members) {
      const v = m.value === undefined ? next : evalIntConst(m.value);
      if (v === undefined) return undefined;
      if (m.name.toUpperCase() === member) return v;
      next = v + 1;
    }
    return undefined;
  }

  /** An integer (number) or an enum value (its upper-case name), else undefined. */
  private caseLabelValue(
    expr: Expression,
    scope: Scope,
  ): number | string | undefined {
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.caseLabelValue(expr.expression, scope);
      case "LiteralExpression":
        return expr.literalType === "INT" && typeof expr.value === "number"
          ? expr.value
          : undefined;
      case "UnaryExpression": {
        const v = this.caseLabelValue(expr.operand, scope);
        if (typeof v !== "number") return undefined;
        return expr.operator === "-"
          ? -v
          : expr.operator === "+"
            ? v
            : undefined;
      }
      case "VariableExpression": {
        if (expr.subscripts.length > 0 || expr.isDereference) return undefined;
        if (expr.fieldAccess.length === 0) {
          return scope.lookup(expr.name)?.kind === "enumValue"
            ? expr.name.toUpperCase()
            : undefined;
        }
        return expr.fieldAccess.length === 1 &&
          this.symbolTables.globalScope.lookup(expr.name)?.kind === "type"
          ? expr.fieldAccess[0]!.toUpperCase()
          : undefined;
      }
      default:
        return undefined;
    }
  }

  /**
   * `--strict`: END_IF, END_CASE, END_FOR, END_WHILE and END_REPEAT need a `;`,
   * unless the feature end_semicolon_optional relaxes the check.
   */
  private checkStrictTerminator(stmt: {
    unterminated?: UnterminatedEnd;
  }): void {
    if (!this.strict || !stmt.unterminated) return;
    if (this.features.has("end_semicolon_optional")) return;
    this.addStrictErrorAt(
      `Missing ';' after ${stmt.unterminated.keyword}`,
      stmt.unterminated.sourceSpan,
    );
  }

  /** `--strict`: a function with a return type may not be called as a statement. */
  private checkStrictDiscardedResult(
    call: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (call.instance) return;
    if (scope.lookup(call.functionName)?.kind === "variable") return;
    if (this.calledInstance(call.functionName, scope)) return;
    const fn = this.symbolTables.lookupFunction(call.functionName);
    if (!fn?.returnType) return;
    this.addStrictErrorAt(
      `The result of ${call.functionName} is not used; assign it or use it in an expression`,
      call.sourceSpan,
    );
  }

  /** `--strict`: an FB call may only name parameters the FB has. */
  private checkStrictFbParameters(
    call: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (call.instance) return;
    const sym = scope.lookup(call.functionName);
    if (sym?.kind !== "variable") return;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (!declared) return;
    const typeName = declared.type.name;
    const known = this.fbParameterNames(typeName);
    if (!known) return;
    for (const arg of call.arguments) {
      if (arg.name === undefined) continue;
      const upper = arg.name.toUpperCase();
      if (upper === "EN" || upper === "ENO" || known.has(upper)) continue;
      this.addStrictErrorAt(
        `${typeName} has no input or output named ${arg.name}`,
        arg.sourceSpan,
      );
    }
  }

  /** `inst(name := v)` on a variable: the name must be a member of the FB. */
  private checkFbInstanceCallNames(
    call: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (call.instance || call.functionName.includes(".")) return;
    const sym = scope.lookup(call.functionName);
    if (sym?.kind !== "variable") return;
    const declared = sym.declaration as VarDeclaration | undefined;
    if (declared) this.checkFbCallArgumentNames(declared.type, call.arguments);
  }

  /**
   * Named arguments of a call on an instance of `type`, a function block this
   * compile or a library declares, that name no input, output or in/out of it. The C++
   * assigns `inst.NAME`: for an unknown name, a method, a property or a
   * VAR_EXTERNAL it does not build, and a VAR, VAR_TEMP or CONSTANT local is
   * not part of the call interface.
   */
  private checkFbCallArgumentNames(
    type: VarDeclaration["type"],
    args: readonly Argument[],
  ): void {
    if (type.referenceKind !== "none" || type.arrayDimensions !== undefined) {
      return;
    }
    // A block declared here, or a library block (its interface is recorded).
    if (
      !this.fbMemberNames(type.name) &&
      !this.symbolTables.lookupFunctionBlock(type.name)
    ) {
      return;
    }
    const known = this.fbParameterNames(type.name);
    if (!known) return;
    for (const arg of args) {
      if (arg.name === undefined) continue;
      const upper = arg.name.toUpperCase();
      if (upper === "EN" || upper === "ENO" || known.has(upper)) continue;
      this.addStrictErrorAt(
        `${type.name} has no input or output named ${arg.name}`,
        arg.sourceSpan,
      );
    }
  }

  /**
   * The upper-cased names of every variable, method, property and action of a
   * function block this compile declares, bases included. Undefined when the
   * type or a base is not declared here (a library block, say).
   */
  private fbMemberNames(typeName: string): Set<string> | undefined {
    const names = new Set<string>();
    let current: string | undefined = typeName.toUpperCase();
    for (let depth = 0; current !== undefined; depth++) {
      if (depth >= 32) return undefined;
      const upper: string = current;
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === upper,
      );
      if (!fb) return undefined;
      for (const block of fb.varBlocks) {
        for (const d of block.declarations) {
          for (const n of d.names) names.add(n.toUpperCase());
        }
      }
      for (const m of fb.methods) names.add(m.name.toUpperCase());
      for (const p of fb.properties) names.add(p.name.toUpperCase());
      for (const a of fb.actions) names.add(a.name.toUpperCase());
      current = fb.extends?.toUpperCase();
    }
    return names;
  }

  /**
   * The upper-cased names of every input, output and in/out of an FB type,
   * inherited ones included. Undefined when the type is not a known FB.
   */
  private fbParameterNames(typeName: string): Set<string> | undefined {
    const names = new Set<string>();
    const isParam = (b: VarBlock): boolean =>
      b.blockType === "VAR_INPUT" ||
      b.blockType === "VAR_OUTPUT" ||
      b.blockType === "VAR_IN_OUT";
    let current: string | undefined = typeName.toUpperCase();
    let found = false;
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const upper: string = current;
      const fb = this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === upper,
      );
      if (fb) {
        found = true;
        for (const block of fb.varBlocks.filter(isParam)) {
          for (const d of block.declarations) {
            for (const n of d.names) names.add(n.toUpperCase());
          }
        }
        current = fb.extends?.toUpperCase();
        continue;
      }
      const lib = this.symbolTables.lookupFunctionBlock(upper);
      if (!lib) return found && current === undefined ? names : undefined;
      found = true;
      for (const m of [...lib.inputs, ...lib.outputs, ...lib.inouts]) {
        names.add(m.name.toUpperCase());
      }
      // A library block's base is a library block too (its manifest names it).
      current = lib.declaration.extends?.toUpperCase();
    }
    return found && current === undefined ? names : undefined;
  }

  /** Strict diagnostics already reported, so an expression visited twice reports once. */
  private strictReported = new Set<string>();

  private addStrictError(message: string, at: Expression): void {
    this.addStrictErrorAt(message, at.sourceSpan);
  }

  private addStrictErrorAt(message: string, span: SourceSpan): void {
    const { startLine, startCol, file } = span;
    const key = `${startLine}:${startCol}:${file ?? ""}:${message}`;
    if (this.strictReported.has(key)) return;
    this.strictReported.add(key);
    this.addError(message, startLine, startCol, file);
  }

  /**
   * The kind of an untyped constant expression, else undefined: an untyped
   * literal, or unary +/-, NOT, parentheses, + - * / MOD and generic standard
   * function calls over untyped constants only. Mixed INT/REAL is not one.
   */
  private untypedConstantKind(expr: Expression): StrictConstKind | undefined {
    switch (expr.kind) {
      case "LiteralExpression":
        if ((expr.typePrefix ?? "") !== "") return undefined;
        return expr.literalType === "INT" ||
          expr.literalType === "REAL" ||
          expr.literalType === "BOOL"
          ? expr.literalType
          : undefined;
      case "ParenthesizedExpression":
        return this.untypedConstantKind(expr.expression);
      case "UnaryExpression": {
        const k = this.untypedConstantKind(expr.operand);
        if (expr.operator === "NOT") return k === "REAL" ? undefined : k;
        return k === "BOOL" ? undefined : k;
      }
      case "BinaryExpression": {
        if (!STRICT_CONSTANT_OPS.has(expr.operator)) return undefined;
        const l = this.untypedConstantKind(expr.left);
        const r = this.untypedConstantKind(expr.right);
        return l === r && l !== "BOOL" ? l : undefined;
      }
      case "FunctionCallExpression": {
        const args = this.strictGenericArgs(expr);
        if (!args || args.length === 0) return undefined;
        const kinds = new Set(args.map((a) => this.untypedConstantKind(a)));
        if (kinds.size !== 1 || kinds.has(undefined)) return undefined;
        return [...kinds][0];
      }
      default:
        return undefined;
    }
  }

  /**
   * The argument values a generic (ANY_*) standard function takes its type
   * from (SEL's G and MUX's K excluded). Undefined for any other call.
   */
  private strictGenericArgs(
    expr: FunctionCallExpression,
  ): Expression[] | undefined {
    if (
      !this.stdRegistry ||
      this.findUserFunction(expr.functionName) ||
      this.ownMethod(expr.functionName)
    ) {
      return undefined;
    }
    const desc = this.stdRegistry.lookup(expr.functionName.toUpperCase());
    if (!desc || !STRICT_GENERIC.has(desc.returnConstraint)) return undefined;
    // TRUNC's result type is fixed by its argument type, not adapted to it.
    if (desc.returnTypeFor) return undefined;
    const params = desc.params;
    const out: Expression[] = [];
    stripEnEno([...expr.arguments]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const upper = arg.name?.toUpperCase();
      const param =
        upper === undefined
          ? (params[i] ?? (desc.isVariadic ? params.at(-1) : undefined))
          : (params.find((q) => q.name === upper) ??
            (desc.isVariadic ? params.at(-1) : undefined));
      if (param && STRICT_GENERIC.has(param.constraint)) out.push(arg.value);
    });
    return out;
  }

  /** `0`, `1`, a parenthesised one or NOT of one: matiec takes these as BOOL. */
  private isStrictBoolConstant(expr: Expression): boolean {
    switch (expr.kind) {
      case "LiteralExpression":
        return (
          (expr.typePrefix ?? "") === "" &&
          expr.literalType === "INT" &&
          (Number(expr.value) === 0 || Number(expr.value) === 1)
        );
      case "ParenthesizedExpression":
        return this.isStrictBoolConstant(expr.expression);
      case "UnaryExpression":
        return (
          expr.operator === "NOT" && this.isStrictBoolConstant(expr.operand)
        );
      case "FunctionCallExpression": {
        // `NOT (0)` parses as a call of the NOT function.
        const args = stripEnEno([...expr.arguments]);
        return (
          expr.functionName.toUpperCase() === "NOT" &&
          !this.findUserFunction(expr.functionName) &&
          args.length === 1 &&
          !args[0]!.isOutput &&
          this.isStrictBoolConstant(args[0]!.value)
        );
      }
      default:
        return false;
    }
  }

  /** Whether an untyped constant of kind `k` takes the type of kind `kind`. */
  private static constantAdapts(
    k: StrictConstKind,
    kind: StrictKind | undefined,
  ): boolean {
    return k === "INT"
      ? kind === "int" || kind === "real" || kind === "bit"
      : k === "REAL"
        ? kind === "real"
        : kind === "bool" || kind === "bit";
  }

  /**
   * The type an expression has for strict conversion checks. An untyped
   * constant adapts to the other operand (`u + 1` with u USINT is a USINT), so it
   * never forces a conversion by itself; everything else keeps its resolved type.
   */
  private strictExprType(expr: Expression): IECType | undefined {
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.strictExprType(expr.expression);
      case "UnaryExpression":
        return expr.operator === "NOT"
          ? expr.resolvedType
          : this.strictExprType(expr.operand);
      case "BinaryExpression": {
        if (!STRICT_ARITHMETIC_OPS.has(expr.operator)) return expr.resolvedType;
        const leftK = this.untypedConstantKind(expr.left);
        const rightK = this.untypedConstantKind(expr.right);
        if ((leftK === undefined) === (rightK === undefined)) {
          return expr.resolvedType;
        }
        const other = this.strictExprType(leftK ? expr.right : expr.left);
        if (other?.typeKind !== "elementary") return expr.resolvedType;
        const kind = strictKind((other as ElementaryType).name);
        return TypeChecker.constantAdapts((leftK ?? rightK)!, kind)
          ? other
          : expr.resolvedType;
      }
      case "FunctionCallExpression": {
        // MAX(-1, s) takes its type from s, not from the literal. A still-generic
        // result (LIMIT, SEL, MUX) stays unchecked: this wave adds no rejections.
        // Table 35 arithmetic (SUB(tod, tod) is a TIME) has its own result type.
        if (
          expr.durationOperator !== undefined ||
          expr.resolvedType?.typeKind !== "elementary" ||
          isGenericGroupType(expr.resolvedType) ||
          // A pointer selection is its pointer's target type, whatever the order
          (this.lastResolvedScope !== undefined &&
            this.selectionResultAccessType(expr, this.lastResolvedScope) !==
              undefined)
        ) {
          return expr.resolvedType;
        }
        const args = this.strictGenericArgs(expr);
        if (!args) return expr.resolvedType;
        const typed = args.filter(
          (a) => this.untypedConstantKind(a) === undefined,
        );
        if (typed.length === 0) return expr.resolvedType;
        // AND/OR/XOR of typed arguments of different types: the type they combine to
        if (
          ["AND", "OR", "XOR"].includes(expr.functionName.toUpperCase()) &&
          new Set(
            typed.map((a) =>
              a.resolvedType ? typeNameUtil(a.resolvedType).toUpperCase() : "",
            ),
          ).size > 1
        ) {
          return expr.resolvedType;
        }
        const other = this.strictExprType(typed[0]!);
        if (other?.typeKind !== "elementary") return expr.resolvedType;
        const kind = strictKind((other as ElementaryType).name);
        const adapts = args.every((a) => {
          const k = this.untypedConstantKind(a);
          return k === undefined || TypeChecker.constantAdapts(k, kind);
        });
        return adapts ? other : expr.resolvedType;
      }
      default:
        return expr.resolvedType;
    }
  }

  /**
   * Strict rows a, b, c and f for `value` going into something of `targetType`.
   * Returns true when the value is settled (accepted or reported), false when the
   * ordinary rules should decide.
   */
  private checkStrictConversion(
    targetType: IECType,
    value: Expression,
  ): boolean {
    if (targetType.typeKind !== "elementary") return false;
    const bare = unparenthesized(value);
    // One error for a selection already refused
    if (this.refusedSelections.has(bare)) return true;
    // `v := p^` is typed by what the pointer reaches (dereferencedValueType)
    const valueType =
      this.strictExprType(value) ?? this.dereferencedStores.get(value);
    if (valueType?.typeKind !== "elementary") return false;
    // Aliases of elementary types are checked as their bases
    const t = this.elementaryAliasName((targetType as ElementaryType).name);
    const v = this.elementaryAliasName((valueType as ElementaryType).name);
    if (t === v) return false;
    const tKind = strictKind(t);
    const vKind = strictKind(v);
    // `k := w ** b`: the bit string into the DINT or REAL the refused base of ** names
    if (
      bare.kind === "BinaryExpression" &&
      this.refusedPowers.has(bare) &&
      vKind === "bit" &&
      (t === "DINT" || t === "REAL")
    ) {
      return true;
    }

    // Row f: an integer where a duration is expected.
    if ((t === "TIME" || t === "LTIME") && vKind === "int") {
      this.addStrictError(
        t === "LTIME"
          ? "An integer cannot be used as LTIME; write an LTIME literal such as LTIME#100ms"
          : `An integer cannot be used as ${t}; write a TIME literal such as T#100ms`,
        value,
      );
      return true;
    }
    if (tKind === undefined || vKind === undefined) return false;

    // An untyped constant (`1`, `-1`, `1 + 2`) keeps its value in any integer or REAL.
    const constKind = this.untypedConstantKind(value);
    if (constKind && TypeChecker.constantAdapts(constKind, tKind)) return false;
    // matiec accepts 0, 1 and NOT 0/1 for a BOOL (and rejects any other integer).
    if (tKind === "bool" && this.isStrictBoolConstant(value)) return false;
    if (strictIsExactWidening(v, t)) return true;
    this.addStrictError(strictConversionMessage(v, t), value);
    return true;
  }

  /** Strict arithmetic: rows d and e. One diagnostic per operation. */
  private checkStrictArithmetic(
    expr: BinaryExpression,
    leftType: IECType,
    rightType: IECType,
  ): void {
    for (const [operand, type] of [
      [expr.left, leftType],
      [expr.right, rightType],
    ] as const) {
      if (type.typeKind !== "elementary") continue;
      const name = (type as ElementaryType).name.toUpperCase();
      if (name === "BOOL") {
        // `(SHL(1, 4) OR 1) + d`: an untyped bit constant, typed BOOL by context
        if (this.isUntypedBitConstant(operand)) continue;
        this.addStrictError("Arithmetic on BOOL is not allowed", expr);
        return;
      }
      if (STRICT_BIT_STRINGS.has(name)) {
        this.addStrictError(
          `Arithmetic on ${name} is not allowed; convert it to an integer type first`,
          expr,
        );
        return;
      }
    }
  }

  /**
   * `DINT_TO_INT(a)` or `TO_LINT(a)` of an ARRAY: a conversion takes one
   * value, and did not build. An error in every mode.
   */
  private refuseArrayConversion(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const upper = expr.functionName.toUpperCase();
    if (
      this.stdRegistry?.resolveConversion(upper) === undefined &&
      !/^TO_\w+$/.test(upper)
    ) {
      return;
    }
    if (!this.isStandardFunctionCall(expr, scope)) return;
    const args = stripEnEno(expr.arguments);
    const arg = args[0];
    // A wrong argument count is refused already
    if (arg === undefined || args.length !== 1) return;
    let value = arg.value;
    while (value.kind === "ParenthesizedExpression") value = value.expression;
    // An enumeration's value of the name of a library ARRAY global (settleValueBesideNonElementaryGlobal)
    if (
      value.kind === "VariableExpression" &&
      (value.enumType !== undefined ||
        (this.isEnumGlobalName(value, scope) &&
          this.sourceEnumOwning(value.name) !== undefined))
    ) {
      return;
    }
    if (!this.isArrayValue(arg.value, scope)) return;
    this.addError(
      `Argument 'IN' of '${upper}' is an ARRAY: a conversion takes one value; convert each element`,
      arg.value.sourceSpan.startLine,
      arg.value.sourceSpan.startCol,
      arg.value.sourceSpan.file,
    );
  }

  /** `value` is a whole ARRAY: by its declaration (through `p^`, fields) or its resolved type. */
  private isArrayValue(value: Expression, scope: Scope): boolean {
    const type = this.resolveExprType(value, scope);
    if (type?.typeKind === "array") return true;
    let name =
      type?.typeKind === "elementary"
        ? (type as ElementaryType).name
        : undefined;
    if (value.kind === "VariableExpression") {
      const sym = scope.lookup(value.name);
      const declared =
        sym?.kind === "variable"
          ? (sym.declaration as VarDeclaration | undefined)?.type
          : undefined;
      const access =
        declared !== undefined && this.hasMemberAccess(value)
          ? resolveAccessType(declared, value, this.accessLookup)
          : declared;
      if (access !== undefined) {
        if (
          access.referenceKind === "none" &&
          access.referenceChain === undefined &&
          access.arrayDimensions !== undefined
        ) {
          return true;
        }
        if (access.referenceKind === "none") name = access.name;
      }
    }
    return name !== undefined && this.isArrayTypeName(name);
  }

  /** `name` names an ARRAY type: inline, variable-length, a TYPE of this compile or a library one. */
  private isArrayTypeName(name: string): boolean {
    let current = name.toUpperCase();
    for (let depth = 0; depth < 16; depth++) {
      if (/^__(INLINE_ARRAY_|VLA_)/.test(current)) return true;
      const own =
        this.ast?.types.find((t) => t.name.toUpperCase() === current)
          ?.definition ??
        (this.symbolTables.globalScope.definedByLibrary(current)
          ? this.symbolTables.lookupType(current)?.declaration?.definition
          : undefined);
      if (own?.kind === "ArrayDefinition") return true;
      const def = own?.kind === "TypeReference" ? own : undefined;
      if (def === undefined || def.referenceKind !== "none") return false;
      if (def.arrayDimensions !== undefined) return true;
      current = def.name.toUpperCase();
    }
    return false;
  }

  /**
   * `expr` calls a standard function, not a user callable of the name (a
   * FUNCTION, a method of this POU, an FB instance or PROGRAM, a dotted
   * method call) or a library function.
   */
  private isStandardFunctionCall(
    expr: FunctionCallExpression,
    scope: Scope,
  ): boolean {
    if (
      expr.instance !== undefined ||
      expr.functionName.includes(".") ||
      this.findUserFunction(expr.functionName) ||
      this.ownMethod(expr.functionName) !== undefined ||
      this.calledInstance(expr.functionName, scope)
    ) {
      return false;
    }
    const fn = this.symbolTables.lookupFunction(expr.functionName);
    return fn === undefined || fn.libraryName === STD_FUNCTIONS_LIBRARY;
  }

  /**
   * `EQ(ADR(x), p)` and the other comparison functions given two operands,
   * one a pointer or address: checked and built as the operator (`ADR(x) =
   * p`), on copies of the operands. BOOL when so; undefined otherwise (EN/ENO
   * or a third operand keep the function's checks).
   */
  private comparisonAsOperator(
    expr: FunctionCallExpression,
    scope: Scope,
  ): IECType | undefined {
    delete expr.comparisonOperator;
    const operator =
      COMPARISON_FUNCTION_OPERATORS[expr.functionName.toUpperCase()];
    if (
      operator === undefined ||
      expr.arguments.length !== 2 ||
      expr.arguments.some(
        (a) =>
          a.isOutput || (a.name !== undefined && !/^IN[12]$/i.test(a.name)),
      ) ||
      !this.isStandardFunctionCall(expr, scope)
    ) {
      return undefined;
    }
    const named = (n: string): Expression | undefined =>
      expr.arguments.find((a) => a.name?.toUpperCase() === n)?.value;
    const positional = expr.arguments.filter((a) => a.name === undefined);
    const left = named("IN1") ?? positional[0]?.value;
    const right = named("IN2") ?? positional.at(-1)?.value;
    if (left === undefined || right === undefined || left === right) {
      return undefined;
    }
    // The other operand an address, a pointer, an integer or a bit string;
    // a REAL or STRING beside a pointer keeps the function's refusal.
    const leftAddress = this.isAddressArgument(left, scope);
    const rightAddress = this.isAddressArgument(right, scope);
    const integral = (e: Expression): boolean => {
      const t = e.resolvedType;
      return (
        t !== undefined &&
        (this.isIntegerType(t) ||
          (t.typeKind === "elementary" &&
            STRICT_BIT_STRINGS.has(
              this.aliasBase((t as ElementaryType).name).toUpperCase(),
            )))
      );
    };
    if (
      !(leftAddress && (rightAddress || integral(right))) &&
      !(rightAddress && integral(left))
    ) {
      return undefined;
    }
    const copies = new Map<object, object>();
    const binary: BinaryExpression = {
      kind: "BinaryExpression",
      operator,
      left: cloneAstNode(left, copies) as Expression,
      right: cloneAstNode(right, copies) as Expression,
      sourceSpan: expr.sourceSpan,
    };
    // The operands were checked as arguments: drop their warnings repeated
    const seen = new Set(
      this.warnings.map((w) => `${w.file}:${w.line}:${w.column}:${w.message}`),
    );
    const before = this.warnings.length;
    this.resolveExprType(binary, scope);
    this.warnings = [
      ...this.warnings.slice(0, before),
      ...this.warnings
        .slice(before)
        .filter(
          (w) => !seen.has(`${w.file}:${w.line}:${w.column}:${w.message}`),
        ),
    ];
    expr.comparisonOperator = binary;
    const bool = ELEMENTARY_TYPES["BOOL"]!;
    expr.resolvedType = bool;
    return bool;
  }

  /**
   * An address (ADR, REF, an `__XWORD`, a POINTER TO or REF_TO value)
   * converted by `TO_Y` or `X_TO_Y` into an integer narrower than 64 bits,
   * a REAL or a character: the conversion keeps part of it. A warning by
   * default (the conversion is written out), an error under iec-3 and --strict.
   */
  private checkAddressConversion(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    const upper = expr.functionName.toUpperCase();
    const typed = this.stdRegistry?.resolveConversion(upper);
    const targets =
      typed !== undefined
        ? [typed.fromType, typed.toType]
        : /^TO_(\w+)$/.exec(upper)?.slice(1);
    if (targets === undefined) return;
    const narrow = targets
      .map((t) => canonicalElementaryName(t))
      .find((t) => truncatesAddress(t));
    if (narrow === undefined || !this.isStandardFunctionCall(expr, scope)) {
      return;
    }
    const arg = stripEnEno(expr.arguments)[0];
    if (
      arg === undefined ||
      this.isAddressOffset(arg.value) ||
      !this.isAddressArgument(arg.value, scope)
    ) {
      return;
    }
    const message = `${upper} of an address keeps only part of it: ${narrow} cannot hold a 64-bit address; convert to __XWORD, LWORD or ULINT to keep it`;
    const span = arg.value.sourceSpan;
    if (this.strict || this.inOutErrors) {
      this.addError(message, span.startLine, span.startCol, span.file);
    } else {
      this.addWarning(message, span.startLine, span.startCol, span.file);
    }
  }

  /**
   * `--strict`: the argument of a typed conversion `X_TO_Y` is an X, so it
   * follows the strict conversion rules into X (`BYTE_TO_INT(w)` with a WORD).
   */
  private checkStrictConversionArgument(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (!this.isStandardFunctionCall(expr, scope)) return;
    const conv = this.stdRegistry?.resolveConversion(
      expr.functionName.toUpperCase(),
    );
    const from = conv ? ELEMENTARY_TYPES[conv.fromType] : undefined;
    const arg = stripEnEno(expr.arguments)[0];
    if (from === undefined || arg === undefined) return;
    if (this.checkStrictConversion(from, arg.value)) return;
    // Kinds the integer/REAL/BOOL/bit rules leave open (durations, dates,
    // strings, characters): the argument is an X, or its implicit long form.
    const value = this.strictExprType(arg.value);
    if (value?.typeKind !== "elementary") return;
    const v = canonicalElementaryName(
      this.aliasBase((value as ElementaryType).name),
    );
    const t = canonicalElementaryName(conv!.fromType);
    if (v === t || ELEMENTARY_TYPES[v] === undefined) return;
    // An address into a narrower type: checkAddressConversion reports it
    if (v === "__XWORD" && truncatesAddress(t)) return;
    if (strictKind(v) !== undefined && strictKind(t) !== undefined) return;
    if (_isAssignable(from, ELEMENTARY_TYPES[v]) && isLongFormOf(t, v)) return;
    this.addStrictError(strictConversionMessage(v, t), arg.value);
  }

  /**
   * The argument of a typed conversion `X_TO_Y` is an X. Another type the
   * generated C++ cannot convert (a 32-bit date or time of another kind, a
   * STRING into CHAR_TO_INT) is an error; one it converts as its own type is a
   * warning by default, an error under iec-3 unless it narrows a number
   * (--strict has its own rules).
   */
  private checkConversionArgument(
    expr: FunctionCallExpression,
    scope: Scope,
  ): void {
    if (
      this.strict ||
      expr.instance !== undefined ||
      expr.functionName.includes(".") ||
      this.findUserFunction(expr.functionName) ||
      this.ownMethod(expr.functionName) !== undefined ||
      this.calledInstance(expr.functionName, scope) ||
      scope.lookup(expr.functionName)?.kind === "variable"
    ) {
      return;
    }
    const fn = this.symbolTables.lookupFunction(expr.functionName);
    if (fn !== undefined && fn.libraryName !== STD_FUNCTIONS_LIBRARY) return;
    const conv = this.stdRegistry?.resolveConversion(
      expr.functionName.toUpperCase(),
    );
    const arg = stripEnEno(expr.arguments)[0];
    if (conv === undefined || arg === undefined) return;
    if (this.untypedConstantKind(arg.value) !== undefined) return;
    const value = arg.value.resolvedType;
    if (value?.typeKind !== "elementary" || isGenericGroupType(value)) return;
    const display = (value as ElementaryType).name;
    const a = canonicalElementaryName(this.aliasBase(display));
    const x = canonicalElementaryName(conv.fromType);
    const from = ELEMENTARY_TYPES[x];
    const actual = ELEMENTARY_TYPES[a];
    if (a === x || from === undefined || actual === undefined) return;
    if (_isAssignable(from, actual)) return;
    const aTemporal = TEMPORAL_ANY_NAMES.has(a);
    const xTemporal = TEMPORAL_ANY_NAMES.has(x);
    const fails =
      aTemporal && xTemporal
        ? SHORT_TEMPORAL_KIND[a] !== SHORT_TEMPORAL_KIND[x]
        : (aTemporal && TEMPORAL32_NAMES.has(a)) ||
          (xTemporal && TEMPORAL32_NAMES.has(x)) ||
          // A string into CHAR/WCHAR converts (its first character) only into a character
          (isStringBase(a) &&
            (x === "CHAR" || x === "WCHAR") &&
            !["CHAR", "WCHAR"].includes(canonicalElementaryName(conv.toType)));
    const message = `Argument 'IN' of '${expr.functionName.toUpperCase()}' expects ${x}, got ${display}`;
    const span = arg.value.sourceSpan;
    // A narrowing of numbers or bit strings warns under iec-3 too, as into an input
    const narrowing = !fails && isNarrowingConversion(x, a);
    if (fails || (this.inOutErrors && !narrowing)) {
      this.addError(message, span.startLine, span.startCol, span.file);
    } else {
      this.addWarning(message, span.startLine, span.startCol, span.file);
    }
  }

  /**
   * Each input argument of a call checked as the assignment `input := arg`
   * is: `--strict` conversions, a type the assignment refuses (STRING into
   * DWORD, TIME into BOOL) and the BOOL narrowing warning. EN is a BOOL input.
   */
  private checkStrictArguments(
    inputs: CallInput[] | undefined,
    args: readonly Argument[],
    scope: Scope,
    stdTimer = false,
  ): void {
    if (!inputs) return;
    stripEnEno([...args]).forEach((arg, i) => {
      if (arg.isOutput) return;
      const input = boundInput(inputs, arg, i);
      if (!input) return;
      const refKind = input.type.referenceKind;
      if (refKind !== undefined && refKind !== "none") return;
      if (
        !input.inOut &&
        (this.refuseScalarIntoComposite(input, arg.value, scope) ||
          this.refuseCompositeArgument(input, arg.value, scope))
      ) {
        return;
      }
      if (!input.inOut) {
        this.checkArrayValue(input.name, input.type, arg.value, scope);
      }
      if (input.type.arrayDimensions !== undefined) return;
      if (input.inOut) {
        // A VAR_IN_OUT mismatch has its own diagnostic (validateInOutArguments)
        const declared = ELEMENTARY_TYPES[input.type.name.toUpperCase()];
        if (this.strict && declared) {
          this.checkStrictConversion(declared, arg.value);
        }
        return;
      }
      // Table 46: TP, TON and TOF take a TIME or an LTIME preset.
      if (
        stdTimer &&
        input.name.toUpperCase() === "PT" &&
        this.operandElementaryName(arg.value, scope) === "LTIME"
      ) {
        return;
      }
      this.checkArgumentValue(input.type.name, arg.value, scope);
    });
  }

  /** TP, TON or TOF of the standard library. */
  private isStdTimerType(typeName: string | undefined): boolean {
    const upper = typeName?.toUpperCase();
    if (upper !== "TP" && upper !== "TON" && upper !== "TOF") return false;
    return (
      this.symbolTables.lookupFunctionBlock(upper)?.libraryName ===
      "iec-standard-fb"
    );
  }

  /**
   * An address, a pointer or an elementary value bound to an ARRAY or STRUCT
   * input (`F(ADR(arr))`): no C++ conversion exists, so it is refused in
   * every mode. True when refused.
   */
  private refuseScalarIntoComposite(
    input: CallInput,
    value: Expression,
    scope: Scope,
  ): boolean {
    const name = input.type.name;
    const kind =
      input.type.arrayDimensions !== undefined
        ? "ARRAY"
        : (this.compositeTypeKind(name) ??
          (this.isFbTypeName(this.aliasTarget(name))
            ? "FUNCTION_BLOCK"
            : undefined));
    // A UNION input has its own check (validateStructArguments).
    if (kind === undefined || this.isUnionType(name)) return false;
    let what: string | undefined;
    if (this.isAddressArgument(value, scope)) {
      what = "an address";
    } else if (value.resolvedType?.typeKind === "elementary") {
      const base = canonicalElementaryName(
        this.aliasBase((value.resolvedType as ElementaryType).name),
      );
      if (ELEMENTARY_TYPES[base] !== undefined)
        what = `a value of type ${base}`;
    }
    if (what === undefined) return false;
    this.addError(
      `Cannot pass ${what} to input '${input.name}', which takes ${kind === "ARRAY" ? "an ARRAY" : `a ${kind}`}`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  /**
   * A STRUCT, UNION, FB instance or ARRAY bound to an input it does not
   * convert to (`Fl(x := s)`, `Fc(x := o)`, `Ff(x := s)`): refused in every
   * mode, as the assignment is; C++ has no conversion. An instance into an
   * elementary input, STRUCT into STRUCT and any UNION mismatch have their
   * own checks; a derived FB into a base FB input builds. True when refused.
   */
  private refuseCompositeArgument(
    input: CallInput,
    value: Expression,
    scope: Scope,
  ): boolean {
    const type = input.type;
    if (this.isPointerAlias(type)) return false;
    const targetName = this.aliasTarget(type.name);
    if (this.isUnionStorageType(targetName)) return false;
    const elementaryBase = canonicalElementaryName(this.aliasBase(type.name));
    const composite = this.compositeTypeKind(type.name);
    const target =
      type.arrayDimensions !== undefined || composite === "ARRAY"
        ? "array"
        : ELEMENTARY_TYPES[elementaryBase] !== undefined &&
            !this.isUserTypeOfEd3Name(elementaryBase)
          ? "elementary"
          : composite === "STRUCT"
            ? "struct"
            : this.isFbTypeName(targetName)
              ? "fb"
              : undefined;
    if (target === undefined) return false;
    const valueType = value.resolvedType;
    const struct = this.structOperandName(value, valueType, scope);
    const operand =
      struct === undefined ? this.uncomparableOperand(value, scope) : undefined;
    let source: string | undefined;
    if (struct !== undefined) {
      // STRUCT into STRUCT, and a UNION into other than an FB, are checked elsewhere
      if (target === "struct") return false;
      if (this.isUnionStorageType(struct) && target !== "fb") return false;
      source =
        valueType !== undefined
          ? typeNameUtil(valueType)
          : struct.toUpperCase();
    } else if (
      (operand !== undefined && "array" in operand) ||
      (valueType?.typeKind === "elementary" &&
        this.compositeTypeKind((valueType as ElementaryType).name) === "ARRAY")
    ) {
      // An ARRAY into an ARRAY input has its own check (checkArrayValue)
      if (target === "array") return false;
      source = "an ARRAY";
    } else if (operand !== undefined) {
      // An instance into an elementary input has its own check
      if (
        target === "elementary" ||
        (target === "fb" && !this.fbUnrelated(operand.fb, targetName))
      ) {
        return false;
      }
      source = operand.fb.toUpperCase();
    }
    if (source === undefined) return false;
    this.addError(
      target === "array"
        ? `Cannot pass a value of type ${source} to input '${input.name}', which takes an ARRAY`
        : `Cannot assign ${source} to parameter '${input.name}' of type ${type.name}`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  /**
   * FB `source` is neither `target` nor derived from it, known because every
   * block in its EXTENDS chain is of this compile or of an archive that
   * records its base (one listing properties, as every archive recording
   * EXTENDS does: `libraryMethodNames`). An older archive leaves it unjudged.
   */
  private fbUnrelated(source: string, target: string): boolean {
    const goal = target.toUpperCase();
    const seen = new Set<string>();
    let current: string | undefined = source;
    while (current !== undefined) {
      const upper = current.toUpperCase();
      if (upper === goal) return false;
      if (seen.has(upper)) return false;
      seen.add(upper);
      const own = this.ast?.functionBlocks.some(
        (f) => f.name.toUpperCase() === upper,
      );
      if (own === true) {
        current = this.fbExtends(upper);
        continue;
      }
      const lib = this.symbolTables.lookupFunctionBlock(upper);
      if (
        lib?.libraryName === undefined ||
        lib.libraryMethodNames === undefined
      ) {
        return false;
      }
      current = lib.declaration.extends;
    }
    return true;
  }

  /** "STRUCT" or "ARRAY" when `name` (through aliases) is a STRUCT or named ARRAY type, here or in a library. */
  private compositeTypeKind(name: string): "STRUCT" | "ARRAY" | undefined {
    const target = this.aliasTarget(name);
    if (this.isStructType(target)) return "STRUCT";
    const upper = target.toUpperCase();
    const def = this.ast?.types.find(
      (t) => t.name.toUpperCase() === upper,
    )?.definition;
    if (def?.kind === "ArrayDefinition") return "ARRAY";
    const resolved = this.symbolTables.lookupType(target)?.resolvedType;
    if (resolved?.typeKind === "struct") return "STRUCT";
    if (resolved?.typeKind === "array") return "ARRAY";
    return undefined;
  }

  /** `EN := v` of an FB call: checked as a BOOL input (a FUNCTION's EN has its own check). */
  private checkEnArgument(args: readonly Argument[], scope: Scope): void {
    const en = args.find((a) => !a.isOutput && a.name?.toUpperCase() === "EN");
    if (en !== undefined) this.checkArgumentValue("BOOL", en.value, scope);
  }

  /**
   * `value` bound to an input of elementary type `typeName` (through
   * aliases), checked by validateAssignment as `input := value`. An address
   * or pointer value has its own check (refuseNarrowAddressArguments).
   */
  private checkArgumentValue(
    typeName: string,
    value: Expression,
    scope: Scope,
  ): void {
    if (this.refuseSubrangeTemporalArgument(typeName, value)) return;
    const base = canonicalElementaryName(this.aliasBase(typeName));
    const target = ELEMENTARY_TYPES[base];
    if (target === undefined || this.isUserTypeOfEd3Name(base)) return;
    // CHAR and WCHAR inputs have their own check (adaptCharArguments).
    if (base === "CHAR" || base === "WCHAR") return;
    if (this.isAddressArgument(value, scope)) return;
    const valueType = value.resolvedType;
    if (valueType?.typeKind !== "elementary") return;
    // An alias-typed value is checked as its base, as in an assignment.
    const valueBase = canonicalElementaryName(
      this.aliasBase((valueType as ElementaryType).name),
    );
    if (this.isUserTypeOfEd3Name(valueBase)) return;
    if (ELEMENTARY_TYPES[valueBase] === undefined) return;
    // An untyped constant adapts as in the assignment; into a BOOL input it
    // gets no narrowing warning.
    const untypedConstant = this.untypedConstantKind(value) !== undefined;
    const strictMode = this.strict || this.inOutErrors;
    this.validateAssignment(
      target,
      ELEMENTARY_TYPES[valueBase],
      { ...ARGUMENT_TARGET, sourceSpan: value.sourceSpan },
      value,
      {
        narrowingWarning: (t) => t !== "BOOL" || !untypedConstant,
        warnOnly: (t, v) =>
          !strictMode &&
          !failsAsCppArgument(v, t) &&
          !temporalValueDiffers(v, t),
      },
    );
  }

  /**
   * A duration, date or string bound to a subrange input, or a subrange to
   * one of them: C++ converts neither, so it is refused, as in an
   * assignment. True when refused.
   */
  private refuseSubrangeTemporalArgument(
    typeName: string,
    value: Expression,
  ): boolean {
    const valueType = value.resolvedType;
    if (valueType?.typeKind !== "elementary") return false;
    const valueName = (valueType as ElementaryType).name;
    const targetBase = this.subrangeBase(this.aliasBase(typeName));
    const valueBase = this.subrangeBase(this.aliasBase(valueName));
    const intoSubrange = targetBase !== this.aliasBase(typeName);
    const fromSubrange = valueBase !== this.aliasBase(valueName);
    if (intoSubrange === fromSubrange) return false;
    const other = ELEMENTARY_TYPES[intoSubrange ? valueBase : targetBase];
    if (
      other === undefined ||
      !(
        _isTypeInCategory(other, "ANY_DATE") ||
        _isTypeInCategory(other, "ANY_STRING")
      )
    ) {
      return false;
    }
    this.addError(
      `Cannot assign ${intoSubrange ? other.name : valueBase} to ${intoSubrange ? targetBase : other.name}`,
      value.sourceSpan.startLine,
      value.sourceSpan.startCol,
      value.sourceSpan.file,
    );
    return true;
  }

  /** An address (ADR, REF, their arithmetic), a POINTER TO or REF_TO value or an `__XWORD`. */
  private isAddressArgument(value: Expression, scope: Scope): boolean {
    const user = (name: string): boolean =>
      this.findUserFunction(name) !== undefined;
    let v = value;
    while (v.kind === "ParenthesizedExpression") v = v.expression;
    if (
      addressSource(v, user, this.isPointerRead) !== undefined ||
      addressMisuse(v, user, this.isPointerRead) ||
      this.isAddressDifference(v)
    ) {
      return true;
    }
    if (v.resolvedType !== undefined) {
      const name = typeNameUtil(v.resolvedType).toUpperCase();
      if (name === "__XWORD" || v.resolvedType.typeKind === "reference") {
        return true;
      }
    }
    // A user or library FUNCTION returning a POINTER TO or REF_TO (`F(GP(1))`)
    if (v.kind === "FunctionCallExpression") {
      const kind = this.callResultReferenceKind(v, scope);
      return kind === "pointer_to" || kind === "ref_to";
    }
    if (v.kind !== "VariableExpression") return false;
    const declared = this.declaredVariableType(v, scope);
    if (declared === undefined) return false;
    const type = resolveAccessType(declared, v, this.accessLookup);
    // A REFERENCE TO POINTER TO reads the pointer it is bound to.
    const chain = type?.referenceChain ?? [type?.referenceKind];
    const kind = chain[0] === "reference_to" ? chain[1] : chain[0];
    return kind === "pointer_to" || kind === "ref_to";
  }

  /** The reference kind a FUNCTION call's declared result has (user or library FUNCTION). */
  private callResultReferenceKind(
    call: FunctionCallExpression,
    scope: Scope,
  ): string | undefined {
    if (call.instance !== undefined || call.functionName.includes(".")) {
      return undefined;
    }
    if (scope.lookup(call.functionName)?.kind === "variable") return undefined;
    const declared =
      this.findUserFunction(call.functionName)?.returnType ??
      this.symbolTables.lookupFunction(call.functionName)?.declaration
        ?.returnType;
    return declared?.referenceKind;
  }

  /** The input parameters of the method a method-call expression names. */
  private methodInputs(
    objType: IECType | undefined,
    expr: MethodCallExpression,
    scope: Scope,
  ): CallInput[] | undefined {
    let typeName: string | undefined;
    if (objType?.typeKind === "elementary") {
      typeName = (objType as ElementaryType).name;
    } else if (expr.object.kind === "VariableExpression") {
      const sym = scope.lookup(expr.object.name);
      if (sym?.kind === "variable") typeName = sym.declaration?.type?.name;
      else if (
        sym?.kind === "program" &&
        this.features.has("program_methods")
      ) {
        typeName = sym.name;
      }
    }
    return this.methodInputsOf(typeName, expr.methodName);
  }

  /**
   * The inputs of any FB or method call form the other resolvers leave out:
   * `arr[i](...)`, `p^(...)`, `s.f(...)`, `THIS.M(...)`, `SUPER.M(...)` and an
   * interface's `i.M(...)`. Only the CHAR literal rule uses it.
   */
  private anyCallInputs(
    expr: FunctionCallExpression,
    scope: Scope,
  ): CallInput[] | undefined {
    if (expr.instance !== undefined) {
      let t = this.resolveExprType(expr.instance, scope);
      if (t?.typeKind === "reference") {
        t = (t as ReferenceType).referencedType;
      }
      if (t?.typeKind === "elementary") {
        return this.fbInputsOf((t as ElementaryType).name);
      }
      // `p^(...)`: the type the pointer or reference is declared to
      const inst = expr.instance;
      const sym =
        inst.kind === "VariableExpression"
          ? scope.lookup(inst.name)
          : undefined;
      const declared =
        sym?.kind === "variable"
          ? (sym.declaration as VarDeclaration | undefined)?.type
          : undefined;
      return inst.kind === "VariableExpression" &&
        inst.isDereference &&
        inst.fieldAccess.length === 0 &&
        inst.subscripts.length === 0 &&
        declared !== undefined
        ? this.fbInputsOf(declared.name)
        : undefined;
    }
    const parts = expr.functionName.split(".");
    if (parts.length !== 2) return undefined;
    const [owner, member] = [parts[0]!, parts[1]!];
    const ownerType = this.callOwnerType(owner, scope);
    if (ownerType === undefined) return undefined;
    return (
      this.methodInputsOf(ownerType, member) ??
      this.interfaceMethodInputs(ownerType, member) ??
      this.memberFbInputs(ownerType, member)
    );
  }

  /** The type `owner` names in `owner.member(...)`: THIS, SUPER or a variable's type. */
  private callOwnerType(owner: string, scope: Scope): string | undefined {
    const upper = owner.toUpperCase().replace(/\^$/, "");
    if (upper === "THIS") return this.currentFBName;
    if (upper === "SUPER") {
      return this.ast?.functionBlocks.find(
        (f) => f.name.toUpperCase() === this.currentFBName?.toUpperCase(),
      )?.extends;
    }
    const sym = scope.lookup(owner);
    if (sym?.kind !== "variable") return this.inheritedMemberType(owner)?.name;
    return (sym.declaration as VarDeclaration | undefined)?.type.name;
  }

  /** The inputs of method `methodName` of an INTERFACE or one it extends. */
  private interfaceMethodInputs(
    typeName: string,
    methodName: string,
    depth = 0,
  ): CallInput[] | undefined {
    const itf = this.interfaceNamed(typeName);
    if (!itf || depth > 32) return undefined;
    const method = itf.methods.find(
      (m) => m.name.toUpperCase() === methodName.toUpperCase(),
    );
    if (method) return callInputsOfBlocks(method.varBlocks);
    for (const base of itf.extends ?? []) {
      const found = this.interfaceMethodInputs(base, methodName, depth + 1);
      if (found) return found;
    }
    return undefined;
  }

  /** The inputs of an FB instance `member` of a STRUCT or FB type (`s.f(...)`). */
  private memberFbInputs(
    typeName: string,
    member: string,
  ): CallInput[] | undefined {
    const fieldType = this.resolveFieldTypeAnywhere(
      this.aliasBase(typeName),
      member,
    );
    return fieldType === undefined ? undefined : this.fbInputsOf(fieldType);
  }

  /** Inputs of `instance.Method(...)`, written as one dotted call name. */
  private dottedMethodInputs(
    functionName: string,
    scope: Scope,
  ): CallInput[] | undefined {
    const parts = functionName.split(".");
    if (parts.length !== 2) return undefined;
    // `THIS^.M(...)`: a method of this FB or its bases.
    if (
      parts[0]!.toUpperCase() === "THIS" &&
      this.currentFBName !== undefined
    ) {
      return this.methodInputsOf(this.currentFBName, parts[1]!);
    }
    const sym = scope.lookup(parts[0]!);
    if (sym?.kind === "program" && this.features.has("program_methods")) {
      return this.methodInputsOf(sym.name, parts[1]!);
    }
    if (sym?.kind !== "variable") return undefined;
    return this.methodInputsOf(sym.declaration?.type?.name, parts[1]!);
  }

  /** The VAR_INPUT / VAR_IN_OUT declarations of a method of an FB (or a base FB). */
  private methodInputsOf(
    fbTypeName: string | undefined,
    methodName: string,
  ): CallInput[] | undefined {
    if (!this.ast) return undefined;
    const inputsOf = (method: MethodDeclaration): CallInput[] =>
      callInputsOfBlocks(method.varBlocks);
    let current = fbTypeName?.toUpperCase();
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const name: string = current;
      const fb = this.ast.functionBlocks.find(
        (f) => f.name.toUpperCase() === name,
      );
      if (!fb) {
        // A PROGRAM's methods (programs have no base type)
        const prog = this.ast.programs.find(
          (p) => p.name.toUpperCase() === name,
        );
        if (prog === undefined) {
          // An interface's (`GetI().M(...)`, `arr[1].M(...)`), or an extended one's
          return depth === 0
            ? this.interfaceMethodInputs(name, methodName)
            : undefined;
        }
        const own = prog.methods.find(
          (m) => m.name.toUpperCase() === methodName.toUpperCase(),
        );
        return own ? inputsOf(own) : undefined;
      }
      const method = fb.methods.find(
        (m) => m.name.toUpperCase() === methodName.toUpperCase(),
      );
      if (method) return inputsOf(method);
      current = fb.extends?.toUpperCase();
    }
    return undefined;
  }

  /**
   * The METHOD a dotted call reaches: `fb.M`, `itf.M`, `THIS^.M`, `SUPER^.M`
   * or `PRG.M`, through base FBs and extended interfaces.
   */
  private dottedMethod(
    functionName: string,
    scope: Scope,
  ): MethodDeclaration | undefined {
    const parts = functionName.split(".");
    if (parts.length !== 2 || !this.ast) return undefined;
    const head = parts[0]!.toUpperCase();
    const current = this.currentFBName?.toUpperCase();
    let owner: string | undefined;
    if (head === "THIS" && current !== undefined) {
      owner = current;
    } else if (head === "SUPER" && current !== undefined) {
      owner = this.ast.functionBlocks.find(
        (f) => f.name.toUpperCase() === current,
      )?.extends;
    } else {
      const sym = scope.lookup(parts[0]!);
      owner =
        sym?.kind === "program"
          ? sym.name
          : sym?.kind === "variable"
            ? (sym.declaration as VarDeclaration | undefined)?.type.name
            : undefined;
    }
    const method = parts[1]!.toUpperCase();
    const pending = owner !== undefined ? [owner.toUpperCase()] : [];
    const seen = new Set<string>();
    while (pending.length > 0) {
      const name = pending.shift()!;
      if (seen.has(name) || seen.size > 64) continue;
      seen.add(name);
      const pou =
        this.ast.functionBlocks.find((f) => f.name.toUpperCase() === name) ??
        this.ast.interfaces.find((i) => i.name.toUpperCase() === name) ??
        this.ast.programs.find((p) => p.name.toUpperCase() === name);
      const found = pou?.methods.find((m) => m.name.toUpperCase() === method);
      if (found) return found;
      if (
        pou?.kind === "FunctionBlockDeclaration" &&
        pou.extends !== undefined
      ) {
        pending.push(pou.extends.toUpperCase());
      } else if (pou?.kind === "InterfaceDeclaration") {
        for (const base of pou.extends ?? []) pending.push(base.toUpperCase());
      }
    }
    return undefined;
  }

  /** VAR_INPUT, VAR_IN_OUT and VAR_OUTPUT of a METHOD, in order (see calledFunctionParameters). */
  private methodParameters(method: MethodDeclaration): Array<{
    name: string;
    type: AccessType;
    output: boolean;
    inOut: boolean;
  }> {
    return method.varBlocks
      .filter(
        (b) =>
          b.blockType === "VAR_INPUT" ||
          b.blockType === "VAR_IN_OUT" ||
          b.blockType === "VAR_OUTPUT",
      )
      .flatMap((b) =>
        b.declarations.flatMap((d) =>
          d.names.map((n) => ({
            name: n,
            type: d.type as AccessType,
            output: b.blockType === "VAR_OUTPUT",
            inOut: b.blockType === "VAR_IN_OUT",
          })),
        ),
      );
  }

  // ===========================================================================
  // Public API (backward compatible)
  // ===========================================================================

  /**
   * Check if a type belongs to a category.
   * Delegates to type-utils.
   */
  isTypeInCategory(
    type: IECType,
    category: import("./type-utils.js").TypeCategory,
  ): boolean {
    return _isTypeInCategory(type, category);
  }

  /**
   * Check if two types are compatible for assignment.
   * Delegates to type-utils isAssignable.
   */
  areTypesCompatible(target: IECType, source: IECType): boolean {
    return _isAssignable(target, source);
  }

  // ===========================================================================
  // Error/Warning Helpers
  // ===========================================================================

  /**
   * Add an error message.
   */
  private addError(
    message: string,
    line: number,
    column: number,
    file?: string,
  ): void {
    this.errors.push({
      message,
      line,
      column,
      severity: "error",
      ...(file ? { file } : {}),
    });
  }

  /**
   * Add a warning message.
   */
  protected addWarning(
    message: string,
    line: number,
    column: number,
    file?: string,
  ): void {
    this.warnings.push({
      message,
      line,
      column,
      severity: "warning",
      ...(file ? { file } : {}),
    });
  }
}

/**
 * A store of `value` into `target` that fails the C++ build or gets another
 * value than the named conversion, by the measured argument rules: an enum,
 * STRUCT or other composite against another type, else
 * {@link failsAsCppArgument} or {@link temporalValueDiffers}.
 */
function resultStoreFailsCpp(
  target: IECType,
  value: IECType,
  aliasBase: (name: string) => string,
): boolean {
  // A STRUCT, FB or UNION may arrive as a named elementary placeholder
  const real = (t: IECType): string | undefined => {
    if (t.typeKind !== "elementary") return undefined;
    const name = canonicalElementaryName(aliasBase((t as ElementaryType).name));
    return ELEMENTARY_TYPES[name] !== undefined ? name : undefined;
  };
  const t = real(target);
  const v = real(value);
  if (t === undefined || v === undefined) {
    return (
      typeNameUtil(target).toUpperCase() !== typeNameUtil(value).toUpperCase()
    );
  }
  if (t === v) return false;
  return failsAsCppArgument(v, t) || temporalValueDiffers(v, t);
}

/** The access as written, upper-case: `GVL_A.O.ARR[2].A`, `P^.A`. */
function bitAccessPath(e: VariableExpression): string {
  const steps: AccessStep[] = e.accessChain ?? [
    ...(e.subscripts.length > 0
      ? [{ kind: "subscript" as const, indices: e.subscripts }]
      : []),
    ...e.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ...(e.isDereference ? [{ kind: "dereference" as const }] : []),
  ];
  const index = (x: Expression): string =>
    x.kind === "LiteralExpression"
      ? x.rawValue
      : x.kind === "VariableExpression" &&
          x.fieldAccess.length === 0 &&
          x.subscripts.length === 0 &&
          !x.isDereference
        ? x.name
        : "...";
  let path = e.globalList === undefined ? e.name : `${e.globalList}.${e.name}`;
  for (const step of steps) {
    if (step.kind === "field") path += `.${step.name}`;
    else if (step.kind === "dereference") path += "^";
    else path += `[${step.indices.map(index).join(", ")}]`;
  }
  return path.toUpperCase();
}

/** An elementary type's upper-case name and size in bytes (at least 1). */
function elementarySize(
  name: string,
): { name: string; bytes: bigint } | undefined {
  const bits = ELEMENTARY_TYPES[name.toUpperCase()]?.sizeBits;
  if (bits === undefined) return undefined;
  return {
    name: name.toUpperCase(),
    bytes: BigInt(Math.max(1, Math.floor(bits / 8))),
  };
}

/** Values stored into a dereference typed as a POINTER TO alias that are checked against its target type. */
const DEREFERENCED_ALIAS_CHECKS: ReadonlySet<string> = new Set([
  "LTIME",
  "LDATE",
  "LTOD",
  "LDT",
  "REAL",
  "LREAL",
  "BOOL",
]);

/** The operators markWideConstantShifts looks through. */
const WIDE_SHIFT_OPERATORS: ReadonlySet<string> = new Set([
  "+",
  "-",
  "*",
  "/",
  "MOD",
  "AND",
  "OR",
  "XOR",
]);

/** The bit string of each width (markConstantRotate). */
const WIDTH_BIT_STRING: Readonly<Record<number, string>> = {
  8: "BYTE",
  16: "WORD",
  32: "DWORD",
  64: "LWORD",
};

/** Targets a constant shift is widened into: 64-bit ones, and REAL through LINT. */
const WIDE_SHIFT_TARGETS: ReadonlySet<string> = new Set([
  "LINT",
  "ULINT",
  "LWORD",
  "LREAL",
  "REAL",
]);

/** Elementary values that a POINTER TO alias cannot take: C++ converts none of them. */
const NO_ADDRESS_VALUES: ReadonlySet<string> = new Set([
  "STRING",
  "WSTRING",
  "TIME",
  "DATE",
  "TOD",
  "DT",
]);

/** ADR(...) or REF(...) of something, or a REF expression, anywhere in `expr`. */
function takesAddress(expr: Expression): boolean {
  let found = false;
  walkAST(expr, (node) => {
    if (node.kind === "RefExpression") found = true;
    if (node.kind === "FunctionCallExpression") {
      const n = (node as FunctionCallExpression).functionName.toUpperCase();
      if (n === "ADR" || n === "REF") found = true;
    }
  });
  return found;
}

/** `expr` without its enclosing parentheses, at any depth. */
function unparenthesized(expr: Expression): Expression {
  let inner = expr;
  while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
  return inner;
}

const BIT_STRING_BITS: Readonly<Record<string, number>> = {
  BYTE: 8,
  WORD: 16,
  DWORD: 32,
  LWORD: 64,
};

/** The values of bit string `name` as an unsigned number (`BYTE` → 0..255); not BOOL. */
function bitStringRange(
  name: string,
): { min: bigint; max: bigint } | undefined {
  const bits = BIT_STRING_BITS[name];
  return bits === undefined
    ? undefined
    : { min: 0n, max: (1n << BigInt(bits)) - 1n };
}

/** The indefinite article of an elementary type name (`an INT`, `a WORD`, `an LWORD`, `a UINT`). */
function article(name: string): string {
  // A vowel, or the letter L of the long forms (LINT, LREAL, LTIME, LWORD, LDT...)
  return /^(A|E|I|O|L(INT|REAL|WORD|TIME|DATE|TOD|DT)(_|$))/i.test(name)
    ? "an"
    : "a";
}

/** Statement kinds: what a compound statement nests. */
const STATEMENT_KINDS: ReadonlySet<string> = new Set<Statement["kind"]>([
  "AssignmentStatement",
  "RefAssignStatement",
  "IfStatement",
  "CaseStatement",
  "ForStatement",
  "WhileStatement",
  "RepeatStatement",
  "ExitStatement",
  "ContinueStatement",
  "ReturnStatement",
  "FunctionCallStatement",
  "ExternalCodePragma",
  "DeleteStatement",
  "AssertCall",
  "AdvanceTimeStatement",
]);

const isStatementNode = (node: unknown): boolean =>
  typeof node === "object" &&
  node !== null &&
  STATEMENT_KINDS.has((node as { kind?: string }).kind ?? "");

/**
 * `stmt` without the statements it nests (ELSIF and CASE clauses keep their
 * conditions and labels); its expressions are the original nodes.
 */
function ownParts(stmt: Statement): Statement {
  const strip = (node: object): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (Array.isArray(value)) {
        out[key] = (value as unknown[])
          .filter((v) => !isStatementNode(v))
          .map((v) => {
            const kind = (v as { kind?: string } | null)?.kind;
            return kind === "ElsifClause" || kind === "CaseElement"
              ? strip(v as object)
              : v;
          });
      } else {
        out[key] = isStatementNode(value) ? undefined : value;
      }
    }
    return out;
  };
  return strip(stmt) as unknown as Statement;
}

/** True when a `p^`-like dereference occurs anywhere in the AST subtree. */
function containsDereference(node: unknown): boolean {
  if (typeof node !== "object" || node === null) return false;
  if (Array.isArray(node)) return (node as unknown[]).some(containsDereference);
  if (Object.getPrototypeOf(node) !== Object.prototype) return false;
  const n = node as { kind?: unknown; isDereference?: unknown };
  if (n.kind === "VariableExpression" && n.isDereference === true) return true;
  if (n.kind === "dereference") return true;
  return Object.entries(node).some(
    ([key, value]) =>
      key !== "resolvedType" &&
      key !== "sourceSpan" &&
      containsDereference(value),
  );
}

/**
 * A copy of an AST subtree: plain objects and arrays are copied (each once,
 * recorded in `copies`), anything else (a Map, a resolved type's class
 * instance) is shared; `resolvedType` and `sourceSpan` are shared too.
 */
function cloneAstNode(node: unknown, copies: Map<object, object>): unknown {
  if (typeof node !== "object" || node === null) return node;
  const known = copies.get(node);
  if (known !== undefined) return known;
  if (Array.isArray(node)) {
    const out: unknown[] = [];
    copies.set(node, out);
    for (const item of node as unknown[]) out.push(cloneAstNode(item, copies));
    return out;
  }
  if (Object.getPrototypeOf(node) !== Object.prototype) return node;
  const out: Record<string, unknown> = {};
  copies.set(node, out);
  for (const [key, value] of Object.entries(node)) {
    out[key] =
      key === "resolvedType" || key === "sourceSpan"
        ? value
        : cloneAstNode(value, copies);
  }
  return out;
}

/**
 * A date or time beside a number, a bit string, BOOL or another kind of date
 * or time (an L form counts as its short one): "error" where a 32-bit form
 * has no C++ operator (beside a number, a bit string, BOOL or another 32-bit
 * kind), "warning" where the raw values meet; undefined otherwise.
 */
function temporalPairVerdict(
  l: string | undefined,
  r: string | undefined,
): "error" | "warning" | undefined {
  if (l === undefined || r === undefined) return undefined;
  const kindOf = (k: string): string | undefined =>
    TEMPORAL_ANY_NAMES.has(k) ? SHORT_TEMPORAL_KIND[k] : undefined;
  const lk = kindOf(l);
  const rk = kindOf(r);
  if (lk === undefined && rk === undefined) return undefined;
  if (lk === rk) return undefined;
  const other = lk === undefined ? l : rk === undefined ? r : undefined;
  if (other !== undefined && !TABLE35_NUMBERS.has(other) && other !== "BOOL") {
    return undefined;
  }
  const noOperator =
    other !== undefined
      ? TEMPORAL32_NAMES.has(l) || TEMPORAL32_NAMES.has(r)
      : TEMPORAL32_NAMES.has(l) && TEMPORAL32_NAMES.has(r);
  return noOperator ? "error" : "warning";
}

/**
 * `v := p^` pairs whose C++ builds but copies the raw value, which is not
 * what the conversion gives (an LDATE counts days, the others their own
 * unit): they stay errors, as they ran wrong.
 */
function dereferenceCopyRunsWrong(to: string, from: string): boolean {
  if (to === "LDATE") return !["CHAR", "WCHAR", "DATE", "LTOD"].includes(from);
  if (from === "LDATE") return !["BOOL", "CHAR", "WCHAR", "LTOD"].includes(to);
  if (from === "DATE") return ["LDT", "LTIME", "LTOD", "LINT"].includes(to);
  return to === "LINT" && ["DT", "TIME", "TOD"].includes(from);
}

/** The reference levels of `type`, outermost first. */
function accessLevels(
  type: AccessType,
): NonNullable<AccessType["referenceChain"]> {
  if (type.referenceChain !== undefined) return type.referenceChain;
  return type.referenceKind === undefined || type.referenceKind === "none"
    ? []
    : [type.referenceKind];
}

/** A call of the standard ADR (not a user FUNCTION of the name). */
function isAdrCall(value: Expression, userAdr: boolean): boolean {
  const inner = unparenthesized(value);
  return (
    !userAdr &&
    inner.kind === "FunctionCallExpression" &&
    inner.instance === undefined &&
    inner.functionName.toUpperCase() === "ADR"
  );
}
