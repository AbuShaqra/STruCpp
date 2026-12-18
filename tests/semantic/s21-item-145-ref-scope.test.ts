// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 145: the shared-global REFERENCE TO warning and lock follow the
 * references that can actually bind a shared global, not the whole unit.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const TWO_TASKS = `RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE`;

const raceWarnings = (src: string, mainName = "PROGRAM p1 WITH t1 : Main;"): string[] => {
  const r = compile(src.replace("PROGRAM p1 WITH t1 : Main;", mainName), {
    headerFileName: "generated.hpp",
  });
  expect(r.errors).toEqual([]);
  return r.warnings
    .map((w) => w.message)
    .filter((m) => m.includes("STRUCPP_THREADED"));
};

describe("S21 item 145: which references can bind a shared global", () => {
  it("warns for the shared reference, not a local one in the same program", () => {
    const src = `PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR rg : REFERENCE TO DINT; rl : REFERENCE TO DINT; x : DINT; q : ULINT; END_VAR
rg REF= g;
rl REF= x;
q := ADR(rg);
q := ADR(rl);
rl := 5;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const race = r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    expect(race).toHaveLength(1);
    expect(race[0]).toContain(
      "ADR of the reference 'rg', which may be bound to a shared global",
    );
    expect(r.cppCode).toContain("iec_bind_shared(RG, G->value, *G)");
    expect(r.cppCode).toContain("RL.bind(X)");
    expect(r.cppCode).toContain('strucpp::iec_ref(RL, "rl",');
    expect(r.cppCode).not.toContain("iec_ref_store(RL");
  });

  it("keeps references of the same name in another program local", () => {
    const src = `PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR r : REFERENCE TO DINT; q : ULINT; END_VAR
r REF= g;
q := ADR(r);
END_PROGRAM
PROGRAM Local
VAR x : DINT; r : REFERENCE TO DINT; q : ULINT; END_VAR
r REF= x;
q := ADR(r);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
PROGRAM p2 WITH t2 : Local;
END_RESOURCE
END_CONFIGURATION`;
    const found = raceWarnings(src);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("ADR of the reference 'r'");
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.cppCode).toContain("iec_bind_shared(R, G->value, *G)");
  });

  it("warns only for the member reference bound to a shared global", () => {
    const src = `TYPE SR : STRUCT r : REFERENCE TO DINT; r2 : REFERENCE TO DINT; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR s : SR; x : DINT; q : ULINT; END_VAR
s.r REF= x;
s.r2 REF= g;
q := ADR(s.r);
q := ADR(s.r2);
s.r := 1;
s.r2 := 2;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const race = r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    expect(race).toHaveLength(1);
    expect(race[0]).toContain(
      "ADR of the reference 's.r2', which may be bound to a shared global",
    );
    expect(r.cppCode).toContain("S.R.bind(X)");
    expect(r.cppCode).toContain("iec_bind_shared(S.R2, G->value, *G)");
    expect(r.cppCode).not.toContain("iec_ref_store(S.R,");
  });

  it("warns only for a reference input given a shared global", () => {
    const source = (call: string): string => `FUNCTION F : DINT
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR q : ULINT; END_VAR
q := ADR(r);
F := r;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR x : DINT; n : DINT; END_VAR
n := ${call};
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    expect(raceWarnings(source("F(x)"))).toEqual([]);
    const shared = raceWarnings(source("F(g)"));
    expect(shared).toHaveLength(1);
    expect(shared[0]).toContain(
      "ADR of the reference 'r', which may be bound to a shared global",
    );
  });

  it("follows a struct input that carries a shared member reference", () => {
    const source = (target: string): string => `TYPE TG : STRUCT x : DINT; END_STRUCT END_TYPE
TYPE TS : STRUCT ri : REFERENCE TO TG; END_STRUCT END_TYPE
FUNCTION F : DINT
VAR_INPUT s : TS; END_VAR
VAR q : ULINT; END_VAR
q := ADR(s.ri.x);
F := s.ri.x;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL g : TG; END_VAR
VAR h : TS; x : TG; n : DINT; END_VAR
h.ri REF= ${target};
n := F(h);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : TG; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    expect(raceWarnings(source("x"))).toEqual([]);
    const shared = raceWarnings(source("g"));
    expect(shared).toHaveLength(1);
    expect(shared[0]).toContain(
      "ADR of the reference 's.ri', which may be bound to a shared global",
    );
  });

  it("tracks declaration initialisers and FB members bound from outside", () => {
    const src = `FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR_OUTPUT n : DINT; q : ULINT; END_VAR
q := ADR(r);
n := r;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR x : DINT; f : FB; fn : FB; rs : REFERENCE TO DINT := REF(g); rl : REFERENCE TO DINT := REF(x); a, b : ULINT; END_VAR
a := ADR(rs);
b := ADR(rl);
f.r REF= g;
fn.r REF= x;
f();
fn();
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const race = r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    const refs = race.map((m) => /reference '([^']+)'/.exec(m)?.[1]);
    expect(refs).toContain("rs");
    expect(refs).not.toContain("rl");
    expect(refs).toContain("r");
  });
});
