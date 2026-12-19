// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 81: a REFERENCE TO / REF_TO binds a variable of a STRING or WSTRING
 * alias (`TYPE S10 : STRING(10)`, held as the raw string) through the
 * layout-checked `iec_var_at`, and a variable of an enumeration alias
 * (`TYPE TA : TE`, held as the enumeration's IEC_ENUM_Var) as it is. Another
 * length, another string kind or another type stays refused at analysis.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const HEADER = `TYPE S10 : STRING(10); END_TYPE
TYPE S11 : S10; END_TYPE
TYPE SB : STRING; END_TYPE
TYPE WS : WSTRING; END_TYPE
TYPE TE : (A, B, C); END_TYPE
TYPE TA : TE; END_TYPE
TYPE TB : TA; END_TYPE
TYPE TI : INT; END_TYPE
TYPE MC : CHAR; END_TYPE
TYPE PT : STRUCT x : INT; END_STRUCT END_TYPE
TYPE PA : PT; END_TYPE
FUNCTION FS : INT
VAR_INPUT r : REFERENCE TO S10; END_VAR
FS := LEN(r);
END_FUNCTION
FUNCTION FE : INT
VAR_INPUT r : REFERENCE TO TE; p : REF_TO TA; END_VAR
FE := TO_INT(r);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO WS; e : REFERENCE TO TB; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  s10 : S10; s11 : S11; sb : SB; ws : WS; ta : TA; tb : TB; ti : TI; te : TE;
  mc : MC; pa : PA; fb : FB; n : INT;
  r10 : REFERENCE TO S10; rs10 : REFERENCE TO STRING(10); rs : REFERENCE TO STRING;
  rw : REFERENCE TO WSTRING; re : REFERENCE TO TE; ra : REFERENCE TO TA;
  ri : REFERENCE TO INT; rc : REFERENCE TO CHAR; rp : REFERENCE TO PT;
  p10 : REF_TO S10; ps : REF_TO STRING; pe : REF_TO TE; pa2 : REF_TO TA;
END_VAR
`;

const MODES: [string, CompileOptions][] = [
  ["default", {}],
  ["--strict", { strict: true }],
];

const compileBody = (body: string, options: CompileOptions) =>
  compile(`${HEADER}${body}\nEND_PROGRAM\n`, options);

const errorsOf = (body: string, options: CompileOptions): string[] =>
  compileBody(body, options).errors.map((e) => e.message);

describe.each(MODES)("S20 item 81 (%s)", (_mode, options) => {
  it.each([
    ["REF= of a STRING(n) alias", "r10 REF= s10; rs10 REF= s10;"],
    ["REF= of an alias of a STRING(n) alias", "r10 REF= s11; rs10 REF= s11;"],
    ["REF= of a STRING alias", "rs REF= sb;"],
    ["REF= of a WSTRING alias", "rw REF= ws;"],
    ["REF() of string aliases", "p10 := REF(s10); ps := REF(sb);"],
    ["REF= of an enumeration alias", "re REF= ta; ra REF= ta; ra REF= tb;"],
    ["REF= of the enumeration", "re REF= te; ra REF= te;"],
    ["REF() of enumeration aliases", "pe := REF(ta); pa2 := REF(tb);"],
    ["function inputs", "n := FS(r := s11); n := FE(ta, REF(tb));"],
    ["function block inputs", "fb(r := ws, e := ta);"],
  ])("binds: %s", (_label, body) => {
    expect(errorsOf(body, options)).toEqual([]);
  });

  it("binds a string alias through iec_var_at, an enumeration alias as it is", () => {
    const result = compileBody(
      "r10 REF= s10; ps := REF(sb); re REF= ta; n := FS(s11); fb(r := ws, e := tb);",
      options,
    );
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("R10.bind(strucpp::iec_var_at(S10_));");
    expect(result.cppCode).toContain("PS = strucpp::REF(strucpp::iec_var_at(SB_));");
    expect(result.cppCode).toContain("RE.bind(TA_);");
    expect(result.cppCode).toContain("FS(ref_bind(strucpp::iec_var_at(S11_)))");
    expect(result.cppCode).toContain(
      "FB_.R = ref_bind(strucpp::iec_var_at(WS_));",
    );
    expect(result.cppCode).toContain("FB_.E = ref_bind(TB_);");
  });

  it.each([
    [
      "rs REF= s10;",
      "REFERENCE TO STRING cannot refer to a STRING(10) variable",
    ],
    [
      "rs10 REF= sb;",
      "REFERENCE TO STRING(10) cannot refer to a STRING variable",
    ],
    ["rw REF= sb;", "REFERENCE TO WSTRING cannot refer to a SB variable"],
    ["ri REF= ta;", "REFERENCE TO INT cannot refer to a TA variable"],
    ["re REF= ti;", "REFERENCE TO TE cannot refer to a TI variable"],
    [
      "n := FS(r := sb);",
      "REFERENCE TO STRING(10) cannot refer to a STRING variable",
    ],
  ])("still refuses %s", (body, message) => {
    expect(errorsOf(body, options)).toEqual([message]);
  });

  it("binds a CHAR or STRUCT alias through iec_var_at, the struct as it is", () => {
    const result = compileBody("rc REF= mc; rp REF= pa;", options);
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("RC.bind(strucpp::iec_var_at(MC_));");
    expect(result.cppCode).toContain("RP.bind(PA_);");
  });
});
