// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * What pointers and references refuse, with its message.
 */

import { describe, it, expect } from "vitest";
import * as fs from "fs";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";

const DEFAULT: CompileOptions = {};
const IEC3: CompileOptions = { dialect: "iec-3" };
const STRICT: CompileOptions = { strict: true };
const TWINCAT: CompileOptions = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};

interface Case {
  name: string;
  options: CompileOptions[];
  /** The only errors, as `line: message`. */
  errors: string[];
  source: string;
}

const CASES: Case[] = [
  {
    name: "refuses a comparison with NULL stored in a STRING",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: ["3: Cannot assign BOOL to STRING"],
    source: `PROGRAM Main
VAR p : REF_TO INT; s : STRING; END_VAR
s := p <> NULL;
END_PROGRAM`,
  },
  {
    name: "refuses a comparison with NULL stored in a TIME",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: ["3: Cannot assign BOOL to TIME"],
    source: `PROGRAM Main
VAR p : REF_TO INT; t : TIME; END_VAR
t := NULL = p;
END_PROGRAM`,
  },
  {
    name: "refuses a comparison with NULL stored in a STRUCT",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: ["4: Cannot assign BOOL to S"],
    source: `TYPE S : STRUCT a : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR p : REF_TO INT; t : S; END_VAR
t := p <> NULL;
END_PROGRAM`,
  },
  {
    name: "refuses LEN of a comparison with NULL",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: ["3: Argument 'IN' of 'LEN' expects ANY_STRING, got BOOL"],
    source: `PROGRAM Main
VAR p : REF_TO INT; r : INT; END_VAR
r := LEN(p = NULL);
END_PROGRAM`,
  },
  {
    name: "refuses the order of a REF_TO and NULL",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: [
      "3: A REF_TO has no order; compare it with = or <>, or use a POINTER TO and ADR(...) to order addresses",
    ],
    source: `PROGRAM Main
VAR p : REF_TO INT; r : INT; END_VAR
IF p > NULL THEN r := 1; END_IF;
END_PROGRAM`,
  },
  {
    name: "refuses a store to an address output and to parts of an output",
    options: [DEFAULT, TWINCAT],
    errors: [
      "7: 'p' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written",
      "8: 'U' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written",
      "9: 'U' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written",
      "10: 'w' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written",
      "11: 'ps' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written",
    ],
    source: `TYPE U : STRUCT p : POINTER TO INT; a : ARRAY[0..1] OF INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT p : POINTER TO INT; u : U; w : WORD; ps : ARRAY[0..1] OF POINTER TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; x : INT; q : POINTER TO FB; END_VAR
a.p := ADR(x);
a.u.p := ADR(x);
a.u.a[1] := 3;
a.w.3 := TRUE;
a.ps[1] := ADR(x);
END_PROGRAM`,
  },
  {
    name: "refuses a store to an output of the block an output points to",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: [
      "9: 'o' is a VAR_OUTPUT of FUNCTION_BLOCK 'N'; from outside it can be read, not written",
    ],
    source: `FUNCTION_BLOCK N VAR_OUTPUT o : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR n : N; END_VAR
VAR_OUTPUT p : REF_TO N; END_VAR
p := REF(n);
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r : INT; END_VAR
a(); a.p^.o := 4;
END_PROGRAM`,
  },
  {
    name: "refuses an address offset by a value of another type",
    options: [DEFAULT, TWINCAT, STRICT],
    errors: [
      "6: An address can only be offset by + or - an integer, not by REAL",
      "7: An address can only be offset by + or - an integer, not by REAL",
      "8: An address can only be offset by + or - an integer, not by REAL",
      "9: An address can only be offset by + or - an integer, not by BOOL",
      "10: An address can only be offset by + or - an integer, not by TIME",
      "11: An address can only be offset by + or - an integer, not by DATE",
      "12: An address can only be offset by + or - an integer, not by STRING",
      "13: An address can only be offset by + or - an integer, not by STRING",
      "14: An address can only be offset by + or - an integer, not by WSTRING",
      "15: An address can only be offset by + or - an integer, not by S1",
      "16: An address can only be offset by + or - an integer, not by FB",
    ],
    source: `TYPE S1 : STRUCT a : INT; END_STRUCT; AR : REAL; END_TYPE
FUNCTION F : INT VAR_INPUT i : POINTER TO INT; END_VAR END_FUNCTION
FUNCTION_BLOCK FB END_FUNCTION_BLOCK
PROGRAM Main
VAR p : POINTER TO INT; x : INT; rl : REAL; ar : AR; b : BOOL; t : TIME; d : DATE; s : STRING; ws : WSTRING; st : S1; f1 : FB; r : INT; END_VAR
p := p + rl;
p := p - ar;
p := 1.5 + p;
p := p + b;
p := p + t;
p := p - d;
p := p + s;
p := p + '2';
p := p + ws;
p := p + st;
p := p + f1;
END_PROGRAM`,
  },
  {
    name: "refuses a non-integer offset in chains, arguments, comparisons and FOR",
    options: [DEFAULT, TWINCAT, STRICT],
    errors: [
      "6: An address can only be offset by + or - an integer, not by REAL",
      "7: An address can only be offset by + or - an integer, not by REAL",
      "8: An address can only be offset by + or - an integer, not by REAL",
      "9: An address can only be offset by + or - an integer, not by REAL",
      "10: FOR control variable 'p' is a POINTER TO, which steps by an integer, not by REAL",
    ],
    source: `TYPE S1 : STRUCT a : INT; END_STRUCT; AR : REAL; END_TYPE
FUNCTION F : INT VAR_INPUT i : POINTER TO INT; END_VAR END_FUNCTION
FUNCTION_BLOCK FB END_FUNCTION_BLOCK
PROGRAM Main
VAR p : POINTER TO INT; x : INT; rl : REAL; ar : AR; b : BOOL; t : TIME; d : DATE; s : STRING; ws : WSTRING; st : S1; f1 : FB; r : INT; END_VAR
p := p + 1 + 1.5;
p := ADR(x) + (x + rl);
r := F(p + rl);
IF p + 1.5 = p THEN r := 1; END_IF;
FOR p := ADR(x) TO ADR(x) BY 1.5 DO r := 1; END_FOR;
END_PROGRAM`,
  },
  {
    name: "refuses a wrong number of indices behind an address",
    options: [DEFAULT, TWINCAT],
    errors: [
      "10: 'p^' has 2 dimensions but is indexed with 1 index.",
      "11: 'pp^^' has 2 dimensions but is indexed with 1 index.",
      "12: 's1.p^' has 2 dimensions but is indexed with 1 index.",
      "13: 'e[...]^' has 2 dimensions but is indexed with 1 index.",
      "14: 'ps^.m' has 2 dimensions but is indexed with 1 index.",
      "15: 'a1^' has 1 dimension but is indexed with 2 indices.",
      "16: 'f.p^' has 2 dimensions but is indexed with 1 index.",
      "17: 'p[...]' has 2 dimensions but is indexed with 1 index.",
      "18: Cannot index 'pi^': a value of type 'INT' is not an ARRAY",
      "5: 'p^' has 2 dimensions but is indexed with 1 index.",
    ],
    source: `TYPE A2 : ARRAY[0..1, 0..1] OF INT; LP : POINTER TO A2; S : STRUCT p : REF_TO A2; m : A2; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT p : POINTER TO ARRAY[0..1, 0..1] OF INT; END_VAR
METHOD PUBLIC M : INT
M := p^[0];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR p : LP; pp : POINTER TO LP; ps : POINTER TO S; s1 : S; e : ARRAY[0..1] OF REF_TO A2; a1 : POINTER TO ARRAY[0..1] OF INT; pi : POINTER TO INT; f : FB; r : INT; END_VAR
r := p^[1];
r := pp^^[1];
s1.p^[1] := 3;
r := e[1]^[0];
r := ps^.m[1];
r := a1^[0, 1];
r := f.p^[1];
r := p[0][1];
r := pi^[1];
END_PROGRAM`,
  },
  {
    name: "refuses a wrong number of indices behind a REF_TO",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: ["5: 'p^' has 2 dimensions but is indexed with 1 index."],
    source: `TYPE A2 : ARRAY[0..1, 0..1] OF INT; END_TYPE
PROGRAM Main
VAR a : A2; p : REF_TO A2; r : INT; END_VAR
p := REF(a);
r := p^[1];
END_PROGRAM`,
  },
  {
    name: "refuses NULL beside references of two types and beside an integer",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: [
      "3: 'MUX' mixes REF_TO INT and REF_TO REAL and REF_TO INT; a selection takes one type",
      "4: 'SEL' mixes REF_TO INT and INT; a selection takes one type",
    ],
    source: `PROGRAM Main
VAR p : REF_TO INT; q : REF_TO REAL; g : BOOL; END_VAR
p := MUX(1, p, q, NULL);
p := SEL(g, p, 5);
END_PROGRAM`,
  },
  {
    name: "refuses initial values of a REF_TO that are no reference to its type",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: [
      "4: Cannot assign REF_TO DINT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "5: Cannot assign REF_TO DINT to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      "6: REF() cannot take the constant 'c': a write through the address would change it",
      "7: REF() cannot take a bit of a variable: a bit has no address of its own; copy it to a BOOL variable first",
      "8: The initial value of the REF_TO 'p5' is REF(...) of a variable or NULL; assign 'p5' in the body instead",
      "9: The initial value of the REF_TO 'p6' is REF(...) of a variable or NULL; assign 'p6' in the body instead",
    ],
    source: `TYPE LP : REF_TO INT; END_TYPE
PROGRAM Main
VAR CONSTANT c : INT := 4; END_VAR VAR d : DINT; w : WORD; i : INT;
p1 : REF_TO INT := REF(d);
p2 : LP := REF(d);
p3 : REF_TO INT := REF(c);
p4 : REF_TO BOOL := REF(w.1);
p5 : REF_TO INT := 5;
p6 : LP := i;
END_VAR
END_PROGRAM`,
  },
  {
    name: "refuses REF of a local declared later in a FUNCTION",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: [
      "3: The initial value of 'p' takes the address of 'x', which is declared after it; declare 'x' first or assign 'p' in the body",
    ],
    source: `FUNCTION F : INT
VAR
p : REF_TO INT := REF(x);
x : INT;
END_VAR
F := p^;
END_FUNCTION`,
  },
  {
    name: "refuses REF of a VAR_IN_OUT as an initial value",
    options: [DEFAULT, IEC3],
    errors: [
      "2: The initial value of 'p' cannot use the VAR_IN_OUT 'x': it is bound only by a call; assign it in the body",
    ],
    source: `FUNCTION_BLOCK FB VAR_IN_OUT x : INT; END_VAR
VAR p : REF_TO INT := REF(x); END_VAR
END_FUNCTION_BLOCK`,
  },
  {
    name: "refuses a variable named as its FUNCTION",
    options: [DEFAULT, TWINCAT],
    errors: [
      "2: Variable 'F' has the name of its FUNCTION 'F', which names the result; rename the variable",
    ],
    source: `FUNCTION F : INT
VAR x : INT := 3; f : REFERENCE TO INT := x; END_VAR
f := 9;
END_FUNCTION`,
  },
  {
    name: "refuses a VAR_TEMP named as its FUNCTION",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: [
      "3: Variable 'F' has the name of its FUNCTION 'F', which names the result; rename the variable",
    ],
    source: `FUNCTION F : INT
VAR_INPUT i : INT; END_VAR
VAR_TEMP a, f : INT; END_VAR
F := 1;
END_FUNCTION`,
  },
];

describe("pointer and reference refusals", () => {
  it.each(CASES)("$name", ({ options, errors, source }) => {
    for (const option of options) {
      expect(
        compile(source, option).errors.map((e) => `${e.line}: ${e.message}`),
      ).toEqual(errors);
    }
  });

  it("converts a pointer to an enumeration as the address it is", () => {
    const { errors, warnings } = compile(`TYPE EN : (A1, B1); END_TYPE
PROGRAM Main
VAR e : EN; re : REF_TO EN; pe : POINTER TO EN; s : STRING; END_VAR
re := REF(e); pe := ADR(e);
s := TO_STRING(re); s := TO_STRING(pe); s := TO_STRING(re^); s := TO_STRING(pe^);
END_PROGRAM
`);
    expect(errors).toEqual([]);
    expect(warnings.map((w) => w.message)).toEqual(
      ["REF_TO", "POINTER TO"].map(
        (kind) =>
          `'TO_STRING' converts the address itself, got ${kind} EN: write '^' after the pointer to convert what it points to, or write TO_STRING(TO_LWORD(...)) if the address is meant`,
      ),
    );
  });
});
