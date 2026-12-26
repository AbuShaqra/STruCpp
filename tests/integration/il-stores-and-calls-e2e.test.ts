// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * IL stores into elements, the accumulator carried to a label, loaded
 * instances, METHODs and standard functions as instructions, CAL, S and R.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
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
  /** Variable → value after one cycle; a string for a STRING. */
  want: Record<string, number | string>;
  /** The sets it is valid in; all by default. */
  sets?: SetName[];
  /** Warnings it gives; none by default. */
  warnings?: RegExp;
}

const LIBS_DIR = path.resolve(__dirname, "../../libs");
const libraries = discoverStlibs(LIBS_DIR).filter(
  (l) => l.manifest.name === "iec-standard-fb",
);

const VENDOR_SETS: SetName[] = ["default", "TwinCAT"];
const WITHOUT_LIBRARY: SetName[] = ["default", "iec-3"];

const DECLARATIONS = `FUNCTION Nx : INT VAR_IN_OUT n : INT; END_VAR n := n + 1; Nx := 7; END_FUNCTION
FUNCTION No : INT VAR_OUTPUT n : INT; END_VAR n := 1; No := 7; END_FUNCTION
FUNCTION Nb : BOOL VAR_IN_OUT n : INT; END_VAR n := n + 1; Nb := TRUE; END_FUNCTION
FUNCTION_BLOCK Cl VAR_INPUT CLK : BOOL; END_VAR VAR_OUTPUT q : INT; END_VAR
IF CLK THEN q := q + 1; END_IF;
END_FUNCTION_BLOCK
TYPE Sr : INT(0..10); END_TYPE
TYPE Sa : Sr; END_TYPE
TYPE St : STRING[3]; END_TYPE
TYPE Rec : STRUCT m : Sr := 9; END_STRUCT; END_TYPE
`;

/** Stores whose target is found after the value is calculated. */
const STORE_CASES: Case[] = (
  [
    ["a call", "Nx(n := i)\nST t[i]", { r: 7 }],
    ["an output", "No(n => i)\nST t[i]", { r: 7 }],
    ["an operation on a call", "Nx(n := i)\nADD 1\nST t[i]", { r: 8 }],
    ["a call as an operand", "LD 1\nADD Nx(n := i)\nST t[i]", { r: 8 }],
    ["a call in parentheses", "LD 1\nADD( Nx(n := i)\n)\nST t[i]", { r: 8 }],
    ["STN", "Nb(n := i)\nSTN bs[i]\nLD bs[1]\nSEL 3, 4\nST t[1]", { r: 3 }],
    ["an index in an expression", "Nx(n := i)\nST t[i * 1]", { r: 7 }],
    ["an input operator", "Nb(n := i)\nCLK c[i]\nLD c[1].q\nST t[1]", { r: 1 }],
    [
      "an input operator with a call in its operand",
      "LD TRUE\nCLK c[Nx(n := i) - 6]\nLD i\nMUL 10\nADD c[1].q\nST t[1]",
      { r: 11 },
    ],
    [
      "an index that changes the value",
      "LD i\nST t[Nx(n := i) - 6]\nLD i\nMUL 10\nADD t[1]\nST t[1]",
      { r: 10 },
    ],
    ["a second store", "Nx(n := i)\nST t[i]\nST q", { r: 7, q: 7 }],
    ["after a label", "Nx(n := i)\nJMP L\nL: ST t[i]", { r: 7 }],
    ["before a jump", "Nx(n := i)\nST t[i]\nLD TRUE\nJMPC L\nL:", { r: 7 }],
  ] as Array<[string, string, Record<string, number>]>
).map(([name, body, want]) => ({
  name: `store after ${name}`,
  vars: "i : INT; q : INT; r : INT; t : ARRAY[0..3] OF INT; bs : ARRAY[0..3] OF BOOL := [4(TRUE)]; c : ARRAY[0..3] OF Cl;",
  body: `${body}\nLD t[1]\nST r`,
  want,
}));
STORE_CASES.push(
  {
    name: "store through a pointer a call moves",
    before:
      "FUNCTION Mv : INT VAR_IN_OUT p : POINTER TO INT; END_VAR VAR_INPUT q : POINTER TO INT; END_VAR p := q; Mv := 7; END_FUNCTION\n",
    vars: "a : INT; b : INT; p : POINTER TO INT := ADR(a);",
    body: "Mv(p := p, q := ADR(b))\nST p^",
    want: { a: 0, b: 7 },
    sets: VENDOR_SETS,
  },
  {
    name: "store through a REFERENCE a call moves",
    before:
      "FUNCTION Mr : INT VAR_IN_OUT p : POINTER TO INT; END_VAR p := p + SIZEOF(INT); Mr := 7; END_FUNCTION\n",
    vars: "a : ARRAY[0..1] OF INT; p : POINTER TO INT; r : INT;",
    body: "LD ADR(a[0])\nST p\nMr(p := p)\nST p^\nLD a[1]\nST r",
    want: { r: 7 },
    sets: VENDOR_SETS,
  },
  {
    name: "store after a PROPERTY that changes the index",
    before:
      "FUNCTION_BLOCK Pi VAR t : ARRAY[0..3] OF INT; i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR\nPROPERTY PUBLIC P : INT GET i := i + 1; P := 7; END_GET END_PROPERTY\nLD P\nST t[i]\nLD t[1]\nST o\nEND_FUNCTION_BLOCK\n",
    vars: "f : Pi; r : INT;",
    body: "CAL f()\nLD f.o\nST r",
    want: { r: 7 },
    sets: VENDOR_SETS,
  },
);

STORE_CASES.push(
  {
    name: "store by S on an instance, its index found once",
    vars: "i : INT; s : ARRAY[0..3] OF RS; r : INT; n : INT;",
    body: "LD TRUE\nS s[Nx(n := i) - 6]\nLD s[1].Q1\nSEL 5, 6\nST r\nLD i\nST n",
    want: { r: 6, n: 1 },
    // The RS of twincat3-standard calls the input SET
    sets: WITHOUT_LIBRARY,
  },
  {
    name: "store by CLK, its index a PROPERTY",
    before:
      "FUNCTION_BLOCK Pj VAR i : INT; END_VAR PROPERTY PUBLIC P : INT GET i := i + 1; P := i; END_GET END_PROPERTY END_FUNCTION_BLOCK\n",
    vars: "f : Pj; c : ARRAY[0..3] OF Cl; r : INT; n : INT;",
    body: "LD TRUE\nCLK c[f.P]\nLD c[1].q\nST r\nLD f.P\nST n",
    want: { r: 1, n: 2 },
    sets: VENDOR_SETS,
  },
);

/** `first` or `second` carried to one label, `k` choosing the second. */
const joined = (
  name: string,
  vars: string,
  first: string,
  second: string,
  type: string,
  want: [number | string, number | string],
  more: Partial<Case> = {},
): Case[] =>
  want.map((q, k) => ({
    name: `${name}, ${k === 0 ? "first" : "second"}`,
    vars: `k : BOOL := ${k === 0 ? "FALSE" : "TRUE"}; q : ${type}; ${vars}`,
    body: `LD k\nJMPC L\nLD ${first}\nJMP M\nL: LD ${second}\nM: ${more.body ?? "ST q"}`,
    want: { q },
    ...(more.sets !== undefined ? { sets: more.sets } : {}),
    ...(more.warnings !== undefined ? { warnings: more.warnings } : {}),
  }));

/** A subrange carried to a label. */
const SUBRANGE_CASES: Case[] = [
  ...["sr : Sr := 9", "sr : Sa := 9", "sr : INT(0..10) := 9"].map((v) => ({
    name: `count up from ${v}`,
    vars: `${v}; n : INT;`,
    body: "LD sr\nJMP T\nT: ADD 1\nST n\nLT 20\nJMPCN E\nLD n\nJMP T\nE:",
    want: { n: 20 },
  })),
  {
    name: "count up from a member",
    vars: "sr : Rec; n : INT;",
    body: "LD sr.m\nJMP T\nT: ADD 1\nST n\nLT 20\nJMPCN E\nLD n\nJMP T\nE:",
    want: { n: 20 },
  },
  ...joined("20 or a subrange", "sr : Sr := 9;", "20", "sr", "INT", [20, 9]),
  ...joined("a subrange or 20", "sr : Sr := 9;", "sr", "20", "INT", [9, 20]),
  ...joined(
    "an INT or a subrange",
    "sr : Sr := 9; i : INT := 20;",
    "i",
    "sr",
    "INT",
    [20, 9],
  ),
  ...joined(
    "a DINT or a subrange",
    "sr : Sr := 9; i : DINT := 70000;",
    "sr",
    "i",
    "DINT",
    [9, 70000],
  ),
];

/** A literal beside a type that cannot hold it. */
const LITERAL_CASES: Case[] = [
  ...joined(
    "a long string",
    "s : STRING[3] := 'xyz';",
    "'abcdef'",
    "s",
    "STRING",
    ["abcdef", "xyz"],
  ),
  ...joined(
    "a long string second",
    "s : STRING[3] := 'xyz';",
    "s",
    "'abcdef'",
    "STRING",
    ["xyz", "abcdef"],
  ),
  ...joined("a short string", "s : STRING[3] := 'xyz';", "'a'", "s", "STRING", [
    "a",
    "xyz",
  ]),
  ...joined(
    "-1 or a UDINT",
    "u : UDINT := 4000000000;",
    "-1",
    "u",
    "LINT",
    [-1, 4000000000],
  ),
  ...joined(
    "a UDINT or -1",
    "u : UDINT := 4000000000;",
    "u",
    "-1",
    "LINT",
    [4000000000, -1],
  ),
  ...joined(
    "-1 or a UINT",
    "u : UINT := 40000;",
    "-1",
    "u",
    "DINT",
    [-1, 40000],
  ),
  ...joined("-1 or a USINT", "u : USINT := 200;", "-1", "u", "INT", [-1, 200]),
  ...joined("300 or a SINT", "u : SINT := -5;", "300", "u", "INT", [300, -5]),
  ...joined(
    "5000000000 or an INT",
    "u : INT := -5;",
    "5000000000",
    "u",
    "LINT",
    [5000000000, -5],
  ),
  ...joined("0 or a BOOL", "b : BOOL := TRUE;", "0", "b", "BOOL", [0, 1]),
  ...joined(
    "-1 or a UDINT, calculated",
    "u : UDINT := 4000000000;",
    "-1",
    "u",
    "LINT",
    [0, 4000000001],
    { body: "ADD 1\nST q" },
  ),
];

LITERAL_CASES.push(
  ...joined(
    "a literal or an alias of STRING[3]",
    "s : St := 'xyz';",
    "'abcdef'",
    "s",
    "STRING",
    ["abcdef", "xyz"],
  ),
  ...joined(
    "a WSTRING literal",
    's : WSTRING[3] := "xyz"; w : WSTRING;',
    '"abcdef"',
    "s",
    "INT",
    [6, 3],
    // The LEN of twincat3-standard takes a STRING only
    { body: "ST w\nLEN\nST q", sets: WITHOUT_LIBRARY },
  ),
  ...joined("two literals", "", "'a'", "'abcdef'", "STRING", ["a", "abcdef"]),
  ...joined(
    "0 or a BOOL in an operation",
    "b : BOOL := TRUE; c : BOOL := TRUE;",
    "0",
    "b",
    "BOOL",
    [0, 1],
    { body: "AND c\nST q" },
  ),
);

/** A number carried to a label beside one of another type. */
const NUMBER_CASES: Case[] = [
  ...joined(
    "a DINT or a REAL",
    "d : DINT := 16777217; r : REAL := 0.5;",
    "d",
    "r",
    "LREAL",
    [16777217, 0.5],
  ),
  ...joined(
    "a REAL or a DINT",
    "d : DINT := 16777217; r : REAL := 0.5;",
    "r",
    "d",
    "LREAL",
    [0.5, 16777217],
  ),
  ...joined(
    "a UDINT or a REAL",
    "d : UDINT := 4000000001; r : REAL := 0.5;",
    "d",
    "r",
    "LREAL",
    [4000000001, 0.5],
  ),
  ...joined(
    "a DINT or a REAL into a REAL",
    "d : DINT := 16; r : REAL := 0.5;",
    "d",
    "r",
    "REAL",
    [16, 0.5],
  ),
  ...joined(
    "an INT or a REAL",
    "d : INT := 16; r : REAL := 0.5;",
    "d",
    "r",
    "LREAL",
    [16, 0.5],
  ),
  ...joined(
    "a large literal or a REAL",
    "r : REAL := 0.5;",
    "16777217",
    "r",
    "LREAL",
    [16777217, 0.5],
  ),
  ...joined(
    "a SINT or a UDINT",
    "s : SINT := -3; u : UDINT := 4000000000;",
    "s",
    "u",
    "LINT",
    [-3, 4000000000],
  ),
  ...joined(
    "a UDINT or a SINT",
    "s : SINT := -3; u : UDINT := 4000000000;",
    "u",
    "s",
    "LINT",
    [4000000000, -3],
  ),
  ...joined(
    "an INT or a UINT",
    "s : INT := -3; u : UINT := 40000;",
    "s",
    "u",
    "DINT",
    [-3, 40000],
  ),
  ...joined(
    "a DINT or a UDINT",
    "s : DINT := -3; u : UDINT := 4000000000;",
    "s",
    "u",
    "LINT",
    [-3, 4000000000],
  ),
  ...joined(
    "a SINT or a USINT",
    "s : SINT := -3; u : USINT := 200;",
    "s",
    "u",
    "INT",
    [-3, 200],
  ),
  ...joined(
    "a SINT or a UDINT, calculated",
    "s : SINT := -3; u : UDINT := 4000000000;",
    "s",
    "u",
    "LINT",
    [-2, 4000000001],
    { body: "ADD 1\nST q" },
  ),
];

NUMBER_CASES.push(
  ...joined(
    "a LINT or a REAL",
    "d : LINT := 5000000001; r : REAL := 0.5;",
    "d",
    "r",
    "LREAL",
    [5000000001, 0.5],
  ),
  ...joined(
    "a DINT or a REAL, calculated",
    "d : DINT := 16777217; r : REAL := 0.5;",
    "d",
    "r",
    "LREAL",
    [16777218, 1.5],
    { body: "ADD 1\nST q" },
  ),
  ...joined(
    "a DWORD or a UINT",
    "w : DWORD := 70000; u : UINT := 7;",
    "w",
    "u",
    "UDINT",
    [70000, 7],
    { sets: ["default"] },
  ),
  ...joined(
    "a DWORD or -1",
    "w : DWORD := 4000000000;",
    "w",
    "-1",
    "LINT",
    [4000000000, -1],
    { sets: ["default"] },
  ),
  ...joined(
    "a DWORD or a large literal",
    "w : WORD := 7;",
    "w",
    "70000",
    "DWORD",
    [7, 70000],
  ),
  ...joined(
    "a SINT or a UDINT stored in two types",
    "s : SINT := -3; u : UDINT := 4000000000; v : LREAL;",
    "s",
    "u",
    "LINT",
    [-3, 4000000000],
    { body: "ST v\nST q" },
  ),
  ...joined(
    "three types",
    "s : SINT := -3; u : UDINT := 4000000000; r : REAL := 0.5;",
    "s",
    "u\nJMP M\nLD r",
    "LREAL",
    [-3, 4000000000],
  ),
  ...joined(
    "a SINT or a UDINT past two labels",
    "s : SINT := -3; u : UDINT := 4000000000;",
    "s",
    "u",
    "LINT",
    [-3, 4000000000],
    { body: "JMP N\nN: ST q" },
  ),
);

const METHOD_BLOCK = `FUNCTION_BLOCK Fm VAR v : INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT x : INT; END_VAR v := v + 1; M := x * 10 + v; END_METHOD
METHOD PUBLIC N : INT VAR_INPUT x : INT; y : INT; END_VAR N := x - y; END_METHOD
v := v;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Fd EXTENDS Fm VAR_OUTPUT o : INT; END_VAR
`;

/** A METHOD found by a path as an instruction. */
const METHOD_CASES: Case[] = [
  ...(
    [
      ["LD 4\nf[1].M", 41],
      ["LD 4\nf[i].M", 41],
      ["LD 4\nf[ i ] . M", 41],
      ["LD 9\nf[1].N 4", 5],
      ["LD 4\ns.f[1].M", 41],
      ["LD 4\nJMP L\nL: f[1].M", 41],
      ["f[1].M(x := 4)", 41],
      ["f[1].M(\nx := 4\n)", 41],
      ["f[1].N(x := 9, y := 4)", 5],
      ["LD 1\nf[1].M(x := 4)", 41],
    ] as Array<[string, number]>
  ).map(([body, r]) => ({
    name: `METHOD ${JSON.stringify(body)}`,
    before: "",
    vars: "f : ARRAY[0..2] OF Fm; s : Hold; i : INT := 1; r : INT;",
    body: `${body}\nST r`,
    want: { r },
  })),
  ...["LD 4\np^.M", "p^.M(x := 4)", "LD 4\nps[1]^.M"].map((body) => ({
    name: `METHOD ${JSON.stringify(body)}`,
    vars: "f : Fm; p : POINTER TO Fm; ps : ARRAY[0..1] OF POINTER TO Fm; r : INT;",
    body: `LD ADR(f)\nST p\nST ps[1]\n${body}\nST r`,
    want: { r: 41 },
    sets: VENDOR_SETS,
  })),
  ...["LD 4\nTHIS^.M", "LD 4\nSUPER^.M", "THIS^.M(x := 4)"].map((body, i) => ({
    name: `METHOD ${JSON.stringify(body)}`,
    before: `${METHOD_BLOCK.split("\n").pop()}FUNCTION_BLOCK Ft${i} EXTENDS Fm VAR_OUTPUT o : INT; END_VAR\n${body}\nST o\nEND_FUNCTION_BLOCK\n`,
    vars: `f : Ft${i}; r : INT;`,
    body: "f(); r := f.o;",
    want: { r: 41 },
    sets: body.includes("THIS") ? ["TwinCAT"] : VENDOR_SETS,
  })),
];

/** The formal call of a standard function an operator has the name of. */
const FORMAL_CASES: Case[] = (
  [
    ["ADD(IN1 := 3, IN2 := 4)", 7],
    ["ADD(\nIN1 := 3,\nIN2 := 4\n)", 7],
    ["ADD(\nIN1 := 3,\nIN2 := 4)", 7],
    ["add (in1 := 3, in2 := 4)", 7],
    ["ADD(EN := e, IN1 := 3, IN2 := 4, ENO => g)", 7],
    ["SUB(IN1 := 3, IN2 := 4)", -1],
    ["MUL(IN1 := 3, IN2 := 4)", 12],
    ["DIV(IN1 := 9, IN2 := 4)", 2],
    ["MOD(IN1 := 9, IN2 := 4)", 1],
    ["GT(IN1 := 3, IN2 := 4)\nSEL 5, 6", 5],
    ["GE(IN1 := 4, IN2 := 4)\nSEL 5, 6", 6],
    ["LT(IN1 := 3, IN2 := 4)\nSEL 5, 6", 6],
    ["LE(IN1 := 5, IN2 := 4)\nSEL 5, 6", 5],
    ["EQ(IN1 := 3, IN2 := 4)\nSEL 5, 6", 5],
    ["NE(IN1 := 3, IN2 := 4)\nSEL 5, 6", 6],
    ["AND(IN1 := e, IN2 := g)\nSEL 5, 6", 5],
    ["OR(IN1 := e, IN2 := g)\nSEL 5, 6", 6],
    ["XOR(IN1 := e, IN2 := e)\nSEL 5, 6", 5],
    ["NOT(IN := g)\nSEL 5, 6", 6],
    ["JMP L\nL: ADD(IN1 := 3, IN2 := 4)", 7],
    ["LD 1\nADD(IN1 := 3, IN2 := 4)\nADD( 1\nMUL 2\n)", 9],
  ] as Array<[string, number]>
).map(([body, r]) => ({
  name: `formal ${JSON.stringify(body)}`,
  vars: "e : BOOL := TRUE; g : BOOL; r : INT;",
  body: `${body}\nST r`,
  want: { r },
}));

/** An instance loaded, which is copied where it is stored. */
const INSTANCE_CASES: Case[] = (
  [
    ["at once", "LD t\nST u", 1],
    ["after another call", "LD t\nCAL c(CU := TRUE, PV := 5)\nST u", 1],
    ["after a read of it", "LD t\nCAL c(CU := TRUE, PV := t.CV)\nST u", 1],
    ["after a store beside it", "LD t\nST u\nST c", 1],
    [
      "at a label",
      "LD t\nJMP L\nL: ST u\nCAL t(CU := FALSE)\nCAL t(CU := TRUE)",
      1,
    ],
  ] as Array<[string, string, number]>
).map(([name, body, r]) => ({
  name: `instance ${name}`,
  vars: "t : CTU; u : CTU; c : CTU; r : INT;",
  body: `CAL t(CU := TRUE, PV := 5)\n${body}\nLD u.CV\nST r`,
  want: { r },
  sets: VENDOR_SETS,
}));

/** CAL of what it may call, S and R on a BOOL. */
const CALL_CASES: Case[] = [
  {
    name: "S and R on a BOOL, a bit and an alias",
    before: "TYPE Bo : BOOL; END_TYPE\n",
    vars: "a : BOOL; w : WORD := 2; b : Bo; bs : ARRAY[0..1] OF BOOL; r : INT; n : INT;",
    body: "LD 1\nS a\nS w.0\nR w.1\nS b\nS bs[1]\nLD a\nAND b\nAND bs[1]\nSEL 5, 6\nST r\nLD w\nEQ 1\nSEL 5, 6\nST n",
    want: { r: 6, n: 6 },
  },
  {
    name: "CAL of a METHOD",
    vars: "f : ARRAY[0..1] OF Fm; r : INT;",
    body: "CAL f[1].M(x := 4)\nLD 4\nf[1].M\nST r",
    want: { r: 42 },
  },
];

const HOLD = "TYPE Hold : STRUCT f : ARRAY[0..2] OF Fm; END_STRUCT; END_TYPE\n";
const METHODS = `${METHOD_BLOCK.split("FUNCTION_BLOCK Fd")[0]}${HOLD}`;

const CASES: Case[] = [
  ...STORE_CASES,
  ...SUBRANGE_CASES,
  ...LITERAL_CASES,
  ...NUMBER_CASES,
  ...INSTANCE_CASES,
  ...METHOD_CASES,
  ...FORMAL_CASES,
  ...CALL_CASES,
];

/** The declarations and one PROGRAM for each of `cases`. */
const sourceOf = (cases: readonly Case[]): string =>
  `${DECLARATIONS}${METHODS}${cases
    .map(
      (c, i) =>
        `${c.before ?? ""}PROGRAM P${i}\nVAR ${c.vars} END_VAR\n${c.body}\nEND_PROGRAM\n`,
    )
    .join("")}`;

describe.skipIf(!hasGpp)("values", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-il-stores-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(Object.entries(SETS))(
    "%s",
    (name, options) => {
      const all = CASES.filter(
        (c) => c.sets === undefined || c.sets.includes(name as SetName),
      );
      const diagnostics = (source: string): string[] => {
        const { errors, warnings } = compile(source, {
          ...options,
          libraries,
        });
        return [...errors, ...warnings]
          .map((e) => `${e.severity} ${e.message}`)
          .filter((m) => !m.includes("(IL) is deprecated"));
      };
      // Each alone when there is a message, so that it names its case
      const alone = diagnostics(sourceOf(all)).length > 0;
      const messages = all.map((c) =>
        (alone ? diagnostics(sourceOf([c])) : [])
          .filter((m) => c.warnings?.test(m) !== true)
          .map((m) => `${c.name}: ${m}`),
      );
      const cases = all.filter(
        (_, i) => !messages[i]!.some((m) => m.includes(": error ")),
      );
      const result = compile(sourceOf(cases), {
        ...options,
        libraries,
        headerFileName: "generated.hpp",
      });
      const runs = cases.map((c, i) => {
        const shown = Object.entries(c.want)
          .map(([v, w]) =>
            typeof w === "string"
              ? `std::cout << " " << p.${v.toUpperCase()}.get().c_str();`
              : `std::cout << " " << +p.${v.toUpperCase()}.get();`,
          )
          .join(" ");
        return `{ strucpp::Program_P${i} p; p.run(); ${shown} std::cout << "\\n"; }`;
      });
      const lines = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        mainCode: `#include <iostream>\n#include <iomanip>\n#include "generated.hpp"\nint main() {\nstd::cout << std::setprecision(17);\n${runs.join("\n")}\n}`,
        testName: `il_stores_${name.replace(/\W/g, "_")}`,
      }).split("\n");
      expect([
        ...messages.flat(),
        ...cases.map((c, i) => `${c.name}: ${(lines[i] ?? "").trim()}`),
      ]).toEqual(
        all.map((c) => `${c.name}: ${Object.values(c.want).join(" ")}`),
      );
    },
    120_000,
  );
});

/** The errors of a PROGRAM with `vars` and `body`, as `line:column message`, line 1 being the body's first. */
const errorsOf = (vars: string, body: string, options: Options): string[] =>
  compile(
    `${(DECLARATIONS + METHODS).replace(/\n/g, " ")}PROGRAM Main VAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`,
    { ...options, libraries },
  ).errors.map((e) => `${e.line - 1}:${e.column} ${e.message}`);

describe("an instance changed after it was loaded", () => {
  const VARS =
    "t : CTU; u : CTU; c : CTU; f : ARRAY[0..2] OF CTU; i : INT; n : INT; io : Io; ix : Ix;";
  const BLOCKS =
    "FUNCTION_BLOCK Io VAR_IN_OUT n : CTU; END_VAR n(CU := TRUE); END_FUNCTION_BLOCK FUNCTION_BLOCK Ix VAR_IN_OUT n : INT; END_VAR n := n + 1; END_FUNCTION_BLOCK ";
  const run = (vars: string, body: string, options: Options): string[] =>
    compile(
      `${BLOCKS}PROGRAM Main VAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`,
      { ...options, libraries },
    ).errors.map((e) => `${e.line - 1}:${e.column} ${e.message}`);
  const refusal = (line: number): string =>
    `The accumulator cannot carry this value past line ${line + 1}, which may change it: no variable holds a copy of it`;

  it.each([
    ["LD t\nCAL t(CU := TRUE, PV := 5)\nST u", 2],
    ["LD t\nST c\nCAL t(CU := TRUE)\nST u", 3],
    ["LD t\nJMP L\nL: CAL t(CU := TRUE)\nST u", 3],
    ["LD f[i]\nCAL f[1](CU := TRUE)\nST u", 2],
    ["LD f[i]\nCAL ix(n := i)\nST u", 2],
    ["LD t\nCAL io(n := t)\nST u", 2],
    ["LD t\nCAL c(CV => t.PV)\nST u", 2],
  ])("%j is refused", (body, line) => {
    for (const options of Object.values(SETS)) {
      expect(run(VARS, body, options)).toEqual([`1:4 ${refusal(line)}`]);
    }
  });

  it("through a pointer and by a METHOD of the block", () => {
    for (const set of VENDOR_SETS) {
      expect(
        run(
          "t : CTU; u : CTU; p : POINTER TO CTU := ADR(t);",
          "LD t\nCAL p^(CU := TRUE)\nST u",
          SETS[set],
        ),
      ).toEqual([`1:4 ${refusal(2)}`]);
    }
    const source =
      "FUNCTION_BLOCK Own VAR t : CTU; u : CTU; END_VAR METHOD PUBLIC M : BOOL t(CU := TRUE); END_METHOD\nLD t\nCAL M()\nST u\nEND_FUNCTION_BLOCK\nPROGRAM Main VAR o : Own; END_VAR o(); END_PROGRAM\n";
    expect(compile(source, { libraries }).errors.map((e) => e.message)).toEqual(
      [refusal(2)],
    );
  });

  it.each([
    "LD f[2]\nCAL f[1](CU := TRUE)\nST u",
    "LD t\nCAL c(PV := i)\nST u\nCAL t(CU := TRUE)",
    "T: LD t\nJMP L\nL: ST u\nCAL t(CU := TRUE)\nLD n\nADD 1\nST n\nLT 3\nJMPC T",
  ])("%j is accepted", (body) => {
    for (const options of Object.values(SETS)) {
      expect(run(VARS, body, options)).toEqual([]);
    }
  });
});

describe("the callee of an instruction", () => {
  it.each([
    [
      "LD 3\nf[1 2].M",
      "2:5 Unexpected '2' in the operand of f[1 2].M: an IL instruction has one operand and a line of its own",
    ],
    ["LD 3\nf[1]", "2:1 Unexpected IL syntax: f[1]"],
    [
      "LD 3\nf[1].M(4)\nST i",
      "2:1 'f[1].M(...)' names each input ('IN := value'); by position the accumulator is the first input and the others follow without parentheses: 'f[1].M value'",
    ],
    ["LD 3\nADD(IN1 := zz, IN2 := 4)\nST i", "2:12 Undeclared variable 'zz'"],
  ])("%j", (body, message) => {
    for (const options of Object.values(SETS)) {
      expect(
        errorsOf("f : ARRAY[0..1] OF Fm; i : INT;", body, options),
      ).toEqual([message]);
    }
  });

  it("an ST call by a path stays ST", () => {
    for (const options of Object.values(SETS)) {
      expect(
        errorsOf(
          "f : ARRAY[0..1] OF Fm; i : INT;",
          "f[1].M(\nx := 4\n);\ni := f[1].M(x := 4);",
          options,
        ),
      ).toEqual([]);
    }
  });
});

describe("what CAL, S and R take", () => {
  const VARS = "b : BOOL; r : INT; w : WORD; f : ARRAY[0..1] OF INT;";
  const called = (name: string): string =>
    `CAL calls a function block instance or a METHOD, and '${name}' is a FUNCTION: write it without CAL`;

  it.each([
    ["CAL No(n => r)", `1:5 ${called("No")}`],
    ["LD b\nCALC MAX(1, 2)", `2:6 ${called("MAX")}`],
    ["LD b\nCALCN No(n => r)", `2:7 ${called("No")}`],
    ["LD b\nJMPC L\nCAL ADD(1, 2)\nL:", `3:5 ${called("ADD")}`],
    ["LD b\nS r", "2:3 S takes a BOOL, got INT"],
    ["LD b\nR f[1]", "2:3 R takes a BOOL, got INT"],
    ["LD b\nJMP L\nL: S w", "3:6 S takes a BOOL, got WORD"],
    ["LD r\nS b", "1:4 S takes a BOOL, got INT"],
    ["LD w\nR b", "1:4 R takes a BOOL, got WORD"],
  ])("%j is refused", (body, message) => {
    for (const options of Object.values(SETS)) {
      expect(errorsOf(VARS, body, options)).toEqual([message]);
    }
  });

  it("CAL of a METHOD or an instance named as a FUNCTION is accepted", () => {
    const source =
      "FUNCTION F1 : INT VAR_INPUT a : INT; END_VAR F1 := a; END_FUNCTION\nFUNCTION_BLOCK Own VAR MAX : TON; END_VAR METHOD PUBLIC F1 : INT F1 := 1; END_METHOD\nCAL F1()\nCAL MAX(IN := TRUE)\nEND_FUNCTION_BLOCK\nPROGRAM Main VAR o : Own; END_VAR\nCAL o()\nCAL o.F1()\nEND_PROGRAM\n";
    for (const options of Object.values(SETS)) {
      expect(compile(source, { ...options, libraries }).errors).toEqual([]);
    }
  });
});
