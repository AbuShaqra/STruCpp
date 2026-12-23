// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 7, severities: a query source interface that does not EXTEND
 * __SYSTEM.IQueryInterface warns (an error under --strict), and SEL/MUX take
 * `ADR(x)` beside a pointer as `POINTER TO` x's type.
 */
import { describe, it, expect } from "vitest";
import * as path from "path";
import { compile } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import type { CompileOptions } from "../../src/types.js";

const QUERY_FEATURES = ["+reference_to", "+query_interface", "+query_pointer"];

const plainSource = (
  call: string,
): string => `INTERFACE IB EXTENDS __SYSTEM.IQueryInterface
METHOD GetB : INT
END_METHOD
END_INTERFACE
INTERFACE IPlain
METHOD GetP : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IPlain, IB
METHOD GetP : INT
GetP := 1;
END_METHOD
METHOD GetB : INT
GetB := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; plain : IPlain; b : IB; p : REF_TO FB; ok : BOOL; END_VAR
plain := f;
${call}
END_PROGRAM`;

const sourceMessage = (op: string): string =>
  `The source interface 'IPlain' of ${op} must EXTEND __SYSTEM.IQueryInterface; TwinCAT XAE refuses the query`;

describe("S20 item 7: a query source that does not extend the marker", () => {
  it.each([
    ["__QUERYINTERFACE", "ok := __QUERYINTERFACE(plain, b);"],
    ["__QUERYPOINTER", "ok := __QUERYPOINTER(plain, p);"],
  ])("%s warns by default and is an error under --strict", (op, call) => {
    const src = plainSource(call);
    const byDefault = compile(src, { features: QUERY_FEATURES });
    expect(byDefault.errors).toEqual([]);
    expect(byDefault.warnings.map((w) => w.message)).toEqual([
      sourceMessage(op),
    ]);
    const strict = compile(src, { features: QUERY_FEATURES, strict: true });
    expect(strict.errors.map((e) => e.message)).toEqual([sourceMessage(op)]);
  });

  it("still checks the destination after the warning", () => {
    const r = compile(plainSource("ok := __QUERYINTERFACE(plain, f);"), {
      features: QUERY_FEATURES,
    });
    expect(r.errors.map((e) => e.message)).toEqual([
      "__QUERYINTERFACE needs an interface variable as its destination",
    ]);
  });

  it("still refuses a source that is no interface variable", () => {
    const r = compile(plainSource("ok := __QUERYINTERFACE(ok, b);"), {
      features: QUERY_FEATURES,
    });
    expect(r.errors.map((e) => e.message)).toEqual([
      "__QUERYINTERFACE needs an interface variable or a FUNCTION_BLOCK instance as its source",
    ]);
  });
});

const selection = (body: string): string => `PROGRAM MAIN
VAR g : BOOL; k : INT; x, y : DWORD; i : INT; p, o : POINTER TO DWORD; rp, ro : REF_TO DWORD; END_VAR
p := ADR(y);
${body}
END_PROGRAM`;

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["--strict", { strict: true }],
];

describe("S20 item 7: SEL and MUX of ADR beside a pointer", () => {
  it.each(MODES)(
    "accept ADR of the pointee type and keep it a pointer (%s)",
    (_m, options) => {
      const r = compile(
        selection(`o := SEL(g, p, ADR(x));
o := MUX(k, ADR(x), p);
o := MUX(k, p, ADR(x), ADR(y));
o := SEL(G := g, IN0 := (p), IN1 := (ADR(x)));`),
        options,
      );
      expect(r.errors).toEqual([]);
      expect(r.cppCode).toContain("O = SEL(G, P, &(X));");
      expect(r.cppCode).toContain("O = MUX(K, &(X), P);");
      expect(r.cppCode).toContain("O = MUX(K, P, &(X), &(Y));");
    },
  );

  it("accepts ADR of an alias or subrange of the pointee type", () => {
    const r = compile(`TYPE TD : DWORD; END_TYPE
TYPE TR : DWORD(0..100); END_TYPE
PROGRAM MAIN
VAR g : BOOL; td : TD; tr : TR; p, o : POINTER TO DWORD; END_VAR
o := SEL(g, p, ADR(td));
o := SEL(g, p, ADR(tr));
END_PROGRAM`);
    expect(r.errors).toEqual([]);
  });

  it("keeps two ADRs an address value", () => {
    const r = compile(selection("o := SEL(g, ADR(x), ADR(y));"));
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("static_cast<XWORD_t>");
  });

  it.each([
    [
      "o := SEL(g, p, ADR(i));",
      "'SEL' mixes POINTER TO DWORD and POINTER TO INT; a selection takes one type",
    ],
    [
      "o := MUX(k, ADR(i), p);",
      "'MUX' mixes POINTER TO INT and POINTER TO DWORD; a selection takes one type",
    ],
    [
      "ro := SEL(g, rp, p);",
      "'SEL' mixes REF_TO DWORD and POINTER TO DWORD; a selection takes one type",
    ],
    [
      "ro := SEL(g, rp, ADR(i));",
      "'SEL' mixes REF_TO DWORD and POINTER TO INT; a selection takes one type",
    ],
    [
      // `ADR(x) + 4` is accepted as `ADR(x)` is (item 26)
      "o := SEL(g, p, ADR(i) + 4);",
      "'SEL' mixes POINTER TO DWORD and POINTER TO INT; a selection takes one type",
    ],
  ])("refuses %s", (body, message) => {
    for (const [, options] of MODES) {
      const r = compile(selection(body), {
        ...options,
        features: ["+ref_assign"],
      });
      expect(r.errors.map((e) => e.message)[0]).toEqual(message);
    }
  });

  it.each(MODES)(
    "accepts ADR of a STRING, STRUCT, FB, ARRAY or reached through a pointer (%s)",
    (_m, options) => {
      const r = compile(
        `TYPE ST : STRUCT a : DINT; b : DINT; END_STRUCT END_TYPE
FUNCTION_BLOCK FBX
VAR_OUTPUT v : DINT; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR g : BOOL;
  s1, s2 : STRING; ps : POINTER TO STRING;
  s10 : STRING(10); ps10 : POINTER TO STRING(10);
  w : WSTRING; pw : POINTER TO WSTRING;
  t : ST; pt : POINTER TO ST; f : FBX; pf : POINTER TO FBX;
  a : ARRAY[0..2] OF DINT; pa : POINTER TO ARRAY[0..2] OF DINT;
  d : DINT; pd, px : POINTER TO DINT;
END_VAR
ps := SEL(g, ps, ADR(s1));
ps10 := SEL(g, ps10, ADR(s10));
pw := SEL(g, pw, ADR(w));
pt := SEL(g, pt, ADR(t));
pf := MUX(0, ADR(f), pf);
pa := SEL(g, pa, ADR(a));
pd := SEL(g, pd, ADR(px^));
pd := SEL(g, pd, ADR(pt^.b));
pd := SEL(g, pd, ADR(t.a));
pd := SEL(g, pd, ADR(a[1]));
END_PROGRAM`,
        options,
      );
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([]);
      expect(r.cppCode).toContain("PS = SEL(G, PS, &(S1));");
      expect(r.cppCode).toContain("PA = SEL(G, PA, &(A));");
    },
  );

  it.each([
    [
      "s10 : STRING(10); ps : POINTER TO STRING;",
      "ps := SEL(g, ps, ADR(s10));",
      "'SEL' mixes POINTER TO STRING(254) and POINTER TO STRING(10); a selection takes one type",
    ],
    [
      "s80 : STRING(80); ps : POINTER TO STRING;",
      "ps := SEL(g, ps, ADR(s80));",
      "'SEL' mixes POINTER TO STRING(254) and POINTER TO STRING(80); a selection takes one type",
    ],
    [
      "a3 : ARRAY[0..3] OF DINT; pa : POINTER TO ARRAY[0..2] OF DINT;",
      "pa := SEL(g, pa, ADR(a3));",
      "'SEL' mixes POINTER TO ARRAY[0..2] OF DINT and POINTER TO ARRAY[0..3] OF DINT; a selection takes one type",
    ],
    [
      "p3 : POINTER TO ARRAY[0..3] OF DINT; pa : POINTER TO ARRAY[0..2] OF DINT;",
      "pa := SEL(g, pa, p3);",
      "'SEL' mixes POINTER TO ARRAY[0..2] OF DINT and POINTER TO ARRAY[0..3] OF DINT; a selection takes one type",
    ],
  ])(
    "refuses a STRING length or ARRAY bounds mismatch: %s",
    (vars, body, message) => {
      const r = compile(`PROGRAM MAIN
VAR g : BOOL; ${vars} END_VAR
${body}
END_PROGRAM`);
      expect(r.errors.map((e) => e.message)).toEqual([message]);
    },
  );
});

describe("S20 item 7: a REF_TO beside ADR in SEL/MUX, and a REF_TO into a POINTER TO", () => {
  const refSel = (body: string): string => `FUNCTION FR : DWORD
VAR_INPUT r : REF_TO DWORD; END_VAR
FR := r^;
END_FUNCTION
FUNCTION FP : DWORD
VAR_INPUT p : POINTER TO DWORD; END_VAR
FP := p^;
END_FUNCTION
${selection(body)}`;

  it("warns by default and is an error under --strict", () => {
    const body = `ro := SEL(g, rp, ADR(x));
ro := MUX(k, ADR(x), rp);
x := FR(SEL(g, rp, ADR(x)));`;
    const messages = [
      "'SEL' mixes REF_TO DWORD and POINTER TO DWORD through ADR; the selection is a REF_TO DWORD",
      "'MUX' mixes POINTER TO DWORD and REF_TO DWORD through ADR; the selection is a REF_TO DWORD",
      "'SEL' mixes REF_TO DWORD and POINTER TO DWORD through ADR; the selection is a REF_TO DWORD",
    ];
    const byDefault = compile(refSel(body), { features: ["+ref_assign"] });
    expect(byDefault.errors).toEqual([]);
    expect(byDefault.warnings.map((w) => w.message)).toEqual(messages);
    expect(byDefault.cppCode).toContain("RO = SEL(G, RP, &(X));");
    const strict = compile(refSel(body), {
      features: ["+ref_assign"],
      strict: true,
    });
    expect(strict.errors.map((e) => e.message)).toEqual(messages);
  });

  it.each([
    [
      "o := SEL(g, rp, ADR(x));",
      "Cannot assign REF_TO DWORD to POINTER TO DWORD: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ],
    [
      "o := rp;",
      "Cannot assign REF_TO DWORD to POINTER TO DWORD: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ],
    [
      "o := REF(x);",
      "Cannot assign REF_TO DWORD to POINTER TO DWORD: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ],
    [
      "x := FP(rp);",
      "Cannot pass REF_TO DWORD to the POINTER TO input 'p': a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ],
    [
      "x := FP(REF(x));",
      "Cannot pass REF_TO DWORD to the POINTER TO input 'p': a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ],
    [
      "x := FP(SEL(g, rp, ADR(x)));",
      "Cannot pass REF_TO DWORD to the POINTER TO input 'p': a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ],
  ])(
    "refuses a REF_TO into a POINTER TO in every mode: %s",
    (body, message) => {
      for (const [, options] of MODES) {
        const r = compile(refSel(body), {
          ...options,
          features: ["+ref_assign"],
        });
        // Under --strict the selection itself is the one error
        expect(r.errors.map((e) => e.message)).toEqual(
          options.strict === true && body.includes("ADR")
            ? [
                "'SEL' mixes REF_TO DWORD and POINTER TO DWORD through ADR; the selection is a REF_TO DWORD",
              ]
            : [message],
        );
      }
    },
  );

  it("refuses a REF_TO into a POINTER TO alias and from a member or a call", () => {
    const r = compile(
      `TYPE PD : POINTER TO DINT; END_TYPE
TYPE SR : STRUCT r : REF_TO DINT; END_STRUCT END_TYPE
FUNCTION FRR : REF_TO DINT
VAR_INPUT r : REF_TO DINT; END_VAR
FRR := r;
END_FUNCTION
PROGRAM MAIN
VAR x : DINT; r : REF_TO DINT; pa : PD; s : SR; po : POINTER TO DINT; END_VAR
r := REF(x);
pa := r;
po := s.r;
po := FRR(r);
END_PROGRAM`,
      { features: ["+ref_assign"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual(
      Array(3).fill(
        "Cannot assign REF_TO DINT to POINTER TO DINT: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
      ),
    );
  });
});

describe("S20 item 7 re-review: declared types in SEL/MUX", () => {
  const PRELUDE = `TYPE E : (EA, EB, EC); END_TYPE
TYPE ST : STRUCT a : DINT; b : DINT; END_STRUCT END_TYPE
TYPE SA : ST; END_TYPE
TYPE MYSTRINGREC : STRUCT a : DINT; END_STRUCT END_TYPE
TYPE SM : STRUCT m : STRING; arr : ARRAY[0..2] OF DINT; p : POINTER TO DINT; END_STRUCT END_TYPE`;
  const program = (vars: string, body: string): string => `${PRELUDE}
PROGRAM MAIN
VAR g : BOOL; x : DINT; ${vars} END_VAR
${body}
END_PROGRAM`;

  it.each(MODES)(
    "keeps ADR a pointer beside a member, element or dereferenced pointer (%s)",
    (_m, options) => {
      const r = compile(
        program(
          "s : SM; ap : ARRAY[0..1] OF POINTER TO DINT; pp : POINTER TO POINTER TO DINT; q : POINTER TO DINT;",
          `q := SEL(g, s.p, ADR(x));
q := SEL(g, ap[0], ADR(x));
q := MUX(0, pp^, ADR(x));`,
        ),
        options,
      );
      expect(r.errors).toEqual([]);
      expect(r.cppCode).toContain("Q = SEL(G, S.P, &(X));");
      expect(r.cppCode).not.toContain("XWORD_t");
    },
  );

  it.each(MODES)(
    "accepts ADR of a STRING member or element, an ARRAY member, an enumeration, a STRUCT alias and a default-length STRING (%s)",
    (_m, options) => {
      const r = compile(
        program(
          `s : SM; psm : POINTER TO SM; ps : POINTER TO STRING; as10 : ARRAY[0..1] OF STRING(10); ps10 : POINTER TO STRING(10);
  pa : POINTER TO ARRAY[0..2] OF DINT; e : E; pe : POINTER TO E; ta : SA; t : ST; pt : POINTER TO ST; pta : POINTER TO SA;
  s254 : STRING(254); m : MYSTRINGREC; pm : POINTER TO MYSTRINGREC;`,
          `ps := SEL(g, ps, ADR(s.m));
ps := SEL(g, ps, ADR(psm^.m));
ps10 := SEL(g, ps10, ADR(as10[1]));
pa := SEL(g, pa, ADR(s.arr));
pe := SEL(g, pe, ADR(e));
pt := SEL(g, pt, ADR(ta));
pta := SEL(g, pta, ADR(t));
ps := SEL(g, ps, ADR(s254));
pm := SEL(g, pm, ADR(m));`,
        ),
        options,
      );
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([]);
    },
  );

  it("compares a STRING with no length written as STRING(80) under string_default_80", () => {
    const src = program(
      "s80 : STRING(80); s254 : STRING(254); ps : POINTER TO STRING;",
      `ps := SEL(g, ps, ADR(s80));
ps := SEL(g, ps, ADR(s254));`,
    );
    expect(
      compile(src, { features: ["+string_default_80"] }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([
      "'SEL' mixes POINTER TO STRING(80) and POINTER TO STRING(254); a selection takes one type",
    ]);
    expect(compile(src).errors.map((e) => e.message)).toEqual([
      "'SEL' mixes POINTER TO STRING(254) and POINTER TO STRING(80); a selection takes one type",
    ]);
  });

  it("still refuses a member pointer beside ADR of another type", () => {
    const r = compile(
      program(
        "s : SM; t : ST; q : POINTER TO DINT;",
        "q := SEL(g, s.p, ADR(t));",
      ),
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'SEL' mixes POINTER TO DINT and POINTER TO ST; a selection takes one type",
    ]);
  });

  it.each(MODES)(
    "refuses SEL/MUX of REF_TO inputs stored into a POINTER TO (%s)",
    (_m, options) => {
      const r = compile(
        program(
          "r, r2 : REF_TO DINT; p : POINTER TO DINT;",
          `r := REF(x); r2 := r;
p := SEL(g, r, r2);
p := MUX(0, r, r2);`,
        ),
        { ...options, features: ["+ref_assign"] },
      );
      expect(r.errors.map((e) => e.message)).toEqual(
        Array(2).fill(
          "Cannot assign REF_TO DINT to POINTER TO DINT: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
        ),
      );
      expect(r.warnings).toEqual([]);
    },
  );

  it("reports one error for a refused selection stored into a REF_TO", () => {
    const r = compile(
      program(
        "s20 : STRING(20); rs, ro : REF_TO STRING(10);",
        "ro := SEL(TRUE, rs, ADR(s20));",
      ),
      { features: ["+ref_assign"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'SEL' mixes REF_TO STRING(10) and POINTER TO STRING(20); a selection takes one type",
    ]);
  });
});

describe("S20 item 7: selections with the bundled libraries (SEL/MUX return ANY there)", () => {
  const libraries = discoverStlibs(path.resolve(__dirname, "../../libs"));
  const src = `TYPE E : (EA, EB, EC); END_TYPE
TYPE ST : STRUCT a : DINT; b : DINT; END_STRUCT END_TYPE
TYPE SA : ST; END_TYPE
TYPE MYSTRINGREC : STRUCT a : DINT; END_STRUCT END_TYPE
FUNCTION FT : POINTER TO ST
VAR_INPUT p : POINTER TO ST; END_VAR
FT := p;
END_FUNCTION
PROGRAM MAIN
VAR g : BOOL; t, t2 : ST; pt : POINTER TO ST; ta : SA; pta : POINTER TO SA; e : E; pe : POINTER TO E;
  m : MYSTRINGREC; pm : POINTER TO MYSTRINGREC; s : STRING; ps : POINTER TO STRING; END_VAR
pt := SEL(g, pt, ADR(t));
pt := SEL(g, pt, ADR(ta));
pta := SEL(g, pta, ADR(t));
pe := MUX(0, pe, ADR(e));
pm := SEL(g, pm, ADR(m));
ps := SEL(g, ps, ADR(s));
pt := SEL(g, FT(ADR(t2)), ADR(t));
END_PROGRAM`;

  it.each(MODES)("types the selection as the pointer's (%s)", (_m, options) => {
    for (const libs of [{ libraries }, {}]) {
      const r = compile(src, { ...options, ...libs });
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([]);
    }
  });

  it("reports one error for a refused selection into a POINTER TO", () => {
    const r = compile(
      `PROGRAM MAIN
VAR x : DINT; r : REF_TO DINT; p : POINTER TO DINT; END_VAR
r := REF(x);
p := SEL(TRUE, p, r);
END_PROGRAM`,
      { libraries },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'SEL' mixes POINTER TO DINT and REF_TO DINT; a selection takes one type",
    ]);
  });

  it("names a STRING pointer by its length beside a call's pointer", () => {
    const r = compile(
      `FUNCTION FD : POINTER TO DINT
VAR_INPUT p : POINTER TO DINT; END_VAR
FD := p;
END_FUNCTION
PROGRAM MAIN
VAR y : DINT; s10 : STRING(10); q : POINTER TO DINT; END_VAR
q := SEL(TRUE, FD(ADR(y)), ADR(s10));
END_PROGRAM`,
      { libraries },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'SEL' mixes POINTER TO DINT and POINTER TO STRING(10); a selection takes one type",
    ]);
  });
});

describe("S20 item 7: a selection is typed by its pointer, whatever the input order", () => {
  const libraries = discoverStlibs(path.resolve(__dirname, "../../libs"));
  const program = (body: string): string => `FUNCTION FRD : DINT
VAR_INPUT a : REF_TO DINT; END_VAR
FRD := 0;
END_FUNCTION
PROGRAM MAIN
VAR x, y, out : DINT; xi : INT; g : BOOL; q, px : POINTER TO DINT; pi : POINTER TO INT;
  r1, rr : REF_TO DINT; lw : LWORD; END_VAR
${body}
END_PROGRAM`;
  const run = (body: string, strict = false) =>
    compile(program(body), {
      libraries,
      strict,
      features: ["+call_result_access"],
    });

  it("selects a REF_TO beside REF(x) as that REF_TO, also dereferenced", () => {
    const r = run(
      "r1 := SEL(g, r1, REF(y)); out := SEL(g, r1, REF(y))^; out := SEL(g, REF(y), r1)^;",
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it.each([
    "rr := SEL(TRUE, q, ADR(x));",
    "rr := SEL(TRUE, ADR(x), q);",
    "out := FRD(MUX(1, q, ADR(x)));",
  ])("refuses a POINTER TO selection into a REF_TO once: %s", (stmt) => {
    const r = run(stmt);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]!.message).toMatch(
      /^Cannot assign POINTER TO DINT to REF_TO DINT: a REF_TO can only /,
    );
  });

  it.each([
    "pi := SEL(TRUE, ADR(x), q);",
    "pi := SEL(TRUE, q, ADR(x));",
    "pi := SEL(FALSE, ADR(x), q);",
    "pi := MUX(1, ADR(x), q);",
  ])("refuses %s under --strict as pi := q is", (stmt) => {
    const r = run(stmt, true);
    expect(r.errors.map((e) => e.message)).toEqual([
      "Implicit conversion from DINT to INT is not allowed; use DINT_TO_INT",
    ]);
  });

  it("refuses REF_TO beside ADR of a dereference (a raw address)", () => {
    const r = run("rr := SEL(g, r1, ADR(px^));");
    expect(r.errors.map((e) => e.message)).toEqual([
      "'SEL' mixes REF_TO DINT and POINTER TO DINT; a selection takes one type",
    ]);
  });

  it("reports a refused selection once when it is dereferenced or converted", () => {
    expect(run("out := SEL(g, q, rr)^;").errors).toHaveLength(1);
    expect(run("lw := SEL(g, q, lw);", true).errors).toHaveLength(1);
  });
});
