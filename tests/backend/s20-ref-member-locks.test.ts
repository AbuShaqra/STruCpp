// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Codegen of an access through a `REFERENCE TO` member (`ls.r`, `gs.ri.arr[i]`)
 * in a unit that binds references into CONFIGURATION globals: the target is
 * reached under the lock of the global it is bound into, an index reading a
 * shared global is read before that lock, `ADR` takes the target itself, and
 * a reference to an FB is reached in place.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const SOURCE = `TYPE TIN : STRUCT a : DINT; arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
TYPE TGS : STRUCT n : INT; r : REFERENCE TO DINT; ri : REFERENCE TO TIN; rf : REFERENCE TO FBX; END_STRUCT END_TYPE
FUNCTION_BLOCK FBX
VAR_INPUT k : DINT; END_VAR
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : DINT; gin : TIN; gs : TGS; gs2 : TGS; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : DINT; gin : TIN; gs : TGS; gs2 : TGS; END_VAR
VAR ls : TGS; lr : REFERENCE TO DINT; x : DINT; p : POINTER TO DINT; f : FBX; END_VAR
gs.ri REF= gin;
ls.ri REF= gin;
ls.r REF= g;
lr REF= g;
ls.rf REF= f;
ls.ri.arr[gs2.n] := 1;
x := ls.ri.a;
p := ADR(ls.r);
p := ADR(lr);
ls.rf.k := 4;
END_PROGRAM
`;

describe("S20 item 72: member reference accesses take the target's lock", () => {
  const r = compile(SOURCE, { headerFileName: "generated.hpp" });

  it("compiles", () => {
    expect(r.errors).toEqual([]);
  });

  it("reads an index taking another lock before the target's", () => {
    expect(r.cppCode).toMatch(
      /const auto (__gri_\d+) = strucpp::iec_snapshot\(GS2->with_lock\(\[&\]\(auto\* __glk\)\{ return \(\*__glk\)\.N; \}\)\);\s*\{\s*auto (__gwv_\d+) = 1;\s*strucpp::iec_ref_lock\(LS\.RI, "ls\.ri", strucpp::iec_site\{"PA", 21\}, \[&\]\(auto\* __glk\)\{ strucpp::iec_at\(\(\*__glk\)\.ARR, strucpp::iec_site\{"PA", 21\}, \1\) = \2; \}\);/,
    );
  });

  it("reads a member of the target under its lock", () => {
    expect(r.cppCode).toContain(
      'X = strucpp::iec_ref_lock(LS.RI, "ls.ri", strucpp::iec_site{"PA", 22}, [&](auto* __glk){ return (*__glk).A; });',
    );
  });

  it("takes the address of the target itself", () => {
    expect(r.cppCode).toContain(
      'P = &(strucpp::iec_ref(LS.R, "ls.R", strucpp::iec_site{"PA", 23}));',
    );
    expect(r.cppCode).toContain(
      'P = &(strucpp::iec_ref(LR, "lr", strucpp::iec_site{"PA", 24}));',
    );
  });

  it("reaches a referenced FB in place", () => {
    expect(r.cppCode).not.toMatch(/iec_ref_(lock|store|read)\(LS\.RF/);
  });
});
