// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 95: the C++ of an ANY input of a FUNCTION_BLOCK and of a METHOD.
 * The member or parameter is the runtime's `__SYSTEM_ANYTYPE` (iec_any.hpp);
 * a variable argument is described in place (`strucpp::iec_any`) at a call
 * and at a store into the input, and a descriptor is passed on as it is.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const SOURCE = `INTERFACE I_Size
METHOD Size : DINT
VAR_INPUT a : ANY; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Any IMPLEMENTS I_Size
VAR_INPUT v : ANY_NUM; END_VAR
VAR_OUTPUT o : DINT; END_VAR
METHOD Size : DINT
VAR_INPUT a : ANY; END_VAR
Size := a.diSize;
END_METHOD
o := Size(v);
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB_Any; it : I_Size; i : INT; l : LREAL; s : STRING(10); k : DINT; END_VAR
fb(v := i);
fb.v := l;
fb();
k := fb.Size(a := s);
it := fb;
k := it.Size(k);
END_PROGRAM`;

describe("S20 item 95: ANY inputs of FBs and METHODs in C++", () => {
  const result = compile(SOURCE);

  it("compiles", () => {
    expect(result.errors).toEqual([]);
  });

  it("types the input member and the METHOD parameter as the runtime's descriptor", () => {
    expect(result.headerCode).toMatch(/__SYSTEM_ANYTYPE V\b/);
    expect(result.headerCode).toContain("SIZE(__SYSTEM_ANYTYPE A)");
    expect(result.headerCode).not.toContain(
      "struct STRUCPP_MAY_ALIAS __SYSTEM_ANYTYPE",
    );
  });

  it("describes each variable at a call and at a store", () => {
    for (const line of [
      "FB.V = strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, I);",
      "FB.V = strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_LREAL, L);",
      "K = FB.SIZE(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_STRING, S));",
      "K = itf_ref(IT).SIZE(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_DINT, K));",
    ]) {
      expect(result.cppCode).toContain(line);
    }
  });

  it("passes the block's descriptor on to its METHOD's ANY input", () => {
    expect(result.cppCode).toContain("O = SIZE(V);");
  });
});
