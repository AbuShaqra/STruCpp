// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 146: ANY arguments and member access follow TYPE aliases of
 * REFERENCE TO, including member references typed through an alias.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const TYPES = `TYPE RD : STRUCT x : DINT; END_STRUCT END_TYPE
TYPE RR : REFERENCE TO RD; END_TYPE
TYPE RR2 : RR; END_TYPE
TYPE SR : STRUCT r : RR; END_STRUCT END_TYPE
TYPE SR2 : STRUCT r : RR2; END_STRUCT END_TYPE
TYPE AR : ARRAY[0..1] OF INT; END_TYPE
TYPE RA : REFERENCE TO AR; END_TYPE
FUNCTION FW : DINT
VAR_INPUT v : ANY; END_VAR
FW := 0;
END_FUNCTION
`;

const config = `CONFIGURATION Config0
VAR_GLOBAL gd : RD; ga : AR; g : DINT; END_VAR
RESOURCE R0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION`;

describe("S21 item 146: alias reference types in ANY and member checks", () => {
  it("passes a REFERENCE TO alias to an ANY input", () => {
    const r = compile(
      `${TYPES}TYPE R : REFERENCE TO DINT; END_TYPE
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR rg : R; n : DINT; END_VAR
rg REF= g;
n := FW(rg);
END_PROGRAM
${config}`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, strucpp::iec_ref(RG,",
    );
  });

  it("resolves member access through an alias reference member", () => {
    const r = compile(
      `${TYPES}PROGRAM Main
VAR_EXTERNAL gd : RD; END_VAR
VAR s : SR; s2 : SR2; n : DINT; END_VAR
s.r REF= gd;
s2.r REF= gd;
n := FW(s.r.x) + FW(s2.r.x);
END_PROGRAM
${config}`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      'iec_any(__SYSTEM_TYPE_CLASS::TYPE_DINT, strucpp::iec_ref(S.R, "s.r",',
    );
    expect(r.cppCode).toContain(
      'iec_any(__SYSTEM_TYPE_CLASS::TYPE_DINT, strucpp::iec_ref(S2.R, "s2.r",',
    );
  });

  it("accepts alias references in function inputs, FB methods and alias chains", () => {
    const r = compile(
      `${TYPES}FUNCTION FF : DINT
VAR_INPUT rg : RR2; s : SR2; END_VAR
FF := FW(rg) + FW(s.r.x) + FW(rg.x);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_EXTERNAL gd : RD; ga : AR; END_VAR
VAR s : SR; ra : RA; n : DINT; END_VAR
METHOD M : DINT
s.r REF= gd;
ra REF= ga;
M := FW(s.r.x) + FW(THIS.s.r.x) + FW(ra) + FW(ra[0]);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL gd : RD; END_VAR
VAR f : FB; s : SR; n : DINT; END_VAR
s.r REF= gd;
n := FW(s.r) + FW(s.r.x) + f.M();
END_PROGRAM
${config}`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, strucpp::iec_ref(S.R,",
    );
    expect(r.cppCode).toContain(
      "iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, strucpp::iec_ref(RA_",
    );
    expect(r.cppCode).toContain("iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT,");
  });
});
