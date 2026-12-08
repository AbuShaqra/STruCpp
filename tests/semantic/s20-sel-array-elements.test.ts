// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 83: SEL/MUX of ARRAYs (inline or named) whose elements differ in
 * STRING length or pointer target is refused as ARRAYs of other element
 * type are; elements of one C++ type (same length, STRING beside
 * STRING(254), same target) stay accepted.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const PRELUDE = `TYPE AS10 : ARRAY[0..2] OF STRING(10); END_TYPE
TYPE AS20 : ARRAY[0..2] OF STRING(20); END_TYPE
TYPE ASD : ARRAY[0..2] OF STRING; END_TYPE
TYPE API : ARRAY[0..2] OF POINTER TO INT; END_TYPE
TYPE APD : ARRAY[0..2] OF POINTER TO DINT; END_TYPE
TYPE ARI : ARRAY[0..2] OF REF_TO INT; END_TYPE
TYPE ARD : ARRAY[0..2] OF REF_TO DINT; END_TYPE
TYPE APL : API; END_TYPE
TYPE APS : ARRAY[0..2] OF POINTER TO STRING(10); END_TYPE
TYPE APSD : ARRAY[0..2] OF POINTER TO STRING; END_TYPE
TYPE ST : STRUCT a : ARRAY[0..2] OF STRING(10); b : ARRAY[0..2] OF STRING(20); END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT L : INT := 10; END_VAR
PROGRAM Main
VAR c : BOOL; k : INT; s : ST;
  as10 : ARRAY[0..2] OF STRING(10); as10b : ARRAY[0..2] OF STRING(10); is20 : ARRAY[0..2] OF STRING(20);
  isd : ARRAY[0..2] OF STRING; is80 : ARRAY[0..2] OF STRING(80); is254 : ARRAY[0..2] OF STRING(254);
  iw10 : ARRAY[0..2] OF WSTRING(10); iw20 : ARRAY[0..2] OF WSTRING(20);
  iwd : ARRAY[0..2] OF WSTRING; iw254 : ARRAY[0..2] OF WSTRING(254); il : ARRAY[0..2] OF STRING(L);
  na10 : AS10; na20 : AS20; nad : ASD;
  ipi : ARRAY[0..2] OF POINTER TO INT; ipi2 : ARRAY[0..2] OF POINTER TO INT;
  ipd : ARRAY[0..2] OF POINTER TO DINT; ipp : ARRAY[0..2] OF POINTER TO POINTER TO INT;
  iri : ARRAY[0..2] OF REF_TO INT; ird : ARRAY[0..2] OF REF_TO DINT;
  ps10 : ARRAY[0..2] OF POINTER TO STRING(10); ps20 : ARRAY[0..2] OF POINTER TO STRING(20);
  psd : ARRAY[0..2] OF POINTER TO STRING; ps254 : ARRAY[0..2] OF POINTER TO STRING(254);
  npi : API; npd : APD; nri : ARI; nrd : ARD; npl : APL; nps : APS; npsd : APSD;
END_VAR
`;

/** The statement under test is on the line after the prelude. */
const LINE = PRELUDE.split("\n").length;

const errorsOf = (body: string, strict: boolean): string[] =>
  compile(`${PRELUDE}${body}\nEND_PROGRAM`, { strict }).errors.map(
    (e) => `${e.line}:${e.column}: ${e.message}`,
  );

const MIXES = (fn: string): string =>
  `'${fn}' mixes an ARRAY with an ARRAY of other bounds or element type; a selection of an ARRAY takes ARRAYs of its declared type only`;

describe.each([false, true])("S20 item 83 (strict %s)", (strict) => {
  it.each([
    // STRING / WSTRING element length
    ["as10 := SEL(c, as10, is20);", 9, "SEL"],
    ["isd := SEL(c, isd, is80);", 8, "SEL"],
    ["isd := SEL(c, isd, as10);", 8, "SEL"],
    ["iw10 := SEL(c, iw10, iw20);", 9, "SEL"],
    ["as10 := MUX(k, as10, as10b, is20);", 9, "MUX"],
    ["il := SEL(c, il, is80);", 7, "SEL"],
    ["as10 := SEL(c, s.a, s.b);", 9, "SEL"],
    ["as10 := SEL(c, s.a, is20);", 9, "SEL"],
    ["na10 := SEL(c, na10, is20);", 9, "SEL"],
    ["na10 := SEL(c, na10, na20);", 9, "SEL"],
    ["nad := SEL(c, nad, is80);", 8, "SEL"],
    // Pointer / reference element target and levels
    ["ipi := SEL(c, ipi, iri);", 8, "SEL"],
    ["ipi := SEL(c, ipi, ipp);", 8, "SEL"],
    ["ps10 := SEL(c, ps10, ps20);", 9, "SEL"],
    ["npi := SEL(c, npi, ipd);", 8, "SEL"],
    ["npi := SEL(c, npi, npd);", 8, "SEL"],
    ["nri := SEL(c, nri, nrd);", 8, "SEL"],
    ["npl := SEL(c, npl, npd);", 8, "SEL"],
    ["ps10 := SEL(c, nps, ps20);", 9, "SEL"],
    ["psd := SEL(c, npsd, ps10);", 8, "SEL"],
    ["npi := MUX(k, npi, ipi, npd);", 8, "MUX"],
  ])("refuses %s", (body, col, fn) => {
    expect(errorsOf(body, strict)).toEqual([`${LINE}:${col}: ${MIXES(fn)}`]);
  });

  it.each([
    "as10 := SEL(c, as10, as10b);",
    "isd := SEL(c, isd, is254);",
    "iwd := SEL(c, iwd, iw254);",
    "il := SEL(c, il, as10);",
    "as10 := SEL(c, s.a, as10);",
    "na10 := SEL(c, na10, as10);",
    "nad := SEL(c, nad, isd);",
    "nad := SEL(c, nad, is254);",
    "as10 := MUX(k, as10, na10, s.a);",
    "ipi := SEL(c, ipi, ipi2);",
    "npi := SEL(c, npi, ipi);",
    "nri := SEL(c, nri, iri);",
    "npl := SEL(c, npl, ipi);",
    "ps10 := SEL(c, ps10, nps);",
    "psd := SEL(c, psd, ps254);",
    "psd := SEL(c, npsd, ps254);",
    "ipi := MUX(k, ipi, npi, npl);",
  ])("accepts %s", (body) => {
    expect(errorsOf(body, strict)).toEqual([]);
  });
});
