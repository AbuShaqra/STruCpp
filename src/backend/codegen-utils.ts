// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Shared utility functions for C++ code generation.
 */

import type {
  BinaryExpression,
  FunctionCallExpression,
  ElementaryType,
  Expression,
  ParenthesizedExpression,
} from "../frontend/ast.js";
import {
  IEC_INTEGER_MAX,
  IEC_INTEGER_MIN,
  exactIntegerLiteralValue,
  stringBodyBeforeNul,
  untypedIntegerConstant,
} from "../literal-utils.js";
import { isEnEnoArgument } from "../ast-utils.js";
import { cp1252Byte } from "../byte-utils.js";
import {
  parseDateLiteralToDays,
  parseDtLiteralToNs,
  parseTimeLiteral,
  parseTodLiteralToNs,
} from "../project-model.js";

const COMPARISON_OPERATORS: ReadonlySet<string> = new Set([
  "=",
  "<>",
  "<",
  ">",
  "<=",
  ">=",
]);

/** True for the six ST comparison operators. */
export function isComparison(operator: string): boolean {
  return COMPARISON_OPERATORS.has(operator);
}

/** The runtime's by-value compare of a signed and an unsigned integer, by operator. */
export const BY_VALUE_COMPARE: Readonly<Record<string, string>> = {
  ">": "iec_cmp_gt",
  ">=": "iec_cmp_ge",
  "=": "iec_cmp_eq",
  "<=": "iec_cmp_le",
  "<": "iec_cmp_lt",
  "<>": "iec_cmp_ne",
};

/** A comparison of an unsigned and a signed integer in the type the checker chose; undefined for any other. */
export function mixedSignComparisonCpp(
  expr: BinaryExpression,
  left: string,
  right: string,
  cppOp: string,
): string | undefined {
  if (expr.compareAs !== undefined) {
    const t = `${expr.compareAs}_t`;
    return `static_cast<${t}>(${left}) ${cppOp} static_cast<${t}>(${right})`;
  }
  // 64 bits unsigned beside signed: no wider type, the runtime's by-value compare
  if (expr.compareByValue !== undefined) {
    const fn = BY_VALUE_COMPARE[expr.operator]!;
    const [lt, rt] =
      expr.compareByValue === "left" ? ["ULINT", "LINT"] : ["LINT", "ULINT"];
    return `strucpp::${fn}(static_cast<${lt}_t>(${left}), static_cast<${rt}_t>(${right}))`;
  }
  return undefined;
}

/** The operands of `expr`, cast to the type a product or division of mixed signs is computed in. */
export function divisionOperands(
  expr: BinaryExpression,
  left: string,
  right: string,
): [string, string] {
  if (expr.divideByValue !== undefined) {
    const [l, r] =
      expr.divideByValue === "left" ? ["ULINT", "LINT"] : ["LINT", "ULINT"];
    return [`static_cast<${l}_t>(${left})`, `static_cast<${r}_t>(${right})`];
  }
  const divides = expr.operator === "/" || expr.operator === "MOD";
  const type = expr.divideAs ?? (divides ? expr.narrowUnsignedAs : undefined);
  return type === undefined
    ? [left, right]
    : [`static_cast<${type}_t>(${left})`, `static_cast<${type}_t>(${right})`];
}

/** True when `expr` is an unparenthesised comparison. */
export function isComparisonExpr(expr: Expression): boolean {
  return expr.kind === "BinaryExpression" && isComparison(expr.operator);
}

/**
 * True when `expr` ends in a bit selection (`w.3`, `p^.3`, `s.w.C_BIT`),
 * whether or not the type checker typed it.
 */
export function isBitRead(expr: Expression): boolean {
  if (expr.kind !== "VariableExpression") return false;
  const chain = expr.accessChain;
  const last =
    chain !== undefined && chain.length > 0
      ? chain[chain.length - 1]!
      : expr.fieldAccess.length > 0
        ? {
            kind: "field" as const,
            name: expr.fieldAccess[expr.fieldAccess.length - 1]!,
          }
        : undefined;
  if (last?.kind !== "field") return false;
  return /^\d+$/.test(last.name) || expr.namedBitIndex === true;
}

/**
 * True when `expr` yields a BOOL: a comparison, a BOOL literal, a bit read,
 * NOT of a BOOL, AND/OR/XOR of two BOOLs, or anything `baseType` names BOOL.
 * Parentheses are looked through. Used where the C++ form must stay a `bool`.
 */
export function isBoolValued(
  expr: Expression,
  baseType: (e: Expression) => string | undefined,
): boolean {
  switch (expr.kind) {
    case "ParenthesizedExpression":
      return isBoolValued(expr.expression, baseType);
    case "LiteralExpression":
      if (expr.literalType === "BOOL") return true;
      break;
    case "UnaryExpression":
      if (expr.operator === "NOT") return isBoolValued(expr.operand, baseType);
      break;
    case "BinaryExpression":
      if (isComparison(expr.operator)) return true;
      if (isBoolLogic(expr, baseType)) return true;
      break;
    case "VariableExpression":
      if (isBitRead(expr)) return true;
      break;
  }
  return baseType(expr) === "BOOL";
}

/**
 * True for AND, OR or XOR of two BOOL operands. C++ promotes `bool & bool`
 * to an int, so its C++ form is cast back to `bool`.
 */
export function isBoolLogic(
  expr: Expression,
  baseType: (e: Expression) => string | undefined,
): boolean {
  const logic = (e: Expression): e is BinaryExpression =>
    e.kind === "BinaryExpression" &&
    (e.operator === "AND" ||
      e.operator === "AND_THEN" ||
      e.operator === "OR" ||
      e.operator === "OR_ELSE" ||
      e.operator === "XOR");
  if (!logic(expr)) return false;
  // Down the left operands in a loop: a chain nests as deep as it has terms
  let node: BinaryExpression = expr;
  while (isBoolValued(node.right, baseType)) {
    let left = node.left;
    while (left.kind === "ParenthesizedExpression") left = left.expression;
    if (!logic(left)) return isBoolValued(left, baseType);
    if (baseType(left) === "BOOL") return true;
    node = left;
  }
  return false;
}

/** True for an integer literal other than 0 and -1, such as the `7` of `x MOD 7`. */
export function isNonZeroIntegerLiteral(expr: Expression): boolean {
  return (
    expr.kind === "LiteralExpression" &&
    expr.literalType === "INT" &&
    typeof expr.value === "number" &&
    Number.isInteger(expr.value) &&
    expr.value !== 0 &&
    expr.value !== -1
  );
}

/**
 * STRING or WSTRING when `e` is a string literal (not one taken as a CHAR) or
 * is typed as a string, through `aliasBase` for an alias type.
 */
export function comparedStringKind(
  e: Expression,
  aliasBase: (name: string) => string,
): string | undefined {
  while (e.kind === "ParenthesizedExpression" && e.resolvedType === undefined) {
    e = e.expression;
  }
  const type = e.resolvedType;
  if (type?.typeKind === "elementary") {
    const m = /^(W?STRING)\b/i.exec(aliasBase((type as ElementaryType).name));
    if (m !== null) return m[1]!.toUpperCase();
    return undefined;
  }
  return e.kind === "LiteralExpression" &&
    (e.literalType === "STRING" || e.literalType === "WSTRING")
    ? e.literalType
    : undefined;
}

/**
 * A comparison of two STRING or two WSTRING values compares their text
 * through `strucpp::iec_str_cmp`, whatever form each operand takes (a
 * literal, a variable, a dereference, a call). Undefined for any other.
 */
export function stringComparisonCpp(
  left: Expression,
  right: Expression,
  leftCpp: string,
  rightCpp: string,
  cppOp: string,
  aliasBase: (name: string) => string,
): string | undefined {
  if (
    comparedStringKind(left, aliasBase) === undefined &&
    comparedStringKind(right, aliasBase) === undefined
  ) {
    return undefined;
  }
  return `strucpp::iec_str_cmp(${stringLiteralValue(left, leftCpp)}, ${stringLiteralValue(right, rightCpp)}) ${cppOp} 0`;
}

/**
 * A STRING or WSTRING literal operand sized to the literal (at least 254), so
 * an over-254 literal is not cut to the default length by an implicit
 * conversion (upstream 3e0743b3).
 */
export function stringLiteralValue(expr: Expression, cpp: string): string {
  let inner = expr;
  while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
  if (inner.kind !== "LiteralExpression") return cpp;
  const length = stringLiteralLength(inner);
  // It fits the default STRING / WSTRING: an implicit conversion keeps it whole
  if (length === undefined || length <= 254) return cpp;
  // Already sized: another cast would truncate it through the 254 default
  if (/^IECW?String<\d+>\(/.test(cpp)) return cpp;
  // The source length (quotes included) leaves CONCAT room past the literal
  const capacity = inner.rawValue.length;
  if (inner.literalType === "STRING") return `IECString<${capacity}>(${cpp})`;
  if (inner.literalType === "WSTRING") {
    return `IECWString<${capacity}>(${cpp})`;
  }
  return cpp;
}

/** Standard functions that return one of their inputs, and the first of those. */
const SELECTED_INPUTS: ReadonlyMap<string, number> = new Map([
  ["SEL", 1],
  ["MUX", 1],
  ["MAX", 0],
  ["MIN", 0],
  ["LIMIT", 0],
  ["MOVE", 0],
]);

/**
 * `cpp`, the call `expr` of a standard function, as a string value when it
 * selects one of several STRING (or WSTRING) literals: in C++ the result is a
 * pointer to characters, which the string functions do not take.
 */
export function selectedLiteralValue(
  expr: FunctionCallExpression,
  cpp: string,
): string {
  const first = SELECTED_INPUTS.get(expr.functionName.toUpperCase());
  if (first === undefined) return cpp;
  const inputs = expr.arguments.filter((a) => !isEnEnoArgument(a)).slice(first);
  const literals = inputs.map(({ value }) => {
    let inner = value;
    while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
    return inner.kind === "LiteralExpression" ? inner : undefined;
  });
  const type = literals[0]?.literalType;
  if (type !== "STRING" && type !== "WSTRING") return cpp;
  let capacity = 254;
  for (const literal of literals) {
    if (literal?.literalType !== type) return cpp;
    capacity = Math.max(capacity, literal.rawValue.length);
  }
  return `strucpp::${type === "STRING" ? "IECString" : "IECWString"}<${capacity}>(${cpp})`;
}

/**
 * The source characters of a STRING or WSTRING literal (quotes and NUL aside;
 * an escape counts as written, so it is an upper bound on the held length).
 */
export function stringLiteralLength(expr: Expression): number | undefined {
  let inner = expr;
  while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
  if (
    inner.kind !== "LiteralExpression" ||
    (inner.literalType !== "STRING" && inner.literalType !== "WSTRING")
  ) {
    return undefined;
  }
  const body = inner.rawValue.replace(/^["']|["']$/g, "");
  return stringBodyBeforeNul(body, inner.literalType === "WSTRING").body.length;
}

/**
 * Convert an IEC 61131-3 based numeric string to a C++ literal string.
 * Handles 16#FF → 0xFF, 8#77 → 077, 2#1010 → 0b1010, and plain decimals.
 * Strips IEC underscore separators.
 */
export function iecBaseToCppLiteral(raw: string): string {
  const upper = raw.toUpperCase().replace(/_/g, "");
  if (upper.startsWith("16#")) return "0x" + upper.slice(3);
  if (upper.startsWith("8#")) return "0" + upper.slice(2);
  if (upper.startsWith("2#")) return "0b" + upper.slice(2);
  return raw.replace(/_/g, "");
}

/** Largest value a C++ *decimal* literal can name without a suffix. */
const CPP_SIGNED_LITERAL_MAX = 9223372036854775807n;

/**
 * Lower an IEC 61131-3 integer literal to a C++ integer literal.
 *
 * Based literals (16#FF, 8#77, 2#1010) keep their notation. Plain decimals are
 * re-emitted from the *exact* value rather than from the parsed `number`, which
 * matters twice over:
 *
 *   - `number` rounds above 2^53, so a LINT/ULINT initializer such as
 *     `9007199254740993` would silently become ...992, and `ULINT` bounds would
 *     round past the type's range into a literal g++ rejects outright.
 *   - passing the raw digits straight through instead would make a leading zero
 *     an octal prefix in C++ (`0010` → 8, `008` → a compile error), so the
 *     digits are normalized rather than copied.
 *
 * A value above `CPP_SIGNED_LITERAL_MAX` gets a `ULL` suffix: a C++ decimal
 * literal is only ever given a *signed* type (C++17 [lex.icon]/3), so without
 * it `18446744073709551615` names no type at all.
 *
 * `value` is the pre-parsed fallback for a literal whose raw text is not a
 * plain integer (synthesized nodes, for one).
 */
export function formatIntegerLiteral(rawValue: string, value: number): string {
  const upper = rawValue.toUpperCase().replace(/_/g, "");
  if (
    upper.startsWith("16#") ||
    upper.startsWith("8#") ||
    upper.startsWith("2#")
  ) {
    return iecBaseToCppLiteral(rawValue);
  }
  const exact = exactIntegerLiteralValue(rawValue);
  if (exact === undefined) return String(value);
  // INT64_MIN has no C++ literal: `-9223372036854775808` negates an unsigned value.
  if (exact < -CPP_SIGNED_LITERAL_MAX)
    return `(-${CPP_SIGNED_LITERAL_MAX}LL - 1)`;
  return exact > CPP_SIGNED_LITERAL_MAX ? `${exact}ULL` : exact.toString();
}

/**
 * An untyped integer constant expression that leaves DINT anywhere
 * (`2147483647 + 1`): its exact value as a literal (to 64 bits), cut to the
 * declared width only where it is stored, as a literal past the type is; not
 * through a `**` stored in a REAL or LREAL. Undefined otherwise, and for
 * `-3000000000`, which stays as written.
 */
export function pastDintConstantCpp(
  expr: Expression,
  cache?: import("../literal-utils.js").UntypedIntegerCache,
): string | undefined {
  if (
    expr.kind === "UnaryExpression" &&
    expr.operand.kind === "LiteralExpression"
  ) {
    return undefined;
  }
  const c = untypedIntegerConstant(expr, true, cache);
  if (c === undefined || !c.pastDint) return undefined;
  const v =
    c.value > IEC_INTEGER_MAX || c.value < IEC_INTEGER_MIN
      ? BigInt.asIntN(64, c.value)
      : c.value;
  const text = formatIntegerLiteral(v.toString(), Number(v));
  return text.startsWith("-") ? `(${text})` : text;
}

/**
 * Format an array type string from element type and dimension bounds.
 *
 * - 1D → `Array1D<E, start, end>`
 * - 2D → `Array2D<E, s1, e1, s2, e2>`
 * - 3D → `Array3D<E, s1, e1, s2, e2, s3, e3>`
 * - 4+ → nested `Array1D<Array1D<..., s, e>, s, e>`
 */
export function formatArrayType(
  elemCpp: string,
  dimensions: Array<{ start: number; end: number }>,
): string {
  if (dimensions.length === 1) {
    const dim = dimensions[0]!;
    return `Array1D<${elemCpp}, ${dim.start}, ${dim.end}>`;
  }
  if (dimensions.length === 2) {
    const d1 = dimensions[0]!;
    const d2 = dimensions[1]!;
    return `Array2D<${elemCpp}, ${d1.start}, ${d1.end}, ${d2.start}, ${d2.end}>`;
  }
  if (dimensions.length === 3) {
    const d1 = dimensions[0]!;
    const d2 = dimensions[1]!;
    const d3 = dimensions[2]!;
    return `Array3D<${elemCpp}, ${d1.start}, ${d1.end}, ${d2.start}, ${d2.end}, ${d3.start}, ${d3.end}>`;
  }
  // 4+ dimensions: nested Array1D (outermost first)
  let result = elemCpp;
  for (let i = dimensions.length - 1; i >= 0; i--) {
    const dim = dimensions[i]!;
    result = `Array1D<${result}, ${dim.start}, ${dim.end}>`;
  }
  return result;
}

/**
 * Append an unchecked element access for one full set of array indices,
 * matching the container {@link formatArrayType} picked for that rank.
 *
 * `Array1D` subscripts with `operator[]`; `Array2D` / `Array3D` take all indices
 * at once through `operator()`; 4+ dimensions are nested `Array1D`, so they
 * subscript once per dimension. Getting this wrong doesn't just read the wrong
 * element — `arr[i][j]` on an `Array2D` has no matching operator and fails to
 * compile.
 *
 * Unchecked (rather than `.at()`) because these accessors are `constexpr`, which
 * is what lets `&arr[i]` be a constant expression — required for the debug
 * pointer table's PROGMEM placement on AVR.
 */
export function formatArrayElementAccess(
  base: string,
  indices: number[],
): string {
  if (indices.length === 2 || indices.length === 3) {
    return `${base}(${indices.join(", ")})`;
  }
  return base + indices.map((i) => `[${i}]`).join("");
}

/**
 * A C++ octal escape for one character code (at most 0o777): always exactly
 * three digits, so the character after it can never extend it. A `\x` escape
 * would: C++ hex escapes take every hex digit that follows (`'$41BC'`).
 */
function octalEscape(code: number): string {
  return "\\" + code.toString(8).padStart(3, "0");
}

/**
 * Translate IEC 61131-3 `$`-escape sequences in a string literal's body to C++
 * escape sequences, and escape what C++ needs escaped.
 *
 * Handles `$N`/`$n` (newline), `$L`/`$l` (line feed), `$R`/`$r` (CR), `$T`/`$t`
 * (tab), `$P`/`$p` (form feed), `$$` (literal `$`), `$'` (single quote), `$XX`
 * (hex byte; `$XXXX` in a WSTRING) and `''` (doubled single quote), then
 * escapes backslash and double-quote so the result is safe inside a C++ `"…"`
 * literal.
 *
 * Every control character (below 0x20, and 0x7F) is written as an octal
 * escape, never raw: C++ treats a raw CR or LF as a line break, so `\` + CR in
 * the source (emitted as `\\` + CR) would splice the line, and the backslash
 * left over would escape the next `"` and end the C++ string early. `$XX` is
 * written in octal too, since a hex escape would swallow hex digits after it.
 *
 * A STRING literal's characters above 0x7F become their Windows-1252 byte, in
 * octal: a STRING is stored one CP1252 byte per character. The analyzer refuses
 * a character CP1252 lacks, so the `?` written for one is never compiled.
 *
 * Shared by the expression emitter and the type generator: a STRING literal has
 * to lower identically whether it appears in a statement, a variable
 * initialiser, or a STRUCT element default. `wide` is set for WSTRING literals
 * (emitted as `u"…"`).
 */
export function translateIECString(inner: string, wide = false): string {
  let result = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === "$" && i + 1 < inner.length) {
      const next = inner[i + 1]!;
      switch (next.toUpperCase()) {
        case "N":
        case "L":
          result += "\\n";
          i++;
          break;
        case "R":
          result += "\\r";
          i++;
          break;
        case "T":
          result += "\\t";
          i++;
          break;
        case "P":
          result += "\\f";
          i++;
          break;
        case "$":
          result += "$";
          i++;
          break;
        case "'":
          result += "'";
          i++;
          break;
        default: {
          if (wide && next === '"') {
            // `$"` is the WSTRING double quote (in a STRING it is no escape)
            result += '\\"';
            i++;
            break;
          }
          // $XXXX (WSTRING) or $XX hex escape, written as a non-greedy escape
          const digits =
            wide && /^[0-9A-Fa-f]{4}$/.test(inner.substring(i + 1, i + 5))
              ? 4
              : /^[0-9A-Fa-f]{2}$/.test(inner.substring(i + 1, i + 3))
                ? 2
                : 0;
          if (digits > 0) {
            const code = parseInt(inner.substring(i + 1, i + 1 + digits), 16);
            if (code <= 0o777) {
              result += octalEscape(code);
            } else {
              // A code unit beyond octal range (WSTRING only). `\uXXXX` is
              // out: g++ rejects surrogates (`\uD800`) and the C0/C1 range.
              // A hex escape takes every hex digit after it, so end the
              // literal and restart it with the same `u` prefix: adjacent
              // literals concatenate, and the next character cannot run into
              // it. The space keeps `"u"` from reading as a literal suffix.
              result += "\\x" + code.toString(16).padStart(4, "0") + '" u"';
            }
            i += digits;
          } else {
            // Unknown $-escape, pass through
            result += "\\\\$";
          }
          break;
        }
      }
    } else if (ch === "'" && i + 1 < inner.length && inner[i + 1] === "'") {
      // ST doubled-quote → single quote
      result += "'";
      i++;
    } else if (ch === "\\") {
      result += "\\\\";
    } else if (ch === '"') {
      result += '\\"';
    } else if (ch === "?") {
      // Never two `?` in a row in the C++ source: `??/` is a trigraph for `\`
      // in -std=gnu++14 and below, and a backslash would eat the next quote.
      result += "\\?";
    } else if (ch < " " || ch === "\x7f") {
      // A raw control character, CR and LF above all: never into the C++ raw
      result += octalEscape(ch.charCodeAt(0));
    } else if (!wide && ch > "\x7f") {
      // A STRING holds Windows-1252 bytes, one per character.
      const codePoint = inner.codePointAt(i)!;
      const byte = cp1252Byte(codePoint);
      if (codePoint > 0xffff) i++;
      result += byte !== undefined ? octalEscape(byte) : "?";
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * A 32-bit TIME, DATE, TOD or DT value as C++: its raw count (ms for TIME and
 * TOD, seconds for DATE and DT) modulo 2^32, in the type's constructor.
 */
export function temporal32Cpp(
  type: "TIME_t" | "DATE_t" | "TOD_t" | "DT_t",
  raw: bigint,
): string {
  const wrapped = ((raw % 4294967296n) + 4294967296n) % 4294967296n;
  return `${type}(${wrapped}u)`;
}

/** A signed 64-bit constant; its minimum has no literal of its own in C++. */
function int64Cpp(value: bigint): string {
  return value === -9223372036854775808n
    ? "(-9223372036854775807LL - 1)"
    : `${value}LL`;
}

/** A unary `-` or `+` before `operand`, which may start with the same sign (`-LTIME#-5s`). */
export function signedCpp(sign: "-" | "+", operand: string): string {
  return operand.startsWith(sign) ? `${sign}(${operand})` : `${sign}${operand}`;
}

/**
 * The C++ of a date or time literal: the 32-bit TIME, DATE, TOD and DT in
 * their types (ms, s, ms, s), the long forms as int64 (ns; days for LDATE).
 * Undefined for any other literal type.
 */
export function temporalLiteralCpp(
  literalType: string,
  value: string,
): string | undefined {
  switch (literalType) {
    case "TIME":
      return temporal32Cpp("TIME_t", parseTimeLiteral(value).exact / 1000000n);
    case "LTIME":
      return int64Cpp(parseTimeLiteral(value).exact);
    case "DATE":
      return temporal32Cpp("DATE_t", parseDateLiteralToDays(value) * 86400n);
    case "LDATE":
      return int64Cpp(parseDateLiteralToDays(value));
    case "TIME_OF_DAY":
      return temporal32Cpp("TOD_t", parseTodLiteralToNs(value) / 1000000n);
    case "LTIME_OF_DAY":
      return int64Cpp(parseTodLiteralToNs(value));
    case "DATE_AND_TIME":
      return temporal32Cpp(
        "DT_t",
        floorDivBig(parseDtLiteralToNs(value), 1000000000n),
      );
    case "LDATE_AND_TIME":
      return int64Cpp(parseDtLiteralToNs(value));
    default:
      return undefined;
  }
}

/** `n / d` rounded toward negative infinity. */
export function floorDivBig(n: bigint, d: bigint): bigint {
  const q = n / d;
  return n % d !== 0n && n < 0n !== d < 0n ? q - 1n : q;
}

/** Nanoseconds in a day, as a C++ literal. */
export const NS_PER_DAY = "86400000000000LL";

/** The kind of a temporal type, and whether it is the long (64-bit) form. */
const TEMPORAL_KINDS: Record<string, [string, boolean]> = {
  TIME: ["duration", false],
  LTIME: ["duration", true],
  DATE: ["date", false],
  LDATE: ["date", true],
  TOD: ["tod", false],
  TIME_OF_DAY: ["tod", false],
  LTOD: ["tod", true],
  LTIME_OF_DAY: ["tod", true],
  DT: ["dt", false],
  DATE_AND_TIME: ["dt", false],
  LDT: ["dt", true],
  LDATE_AND_TIME: ["dt", true],
};

/** The long form a 32-bit temporal operand widens to, as a C++ conversion. */
const WIDEN: Record<string, string> = {
  duration: "TO_LTIME",
  date: "TO_LDATE",
  tod: "TO_LTOD",
  dt: "TO_LDT",
};

/**
 * A binary operation on temporal operands (Table 35). `l` and `r`
 * are the operands' canonical types; undefined when it is no such operation.
 * - Both 32-bit: TIME +/- TIME and TIME * or / a number stay C++ operators;
 *   any other + or - (TOD, DT or DATE with TIME, or a difference) calls
 *   `iec_temporal_add` / `iec_temporal_sub`.
 * - A 32-bit operand beside a long one widens to its long form; then a date
 *   (days) with a duration or a date goes by days, the rest in nanoseconds.
 */
export function temporalArithmeticCpp(
  operator: string,
  l: string | undefined,
  r: string | undefined,
  left: string,
  right: string,
): string | undefined {
  const lk = l === undefined ? undefined : TEMPORAL_KINDS[l];
  const rk = r === undefined ? undefined : TEMPORAL_KINDS[r];
  const comparison = ["=", "<>", "<", ">", "<=", ">="].includes(operator);
  if (lk === undefined || rk === undefined) return undefined;
  if (operator !== "+" && operator !== "-" && !comparison) return undefined;
  if (!lk[1] && !rk[1]) {
    if (comparison || (lk[0] === "duration" && rk[0] === "duration")) {
      return undefined;
    }
    return operator === "+"
      ? `iec_temporal_add(${left}, ${right})`
      : `iec_temporal_sub(${left}, ${right})`;
  }
  // One side long: widen the other.
  const wl = lk[1] ? left : `${WIDEN[lk[0]]!}(${left})`;
  const wr = rk[1] ? right : `${WIDEN[rk[0]]!}(${right})`;
  if (comparison) {
    return lk[1] === rk[1]
      ? undefined
      : `${wl} ${operator === "=" ? "==" : operator === "<>" ? "!=" : operator} ${wr}`;
  }
  if (operator !== "+" && operator !== "-") return undefined;
  const raw = (code: string): string =>
    `static_cast<int64_t>(iec_unwrap(${code}))`;
  if (operator === "-" && lk[0] === "date" && rk[0] === "date") {
    return `IEC_LTIME(iec_mul<LTIME_t>(iec_sub<LTIME_t>(${raw(wl)}, ${raw(wr)}), ${NS_PER_DAY}))`;
  }
  if (lk[0] === "date" && rk[0] === "duration") {
    const signed = operator === "-" ? `iec_neg<LTIME_t>(${raw(wr)})` : raw(wr);
    return `IEC_LDATE(${raw(wl)} + iec_floor_div(${signed}, ${NS_PER_DAY}))`;
  }
  if (operator === "+" && lk[0] === "duration" && rk[0] === "date") {
    return `IEC_LDATE(iec_floor_div(${raw(wl)}, ${NS_PER_DAY}) + ${raw(wr)})`;
  }
  return longTemporalCpp(operator, wl, wr);
}

/** `+`, `-` or `*` of a long date or time (int64), wrapping instead of overflowing, operands in order. */
export function longTemporalCpp(
  operator: "+" | "-" | "*",
  left: string,
  right: string,
): string {
  const fn = { "+": "iec_add", "-": "iec_sub", "*": "iec_mul" }[operator];
  return `IEC_LTIME(strucpp::${fn}<LTIME_t>({${left}, ${right}}))`;
}

/** The temporal type a literal names (`D#...`, `T#...`, `LTIME#...`), canonical; else undefined. */
export function literalTemporalType(expr: Expression): string | undefined {
  if (expr.kind === "ParenthesizedExpression") {
    return literalTemporalType(expr.expression);
  }
  if (expr.kind === "UnaryExpression" && expr.operator === "-") {
    return literalTemporalType(expr.operand);
  }
  if (expr.kind !== "LiteralExpression") return undefined;
  const t = expr.literalType;
  return t === "DATE" ||
    t === "LDATE" ||
    t === "TIME" ||
    t === "LTIME" ||
    t === "TIME_OF_DAY" ||
    t === "LTIME_OF_DAY" ||
    t === "DATE_AND_TIME" ||
    t === "LDATE_AND_TIME"
    ? t
    : undefined;
}

/** The number and bit string types a folded constant is cast to. */
const FOLDED_CAST_TYPES: ReadonlySet<string> = new Set([
  "BOOL",
  "REAL",
  "LREAL",
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
  "SINT",
  "INT",
  "DINT",
  "LINT",
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
]);

/**
 * `(inner)`, or for a typed global constant folded into a STRUCT default a
 * cast to its declared type, so it computes in that width as a typed literal does.
 */
export function parenthesizedCpp(
  expr: ParenthesizedExpression,
  inner: string,
): string {
  const t = expr.resolvedType;
  if (expr.foldedConstant === true && t?.typeKind === "elementary") {
    const name = (t as ElementaryType).name.toUpperCase();
    if (FOLDED_CAST_TYPES.has(name))
      return `static_cast<IEC_${name}>(${inner})`;
  }
  return `(${inner})`;
}

/** The runtime helper that computes +, - or * so that it wraps instead of overflowing. */
export const WRAPPING_ARITHMETIC: Readonly<Record<string, string>> = {
  "+": "iec_add",
  "-": "iec_sub",
  "*": "iec_mul",
};

/**
 * The integer type +, -, * and unary minus are computed in, by the operand
 * type: DINT and LINT in their own width, the narrow types in DINT (they are
 * cut only where the result is stored). Unsigned 32/64-bit types need none.
 */
export const WRAPPING_COMPUTE_TYPE: Readonly<Record<string, string>> = {
  SINT: "DINT",
  INT: "DINT",
  USINT: "DINT",
  UINT: "DINT",
  BYTE: "DINT",
  WORD: "DINT",
  DINT: "DINT",
  LINT: "LINT",
};

/** The end of the string or character literal of `cpp` that starts at `at`. */
function cppLiteralEnd(cpp: string, at: number): number {
  let i = at + 1;
  while (i < cpp.length && cpp[i] !== cpp[at]) i += cpp[i] === "\\" ? 2 : 1;
  return i;
}

/** The place after the lambda body that starts at or after `at` in `cpp`. */
function cppLambdaEnd(cpp: string, at: number): number {
  let depth = 0;
  for (let i = at; i < cpp.length; i++) {
    const c = cpp[i]!;
    if (c === '"' || c === "'") i = cppLiteralEnd(cpp, i);
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
  }
  return cpp.length;
}

/**
 * `cpp`, a value at namespace scope, where a lambda can have no
 * capture-default: each outermost `[&]` as `[]`; one inside a lambda's body
 * captures that lambda's own names and stays.
 */
export function namespaceScopeValue(cpp: string): string {
  if (!cpp.includes("[&]")) return cpp;
  let out = "";
  for (let i = 0; i < cpp.length; ) {
    const c = cpp[i]!;
    const lambda = cpp.startsWith("[&]", i) || cpp.startsWith("[](", i);
    const end = lambda
      ? cppLambdaEnd(cpp, i)
      : (c === '"' || c === "'" ? cppLiteralEnd(cpp, i) : i) + 1;
    out += lambda
      ? `[]${cpp.slice(cpp.indexOf("]", i) + 1, end)}`
      : cpp.slice(i, end);
    i = end;
  }
  return out;
}
