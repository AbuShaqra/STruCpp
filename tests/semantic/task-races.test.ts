// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * In a threaded build a file-level global has no lock: one that a task
 * stores and another uses gives a warning where its value takes several
 * words, and so does a function block instance two tasks run. Uses that
 * cannot meet, or are not certain to, give none.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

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
VAR k : INT; ls : S1; l : STRING; END_VAR
${a}
END_PROGRAM
PROGRAM PB
VAR k : INT; ls : S1; l : STRING; END_VAR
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
): string[] => {
  const { errors, warnings } = compile(source(globals, a, b), { threaded });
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

  it("does not warn in a build that is not threaded", () => {
    expect(races(["", "s := 'b';", "l := s;"], false)).toEqual([]);
  });
});
