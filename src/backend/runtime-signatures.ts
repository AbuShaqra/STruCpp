// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The runtime names at namespace scope that are not functions (`IEC_INT`).
 *
 * `tests/integration/runtime-signatures.test.ts` re-derives the list with g++
 * and fails when it drifts.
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
