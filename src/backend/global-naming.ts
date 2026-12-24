// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * The C++ name of a global variable (GVL or CONFIGURATION VAR_GLOBAL).
 *
 * Globals are emitted at namespace scope, beside the runtime's own functions
 * and type aliases (`TIME_TO_US`, `EQ_TIME`, `IEC_INT`). A global with one of
 * those names is a redeclaration g++ rejects, so it is emitted with a trailing
 * underscore (`EQ_TIME_`), the same rule member mangling uses. Every emitter
 * that declares or addresses a global goes through {@link globalCppName}.
 */

/**
 * Upper-case names already declared at namespace scope by the runtime headers
 * the generated header includes. `tests/integration/global-naming.test.ts`
 * re-derives the set with g++ and fails when it drifts.
 */
export const RUNTIME_NAMESPACE_NAMES: ReadonlySet<string> = new Set([
  "ABS",
  "ABS_TIME",
  "ACOS",
  "ADD",
  "ADD_DATE",
  "ADD_DT",
  "ADD_LTIME",
  "ADD_TIME",
  "ADD_TOD",
  "ADR",
  "AND",
  "ASIN",
  "ATAN",
  "ATAN2",
  "CHR",
  "CODE",
  "CONCAT",
  "CONCAT_DATE_TOD",
  "CONVERT",
  "COS",
  "CURRENT_DT",
  "DATE_AS_DAYS",
  "DATE_FROM_DAYS",
  "DATE_FROM_NS",
  "DATE_FROM_SECONDS",
  "DATE_FROM_YMD",
  "DATE_OF_DAYS",
  "DATE_OF_DT",
  "DATE_PLUS_DAYS",
  "DATE_TO_DAYS",
  "DATE_TO_NS",
  "DATE_TO_SECONDS",
  "DELETE_STR",
  "DIFF_DATE",
  "DIFF_DT",
  "DIFF_TOD",
  "DIV",
  "DIVTIME",
  "DIV_LTIME",
  "DIV_TIME",
  "DT_AS_NS",
  "DT_FROM_COMPONENTS",
  "DT_FROM_NS",
  "DT_FROM_SECONDS",
  "DT_OF_NS",
  "DT_OF_SECONDS",
  "DT_TO_MS",
  "DT_TO_NS",
  "DT_TO_SECONDS",
  "EQ",
  "EQ_DATE",
  "EQ_DT",
  "EQ_STRING",
  "EQ_TIME",
  "EQ_TOD",
  "EQ_WSTRING",
  "EXP",
  "EXPT",
  "FIND",
  "GE",
  "GE_DATE",
  "GE_DT",
  "GE_STRING",
  "GE_TIME",
  "GE_TOD",
  "GE_WSTRING",
  "GT",
  "GT_DATE",
  "GT_DT",
  "GT_STRING",
  "GT_TIME",
  "GT_TOD",
  "GT_WSTRING",
  "IEC_ARRAY_1D",
  "IEC_ARRAY_2D",
  "IEC_ARRAY_3D",
  "IEC_BOOL",
  "IEC_BYTE",
  "IEC_CHAR",
  "IEC_DATE",
  "IEC_DINT",
  "IEC_DT",
  "IEC_DWORD",
  "IEC_INOUT",
  "IEC_INT",
  "IEC_ITF",
  "IEC_LDATE",
  "IEC_LDT",
  "IEC_LINT",
  "IEC_LREAL",
  "IEC_LTIME",
  "IEC_LTOD",
  "IEC_LWORD",
  "IEC_REAL",
  "IEC_REFERENCE_TO",
  "IEC_REF_TO",
  "IEC_SINT",
  "IEC_SIZEOF",
  "IEC_STRING",
  "IEC_TIME",
  "IEC_TOD",
  "IEC_UDINT",
  "IEC_UINT",
  "IEC_ULINT",
  "IEC_USINT",
  "IEC_WCHAR",
  "IEC_WORD",
  "IEC_WSTRING",
  "INSERT",
  "LDATE_TO_DATE_VALUE",
  "LDT_TO_DT_VALUE",
  "LE",
  "LEFT",
  "LEN",
  "LE_DATE",
  "LE_DT",
  "LE_STRING",
  "LE_TIME",
  "LE_TOD",
  "LE_WSTRING",
  "LIMIT",
  "LN",
  "LOG",
  "LOWERCASE",
  "LREAL_TRUNC_DINT",
  "LREAL_TRUNC_INT",
  "LREAL_TRUNC_LINT",
  "LREAL_TRUNC_SINT",
  "LREAL_TRUNC_UDINT",
  "LREAL_TRUNC_UINT",
  "LREAL_TRUNC_ULINT",
  "LREAL_TRUNC_USINT",
  "LT",
  "LTIME",
  "LTIME_TO_TIME_VALUE",
  "LTOD_TO_TOD_VALUE",
  "LT_DATE",
  "LT_DT",
  "LT_STRING",
  "LT_TIME",
  "LT_TOD",
  "LT_WSTRING",
  "MAX",
  "MEMCMP",
  "MEMCPY",
  "MEMMOVE",
  "MEMSET",
  "MID",
  "MIN",
  "MOD",
  "MOVE",
  "MUL",
  "MUL_LTIME",
  "MUL_TIME",
  "MUX",
  "NE",
  "NEG",
  "NE_DATE",
  "NE_DT",
  "NE_STRING",
  "NE_TIME",
  "NE_TOD",
  "NE_WSTRING",
  "NOT",
  "NULL",
  "OR",
  "REAL_TRUNC_DINT",
  "REAL_TRUNC_INT",
  "REAL_TRUNC_LINT",
  "REAL_TRUNC_SINT",
  "REAL_TRUNC_UDINT",
  "REAL_TRUNC_UINT",
  "REAL_TRUNC_ULINT",
  "REAL_TRUNC_USINT",
  "REF",
  "REPLACE",
  "RIGHT",
  "ROL",
  "ROR",
  "ROUND",
  "SEL",
  "SHL",
  "SHR",
  "SIN",
  "SQRT",
  "STRING",
  "STRUCPP_DEBUG_FLASH",
  "SUB",
  "SUB_DATE",
  "SUB_DT",
  "SUB_LTIME",
  "SUB_TIME",
  "SUB_TOD",
  "TAN",
  "TIME",
  "TIME_AS_NS",
  "TIME_FROM_MS",
  "TIME_FROM_S",
  "TIME_OF_NS",
  "TIME_TO_D",
  "TIME_TO_H",
  "TIME_TO_M",
  "TIME_TO_MS",
  "TIME_TO_NS",
  "TIME_TO_S",
  "TIME_TO_US",
  "TOD_AS_NS",
  "TOD_FROM_HMS",
  "TOD_FROM_MS",
  "TOD_FROM_NS",
  "TOD_NORMALIZE",
  "TOD_OF_DT",
  "TOD_OF_MS",
  "TOD_OF_NS",
  "TOD_TO_MS",
  "TOD_TO_NS",
  "TO_BOOL",
  "TO_BYTE",
  "TO_CHAR",
  "TO_DATE",
  "TO_DINT",
  "TO_DT",
  "TO_DWORD",
  "TO_INT",
  "TO_LDATE",
  "TO_LDT",
  "TO_LINT",
  "TO_LREAL",
  "TO_LTIME",
  "TO_LTOD",
  "TO_LWORD",
  "TO_REAL",
  "TO_SINT",
  "TO_STRING",
  "TO_TIME",
  "TO_TOD",
  "TO_UDINT",
  "TO_UINT",
  "TO_ULINT",
  "TO_USINT",
  "TO_WCHAR",
  "TO_WORD",
  "TO_WSTRING",
  "TRIM",
  "TRUNC",
  "TRUNC_DINT",
  "TRUNC_INT",
  "TRUNC_LINT",
  "TRUNC_SINT",
  "TRUNC_UDINT",
  "TRUNC_UINT",
  "TRUNC_ULINT",
  "TRUNC_USINT",
  "UPPERCASE",
  "WSTRING",
  "XOR",
]);

/** The user globals of the unit being emitted that take another C++ name, by upper-cased name. */
let renamedGlobals: ReadonlyMap<string, string> = new Map();

/**
 * Run `emit` with `names` (upper-cased global name → C++ name) taking
 * precedence in {@link globalCppName}: a user global whose C++ name a library
 * declaration already has.
 */
export function withGlobalCppNames<T>(
  names: ReadonlyMap<string, string>,
  emit: () => T,
): T {
  if (names.size === 0) return emit();
  const previous = renamedGlobals;
  renamedGlobals = names;
  try {
    return emit();
  } finally {
    renamedGlobals = previous;
  }
}

/**
 * Upper-case ST type names whose variable wrapper `IEC_<name>` the runtime
 * headers already declare. `tests/integration/global-naming.test.ts`
 * re-derives the set with g++ and fails when it drifts.
 */
export const RUNTIME_WRAPPER_TYPE_NAMES: ReadonlySet<string> = new Set([
  "ARRAY_1D",
  "ARRAY_2D",
  "ARRAY_3D",
  "ENUM",
  "INOUT",
  "ITF",
  "KIND_DATE",
  "KIND_DT",
  "KIND_TIME",
  "KIND_TOD",
  "LONG_DATE_AND_TIME",
  "LONG_TIME_OF_DAY",
  "NS_PER_DAY",
  "NULL",
  "RAW",
  "SECONDS_PER_DAY",
  "SIZEOF",
  "SUBRANGE",
  "XWORD",
]);

/** Whether a TYPE named `upper` needs another C++ name for its variable wrapper; CHAR and WCHAR are free in TwinCAT. */
export function wrapperNameIsTaken(upper: string): boolean {
  return (
    RUNTIME_WRAPPER_TYPE_NAMES.has(upper) ||
    upper === "CHAR" ||
    upper === "WCHAR"
  );
}

/** True when {@link globalCppName} gives `name` another C++ name. */
export function globalIsRenamed(name: string): boolean {
  const upper = name.toUpperCase();
  return renamedGlobals.has(upper) || RUNTIME_NAMESPACE_NAMES.has(upper);
}

/** Whether another declaration of the unit or a library has the C++ name of global `name`. */
export function globalClashes(name: string): boolean {
  return renamedGlobals.has(name.toUpperCase());
}

/** `name`, or `name_` when the runtime already declares it at namespace scope. */
export function globalCppName(name: string): string {
  const upper = name.toUpperCase();
  const renamed = renamedGlobals.get(upper);
  if (renamed !== undefined) return renamed;
  return RUNTIME_NAMESPACE_NAMES.has(upper) ? `${name}_` : name;
}
