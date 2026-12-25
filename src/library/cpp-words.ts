// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Which words of the generated C++ can name a declaration of a library. */

/** The upper-case `IEC_` names of the runtime headers; `IEC_ENUM<E>` is not the wrapper of a type ENUM. */
export const RUNTIME_IEC_NAMES: ReadonlySet<string> = new Set([
  "IEC_ARRAY_1D",
  "IEC_ARRAY_2D",
  "IEC_ARRAY_3D",
  "IEC_BOOL",
  "IEC_BYTE",
  "IEC_CHAR",
  "IEC_DATE",
  "IEC_DATE_AND_TIME",
  "IEC_DINT",
  "IEC_DT",
  "IEC_DWORD",
  "IEC_ENUM",
  "IEC_INOUT",
  "IEC_INT",
  "IEC_ITF",
  "IEC_KIND_DATE",
  "IEC_KIND_DT",
  "IEC_KIND_TIME",
  "IEC_KIND_TOD",
  "IEC_LDATE",
  "IEC_LDT",
  "IEC_LINT",
  "IEC_LONG_DATE_AND_TIME",
  "IEC_LONG_TIME_OF_DAY",
  "IEC_LREAL",
  "IEC_LTIME",
  "IEC_LTOD",
  "IEC_LWORD",
  "IEC_NS_PER_DAY",
  "IEC_NULL",
  "IEC_RANGE_CHECK",
  "IEC_RAW",
  "IEC_REAL",
  "IEC_REFERENCE_TO",
  "IEC_REF_TO",
  "IEC_SECONDS_PER_DAY",
  "IEC_SINT",
  "IEC_SIZEOF",
  "IEC_STRING",
  "IEC_SUBRANGE",
  "IEC_TIME",
  "IEC_TIME_OF_DAY",
  "IEC_TOD",
  "IEC_UDINT",
  "IEC_UINT",
  "IEC_ULINT",
  "IEC_USINT",
  "IEC_WCHAR",
  "IEC_WORD",
  "IEC_WSTRING",
  "IEC_XWORD",
  "IEC___SYSTEM_ANYTYPE",
  "IEC___SYSTEM_TYPE_CLASS",
]);

/**
 * Whether `word` of the generated C++ is C++'s own or the runtime's: codegen
 * writes a declared name in upper case, so one in lower case (`enum`, `std`,
 * `int32_t`) and `IEC_Ptr` name no declaration.
 */
export function isRuntimeWord(word: string): boolean {
  return (
    !/[A-Z]/.test(word) ||
    RUNTIME_IEC_NAMES.has(word) ||
    (word.startsWith("IEC_") && /[a-z]/.test(word))
  );
}
