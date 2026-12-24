// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Exact handling of IEC 61131-3 integer literals.
 *
 * LINT and ULINT span the full 64 bits, which a JS `number` cannot represent:
 * `9007199254740993` parses as ...992, and `18446744073709551615` rounds past
 * the type's own maximum. Anything that has to agree with the source digits —
 * codegen's lowering, the analyzer's range check — works from the `bigint` here
 * rather than from the parsed `number` on the AST node.
 *
 * Lives at the root rather than under `backend/` or `semantic/` because both
 * layers need it and neither should depend on the other for it.
 */

import type { BinaryExpression, Expression } from "./frontend/ast.js";

import { cp1252Byte } from "./byte-utils.js";

/** Widest value any IEC 61131-3 integer type (ULINT) can hold. */
export const IEC_INTEGER_MAX = 18446744073709551615n;

/** Narrowest value any IEC 61131-3 integer type (LINT) can hold. */
export const IEC_INTEGER_MIN = -9223372036854775808n;

/**
 * Exact value of an IEC integer literal, or undefined when `raw` is not one.
 *
 * Accepts the based forms (16#FF, 8#77, 2#1010), a plain decimal, an optional
 * sign, and IEC underscore separators. A typed prefix (`INT#5`) must be
 * stripped by the caller — only the value part is parsed here.
 */
export function exactIntegerLiteralValue(raw: string): bigint | undefined {
  const upper = raw.trim().toUpperCase().replace(/_/g, "");
  const sign = upper.startsWith("-") ? -1n : 1n;
  const digits = /^[+-]/.test(upper) ? upper.slice(1) : upper;
  let normalized: string;
  if (/^16#[0-9A-F]+$/.test(digits)) normalized = "0x" + digits.slice(3);
  else if (/^8#[0-7]+$/.test(digits)) normalized = "0o" + digits.slice(2);
  else if (/^2#[01]+$/.test(digits)) normalized = "0b" + digits.slice(2);
  else if (/^[0-9]+$/.test(digits)) normalized = digits;
  else return undefined;
  try {
    return sign * BigInt(normalized);
  } catch {
    return undefined;
  }
}

/** Bit width of each IEC 61131-3 integer type, keyed by upper-case name. */
const INTEGER_TYPE_BITS: Readonly<Record<string, number>> = {
  SINT: 8,
  INT: 16,
  DINT: 32,
  LINT: 64,
  USINT: 8,
  UINT: 16,
  UDINT: 32,
  ULINT: 64,
};

const BIT_STRING_BITS: Readonly<Record<string, number>> = {
  BYTE: 8,
  WORD: 16,
  DWORD: 32,
  LWORD: 64,
};

/**
 * Inclusive value range of an IEC integer type (`SINT` → [-128, 127]), or
 * undefined when `typeName` is not one.
 */
export function integerTypeRange(
  typeName: string,
): { min: bigint; max: bigint } | undefined {
  const name = typeName.toUpperCase();
  const bits = INTEGER_TYPE_BITS[name];
  if (bits === undefined) return undefined;
  if (name.startsWith("U")) return { min: 0n, max: (1n << BigInt(bits)) - 1n };
  const half = 1n << BigInt(bits - 1);
  return { min: -half, max: half - 1n };
}

/** The integer type of a bit string's range; any other name as it is. */
const BIT_STRING_AS_INTEGER: Readonly<Partial<Record<string, string>>> = {
  BYTE: "USINT",
  WORD: "UINT",
  DWORD: "UDINT",
  LWORD: "ULINT",
};

/** Whether every value of elementary type `from` is one of the integer or bit string type `to` (canonical names). */
export function everyValueFits(from: string, to: string): boolean {
  if (from === "BOOL") return true;
  const range = (name: string): { min: bigint; max: bigint } | undefined =>
    integerTypeRange(BIT_STRING_AS_INTEGER[name] ?? name);
  const source = range(from);
  const target = range(to);
  return (
    source !== undefined &&
    target !== undefined &&
    source.min >= target.min &&
    source.max <= target.max
  );
}

/**
 * The characters of a typed character literal (`CHAR#'A'`, `WCHAR#"$20AC"`),
 * after its `$` escapes: Windows-1252 bytes for CHAR (-1 for a character that
 * encoding lacks), UTF-16 code units for WCHAR.
 */
export function charLiteralUnits(raw: string): {
  wide: boolean;
  units: number[];
} {
  const wide = /^W/i.test(raw);
  const payload = raw.slice(raw.indexOf("#") + 1);
  // A code: CHAR#16#41, WCHAR#8364 (-1 when it is past the type's range)
  if (!payload.startsWith("'") && !payload.startsWith('"')) {
    const code = exactIntegerLiteralValue(payload);
    const max = wide ? 0xffffn : 0xffn;
    return {
      wide,
      units: [code !== undefined && code <= max ? Number(code) : -1],
    };
  }
  const quote = payload[0]!;
  const inner = payload.slice(1, payload.lastIndexOf(quote));
  const units: number[] = [];
  const escapes: Record<string, number> = {
    N: 10,
    L: 10,
    R: 13,
    T: 9,
    P: 12,
    $: 36,
    "'": 39,
    '"': 34,
  };
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === "$" && i + 1 < inner.length) {
      const hexLen = wide ? 4 : 2;
      const hex = inner.substring(i + 1, i + 1 + hexLen);
      if (new RegExp(`^[0-9A-Fa-f]{${hexLen}}$`).test(hex)) {
        units.push(parseInt(hex, 16));
        i += hexLen;
        continue;
      }
      const code = escapes[inner[i + 1]!.toUpperCase()];
      if (code !== undefined) {
        units.push(code);
        i++;
        continue;
      }
    }
    if (ch === quote && inner[i + 1] === quote) {
      units.push(quote.charCodeAt(0));
      i++;
      continue;
    }
    if (wide) {
      units.push(ch.charCodeAt(0));
    } else {
      const cp = inner.codePointAt(i)!;
      if (cp > 0xffff) i++;
      units.push(cp1252Byte(cp) ?? -1);
    }
  }
  return { wide, units };
}

/**
 * A STRING / WSTRING literal body (between the quotes, escapes still written)
 * cut before its first NUL (`$00`, `$0000` in a WSTRING): a stored string ends
 * there. `dropped` is set when characters follow the NUL.
 */
export function stringBodyBeforeNul(
  inner: string,
  wide = false,
): { body: string; dropped: boolean } {
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === "\0") {
      return { body: inner.slice(0, i), dropped: i + 1 < inner.length };
    }
    if (ch !== "$" || i + 1 >= inner.length) continue;
    // Same escape rule as translateIECString: $XXXX (WSTRING), then $XX
    const digits =
      wide && /^[0-9A-Fa-f]{4}$/.test(inner.substring(i + 1, i + 5))
        ? 4
        : /^[0-9A-Fa-f]{2}$/.test(inner.substring(i + 1, i + 3))
          ? 2
          : 0;
    if (digits === 0) {
      i++;
      continue;
    }
    if (parseInt(inner.substring(i + 1, i + 1 + digits), 16) === 0) {
      return {
        body: inner.slice(0, i),
        dropped: i + 1 + digits < inner.length,
      };
    }
    i += digits;
  }
  return { body: inner, dropped: false };
}

/** An integer constant written as a literal (typed, signed or in parentheses): its exact value. */
export function exactIntegerValue(expr: Expression): bigint | undefined {
  if (expr.kind === "ParenthesizedExpression") {
    return exactIntegerValue(expr.expression);
  }
  if (expr.kind === "UnaryExpression" && expr.operator === "-") {
    const inner = exactIntegerValue(expr.operand);
    return inner === undefined ? undefined : -inner;
  }
  if (expr.kind !== "LiteralExpression" || expr.literalType !== "INT") {
    return undefined;
  }
  const typed =
    expr.rawValue.includes("#") && !/^(16|8|2)#/.test(expr.rawValue);
  const raw = typed
    ? expr.rawValue.slice(expr.rawValue.indexOf("#") + 1)
    : expr.rawValue;
  const value = exactIntegerLiteralValue(raw);
  if (!typed || value === undefined || !/^(16|8|2)#/.test(raw)) return value;
  // A based literal of a signed type is its bit pattern: SINT#16#FF is -1
  const type = expr.rawValue.slice(0, expr.rawValue.indexOf("#")).toUpperCase();
  const range = integerTypeRange(type);
  const bits = INTEGER_TYPE_BITS[type];
  if (range === undefined || bits === undefined || range.min >= 0n)
    return value;
  return value > range.max ? value - (1n << BigInt(bits)) : value;
}

/**
 * How a CASE label or range bound of the exact `value` compares with a selector
 * of `type`: a value of the type, the bit pattern of one (`16#FFFFFFFF` and a
 * DINT, or any constant of its width with `sameWidth`), or neither.
 */
export function labelInSelectorType(
  label: Expression,
  value: bigint,
  type: string,
  sameWidth: boolean,
): "value" | "pattern" | "outside" | undefined {
  const bits = INTEGER_TYPE_BITS[type] ?? BIT_STRING_BITS[type];
  if (bits === undefined) return undefined;
  const range = integerTypeRange(type) ?? {
    min: 0n,
    max: (1n << BigInt(bits)) - 1n,
  };
  if (value >= range.min && value <= range.max) return "value";
  let inner = label;
  while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
  // `-UINT#5` converts to the selector's type
  if (
    inner.kind === "UnaryExpression" &&
    inner.operand.kind === "LiteralExpression" &&
    (inner.operand.typePrefix ?? "") !== ""
  ) {
    return "pattern";
  }
  // C++ and TwinCAT compare narrower types in 32 bits, by value
  if (
    bits < 32 ||
    value >= 1n << BigInt(bits) ||
    value < -(1n << BigInt(bits - 1))
  ) {
    return "outside";
  }
  const based =
    inner.kind === "LiteralExpression" &&
    /^([A-Z_]+#)?(2|8|16)#/i.test(inner.rawValue);
  return based || sameWidth || BIT_STRING_BITS[type] !== undefined
    ? "pattern"
    : "outside";
}

/**
 * The exact value of an untyped integer constant expression (untyped literals,
 * a call the type checker gave a `constantValue`,
 * parentheses, unary +/- and + - * / MOD, ** by a non-negative exponent), and
 * whether it or any part of it lies outside DINT. Undefined for anything else,
 * a division by 0, or a value outside 64 bits that a power gives. With `realPowersExcluded`, a
 * `**` the type checker marked as a real power (stored in a REAL or LREAL)
 * is not one.
 */
const MAX_POWER_BITS = 256;
export type UntypedIntegerValue = {
  value: bigint;
  pastDint: boolean;
  /** A power in it lies outside 64 bits. */
  widePower?: boolean;
};
type UntypedIntegerMap = WeakMap<Expression, UntypedIntegerValue | null>;
/** Per-compilation caches, one for each `realPowersExcluded` mode. */
export interface UntypedIntegerCache {
  plain: UntypedIntegerMap;
  excluded: UntypedIntegerMap;
}

export function untypedIntegerConstant(
  expr: Expression,
  realPowersExcluded = false,
  cache?: UntypedIntegerCache,
): UntypedIntegerValue | undefined {
  type Res = UntypedIntegerValue | undefined;
  const map =
    cache === undefined
      ? undefined
      : realPowersExcluded
        ? cache.excluded
        : cache.plain;
  const outside = (v: bigint): boolean => v > 2147483647n || v < -2147483648n;
  const outside64 = (v: bigint): boolean =>
    v > IEC_INTEGER_MAX || v < IEC_INTEGER_MIN;
  const literal = (e: Expression): Res => {
    if (e.kind !== "LiteralExpression") return undefined;
    if (e.literalType !== "INT" || (e.typePrefix ?? "") !== "") {
      return undefined;
    }
    const value = exactIntegerLiteralValue(e.rawValue);
    return value === undefined
      ? undefined
      : { value, pastDint: outside(value) };
  };
  interface Frame {
    e: Expression;
    phase: number;
    l?: Res;
    r?: Res;
  }
  const stack: Frame[] = [{ e: expr, phase: 0 }];
  let result: Res;
  let have = false;
  const pop = (v: Res): void => {
    const node = stack[stack.length - 1]?.e;
    if (map !== undefined && node !== undefined) {
      map.set(node, v ?? null);
    }
    stack.pop();
    result = v;
    have = true;
  };
  while (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    const e = top.e;
    if (top.phase === 0 && map?.has(e) === true) {
      pop(map.get(e) ?? undefined);
      continue;
    }
    if (top.phase === 0) {
      if (e.kind === "LiteralExpression") {
        pop(literal(e));
      } else if (
        e.kind === "FunctionCallExpression" &&
        e.constantValue !== undefined
      ) {
        pop({ value: BigInt(e.constantValue), pastDint: true });
      } else if (e.kind === "ParenthesizedExpression") {
        if (e.foldedConstant === true) {
          // A named constant of a declared type
          pop(undefined);
          continue;
        }
        top.phase = 3;
        stack.push({ e: e.expression, phase: 0 });
      } else if (e.kind === "UnaryExpression") {
        if (e.operator !== "-" && e.operator !== "+") {
          pop(undefined);
        } else {
          top.phase = 3;
          stack.push({ e: e.operand, phase: 0 });
        }
      } else if (e.kind === "BinaryExpression") {
        if (realPowersExcluded && e.operator === "**" && e.realPower === true) {
          pop(undefined);
        } else {
          top.phase = 1;
          stack.push({ e: e.left, phase: 0 });
        }
      } else {
        pop(undefined);
      }
      continue;
    }
    if (top.phase === 1) {
      top.l = have ? result : undefined;
      have = false;
      top.phase = 2;
      stack.push({ e: (e as BinaryExpression).right, phase: 0 });
      continue;
    }
    if (top.phase === 2) {
      const r = have ? result : undefined;
      have = false;
      const l = top.l;
      if (e.kind !== "BinaryExpression" || l === undefined || r === undefined) {
        pop(undefined);
        continue;
      }
      let value: bigint;
      let widePower = l.widePower === true || r.widePower === true;
      switch (e.operator) {
        case "+":
          value = l.value + r.value;
          break;
        case "-":
          value = l.value - r.value;
          break;
        case "*":
          value = l.value * r.value;
          break;
        case "/":
          if (r.value === 0n) {
            pop(undefined);
            continue;
          }
          value = l.value / r.value;
          break;
        case "MOD":
          if (r.value === 0n) {
            pop(undefined);
            continue;
          }
          value = l.value % r.value;
          break;
        case "**": {
          if (r.value < 0n) {
            pop(undefined);
            continue;
          }
          if (l.value >= -1n && l.value <= 1n) {
            value = r.value % 2n === 0n ? l.value * l.value : l.value;
            if (r.value === 0n) value = 1n;
          } else if (r.value > BigInt(MAX_POWER_BITS)) {
            pop(undefined);
            continue;
          } else {
            value = l.value ** r.value;
          }
          if (BigInt.asIntN(MAX_POWER_BITS, value) !== value) {
            pop(undefined);
            continue;
          }
          widePower ||= outside64(value);
          break;
        }
        default:
          pop(undefined);
          continue;
      }
      pop({
        value,
        pastDint: l.pastDint || r.pastDint || outside(value),
        ...(widePower ? { widePower } : {}),
      });
      continue;
    }
    // phase 3: parenthesized or unary operand ready
    const inner = have ? result : undefined;
    have = false;
    if (e.kind === "ParenthesizedExpression") {
      pop(inner);
    } else if (e.kind === "UnaryExpression" && inner !== undefined) {
      const value = e.operator === "-" ? -inner.value : inner.value;
      pop({ ...inner, value, pastDint: inner.pastDint || outside(value) });
    } else {
      pop(undefined);
    }
  }
  return result?.widePower === true && outside64(result.value)
    ? undefined
    : result;
}

/** The `$` escapes of Ed. 3 Table 6 that name one character. */
const STRING_ESCAPES: Readonly<Record<string, string>> = {
  $: "$",
  "'": "'",
  '"': '"',
  L: "\n",
  N: "\n",
  P: "\f",
  R: "\r",
  T: "\t",
};

/**
 * The text of a quoted string literal (`'it$'s'`, `"a$Nb"`) with its `$`
 * escapes (Ed. 3 Table 6) and doubled quotes decoded: `$hh` in single quotes,
 * `$hhhh` in double quotes. An escape that is none of these stays as written.
 */
export function decodeStringLiteral(image: string): string {
  const quote = image[0] ?? "";
  if ((quote !== "'" && quote !== '"') || image.length < 2) return image;
  const inner = image.slice(1, -1);
  const hexLen = quote === '"' ? 4 : 2;
  let out = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === "$" && i + 1 < inner.length) {
      const hex = inner.substring(i + 1, i + 1 + hexLen);
      if (hex.length === hexLen && /^[0-9A-Fa-f]+$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16));
        i += hexLen;
        continue;
      }
      const named = STRING_ESCAPES[inner[i + 1]!.toUpperCase()];
      if (named !== undefined) {
        out += named;
        i++;
        continue;
      }
    }
    if (ch === quote && inner[i + 1] === quote) {
      out += quote;
      i++;
      continue;
    }
    out += ch;
  }
  return out;
}

/** `value` as a number that is written as `value` is; undefined where its double is another. */
export function exactNumber(value: bigint): number | undefined {
  const number = Number(value);
  return String(number) === value.toString() ? number : undefined;
}

const TIME_UNIT_NS: Record<string, bigint> = {
  d: 86_400_000_000_000n,
  h: 3_600_000_000_000n,
  m: 60_000_000_000n,
  s: 1_000_000_000n,
  ms: 1_000_000n,
  us: 1_000n,
  ns: 1n,
};

/**
 * The exact nanosecond count of a TIME or LTIME literal (`T#1d2h`, `LTIME#-1_500ms`,
 * `LT#1.5s`): prefix and underscores dropped, each number times its unit, a
 * fraction truncated to whole nanoseconds.
 */
export function exactTimeLiteralNanoseconds(literal: string): bigint {
  let value = literal.replace(/^(?:LTIME|LT|TIME|T)#/i, "").replace(/_/g, "");
  const negative = value.startsWith("-");
  value = value.replace(/^[+-]/, "");
  let total = 0n;
  for (const m of value.matchAll(/(\d+)(?:\.(\d+))?(ms|us|ns|d|h|m|s)/gi)) {
    const unit = TIME_UNIT_NS[m[3]!.toLowerCase()]!;
    total += BigInt(m[1]!) * unit;
    if (m[2] !== undefined) {
      total += (BigInt(m[2]) * unit) / 10n ** BigInt(m[2].length);
    }
  }
  return negative ? -total : total;
}

/** The order of two texts by their UTF-16 codes, the same on every machine and locale. */
export function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
