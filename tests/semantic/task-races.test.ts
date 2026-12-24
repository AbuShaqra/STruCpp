// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * In a threaded build a file-level global has no lock: one that a task
 * stores and another uses gives a warning where its value takes several
 * words, and so does a function block instance two tasks run. Uses that
 * cannot meet, or are not certain to, give none. A block in an ARRAY or a
 * STRUCT counts as one of its own does, and a VAR_STAT as a global.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const LOOP = "FOR k := 1 TO 3 DO fa[k](); END_FOR;";
const OWN = "VAR own1 : F3; own2 : F4; own3 : F5; own4 : F6; END_VAR";
const STATICS = `FUNCTION_BLOCK F3
VAR_STAT n1 : DINT; END_VAR
METHOD Get : INT Get := DINT_TO_INT(n1); END_METHOD
n1 := n1 + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK F4
METHOD M
VAR_STAT n2 : DINT; END_VAR
n2 := n2 + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Counted : INT
VAR_STAT n3 : INT; END_VAR
n3 := n3 + 1;
Counted := n3;
END_FUNCTION
FUNCTION_BLOCK F5
VAR_STAT text : STRING; END_VAR
METHOD W text := 'a'; END_METHOD
METHOD R : STRING R := text; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK F6
VAR_STAT inner : FB; END_VAR
METHOD M
VAR_STAT local : FB; END_VAR
local();
END_METHOD
inner();
END_FUNCTION_BLOCK
`;
const source = (globals: string, a: string, b: string): string => `
TYPE S0 : STRUCT p : INT; q : INT; END_STRUCT END_TYPE
TYPE S1 : STRUCT x : INT; t : STRING(20); part : S0; END_STRUCT END_TYPE
TYPE TA : ARRAY[0..3] OF S0; END_TYPE
INTERFACE I1 METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK F1 IMPLEMENTS I1
METHOD M : INT s := 'a'; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK F2 IMPLEMENTS I1
METHOD M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT n : INT; END_VAR
n := n + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR b1 : FB; b2 : FB; END_VAR
METHOD One : INT b1(i := 1); END_METHOD
METHOD Two : INT b2(i := 1); END_METHOD
END_FUNCTION_BLOCK
TYPE SF : STRUCT f : FB; f2 : FB; a : ARRAY[0..1] OF FB; END_STRUCT END_TYPE
TYPE TSF : ARRAY[0..1] OF SF; TFH : ARRAY[0..1] OF FH; END_TYPE
(*STATIC*)
FUNCTION Put : INT
VAR_EXTERNAL s : STRING; END_VAR
s := 'a';
END_FUNCTION
FUNCTION Hidden : INT
VAR s : STRING; END_VAR
s := 'a';
END_FUNCTION
VAR_GLOBAL s : STRING; ${globals} END_VAR
PROGRAM PA
VAR k : INT; ls : S1; l : STRING; own : FB; END_VAR
(*OWN*)
${a}
END_PROGRAM
PROGRAM PB
VAR k : INT; ls : S1; l : STRING; own : FB; END_VAR
(*OWN*)
${b}
END_PROGRAM
CONFIGURATION Cfg
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
`;
const races = (
  [globals, a, b]: readonly [string, string, string],
  threaded = true,
  features?: string[],
): string[] => {
  const { errors, warnings } = compile(
    source(globals, a, b)
      .replace("(*STATIC*)", features ? STATICS : "")
      .replaceAll("(*OWN*)", features ? OWN : ""),
    { threaded, ...(features ? { features } : {}) },
  );
  expect(errors).toEqual([]);
  return warnings
    .filter((w) => w.message.includes("STRUCPP_THREADED"))
    .map((w) => w.message);
};

describe("file-level globals two tasks use", () => {
  it.each([
    ["a STRING", ["", "s := 'b';", "l := s;"], "s"],
    ["two stores", ["", "s := 'b';", "s := 'c';"], "s"],
    ["a STRUCT", ["g : S1;", "g := ls;", "ls := g;"], "g"],
    ["a STRING field", ["g : S1;", "g := ls;", "l := g.t;"], "g"],
    ["a nested STRUCT", ["g : S1;", "g.part := ls.part;", "ls := g;"], "g"],
    ["an element", ["g : TA;", "g[1] := g[2];", "ls.part := g[1];"], "g"],
    ["a store in a FUNCTION", ["", "Put();", "l := s;"], "s"],
    ["a store in a METHOD", ["o : F1;", "o.M();", "l := s;"], "s"],
  ] as const)("warns about %s", (_name, program, global) => {
    expect(races(program)).toEqual([
      expect.stringContaining(
        `The global '${global}' is stored by task 'T1' and used by task 'T2'`,
      ),
    ]);
  });

  it("warns about a function block instance both run", () => {
    expect(races(["f : FB;", "f(i := 1);", "f(i := 2);"])).toEqual([
      expect.stringContaining(
        "The tasks 'T1' and 'T2' both run the function block instance 'f'",
      ),
    ]);
  });

  it.each([
    ["reads only", ["", "l := s;", "l := s;"]],
    ["a value of one word", ["g : INT;", "g := 1;", "k := g;"]],
    ["different fields", ["g : S1;", "g.x := 1;", "l := g.t;"]],
    ["a field of one word", ["g : S1;", "g := ls;", "k := g.x;"]],
    ["different elements", ["g : TA;", "g[1] := g[2];", "ls.part := g[3];"]],
    ["an unknown index", ["g : TA;", "g[k] := g[2];", "ls.part := g[3];"]],
    ["a local of the name", ["", "Hidden();", "l := s;"]],
    ["one of several types", ["o : I1;", "o.M();", "l := s;"]],
    ["an output", ["f : FB;", "f(i := 1);", "k := f.n;"]],
    ["different members", ["h : FH;", "h.One();", "h.Two();"]],
  ] as const)("does not warn about %s", (_name, program) => {
    expect(races(program)).toEqual([]);
  });

  const held = (name: string): unknown[] => [
    expect.stringContaining(
      `The tasks 'T1' and 'T2' both run a function block instance held in '${name}'`,
    ),
  ];
  const ARRAY = "fa : ARRAY[0..3] OF FB;";

  it.each([
    ["an element", [ARRAY, "fa[1](i := 1);", "fa[1](i := 2);"], "fa"],
    ["the element 0 of an unset index", [ARRAY, "fa[k]();", "fa[k]();"], "fa"],
    ["a loop over them", [ARRAY, LOOP, LOOP], "fa"],
    ["a loop that meets one", [ARRAY, LOOP, "fa[2]();"], "fa"],
    ["a STRUCT's member", ["g : SF;", "g.f();", "g.f();"], "g"],
    ["an element's member", ["g : TSF;", "g[1].f();", "g[1].f();"], "g"],
    ["a member ARRAY's element", ["g : SF;", "g.a[1]();", "g.a[1]();"], "g"],
    ["a METHOD of an element", ["g : TFH;", "g[1].One();", "g[1].One();"], "g"],
    ["a block's member by two ways", ["h : FH;", "h.One();", "h.b1();"], "h"],
  ] as const)("warns about a block both run: %s", (_name, program, global) => {
    expect(races(program)).toEqual(held(global));
  });

  it.each([
    ["other elements", [ARRAY, "fa[1]();", "fa[2]();"]],
    ["other parts by loops", [ARRAY, LOOP, "fa[0]();"]],
    ["an index that is set", [ARRAY, "k := ls.x; fa[k]();", "fa[1]();"]],
    [
      "a loop that chooses",
      [
        ARRAY,
        "FOR k := 1 TO 3 DO IF k = 1 THEN fa[k](); END_IF; END_FOR;",
        LOOP,
      ],
    ],
    [
      "a loop that ends early",
      [
        ARRAY,
        "FOR k := 1 TO 3 DO IF k = 1 THEN EXIT; END_IF; fa[k](); END_FOR;",
        LOOP,
      ],
    ],
    ["other members", ["g : SF;", "g.f();", "g.f2();"]],
    [
      "an ARRAY of an interface",
      ["g : ARRAY[0..1] OF I1;", "g[0].M();", "g[0].M();"],
    ],
    ["blocks of their own", ["", "own(i := 1);", "own(i := 1);"]],
  ] as const)("does not warn about blocks: %s", (_name, program) => {
    expect(races(program)).toEqual([]);
  });

  const shared = (name: string): unknown[] => [
    expect.stringContaining(
      `The tasks 'T1' and 'T2' both use the VAR_STAT '${name}', which is one for all instances and calls`,
    ),
  ];

  it.each([
    ["of a block", "own1();", "own1();", "n1"],
    ["of a METHOD", "own2.M();", "own2.M();", "n2"],
    ["of a FUNCTION", "k := Counted();", "k := Counted();", "n3"],
    ["read as a STRING", "own3.W();", "own3.R();", "text"],
    ["that is a block", "own4();", "own4();", "inner"],
    ["of a METHOD that is a block", "own4.M();", "own4.M();", "local"],
  ] as const)("warns about a VAR_STAT %s", (_name, a, b, variable) => {
    expect(races(["", a, b], true, ["+var_stat"])).toEqual(shared(variable));
  });

  it.each([
    ["one word read", "own1();", "k := own1.Get();"],
    ["read by both", "own3.R();", "own3.R();"],
    ["used by one", "own1();", "own2.M();"],
  ] as const)("does not warn about a VAR_STAT: %s", (_name, a, b) => {
    expect(races(["", a, b], true, ["+var_stat"])).toEqual([]);
  });

  it("does not warn in a build that is not threaded", () => {
    expect(races(["", "s := 'b';", "l := s;"], false)).toEqual([]);
  });
});
