// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 145: the shared-global REFERENCE TO warning and lock follow the
 * references that can actually bind a shared global, not the whole unit.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const TWO_TASKS = `RESOURCE Res0 ON PLC
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
TASK t2(INTERVAL := T#50ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : Main;
END_RESOURCE`;

const raceWarnings = (
  src: string,
  mainName = "PROGRAM p1 WITH t1 : Main;",
): string[] => {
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
    const source = (
      target: string,
    ): string => `TYPE TG : STRUCT x : DINT; END_STRUCT END_TYPE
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
    expect(race.some((m) => m.startsWith("REF of the shared global 'g'"))).toBe(
      false,
    );
  });

  it("follows VAR_IN_OUT reference inputs and program methods", () => {
    const src = `FUNCTION Twice : DINT
VAR_IN_OUT v : REFERENCE TO DINT; END_VAR
VAR q : ULINT; END_VAR
q := ADR(v);
v := v * 2;
Twice := v;
END_FUNCTION
PROGRAM Main
METHOD M : DINT
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR q : ULINT; END_VAR
q := ADR(r);
M := r;
END_METHOD
VAR_EXTERNAL g : DINT; END_VAR
VAR rg : REFERENCE TO DINT; n : DINT; END_VAR
rg REF= g;
n := Twice(v := rg) + M(g);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, {
      headerFileName: "generated.hpp",
      features: ["+program_methods"],
    });
    expect(r.errors).toEqual([]);
    const race = r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    const refs = race.map((m) => /reference '([^']+)'/.exec(m)?.[1]);
    expect(refs).toContain("v");
    expect(refs).toContain("r");
    expect(r.cppCode).toContain("iec_ref_read(V,");
    expect(r.cppCode).toContain("iec_ref_read(R,");
  });

  it("resolves member, array and pointer receivers and nested FB targets", () => {
    const src = `FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR_OUTPUT n : DINT; q : ULINT; END_VAR
METHOD M : DINT
VAR_INPUT q : REFERENCE TO DINT; END_VAR
VAR u : ULINT; END_VAR
u := ADR(q);
M := q;
END_METHOD
q := ADR(r);
n := r;
END_FUNCTION_BLOCK
TYPE SF : STRUCT f : FB; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR s : SF; arr : ARRAY[0..1] OF FB; p : POINTER TO FB; n : DINT; END_VAR
s.f(g);
arr[0](g);
n := s.f.M(q := g);
p^.r REF= g;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, {
      headerFileName: "generated.hpp",
      features: ["+pointer_to"],
    });
    expect(r.errors).toEqual([]);
    const race = r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    const refs = race.map((m) => /reference '([^']+)'/.exec(m)?.[1]);
    expect(refs).toContain("r");
    expect(refs).toContain("q");
    expect(r.cppCode).toContain("iec_ref_read(R,");
    expect(r.cppCode).toContain("iec_ref_read(Q,");

    const nested = compile(
      `FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR_OUTPUT n : DINT; q : ULINT; END_VAR
q := ADR(r);
n := r;
END_FUNCTION_BLOCK
TYPE SF : STRUCT f : FB; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR s : SF; arr : ARRAY[0..1] OF FB; p : POINTER TO FB; END_VAR
s.f.r REF= g;
arr[0].r REF= g;
p^.r REF= g;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`,
      { headerFileName: "generated.hpp", features: ["+pointer_to"] },
    );
    expect(nested.errors).toEqual([]);
    expect(
      nested.warnings.some((w) =>
        w.message.includes("ADR of the reference 'r'"),
      ),
    ).toBe(true);
    expect(nested.cppCode).toContain("iec_ref_read(R,");
  });

  it("propagates an inherited member binding to the base block scope", () => {
    const src = `FUNCTION_BLOCK Base
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR_OUTPUT n : DINT; q : ULINT; END_VAR
q := ADR(r);
n := r;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR_EXTERNAL g : DINT; END_VAR
r REF= g;
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; END_VAR
d();
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.some((w) => w.message.includes("ADR of the reference 'r'")),
    ).toBe(true);
    expect(r.cppCode).toContain("iec_ref_read(R,");
  });

  it("keeps a method's own reference input separate from the block member", () => {
    const src = `FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO DINT; END_VAR
METHOD M : DINT
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR q2 : ULINT; END_VAR
q2 := ADR(r);
M := r;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR f : FB; lx : DINT; n : DINT; END_VAR
f.r REF= g;
n := f.M(lx);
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
    expect(race).toEqual([]);
    expect(r.cppCode).not.toContain("iec_ref_read(R,");
  });

  it("tracks nested REF initializers and binds them with the global's lock", () => {
    const structInit = compile(
      `TYPE SR : STRUCT r : REFERENCE TO DINT; x : DINT; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR s : SR := (r := REF(g), x := 0); q : ULINT; END_VAR
q := ADR(s.r);
s.r := s.r + 1;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`,
      { headerFileName: "generated.hpp" },
    );
    expect(structInit.errors).toEqual([]);
    expect(
      structInit.warnings.some((w) =>
        w.message.includes("ADR of the reference 's.r'"),
      ),
    ).toBe(true);
    expect(structInit.cppCode).toContain("iec_bind_shared(v0.R,");
    expect(structInit.cppCode).toContain("iec_ref_read(S.R,");

    const fbInit = compile(
      `FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR_OUTPUT o : DINT; q : ULINT; END_VAR
q := ADR(r);
o := r;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR f : FB := (r := REF(g)); END_VAR
f();
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`,
      { headerFileName: "generated.hpp" },
    );
    expect(fbInit.errors).toEqual([]);
    expect(
      fbInit.warnings.some((w) =>
        w.message.includes("ADR of the reference 'r'"),
      ),
    ).toBe(true);
    expect(fbInit.cppCode).toContain("iec_bind_shared(v0.R,");
    expect(fbInit.cppCode).toContain("iec_ref_read(R,");
  });

  it("does not treat a local shadowing a configuration global as shared", () => {
    const src = `PROGRAM Main
VAR g : DINT; r : REFERENCE TO DINT; q : ULINT; END_VAR
r REF= g;
q := ADR(r);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(raceWarnings(src)).toEqual([]);
    expect(r.cppCode).toContain("R.bind(G)");
    expect(r.cppCode).not.toContain("iec_ref_read(R,");

    const param = compile(
      `FUNCTION F : DINT
VAR_INPUT g : DINT; END_VAR
VAR r : REFERENCE TO DINT; q : ULINT; END_VAR
r REF= g;
q := ADR(r);
F := r;
END_FUNCTION
PROGRAM Main
VAR x : DINT; END_VAR
x := F(1);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`,
      { headerFileName: "generated.hpp" },
    );
    expect(param.errors).toEqual([]);
    expect(
      param.warnings.filter((w) => w.message.includes("STRUCPP_THREADED")),
    ).toEqual([]);
  });

  it("keeps positional binding past a non-reference VAR_IN_OUT", () => {
    const fn = compile(
      `FUNCTION F : DINT
VAR_IN_OUT plain : DINT; END_VAR
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR q : ULINT; END_VAR
q := ADR(r);
F := r + plain;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR x : DINT; n : DINT; END_VAR
n := F(x, g);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`,
      { headerFileName: "generated.hpp" },
    );
    expect(fn.errors).toEqual([]);
    expect(
      fn.warnings.some((w) => w.message.includes("ADR of the reference 'r'")),
    ).toBe(true);
    expect(fn.cppCode).toContain("iec_ref_read(R,");

    const fb = compile(
      `FUNCTION_BLOCK FB
VAR_IN_OUT plain : DINT; END_VAR
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR_OUTPUT o : DINT; q : ULINT; END_VAR
q := ADR(r);
o := r + plain;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR x : DINT; f : FB; END_VAR
f(x, g);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`,
      { headerFileName: "generated.hpp" },
    );
    expect(fb.errors).toEqual([]);
    expect(
      fb.warnings.some((w) => w.message.includes("ADR of the reference 'r'")),
    ).toBe(true);
    expect(fb.cppCode).toContain("iec_ref_read(R,");
  });

  it("follows calls in variable initializers", () => {
    const src = `FUNCTION F : DINT
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR q : ULINT; END_VAR
q := ADR(r);
F := r;
END_FUNCTION
PROGRAM Main
METHOD M : DINT
VAR n : DINT := F(g); END_VAR
M := n;
END_METHOD
VAR_EXTERNAL g : DINT; END_VAR
VAR x : DINT; END_VAR
x := M();
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, {
      headerFileName: "generated.hpp",
      features: ["+program_methods"],
    });
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.some((w) => w.message.includes("ADR of the reference 'r'")),
    ).toBe(true);
    expect(r.cppCode).toContain("iec_ref_read(R,");
  });

  it("propagates reference inputs through an interface method call", () => {
    const src = `INTERFACE I
METHOD M : DINT
VAR_INPUT r : REFERENCE TO DINT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD M : DINT
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR q : ULINT; END_VAR
q := ADR(r);
M := r;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR i : I; f : FB; n : DINT; END_VAR
i := f;
n := i.M(g);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.some((w) => w.message.includes("ADR of the reference 'r'")),
    ).toBe(true);
    expect(r.cppCode).toContain("iec_ref_read(R,");
  });

  it("resolves inherited members of a library base block", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LibBase
VAR_INPUT r : REFERENCE TO DINT; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "lib.st",
        },
      ],
      { name: "LBase", version: "1.0.0", namespace: "lbase" },
    );
    expect(lib.errors).toEqual([]);
    const src = `FUNCTION_BLOCK Derived EXTENDS LibBase
VAR_EXTERNAL g : DINT; END_VAR
VAR_OUTPUT x : DINT; u : ULINT; END_VAR
r REF= g;
u := ADR(r);
x := r;
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; END_VAR
d();
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, {
      headerFileName: "generated.hpp",
      libraries: [lib.archive],
    });
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.some((w) => /ADR of the reference '[rR]'/.test(w.message)),
    ).toBe(true);
    expect(r.cppCode).toContain("iec_ref_read(R,");
  });

  it("follows FB_init instance arguments", () => {
    const src = `FUNCTION_BLOCK FB
VAR_OUTPUT o : DINT; q : ULINT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; r : REFERENCE TO DINT; END_VAR
q := ADR(r);
o := r;
FB_init := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR f : FB(r := REF(g)); END_VAR
f();
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, {
      headerFileName: "generated.hpp",
      features: ["+fb_init"],
    });
    expect(r.errors).toEqual([]);
    const race = r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
    expect(race.some((m) => m.includes("ADR of the reference 'r'"))).toBe(true);
    expect(race.some((m) => m.startsWith("REF of the shared global 'g'"))).toBe(
      false,
    );
    expect(r.cppCode).toContain("iec_ref_read(R,");
  });

  it("keeps a configuration-global reference member shared in programs", () => {
    const src = `TYPE SR : STRUCT r : REFERENCE TO DINT; x : DINT; END_STRUCT END_TYPE
PROGRAM Main
VAR_EXTERNAL gs : SR; g : DINT; END_VAR
VAR q : ULINT; xv : DINT; END_VAR
q := ADR(gs.r);
gs.r := gs.r + 1;
xv := gs.r;
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT := 1; gs : SR := (r := REF(g), x := 0); END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.some((w) =>
        w.message.includes("ADR of the shared global 'gs'"),
      ),
    ).toBe(true);
    expect(r.cppCode).toContain("iec_ref_read(__grb_");
    expect(r.cppCode).toContain("iec_ref_store(__grb_");
  });

  it("maps interface method inputs to implementation parameter names", () => {
    const src = `INTERFACE I
METHOD M : DINT
VAR_INPUT r : REFERENCE TO DINT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD M : DINT
VAR_INPUT x : REFERENCE TO DINT; END_VAR
VAR q : ULINT; END_VAR
q := ADR(x);
M := x;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR i : I; f : FB; n : DINT; END_VAR
i := f;
n := i.M(g);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.some((w) => w.message.includes("ADR of the reference 'x'")),
    ).toBe(true);
    expect(r.cppCode).toContain("iec_ref_read(X,");
  });

  it("resolves call-result receivers for interface and member method calls", () => {
    const src = `INTERFACE I
METHOD M : DINT
VAR_INPUT r : REFERENCE TO DINT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD M : DINT
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR q : ULINT; END_VAR
q := ADR(r);
M := r;
END_METHOD
END_FUNCTION_BLOCK
TYPE SF : STRUCT f : FB; END_STRUCT END_TYPE
VAR_GLOBAL gf : FB; END_VAR
FUNCTION GetI : I
GetI := gf;
END_FUNCTION
FUNCTION GetS : SF
VAR s : SF; END_VAR
GetS := s;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR n : DINT; END_VAR
n := GetI().M(g) + GetS().f.M(g);
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : DINT; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, {
      headerFileName: "generated.hpp",
      features: ["+call_result_access"],
    });
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.some((w) => w.message.includes("ADR of the reference 'r'")),
    ).toBe(true);
    expect(r.cppCode).toContain("iec_ref_read(R,");
  });

  it("keeps shared member suffix propagation through parentheses", () => {
    const src = `TYPE TG : STRUCT x : DINT; END_STRUCT END_TYPE
TYPE TS : STRUCT ri : REFERENCE TO TG; END_STRUCT END_TYPE
FUNCTION FF : DINT
VAR_INPUT s : TS; END_VAR
VAR q : ULINT; END_VAR
q := ADR(s.ri.x);
FF := s.ri.x;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL g : TG; END_VAR
VAR h : TS; n : DINT; END_VAR
h.ri REF= g;
n := FF((h));
END_PROGRAM
CONFIGURATION Config0
VAR_GLOBAL g : TG; END_VAR
${TWO_TASKS}
END_CONFIGURATION`;
    const r = compile(src, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.some((w) => /ADR of the reference 's\.[rR]i'/.test(w.message)),
    ).toBe(true);
    expect(r.cppCode).toContain("iec_ref_lock(S.RI,");
  });
});
