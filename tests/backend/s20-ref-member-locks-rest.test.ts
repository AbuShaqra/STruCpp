// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Codegen of the rest of the `REFERENCE TO` member locks, in a unit that
 * binds references into CONFIGURATION globals: a member reference reached
 * twice in a statement or condition reads its binding once (`__grb_`); a
 * reference inside another's target (`ls.ri.r2`) is read, stored and
 * rebound under the lock of the global it lives in; `THIS.r` / `SUPER.rb`
 * take the target's lock; and a callee whose local, input or instance
 * member holds such a reference is called before a target's lock.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const SOURCE = `TYPE TIN : STRUCT a : DINT; r2 : REFERENCE TO DINT; END_STRUCT END_TYPE
TYPE TGS : STRUCT n : INT; r : REFERENCE TO DINT; ri : REFERENCE TO TIN; arr : ARRAY[0..1] OF DINT; END_STRUCT END_TYPE
TYPE THOLD : STRUCT inner : ARRAY[0..1] OF TGS; END_STRUCT END_TYPE
FUNCTION FLocal : INT
VAR h : THOLD; END_VAR VAR_EXTERNAL g : DINT; END_VAR h.inner[0].r REF= g;
FLocal := 0;
END_FUNCTION
FUNCTION FPlain : INT
VAR k : INT; END_VAR
FPlain := k;
END_FUNCTION
FUNCTION_BLOCK FBH
VAR hs : TGS; END_VAR VAR_EXTERNAL g : DINT; END_VAR
METHOD Get : INT
Get := 0; hs.r REF= g;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB0
VAR_INPUT rb : REFERENCE TO DINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB1 EXTENDS FB0
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR x : DINT; END_VAR
THIS.r := 5;
x := SUPER.rb;
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : DINT; g2 : DINT; gin : TIN; gs : TGS; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : DINT; g2 : DINT; gin : TIN; gs : TGS; END_VAR
VAR ls : TGS; x : DINT; fh : FBH; f : FB1; END_VAR f(r := g, rb := g);
gs.r REF= g;
ls.ri REF= gin;
ls.ri.r2 REF= g2;
x := gs.r * gs.r;
x := ls.ri.r2;
ls.ri.r2 := 4;
ls.ri.r2 := ls.ri.r2 + 1;
WHILE gs.r < gs.r DO x := 1; END_WHILE;
gs.arr[FLocal()] := 1;
gs.arr[FPlain()] := 2;
gs.arr[fh.Get()] := 3;
x := gs.r;
END_PROGRAM
`;

describe("S20 item 85: the rest of the member reference locks", () => {
  const r = compile(SOURCE, { headerFileName: "generated.hpp" });
  const binding = "GS->with_lock([&](auto* __glk){ return (*__glk).R; })";
  const r2 =
    'strucpp::iec_ref_lock(LS.RI, "ls.ri", strucpp::iec_site{"PA", 41}, [&](auto* __glk){ return (*__glk).R2; })';

  it("compiles", () => {
    expect(r.errors).toEqual([]);
  });

  it("reads a member reference's binding once in a statement", () => {
    expect(r.cppCode).toMatch(
      /auto (__grb_\d+) = GS->with_lock\(\[&\]\(auto\* __glk\)\{ return \(\*__glk\)\.R; \}\);\s*X = strucpp::iec_mul<DINT_t>\(\{strucpp::iec_ref_read\(\1, "gs\.R", strucpp::iec_site\{"PA", 40\}\), strucpp::iec_ref_read\(\1, /,
    );
    // Reached once: read where it stands
    expect(r.cppCode).toContain(
      `X = strucpp::iec_ref_read(${binding}, "gs.R", strucpp::iec_site{"PA", 48});`,
    );
  });

  it("reads it once in a condition, in a lambda", () => {
    expect(r.cppCode).toMatch(
      /while \(\[&\]\(\) \{ auto (__grb_\d+) = GS->with_lock\([^\n]*return strucpp::iec_ref_read\(\1, "gs\.R", [^\n]*\) < strucpp::iec_ref_read\(\1, /,
    );
  });

  it("reaches a reference inside a target under each global's lock", () => {
    expect(r.cppCode).toContain(
      `X = strucpp::iec_ref_read(${r2}, "ls.ri.r2", strucpp::iec_site{"PA", 41});`,
    );
    expect(r.cppCode).toContain(
      'strucpp::iec_ref_store(strucpp::iec_ref_lock(LS.RI, "ls.ri", strucpp::iec_site{"PA", 42}, [&](auto* __glk){ return (*__glk).R2; }), "ls.ri.r2", strucpp::iec_site{"PA", 42}, ',
    );
    // Rebound under gin's lock, the global r2 lives in
    expect(r.cppCode).toContain(
      'strucpp::iec_ref_lock(LS.RI, "ls.ri", strucpp::iec_site{"PA", 39}, [&](auto* __glk){ strucpp::iec_bind_shared((*__glk).R2, G2->value, *G2); });',
    );
    // Reached twice: the inner binding read once
    expect(r.cppCode).toMatch(
      /auto (__grb_\d+) = strucpp::iec_ref_lock\(LS\.RI, "ls\.ri", strucpp::iec_site\{"PA", 43\}, \[&\]\(auto\* __glk\)\{ return \(\*__glk\)\.R2; \}\);\s*\{\s*auto (__gwv_\d+) = strucpp::iec_add<DINT_t>\(\{strucpp::iec_ref_read\(\1, "ls\.ri\.r2", [^\n]*\n\s*strucpp::iec_ref_store\(\1, /,
    );
  });

  it("takes the target's lock for THIS.r and SUPER.rb", () => {
    expect(r.cppCode).toContain(
      'strucpp::iec_ref_store(this->R, "THIS.R", strucpp::iec_site{"FB1", 24}, ',
    );
    expect(r.cppCode).toContain(
      'X = strucpp::iec_ref_read(FB0::RB, "SUPER.rb", strucpp::iec_site{"FB1", 25});',
    );
  });

  it("calls a callee holding a member reference before the target's lock", () => {
    // A FUNCTION's local STRUCT holding one in an ARRAY, an instance's member
    expect(r.cppCode).toMatch(
      /const auto (__gri_\d+) = strucpp::iec_snapshot\(FLOCAL\(\)\);/,
    );
    expect(r.cppCode).toMatch(
      /const auto (__gri_\d+) = strucpp::iec_snapshot\(FH\.GET\(\)\);/i,
    );
    // One holding none stays in place
    expect(r.cppCode).toMatch(
      /GS->with_lock\(\[&\]\(auto\* __glk\)\{ strucpp::iec_at\(\(\*__glk\)\.ARR, strucpp::iec_site\{"PA", 46\}, FPLAIN\(\)\) = /i,
    );
  });
});

const PLAIN = `TYPE TIN : STRUCT a : DINT; r2 : REFERENCE TO DINT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL g2 : DINT := 5; gin : TIN; gr : REFERENCE TO TIN; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g2 : DINT; gin : TIN; gr : REFERENCE TO TIN; END_VAR
VAR lr : REFERENCE TO TIN; x1 : DINT; x2 : DINT; x3 : DINT; END_VAR
lr REF= gin;
gr REF= gin;
gin.r2 REF= g2;
x1 := lr.r2;
lr.r2 := lr.r2 + 1;
gr.r2 := gr.r2 + 10;
x2 := gr.r2 + gr.a;
gr.r2 REF= g2;
lr.r2 REF= g2;
lr.r2.1 := TRUE;
x3 := g2;
END_PROGRAM
`;

describe("S20 item 85: a reference inside a plain reference's target", () => {
  const r = compile(PLAIN, { headerFileName: "generated.hpp" });

  it("compiles", () => {
    expect(r.errors).toEqual([]);
  });

  it("reaches lr.r2 and gr.r2 under the lock of the global r2 lives in, then its target's", () => {
    expect(r.cppCode).toContain(
      'X1 = strucpp::iec_ref_read(strucpp::iec_ref_lock(LR, "lr", strucpp::iec_site{"PA", 15}, [&](auto* __glk){ return (*__glk).R2; }), "lr.r2", strucpp::iec_site{"PA", 15});',
    );
    // gr's binding (item 39), then r2's, read once
    expect(r.cppCode).toMatch(
      /auto (__grb_\d+) = GR->read\(\);\s*auto (__grb_\d+) = strucpp::iec_ref_lock\(\1, "gr", strucpp::iec_site\{"PA", 17\}, \[&\]\(auto\* __glk\)\{ return \(\*__glk\)\.R2; \}\);/,
    );
    expect(r.cppCode).toContain(
      'strucpp::iec_ref_lock(GR->read(), "gr", strucpp::iec_site{"PA", 19}, [&](auto* __glk){ strucpp::iec_bind_shared((*__glk).R2, G2->value, *G2); });',
    );
    // A member of the target that is no reference: as before
    expect(r.cppCode).toContain(
      'strucpp::iec_ref_lock(__grb_5, "gr", strucpp::iec_site{"PA", 18}, [&](auto* __glk){ return (*__glk).A; })',
    );
  });
});
