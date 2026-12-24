// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * NOT of an untyped constant beside a typed operand, in ST and IL, and the
 * forms of IL instructions: operators, operands, labels, parentheses, calls.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;
type SetName = "default" | "iec-3" | "TwinCAT";

const SETS: Record<SetName, Options> = {
  default: {},
  "iec-3": { dialect: "iec-3" },
  TwinCAT: {
    dialectFiles: [path.resolve(__dirname, "../../dialects/twincat3.json")],
    dialectIO: nodeDialectIO,
  },
};

interface Case {
  name: string;
  vars: string;
  body: string;
  /** Declarations before the PROGRAM. */
  before?: string;
  /** Variable → value after one cycle. */
  want: Record<string, number>;
  /** The cycles run; 1 by default. */
  cycles?: number;
  /** The sets it is valid in; all by default. */
  sets?: SetName[];
}

/** ST expressions and IL bodies with NOT of an untyped constant. */
const NOT_CASES: Case[] = [
  ...(
    [
      ["SHL(a AND NOT 255, 1)", 9216],
      ["SHL(NOT 255 AND a, 1)", 9216],
      ["SHL(NOT 255 AND NOT 15 AND a, 1)", 9216],
      ["SHL(a AND NOT (255), 1)", 9216],
      ["SHL(a AND (NOT 255), 1)", 9216],
      ["SHL(a AND NOT WORD#255, 1)", 9216],
      ["SHL(a & NOT 255, 1)", 9216],
      ["NOT (a OR NOT 16#0F0F)", 3339],
      ["NOT (a AND NOT (255))", 60927],
      ["ROR(a AND NOT 255, 4)", 288],
      ["SHL(a XOR NOT 255, 0)", 60724],
      ["SHL(AND(a, NOT 255), 1)", 9216],
      ["AND(NOT 255, a)", 4608],
      ["NOT OR(a, NOT (16#0F0F))", 3339],
      ["SHL(a AND SEL(t, NOT 1, NOT 255), 1)", 9216],
      ["SHL(al AND NOT 255, 1)", 9216],
      ["SHL(m.w AND NOT 255, 1)", 9216],
      ["bt OR NOT 16#FFF", 61458],
      ["SHL(NOT (255), 1)", 0],
    ] as Array<[string, number]>
  ).map(([value, r]) => ({
    name: value,
    vars: "a : WORD := 16#1234; al : Wo := 16#1234; bt : BYTE := 16#12; m : Rec; t : BOOL := TRUE; r : WORD;",
    body: `r := ${value};`,
    want: { r },
  })),
  {
    name: "a wider target leaves the type of the operand",
    vars: "a : WORD := 16#1234; r : DWORD; q : DWORD;",
    body: "r := a OR NOT 255; q := SHL(a OR NOT 255, 0);",
    want: { r: 65332, q: 65332 },
  },
  {
    name: "beside a BOOL it is logical",
    vars: "t : BOOL := TRUE; r : BOOL; q : BOOL;",
    body: "r := t AND NOT 1; q := NOT (t AND NOT 1);",
    want: { r: 0, q: 1 },
  },
  {
    name: "a CASE selector and an index",
    vars: "a : WORD := 16#1234; r : INT; t : ARRAY[0..20] OF INT; q : INT;",
    body: "CASE a AND NOT 255 OF 16#1200: r := 1; ELSE r := 2; END_CASE;\nt[WORD_TO_INT(SHR(a AND NOT 255, 8))] := 5; q := t[18];",
    want: { r: 1, q: 5 },
  },
  {
    name: "initial values",
    vars: "x : Rec; r : WORD; q : WORD := SHL(WORD#16#1234 AND NOT 255, 1); g : WORD;",
    body: "r := x.d; g := Gw;",
    want: { r: 9216, q: 9216, g: 9216 },
  },
  {
    name: "an INT operand",
    vars: "i : INT := 1000; r : INT;",
    body: "r := ABS(i AND NOT 255);",
    want: { r: 768 },
    sets: ["default", "TwinCAT"],
  },
  {
    name: "a dereference, a PROPERTY and a METHOD",
    vars: "a : WORD := 16#1234; p : POINTER TO WORD; f : Holder; r : WORD; q : WORD; g : WORD;",
    body: "p := ADR(a); r := SHL(p^ AND NOT 255, 1); q := SHL(f.P AND NOT 255, 1); g := SHL(f.M() AND NOT 255, 1);",
    want: { r: 9216, q: 9216, g: 9216 },
    sets: ["default", "TwinCAT"],
  },
  {
    name: "ANDN before another operator",
    vars: "a : WORD := 16#1234; r : WORD; q : WORD;",
    body: "LD a\nANDN 255\nSHR 4\nST r\nLD a\nANDN 255\nSTN q",
    want: { r: 288, q: 60927 },
  },
];

/** Operands with a sign inside a literal or beside one. */
const LITERAL_CASES: Case[] = [
  {
    name: "a typed or based literal before a minus",
    vars: "a : INT := 10; r : INT; q : INT; m : INT; h : INT; e : INT; n : INT;",
    body: "LD a\nSUB INT#5-3\nST r\nLD a\nMUL DINT#5-3\nST q\nLD a\nSUB INT#16#5-3\nST m\nLD 100\nSUB 16#1E-5\nST h\nLD a\nSUB INT#-5\nST e\nLD a\nSUB INT#-5-3\nST n",
    want: { r: 8, q: 20, m: 8, h: 75, e: 15, n: 18 },
  },
  {
    name: "a loaded literal minus a variable changed before it is used",
    vars: "k : INT := 3; r : INT;",
    body: "LD INT#5-k\nCAL cl(CLK := FALSE, z => k)\nST r",
    want: { r: 2 },
  },
  {
    name: "exponents and dates",
    vars: "x : REAL := 1.0; r : REAL; b : BOOL;",
    body: "LD x\nMUL REAL#1.5E+1\nSUB 5E-1\nST r\nLD D#2020-01-03\nGT D#2020-01-02\nST b",
    want: { r: 14.5, b: 1 },
  },
];

/** A block `name` with an IL body that calls its base's body. */
const derived = (name: string, body: string): string =>
  `FUNCTION_BLOCK ${name} EXTENDS Ba VAR_OUTPUT o2 : INT; n : INT; END_VAR\n${body}\nEND_FUNCTION_BLOCK\n`;

/** SUPER() in IL bodies with labels, jumps and returns. */
const SUPER_CASES: Case[] = (
  [
    [
      "before a conditional return",
      "CAL SUPER()\nLD o\nGT 100\nRETC\nLD o\nADD 1\nST o2",
      506,
    ],
    [
      "on two ways that exclude each other",
      "LD x\nGT 3\nJMPC L\nCAL SUPER()\nJMP E\nL: CAL SUPER()\nE: LD o\nST o2",
      505,
    ],
    [
      "before a loop",
      "CAL SUPER()\nL: LD n\nADD 1\nST n\nST o2\nLT 3\nJMPC L",
      503,
    ],
    [
      "after a loop",
      "L: LD n\nADD 1\nST n\nST o2\nLT 3\nJMPC L\nCAL SUPER()",
      503,
    ],
    [
      "on a condition",
      "LD x\nGT 3\nCALC SUPER()\nLD o\nST o2\nLD x\nGT 9\nJMPC E\nE:",
      505,
    ],
    [
      "before RET and after it",
      "LD x\nGT 9\nJMPCN K\nCAL SUPER()\nRET\nK: CAL SUPER()\nLD o\nST o2",
      505,
    ],
  ] as Array<[string, string, number]>
).map(([name, body, r], i) => ({
  name: `SUPER() ${name}`,
  before: derived(`Su${i}`, body),
  vars: `b : Su${i}; r : INT;`,
  body: "b(x := 5); r := b.o * 100 + b.o2;",
  want: { r },
}));

/** IL bodies beside ACTIONs. */
const ACTION_CASES: Case[] = (
  [
    [
      "before the body",
      "ACTION Act:\no := o + x;\nEND_ACTION\nLD x\nCAL Act()\nADD o\nST o",
      12,
    ],
    [
      "after the body",
      "LD x\nCAL Act()\nADD o\nST o\nACTION Act:\no := o + x;\nEND_ACTION",
      12,
    ],
    [
      "around a body with a jump, behind a METHOD",
      "METHOD PUBLIC M : INT VAR y : INT; END_VAR y := 5; M := y; END_METHOD\nACTION Act: o := o + x; END_ACTION\nLD x\nCAL Act()\nCAL Bct()\nGT 100\nJMPC L\nLD o\nADD x\nST o\nL:\nACTION Bct: o := o + M(); END_ACTION",
      17,
    ],
    [
      "without a body",
      "ACTION Act: o := 3; END_ACTION\nACTION Bct: o := 4; END_ACTION",
      0,
    ],
  ] as Array<[string, string, number]>
).map(([name, body, r], i) => ({
  name: `an ACTION ${name}`,
  before: `FUNCTION_BLOCK Ac${i} VAR_INPUT x : INT; END_VAR VAR_OUTPUT o : INT; END_VAR\n${body}\nEND_FUNCTION_BLOCK\n`,
  vars: `a : Ac${i}; r : INT;`,
  body: "a(x := 6); r := a.o;",
  want: { r },
  sets: ["default", "TwinCAT"],
}));

/** `&` and `&N`, the signs of AND and ANDN. */
const SIGN_CASES: Case[] = (
  [
    ["& b", 560],
    ["&b", 560],
    ["&N b", 4100],
    ["& N", 4],
    ["&N N", 4656],
    ["&( b\nOR N\n)", 564],
    ["&N( b\nOR N\n)", 4096],
    ["&(\nb\n)", 560],
    ["JMP L\nL: &N 255\nSHR 4", 288],
  ] as Array<[string, number]>
).map(([body, r]) => ({
  name: JSON.stringify(body),
  vars: "a : WORD := 16#1234; b : WORD := 16#0FF0; N : WORD := 16#F; r : WORD;",
  body: `LD a\n${body}\nST r`,
  want: { r },
}));

/** Parentheses in bodies with labels, jumps and returns. */
const PARENTHESIS_CASES: Case[] = (
  [
    [
      "before a jump",
      "LD a\nMUL( b\nADD 1\n)\nST r\nGT 50\nJMPC L\nLD r\nJMP E\nL:\nLD 0\nE: ST r",
      9,
    ],
    [
      "in a loop",
      "T: LD i\nADD 1\nST i\nMUL( b\nADD 1\n)\nADD( r\nMUL 1\n)\nST r\nLD i\nLT 5\nJMPC T",
      45,
    ],
    [
      "nested, before a jump on their value",
      "LD x\nAND( a\nGT( b\nADD 0\n)\n)\nJMPCN E\nLD 7\nST r\nE:",
      7,
    ],
    [
      "on a value carried to a label",
      "LD a\nJMP L\nL: ADD( b\nMUL 2\n)\nJMP M\nM: MUL 2\nST r",
      14,
    ],
    ["before RETC", "LD a\nMUL( a\n)\nST r\nGT( b\n)\nRETC\nLD 0\nST r", 9],
    ["with a store inside", "LD a\nADD( b\nST a\nMUL 4\n)\nJMP E\nE: ST r", 11],
    [
      "with a CAL inside",
      "LD a\nADD( b\nCAL cl(CLK := x)\n)\nJMP E\nE: ADD cl.q\nST r",
      6,
    ],
  ] as Array<[string, string, number]>
).map(([name, body, r]) => ({
  name: `parentheses ${name}`,
  vars: "a : INT := 3; b : INT := 2; r : INT; i : INT; x : BOOL := TRUE;",
  body,
  want: { r },
}));

/** Comments over a line end inside an instruction. */
const COMMENT_CASES: Case[] = (
  [
    ["before an operand", "LD a\nADD (* x\ny *) 4\nST r", 7],
    ["over three lines", "LD a\nADD (* x\n\n y *) b\nST r", 5],
    ["with CR LF", "LD a\r\nADD (* x\r\ny *) 4\r\nST r\r", 7],
    [
      "before and after an instruction",
      "(* m\n n *) LD a\nADD b (* t\n u *)\nST r",
      5,
    ],
    ["in an index", "LD t[ (* x\ny *) 2]\nST (* z\n z *) r", 7],
    [
      "in a call",
      "CAL (* q\n q *) h(v := (* x\n y *) a,\n w := b (* m\n n *))\nLD h.o\nST r",
      32,
    ],
    [
      "at labels and jumps",
      "JMP (* x\n x *) L\nL: (* k\n k *) LD a\nADD b\nST r",
      5,
    ],
    [
      "at parentheses",
      "LD a\nMUL( (* x\n x *) b\nADD (* c\n c *) 1\n) (* e\n e *)\nST r",
      9,
    ],
    [
      "before the next instruction",
      "LD a (* x\n x *) ADD b\nMUL( (* m\n m *) b (* y\n y *) ADD 1 (* n\n n *)\n) (* z\n z *) SUB 1 (* k\n\n k *) ST r",
      14,
    ],
    [
      "after a call",
      "CAL h(v := a, w := b) (* x\n x *) LD h.o (* y\n y *) ST r",
      32,
    ],
    ["in a function", "LD a\nLIMIT (* x\n x *) a, (* c\n c *) 10\nST r", 3],
  ] as Array<[string, string, number]>
).map(([name, body, r]) => ({
  name: `a comment over lines ${name}`,
  vars: "a : INT := 3; b : INT := 2; r : INT; h : Two; t : ARRAY[0..3] OF INT := [5, 6, 7, 8];",
  body,
  want: { r },
}));

/** Instructions that give the value of a named input. */
const LIST_CASES: Case[] = (
  [
    [
      "of a block",
      "CAL h(\nv := (\nLD a\nADD b\n),\nw := 4\n)\nLD h.o\nST r",
      54,
    ],
    ["of a function", "Tens(\np := (\nLD a\nADD b\n),\nq := 4\n)\nST r", 54],
    [
      "that hold a call with such values",
      "Tens(\np := (\nTens(p := (\nLD a\n),\nq := (\nLD 5\n)\n)\n),\nq := (\nLD 2\nMUL 2\n))\nST r",
      354,
    ],
    [
      "with parentheses",
      "CAL h(v := (\nLD a\nMUL( b\nADD 3\n)\n), w := (\nLD 1\n))\nLD h.o\nST r",
      151,
    ],
    [
      "that store, the value held outside kept",
      "LD a\nCAL h(v := (\nLD 9\nST a\n), w := 0)\nADD b\nST r",
      5,
    ],
    [
      "inside a parenthesis",
      "LD a\nADD( a\nCAL h(v := (\nLD 9\nST a\nLD 1\n), w := a)\n)\nADD h.o\nST r",
      25,
    ],
    [
      "not run with a call that is not made",
      "LD a\nGT 5\nCALC h(v := (\nLD 9\nST a\nLD 1\n), w := 0)\nLD a\nST r",
      3,
    ],
    [
      "run with a conditional call",
      "LD a\nGT 5\nCALCN h(v := (\nLD 9\nST a\nLD 1\n), w := 0)\nLD a\nST r",
      9,
    ],
    [
      "in a body with a jump",
      "L: CAL h(v := (\nLD (* x\n y *) a\nADD b\n), w := 4)\nLD h.o\nST r\nGT 100\nJMPC L",
      54,
    ],
    [
      "or an expression over lines",
      "CAL h(v := (\na +\nb\n), w := 4)\nLD h.o\nST r",
      54,
    ],
  ] as Array<[string, string, number]>
).map(([name, body, r]) => ({
  name: `an instruction list as value ${name}`,
  vars: "a : INT := 3; b : INT := 2; r : INT; h : Two;",
  body,
  want: { r },
}));

const CASES: Case[] = [
  ...NOT_CASES,
  ...LITERAL_CASES,
  ...SUPER_CASES,
  ...ACTION_CASES,
  ...SIGN_CASES,
  ...PARENTHESIS_CASES,
  ...COMMENT_CASES,
  ...LIST_CASES,
];

const DECLARATIONS = `FUNCTION Tens : INT VAR_INPUT p : INT; q : INT; END_VAR
Tens := p * 10 + q;
END_FUNCTION
FUNCTION_BLOCK Two VAR_INPUT v : INT; w : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
o := v * 10 + w;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Cl VAR_INPUT CLK : BOOL; END_VAR VAR_OUTPUT q : INT; z : INT; END_VAR
IF CLK THEN q := q + 1; END_IF; z := 100;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Ba VAR_INPUT x : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
o := o + x;
END_FUNCTION_BLOCK
TYPE Wo : WORD; END_TYPE
TYPE Rec : STRUCT w : WORD := 16#1234; d : WORD := SHL(WORD#16#1234 AND NOT 255, 1); END_STRUCT; END_TYPE
VAR_GLOBAL Gw : WORD := SHL(WORD#16#1234 AND NOT 255, 1); END_VAR
`;

/** Declarations iec-3 has no form for. */
const VENDOR = `FUNCTION_BLOCK Holder VAR v : WORD := 16#1234; END_VAR
METHOD PUBLIC M : WORD M := v; END_METHOD
PROPERTY PUBLIC P : WORD GET P := v; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("values", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-il-forms-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(Object.entries(SETS))(
    "%s",
    (name, options) => {
      const cases = CASES.filter(
        (c) => c.sets === undefined || c.sets.includes(name as SetName),
      );
      const source = `${DECLARATIONS}${name === "iec-3" ? "" : VENDOR}${cases
        .map(
          (c, i) =>
            `${c.before ?? ""}PROGRAM P${i}\nVAR cl : Cl; ${c.vars} END_VAR\n${c.body}\nEND_PROGRAM\n`,
        )
        .join("")}`;
      const result = compile(source, {
        ...options,
        headerFileName: "generated.hpp",
      });
      expect(
        result.errors.map(
          (e) => `${source.split("\n")[e.line - 1]}: ${e.message}`,
        ),
      ).toEqual([]);
      const runs = cases.map((c, i) => {
        const shown = Object.keys(c.want)
          .map((v) => `std::cout << " " << +p.${v.toUpperCase()}.get();`)
          .join(" ");
        return `{ strucpp::Program_P${i} p; for (int k = 0; k < ${c.cycles ?? 1}; ++k) p.run(); ${shown} std::cout << "\\n"; }`;
      });
      const lines = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        mainCode: `#include <iostream>\n#include "generated.hpp"\nint main() {\n${runs.join("\n")}\n}`,
        testName: `il_forms_${name.replace(/\W/g, "_")}`,
      }).split("\n");
      expect(
        cases.map((c, i) => `${c.name}: ${(lines[i] ?? "").trim()}`),
      ).toEqual(
        cases.map((c) => `${c.name}: ${Object.values(c.want).join(" ")}`),
      );
    },
    120_000,
  );
});

describe("refused", () => {
  /** The errors of `body` as `line:column message`, line 1 being its first. */
  const errorsOf = (
    head: string,
    body: string,
    foot: string,
    options: Options = {},
  ): string[] =>
    compile(`${DECLARATIONS.replace(/\n/g, " ")}${head}\n${body}\n${foot}\n`, {
      ...options,
      fileName: "il.st",
    }).errors.map((e) => `${e.line - 1}:${e.column} ${e.message}`);

  it.each([
    [
      "SUPER() twice on one way",
      "LD x\nGT 3\nJMPC L\nCAL SUPER()\nL: CAL SUPER()",
      /^5:8 SUPER\(\) is called twice/,
    ],
    [
      "SUPER() in a loop made by a jump",
      "L: CAL SUPER()\nLD n\nADD 1\nST n\nLT 3\nJMPC L",
      /^1:8 SUPER\(\) is not allowed in a loop/,
    ],
  ])("%s", (_name, body, message) => {
    for (const options of [SETS.default, SETS["iec-3"]]) {
      expect(
        errorsOf(
          "FUNCTION_BLOCK D EXTENDS Ba VAR n : INT; END_VAR",
          body,
          "END_FUNCTION_BLOCK",
          options,
        ),
      ).toEqual([expect.stringMatching(message)]);
    }
  });

  it("ACTIONs after an IL body keep their places", () => {
    const program = (body: string, options?: Options): string[] =>
      errorsOf(
        "PROGRAM Main VAR r : INT; END_VAR",
        body,
        "END_PROGRAM",
        options,
      );
    expect(
      program(
        "LD 5\nST r\nACTION Act:\nr := 1;\nEND_ACTION\nACTION Bct:\nr := zz;\nEND_ACTION",
      ),
    ).toEqual(["7:6 Undeclared variable 'zz'"]);
    expect(
      program("LD zz\nST r\nACTION Act:\nLD 1\nST r\nEND_ACTION"),
    ).toContain(
      "4:1 IL (Instruction List) is not supported in an ACTION: write its body in ST",
    );
  });

  it.each([
    ["LD a\n&N\nST r", "2:1 &N needs an operand"],
    [
      "JMP 10\n10: LD a\nST r",
      "2:1 '10' is no label: a label is an identifier, not a number",
    ],
    [
      "LD a\n1a:\nST r",
      "2:1 '1a' is no label: a label is an identifier, not a number",
    ],
    ["LD a\nJMP 10\nST r", "2:5 Undefined label '10'"],
    ["LD a\nOR (* x\ny *) zz\nST r", "3:6 Undeclared variable 'zz'"],
    [
      "LD a\nOR (* x\ny *) b c\nST r",
      "3:8 Unexpected 'c' in the operand of OR: an IL instruction has one operand and a line of its own",
    ],
    ["LD TRUE\nJMPC (* x\ny *) Nix", "3:6 Undefined label 'Nix'"],
    ["CAL (* x\ny *) ff(v := a)", "2:6 Undeclared function 'ff'"],
    [
      "LD a\nOR( b\nL: AND c\n)\nST r",
      "3:1 Label 'L' cannot stand between 'OR(' and its ')'",
    ],
    [
      "LD a\nOR( b\nL:\n)\nST r",
      "3:1 Label 'L' cannot stand between 'OR(' and its ')'",
    ],
    [
      "LD a\nOR( b\n&( 3\nJMP E\n)\n)\nST r\nE:",
      "4:1 JMP cannot stand between '&(' and its ')'",
    ],
    ["LD a\nOR( b\nRET\n)", "3:1 RET cannot stand between 'OR(' and its ')'"],
    [
      "LD a\nOR( b\nJMP E\nE: ST r",
      "2:1 The parenthesis of OR is never closed",
    ],
    ["LD a\nJMP E\nE: OR b\n)\nST r", "4:1 Unexpected closing parenthesis"],
    ["LD a\n&( b\nST r", "2:1 The parenthesis of & is never closed"],
    ["LD a\n&N a\n& zz\nST r", "3:3 Undeclared variable 'zz'"],
    [
      "LD a\n& b c\nST r",
      "2:5 Unexpected 'c' in the operand of &: an IL instruction has one operand and a line of its own",
    ],
  ])("%j", (body, message) => {
    for (const options of Object.values(SETS)) {
      expect(
        errorsOf(
          "PROGRAM Main VAR a : WORD; b : WORD; c : WORD; r : WORD; END_VAR",
          body,
          "END_PROGRAM",
          options,
        ),
      ).toEqual([message]);
    }
  });

  it.each([
    [
      "LD a\nJMP L\n), w := 4)\nL:",
      "3:1 JMP cannot stand in the instructions that give the value of 'v'",
    ],
    [
      "LD a\nL: ADD 1\n), w := 4)",
      "3:1 Label 'L' cannot stand in the instructions that give the value of 'v'",
    ],
    [
      "LD a\n  CAL h()\n), w := 4)",
      "3:3 CAL cannot stand in the instructions that give the value of 'v'",
    ],
    [
      "LD a\nADD b c\n), w := 4)",
      "3:7 Unexpected 'c' in the operand of ADD: an IL instruction has one operand and a line of its own",
    ],
    ["LD a\nADD zz\n), w := 4)", "3:5 Undeclared variable 'zz'"],
    [
      "ADD b\n), w := 4)",
      "2:1 The accumulator holds no value here: load one first (LD) on every way to this instruction",
    ],
    ["LD s\n), w := 4)", "2:4 Cannot assign STRING to INT"],
  ])("a value of instructions: %j", (body, message) => {
    for (const options of Object.values(SETS)) {
      expect(
        errorsOf(
          "PROGRAM Main VAR a : INT; b : INT; s : STRING; h : Two; END_VAR",
          `CAL h(v := (\n${body}`,
          "END_PROGRAM",
          options,
        ),
      ).toEqual([message]);
    }
  });
});
