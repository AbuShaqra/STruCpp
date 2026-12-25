// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * TO_BIG_ENDIAN, TO_LITTLE_ENDIAN, FROM_BIG_ENDIAN and FROM_LITTLE_ENDIAN
 * (IEC 61131-3 Ed. 3, Table 37): every elementary type they take, ARRAYs and
 * STRUCTs of them, the places a call may stand and the arguments refused.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const FUNCTIONS = [
  "TO_BIG_ENDIAN",
  "TO_LITTLE_ENDIAN",
  "FROM_BIG_ENDIAN",
  "FROM_LITTLE_ENDIAN",
];

const TYPES = `TYPE
  S1 : STRUCT a : INT; b : INT; END_STRUCT;
  S2 : STRUCT a : INT; b : INT; END_STRUCT;
  SR : STRUCT x : S1; r : REAL; END_STRUCT;
  NEST : STRUCT n : SR; END_STRUCT;
  SA : STRUCT t : ARRAY[0..1] OF STRING; END_STRUCT;
  COLOR : (red, green);
  SE : STRUCT e : COLOR; END_STRUCT;
  SF : STRUCT f : BLK; END_STRUCT;
  AR : ARRAY[0..1] OF LREAL;
END_TYPE
INTERFACE I_A END_INTERFACE
FUNCTION_BLOCK BLK VAR n : INT; END_VAR END_FUNCTION_BLOCK
`;

/** The errors of a PROGRAM with `decls` and `body`. */
function errors(decls: string, body: string, options: object = {}): string[] {
  return compile(
    `${TYPES}PROGRAM Main
VAR ${decls} END_VAR
${body}
END_PROGRAM`,
    options,
  ).errors.map((e) => e.message);
}

describe("byte order functions — arguments", () => {
  const refused: [string, string, string][] = [
    ["r : REAL;", "r := F(r);", "got REAL"],
    ["r : LREAL;", "r := F(r + 1.0);", "got LREAL"],
    ["s : STRING;", "s := F(s);", "got STRING"],
    ["s : STRING;", "s := F('a');", "got STRING"],
    ["e : COLOR;", "e := F(e);", "the enumeration COLOR"],
    ["f : BLK;", "f := F(f);", "got BLK"],
    ["i : I_A;", "i := F(i);", "got I_A"],
    ["x : SR;", "x := F(x);", "SR, whose member 'r' is REAL"],
    ["x : NEST;", "x := F(x);", "whose member 'n' is SR, whose member 'r'"],
    ["x : SA;", "x := F(x);", "whose member 't' is an ARRAY of STRING"],
    ["x : SE;", "x := F(x);", "whose member 'e' is the enumeration COLOR"],
    ["x : SF;", "x := F(x);", "whose member 'f' is BLK"],
    ["x : AR;", "x := F(x);", "got an ARRAY of LREAL"],
    ["x : ARRAY[0..1] OF SR;", "x := F(x);", "an ARRAY of SR, whose member"],
    ["i : INT;", "i := F(5);", "untyped constant"],
    ["i : INT;", "i := F(-5);", "untyped constant"],
    ["w : WORD;", "w := F(16#FF + 1);", "untyped constant"],
    ["a : ARRAY[0..1] OF INT;", "a := F([1, 2]);", "array literal"],
    ["i : INT;", "i := F();", "requires 1 argument"],
    ["i : INT;", "i := F(i, i);", "requires 1 argument"],
    ["s : S1; t : S2;", "s := F(t);", "Cannot assign S2 to S1"],
    ["s : S1; i : INT;", "i := F(s);", "Cannot assign S1 to INT"],
    ["s : S1; i : INT;", "s := F(i);", "Cannot assign INT to S1"],
    [
      "a : ARRAY[0..1] OF INT; b : ARRAY[0..2] OF INT;",
      "a := F(b);",
      "the bounds differ",
    ],
    ["a : ARRAY[0..1] OF INT; i : INT;", "i := F(a);", "array to a single"],
    ["a : ARRAY[0..1] OF INT; i : INT;", "a := F(i);", "single value to an"],
  ];
  for (const [decls, body, message] of refused) {
    it(`refuses ${body} of ${decls}`, () => {
      for (const name of FUNCTIONS) {
        const call = body.replace("F(", `${name}(`);
        for (const options of [{}, { dialect: "iec-3" }]) {
          const found = errors(decls, call, options);
          expect(found.join("\n")).toContain(message);
          expect(found).toHaveLength(1);
        }
      }
    });
  }

  it("refuses an address, an ARRAY[*] and a pointer member", () => {
    expect(
      errors("i : INT; w : LWORD;", "w := TO_BIG_ENDIAN(ADR(i));"),
    ).toEqual([expect.stringContaining("got a pointer")]);
    const view = compile(`FUNCTION F : INT
VAR_IN_OUT a : ARRAY[*] OF INT; END_VAR
a := TO_BIG_ENDIAN(a);
END_FUNCTION`);
    expect(view.errors.map((e) => e.message).join("\n")).toContain(
      "got an ARRAY[*]",
    );
    const held = compile(`TYPE SP : STRUCT p : REF_TO INT; END_STRUCT; END_TYPE
PROGRAM Main VAR s : SP; END_VAR s := TO_BIG_ENDIAN(s); END_PROGRAM`);
    expect(held.errors.map((e) => e.message).join("\n")).toContain(
      "whose member 'p' is a pointer",
    );
  });

  it("checks the bounds of an ARRAY MOVE passes on too", () => {
    expect(
      errors(
        "a : ARRAY[0..1] OF INT; b : ARRAY[0..2] OF INT;",
        "b := MOVE(b); a := MOVE(b);",
      ),
    ).toEqual([expect.stringContaining("the bounds differ")]);
  });
});

describe.skipIf(!hasGpp)("byte order functions — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-order-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Run PROGRAM Main once and give the LWORD array `r` in hexadecimal. */
  const run = (
    testName: string,
    count: number,
    source: string,
    options: object = {},
  ): string[] => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      extraFlags: ["-Wall", "-Wextra", "-Werror"],
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    for (int i = 0; i < ${count}; ++i) std::cout << std::hex << p.R[i].get() << "\\n";
}`,
    }).split("\n");
  };

  it("reverses the bytes of every elementary type and back", () => {
    // type, value, the raw number of the swapped value read through a pointer
    const cases: [string, string, string, string][] = [
      ["BOOL", "TRUE", "BYTE", "1"],
      ["BYTE", "16#A1", "BYTE", "a1"],
      ["WORD", "16#A1B2", "WORD", "b2a1"],
      ["DWORD", "16#A1B2C3D4", "DWORD", "d4c3b2a1"],
      ["LWORD", "16#0102030405060708", "LWORD", "807060504030201"],
      ["SINT", "-2", "BYTE", "fe"],
      ["INT", "-2", "WORD", "feff"],
      ["DINT", "16#01020304", "DWORD", "4030201"],
      ["LINT", "-2", "LWORD", "feffffffffffffff"],
      ["USINT", "200", "BYTE", "c8"],
      ["UINT", "258", "WORD", "201"],
      ["UDINT", "1", "DWORD", "1000000"],
      ["ULINT", "1", "LWORD", "100000000000000"],
      ["CHAR", "'A'", "BYTE", "41"],
      ["WCHAR", '"A"', "WORD", "4100"],
      ["TIME", "T#258ms", "DWORD", "2010000"],
      ["LTIME", "LTIME#1ns", "LWORD", "100000000000000"],
      ["DATE", "D#1970-01-02", "DWORD", "80510100"],
      ["TOD", "TOD#00:00:01", "DWORD", "e8030000"],
      ["LTOD", "LTOD#00:00:00.000000001", "LWORD", "100000000000000"],
      ["DT", "DT#1970-01-01-00:00:01", "DWORD", "1000000"],
      ["LDATE", "LDATE#1970-01-02", "LWORD", ""],
      ["LDT", "LDT#1970-01-01-00:00:00.000000001", "LWORD", "100000000000000"],
    ];
    const decls = cases
      .map(
        ([t, v, raw], i) =>
          `v${i} : ${t} := ${v}; o${i} : ${t}; b${i} : ${t}; l${i} : ${t}; p${i} : POINTER TO ${raw};`,
      )
      .join("\n");
    const body = cases
      .map(
        ([, , , want], i) => `o${i} := TO_BIG_ENDIAN(v${i});
b${i} := FROM_BIG_ENDIAN(o${i});
l${i} := FROM_LITTLE_ENDIAN(TO_LITTLE_ENDIAN(v${i}));
p${i} := ADR(o${i});
${want === "" ? "" : `r[${2 * i}] := p${i}^;`}
r[${2 * i + 1}] := SEL(b${i} = v${i} AND l${i} = v${i}, LWORD#0, LWORD#1);`,
      )
      .join("\n");
    const out = run(
      "elementary",
      2 * cases.length,
      `PROGRAM Main
VAR r : ARRAY[0..${2 * cases.length - 1}] OF LWORD; ${decls} END_VAR
${body}
END_PROGRAM`,
    );
    expect(
      cases.map(([t], i) => `${t} ${out[2 * i]} ${out[2 * i + 1]}`),
    ).toEqual(
      cases.map(([t, , , want]) => `${t} ${want === "" ? "0" : want} 1`),
    );
  });

  it("reverses each value of ARRAYs and STRUCTs, nested, extended and aliased", () => {
    const source = `TYPE
  LVL : INT (-1000..1000);
  IN1 : STRUCT w : WORD; d : ARRAY[1..2] OF DWORD; END_STRUCT;
  OUT1 : STRUCT i : IN1; k : ARRAY[0..1] OF IN1; t : TIME; b : BYTE; f : BOOL; l : LVL; c : CHAR; END_STRUCT;
  ALIAS1 : OUT1;
  DER EXTENDS IN1 : STRUCT z : UINT; x1 : BIT; x2 : BIT; END_STRUCT;
  AI : ARRAY[0..2] OF INT;
END_TYPE
PROGRAM Main
VAR
  r : ARRAY[0..19] OF LWORD;
  o, q, back : ALIAS1; e, e2 : DER; a, a2 : AI;
  m, m2 : ARRAY[0..1, 0..1] OF WORD;
  h, h2 : ARRAY[0..1, 0..1, 0..1, 0..1] OF WORD;
  hs, hs2 : ARRAY[0..1, 0..1, 0..1, 0..1] OF IN1;
  g, g2 : ARRAY[0..1] OF ARRAY[0..1] OF IN1;
END_VAR
o.i.w := 16#0102; o.i.d[2] := 16#01020304; o.k[1].w := 16#0A0B; o.k[1].d[1] := 1;
o.t := T#1ms; o.b := 16#12; o.f := TRUE; o.l := 258; o.c := 'Z';
q := TO_BIG_ENDIAN(o);
r[0] := q.i.w; r[1] := q.i.d[2]; r[2] := q.k[1].w; r[3] := q.k[1].d[1];
r[4] := TIME_TO_DWORD(q.t); r[5] := q.b; r[6] := SEL(q.f, LWORD#0, LWORD#1);
r[7] := INT_TO_WORD(q.l);
back := FROM_BIG_ENDIAN(q);
r[8] := SEL(back.i.d[2] = o.i.d[2] AND back.l = o.l AND back.t = o.t AND back.c = 'Z' AND q.c = 'Z', LWORD#0, LWORD#1);
r[9] := o.i.w;
e.w := 1; e.z := 2; e.x2 := TRUE; e2 := TO_BIG_ENDIAN(e); r[10] := e2.w; r[11] := e2.z + SEL(e2.x2 AND NOT e2.x1, UINT#0, UINT#1);
a[2] := 1; a2 := TO_BIG_ENDIAN(a); r[12] := INT_TO_WORD(a2[2]);
m[1, 0] := 1; m2 := TO_BIG_ENDIAN(m); r[13] := m2[1, 0];
h[1, 0, 1, 1] := 1; h2 := TO_BIG_ENDIAN(h); r[14] := h2[1, 0, 1, 1];
hs[1, 0, 1, 1].w := 1; hs2 := TO_BIG_ENDIAN(hs); r[15] := hs2[1, 0, 1, 1].w;
g[1][0].d[1] := 1; g2 := TO_BIG_ENDIAN(g); r[16] := g2[1][0].d[1];
q := TO_LITTLE_ENDIAN(o); r[17] := q.i.w;
q := FROM_LITTLE_ENDIAN(o); r[18] := q.i.w;
q.i := TO_BIG_ENDIAN(MOVE(o.k[1])); r[19] := q.i.w;
END_PROGRAM`;
    expect(
      run("composite", 20, source, {
        features: ["+struct_extends", "+bit_type"],
      }),
    ).toEqual(
      "201 4030201 b0a 1000000 1000000 12 1 201 1 102 100 201 100 100 100 100 1000000 102 102 b0a".split(
        " ",
      ),
    );
  });

  it("runs in a FUNCTION, METHOD, initial value, IL, reference, EN and global", () => {
    const source = `TYPE S : STRUCT w : WORD; END_STRUCT; A : ARRAY[0..1] OF WORD; END_TYPE
VAR_GLOBAL gs : S := (w := 16#0102); END_VAR
FUNCTION F : S VAR_INPUT s : S; END_VAR F := TO_BIG_ENDIAN(s); END_FUNCTION
FUNCTION FA : A VAR_INPUT a : A; END_VAR FA := TO_BIG_ENDIAN(IN := a); END_FUNCTION
FUNCTION FI : WORD VAR_INPUT w : WORD; END_VAR
LD w
TO_BIG_ENDIAN
ST FI
END_FUNCTION
FUNCTION_BLOCK B
VAR_OUTPUT s : S; END_VAR
METHOD M : S VAR_INPUT x : S; END_VAR s := TO_BIG_ENDIAN(x); M := FROM_BIG_ENDIAN(THIS.s); END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  r : ARRAY[0..11] OF LWORD; s, t : S; a, a2 : A; fb : B; rs : REFERENCE TO S; ps : POINTER TO S; sel1 : BOOL := TRUE; eno1 : BOOL := TRUE;
  w : WORD := TO_BIG_ENDIAN(WORD#16#0304); u : UINT := 16#00FF;
END_VAR
VAR_EXTERNAL gs : S; END_VAR
s.w := 16#0102; a[1] := 16#0102;
t := F(s); r[0] := t.w; a2 := FA(a); r[1] := a2[1]; r[2] := FI(16#0102);
t := fb.M(s); r[3] := t.w; r[4] := fb.s.w;
rs REF= s; ps := ADR(s);
t := TO_BIG_ENDIAN(rs); r[5] := t.w; t := TO_BIG_ENDIAN(ps^); r[6] := t.w;
t := TO_BIG_ENDIAN(gs); r[7] := t.w;
r[8] := w;
t := s; t := TO_BIG_ENDIAN(EN := FALSE, IN := gs, ENO => eno1); r[9] := t.w + SEL(eno1, 0, 1);
t := TO_BIG_ENDIAN(SEL(sel1, t, s)); r[10] := t.w;
r[11] := TO_BIG_ENDIAN(u + 1);
END_PROGRAM`;
    expect(run("places", 12, source)).toEqual(
      "201 201 201 102 201 201 201 201 403 102 201 1".split(" "),
    );
  });

  it("swaps a library's STRUCT, inside the library too, and yields to a user FUNCTION", () => {
    const built = compileStlib(
      [
        {
          fileName: "lb.st",
          source: `TYPE HEAD : STRUCT id : WORD; END_STRUCT;
FRAME : STRUCT h : HEAD; len : ARRAY[0..1] OF DWORD; END_STRUCT; END_TYPE
FUNCTION Pack : FRAME
VAR_INPUT f : FRAME; END_VAR
Pack := TO_BIG_ENDIAN(f);
END_FUNCTION`,
        },
      ],
      { name: "LB", version: "1.0.0", namespace: "lb" },
    );
    expect(built.errors).toEqual([]);
    const library = loadStlibArchive(
      JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
    );
    expect(
      run(
        "library",
        4,
        `PROGRAM Main
VAR r : ARRAY[0..3] OF LWORD; f, g : FRAME; END_VAR
f.h.id := 1; f.len[1] := 2;
g := Pack(f); r[0] := g.h.id; r[1] := g.len[1];
g := TO_BIG_ENDIAN(f); r[2] := g.h.id; r[3] := g.len[1];
END_PROGRAM`,
        { libraries: [library] },
      ),
    ).toEqual(["100", "2000000", "100", "2000000"]);
    expect(
      run(
        "own",
        1,
        `FUNCTION TO_BIG_ENDIAN : WORD
VAR_INPUT a : INT; b : INT; END_VAR
TO_BIG_ENDIAN := INT_TO_WORD(a + b);
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF LWORD; END_VAR
r[0] := TO_BIG_ENDIAN(1, 2);
END_PROGRAM`,
      ),
    ).toEqual(["3"]);
  });

  it("runs in a test file", () => {
    const tested = runE2ETestPipeline({
      sourceST: `TYPE S : STRUCT w : WORD; END_STRUCT; END_TYPE
PROGRAM Main VAR w : WORD; s : S; END_VAR w := 16#0102; s.w := w; END_PROGRAM`,
      testST: `TEST 'order'
VAR uut : Main; t : S; END_VAR
uut();
ASSERT_EQ(TO_BIG_ENDIAN(uut.w), 16#0201);
t := TO_BIG_ENDIAN(uut.s);
ASSERT_EQ(t.w, 16#0201);
END_TEST`,
    });
    expect(tested.stdout).toContain("1 passed");
  });
});
