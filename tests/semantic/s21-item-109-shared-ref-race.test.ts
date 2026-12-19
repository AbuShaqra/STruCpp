// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 109: a REFERENCE TO that may be bound to a shared global warns
 * when its address is taken (ADR, REF_LINK, an ANY input argument), as the
 * shared global itself does: the address is the global's storage without its
 * lock.
 */
import { describe, it, expect } from "vitest";
import { compile, analyze } from "../../src/index.js";

type Options = Parameters<typeof compile>[1];

const SOURCE = (tasks: 1 | 2, body: string): string => `FUNCTION FW : DINT
VAR_INPUT v : ANY; END_VAR
FW := 0;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR rg : REFERENCE TO DINT; q : ULINT; p : REF_TO DINT; n : DINT; END_VAR
rg REF= g;
${body}
END_PROGRAM
PROGRAM Other
VAR n : DINT; END_VAR
n := n + 1;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
${tasks === 2 ? "TASK t2(INTERVAL := T#50ms, PRIORITY := 2);\n" : ""}PROGRAM p1 WITH t1 : Main;
${tasks === 2 ? "PROGRAM p2 WITH t2 : Other;\n" : ""}END_RESOURCE
END_CONFIGURATION
`;

const raceWarnings = (src: string, options: Options = {}): string[] => {
  const r = compile(src, options);
  expect(r.errors).toEqual([]);
  return r.warnings
    .map((w) => w.message)
    .filter((m) => m.includes("STRUCPP_THREADED"));
};

describe("S21 item 109: a REFERENCE TO a shared global by address", () => {
  it("warns for ADR, REF_LINK and an ANY argument with two tasks", () => {
    const found = raceWarnings(
      SOURCE(2, "q := ADR(rg); q := REF_LINK(rg); n := FW(rg);"),
    );
    expect(found).toHaveLength(3);
    expect(found[0]).toContain(
      "ADR of the reference 'rg', which may be bound to a shared global",
    );
    expect(found[1]).toContain(
      "REF_LINK of the reference 'rg', which may be bound to a shared global",
    );
    expect(found[2]).toContain(
      "The address passed to ANY input 'v' of the reference 'rg', which may be bound to a shared global",
    );
  });

  it("gives none for one task in an unthreaded build, and warns threaded", () => {
    const body = "q := ADR(rg); n := FW(rg);";
    expect(raceWarnings(SOURCE(1, body))).toEqual([]);
    expect(raceWarnings(SOURCE(1, body), { threaded: true })).toHaveLength(2);
  });

  it("warns for REF, a reference member and an alias of REFERENCE TO", () => {
    const ref = raceWarnings(SOURCE(2, "p := REF(rg);"));
    expect(ref).toHaveLength(1);
    expect(ref[0]).toContain(
      "REF of the reference 'rg', which may be bound to a shared global",
    );
    const member =
      raceWarnings(`TYPE SR : STRUCT r : REFERENCE TO DINT; END_STRUCT END_TYPE
FUNCTION FW : DINT
VAR_INPUT v : ANY; END_VAR
FW := 0;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR s : SR; q : ULINT; n : DINT; END_VAR
s.r REF= g;
q := ADR(s.r);
n := FW(s.r);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`);
    expect(member).toHaveLength(2);
    expect(member[0]).toContain(
      "ADR of the reference 's.r', which may be bound to a shared global",
    );
    expect(member[1]).toContain(
      "The address passed to ANY input 'v' of the reference 's.r', which may be bound to a shared global",
    );
    const aliased = raceWarnings(`TYPE R : REFERENCE TO DINT; END_TYPE
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR rg : R; q : ULINT; END_VAR
rg REF= g;
q := ADR(rg);
q := REF_LINK(rg);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`);
    expect(aliased).toHaveLength(2);
    expect(aliased[0]).toContain("ADR of the reference 'rg'");
    expect(aliased[1]).toContain("REF_LINK of the reference 'rg'");
  });

  it("handles a reference member of an alias type and a field through it", () => {
    const aliasedMember = raceWarnings(
      `TYPE R : REFERENCE TO DINT; END_TYPE
TYPE SR : STRUCT r : R; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR s : SR; q : ULINT; END_VAR
s.r REF= g;
q := ADR(s.r);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`,
    );
    // The address warns; the REF= that binds the reference does not
    expect(aliasedMember).toHaveLength(1);
    expect(aliasedMember[0]).toMatch(
      /^ADR of the reference 's\.[rR]', which may be bound to a shared global/,
    );
    const nested = raceWarnings(`TYPE RD : STRUCT x : DINT; END_STRUCT END_TYPE
TYPE SR : STRUCT r : REFERENCE TO RD; END_STRUCT END_TYPE
FUNCTION FW : DINT
VAR_INPUT v : ANY; END_VAR
FW := 0;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL gd : RD; END_VAR
VAR s : SR; q : ULINT; n : DINT; END_VAR
s.r REF= gd;
q := ADR(s.r.x);
q := REF_LINK(s.r.x);
n := FW(s.r.x);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL gd : RD; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`);
    expect(nested).toHaveLength(3);
    expect(nested[0]).toMatch(
      /^ADR of the reference 's\.r', which may be bound to a shared global/,
    );
    expect(nested[1]).toMatch(/^REF_LINK of the reference 's\.r'/);
    expect(nested[2]).toMatch(
      /^The address passed to ANY input 'v' of the reference 's\.r'/,
    );
    // A REFERENCE TO an FB or interface behind an alias does not warn
    expect(
      raceWarnings(`FUNCTION_BLOCK FB2 VAR x : DINT; END_VAR END_FUNCTION_BLOCK
TYPE RFB : REFERENCE TO FB2; END_TYPE
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR rg : REFERENCE TO DINT; rf : RFB; f : FB2; q : ULINT; END_VAR
rg REF= g;
rf REF= f;
q := ADR(rf);
q := REF_LINK(rf);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`),
    ).toEqual([]);
  });

  it("reports through analyze() what a build reports", () => {
    const result = analyze(SOURCE(2, "q := ADR(rg); n := FW(rg);")) as {
      warnings?: Array<{ message: string }>;
    };
    const found = (result.warnings ?? [])
      .map((w) => w.message)
      .filter((m) => m.includes("may be bound to a shared global"));
    expect(found).toHaveLength(2);
  });

  it("gives none when no reference can bind a shared global", () => {
    const found = raceWarnings(`FUNCTION FW : DINT
VAR_INPUT v : ANY; END_VAR
FW := 0;
END_FUNCTION
PROGRAM Main
VAR x : DINT; rg : REFERENCE TO DINT; q : ULINT; n : DINT; END_VAR
rg REF= x;
q := ADR(rg);
q := ADR(x);
n := FW(rg);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`);
    expect(found).toEqual([]);
  });
  it("resolves a field through a reference member of an alias type", () => {
    const result = compile(
      `TYPE RD : STRUCT x : DINT; END_STRUCT END_TYPE
TYPE RR : REFERENCE TO RD; END_TYPE
TYPE SR : STRUCT r : RR; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL gd : RD; END_VAR
VAR s : SR; q : ULINT; n : DINT; END_VAR
s.r REF= gd;
q := ADR(s.r.x);
q := REF_LINK(s.r.x);
s.r.x := 5;
n := s.r.x;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL gd : RD; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const race = result.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    expect(race).toHaveLength(2);
    expect(race[0]).toContain(
      "ADR of the reference 's.r', which may be bound to a shared global",
    );
    expect(race[1]).toContain(
      "REF_LINK of the reference 's.r', which may be bound to a shared global",
    );
    expect(result.cppCode).toContain("iec_ref_lock(S.R");
    expect(result.cppCode).not.toContain("S.R.X");
  });

  it("locks fields through an alias reference to a struct alias", () => {
    const result = compile(
      `TYPE XX : STRUCT v : DINT; END_STRUCT END_TYPE
TYPE RD : STRUCT XX : XX; END_STRUCT END_TYPE
TYPE RD2 : RD; END_TYPE
TYPE RR : REFERENCE TO RD2; END_TYPE
TYPE SR : STRUCT r : RR; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL gd : RD; END_VAR
VAR s : SR; q : ULINT; n : DINT; END_VAR
s.r REF= gd;
q := ADR(s.r.XX.v);
s.r.XX.v := 5;
n := s.r.XX.v;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL gd : RD; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const race = result.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    expect(race).toHaveLength(1);
    expect(race[0]).toContain(
      "ADR of the reference 's.r', which may be bound to a shared global",
    );
    expect(result.cppCode).toContain("iec_ref_lock(S.R");
    expect(result.cppCode).toContain("(*__glk).XX_.V = ");
    expect(result.cppCode).not.toContain("S.R.XX");
    expect(result.cppCode).not.toContain(".XX.V");
  });

  it("locks a direct reference to a struct alias and an array alias of it", () => {
    const result = compile(
      `TYPE XX : STRUCT v : DINT; END_STRUCT END_TYPE
TYPE RD : STRUCT XX : XX; END_STRUCT END_TYPE
TYPE RD2 : RD; END_TYPE
TYPE AR : ARRAY[0..1] OF RD2; END_TYPE
TYPE RA : REFERENCE TO AR; END_TYPE
TYPE SR : STRUCT r : REFERENCE TO RD2; a : RA; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL gd : RD; ga : AR; END_VAR
VAR s : SR; q : ULINT; n : DINT; END_VAR
s.r REF= gd;
s.a REF= ga;
q := ADR(s.r.XX.v);
s.r.XX.v := 5;
n := s.r.XX.v;
s.a[1].XX.v := 6;
n := s.a[1].XX.v;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL gd : RD; ga : AR; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const race = result.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    expect(race).toHaveLength(1);
    expect(race[0]).toContain(
      "ADR of the reference 's.r', which may be bound to a shared global",
    );
    expect(result.cppCode).toContain("iec_ref_lock(S.R");
    expect(result.cppCode).toContain("iec_ref_lock(S.A");
    expect(result.cppCode).toContain("(*__glk).XX_.V = ");
    expect(result.cppCode).toContain(".XX_.V = ");
    expect(result.cppCode).not.toContain(".XX.V");
  });

  it("locks an alias reference variable and an alias ref member's ADR", () => {
    const result = compile(
      `TYPE XX : STRUCT v : DINT; END_STRUCT END_TYPE
TYPE RD : STRUCT XX : XX; END_STRUCT END_TYPE
TYPE RR : REFERENCE TO RD; END_TYPE
TYPE SR : STRUCT r : RR; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL gd : RD; gs : SR; END_VAR
VAR r : RR; q : ULINT; n : DINT; END_VAR
r REF= gd;
gs.r REF= gd;
q := ADR(r.XX.v);
r.XX.v := 5;
n := r.XX.v;
q := ADR(gs.r.XX.v);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL gd : RD; gs : SR; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const race = result.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    expect(race).toHaveLength(2);
    expect(race[0]).toContain(
      "ADR of the reference 'r', which may be bound to a shared global",
    );
    expect(race[1]).toContain("ADR of the shared global 'gs'");
    expect(result.cppCode).toContain("iec_ref_lock(R,");
    expect(result.cppCode).toContain('iec_ref(GS->value.R, "gs.r"');
    expect(result.cppCode).toContain(".XX_.V");
    expect(result.cppCode).not.toContain(".XX.V");
  });

  it("binds a reference to an elementary alias through its variable wrapper", () => {
    const result = compile(
      `TYPE MYDINT : DINT; END_TYPE
TYPE RR : REFERENCE TO MYDINT; END_TYPE
TYPE SR : STRUCT r : RR; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL gd : MYDINT; END_VAR
VAR s : SR; n : DINT; END_VAR
s.r REF= gd;
s.r := 5;
n := s.r;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL gd : MYDINT; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain(
      "iec_bind_shared(S.R, strucpp::iec_var_at(GD->value), *GD)",
    );
  });

  it("locks an inherited alias reference member and skips FB/interface aliases", () => {
    const inherited = compile(
      `TYPE XX : STRUCT v : DINT; END_STRUCT END_TYPE
TYPE RD : STRUCT XX : XX; END_STRUCT END_TYPE
TYPE RR : REFERENCE TO RD; END_TYPE
FUNCTION_BLOCK Base VAR r : RR; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Child EXTENDS Base
VAR_EXTERNAL gd : RD; END_VAR
VAR_OUTPUT q : ULINT; n : DINT; END_VAR
r REF= gd; q := ADR(r.XX.v); r.XX.v := 5; n := r.XX.v;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL gd : RD; END_VAR
VAR c : Child; END_VAR
c();
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL gd : RD; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
PROGRAM p2 WITH t2 : Main;
END_RESOURCE
END_CONFIGURATION
`,
      { headerFileName: "generated.hpp" },
    );
    expect(inherited.errors).toEqual([]);
    const race = inherited.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    expect(race).toHaveLength(1);
    expect(race[0]).toContain(
      "ADR of the reference 'r', which may be bound to a shared global",
    );
    expect(inherited.cppCode).toContain("iec_ref_lock(R,");
    expect(inherited.cppCode).toContain(".XX_.V = ");
    expect(inherited.cppCode).not.toContain(".XX.V");
    const excluded =
      raceWarnings(`FUNCTION_BLOCK FB2 VAR_OUTPUT x : DINT; END_VAR END_FUNCTION_BLOCK
TYPE FBX : FB2; END_TYPE
TYPE RFB : REFERENCE TO FBX; END_TYPE
INTERFACE I_A METHOD M : DINT END_METHOD END_INTERFACE
TYPE IX : I_A; END_TYPE
TYPE RIX : REFERENCE TO IX; END_TYPE
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR rg : REFERENCE TO DINT; rf : RFB; f : FB2; r : RIX; n : DINT; END_VAR
rg REF= g;
rf REF= f;
n := rf.x;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
PROGRAM p2 WITH t2 : Main;
END_RESOURCE
END_CONFIGURATION
`);
    expect(excluded).toEqual([]);
    const inheritedFb =
      raceWarnings(`FUNCTION_BLOCK FB2 VAR_OUTPUT x : DINT; END_VAR END_FUNCTION_BLOCK
TYPE FBX : FB2; END_TYPE
TYPE RFB : REFERENCE TO FBX; END_TYPE
INTERFACE I_A METHOD M : DINT END_METHOD END_INTERFACE
TYPE IX : I_A; END_TYPE
TYPE RIX : REFERENCE TO IX; END_TYPE
FUNCTION_BLOCK Base VAR rf : RFB; ri : RIX; rd : REFERENCE TO FB2; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Child EXTENDS Base
VAR f : FB2; q : ULINT; n : DINT; END_VAR
rf REF= f; rd REF= f;
q := ADR(rf); q := ADR(rf.x); n := rf.x; q := ADR(ri); q := ADR(rd);
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR rg : REFERENCE TO DINT; c : Child; q : ULINT; END_VAR
rg REF= g; q := ADR(rg); c();
END_PROGRAM
CONFIGURATION Config0 VAR_GLOBAL g : DINT; END_VAR RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`);
    expect(inheritedFb).toHaveLength(1);
    expect(inheritedFb[0]).toContain("ADR of the reference 'rg'");
  });

  it("wraps a raw-held elementary alias for REF, REF_LINK and REFERENCE TO inputs", () => {
    const result = compile(
      `TYPE MYDINT : DINT; END_TYPE
TYPE S10 : STRING(10); END_TYPE
TYPE SG : STRUCT x : MYDINT; s : S10; END_STRUCT END_TYPE
FUNCTION F : DINT
VAR_INPUT r : REFERENCE TO MYDINT; END_VAR
F := r;
END_FUNCTION
FUNCTION FS : DINT
VAR_INPUT s : REFERENCE TO S10; END_VAR
FS := LEN(s);
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL gd : MYDINT; gs : SG; gst : S10; END_VAR
VAR rp : REF_TO MYDINT; q : ULINT; n : DINT; END_VAR
rp := REF_LINK(gd);
rp := REF(gd);
rp := REF_LINK(gs.x);
q := ADR(gd);
n := F(gd);
n := F(gs.x);
n := FS(gst);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL gd : MYDINT; gs : SG; gst : S10; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
PROGRAM p2 WITH t2 : Main;
END_RESOURCE
END_CONFIGURATION
`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain(
      "RP = strucpp::REF(strucpp::iec_var_at(GD->value))",
    );
    expect(result.cppCode).toContain(
      "RP = strucpp::REF(strucpp::iec_var_at(GS->value.X))",
    );
    expect(result.cppCode).toContain("Q = &(GD->value);");
    expect(result.cppCode).toContain(
      "iec_shared_ref<IEC_REFERENCE_TO<MYDINT>>(strucpp::iec_var_at(GD->value), *GD)",
    );
    expect(result.cppCode).toContain(
      "iec_shared_ref<IEC_REFERENCE_TO<S10>>(strucpp::iec_var_at(GST->value), *GST)",
    );
  });
});
