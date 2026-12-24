// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch H: a REFERENCE TO a base function block referring to a derived
 * instance (REF=, calls, FB_init arguments and REF_TO), and the query
 * operators `__QUERYINTERFACE` / `__QUERYPOINTER` behind `query_interface` and
 * `query_pointer`.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

const REFS = ["+reference_to", "+ref_assign", "+fb_init", "+self_caret"];

const DERIVED = `FUNCTION_BLOCK FB_Base
VAR_OUTPUT x : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Motor EXTENDS FB_Base
VAR_OUTPUT y : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Other
VAR_OUTPUT z : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_User
VAR_INPUT m : REFERENCE TO FB_Base; END_VAR
METHOD PUBLIC FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; m : REFERENCE TO FB_Base; END_VAR
THIS^.m REF= m;
FB_init := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR motor : FB_Motor; rb : REFERENCE TO FB_Base; p : REF_TO FB_Base; u : FB_User; n : INT; END_VAR
rb REF= motor;
u(m := motor);
u(motor);
p := REF(motor);
n := rb.x;
END_PROGRAM`;

describe("H1: a derived FB instance for a REFERENCE TO its base", () => {
  it.each(MODES)("is accepted in every form (%s)", (_m, options) => {
    const r = compile(DERIVED, { ...options, features: REFS });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("ref_bind(MOTOR)");
  });

  it("still refuses a reference to an unrelated FB", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_Base
VAR_OUTPUT x : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Other
VAR_OUTPUT z : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR other : FB_Other; rb : REFERENCE TO FB_Base; END_VAR
rb REF= other;
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "REFERENCE TO FB_BASE cannot refer to a FB_OTHER variable",
    ]);
  });

  it("takes a REF_TO to a derived FB where the base's is expected", () => {
    const src = (value: string): string => `FUNCTION_BLOCK FB_Base
VAR_OUTPUT x : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Motor EXTENDS FB_Base
VAR_OUTPUT y : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION FR : REF_TO FB_Motor
END_FUNCTION
PROGRAM MAIN
VAR p : REF_TO FB_Base; q : REF_TO FB_Motor; END_VAR
p := ${value};
END_PROGRAM`;
    expect(compile(src("q"), { features: REFS }).errors).toEqual([]);
    expect(compile(src("FR()"), { features: REFS }).errors).toEqual([]);
  });

  it("does not let an output binding read the caller's same-named variable", () => {
    const base = `FUNCTION_BLOCK FB_Base END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Motor EXTENDS FB_Base END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Other END_FUNCTION_BLOCK`;
    expect(
      compile(
        `${base}
FUNCTION_BLOCK FB_Out
VAR_OUTPUT o : FB_Other; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR u : FB_Out; o : REF_TO FB_Motor; END_VAR
u(o => o);
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "Cannot assign FB_Other to REF_TO FB_Motor: a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      compile(
        `${base}
FUNCTION_BLOCK FB_Out
VAR_OUTPUT n : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR u : FB_Out; n : REF_TO FB_Motor; END_VAR
u(n => n);
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      compile(
        `${base}
FUNCTION_BLOCK FB_Out
VAR_OUTPUT o : FB_Motor; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR u : FB_Out; o : REF_TO FB_Motor; q : REF_TO FB_Base; END_VAR
u(o => q);
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "Cannot assign FB_Motor to REF_TO FB_Base: a REF_TO takes REF(...), another reference or 0",
    ]);
  });

  it("refuses a REF_TO over more than one level", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_Base END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Motor EXTENDS FB_Base END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p : REF_TO REF_TO FB_Base; q : REF_TO REF_TO FB_Motor; END_VAR
p := q;
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign REF_TO REF_TO FB_Motor to REF_TO REF_TO FB_Base: a REF_TO can only hold a reference to its declared type",
    ]);
  });

  it("accepts a parenthesized value", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_Base END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Motor EXTENDS FB_Base END_FUNCTION_BLOCK
FUNCTION FR : REF_TO FB_Motor
END_FUNCTION
PROGRAM MAIN
VAR p : REF_TO FB_Base; q : REF_TO FB_Motor; END_VAR
p := (q);
p := (FR());
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors).toEqual([]);
  });

  it("accepts an FB_init argument and a REFERENCE TO input of the base", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_Base
VAR_OUTPUT x : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Motor EXTENDS FB_Base
VAR_OUTPUT y : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_User
VAR_INPUT m : REFERENCE TO FB_Base; END_VAR
METHOD PUBLIC FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; m : REFERENCE TO FB_Base; END_VAR
THIS^.m REF= m;
FB_init := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR motor : FB_Motor; u : FB_User(m := motor); END_VAR
u(m := motor);
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors).toEqual([]);
  });
});

const INTERFACES = `INTERFACE IA EXTENDS __SYSTEM.IQueryInterface
METHOD GetA : INT
END_METHOD
END_INTERFACE
INTERFACE IB EXTENDS __SYSTEM.IQueryInterface
METHOD GetB : INT
END_METHOD
END_INTERFACE
INTERFACE IPlain
METHOD GetP : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Base
VAR_OUTPUT tag : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FB_Base IMPLEMENTS IA, IB
METHOD PUBLIC GetA : INT
GetA := 11;
END_METHOD
METHOD PUBLIC GetB : INT
GetB := 22;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Plain IMPLEMENTS IPlain
METHOD PUBLIC GetP : INT
GetP := 33;
END_METHOD
END_FUNCTION_BLOCK`;

const QUERY = `${INTERFACES}
PROGRAM MAIN
VAR f : FB; plain : IPlain; a : IA; b : IB; ok, ok2 : BOOL; p : REF_TO FB; q : REF_TO FB_Base; n : INT; END_VAR
a := f;
ok := __QUERYINTERFACE(a, b);
ok2 := __QUERYPOINTER(a, p);
__QUERYPOINTER(a, q);
n := b.GetB();
END_PROGRAM`;

const QUERY_FEATURES = [...REFS, "+query_interface", "+query_pointer"];

const pointerOnly = (vars: string, body: string): string => `${INTERFACES}
FUNCTION FA : BOOL
VAR_INPUT a : IA; END_VAR
FA := FALSE;
END_FUNCTION
PROGRAM MAIN
VAR f : FB; a : IA; ok : BOOL; ${vars} END_VAR
a := f;
${body}
END_PROGRAM`;

describe("H2: __QUERYINTERFACE and __QUERYPOINTER", () => {
  it("need the feature and the marker", () => {
    const off = compile(QUERY, { features: REFS });
    expect(off.errors.map((e) => e.message)).toEqual([
      "Undefined type '__SYSTEM.IQueryInterface' in EXTENDS clause of INTERFACE 'IA'",
      "Undefined type '__SYSTEM.IQueryInterface' in EXTENDS clause of INTERFACE 'IB'",
      "__QUERYINTERFACE needs the feature query_interface",
      "__QUERYPOINTER needs the feature query_pointer",
      "__QUERYPOINTER needs the feature query_pointer",
    ]);
  });

  it.each(MODES)("are accepted with the feature (%s)", (_m, options) => {
    const r = compile(QUERY, { ...options, features: QUERY_FEATURES });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("strucpp::query_interface(A, B)");
    expect(r.cppCode).toContain("strucpp::query_pointer(A, P)");
    expect(r.cppCode).toContain("strucpp::query_pointer(A, Q)");
  });

  it("accepts THIS^. members and parenthesized arguments", () => {
    const r = compile(
      `INTERFACE IA EXTENDS __SYSTEM.IQueryInterface
METHOD GetA : INT
END_METHOD
END_INTERFACE
INTERFACE IB EXTENDS __SYSTEM.IQueryInterface
METHOD GetB : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IA, IB
VAR a : IA; b : IB; ok : BOOL; p : REF_TO FB; END_VAR
METHOD PUBLIC GetA : INT
GetA := 1;
END_METHOD
METHOD PUBLIC GetB : INT
GetB := 2;
END_METHOD
METHOD PUBLIC Go : BOOL
ok := __QUERYINTERFACE(THIS^.a, THIS^.b);
ok := __QUERYINTERFACE((a), (b));
ok := __QUERYPOINTER(a, THIS^.p);
Go := ok;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; END_VAR
END_PROGRAM`,
      { features: QUERY_FEATURES },
    );
    expect(r.errors).toEqual([]);
  });

  it("still reports a missing METHOD on an interface that extends the marker", () => {
    const r = compile(
      `INTERFACE IA EXTENDS __SYSTEM.IQueryInterface
METHOD GetA : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IA
METHOD PUBLIC GetA : INT
GetA := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; a : IA; n : INT; END_VAR
a := f;
n := a.Nope();
END_PROGRAM`,
      { features: QUERY_FEATURES },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Interface 'IA' has no method 'NOPE'",
    ]);
  });

  it("warns for a source that does not extend the marker, an error under --strict", () => {
    const src = QUERY.replace(
      "ok := __QUERYINTERFACE(a, b);",
      "ok := __QUERYINTERFACE(plain, b);",
    );
    const message =
      "The source interface 'IPlain' of __QUERYINTERFACE must EXTEND __SYSTEM.IQueryInterface; TwinCAT XAE refuses the query";
    const byDefault = compile(src, { features: QUERY_FEATURES });
    expect(byDefault.errors).toEqual([]);
    expect(byDefault.warnings.map((w) => w.message)).toEqual([message]);
    expect(
      compile(src, { features: QUERY_FEATURES, strict: true }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([message]);
  });

  it("warns for a destination that does not extend the marker, an error under --strict", () => {
    const src = QUERY.replace(
      "ok := __QUERYINTERFACE(a, b);",
      "ok := __QUERYINTERFACE(a, plain);",
    );
    const message =
      "The destination interface 'IPlain' of __QUERYINTERFACE does not EXTEND __SYSTEM.IQueryInterface; the query is not portable";
    const byDefault = compile(src, { features: QUERY_FEATURES });
    expect(byDefault.errors).toEqual([]);
    expect(byDefault.warnings.map((w) => w.message)).toEqual([message]);
    expect(
      compile(src, { features: QUERY_FEATURES, strict: true }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([message]);
  });

  it("refuses a destination that is no typed pointer or no function block", () => {
    const message = (what: string): string =>
      `The destination of __QUERYPOINTER must be a typed POINTER TO or REF_TO, not ${what}`;
    expect(
      compile(pointerOnly("n : INT;", "ok := __QUERYPOINTER(a, n);"), {
        features: QUERY_FEATURES,
      }).errors.map((e) => e.message),
    ).toEqual([message("PVOID or a value")]);
    expect(
      compile(pointerOnly("pv : PVOID;", "ok := __QUERYPOINTER(a, pv);"), {
        features: [...QUERY_FEATURES, "+platform_types"],
      }).errors.map((e) => e.message),
    ).toEqual([message("PVOID or a value")]);
  });

  it("binds the instance's address to a pointee that is no function block", () => {
    const code = (vars: string, dest: string): string =>
      compile(pointerOnly(vars, `ok := __QUERYPOINTER(a, ${dest});`), {
        features: QUERY_FEATURES,
      }).cppCode;
    expect(code("pi : POINTER TO INT;", "pi")).toContain(
      "strucpp::query_pointer_address(A, PI)",
    );
    expect(code("pa : POINTER TO IA;", "pa")).toContain(
      "strucpp::query_pointer_address(A, PA)",
    );
    expect(code("ri : REF_TO INT;", "ri")).toContain(
      "strucpp::query_pointer_address(A, RI)",
    );
    expect(code("pf : POINTER TO FB;", "pf")).toContain(
      "strucpp::query_pointer(A, PF)",
    );
  });

  it("accepts a TYPE alias of a typed pointer", () => {
    const src = `TYPE PFB : POINTER TO FB; END_TYPE
${pointerOnly("al : PFB;", "ok := __QUERYPOINTER(a, al);")}`;
    for (const strict of [false, true]) {
      const r = compile(src, { features: QUERY_FEATURES, strict });
      expect(r.errors).toEqual([]);
      expect(r.warnings.filter((w) => /QUERYPOINTER/.test(w.message))).toEqual(
        [],
      );
    }
  });

  it("warns on a pointee that is no function block, an error under --strict", () => {
    const src = pointerOnly(
      "pi : POINTER TO INT;",
      "ok := __QUERYPOINTER(a, pi);",
    );
    const message =
      "The destination 'INT' of __QUERYPOINTER is no FUNCTION_BLOCK that implements 'IA' or a base of one; the query returns TRUE with a pointer of that type to the instance";
    const byDefault = compile(src, { features: QUERY_FEATURES });
    expect(byDefault.errors).toEqual([]);
    expect(byDefault.warnings.map((w) => w.message)).toContain(message);
    expect(
      compile(src, { features: QUERY_FEATURES, strict: true }).errors.map(
        (e) => e.message,
      ),
    ).toContain(message);
  });

  it("warns when the pointee is no implementing FB or its base, an error under --strict", () => {
    const src = pointerOnly(
      "plain : FB_Plain; r : REF_TO FB_Plain;",
      "ok := __QUERYPOINTER(a, r);",
    );
    const message =
      "The destination 'FB_Plain' of __QUERYPOINTER is no FUNCTION_BLOCK that implements 'IA' or a base of one; the query returns TRUE with a pointer of that type to the instance";
    const byDefault = compile(src, { features: QUERY_FEATURES });
    expect(byDefault.errors).toEqual([]);
    expect(byDefault.warnings.map((w) => w.message)).toContain(message);
    expect(
      compile(src, { features: QUERY_FEATURES, strict: true }).errors.map(
        (e) => e.message,
      ),
    ).toContain(message);
  });
});
