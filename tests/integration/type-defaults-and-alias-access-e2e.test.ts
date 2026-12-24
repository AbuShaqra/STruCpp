// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * TYPE defaults beside equal names of a POU, conversions of REAL constants in
 * bounds, METHOD access and returned references through an alias of a block,
 * omitted outputs in ELSIF and CASE, inline enumerations of ARRAY results.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const main = (declarations: string, body: string): string =>
  `PROGRAM Main VAR r : ARRAY[0..7] OF DINT; ${declarations} END_VAR ${body} END_PROGRAM\n`;

const CONSTANT = "VAR_GLOBAL CONSTANT K : INT := 3; END_VAR\n";
const HIDES =
  "FUNCTION FX : INT VAR_INPUT K : INT; END_VAR FX := K; END_FUNCTION\n";
const BLOCK = `FUNCTION_BLOCK FA VAR n : INT := 4; END_VAR METHOD PROTECTED M1 : INT M1 := n; END_METHOD METHOD PRIVATE M2 : INT M2 := n; END_METHOD METHOD M3 : INT M3 := n; END_METHOD
METHOD MS : REFERENCE TO FA MS REF= THIS^; END_METHOD METHOD MR : REFERENCE TO INT MR REF= n; END_METHOD METHOD MP : POINTER TO INT MP := ADR(n); END_METHOD END_FUNCTION_BLOCK
TYPE TA : FA; END_TYPE
`;
const OUTPUTS =
  "FUNCTION FU : INT VAR_INPUT a : INT; END_VAR VAR_OUTPUT o : INT; END_VAR FU := a; END_FUNCTION\n";
const RETURNED =
  "TYPE SA : STRUCT m : ARRAY[0..1] OF INT; END_STRUCT END_TYPE VAR_GLOBAL g : INT := 4; END_VAR FUNCTION FR : REFERENCE TO INT FR REF= g; END_FUNCTION\n";
const MEMBERS =
  "TYPE SM : STRUCT m : INT := 5; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE VAR_GLOBAL gs : SM; END_VAR FUNCTION FS : REFERENCE TO SM FS REF= gs; END_FUNCTION\n";
const REFERENCES =
  "r[0] := o.MS().M3(); a := [o.MR(), 2]; r[1] := a[0]; o.MR() := 8; r[2] := o.M3();";

const library = (name: string, source: string): StlibArchive =>
  compileStlib([{ fileName: `${name}.st`, source }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    features: FEATURES,
  }).archive;

interface Run {
  title: string;
  source: string;
  expected: string;
  /** Sources of the library LB, if the program uses one. */
  lib?: string;
}

const RUNS: Run[] = [
  {
    title: "ADR of a constant in TYPE defaults, its name hidden by a POU",
    source:
      CONSTANT +
      "TYPE TP : POINTER TO INT := ADR(K); TL : ARRAY[0..1] OF POINTER TO INT := [ADR(K), 0]; END_TYPE\n" +
      HIDES +
      main("K : INT := 9; a : TP; b : TL;", "r[0] := a^; r[1] := b[0]^;"),
    expected: "3 3",
  },
  {
    title: "ADR of an element of a constant in a TYPE default",
    source:
      "VAR_GLOBAL CONSTANT K : INT := 3; KA : ARRAY[0..2] OF INT := [4, 5, 6]; END_VAR\n" +
      "TYPE TP : POINTER TO INT := ADR(KA[2]); TQ : ARRAY[0..1] OF POINTER TO INT := [ADR(KA[K - 2]), ADR(K)]; END_TYPE\n" +
      main(
        "K, KA : INT; p : TP; q : TQ;",
        "r[0] := p^; r[1] := q[0]^; r[2] := q[1]^;",
      ),
    expected: "6 5 3",
  },
  {
    title: "TYPE defaults that are STRUCT constants",
    source:
      "TYPE SA : STRUCT a : INT; END_STRUCT END_TYPE VAR_GLOBAL CONSTANT CS : SA := (a := 4); CA : ARRAY[0..1] OF SA := [(a := 1), (a := 2)]; END_VAR\n" +
      "TYPE TX : SA := CS; TY : ARRAY[0..1] OF SA := [CS, CA[1]]; TZ : SA := CA[1]; END_TYPE\n" +
      main(
        "CS, CA : INT; x : TX; y : TY; z : TZ;",
        "r[0] := x.a; r[1] := y[0].a; r[2] := y[1].a; r[3] := z.a;",
      ),
    expected: "4 4 2 2",
  },
  {
    title: "TYPE defaults calling through a hidden instance",
    source:
      "FUNCTION_BLOCK FB METHOD M : INT M := 6; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FC METHOD M : INT M := 66; END_METHOD END_FUNCTION_BLOCK\n" +
      "VAR_GLOBAL f : FB; g : INT := 7; END_VAR TYPE TM : INT := f.M(); TI : INT := g + 0; END_TYPE\n" +
      "FUNCTION_BLOCK FD METHOD g : INT VAR b : TI; END_VAR g := b; END_METHOD END_FUNCTION_BLOCK\n" +
      main("f : FC; c : TM; d : FD;", "r[0] := c; r[1] := d.g();"),
    expected: "6 7",
  },
  {
    title: "ADR of a member of a returned REFERENCE TO in a declaration",
    source:
      MEMBERS +
      main(
        "p : POINTER TO INT := ADR(FS().m); q : POINTER TO INT := ADR(FS().a[1]);",
        "r[0] := p^; r[1] := q^;",
      ),
    expected: "5 7",
  },
  {
    title: "bounds from typed REAL literals and copies of REAL constants",
    source: main(
      "a : ARRAY[0..TRUNC(L)] OF INT; b : ARRAY[0..LREAL_TO_INT(REAL#2.4999999999)] OF INT; c : ARRAY[16777210..TO_DINT(N)] OF BYTE; END_VAR VAR CONSTANT L : LREAL := REAL#2.9999999999; I : DINT := 16777217; M : REAL := I; N : LREAL := M;",
      "r[0] := UPPER_BOUND(a, 1); r[1] := TRUNC(L); r[2] := UPPER_BOUND(b, 1); r[3] := LREAL_TO_INT(REAL#2.4999999999); r[4] := UPPER_BOUND(c, 1); r[5] := TO_DINT(N);",
    ),
    expected: "3 3 3 3 16777216 16777216",
  },
  {
    title: "TYPE defaults that fold only partly",
    source:
      CONSTANT +
      "TYPE SA : STRUCT m : INT; n : INT; END_STRUCT END_TYPE VAR_GLOBAL g : INT := 7; END_VAR FUNCTION FF : INT VAR_INPUT i : INT; END_VAR FF := i * 2; END_FUNCTION\n" +
      "TYPE TA : ARRAY[0..1] OF INT := [K, FF(3)]; TB : SA := (m := K, n := g); TC : INT := FF(K) + 4; END_TYPE\n" +
      main(
        "K : INT := 9; g : INT := 8; a : TA; b : TB; c : TC;",
        "r[0] := a[0]; r[1] := b.m; r[2] := b.n; r[3] := c;",
      ),
    expected: "3 3 7 10",
  },
  {
    title: "a TYPE default beside a name of a library's base block",
    lib: "FUNCTION_BLOCK FB1 VAR K : INT := 9; END_VAR END_FUNCTION_BLOCK",
    source:
      CONSTANT +
      "TYPE TA : ARRAY[0..1] OF INT := [K, K + 1]; END_TYPE\n" +
      "FUNCTION_BLOCK FD EXTENDS LB.FB1 VAR a : TA; END_VAR METHOD G : INT G := a[0] * 10 + a[1]; END_METHOD END_FUNCTION_BLOCK\n" +
      main("d : FD;", "r[0] := d.G();"),
    expected: "34",
  },
  {
    title: "bounds from REAL and LREAL constants, as the run time converts",
    source:
      "VAR_GLOBAL CONSTANT L1 : LREAL := 0.49999999999999994; L2 : LREAL := 2.9999999999; R2 : REAL := 2.9999999999; LR : LREAL := R2; D1 : DINT := 16777217; R3 : REAL := D1; END_VAR\n" +
      main(
        "a : ARRAY[0..TO_INT(L1) + 1] OF INT; b : ARRAY[0..TRUNC(L2)] OF INT; c : ARRAY[0..TRUNC(R2)] OF INT; d : ARRAY[0..TRUNC(LR)] OF INT; e : ARRAY[0..LREAL_TO_INT(2.4999999999)] OF INT; f : ARRAY[16777210..TO_DINT(R3)] OF BYTE;",
        "r[0] := UPPER_BOUND(a, 1) - TO_INT(L1); r[1] := UPPER_BOUND(b, 1); r[2] := TRUNC(L2); r[3] := UPPER_BOUND(c, 1); r[4] := TRUNC(R2); r[5] := UPPER_BOUND(d, 1) - TRUNC(LR); r[6] := UPPER_BOUND(e, 1); r[7] := UPPER_BOUND(f, 1) - TO_DINT(R3);",
      ),
    expected: "1 2 2 3 3 0 2 0",
  },
  {
    title: "a METHOD's returned REFERENCE TO on a variable of an alias",
    source: BLOCK + main("o : TA; a : ARRAY[0..1] OF INT;", REFERENCES),
    expected: "4 4 8",
  },
  {
    title: "the same through a REFERENCE TO an alias of a library",
    lib: BLOCK,
    source: main(
      "t : LB.TA; o : REFERENCE TO LB.TA REF= t; a : ARRAY[0..1] OF INT;",
      REFERENCES,
    ),
    expected: "4 4 8",
  },
  {
    title: "a PROTECTED METHOD through a REFERENCE TO an alias",
    source:
      BLOCK +
      "FUNCTION_BLOCK FD EXTENDS FA VAR o : TA; q : REFERENCE TO TA REF= o; END_VAR METHOD G : INT G := q.M1(); END_METHOD END_FUNCTION_BLOCK\n" +
      main("d : FD;", "r[0] := d.G();"),
    expected: "4",
  },
  {
    title: "a library's PROTECTED METHOD on an object of the caller's type",
    lib: BLOCK,
    source:
      "FUNCTION_BLOCK FD EXTENDS LB.FA VAR p : POINTER TO FD; x : INT; END_VAR p := THIS; x := p^.M1(); END_FUNCTION_BLOCK\n" +
      main("d : FD;", "d(); r[0] := d.x;"),
    expected: "4",
  },
  {
    title: "omitted outputs in ELSIF and in branches of a CASE",
    source:
      OUTPUTS +
      main(
        "n : INT := 9; k : INT := 1;",
        "IF n = 2 THEN r[0] := 1; ELSIF FU(n) = 9 THEN r[0] := 2; ELSE r[0] := FU(3); END_IF CASE k OF 1: r[1] := FU(4); 2, 3: r[1] := FU(5); r[1] := r[1] + FU(1); 4: r[1] := 5; ELSE r[1] := FU(9); END_CASE",
      ),
    expected: "2 4",
  },
  {
    title: "a returned REFERENCE TO in nested lists of a declaration",
    source:
      RETURNED +
      main(
        "b : ARRAY[0..1] OF ARRAY[0..1] OF INT := [[FR(), 1], [2, 3]]; a : SA := (m := [FR(), 2]); d : ARRAY[0..1] OF SA := [(m := [FR(), 2])];",
        "r[0] := b[0][0]; r[1] := b[1][1]; r[2] := a.m[0]; r[3] := a.m[1]; r[4] := d[0].m[0];",
      ),
    expected: "4 3 4 2 4",
  },
  {
    title: "enumeration values named like a library's block and FUNCTION",
    lib: "FUNCTION_BLOCK EH VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK FUNCTION EG : INT EG := 1; END_FUNCTION",
    source:
      "TYPE Mode : (Off, EH, EG) INT; END_TYPE\n" +
      main(
        "v : INT := 3; m : Mode := EH;",
        "r[0] := v + EH; r[1] := v + EG; IF m = EH THEN r[2] := 1; END_IF",
      ),
    expected: "4 5 1",
  },
  {
    title: "inline enumerations of equally named TYPEs of a library",
    lib: "TYPE TZ : ARRAY[0..1] OF (sa, sb); SZ : STRUCT k : (sa, sb); END_STRUCT END_TYPE",
    source:
      "TYPE TZ : ARRAY[0..1] OF (sa, sb, sc); SZ : STRUCT k : (sd, se, sf); END_STRUCT END_TYPE\n" +
      main(
        "a : TZ; b : LB.TZ; s : SZ; t : LB.SZ;",
        "a[0] := sc; r[0] := a[0]; s.k := sf; r[1] := s.k; r[2] := SIZEOF(b) + SIZEOF(t);",
      ),
    expected: "2 2 6",
  },
  {
    title: "an inline enumeration as the element of a result's ARRAY",
    source:
      "INTERFACE IQ PROPERTY P : ARRAY[0..1] OF (m0, m1, m2) GET END_GET END_PROPERTY METHOD M : ARRAY[0..1] OF (m0, m1, m2) END_METHOD END_INTERFACE\n" +
      "FUNCTION_BLOCK FQ IMPLEMENTS IQ PROPERTY P : ARRAY[0..1] OF (m0, m1, m2) GET P[1] := m2; END_GET END_PROPERTY METHOD M : ARRAY[0..1] OF (m0, m1, m2) M[1] := m1; END_METHOD END_FUNCTION_BLOCK\n" +
      "FUNCTION FF : ARRAY[0..1] OF (n0, n1, n2) FF[1] := n2; END_FUNCTION TYPE TP : POINTER TO ARRAY[0..1] OF (q0, q1); END_TYPE\n" +
      main(
        "f : FQ; i : IQ := f; p : TP;",
        "r[0] := f.P[1]; r[1] := i.M()[1]; r[2] := FF()[1]; r[3] := SIZEOF(p^);",
      ),
    expected: "2 1 2 4",
  },
  {
    title: "SIZEOF of what a NULL pointer points to",
    source:
      "TYPE SA : STRUCT b : POINTER TO INT; s : STRING(10); w : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE\n" +
      main(
        "s : POINTER TO SA; t : SA; a : ARRAY[0..1] OF POINTER TO LREAL; i : INT;",
        "r[0] := SIZEOF(s^.b^); r[1] := SIZEOF(s^.s); r[2] := SIZEOF(s^.w); r[3] := SIZEOF(a[i]^); IF SIZEOF(s^) = SIZEOF(t) THEN r[4] := 1; END_IF r[5] := ULINT_TO_DINT(XSIZEOF(s^.w));",
      ),
    expected: "2 11 12 8 1 12",
  },
];

const errorsOf = (source: string, lib?: string): string[] =>
  compile(source, {
    features: FEATURES,
    libraries: lib === undefined ? [] : [library("LB", lib)],
  }).errors.map((e) => e.message);

describe("refusals through an alias of a block", () => {
  const PRIVATE = "Cannot call PRIVATE method 'M2' of 'FA' from outside 'FA'.";
  const PROTECTED = "Cannot call PROTECTED method 'M1' of 'FA' from 'PROGRAM'.";

  it.each([
    ["M1()", PROTECTED],
    ["M2()", PRIVATE],
  ])("%s through a REFERENCE TO", (call, message) => {
    expect(
      errorsOf(
        BLOCK +
          main("o : TA; q : REFERENCE TO TA REF= o;", `r[0] := q.${call};`),
      ),
    ).toEqual([message]);
  });

  it.each([
    ["M1()", PROTECTED],
    ["M2()", PRIVATE],
    ["MY()", "Function block 'FA' has no method 'MY'"],
    ["M3(1, 2)", "Method 'M3' of 'FA' takes 0 arguments, got 2"],
  ])("%s on an element of a library's alias", (call, message) => {
    expect(
      errorsOf(
        main("z : ARRAY[0..1] OF LB.TA;", `r[0] := z[0].${call};`),
        BLOCK,
      ),
    ).toEqual([message]);
  });

  it("a CASE selector that is a returned pointer or NULL", () => {
    const refused = (type: string): string[] => [
      `CASE selector must be an integer, bit, or enum type, got ${type}`,
    ];
    const select = (selector: string): string[] =>
      errorsOf(
        BLOCK + main("o : TA;", `CASE ${selector} OF 1: r[0] := 1; END_CASE`),
      );
    expect(select("o.MP()")).toEqual(refused("POINTER TO INT"));
    expect(select("NULL")).toEqual(refused("a pointer"));
  });
});

it("a hidden global in a TYPE default needs no feature in iec-3", () => {
  const result = compile(
    "VAR_GLOBAL g : INT := 7; END_VAR TYPE TI : INT := g; END_TYPE\n" +
      "PROGRAM Main VAR g : INT := 8; b : TI; x : INT; END_VAR x := b; END_PROGRAM\n",
    { dialect: "iec-3" },
  );
  expect(result.errors.map((e) => e.message)).toEqual([]);
});

describe("refusals in declarations", () => {
  it("a bit past the constant's type in a bound", () => {
    const bound = (bit: number): string[] =>
      errorsOf(
        main(
          `a : ARRAY[0..SEL(K.${bit}, 1, 9)] OF INT; END_VAR VAR CONSTANT K : BYTE := 4;`,
          "",
        ),
      );
    expect(bound(2)).toEqual([]);
    expect(bound(9)).toEqual([
      "The bounds of an ARRAY must be integer constants: 'SEL(...)' is not a constant",
    ]);
  });

  it.each([
    "p : POINTER TO INT := ADR(FR());",
    "a : ARRAY[0..1] OF POINTER TO INT := [ADR(FR())];",
  ])("ADR of a call: %s", (declaration) => {
    expect(errorsOf(RETURNED + main(declaration, ""))).toEqual([
      "ADR() requires a variable reference, not an expression",
    ]);
  });
});

describe.skipIf(!hasGpp)("TYPE defaults and alias access (g++)", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-defaults-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each(RUNS)("$title", ({ title, source, expected, lib }) => {
    const result = compile(source, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      libraries: lib === undefined ? [] : [library("LB", lib)],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const count = expected.split(" ").length;
    const output = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: title.replace(/\W+/g, "_").slice(0, 40),
      mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i].get();
}`,
    });
    expect(output.trim()).toBe(expected);
  });
});
