// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Instruction List bodies: the accumulator keeps its value and type over
 * stores, calls, labels and jumps; operands, arguments and comments are read
 * in full; what is no IL is an error at its line.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Parameters<typeof compile>[1];

// Without the refusal of positional block arguments, which has a test of its own
const TWINCAT: Options = {
  dialectFiles: [path.resolve(__dirname, "../../dialects/twincat3.json")],
  dialectIO: nodeDialectIO,
  features: ["-no_positional_block_arguments"],
};
const SETS: Array<[string, Options]> = [
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["the TwinCAT set", TWINCAT],
];

const DECLARATIONS = `TYPE Sub : INT(0..10); Pt : STRUCT x : INT; y : INT; END_STRUCT; Col : (Red, Green, Blue); END_TYPE
INTERFACE Itf
METHOD Get : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK Impl IMPLEMENTS Itf
VAR_INPUT v : INT; END_VAR
METHOD PUBLIC Get : INT Get := v; END_METHOD
METHOD PUBLIC Plus : INT VAR_INPUT p : INT; q : INT; END_VAR Plus := p * 10 + q + v; END_METHOD
END_FUNCTION_BLOCK
FUNCTION Fd : INT
VAR_INPUT a : INT; b : INT := 2; END_VAR
Fd := a * 10 + b;
END_FUNCTION
FUNCTION Next : INT
VAR_IN_OUT n : INT; END_VAR
n := n + 1; Next := n;
END_FUNCTION
FUNCTION Seven : INT
VAR z : INT; END_VAR
Seven := 7;
END_FUNCTION
FUNCTION_BLOCK Pos
VAR_INPUT a : INT; b : BOOL; END_VAR
VAR_OUTPUT o : INT; calls : INT; END_VAR
calls := calls + 1;
IF b THEN o := a; ELSE o := -a; END_IF
END_FUNCTION_BLOCK
FUNCTION_BLOCK Cl
VAR_INPUT CLK : BOOL; END_VAR
VAR_OUTPUT q : INT; END_VAR
IF CLK THEN q := q + 1; END_IF
END_FUNCTION_BLOCK
`;

interface Case {
  name: string;
  vars: string;
  body: string;
  /** Variable → value after one cycle. */
  want: Record<string, number>;
  /** Stores a BOOL in an INT on one path: an error under iec-3. */
  storesBool?: true;
  /** The cycles run; 1 by default. */
  cycles?: number;
}

const CASES: Case[] = [
  {
    name: "a value stored twice, its operand overwritten between",
    vars: "a : INT := 1; b : INT := 2; c : INT; d : INT;",
    body: "LD a\nADD b\nST a\nST c\nADD 1\nST d",
    want: { a: 3, c: 3, d: 4 },
  },
  {
    name: "a loop that tests the value it stored",
    vars: "l : INT; n : INT;",
    body: "Top:\nLD n\nADD 1\nST n\nLD l\nADD 1\nST l\nLT 5\nJMPC Top",
    want: { l: 5, n: 5 },
  },
  {
    name: "STN of a variable into itself",
    vars: "x : BOOL := TRUE; y : BOOL;",
    body: "LD x\nSTN x\nST y",
    want: { x: 0, y: 1 },
  },
  {
    name: "a function called once for two stores",
    vars: "a : INT; b : INT; c : INT;",
    body: "LD 0\nNext(n := a)\nST b\nST c",
    want: { a: 1, b: 1, c: 1 },
  },
  {
    name: "a dropped call, run once before the instance called next",
    vars: "f : Pos; a : INT; b : INT; c : INT;",
    body: "LD 0\nNext(n := a)\nCAL f(a := a, b := TRUE)\nLD f.o\nST b\nNext(n := c)",
    want: { a: 1, b: 1, c: 1 },
  },
  {
    name: "a call dropped by a formal call, and one stored once",
    vars: "a : INT; b : INT; c : INT;",
    body: "LD 0\nNext(n := a)\nNext(n := b)\nST c\nLD 5\nST c",
    want: { a: 1, b: 1, c: 5 },
  },
  {
    name: "a call dropped in a parenthesis, after the one before it",
    vars: "a : INT; b : INT;",
    body: "LD 0\nNext(n := a)\nADD( 1\nNext(n := a)\nLD a\n)\nST b",
    want: { a: 2, b: 3 },
  },
  {
    name: "calls at jumps: a condition runs once, a dropped one in its block only",
    vars: "a : INT; b : INT; c : INT; d : INT;",
    body: "LD 1\nNext(n := a)\nGT 0\nJMPC e\nNext(n := b)\nJMP e\ne: Next(n := c)\nJMP g\ng: Next(n := d)",
    want: { a: 1, b: 0, c: 1, d: 1 },
  },
  {
    name: "S and R on the condition itself",
    vars: "x : BOOL := TRUE; y : BOOL := TRUE;",
    body: "LD x\nR x\nR y",
    want: { x: 0, y: 0 },
  },
  {
    name: "a value kept over a call that changes its operand",
    vars: "f : Pos; a : INT := 4; b : INT;",
    body: "LD a\nCAL f(a := 9, b := TRUE, o => a)\nST b",
    want: { a: 9, b: 4 },
  },
  {
    name: "a value deferred by a parenthesis while its operand is stored",
    vars: "a : INT := 1; b : INT := 5; c : INT;",
    body: "LD a\nADD( b\nST a\nMUL 2\n)\nST c",
    want: { a: 5, c: 11 },
  },
  {
    name: "a sum of two INTs keeps its 32 bits, as one store of it does",
    vars: "a : INT := 30000; b : INT := 30000; d : DINT; e : DINT; g : BOOL; h : DINT;",
    body: "LD a\nADD b\nST d\nST e\nGT 50000\nST g\nLD a\nADD b\nST h\nINT_TO_DINT\nST e",
    want: { d: 60000, e: -5536, g: 1, h: 60000 },
  },
  {
    name: "a subrange operand's sum past the subrange",
    vars: "s : Sub := 10; a : INT; b : INT;",
    body: "LD s\nADD 5\nST a\nST b",
    want: { a: 15, b: 15 },
  },
  {
    name: "a division of REALs in the precision of one store",
    vars: "r : REAL := 1.0; p : LREAL; q : LREAL; same : BOOL;",
    body: "LD r\nDIV 3.0\nST p\nST q\nLD p\nEQ q\nST same",
    want: { same: 1 },
  },
  {
    name: "a STRUCT, an ARRAY and an enumeration stored twice",
    vars: "s : Pt := (x := 3, y := 4); s1 : Pt; s2 : Pt; v : ARRAY[0..1] OF INT := [5, 6]; v1 : ARRAY[0..1] OF INT; v2 : ARRAY[0..1] OF INT; e : Col := Blue; e1 : Col; e2 : Col; a : INT; b : INT; g : BOOL;",
    body: "LD s\nST s1\nST s2\nLD v\nST v1\nST v2\nLD e\nST e1\nST e2\nEQ Blue\nST g\nLD s2.y\nST a\nLD v2[1]\nST b",
    want: { a: 4, b: 6, g: 1 },
  },
  {
    name: "a STRING longer than its first target",
    vars: "s : STRING(20) := 'abcdefgh'; t : STRING(3); u : STRING(20); a : INT; b : INT;",
    body: "LD s\nST t\nST u\nLD u\nLEN\nST a\nLD t\nLEN\nST b",
    want: { a: 8, b: 3 },
  },
  {
    name: "a REF_TO and an interface stored twice",
    vars: "a : INT := 8; p : REF_TO INT; q : REF_TO INT; o : REF_TO INT; i1 : Itf; i2 : Itf; i3 : Itf; m : Impl; b : INT; c : INT;",
    body: "CAL m(v := 6)\nLD REF(a)\nST o\nLD o\nST p\nST q\nLD q^\nST b\nLD m\nST i1\nST i2\nLD i2\nST i3\nST i1\nLD i3.Get()\nST c",
    want: { b: 8, c: 6 },
  },
  {
    name: "a TIME sum and a literal stored twice",
    vars: "t : TIME := T#2s; t1 : TIME; t2 : TIME; r : REAL; l : LREAL; w : WORD; a : BOOL; b : BOOL;",
    body: "LD t\nADD T#1s\nST t1\nST t2\nGE T#3s\nST a\nLD 5\nST w\nST r\nST l\nLD l\nEQ 5.0\nST b",
    want: { a: 1, b: 1, w: 5, r: 5 },
  },
  {
    name: "a number carried past a label",
    vars: "a : INT := 5; b : INT;",
    body: "LD a\nGT 3\nJMPCN L\nLD a\nADD 1\nL:\nST b",
    storesBool: true,
    want: { b: 6 },
  },
  {
    name: "a DINT and a literal carried to one label",
    vars: "big : DINT := 100000; go : BOOL; b : DINT; c : DINT;",
    body: "LD go\nJMPC One\nLD big\nJMP L\nOne: LD 1\nL: ST b\nADD 1\nST c",
    want: { b: 100000, c: 100001 },
  },
  {
    name: "literals alone carried to a label, stored in a WORD and an LREAL",
    vars: "go : BOOL := TRUE; w : WORD; l : LREAL; b : BOOL;",
    body: "LD go\nJMPC One\nLD 2\nJMP L\nOne: LD 3\nL: ST w\nLD go\nJMPC Two\nLD 0.5\nJMP M\nTwo: LD 0.1\nM: ST l\nLD l\nEQ LREAL#0.1\nST b",
    want: { w: 3, b: 1 },
  },
  {
    name: "a counter that lives in the accumulator only",
    vars: "a : INT; b : INT;",
    body: "LD 0\nTop: ADD 3\nST a\nLT 10\nJMPCN Done\nLD a\nJMP Top\nDone: LD a\nST b",
    want: { b: 12 },
  },
  {
    name: "a value kept over a jump that is not taken",
    vars: "x : BOOL; y : BOOL := TRUE; n : INT;",
    body: "LD x\nJMPC L\nNOT\nS n1\nL: STN y\nLD 1\nST n".replace(
      "S n1",
      "ST y",
    ),
    want: { y: 0, n: 1 },
  },
  {
    name: "a body that ends with a conditional jump",
    vars: "n : INT;",
    body: "Top: LD n\nADD 1\nST n\nLT 4\nJMPC Top",
    want: { n: 4 },
  },
  {
    name: "two labels on one instruction, and labels at the end",
    vars: "a : INT := 1; b : INT; c : INT;",
    body: "LD a\nEQ 1\nJMPC One\nLD 9\nST b\nOne:\nTwo:\nLD c\nADD 1\nST c\nLT 3\nJMPC Two\nLD TRUE\nJMPC Out\nLD 9\nST b\nOut:\nEnd2:",
    want: { b: 0, c: 3 },
  },
  {
    name: "RETC, RETCN and CALC on a kept value",
    vars: "f : Pos; x : BOOL := TRUE; n : INT;",
    body: "LD x\nSTN x\nCALC f(1, TRUE)\nCALCN f(2, TRUE)\nRETCN\nST x\nLD 5\nST n\nLD x\nRETC\nLD 6\nST n",
    want: { x: 1, n: 5 },
  },
  {
    name: "positional arguments of a CAL",
    vars: "f : Pos; a : INT; g : ARRAY[0..1] OF Pos; b : INT; c : INT;",
    body: "CAL f(3, TRUE)\nLD f.o\nST a\nCAL g[1](a := 4, b := FALSE)\nLD g[1].o\nST b\nLD TRUE\nCALC f(8, FALSE)\nLD f.calls\nST c",
    want: { a: 3, b: -4, c: 2 },
  },
  {
    name: "a CAL over several lines, with comments and a string",
    vars: "f : Pos; a : INT; b : INT := 7; s : STRING;",
    body: "CAL f(\n  a := b, // a ) here\n  b := (* ( *) TRUE,\n  o => a\n)\nLD 'x // y (* z *)'\nST s\nLD a\nADD 0 // plus nothing\nST b",
    want: { a: 7, b: 7 },
  },
  {
    name: "the operands of a function after the accumulator",
    vars: "a : INT := 1; b : INT; c : INT; d : INT; w : WORD; r : REAL; s : INT; t : INT; g : BOOL := TRUE;",
    body: "LD a\nFd 7\nST b\nLD a\nFd\nST c\nMAX 9\nST d\nLD WORD#1\nSHL 2\nST w\nLD REAL#2.0\nEXPT 3.0\nST r\nLD g\nSEL 10, 20\nST s\nLD 0\nLIMIT 4, 10\nST t",
    want: { b: 17, c: 12, d: 12, w: 4, r: 8, s: 20, t: 4 },
  },
  {
    name: "a function with its inputs named, over several lines",
    vars: "a : INT := 1; b : INT; c : INT;",
    body: "LD 50\nLIMIT(\n  MN := 0,\n  IN := a,\n  MX := 5\n)\nST b\nFd(a := b, b := 3)\nST c",
    want: { b: 1, c: 13 },
  },
  {
    name: "a method as an operator, and a function that starts the body",
    vars: "m : Impl; a : INT; b : INT;",
    body: "LD 4\nm.Plus 2\nST a\nST b",
    want: { a: 42, b: 42 },
  },
  {
    name: "a parenthesis with a blank before it, and its operand on the next line",
    vars: "a : INT := 2; b : INT := 3; c : INT; d : INT; e : INT; x : BOOL := TRUE; y : BOOL; z : BOOL;",
    body: "LD a\nADD ( 2\nMUL b\n)\nST c\nLD x\nAND(\ny\nOR x\n)\nST z\nLD a\nMUL(\nLD b\nADD 1\n)\nST d\nLD a\nADD( b )\nST e",
    want: { c: 8, z: 1, d: 8, e: 5 },
  },
  {
    name: "an operand that is an expression stays one term",
    vars: "a : INT := 10; b : INT := 3; c : INT; d : INT;",
    body: "LD a\nSUB b-1\nST c\nLD a+b\nMUL 2\nST d",
    want: { c: 8, d: 26 },
  },
  {
    name: "an ST body that starts with a call of an instance named like an operator",
    vars: "r : Cl; a : INT;",
    body: "r(\n  CLK := TRUE);\na := r.q;",
    want: { a: 1 },
  },
  {
    name: "an ST body that starts with two such calls on a line",
    vars: "s : Cl; a : INT;",
    body: "s(CLK := TRUE); s(CLK := TRUE); a :=\n  s.q;",
    want: { a: 2 },
  },
  {
    name: "an ST body whose first assignment goes on over the line",
    vars: "s : INT;",
    body: "s\n  := 4;",
    want: { s: 4 },
  },
  {
    name: "each call of a program starts anew",
    vars: "n : INT; k : INT;",
    body: "LD n\nADD 1\nST n\nST k\nGT 1\nJMPC L\nLD 0\nST k\nL:",
    want: { n: 3, k: 3 },
    cycles: 3,
  },
];

const source = (cases: readonly Case[]): string =>
  DECLARATIONS +
  cases
    .map(
      (c, i) =>
        `PROGRAM P${i}\nVAR ${c.vars} END_VAR\n${c.body}\nEND_PROGRAM\n`,
    )
    .join("");

describe.skipIf(!hasGpp)("values of IL bodies", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-il-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(SETS)(
    "under %s",
    (name, options) => {
      const cases = CASES.filter(
        (c) => name !== "iec-3" || c.storesBool !== true,
      );
      const result = compile(source(cases), {
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(result.errors).toEqual([]);
      const runs = cases.map((c, i) => {
        const shown = Object.keys(c.want)
          .map((v) => `std::cout << " " << +p.${v.toUpperCase()}.get();`)
          .join(" ");
        return `{ strucpp::Program_P${i} p; for (int k = 0; k < ${c.cycles ?? 1}; ++k) p.run(); ${shown} std::cout << "\\n"; }`;
      });
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        mainCode: `#include <iostream>\n#include "generated.hpp"\nint main() {\n${runs.join("\n")}\n}`,
        testName: `il_${name.replace(/\W/g, "_")}`,
      });
      const lines = out.split("\n");
      expect(
        cases.map((c, i) => `${c.name}: ${(lines[i] ?? "").trim()}`),
      ).toEqual(
        cases.map((c) => `${c.name}: ${Object.values(c.want).join(" ")}`),
      );
    },
    120_000,
  );
});

describe("IL that stores a BOOL in an INT on one path", () => {
  it("is refused under iec-3", () => {
    const { errors } = compile(source(CASES.filter((c) => c.storesBool)), {
      dialect: "iec-3",
    });
    expect(errors.map((e) => e.message)).toEqual([
      "Implicit conversion from BOOL to INT; convert it with BOOL_TO_INT",
    ]);
  });
});

describe("IL that is refused", () => {
  const errorsOf = (body: string, options: Options = {}): string[] =>
    compile(
      `${DECLARATIONS.replace(/\n/g, " ")}\nPROGRAM Main VAR a : INT; b : INT; x : BOOL; s : STRING; f : Pos; g : Pos; r : Cl; END_VAR\n${body}\nEND_PROGRAM\n`,
      { fileName: "il.st", ...options },
    ).errors.map((e) => `${e.line - 2}:${e.column} ${e.message}`);

  it.each([
    ["LD x\nJMPC Nowhere", "2:6 Undefined label 'Nowhere'"],
    ["L: LD x\nl: JMPC L", "2:1 Label 'l' is already declared in this body"],
    ["LD a\nST", "2:1 ST needs an operand"],
    ["LD a\nADD\nST a", "2:1 ADD needs an operand"],
    ["LD", "1:1 LD needs an operand"],
    ["LD a\nJMP", "2:1 JMP needs a label"],
    ["LD a\n  ADD( 3\nST b", "2:1 The parenthesis of ADD is never closed"],
    ["LD a\nADD(\n)\nST b", "3:1 The parenthesis of ADD holds no value"],
    ["LD a\n)\nST b", "2:1 Unexpected closing parenthesis"],
    [
      "LD a\nADD( 3\nMUL 2)\nST b",
      "3:5 Unexpected closing parenthesis: write it on a line of its own",
    ],
    ["LD x\nNOT x\nST x", "2:5 NOT takes no operand"],
    ["CAL f(3, , TRUE)", "1:1 Invalid CAL syntax: CAL f(3, , TRUE)"],
    ["CAL f(a := 3) b", "1:1 Invalid CAL syntax: CAL f(a := 3) b"],
    ["LD a\nCAL f(a := 3\nST a", "2:5 Missing ')' of the call: CAL f(a := 3"],
    ["CAL", "1:1 CAL needs a function block instance"],
    [
      "LD a\nFd(7)\nST b",
      "2:1 'Fd(...)' names each input ('IN := value'); by position the accumulator is the first input and the others follow without parentheses: 'Fd value'",
    ],
    ["LD a\nb := 3\nST b", "2:1 Unexpected IL syntax: b := 3"],
    [
      "ST b",
      "1:1 The accumulator holds no value here: load one first (LD) on every way to this instruction",
    ],
    [
      "L: ADD 1\nST b\nLT 5\nJMPC L",
      "1:1 The accumulator holds no value here: load one first (LD) on every way to this instruction",
    ],
  ])("%j", (body, message) => {
    const errors = errorsOf(body);
    expect(errors[0]).toBe(message);
    expect(errors).toHaveLength(1);
  });

  it("the same under iec-3 and the TwinCAT set", () => {
    for (const [, options] of SETS) {
      expect(errorsOf("LD x\nJMPC Nowhere", options)).toEqual([
        "2:6 Undefined label 'Nowhere'",
      ]);
      expect(errorsOf("LD a\nFd 7, 8, 9\nST b", options)).toHaveLength(1);
    }
  });

  it("a value of another type at a label, at the instruction loading it", () => {
    expect(errorsOf("LD x\nJMPC L\nLD s\nJMP M\nL: LD a\nM: ST b")).toEqual([
      expect.stringMatching(/^3:4 .*STRING/),
    ]);
  });

  it("an instance no variable can hold, carried to a label", () => {
    expect(errorsOf("LD x\nJMPC L\nLD f\nJMP M\nL: LD g\nM: ST f")[0]).toMatch(
      /^3:4 The accumulator cannot carry this value/,
    );
  });

  it("an undeclared name once, whatever is stored", () => {
    expect(errorsOf("LD und\nST a\nST s")).toEqual([
      "1:4 Undeclared variable 'und'",
    ]);
  });

  it("a jump on a number", () => {
    expect(errorsOf("LD a\nJMPC L\nL:")).toHaveLength(1);
  });
});

describe("warnings of IL bodies", () => {
  const warningsOf = (body: string, options: Options = {}): string[] => {
    const result = compile(
      `PROGRAM Main VAR a : INT; b : INT; c : INT; r : REAL; q : REAL; d : DINT; END_VAR\n${body}\nEND_PROGRAM\n`,
      { fileName: "il.st", ...options },
    );
    expect(result.errors).toEqual([]);
    return result.warnings.map((w) => `${w.line - 1}:${w.column} ${w.message}`);
  };

  it("none for a calculation stored twice in its own type, with --strict too", () => {
    const body =
      "LD a\nADD b\nST b\nST c\nLD r\nDIV 3.0\nST r\nST q\nLD a\nGT 2\nJMPC L\nLD 0\nJMP M\nL: LD b\nMUL 2\nM: ST c";
    expect(warningsOf(body)).toEqual([]);
    expect(warningsOf(body, { strict: true })).toEqual([]);
  });

  it("at the store that narrows", () => {
    expect(warningsOf("LD d\nADD 1\nST d\nST a")).toEqual([
      expect.stringMatching(/^4:\d+ .*narrowing.* DINT to INT/),
    ]);
  });
});

/** FUNCTION_BLOCK `name` that keeps `type` values over a store and a jump. */
const keeper = (name: string, base = ""): string =>
  `FUNCTION_BLOCK ${name}${base}
VAR_INPUT i${name} : TIME; END_VAR
VAR_OUTPUT o${name} : TIME; p${name} : TIME; END_VAR
LD i${name}
ADD T#1s
ST o${name}
ST p${name}
GT T#3s
JMPC L
LD T#0s
ST p${name}
L:
END_FUNCTION_BLOCK
`;

describe("IL in derived and library blocks", () => {
  it("a derived block with IL keeps an accumulator of its own", () => {
    for (const options of [...SETS.map(([, o]) => o), { strict: true }]) {
      const result = compile(keeper("K") + keeper("M", " EXTENDS K"), options);
      expect(result.errors).toEqual([]);
      expect(
        result.warnings.filter((w) => !w.message.includes("deprecated")),
      ).toEqual([]);
    }
  });

  it("the temporaries of a library block have their types in the archive and the program", () => {
    const library = compileStlib([{ source: keeper("K"), fileName: "k.st" }], {
      name: "Kl",
      version: "1.0.0",
      namespace: "kl",
    });
    expect(library.success).toBe(true);
    expect(JSON.stringify(library.archive.chunks)).toMatch(
      /IEC_TIME __IL_ACC1/,
    );
    const result = compile(
      "PROGRAM Main VAR f : K; t : TIME; u : TIME; END_VAR\nCAL f(iK := T#4s)\nLD f.pK\nST t\nST u\nEND_PROGRAM\n",
      { libraries: [library.archive] },
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toMatch(/IEC_TIME __IL_ACC1/);
  });
});
