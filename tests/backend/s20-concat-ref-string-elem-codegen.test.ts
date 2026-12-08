// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A literal beside a dereferenced array element (`ar[i]^`) in a generic string
 * function is cast to the element's type, never to the array type's name.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const cpp = (types: string, vars: string, body: string): string => {
  const r = compile(`${types}
PROGRAM MAIN
VAR ${vars} i : INT; s : STRING(40); w : WSTRING(40); n : INT; END_VAR
${body}
END_PROGRAM`);
  expect(r.errors).toEqual([]);
  return r.cppCode;
};

describe("S20: literal beside a dereferenced array element", () => {
  it.each([
    ["ar : ARRAY[0..2] OF REF_TO STRING(10);", "s := CONCAT(ar[i]^, 'k');"],
    ["ar : ARRAY[0..2] OF REF_TO STRING;", "s := CONCAT('k', ar[i]^);"],
    ["ar : ARRAY[0..2] OF REF_TO STRING(10);", "n := FIND(ar[i]^, 'k');"],
    ["ar : ARRAY[0..2] OF POINTER TO STRING(10);", "s := CONCAT(ar[i]^, 'k');"],
    [
      "ar : ARRAY[0..2, 0..1] OF REF_TO STRING(10);",
      "s := CONCAT(ar[i, 0]^, 'k');",
    ],
  ])("%s %s casts to IEC_STRING", (vars, body) => {
    const code = cpp("", vars, body);
    expect(code).toContain('static_cast<IEC_STRING>("k")');
    expect(code).not.toContain("IEC___INLINE_ARRAY_");
  });

  it("casts a WSTRING literal to IEC_WSTRING", () => {
    const code = cpp(
      "",
      "ar : ARRAY[0..2] OF REF_TO WSTRING(10);",
      'w := CONCAT(ar[i]^, "k");',
    );
    expect(code).toContain('static_cast<IEC_WSTRING>(u"k")');
  });

  it("reaches the element of a named array type and a STRUCT field array", () => {
    const code = cpp(
      `TYPE TArr : ARRAY[0..2] OF REF_TO STRING(10); END_TYPE
TYPE TSt : STRUCT ar : ARRAY[0..2] OF REF_TO STRING(10); END_STRUCT END_TYPE`,
      "na : TArr; st : TSt;",
      "s := CONCAT(na[i]^, 'n'); s := CONCAT(st.ar[i]^, 's');",
    );
    expect(code).toContain('static_cast<IEC_STRING>("n")');
    expect(code).toContain('static_cast<IEC_STRING>("s")');
    expect(code).not.toContain("IEC_TARR>");
  });
});
