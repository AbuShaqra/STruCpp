// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 7, severities: a query source interface that does not EXTEND
 * __SYSTEM.IQueryInterface warns (an error under --strict), and SEL/MUX take
 * `ADR(x)` beside a pointer as `POINTER TO` x's type.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const QUERY_FEATURES = [
  "+reference_to",
  "+query_interface",
  "+query_pointer",
];

const plainSource = (call: string): string => `INTERFACE IB EXTENDS __SYSTEM.IQueryInterface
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
    const r = compile(plainSource("ok := __QUERYINTERFACE(f, b);"), {
      features: QUERY_FEATURES,
    });
    expect(r.errors.map((e) => e.message)).toEqual([
      "__QUERYINTERFACE needs an interface variable as its source",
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
      "ro := SEL(g, rp, ADR(x));",
      "'SEL' mixes REF_TO DWORD and POINTER TO DWORD; a selection takes one type",
    ],
    [
      "o := SEL(g, p, ADR(x) + 4);",
      "'SEL' mixes POINTER TO DWORD and __XWORD; a selection takes one type",
    ],
  ])("refuses %s", (body, message) => {
    for (const [, options] of MODES) {
      const r = compile(selection(body), {
        ...options,
        features: ["+ref_assign"],
      });
      expect(r.errors.map((e) => e.message)).toEqual([message]);
    }
  });
});
