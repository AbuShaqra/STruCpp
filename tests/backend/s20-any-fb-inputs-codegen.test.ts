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

describe("S20 item 95 review: a shared global given to an ANY input", () => {
  const source = `CONFIGURATION Cfg
VAR_GLOBAL n : DINT; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
FUNCTION FN : DINT
VAR_INPUT a : ANY; END_VAR
FN := a.diSize;
END_FUNCTION
FUNCTION_BLOCK FB_P
VAR_INPUT v : ANY; END_VAR
END_FUNCTION_BLOCK
PROGRAM PA
VAR_EXTERNAL n : DINT; END_VAR
VAR fb : FB_P; z : DINT; p : POINTER TO DINT; END_VAR
z := FN(n);
fb(v := n);
p := ADR(n);
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL n : DINT; END_VAR
n := n + 1;
END_PROGRAM`;
  const result = compile(source);

  it("describes its storage, as ADR takes it, not a copy", () => {
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain(
      "Z = FN(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_DINT, N->value));",
    );
    expect(result.cppCode).toContain(
      "FB.V = strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_DINT, N->value);",
    );
    expect(result.cppCode).toContain("P = &(N->value);");
    expect(result.cppCode).not.toContain("N->read())");
  });

  it("warns, as ADR does, that the access is not serialized by the global's lock", () => {
    const race = (what: string): string =>
      `${what} of the shared global 'n': in a build with STRUCPP_THREADED, accesses through the result are not serialized by the global's lock, so another task using 'n' at the same time races with them`;
    const warnings = result.warnings.map((w) => `${w.line} ${w.message}`);
    expect(warnings).toContain(
      `20 ${race("The address passed to ANY input 'a'")}`,
    );
    expect(warnings).toContain(
      `21 ${race("The address passed to ANY input 'v'")}`,
    );
    expect(warnings).toContain(`22 ${race("ADR")}`);
  });
});
