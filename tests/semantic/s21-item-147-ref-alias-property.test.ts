// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 147: property reads and setters through a REFERENCE TO an FB or
 * an alias of one resolve the property name and accessors.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const TYPES = `FUNCTION_BLOCK Base
PROPERTY BP : DINT
GET
BP := 3;
END_GET
SET
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBX EXTENDS Base
VAR n : DINT; END_VAR
PROPERTY P : DINT
GET
P := n;
END_GET
SET
n := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE FBXA : FBX; END_TYPE
TYPE RFB : REFERENCE TO FBXA; END_TYPE
TYPE RFB2 : REFERENCE TO FBX; END_TYPE
TYPE Wrap : STRUCT r : RFB; END_STRUCT END_TYPE
`;

describe("S21 item 147: properties through references to TYPE aliases", () => {
  it("reads and writes properties through direct and aliased references", () => {
    const r = compile(
      `${TYPES}PROGRAM Main
VAR f : FBX; r : REFERENCE TO FBX; ra : RFB; rb : RFB2; n : DINT; END_VAR
r REF= f;
ra REF= f;
rb REF= f;
n := r.P + ra.P + rb.P + r.BP + ra.BP;
r.P := 7;
ra.P := 8;
rb.P := 9;
r.BP := 10;
ra.BP := 11;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(".get_P()");
    expect(r.cppCode).toContain(".set_P(7)");
    expect(r.cppCode).toContain(".set_P(8)");
    expect(r.cppCode).toContain(".set_P(9)");
    expect(r.cppCode).toContain(".set_BP(10)");
    expect(r.cppCode).toContain(".set_BP(11)");
    expect(r.cppCode).not.toMatch(/get_[BP]\(\)\s*=/);
  });

  it("resolves alias reference properties inside FB methods and members", () => {
    const r = compile(
      `${TYPES}FUNCTION_BLOCK Holder
VAR target : FBX; rr : RFB; w : Wrap; out : DINT; END_VAR
METHOD M : DINT
rr REF= target;
w.r REF= target;
rr.P := 4;
THIS.w.r.P := 5;
out := THIS.rr.P + THIS.w.r.P;
M := out;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : Holder; n : DINT; END_VAR
h();
n := h.M();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toMatch(/iec_ref\(RR, "rr",[^)]*\)\.set_P\(4\)/);
    expect(r.cppCode).toMatch(/iec_ref\(this->W\.R, "r",[^)]*\)\.set_P\(5\)/);
    expect(r.cppCode).not.toContain("this->W.R.set_P");
    expect(r.cppCode).not.toContain("this->W.R.get_P");
    expect(r.cppCode).not.toMatch(/get_P\(\)\s*=/);
  });

  it("wraps alias reference members and arrays, and follows an alias base", () => {
    const r = compile(
      `${TYPES}FUNCTION_BLOCK Child EXTENDS FBXA
END_FUNCTION_BLOCK
TYPE RCH : REFERENCE TO Child; END_TYPE
TYPE ARR : ARRAY[0..1] OF RCH; END_TYPE
PROGRAM Main
VAR f : FBX; w : Wrap; a : ARR; c : Child; rc : RCH; n : DINT; END_VAR
w.r REF= f;
w.r.P := 5;
a[0] REF= c;
a[0].BP := 3;
rc REF= c;
rc.BP := 7;
n := w.r.P + a[0].BP + rc.BP + c.BP;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain('iec_ref(W.R, "w.r",');
    expect(r.cppCode).toContain("iec_ref(strucpp::iec_at(A,");
    expect(r.cppCode).toContain('iec_ref(RC, "rc",');
    expect(r.cppCode).toContain("set_BP(7)");
    expect(r.cppCode).toContain("C.get_BP()");
    expect(r.cppCode).not.toMatch(/get_[BP]\(\)\s*=/);
  });

  it("resolves a library FB's property through an alias reference", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LFB
VAR n : DINT; END_VAR
PROPERTY P : DINT
GET
P := n;
END_GET
SET
n := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK`,
          fileName: "lib.st",
        },
      ],
      { name: "LProp", version: "1.0.0", namespace: "lprop" },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `TYPE RFB : REFERENCE TO LFB; END_TYPE
PROGRAM Main
VAR f : LFB; r : RFB; n : DINT; END_VAR
r REF= f;
r.P := 8;
n := r.P;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [lib.archive] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(".set_P(8)");
    expect(r.cppCode).toContain(".get_P()");
  });

  it("writes THIS and SUPER array element alias reference properties", () => {
    const r = compile(
      `FUNCTION_BLOCK FBX
VAR n : DINT; END_VAR
PROPERTY P : DINT
GET
P := n;
END_GET
SET
n := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE FBXX : FBX; END_TYPE
TYPE RFB : REFERENCE TO FBXX; END_TYPE
TYPE ARRF : ARRAY[0..1] OF RFB; END_TYPE
FUNCTION_BLOCK Base
VAR arr : ARRF; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder EXTENDS Base
VAR target : FBX; out : DINT; END_VAR
METHOD M : DINT
arr[0] REF= target;
THIS.arr[0].P := 6;
SUPER.arr[0].P := 7;
out := THIS.arr[0].P + SUPER.arr[0].P;
M := out;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : Holder; n : DINT; END_VAR
h();
n := h.M();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("iec_ref(strucpp::iec_at((*this).ARR,");
    expect(r.cppCode).toContain(".set_P(6)");
    expect(r.cppCode).toContain(
      "iec_ref(strucpp::iec_at(static_cast<BASE&>(*this).ARR,",
    );
    expect(r.cppCode).toContain(".set_P(7)");
    expect(r.cppCode).not.toMatch(/get_P\(\)\s*=/);
  });
});
