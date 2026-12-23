// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 93: the C++ of an ANY input. The FUNCTION takes `__SYSTEM_ANYTYPE`
 * (declared by the runtime, iec_any.hpp, never emitted); a variable argument
 * is described in place (`strucpp::iec_any`), and a descriptor given to an
 * ANY input is passed on as it is.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const SOURCE = `FUNCTION F_Any : DINT
VAR_INPUT v : ANY; END_VAR
VAR pr : POINTER TO LREAL; END_VAR
IF v.typeclass = __SYSTEM.TYPE_CLASS.TYPE_LREAL THEN pr := v.pvalue; END_IF;
F_Any := v.diSize;
END_FUNCTION
FUNCTION F_Num : DINT
VAR_INPUT n : ANY_NUM; END_VAR
F_Num := F_Any(n);
END_FUNCTION
PROGRAM Main
VAR i : INT; l : LREAL; s : STRING(10); k : DINT; END_VAR
k := F_Any(i);
k := F_Num(n := l);
k := F_Any(s);
END_PROGRAM`;

describe("S20 item 93: ANY inputs in C++", () => {
  const result = compile(SOURCE);

  it("compiles", () => {
    expect(result.errors).toEqual([]);
  });

  it("types the input as the runtime's descriptor and never emits it", () => {
    expect(result.headerCode).toContain("IEC_DINT F_ANY(__SYSTEM_ANYTYPE V);");
    expect(result.headerCode).not.toContain(
      "struct STRUCPP_MAY_ALIAS __SYSTEM_ANYTYPE",
    );
    expect(result.headerCode).not.toContain("enum class __SYSTEM_TYPE_CLASS");
    expect(result.cppCode).toContain(
      "if (V.TYPECLASS == __SYSTEM_TYPE_CLASS::TYPE_LREAL) {",
    );
    expect(result.cppCode).toContain("PR = V.PVALUE;");
  });

  it("describes each variable in place", () => {
    for (const call of [
      "K = F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, I));",
      "K = F_NUM(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_LREAL, L));",
      "K = F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_STRING, S));",
    ]) {
      expect(result.cppCode).toContain(call);
    }
  });

  it("passes a descriptor on to an ANY input", () => {
    expect(result.cppCode).toContain("F_NUM_result = F_ANY(N);");
  });

  it("gives a FUNCTION's or METHOD's own result, and a member or dereference of it, its type class", () => {
    const own = compile(`FUNCTION W : DWORD
VAR_INPUT v : ANY; END_VAR
W := TO_DWORD(v.typeclass);
END_FUNCTION
FUNCTION_BLOCK FB
VAR r : DWORD; END_VAR
METHOD M : LINT
r := W(M);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F_Self : REAL
VAR x : DWORD; END_VAR
x := W(F_Self);
END_FUNCTION
TYPE S2 : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION F_S : S2
VAR y : DWORD; END_VAR
y := W(F_S.a);
END_FUNCTION
FUNCTION F_P : POINTER TO LREAL
VAR z : DWORD; END_VAR
z := W(F_P^);
END_FUNCTION`);
    expect(own.errors).toEqual([]);
    expect(own.cppCode).toContain(
      "R = W(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_LINT, M_result));",
    );
    expect(own.cppCode).toContain(
      "X = W(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REAL, F_SELF_result));",
    );
    expect(own.cppCode).toContain(
      "Y = W(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, F_S_result.A));",
    );
    expect(own.cppCode).toMatch(
      /Z = W\(strucpp::iec_any\(__SYSTEM_TYPE_CLASS::TYPE_LREAL, strucpp::iec_pointee_var\(\(\*.*F_P_result.*\)\)\)\);/,
    );
    expect(own.cppCode).not.toContain("TYPE_NONE");
  });

  // Byte-identical C++ for such programs is checked by the corpus compare (HANDOFF item 93)
  it("adds nothing to a program without a generic input", () => {
    const plain = compile(`PROGRAM Main
VAR i : INT; END_VAR
i := ABS(i);
END_PROGRAM`);
    expect(plain.errors).toEqual([]);
    expect(plain.headerCode).not.toContain("__SYSTEM");
    expect(plain.cppCode).not.toContain("__SYSTEM");
  });
});
