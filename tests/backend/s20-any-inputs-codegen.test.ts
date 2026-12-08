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

  it("leaves a program without a generic input as it was", () => {
    const plain = compile(`PROGRAM Main
VAR i : INT; END_VAR
i := ABS(i);
END_PROGRAM`);
    expect(plain.errors).toEqual([]);
    expect(plain.headerCode).not.toContain("__SYSTEM");
    expect(plain.cppCode).not.toContain("__SYSTEM");
  });
});
