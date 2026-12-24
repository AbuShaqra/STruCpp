// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Which library FUNCTIONs cannot keep their name in C++.
 *
 * A library FUNCTION is emitted at namespace scope beside the runtime. Named
 * like a runtime function, it overloads it: that builds whenever the runtime
 * declares the name only as templates or with other parameter types, and C++
 * overload resolution then picks between the two at each call. It fails when
 * the runtime declares the name as something other than a function (`IEC_INT`)
 * or as a non-template function with the same parameter types (`ADD_TIME`):
 * a redefinition, an "ambiguating new declaration", or an ambiguous call.
 * Only those are emitted under a C++ name of their own.
 *
 * `tests/integration/runtime-signatures.test.ts` re-derives both lists with
 * g++ and fails when they drift.
 */

/** Upper-case runtime names at namespace scope that are not functions: types, class templates, macros. */
export const RUNTIME_NON_FUNCTION_NAMES: ReadonlySet<string> = new Set([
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
  "NULL",
  "STRING",
  "STRUCPP_DEBUG_FLASH",
  "WSTRING",
]);

/**
 * The parameter lists of the runtime's non-template functions whose
 * parameters are all IEC types, by upper-case name: each list is the C++
 * parameter types joined by commas, as {@link cppParameterType} spells them.
 */
export const RUNTIME_FIXED_SIGNATURES: ReadonlyMap<string, readonly string[]> =
  new Map<string, readonly string[]>([
    ["ABS_TIME", ["IEC_TIME"]],
    ["ADD_DT", ["IEC_DT,IEC_TIME"]],
    ["ADD_TIME", ["IEC_TIME,IEC_TIME"]],
    ["ADD_TOD", ["IEC_TOD,IEC_TIME"]],
    ["CONCAT_DATE_TOD", ["IEC_DATE,IEC_TOD"]],
    ["DATE_OF_DT", ["IEC_DT"]],
    ["DATE_TO_DAYS", ["IEC_DATE"]],
    ["DATE_TO_NS", ["IEC_DATE"]],
    ["DATE_TO_SECONDS", ["IEC_DATE"]],
    ["DIFF_DATE", ["IEC_DATE,IEC_DATE"]],
    ["DIFF_DT", ["IEC_DT,IEC_DT"]],
    ["DIFF_TOD", ["IEC_TOD,IEC_TOD"]],
    ["DIVTIME", ["IEC_TIME,IEC_TIME"]],
    ["DT_TO_MS", ["IEC_DT"]],
    ["DT_TO_NS", ["IEC_DT"]],
    ["DT_TO_SECONDS", ["IEC_DT"]],
    ["EQ_DATE", ["IEC_DATE,IEC_DATE"]],
    ["EQ_DT", ["IEC_DT,IEC_DT"]],
    ["EQ_TIME", ["IEC_TIME,IEC_TIME"]],
    ["EQ_TOD", ["IEC_TOD,IEC_TOD"]],
    ["GE_DATE", ["IEC_DATE,IEC_DATE"]],
    ["GE_DT", ["IEC_DT,IEC_DT"]],
    ["GE_TIME", ["IEC_TIME,IEC_TIME"]],
    ["GE_TOD", ["IEC_TOD,IEC_TOD"]],
    ["GT_DATE", ["IEC_DATE,IEC_DATE"]],
    ["GT_DT", ["IEC_DT,IEC_DT"]],
    ["GT_TIME", ["IEC_TIME,IEC_TIME"]],
    ["GT_TOD", ["IEC_TOD,IEC_TOD"]],
    ["LE_DATE", ["IEC_DATE,IEC_DATE"]],
    ["LE_DT", ["IEC_DT,IEC_DT"]],
    ["LE_TIME", ["IEC_TIME,IEC_TIME"]],
    ["LE_TOD", ["IEC_TOD,IEC_TOD"]],
    ["LT_DATE", ["IEC_DATE,IEC_DATE"]],
    ["LT_DT", ["IEC_DT,IEC_DT"]],
    ["LT_TIME", ["IEC_TIME,IEC_TIME"]],
    ["LT_TOD", ["IEC_TOD,IEC_TOD"]],
    ["NE_DATE", ["IEC_DATE,IEC_DATE"]],
    ["NE_DT", ["IEC_DT,IEC_DT"]],
    ["NE_TIME", ["IEC_TIME,IEC_TIME"]],
    ["NE_TOD", ["IEC_TOD,IEC_TOD"]],
    ["SUB_DT", ["IEC_DT,IEC_TIME"]],
    ["SUB_TIME", ["IEC_TIME,IEC_TIME"]],
    ["SUB_TOD", ["IEC_TOD,IEC_TIME"]],
    ["TIME_AS_NS", ["IEC_TIME"]],
    ["TIME_TO_D", ["IEC_TIME"]],
    ["TIME_TO_H", ["IEC_TIME"]],
    ["TIME_TO_M", ["IEC_TIME"]],
    ["TIME_TO_MS", ["IEC_TIME"]],
    ["TIME_TO_NS", ["IEC_TIME"]],
    ["TIME_TO_S", ["IEC_TIME"]],
    ["TIME_TO_US", ["IEC_TIME"]],
    ["TOD_OF_DT", ["IEC_DT"]],
    ["TOD_TO_MS", ["IEC_TOD"]],
    ["TOD_TO_NS", ["IEC_TOD"]],
    ["TO_CHAR", ["IEC_WCHAR"]],
    ["TO_LDATE", ["IEC_DATE"]],
    ["TO_LDT", ["IEC_DT"]],
    ["TO_LTIME", ["IEC_TIME"]],
    ["TO_LTOD", ["IEC_TOD"]],
    ["TO_STRING", ["IECVar<bool>", "IEC_CHAR", "IEC_WCHAR"]],
    ["TO_WCHAR", ["IEC_CHAR"]],
    ["TO_WSTRING", ["IEC_CHAR", "IEC_WCHAR"]],
  ]);

/**
 * A C++ parameter type as the signature lists spell it: without `strucpp::`,
 * `const` and `&`, and with no space around `*`.
 */
export function cppParameterType(text: string): string {
  return text
    .replace(/strucpp::/g, "")
    .replace(/\bconst\s+/g, "")
    .replace(/&/g, "")
    .replace(/\s+/g, " ")
    .replace(/ ?\* ?/g, "*")
    .trim();
}

/** The parameters of a C++ parameter list split at its top-level commas. */
export function splitCppParameters(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "<" || ch === "(") depth++;
    if (ch === ">" || ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "") parts.push(current);
  return parts;
}

/**
 * True when a namespace-scope FUNCTION `name` with these C++ parameter types
 * (spelled by {@link cppParameterType}) does not build beside the runtime.
 */
export function conflictsWithRuntime(
  name: string,
  parameterTypes: readonly string[],
): boolean {
  const upper = name.toUpperCase();
  if (RUNTIME_NON_FUNCTION_NAMES.has(upper)) return true;
  const joined = parameterTypes.join(",");
  return RUNTIME_FIXED_SIGNATURES.get(upper)?.includes(joined) === true;
}
