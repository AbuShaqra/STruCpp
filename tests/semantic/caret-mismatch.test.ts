// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `p.x` without the `^` a POINTER TO needs, and `^` on something that is no
 * pointer, are reported by the compiler instead of failing in g++.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const errorsOf = (statement: string): string[] =>
  compile(
    `TYPE LINK : STRUCT k : INT; END_STRUCT END_TYPE
TYPE PLINK : POINTER TO LINK; END_TYPE
TYPE DEEP : STRUCT
  ps : POINTER TO LINK; al : PLINK; txt : STRING; rn : REFERENCE TO LINK; w : WORD;
  pp : POINTER TO POINTER TO INT; pa : POINTER TO ARRAY[0..2] OF INT;
  ax : ARRAY[0..1] OF POINTER TO LINK;
END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT n : LINK; END_VAR
PROPERTY PQ : POINTER TO LINK
GET
PQ := ADR(n);
END_GET
END_PROPERTY
METHOD M : INT
M := n.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  pn : POINTER TO LINK; v : LINK; i : INT; s1 : DEEP; q : POINTER TO DEEP; f : FB; pf : POINTER TO FB;
  rp : REFERENCE TO LINK; pw : POINTER TO WORD; txt : STRING; b : BOOL; aq : ARRAY[0..1] OF POINTER TO DEEP;
END_VAR
${statement}
END_PROGRAM
`,
  ).errors.map((e) => e.message);

describe("a missing ^", () => {
  it.each([
    ["pn.k := 1;", "pn", "pn^.k"],
    ["i := pn.k;", "pn", "pn^.k"],
    ["b := pw.3;", "pw", "pw^.3"],
    ["s1.ps.k := 1;", "s1.ps", "s1.ps^.k"],
    ["s1.al.k := 1;", "s1.al", "s1.al^.k"],
    ["q^.ps.k := 1;", "q^.ps", "q^.ps^.k"],
    ["i := s1.ax[1].k;", "s1.ax[...]", "s1.ax[...]^.k"],
    ["aq[0].w := 1;", "aq[...]", "aq[...]^.w"],
    ["i := f.PQ.k;", "f.PQ", "f.PQ^.k"],
    ["i := pf^.PQ.k;", "pf^.PQ", "pf^.PQ^.k"],
  ])("reports %s", (statement, pointer, right) => {
    expect(errorsOf(statement)).toEqual([
      `'${pointer}' is a POINTER TO; its target is reached with '^': '${right}'`,
    ]);
  });
});

describe("a ^ on no pointer", () => {
  it.each([
    ["i^ := 1;", "i", "INT"],
    ["v^.k := 1;", "v", "LINK"],
    ["txt^ := 'a';", "txt", "STRING"],
    ["s1.txt^ := 'a';", "s1.txt", "STRING"],
    ["q^.w^ := 1;", "q^.w", "WORD"],
    ["q^.pp^^^ := 1;", "q^.pp^^", "INT"],
    ["q^.pa^^ := 1;", "q^.pa^", "an ARRAY"],
    ["f^.n.k := 1;", "f", "FB"],
  ])("reports %s", (statement, path, type) => {
    expect(errorsOf(statement)).toEqual([
      `'${path}' is ${type}, not a POINTER TO or REF_TO: '^' does not apply to it`,
    ]);
  });

  it("names a REFERENCE TO as dereferenced implicitly", () => {
    for (const path of ["rp", "s1.rn", "q^.rn"]) {
      expect(errorsOf(`${path}^.k := 1;`)).toEqual([
        `'${path}' is a REFERENCE TO, dereferenced implicitly: '^' does not apply to it`,
      ]);
    }
  });
});

describe("right accesses", () => {
  it.each([
    "pn^.k := 1;",
    "pn[1].k := 1;",
    "b := pw^.3;",
    "s1.al^.k := s1.ps^.k;",
    "s1.rn.k := rp.k;",
    "s1.ax[1]^.k := aq[0]^.ax[1]^.k;",
    "s1.pp^^ := q^.pa^[1];",
    "i := pf^.PQ^.k + f.PQ^.k + f.M();",
    "s1.ps := pn; q := aq[0];",
  ])("takes %s", (statement) => {
    expect(errorsOf(statement)).toEqual([]);
  });

  it("checks the value stored through two pointers", () => {
    expect(errorsOf("s1.pp^^ := txt;")).toEqual([
      "Cannot assign STRING to INT",
    ]);
  });
});
