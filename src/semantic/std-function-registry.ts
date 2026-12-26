// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Standard Function Registry
 *
 * Maps IEC 61131-3 standard function names to their C++ runtime implementations.
 * Used for type checking (argument/return type validation) and codegen name mapping.
 */

import { FEATURES, hasFeature } from "../dialect.js";

// =============================================================================
// Type Definitions
// =============================================================================

/**
 * Type constraint for function parameters and return types.
 * Matches IEC 61131-3 generic type categories.
 */
export type TypeConstraint =
  | "ANY"
  | "ANY_NUM"
  | "ANY_INT"
  | "ANY_REAL"
  | "ANY_BIT"
  | "ANY_ELEMENTARY"
  | "ANY_STRING"
  | "BOOL"
  | "specific";

/**
 * Descriptor for a standard function parameter.
 */
export interface StdFunctionParam {
  name: string;
  constraint: TypeConstraint;
  specificType?: string;
  isByRef: boolean;
  /** The only elementary types the argument may have; an untyped integer constant fits an integer or bit string one. */
  types?: readonly string[];
}

/**
 * Descriptor for a standard function.
 */
export interface StdFunctionDescriptor {
  /** IEC function name (e.g., "ABS") */
  name: string;
  /** C++ function name (may differ, e.g., "DELETE" -> "DELETE_STR") */
  cppName: string;
  /** Return type constraint */
  returnConstraint: TypeConstraint;
  /** Whether return type matches the first parameter's type */
  returnMatchesFirstParam: boolean;
  /** Specific return type name (when returnConstraint is "specific") */
  specificReturnType?: string;
  /**
   * Result type name for a given first-argument type name (upper case), for
   * functions whose result differs from, but depends on, the argument type
   * (TRUNC: REAL gives DINT, LREAL gives LINT; DINT for both with the
   * feature trunc_dint in `features`). Takes precedence over
   * returnMatchesFirstParam; undefined falls back to it.
   */
  returnTypeFor?: (
    argType: string,
    features?: ReadonlySet<string>,
  ) => string | undefined;
  /** Parameter descriptors */
  params: StdFunctionParam[];
  /** Whether the function accepts variadic arguments (2+) */
  isVariadic: boolean;
  /** Minimum argument count for variadic functions */
  minArgs?: number;
  /** Whether this is a type conversion function */
  isConversion: boolean;
  /** Function category */
  category:
    | "numeric"
    | "trig"
    | "selection"
    | "comparison"
    | "bitwise"
    | "bitshift"
    | "conversion"
    | "arithmetic"
    | "string"
    | "time"
    | "system";
}

/**
 * Resolved conversion function info.
 */
export interface ConversionInfo {
  fromType: string;
  toType: string;
  cppName: string;
}

// =============================================================================
// Elementary Type Names (for conversion validation)
// =============================================================================

const ELEMENTARY_TYPE_NAMES = new Set([
  "BOOL",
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
  "REAL",
  "LREAL",
  "TIME",
  "LTIME",
  "DATE",
  "TIME_OF_DAY",
  "DATE_AND_TIME",
  "STRING",
  "WSTRING",
  "TOD",
  "DT",
  "LDATE",
  "LTOD",
  "LTIME_OF_DAY",
  "LDT",
  "LDATE_AND_TIME",
  "CHAR",
  "WCHAR",
]);

/**
 * The conversion function to name for `from` into `to`: `<from>_TO_<to>` when
 * both are elementary type names (so the function resolves), else `TO_<to>`
 * (`__XWORD` has no typed conversions).
 */
export function conversionFunctionFor(from: string, to: string): string {
  const f = from.toUpperCase();
  const t = to.toUpperCase();
  return ELEMENTARY_TYPE_NAMES.has(f) && ELEMENTARY_TYPE_NAMES.has(t)
    ? `${f}_TO_${t}`
    : `TO_${t}`;
}

/**
 * The long spellings of the date and time types (IEC 61131-3 Ed. 3, Table 10)
 * and the short name each is an alias of. A conversion to one is the
 * conversion to its short form: same result type, same runtime function.
 */
const LONG_TEMPORAL_ALIASES: ReadonlyMap<string, string> = new Map([
  ["TIME_OF_DAY", "TOD"],
  ["LTIME_OF_DAY", "LTOD"],
  ["DATE_AND_TIME", "DT"],
  ["LDATE_AND_TIME", "LDT"],
]);

/** The byte order functions of IEC 61131-3 Ed. 3, Table 37: the value of the argument's type, its bytes in that order. */
export const BYTE_ORDER_FUNCTIONS: ReadonlySet<string> = new Set([
  "TO_BIG_ENDIAN",
  "TO_LITTLE_ENDIAN",
  "FROM_BIG_ENDIAN",
  "FROM_LITTLE_ENDIAN",
]);

/** The bit strings that hold BCD digits, by width (IEC 61131-3 Ed. 3, Table 22). */
const BCD_BIT_STRINGS = ["BYTE", "WORD", "DWORD", "LWORD"] as const;
/** The unsigned integers BCD digits convert into and from, by width. */
const UNSIGNED_INTEGERS = ["USINT", "UINT", "UDINT", "ULINT"] as const;

// =============================================================================
// Registry Class
// =============================================================================

/**
 * Registry of IEC 61131-3 standard functions.
 * Maps function names (case-insensitive) to their descriptors.
 */
export class StdFunctionRegistry {
  private functions: Map<string, StdFunctionDescriptor> = new Map();

  constructor() {
    this.registerAll();
  }

  /**
   * Look up a standard function by name (case-insensitive).
   */
  lookup(name: string): StdFunctionDescriptor | undefined {
    return this.functions.get(name.toUpperCase());
  }

  /**
   * Check whether a name is a standard function.
   */
  isStandardFunction(name: string): boolean {
    const upper = name.toUpperCase();
    return (
      this.functions.has(upper) ||
      this.resolveConversion(upper) !== undefined ||
      this.resolveTypedTrunc(upper) !== undefined
    );
  }

  /**
   * Resolve a typed truncation name (IEC 61131-3 Ed. 3, Table 22):
   * `TRUNC_<int>` takes any ANY_REAL, `<REAL|LREAL>_TRUNC_<int>` that type;
   * both return `<int>`. Not registered, so it stays out of `getAll()`.
   */
  resolveTypedTrunc(name: string): StdFunctionDescriptor | undefined {
    const upper = name.toUpperCase();
    const match = upper.match(
      /^(?:(REAL|LREAL)_)?TRUNC_(SINT|INT|DINT|LINT|USINT|UINT|UDINT|ULINT)$/,
    );
    if (!match) return undefined;
    const fromType = match[1];
    const param: StdFunctionParam =
      fromType === undefined
        ? { name: "IN", constraint: "ANY_REAL", isByRef: false }
        : {
            name: "IN",
            constraint: "specific",
            specificType: fromType,
            isByRef: false,
          };
    return {
      name: upper,
      cppName: upper,
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: match[2]!,
      params: [param],
      isVariadic: false,
      isConversion: false,
      category: "conversion",
    };
  }

  /**
   * Resolve a *_TO_* conversion function name.
   * Returns undefined if not a valid conversion pattern.
   */
  resolveConversion(name: string): ConversionInfo | undefined {
    const upper = name.toUpperCase();
    const match = upper.match(/^([A-Z_]+)_TO_([A-Z_]+)$/);
    if (!match) return undefined;

    const fromType = match[1]!;
    const toType = match[2]!;

    if (
      !ELEMENTARY_TYPE_NAMES.has(fromType) ||
      !ELEMENTARY_TYPE_NAMES.has(toType)
    ) {
      return undefined;
    }

    return {
      fromType,
      toType,
      cppName: `TO_${LONG_TEMPORAL_ALIASES.get(toType) ?? toType}`,
    };
  }

  /**
   * Get all registered functions.
   */
  getAll(): StdFunctionDescriptor[] {
    return Array.from(this.functions.values());
  }

  // ===========================================================================
  // Registration
  // ===========================================================================

  private register(desc: StdFunctionDescriptor): void {
    this.functions.set(desc.name.toUpperCase(), desc);
  }

  private registerAll(): void {
    this.registerNumericFunctions();
    this.registerTrigFunctions();
    this.registerArithmeticFunctions();
    this.registerSelectionFunctions();
    this.registerComparisonFunctions();
    this.registerBitwiseFunctions();
    this.registerBitshiftFunctions();
    this.registerConversionFunctions();
    this.registerBcdFunctions();
    this.registerValidityFunctions();
    this.registerByteOrderFunctions();
    this.registerStringFunctions();
    this.registerTimeFunctions();
    this.registerSystemFunctions();
  }

  // ---------------------------------------------------------------------------
  // Numeric Functions
  // ---------------------------------------------------------------------------

  private registerNumericFunctions(): void {
    // ABS(ANY_NUM) -> ANY_NUM
    this.register({
      name: "ABS",
      cppName: "ABS",
      returnConstraint: "ANY_NUM",
      returnMatchesFirstParam: true,
      params: [{ name: "IN", constraint: "ANY_NUM", isByRef: false }],
      isVariadic: false,
      isConversion: false,
      category: "numeric",
    });

    // NEG(ANY_NUM) -> ANY_NUM
    this.register({
      name: "NEG",
      cppName: "NEG",
      returnConstraint: "ANY_NUM",
      returnMatchesFirstParam: true,
      params: [{ name: "IN", constraint: "ANY_NUM", isByRef: false }],
      isVariadic: false,
      isConversion: false,
      category: "numeric",
    });

    // Real-only functions: SQRT, LN, LOG, EXP, ROUND
    for (const fn of ["SQRT", "LN", "LOG", "EXP", "ROUND"]) {
      this.register({
        name: fn,
        cppName: fn,
        returnConstraint: "ANY_REAL",
        returnMatchesFirstParam: true,
        params: [{ name: "IN", constraint: "ANY_REAL", isByRef: false }],
        isVariadic: false,
        isConversion: false,
        category: "numeric",
      });
    }

    // TRUNC(ANY_REAL) -> integer: DINT for REAL, LINT for LREAL (DINT for
    // both with the feature trunc_dint)
    this.register({
      name: "TRUNC",
      cppName: "TRUNC",
      returnConstraint: "ANY_INT",
      returnMatchesFirstParam: false,
      returnTypeFor: (argType, features) =>
        argType === "REAL"
          ? "DINT"
          : argType === "LREAL"
            ? hasFeature(features, FEATURES.trunc_dint)
              ? "DINT"
              : "LINT"
            : undefined,
      params: [{ name: "IN", constraint: "ANY_REAL", isByRef: false }],
      isVariadic: false,
      isConversion: false,
      category: "numeric",
    });

    // EXPT(ANY_REAL, ANY_NUM) -> ANY_REAL (IEC 61131-3 Table 29)
    this.register({
      name: "EXPT",
      cppName: "EXPT",
      returnConstraint: "ANY_REAL",
      returnMatchesFirstParam: true,
      params: [
        { name: "IN1", constraint: "ANY_REAL", isByRef: false },
        { name: "IN2", constraint: "ANY_NUM", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "numeric",
    });
  }

  // ---------------------------------------------------------------------------
  // Trigonometric Functions
  // ---------------------------------------------------------------------------

  private registerTrigFunctions(): void {
    for (const fn of ["SIN", "COS", "TAN", "ASIN", "ACOS", "ATAN"]) {
      this.register({
        name: fn,
        cppName: fn,
        returnConstraint: "ANY_REAL",
        returnMatchesFirstParam: true,
        params: [{ name: "IN", constraint: "ANY_REAL", isByRef: false }],
        isVariadic: false,
        isConversion: false,
        category: "trig",
      });
    }

    // ATAN2(ANY_REAL, ANY_REAL) -> ANY_REAL
    this.register({
      name: "ATAN2",
      cppName: "ATAN2",
      returnConstraint: "ANY_REAL",
      returnMatchesFirstParam: true,
      params: [
        { name: "IN1", constraint: "ANY_REAL", isByRef: false },
        { name: "IN2", constraint: "ANY_REAL", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "trig",
    });
  }

  // ---------------------------------------------------------------------------
  // Arithmetic Functions
  // ---------------------------------------------------------------------------

  private registerArithmeticFunctions(): void {
    // ADD, MUL are variadic (2+)
    for (const fn of ["ADD", "MUL"]) {
      this.register({
        name: fn,
        cppName: fn,
        returnConstraint: "ANY_NUM",
        returnMatchesFirstParam: true,
        params: [
          { name: "IN1", constraint: "ANY_NUM", isByRef: false },
          { name: "IN2", constraint: "ANY_NUM", isByRef: false },
        ],
        isVariadic: true,
        minArgs: 2,
        isConversion: false,
        category: "arithmetic",
      });
    }

    // SUB, DIV, MOD are binary
    for (const fn of ["SUB", "DIV", "MOD"]) {
      this.register({
        name: fn,
        cppName: fn,
        returnConstraint: "ANY_NUM",
        returnMatchesFirstParam: true,
        params: [
          { name: "IN1", constraint: "ANY_NUM", isByRef: false },
          { name: "IN2", constraint: "ANY_NUM", isByRef: false },
        ],
        isVariadic: false,
        isConversion: false,
        category: "arithmetic",
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Selection Functions
  // ---------------------------------------------------------------------------

  private registerSelectionFunctions(): void {
    // SEL(BOOL, ANY, ANY) -> ANY
    this.register({
      name: "SEL",
      cppName: "SEL",
      returnConstraint: "ANY",
      returnMatchesFirstParam: false,
      params: [
        { name: "G", constraint: "BOOL", isByRef: false },
        { name: "IN0", constraint: "ANY", isByRef: false },
        { name: "IN1", constraint: "ANY", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "selection",
    });

    // MAX, MIN are variadic (2+)
    for (const fn of ["MAX", "MIN"]) {
      this.register({
        name: fn,
        cppName: fn,
        returnConstraint: "ANY_ELEMENTARY",
        returnMatchesFirstParam: true,
        params: [
          { name: "IN1", constraint: "ANY_ELEMENTARY", isByRef: false },
          { name: "IN2", constraint: "ANY_ELEMENTARY", isByRef: false },
        ],
        isVariadic: true,
        minArgs: 2,
        isConversion: false,
        category: "selection",
      });
    }

    // LIMIT(ANY_ELEMENTARY, ANY_ELEMENTARY, ANY_ELEMENTARY) -> ANY_ELEMENTARY
    this.register({
      name: "LIMIT",
      cppName: "LIMIT",
      returnConstraint: "ANY_ELEMENTARY",
      returnMatchesFirstParam: false,
      params: [
        { name: "MN", constraint: "ANY_ELEMENTARY", isByRef: false },
        { name: "IN", constraint: "ANY_ELEMENTARY", isByRef: false },
        { name: "MX", constraint: "ANY_ELEMENTARY", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "selection",
    });

    // MUX(INT, ANY, ANY, ...) -> ANY
    this.register({
      name: "MUX",
      cppName: "MUX",
      returnConstraint: "ANY",
      returnMatchesFirstParam: false,
      params: [
        {
          name: "K",
          constraint: "specific",
          specificType: "INT",
          isByRef: false,
        },
        { name: "IN0", constraint: "ANY", isByRef: false },
        { name: "IN1", constraint: "ANY", isByRef: false },
      ],
      isVariadic: true,
      minArgs: 3,
      isConversion: false,
      category: "selection",
    });

    // MOVE(ANY) -> ANY
    this.register({
      name: "MOVE",
      cppName: "MOVE",
      returnConstraint: "ANY",
      returnMatchesFirstParam: true,
      params: [{ name: "IN", constraint: "ANY", isByRef: false }],
      isVariadic: false,
      isConversion: false,
      category: "selection",
    });
  }

  // ---------------------------------------------------------------------------
  // Comparison Functions
  // ---------------------------------------------------------------------------

  private registerComparisonFunctions(): void {
    // Comparisons: GT, GE, EQ, LE, LT extensible, NE of two inputs (Table 33)
    for (const fn of ["GT", "GE", "EQ", "LE", "LT", "NE"]) {
      this.register({
        name: fn,
        cppName: fn,
        returnConstraint: "BOOL",
        returnMatchesFirstParam: false,
        specificReturnType: "BOOL",
        params: [
          { name: "IN1", constraint: "ANY_ELEMENTARY", isByRef: false },
          { name: "IN2", constraint: "ANY_ELEMENTARY", isByRef: false },
        ],
        isVariadic: fn !== "NE",
        minArgs: 2,
        isConversion: false,
        category: "comparison",
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Bitwise Functions
  // ---------------------------------------------------------------------------

  private registerBitwiseFunctions(): void {
    // NOT(ANY_BIT) -> ANY_BIT (unary, but registered for function-call form)
    this.register({
      name: "NOT",
      cppName: "NOT",
      returnConstraint: "ANY_BIT",
      returnMatchesFirstParam: true,
      params: [{ name: "IN", constraint: "ANY_BIT", isByRef: false }],
      isVariadic: false,
      isConversion: false,
      category: "bitwise",
    });

    // AND, OR, XOR are variadic (2+)
    for (const fn of ["AND", "OR", "XOR"]) {
      this.register({
        name: fn,
        cppName: fn,
        returnConstraint: "ANY_BIT",
        returnMatchesFirstParam: true,
        params: [
          { name: "IN1", constraint: "ANY_BIT", isByRef: false },
          { name: "IN2", constraint: "ANY_BIT", isByRef: false },
        ],
        isVariadic: true,
        minArgs: 2,
        isConversion: false,
        category: "bitwise",
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Bit Shift Functions
  // ---------------------------------------------------------------------------

  private registerBitshiftFunctions(): void {
    for (const fn of ["SHL", "SHR", "ROL", "ROR"]) {
      this.register({
        name: fn,
        cppName: fn,
        returnConstraint: "ANY_BIT",
        returnMatchesFirstParam: true,
        params: [
          { name: "IN", constraint: "ANY_BIT", isByRef: false },
          {
            name: "N",
            constraint: "specific",
            specificType: "INT",
            isByRef: false,
          },
        ],
        isVariadic: false,
        isConversion: false,
        category: "bitshift",
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Conversion Functions (TO_*)
  // ---------------------------------------------------------------------------

  private registerConversionFunctions(): void {
    const convTargets = [
      "BOOL",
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
      "TIME",
      "LTIME",
      "DATE",
      "TOD",
      "DT",
      "LDATE",
      "LTOD",
      "LDT",
      "CHAR",
      "WCHAR",
      "STRING",
      "BYTE",
      "WORD",
      "DWORD",
      "LWORD",
    ];

    for (const target of convTargets) {
      this.register({
        name: `TO_${target}`,
        cppName: `TO_${target}`,
        returnConstraint: "specific",
        returnMatchesFirstParam: false,
        specificReturnType: target,
        params: [{ name: "IN", constraint: "ANY", isByRef: false }],
        isVariadic: false,
        isConversion: true,
        category: "conversion",
      });
    }

    // TO_TIME_OF_DAY and the other long spellings (Table 22: TO_<type> for
    // every elementary type name) are the short conversions under another name
    for (const [long, short] of LONG_TEMPORAL_ALIASES) {
      this.register({
        name: `TO_${long}`,
        cppName: `TO_${short}`,
        returnConstraint: "specific",
        returnMatchesFirstParam: false,
        specificReturnType: short,
        params: [{ name: "IN", constraint: "ANY", isByRef: false }],
        isVariadic: false,
        isConversion: true,
        category: "conversion",
      });
    }
  }

  // ---------------------------------------------------------------------------
  // BCD Conversions (Table 22) and Validity (Table 39)
  // ---------------------------------------------------------------------------

  /** Register a function of one value of the elementary types `types`. */
  private registerOfTypes(
    name: string,
    types: readonly string[],
    result: string,
    category: "conversion" | "comparison",
    constraint: Pick<StdFunctionParam, "constraint" | "specificType">,
  ): void {
    this.register({
      name,
      cppName: name,
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: result,
      params: [{ name: "IN", ...constraint, types, isByRef: false }],
      isVariadic: false,
      isConversion: false,
      category,
    });
  }

  private registerBcdFunctions(): void {
    // <bits>_BCD_TO_<uint>, BCD_TO_<uint>: a narrower bit string widens
    for (const to of UNSIGNED_INTEGERS) {
      this.registerOfTypes(`BCD_TO_${to}`, BCD_BIT_STRINGS, to, "conversion", {
        constraint: "ANY_BIT",
      });
      BCD_BIT_STRINGS.forEach((from, i) =>
        this.registerOfTypes(
          `${from}_BCD_TO_${to}`,
          BCD_BIT_STRINGS.slice(0, i + 1),
          to,
          "conversion",
          { constraint: "specific", specificType: from },
        ),
      );
    }
    // <uint>_TO_BCD_<bits>, TO_BCD_<bits>
    for (const to of BCD_BIT_STRINGS) {
      this.registerOfTypes(
        `TO_BCD_${to}`,
        UNSIGNED_INTEGERS,
        to,
        "conversion",
        { constraint: "ANY_INT" },
      );
      UNSIGNED_INTEGERS.forEach((from, i) =>
        this.registerOfTypes(
          `${from}_TO_BCD_${to}`,
          UNSIGNED_INTEGERS.slice(0, i + 1),
          to,
          "conversion",
          { constraint: "specific", specificType: from },
        ),
      );
    }
  }

  private registerByteOrderFunctions(): void {
    for (const name of BYTE_ORDER_FUNCTIONS) {
      this.register({
        name,
        cppName: name,
        returnConstraint: "ANY",
        returnMatchesFirstParam: true,
        params: [{ name: "IN", constraint: "ANY", isByRef: false }],
        isVariadic: false,
        isConversion: false,
        category: "conversion",
      });
    }
  }

  private registerValidityFunctions(): void {
    this.registerOfTypes("IS_VALID", ["REAL", "LREAL"], "BOOL", "comparison", {
      constraint: "ANY_REAL",
    });
    this.registerOfTypes(
      "IS_VALID_BCD",
      BCD_BIT_STRINGS,
      "BOOL",
      "comparison",
      { constraint: "ANY_BIT" },
    );
  }

  // ---------------------------------------------------------------------------
  // String Functions
  // ---------------------------------------------------------------------------

  private registerStringFunctions(): void {
    // LEN(STRING) -> INT
    this.register({
      name: "LEN",
      cppName: "LEN",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "INT",
      params: [{ name: "IN", constraint: "ANY_STRING", isByRef: false }],
      isVariadic: false,
      isConversion: false,
      category: "string",
    });

    // LEFT(STRING, INT) -> STRING
    this.register({
      name: "LEFT",
      cppName: "LEFT",
      returnConstraint: "ANY_STRING",
      returnMatchesFirstParam: true,
      params: [
        { name: "IN", constraint: "ANY_STRING", isByRef: false },
        {
          name: "L",
          constraint: "specific",
          specificType: "INT",
          isByRef: false,
        },
      ],
      isVariadic: false,
      isConversion: false,
      category: "string",
    });

    // RIGHT(STRING, INT) -> STRING
    this.register({
      name: "RIGHT",
      cppName: "RIGHT",
      returnConstraint: "ANY_STRING",
      returnMatchesFirstParam: true,
      params: [
        { name: "IN", constraint: "ANY_STRING", isByRef: false },
        {
          name: "L",
          constraint: "specific",
          specificType: "INT",
          isByRef: false,
        },
      ],
      isVariadic: false,
      isConversion: false,
      category: "string",
    });

    // MID(STRING, INT, INT) -> STRING
    this.register({
      name: "MID",
      cppName: "MID",
      returnConstraint: "ANY_STRING",
      returnMatchesFirstParam: true,
      params: [
        { name: "IN", constraint: "ANY_STRING", isByRef: false },
        {
          name: "L",
          constraint: "specific",
          specificType: "INT",
          isByRef: false,
        },
        {
          name: "P",
          constraint: "specific",
          specificType: "INT",
          isByRef: false,
        },
      ],
      isVariadic: false,
      isConversion: false,
      category: "string",
    });

    // CONCAT(STRING, STRING, ...) -> STRING (variadic 2+)
    this.register({
      name: "CONCAT",
      cppName: "CONCAT",
      returnConstraint: "ANY_STRING",
      returnMatchesFirstParam: true,
      params: [
        { name: "IN1", constraint: "ANY_STRING", isByRef: false },
        { name: "IN2", constraint: "ANY_STRING", isByRef: false },
      ],
      isVariadic: true,
      minArgs: 2,
      isConversion: false,
      category: "string",
    });

    // INSERT(STRING, STRING, INT) -> STRING
    this.register({
      name: "INSERT",
      cppName: "INSERT",
      returnConstraint: "ANY_STRING",
      returnMatchesFirstParam: true,
      params: [
        { name: "IN1", constraint: "ANY_STRING", isByRef: false },
        { name: "IN2", constraint: "ANY_STRING", isByRef: false },
        {
          name: "P",
          constraint: "specific",
          specificType: "INT",
          isByRef: false,
        },
      ],
      isVariadic: false,
      isConversion: false,
      category: "string",
    });

    // DELETE(STRING, INT, INT) -> STRING  (maps to DELETE_STR in C++)
    this.register({
      name: "DELETE",
      cppName: "DELETE_STR",
      returnConstraint: "ANY_STRING",
      returnMatchesFirstParam: true,
      params: [
        { name: "IN", constraint: "ANY_STRING", isByRef: false },
        {
          name: "L",
          constraint: "specific",
          specificType: "INT",
          isByRef: false,
        },
        {
          name: "P",
          constraint: "specific",
          specificType: "INT",
          isByRef: false,
        },
      ],
      isVariadic: false,
      isConversion: false,
      category: "string",
    });

    // REPLACE(STRING, STRING, INT, INT) -> STRING
    this.register({
      name: "REPLACE",
      cppName: "REPLACE",
      returnConstraint: "ANY_STRING",
      returnMatchesFirstParam: true,
      params: [
        { name: "IN1", constraint: "ANY_STRING", isByRef: false },
        { name: "IN2", constraint: "ANY_STRING", isByRef: false },
        {
          name: "L",
          constraint: "specific",
          specificType: "INT",
          isByRef: false,
        },
        {
          name: "P",
          constraint: "specific",
          specificType: "INT",
          isByRef: false,
        },
      ],
      isVariadic: false,
      isConversion: false,
      category: "string",
    });

    // FIND(STRING, STRING) -> INT
    this.register({
      name: "FIND",
      cppName: "FIND",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "INT",
      params: [
        { name: "IN1", constraint: "ANY_STRING", isByRef: false },
        { name: "IN2", constraint: "ANY_STRING", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "string",
    });

    // Note: CODE, CHR, TRIM, LOWERCASE, UPPERCASE are OSCAT-defined functions
    // (not IEC standard). They are transpiled from OSCAT ST sources, not registered here.
    // C++ runtime provides template implementations in iec_string.hpp for use by
    // the transpiled OSCAT code.
  }

  // ---------------------------------------------------------------------------
  // Time Functions
  // ---------------------------------------------------------------------------

  private registerTimeFunctions(): void {
    // TIME() - returns absolute runtime time (elapsed since start)
    // CODESYS-compatible: TIME() with no args returns monotonic elapsed time
    this.register({
      name: "TIME",
      cppName: "TIME",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "TIME",
      params: [],
      isVariadic: false,
      isConversion: false,
      category: "time",
    });

    // LTIME() - the same clock as TIME(), as a 64-bit LTIME (no wrap)
    this.register({
      name: "LTIME",
      cppName: "LTIME",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "LTIME",
      params: [],
      isVariadic: false,
      isConversion: false,
      category: "time",
    });

    // CURRENT_DT() - wall-clock date-and-time as IEC_DT.
    // Used by the Additional Function Blocks library's RTC FB. Distinct
    // from TIME() (scan-cycle elapsed time): CURRENT_DT() is system clock.
    this.register({
      name: "CURRENT_DT",
      cppName: "CURRENT_DT",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "DT",
      params: [],
      isVariadic: false,
      isConversion: false,
      category: "time",
    });

    this.register({
      name: "TIME_FROM_MS",
      cppName: "TIME_FROM_MS",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "TIME",
      params: [
        {
          name: "IN",
          constraint: "specific",
          specificType: "LINT",
          isByRef: false,
        },
      ],
      isVariadic: false,
      isConversion: false,
      category: "time",
    });

    this.register({
      name: "TIME_FROM_S",
      cppName: "TIME_FROM_S",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "TIME",
      params: [
        {
          name: "IN",
          constraint: "specific",
          specificType: "LREAL",
          isByRef: false,
        },
      ],
      isVariadic: false,
      isConversion: false,
      category: "time",
    });

    this.register({
      name: "TIME_TO_MS",
      cppName: "TIME_TO_MS",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "LINT",
      params: [
        {
          name: "IN",
          constraint: "specific",
          specificType: "TIME",
          isByRef: false,
        },
      ],
      isVariadic: false,
      isConversion: false,
      category: "time",
    });

    this.register({
      name: "TIME_TO_S",
      cppName: "TIME_TO_S",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "LREAL",
      params: [
        {
          name: "IN",
          constraint: "specific",
          specificType: "TIME",
          isByRef: false,
        },
      ],
      isVariadic: false,
      isConversion: false,
      category: "time",
    });
  }

  // ---------------------------------------------------------------------------
  // System Functions (CODESYS extensions)
  // ---------------------------------------------------------------------------

  private registerSystemFunctions(): void {
    // ADR(variable) -> __XWORD (pointer-width address of variable). Returning
    // the pointer-width type lets a `_TMP : __XWORD := ADR(x)` temp round-trip
    // the address on every target and assign to a typed POINTER TO X.
    this.register({
      name: "ADR",
      cppName: "ADR",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "__XWORD",
      params: [{ name: "IN", constraint: "ANY", isByRef: true }],
      isVariadic: false,
      isConversion: false,
      category: "system",
    });

    // REF_LINK(variable) -> reference to the variable (CODESYS REF() exposed
    // as a callable block, since the bare REF() is a reserved operator token
    // and cannot be invoked with the graphical EN/IN/ENO call form). Codegen
    // lowers REF_LINK(x) to the runtime REF(x); wire its output to a REF_TO
    // variable to bind it (myref := REF_LINK(target)). Replaces hand-written
    // "link a reference" function blocks.
    this.register({
      name: "REF_LINK",
      cppName: "REF",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "__XWORD",
      params: [{ name: "IN", constraint: "ANY", isByRef: true }],
      isVariadic: false,
      isConversion: false,
      category: "system",
    });

    // SIZEOF(variable) -> UDINT (size in bytes)
    this.register({
      name: "SIZEOF",
      cppName: "IEC_SIZEOF",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "UDINT",
      params: [{ name: "IN", constraint: "ANY", isByRef: false }],
      isVariadic: false,
      isConversion: false,
      category: "system",
    });

    // MEMCPY(destAddr, srcAddr, n) -> UDINT (TwinCAT Tc2_System)
    this.register({
      name: "MEMCPY",
      cppName: "MEMCPY",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "UDINT",
      params: [
        { name: "DESTADDR", constraint: "ANY", isByRef: false },
        { name: "SRCADDR", constraint: "ANY", isByRef: false },
        { name: "N", constraint: "ANY_INT", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "system",
    });

    // MEMSET(destAddr, fillByte, n) -> UDINT (TwinCAT/CODESYS memset)
    this.register({
      name: "MEMSET",
      cppName: "MEMSET",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "UDINT",
      params: [
        { name: "DESTADDR", constraint: "ANY", isByRef: false },
        { name: "FILLBYTE", constraint: "ANY_INT", isByRef: false },
        { name: "N", constraint: "ANY_INT", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "system",
    });

    // MEMMOVE(destAddr, srcAddr, n) -> UDINT (TwinCAT/CODESYS memmove)
    this.register({
      name: "MEMMOVE",
      cppName: "MEMMOVE",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "UDINT",
      params: [
        { name: "DESTADDR", constraint: "ANY", isByRef: false },
        { name: "SRCADDR", constraint: "ANY", isByRef: false },
        { name: "N", constraint: "ANY_INT", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "system",
    });

    // MEMCMP(pBuf1, pBuf2, n) -> DINT (TwinCAT/CODESYS memcmp)
    this.register({
      name: "MEMCMP",
      cppName: "MEMCMP",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "DINT",
      params: [
        { name: "PBUF1", constraint: "ANY", isByRef: false },
        { name: "PBUF2", constraint: "ANY", isByRef: false },
        { name: "N", constraint: "ANY_INT", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "system",
    });

    // LOWER_BOUND(arr, dim) -> DINT (lower bound of array dimension)
    this.register({
      name: "LOWER_BOUND",
      cppName: "LOWER_BOUND",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "DINT",
      params: [
        { name: "ARR", constraint: "ANY", isByRef: true },
        { name: "DIM", constraint: "ANY_INT", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "system",
    });

    // UPPER_BOUND(arr, dim) -> DINT (upper bound of array dimension)
    this.register({
      name: "UPPER_BOUND",
      cppName: "UPPER_BOUND",
      returnConstraint: "specific",
      returnMatchesFirstParam: false,
      specificReturnType: "DINT",
      params: [
        { name: "ARR", constraint: "ANY", isByRef: true },
        { name: "DIM", constraint: "ANY_INT", isByRef: false },
      ],
      isVariadic: false,
      isConversion: false,
      category: "system",
    });
  }
}
