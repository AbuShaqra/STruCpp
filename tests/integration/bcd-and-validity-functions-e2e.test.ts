// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The BCD conversions (IEC 61131-3 Ed. 3, Table 22), IS_VALID and IS_VALID_BCD
 * (Table 39): every pair of types, limits, invalid digits, the places a call
 * may stand, a user FUNCTION of such a name and the arguments refused.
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

const BITS = ["BYTE", "WORD", "DWORD", "LWORD"];
const UINTS = ["USINT", "UINT", "UDINT", "ULINT"];
const DIALECTS = [undefined, "iec-3"];

/** The errors of a PROGRAM with `decls` and `body`. */
function errors(decls: string, body: string, options: object = {}): string[] {
  return compile(
    `TYPE ST : STRUCT a : WORD; END_STRUCT; COLOR : (red, green); END_TYPE
PROGRAM Main
VAR ${decls} END_VAR
${body}
END_PROGRAM`,
    options,
  ).errors.map((e) => e.message);
}

describe("BCD and validity functions — arguments", () => {
  const refused: [string, string, string][] = [
    ["s : ST; o : UINT;", "o := BCD_TO_UINT(s);", "got ST"],
    [
      "a : ARRAY[0..1] OF WORD; o : UINT;",
      "o := BCD_TO_UINT(a);",
      "got an ARRAY",
    ],
    ["e : COLOR; o : UINT;", "o := BCD_TO_UINT(e);", "got COLOR"],
    ["p : REF_TO WORD; o : BOOL;", "o := IS_VALID_BCD(p);", "a pointer"],
    ["b : BOOL; o : UINT;", "o := BCD_TO_UINT(b);", "got BOOL"],
    ["i : INT; o : UINT;", "o := BCD_TO_UINT(i);", "with INT_TO_WORD"],
    ["d : DWORD; o : UINT;", "o := WORD_BCD_TO_UINT(d);", "with DWORD_TO_WORD"],
    ["o : UINT;", "o := BYTE_BCD_TO_UINT(16#123);", "expects BYTE, got 291"],
    ["o : UINT;", "o := BCD_TO_UINT(-1);", "got INT"],
    ["i : INT; w : WORD;", "w := TO_BCD_WORD(i);", "with INT_TO_UINT"],
    ["i : DINT; w : WORD;", "w := UINT_TO_BCD_WORD(i);", "expects UINT"],
    ["r : REAL; b : BOOL;", "b := IS_VALID_BCD(r);", "got REAL"],
    ["i : INT; b : BOOL;", "b := IS_VALID(i);", "expects REAL or LREAL"],
    ["b : BOOL;", "b := IS_VALID_BCD();", "requires 1 argument"],
    ["w : WORD; b : BOOL;", "b := IS_VALID_BCD(w, w);", "requires 1 argument"],
    ["w : WORD; b : BOOL;", "b := IS_VALID_BCD(X := w);", "no parameter named"],
    ["w : WORD; i : INT;", "i := WORD_BCD_TO_INT(w);", "Undeclared function"],
  ];
  for (const [decls, body, message] of refused) {
    it(`refuses ${body}`, () => {
      for (const dialect of DIALECTS) {
        const found = errors(decls, body, { dialect });
        expect(found.join("\n")).toContain(message);
        expect(found).toHaveLength(1);
      }
    });
  }

  it("takes every pair of types, a narrower one too, in every mode", () => {
    const decls = [...BITS, ...UINTS].map((t) => `v${t} : ${t};`).join(" ");
    const body = BITS.flatMap((b, i) =>
      UINTS.flatMap((u, j) => [
        `v${u} := ${b}_BCD_TO_${u}(v${b}); v${b} := ${u}_TO_BCD_${b}(v${u});`,
        `v${u} := ${b}_BCD_TO_${u}(vBYTE); v${b} := ${u}_TO_BCD_${b}(vUSINT);`,
        `v${u} := BCD_TO_${u}(vLWORD); v${b} := TO_BCD_${b}(vULINT);`,
        `v${UINTS[j]} := BCD_TO_${u}(v${BITS[i]});`,
      ]),
    ).join("\n");
    for (const options of [{}, { strict: true }, { dialect: "iec-3" }]) {
      expect(errors(decls, body, options)).toEqual([]);
    }
  });
});

describe.skipIf(!hasGpp)("BCD and validity functions — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-bcd-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Run `source`'s PROGRAM Main once and give its ULINT array `r`. */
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
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    for (int i = 0; i < ${count}; ++i) std::cout << p.R[i].get() << "\\n";
}`,
    }).split("\n");
  };

  /** The values of expressions, each converted into a ULINT. */
  const values = (
    testName: string,
    decls: string,
    cases: readonly [string, bigint][],
    options: object = {},
  ): void => {
    const out = run(
      testName,
      cases.length,
      `PROGRAM Main
VAR r : ARRAY[0..${cases.length - 1}] OF ULINT; ${decls} END_VAR
${cases.map(([e], i) => `r[${i}] := ${e};`).join("\n")}
END_PROGRAM`,
      options,
    );
    expect(cases.map(([e], i) => `${e} = ${out[i]}`)).toEqual(
      cases.map(([e, v]) => `${e} = ${v}`),
    );
  };

  it("converts every pair of types", () => {
    const digits = [2, 4, 8, 16];
    const widths = [8n, 16n, 32n, 64n];
    const text = "9876543210987654";
    const cases: [string, bigint][] = [];
    BITS.forEach((bits, i) => {
      const held = text.slice(-digits[i]!);
      const literal = `${bits}#16#${held}`;
      UINTS.forEach((uint, j) => {
        const number = BigInt(held) & ((1n << widths[j]!) - 1n);
        cases.push([`${bits}_BCD_TO_${uint}(${literal})`, number]);
        cases.push([`BCD_TO_${uint}(${literal})`, number]);
        const max = (1n << widths[j]!) - 1n;
        const low = String(max).slice(-digits[i]!);
        const bcd = BigInt(`0x${low}`);
        cases.push([
          `LWORD_TO_ULINT(${uint}_TO_BCD_${bits}(${uint}#${max}))`,
          bcd,
        ]);
        cases.push([`LWORD_TO_ULINT(TO_BCD_${bits}(${uint}#${max}))`, bcd]);
      });
    });
    values("pairs", "", cases);
  });

  it("takes variables, aliases, subranges, operations and untyped constants", () => {
    const decls = `w : WORD := 16#1234; b : BYTE := 16#42; u : UINT := 65535;
bad : DWORD := 16#1000A000; hot : LWORD := 16#F000000000000000; ok : BOOL;`;
    values("operands", decls, [
      ["WORD_BCD_TO_UINT(w)", 1234n],
      ["WORD_BCD_TO_UINT(b)", 42n],
      ["BCD_TO_UINT(IN := w)", 1234n],
      ["BCD_TO_UINT(16#9999)", 9999n],
      ["BCD_TO_ULINT(16#9999999999999999)", 9999999999999999n],
      ["BCD_TO_UINT(w AND 16#00FF)", 34n],
      ["BCD_TO_UINT(SHR(w, 8))", 12n],
      ["LWORD_TO_ULINT(TO_BCD_LWORD(u + u))", 0x65534n],
      ["WORD_TO_ULINT(TO_BCD_WORD(1234))", 0x1234n],
      ["BCD_TO_UDINT(bad)", 0n],
      ["BCD_TO_ULINT(hot)", 0n],
      ["BOOL_TO_ULINT(IS_VALID_BCD(w))", 1n],
      ["BOOL_TO_ULINT(IS_VALID_BCD(bad))", 0n],
      ["BOOL_TO_ULINT(IS_VALID_BCD(hot))", 0n],
      ["BOOL_TO_ULINT(IS_VALID_BCD(16#1A))", 0n],
      ["BOOL_TO_ULINT(IS_VALID_BCD(BYTE#0))", 1n],
      ["BCD_TO_ULINT(TO_BCD_LWORD(ULINT#1234567890123456))", 1234567890123456n],
    ]);
  });

  it("tells NaN and infinity from a number", () => {
    const decls = `z : REAL; o : REAL := 1.0; big : REAL := 3.0E38; lz : LREAL; lo : LREAL := 1.0; m : LREAL := 1.0E308;`;
    values("valid", decls, [
      ["BOOL_TO_ULINT(IS_VALID(o))", 1n],
      ["BOOL_TO_ULINT(IS_VALID(1.5))", 1n],
      ["BOOL_TO_ULINT(IS_VALID(big))", 1n],
      ["BOOL_TO_ULINT(IS_VALID(m))", 1n],
      ["BOOL_TO_ULINT(IS_VALID(o / z))", 0n],
      ["BOOL_TO_ULINT(IS_VALID(-o / z))", 0n],
      ["BOOL_TO_ULINT(IS_VALID(z / z))", 0n],
      ["BOOL_TO_ULINT(IS_VALID(big * 10.0))", 0n],
      ["BOOL_TO_ULINT(IS_VALID(lo / lz))", 0n],
      ["BOOL_TO_ULINT(IS_VALID(lz / lz))", 0n],
      ["BOOL_TO_ULINT(IS_VALID(SQRT(-lo)))", 0n],
    ]);
  });

  it("runs in a FUNCTION, METHOD, block, initial value, global and IL", () => {
    const source = `TYPE SU : UINT (0..500); AW : WORD;
PT : STRUCT n : UINT := WORD_BCD_TO_UINT(16#0321); END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT G : UINT := BCD_TO_UINT(16#4321); END_VAR
VAR_GLOBAL TO_BCD_WORD : INT := 5; END_VAR
FUNCTION F : UINT VAR_INPUT w : AW; END_VAR F := BCD_TO_UINT(w); END_FUNCTION
FUNCTION FI : UINT VAR_INPUT w : WORD; END_VAR
LD w
WORD_BCD_TO_UINT
ST FI
END_FUNCTION
FUNCTION_BLOCK B
VAR_INPUT u : SU; END_VAR VAR_OUTPUT q : DWORD; v : BOOL; END_VAR
METHOD M : BOOL VAR_INPUT x : LREAL; END_VAR M := IS_VALID(x); END_METHOD
q := TO_BCD_DWORD(u); v := M(1.0);
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..8] OF ULINT; fb : B; p : PT; en1 : BOOL; k : UINT := WORD_BCD_TO_UINT(16#77); w : WORD := 16#12; o : UINT := 3; END_VAR
fb(u := 321);
r[0] := F(16#1234); r[1] := FI(16#4567); r[2] := fb.q; r[3] := BOOL_TO_ULINT(fb.v);
r[4] := p.n; r[5] := G; r[6] := k;
o := BCD_TO_UINT(EN := FALSE, IN := w, ENO => en1);
r[7] := o + BOOL_TO_UINT(en1);
r[8] := INT_TO_ULINT(TO_BCD_WORD);
END_PROGRAM`;
    expect(run("places", 9, source)).toEqual(
      [1234, 4567, 0x321, 1, 321, 4321, 77, 3, 5].map(String),
    );
  });

  it("leaves a METHOD, PROPERTY, variable or block of such a name alone", () => {
    const source = `FUNCTION_BLOCK B
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC IS_VALID : BOOL VAR_INPUT n : INT; END_VAR IS_VALID := n > 3; END_METHOD
IF IS_VALID(4) THEN o := 1; END_IF;
END_FUNCTION_BLOCK
FUNCTION_BLOCK P
PROPERTY PUBLIC IS_VALID_BCD : BOOL GET IS_VALID_BCD := TRUE; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK BCD_TO_USINT VAR_INPUT i : INT; END_VAR VAR_OUTPUT q : INT; END_VAR q := i; END_FUNCTION_BLOCK
FUNCTION F : BOOL VAR_INPUT IS_VALID : BOOL; END_VAR F := NOT IS_VALID; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..4] OF ULINT; b : B; p : P; c : BCD_TO_USINT; TO_BCD_WORD : UINT := 9; END_VAR
b(); r[0] := INT_TO_ULINT(b.o); r[1] := BOOL_TO_ULINT(b.IS_VALID(1));
r[2] := BOOL_TO_ULINT(p.IS_VALID_BCD); c(i := 6); r[3] := INT_TO_ULINT(c.q) + TO_BCD_WORD;
r[4] := BOOL_TO_ULINT(F(FALSE));
END_PROGRAM`;
    expect(run("names", 5, source)).toEqual(["1", "0", "1", "15", "1"]);
  });

  it("calls the user's FUNCTION of such a name, of the source or a library", () => {
    const own = `FUNCTION BCD_TO_UINT : UINT
VAR_INPUT a : INT; b : INT; END_VAR
BCD_TO_UINT := INT_TO_UINT(a + b);
END_FUNCTION
FUNCTION IS_VALID : BOOL
VAR_INPUT n : INT; END_VAR
IS_VALID := n = 7;
END_FUNCTION
`;
    const main = `PROGRAM Main
VAR r : ARRAY[0..1] OF ULINT; END_VAR
r[0] := BCD_TO_UINT(1, 2); r[1] := BOOL_TO_ULINT(IS_VALID(7));
END_PROGRAM`;
    expect(run("own", 2, own + main)).toEqual(["3", "1"]);
    const built = compileStlib([{ fileName: "la.st", source: own }], {
      name: "LA",
      version: "1.0.0",
      namespace: "la",
    });
    expect(built.errors).toEqual([]);
    const library = loadStlibArchive(
      JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
    );
    expect(run("own_lib", 2, main, { libraries: [library] })).toEqual([
      "3",
      "1",
    ]);
  });

  it("runs inside a library and in a test file", () => {
    const built = compileStlib(
      [
        {
          fileName: "lb.st",
          source: `FUNCTION FromBcd : UINT
VAR_INPUT w : WORD; END_VAR
IF IS_VALID_BCD(w) THEN FromBcd := WORD_BCD_TO_UINT(w); END_IF;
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
        "in_lib",
        2,
        `PROGRAM Main
VAR r : ARRAY[0..1] OF ULINT; END_VAR
r[0] := FromBcd(16#0815); r[1] := FromBcd(16#081A);
END_PROGRAM`,
        { libraries: [library] },
      ),
    ).toEqual(["815", "0"]);

    const tested = runE2ETestPipeline({
      sourceST: `PROGRAM Main VAR w : WORD; END_VAR w := 16#0042; END_PROGRAM`,
      testST: `TEST 'bcd'
VAR uut : Main; END_VAR
uut();
ASSERT_EQ(WORD_BCD_TO_UINT(uut.w), 42);
ASSERT_TRUE(IS_VALID_BCD(uut.w));
END_TEST`,
    });
    expect(tested.stdout).toContain("1 passed");
  });
});
