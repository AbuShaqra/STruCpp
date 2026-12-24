// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The constants a library TYPE's default names, replaced by their values, so
 * the default means the same in a program that does not see the library's
 * globals: `KA[1]`, `KS.a`, `LA.K * 2`.
 */
import type {
  AccessStep,
  ArrayLiteralExpression,
  Expression,
  LiteralExpression,
  TypeReference,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import {
  charLiteralUnits,
  exactIntegerValue,
  integerTypeRange,
  untypedIntegerConstant,
} from "../literal-utils.js";
import { canonicalElementaryName } from "../semantic/type-utils.js";
import { stringLiteralLength } from "../backend/codegen-utils.js";
import { StdFunctionRegistry } from "../semantic/std-function-registry.js";
import {
  typeUntypedNot,
  untypedNotTarget,
  untypedNotValue,
} from "../semantic/untyped-not.js";

/** How the caller finds the library's declarations. */
export interface ConstantLookup {
  /** The global a name declares; `LA.K` has lost its namespace before. */
  global: (name: string) => VarDeclaration | undefined;
  member: (type: TypeReference, name: string) => VarDeclaration | undefined;
  /** The dimensions of ARRAY `type`, through aliases, and its element type. */
  array: (
    type: TypeReference,
  ) => { bounds: Array<[bigint, bigint]>; element: TypeReference } | undefined;
  /** Whether TYPE `name`, or one it is an alias of, declares a default. */
  hasDefault: (name: string) => boolean;
  /** The elementary type `name` ends at through aliases and subranges, upper case. */
  elementary: (name: string) => string;
  withoutNamespace: (value: Expression) => Expression;
  /** The value of an ARRAY index, where the caller reads it itself. */
  index?: (index: Expression) => bigint | undefined;
  /** What a variable of enumeration `name` starts with, as `E.Member`; undefined for another type. */
  enumDefault: (name: string, at: Expression) => Expression | undefined;
  /** The default TYPE `name` of the sources declares, or the nearest one it is an alias of. */
  typeDefault: (name: string) => Expression | undefined;
  /** The length of a STRING or WSTRING `type`, through aliases. */
  stringLength: (type: TypeReference) => number | undefined;
  /**
   * The number of `member` in enumeration `type`, and the enumeration's base;
   * without a `type`, of the one enumeration whose value the bare name is.
   */
  enumMember: (
    type: string | undefined,
    member: string,
  ) => { value: bigint; base: string } | undefined;
}

const FUNCTIONS = new StdFunctionRegistry();
const REALS: ReadonlySet<string> = new Set(["REAL", "LREAL"]);
const NUMBERS: ReadonlySet<string> = new Set([
  ...REALS,
  ...["SINT", "INT", "DINT", "LINT", "USINT", "UINT", "UDINT", "ULINT"],
  ...["BYTE", "WORD", "DWORD", "LWORD"],
]);

/** The integer type with the values of each bit string. */
const UNSIGNED_OF_BITS: Readonly<Record<string, string>> = {
  BYTE: "USINT",
  WORD: "UINT",
  DWORD: "UDINT",
  LWORD: "ULINT",
};

/** The literals other elementary types start with. */
const DEFAULTS: Readonly<
  Record<string, Pick<LiteralExpression, "literalType" | "value" | "rawValue">>
> = {
  BOOL: { literalType: "BOOL", value: false, rawValue: "FALSE" },
  STRING: { literalType: "STRING", value: "", rawValue: "''" },
  WSTRING: { literalType: "WSTRING", value: "", rawValue: '""' },
  TIME: { literalType: "TIME", value: "T#0ms", rawValue: "T#0ms" },
  LTIME: { literalType: "LTIME", value: "LTIME#0ns", rawValue: "LTIME#0ns" },
};

/** Standard functions whose result is one of their arguments, or its size. */
const SELECTING: ReadonlySet<string> = new Set([
  ...["SEL", "MUX", "MAX", "MIN", "LIMIT", "MOVE", "ABS"],
]);

/** The value of an index of integer literals, typed or not; undefined for another. */
function integerOf(e: Expression): bigint | undefined {
  if (e.kind === "ParenthesizedExpression") return integerOf(e.expression);
  if (e.kind !== "BinaryExpression") return exactIntegerValue(e);
  const left = integerOf(e.left);
  const right = integerOf(e.right);
  if (left === undefined || right === undefined) return undefined;
  switch (e.operator) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "/":
      return right === 0n ? undefined : left / right;
    case "MOD":
      return right === 0n ? undefined : left % right;
    default:
      return undefined;
  }
}

/** STRING or WSTRING literal `e` cut to `length` characters; undefined where one is unknown. */
function cutLiteral(
  e: LiteralExpression,
  length: number,
): LiteralExpression | undefined {
  const quote = e.rawValue[e.rawValue.length - 1] ?? "'";
  const quoted = e.rawValue.slice(e.rawValue.indexOf(quote));
  const { wide, units } = charLiteralUnits(`${e.literalType}#${quoted}`);
  const end = units.indexOf(0);
  const held = end < 0 ? units : units.slice(0, end);
  if (held.includes(-1)) return undefined;
  if (held.length <= length) return e;
  const value = held
    .slice(0, length)
    .map((unit) => {
      const ch = String.fromCharCode(unit);
      return /[ -~]/.test(ch) && !/[$'"]/.test(ch)
        ? ch
        : `$${unit
            .toString(16)
            .toUpperCase()
            .padStart(wide ? 4 : 2, "0")}`;
    })
    .join("");
  return { ...e, value, rawValue: `${quote}${value}${quote}` };
}

/** The number of a constant expression of literals; undefined for any other. */
function realOf(e: Expression): number | undefined {
  if (e.kind === "ParenthesizedExpression") return realOf(e.expression);
  if (e.kind === "UnaryExpression") {
    const n = realOf(e.operand);
    if (n === undefined || e.operator === "NOT") return undefined;
    return e.operator === "-" ? -n : n;
  }
  if (e.kind === "LiteralExpression") {
    if (e.literalType === "INT") {
      const n = exactIntegerValue(e);
      return n === undefined ? undefined : Number(n);
    }
    const n = e.literalType === "REAL" ? Number(e.value) : NaN;
    if (!Number.isFinite(n)) return undefined;
    return e.typePrefix?.toUpperCase() === "REAL" ? Math.fround(n) : n;
  }
  if (e.kind !== "BinaryExpression") return undefined;
  const whole = integerOf(e);
  if (whole !== undefined) return Number(whole);
  const left = realOf(e.left);
  const right = realOf(e.right);
  if (left === undefined || right === undefined) return undefined;
  switch (e.operator) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "/":
      return right === 0 ? undefined : left / right;
    default:
      return undefined;
  }
}

/** The long form of each 32-bit time type. */
const LONG_FORM: Readonly<Record<string, string>> = {
  TIME: "LTIME",
  DATE: "LDATE",
  TOD: "LTOD",
  DT: "LDT",
};

/** The time type of a constant expression, as its literals and folded constants show it. */
function temporalOf(e: Expression): string | undefined {
  if (e.resolvedType?.typeKind === "elementary" && "name" in e.resolvedType) {
    return canonicalElementaryName(String(e.resolvedType.name).toUpperCase());
  }
  switch (e.kind) {
    case "LiteralExpression":
      return canonicalElementaryName(e.literalType);
    case "ParenthesizedExpression":
      return temporalOf(e.expression);
    case "UnaryExpression":
      return temporalOf(e.operand);
    case "BinaryExpression": {
      const sides = [temporalOf(e.left), temporalOf(e.right)];
      // A date less a date is a duration
      if (e.operator === "-" && sides[0] === sides[1] && sides[0] !== "TIME") {
        return undefined;
      }
      return (
        sides.find((t) => t === "LTIME") ??
        sides.find((t) => t !== undefined && LONG_FORM[t] !== undefined)
      );
    }
    default:
      return undefined;
  }
}

/**
 * Constant expression `value` as a constant of elementary type `base` holds it:
 * a REAL in an integer truncated and saturated, an integer past the range
 * wrapped, a string cut to `length`, a TIME in an LTIME converted; as it is
 * where it fits. Undefined where a string cannot be cut.
 */
export function heldConstant(
  value: Expression,
  base: string,
  length?: number,
): Expression | undefined {
  if (value.kind === "LiteralExpression") {
    if (
      length !== undefined &&
      (value.literalType === "STRING" || value.literalType === "WSTRING")
    ) {
      return (stringLiteralLength(value) ?? 0) > length
        ? cutLiteral(value, length)
        : value;
    }
  } else if (value.kind === "ParenthesizedExpression" && length !== undefined) {
    const expression = heldConstant(value.expression, base, length);
    return expression === undefined || expression === value.expression
      ? expression && value
      : { ...value, expression };
  }
  const type = canonicalElementaryName(base);
  if (
    length !== undefined &&
    (type === "STRING" || type === "WSTRING") &&
    value.kind === "FunctionCallExpression"
  ) {
    const at = value.sourceSpan;
    return {
      kind: "FunctionCallExpression",
      sourceSpan: at,
      functionName: "LEFT",
      arguments: [value, integerLiteral(value, BigInt(length))].map((v) => ({
        kind: "Argument" as const,
        sourceSpan: at,
        value: v,
        isOutput: false,
      })),
    };
  }
  const short = Object.keys(LONG_FORM).find((s) => LONG_FORM[s] === type);
  if (short !== undefined) {
    return temporalOf(value) === short
      ? {
          kind: "FunctionCallExpression",
          sourceSpan: value.sourceSpan,
          functionName: `${short}_TO_${type}`,
          arguments: [
            {
              kind: "Argument",
              sourceSpan: value.sourceSpan,
              value,
              isOutput: false,
            },
          ],
        }
      : value;
  }
  const unsignedOf = {
    BYTE: "USINT",
    WORD: "UINT",
    DWORD: "UDINT",
    LWORD: "ULINT",
  };
  const range = integerTypeRange(
    unsignedOf[type as keyof typeof unsignedOf] ?? type,
  );
  if (range === undefined) return value;
  let held = integerOf(value);
  if (held !== undefined) {
    if (held >= range.min && held <= range.max) return value;
    const size = range.max - range.min + 1n;
    held = ((((held - range.min) % size) + size) % size) + range.min;
  } else {
    const real = realOf(value);
    if (real === undefined) return value;
    held = BigInt(Math.trunc(real));
    if (held < range.min) held = range.min;
    if (held > range.max) held = range.max;
  }
  return integerLiteral(value, held);
}

const integerLiteral = (e: Expression, n: bigint): LiteralExpression => ({
  kind: "LiteralExpression",
  sourceSpan: e.sourceSpan,
  literalType: "INT",
  value: Number(n),
  rawValue: String(n),
});

/** Bit `path` ends at (`K.3`, `K[0].3`), as the path of its owner and the number; undefined for another path. */
function bitAccess(
  path: VariableExpression,
): { owner: VariableExpression; bit: bigint } | undefined {
  const steps = accessSteps(path);
  const last = steps[steps.length - 1];
  if (last?.kind !== "field" || !/^\d+$/.test(last.name)) return undefined;
  const { accessChain, ...rest } = path;
  return {
    owner: {
      ...rest,
      fieldAccess: path.fieldAccess.slice(0, -1),
      ...(accessChain !== undefined
        ? { accessChain: accessChain.slice(0, -1) }
        : {}),
    },
    bit: BigInt(last.name),
  };
}

/** The item of a list of one per index at `place`; undefined past its end. */
function itemAt(
  list: ArrayLiteralExpression,
  place: number,
): Expression | undefined {
  return list.fill === true
    ? list.elements[0]
    : (list.elements[place] ?? list.fillRest);
}

/**
 * `value`, a default of `type`, with each constant's value in place of its
 * name; undefined when one has no such value. Names that are no global stay.
 */
export function withConstantValues(
  value: Expression,
  type: TypeReference | undefined,
  lookup: ConstantLookup,
): Expression | undefined {
  return constantReader(lookup).visit(value, type, false);
}

/** The value of the global constant, member or element `path` names, and its type. */
export function constantPathValue(
  path: VariableExpression,
  lookup: ConstantLookup,
): { value: Expression; type: TypeReference } | undefined {
  const { visit, constantAt } = constantReader(lookup);
  const root = lookup.global(path.name);
  if (root !== undefined && bitAccess(path) !== undefined) {
    const bit = visit(path, undefined, false);
    return (
      bit && {
        value: bit,
        type: {
          kind: "TypeReference",
          sourceSpan: path.sourceSpan,
          name: "BOOL",
          isReference: false,
          referenceKind: "none",
        },
      }
    );
  }
  const at = root === undefined ? undefined : constantAt(path, root);
  const value = at === undefined ? undefined : visit(path, undefined, false);
  return at === undefined || value === undefined
    ? undefined
    : { value, type: at.type };
}

/**
 * The value written for the member or element of constant `root` that `path`
 * ends at (its type's default where none is: `typeDefault`), and its type;
 * `path` is without a list's name.
 */
export function constantPathInitializer(
  path: VariableExpression,
  root: VarDeclaration,
  lookup: ConstantLookup,
):
  | { value: Expression; type: TypeReference; typeDefault: boolean }
  | undefined {
  return constantReader(lookup).constantAt(path, root);
}

/** The type of the global constant, member or element `path` names. */
export function constantPathType(
  path: VariableExpression,
  lookup: ConstantLookup,
): TypeReference | undefined {
  let type = lookup.global(path.name)?.type;
  for (const step of accessSteps(path)) {
    if (type === undefined) return undefined;
    if (step.kind === "field") type = lookup.member(type, step.name)?.type;
    else if (step.kind === "subscript") {
      const array = lookup.array(type);
      type =
        array?.bounds.length === step.indices.length
          ? array.element
          : undefined;
    } else return undefined;
  }
  return type;
}

export function accessSteps(path: VariableExpression): readonly AccessStep[] {
  return (
    path.accessChain ??
    (path.subscripts.length > 0
      ? path.fieldAccess.length === 0
        ? [{ kind: "subscript", indices: path.subscripts }]
        : [{ kind: "dereference" }]
      : path.fieldAccess.map((name) => ({ kind: "field", name })))
  );
}

interface ConstantReader {
  visit: (
    e: Expression,
    target: TypeReference | undefined,
    operand: boolean,
  ) => Expression | undefined;
  constantAt: (
    path: VariableExpression,
    root: VarDeclaration,
  ) =>
    | { value: Expression; type: TypeReference; typeDefault: boolean }
    | undefined;
}

function constantReader(lookup: ConstantLookup): ConstantReader {
  const active = new Set<VarDeclaration>();
  // Whether an enumeration's value is read as its number here
  let numeric = false;

  const integer = integerLiteral;

  const grouped = (e: Expression): Expression =>
    e.kind === "LiteralExpression" || e.kind === "ParenthesizedExpression"
      ? e
      : {
          kind: "ParenthesizedExpression",
          sourceSpan: e.sourceSpan,
          expression: e,
        };

  /** `value` as an operand of type `base`, which a bare literal does not show. */
  const typed = (e: Expression, base: string): Expression => {
    if (!NUMBERS.has(base)) return grouped(e);
    const n = exactIntegerValue(e) ?? untypedIntegerConstant(e)?.value;
    const range = integerTypeRange(base);
    if (n !== undefined && (!range || (n >= range.min && n <= range.max))) {
      return {
        ...integer(e, n),
        rawValue: REALS.has(base) ? `${base}#${n}.0` : `${base}#${n}`,
        literalType: REALS.has(base) ? "REAL" : "INT",
        typePrefix: base,
      };
    }
    let literal = e;
    let sign = "";
    while (
      literal.kind === "ParenthesizedExpression" ||
      (literal.kind === "UnaryExpression" && literal.operator === "-")
    ) {
      if (literal.kind === "UnaryExpression") {
        sign = sign === "" ? "-" : "";
        literal = literal.operand;
      } else literal = literal.expression;
    }
    if (
      literal.kind === "LiteralExpression" &&
      literal.literalType === "REAL" &&
      REALS.has(base) &&
      !literal.rawValue.includes("#")
    ) {
      return {
        ...literal,
        value: sign === "" ? literal.value : -Number(literal.value),
        rawValue: `${base}#${sign}${literal.rawValue}`,
        typePrefix: base,
      };
    }
    const own = e.resolvedType;
    const from =
      own?.typeKind === "elementary" && "name" in own
        ? String(own.name).toUpperCase()
        : undefined;
    if (from === undefined || from === base) return grouped(e);
    const call = (functionName: string, value: Expression): Expression => ({
      kind: "FunctionCallExpression",
      sourceSpan: e.sourceSpan,
      functionName,
      arguments: [
        {
          kind: "Argument",
          sourceSpan: e.sourceSpan,
          value,
          isOutput: false,
        },
      ],
    });
    // A store cuts a REAL toward zero; the conversion of that name rounds
    if (REALS.has(from) && !REALS.has(base)) {
      const unsigned = UNSIGNED_OF_BITS[base];
      const cut = call(`${from}_TRUNC_${unsigned ?? base}`, e);
      return unsigned === undefined ? cut : call(`${unsigned}_TO_${base}`, cut);
    }
    const conversion = `${from}_TO_${base}`;
    return FUNCTIONS.resolveConversion(conversion) !== undefined
      ? call(conversion, e)
      : grouped(e);
  };

  /** The number of `e`, a value of enumeration `type`, where one is read; else `e`. */
  const enumNumber = (
    e: Expression,
    type: string | undefined,
    operand: boolean,
  ): Expression => {
    if (!numeric || e.kind !== "VariableExpression") return e;
    const name = e.fieldAccess[e.fieldAccess.length - 1] ?? e.name;
    const owner = type ?? (e.fieldAccess.length === 1 ? e.name : undefined);
    const found = lookup.enumMember(owner, name);
    if (found === undefined) return e;
    const literal = integer(e, found.value);
    return operand ? typed(literal, found.base) : literal;
  };

  /** What a variable of elementary type `base` starts with. */
  const defaultOf = (base: string, at: Expression): Expression | undefined => {
    if (NUMBERS.has(base)) return integer(at, 0n);
    const literal = DEFAULTS[base];
    return literal === undefined
      ? undefined
      : {
          kind: "LiteralExpression",
          sourceSpan: at.sourceSpan,
          ...literal,
        };
  };

  /** The value a constant's path ends at and its type, before its own names are read. */
  const constantAt = (
    path: VariableExpression,
    root: VarDeclaration,
  ):
    | { value: Expression; type: TypeReference; typeDefault: boolean }
    | undefined => {
    const steps = accessSteps(path);
    let typeDefault = false;
    let at: {
      value: Expression | undefined;
      type: TypeReference;
      /** The defaults of the place, nearest first, for what `value` leaves out. */
      bases?: Expression[];
    } = {
      value: root.initialValue,
      type: root.type,
    };
    for (const step of steps) {
      if (step.kind === "field") {
        const member = lookup.member(at.type, step.name);
        if (member === undefined) return undefined;
        if (at.value === undefined) {
          // `S3 : S1 := (e := Cc)`: the TYPE's own default gives its fields
          const own = lookup.typeDefault(at.type.name);
          if (own !== undefined) {
            at = { value: own, type: at.type };
            typeDefault = true;
          }
        }
        const memberIn = (
          list: Expression | undefined,
        ): Expression | undefined =>
          list?.kind === "StructInitializerExpression"
            ? list.elements.find(
                (e) => e.name.toUpperCase() === step.name.toUpperCase(),
              )?.value
            : undefined;
        const written = memberIn(at.value);
        const bases = at.bases ?? [];
        if (
          written === undefined &&
          bases.some((b) => b.kind !== "StructInitializerExpression")
        ) {
          return undefined;
        }
        const inherited = [...bases.map(memberIn), member.initialValue].filter(
          (e) => e !== undefined,
        );
        const given =
          written ?? bases.map(memberIn).find((e) => e !== undefined);
        // A value that is no list, as a call's result, has no member to read;
        // a library STRUCT's default is not recorded
        if (
          (given === undefined && member.libraryDefault !== undefined) ||
          (at.value !== undefined &&
            at.value.kind !== "StructInitializerExpression")
        ) {
          return undefined;
        }
        typeDefault ||= given === undefined;
        at = {
          value: given ?? member.initialValue,
          type: member.type,
          bases: written === undefined ? inherited.slice(1) : inherited,
        };
      } else if (step.kind === "subscript") {
        const array = lookup.array(at.type);
        const list = at.value;
        // An ARRAY written without a value holds its elements' defaults
        const unset =
          list === undefined &&
          (at.type.arrayDimensions !== undefined ||
            !lookup.hasDefault(at.type.name));
        if (
          array === undefined ||
          (!unset && list?.kind !== "ArrayLiteralExpression") ||
          step.indices.length !== array.bounds.length
        ) {
          return undefined;
        }
        // `[[1, 2], [3, 4]]` lists the rows of an ARRAY[..., ...]
        const inRows =
          array.bounds.length > 1 &&
          list?.kind === "ArrayLiteralExpression" &&
          lookup.array(array.element) === undefined &&
          list.elements.some((e) => e.kind === "ArrayLiteralExpression");
        let row: Expression | undefined = list;
        let place = 0n;
        for (const [i, index] of step.indices.entries()) {
          const outer = numeric;
          numeric = true;
          const read = lookup.index ? undefined : visit(index, undefined, true);
          numeric = outer;
          const n = lookup.index
            ? lookup.index(index)
            : read && integerOf(read);
          const [low, high] = array.bounds[i]!;
          if (n === undefined || n < low || n > high) return undefined;
          place = place * (high - low + 1n) + (n - low);
          if (inRows && row !== undefined) {
            if (row.kind !== "ArrayLiteralExpression") return undefined;
            row = itemAt(row, Number(n - low));
          }
        }
        at = {
          value:
            list?.kind !== "ArrayLiteralExpression"
              ? undefined
              : inRows
                ? row
                : itemAt(list, Number(place)),
          type: array.element,
        };
      } else return undefined;
    }
    if (at.value !== undefined) {
      return { value: at.value, type: at.type, typeDefault };
    }
    if (
      at.type.arrayDimensions !== undefined ||
      (at.type.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    const first = lookup.enumDefault(at.type.name, path);
    if (first !== undefined) {
      return { value: first, type: at.type, typeDefault: true };
    }
    // A TYPE's name may have its own default
    const unset = lookup.hasDefault(at.type.name)
      ? undefined
      : defaultOf(lookup.elementary(at.type.name), path);
    return unset === undefined
      ? undefined
      : { value: unset, type: at.type, typeDefault };
  };

  const visit = (
    e: Expression,
    target: TypeReference | undefined,
    operand: boolean,
  ): Expression | undefined => {
    const base =
      target === undefined ? undefined : lookup.elementary(target.name);
    if (!operand) numeric = base !== undefined && NUMBERS.has(base);
    if (!operand && base !== undefined) typeUntypedNot(e, base);
    const notType = untypedNotTarget(e);
    if (notType !== undefined) {
      const n = untypedNotValue(e, notType);
      if (n !== undefined) return integer(e, n);
    }
    switch (e.kind) {
      case "VariableExpression": {
        const path = lookup.withoutNamespace(e);
        if (path.kind !== "VariableExpression" || path.isDereference) return e;
        const root = path.typedLiteral ? undefined : lookup.global(path.name);
        if (root === undefined) {
          const own = e.resolvedType;
          return enumNumber(
            path,
            own?.typeKind === "enum" && "name" in own
              ? String(own.name)
              : undefined,
            operand,
          );
        }
        const bit = bitAccess(path);
        if (bit !== undefined) {
          const outer = numeric;
          const owner = visit(bit.owner, undefined, false);
          numeric = outer;
          const bits = owner && integerOf(owner);
          if (bits === undefined) return undefined;
          const set = ((BigInt.asUintN(64, bits) >> bit.bit) & 1n) === 1n;
          return {
            kind: "LiteralExpression",
            sourceSpan: e.sourceSpan,
            literalType: "BOOL",
            value: set,
            rawValue: set ? "TRUE" : "FALSE",
          };
        }
        const at = constantAt(path, root);
        if (at === undefined || active.has(root)) return undefined;
        active.add(root);
        const outer = numeric;
        const written = visit(at.value, at.type, false);
        numeric = outer;
        active.delete(root);
        const own = lookup.elementary(at.type.name);
        const read =
          written !== undefined &&
          at.type.arrayDimensions === undefined &&
          (at.type.referenceKind ?? "none") === "none"
            ? heldConstant(written, own, lookup.stringLength(at.type))
            : written;
        if (read === undefined) return undefined;
        const number = enumNumber(read, own, operand);
        if (number !== read) return number;
        const same =
          own === base ||
          (!REALS.has(own) && !(base !== undefined && REALS.has(base)));
        return operand || (base !== undefined && !same)
          ? typed(read, own)
          : read;
      }
      case "ParenthesizedExpression": {
        const expression = visit(e.expression, target, operand);
        return expression === undefined ? undefined : { ...e, expression };
      }
      case "UnaryExpression": {
        const outer = numeric;
        // `-V7` counts with the number wherever it stands
        numeric ||= e.operator === "-";
        const inner = visit(e.operand, undefined, true);
        numeric = outer;
        return inner === undefined ? undefined : { ...e, operand: inner };
      }
      case "BinaryExpression": {
        const left = visit(e.left, undefined, true);
        const right = visit(e.right, undefined, true);
        return left === undefined || right === undefined
          ? undefined
          : { ...e, left, right };
      }
      case "FunctionCallExpression": {
        const outer = numeric;
        numeric &&= SELECTING.has(e.functionName.toUpperCase());
        const args = e.arguments.map((a) => {
          const read = visit(a.value, undefined, true);
          return read === undefined ? undefined : { ...a, value: read };
        });
        numeric = outer;
        return args.includes(undefined)
          ? undefined
          : { ...e, arguments: args as typeof e.arguments };
      }
      case "ArrayLiteralExpression": {
        if (e.fill === true || e.fillRest !== undefined) return undefined;
        // The rows of one ARRAY[..., ...] share its element type
        const element =
          target === undefined
            ? undefined
            : (lookup.array(target)?.element ?? target);
        const elements = e.elements.map((x) => visit(x, element, false));
        return elements.includes(undefined)
          ? undefined
          : { ...e, elements: elements as Expression[] };
      }
      case "StructInitializerExpression": {
        const elements = e.elements.map((x) => {
          const member =
            target === undefined ? undefined : lookup.member(target, x.name);
          const read = visit(x.value, member?.type, false);
          return read === undefined ? undefined : { ...x, value: read };
        });
        return elements.includes(undefined)
          ? undefined
          : { ...e, elements: elements as typeof e.elements };
      }
      default:
        return e;
    }
  };
  return { visit, constantAt };
}
