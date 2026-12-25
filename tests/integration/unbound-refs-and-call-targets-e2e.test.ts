// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of REF of an unbound REFERENCE TO, wrapping constants in calls, constant
 * functions as ARRAY bounds, overridden defaults, and properties and members
 * of call results as targets.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};
const IEC3 = { dialect: "iec-3" };
type Options = Record<string, unknown>;

const messages = (source: string, options: Options = {}): string[] =>
  compile(source, options).errors.map((e) => e.message);
const warnings = (source: string, options: Options = {}): string[] => {
  const result = compile(source, options);
  expect(result.errors).toEqual([]);
  return result.warnings.map((w) => w.message);
};

let tempDir = "";
let pchPath = "";
let runs = 0;
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-unbound-refs-"));
  pchPath = createPCH(tempDir);
}, 120_000);
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The elements of `R : ARRAY[0..n] OF DINT` of PROGRAM Main after one cycle. */
function values(source: string, options: Options = {}): number[] {
  const result = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
  });
  expect(result.errors).toEqual([]);
  const count = Number(/\bR : ARRAY\[0\.\.(\d+)\]/.exec(source)![1]) + 1;
  const out = compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `t${runs++}`,
    mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run();
for (int i = 0; i < ${count}; ++i) std::cout << static_cast<long long>(p.R[i].get()) << " "; }`,
    extraFlags: ["-O0"],
  });
  return out.trim().split(" ").map(Number);
}

describe.skipIf(!hasGpp)("REF of an unbound REFERENCE TO", () => {
  it("is NULL for every target type, member and element", () => {
    expect(
      values(`TYPE AI : INT; SR : INT(0..9); ST : STRUCT f : REFERENCE TO INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FBX VAR PUBLIC n : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR R : ARRAY[0..6] OF DINT; rr : REFERENCE TO INT; q : REF_TO INT; ra : REFERENCE TO AI; qa : REF_TO AI;
rs : REFERENCE TO SR; qs : REF_TO SR; s : ST; rf : REFERENCE TO FBX; qf : REF_TO FBX;
rst : REFERENCE TO STRING; qst : REF_TO STRING; e : ARRAY[0..1] OF REFERENCE TO INT; END_VAR
q := REF(rr); R[0] := SEL(q = NULL, 0, 1);
qa := REF(ra); R[1] := SEL(qa = NULL, 0, 1);
qs := REF(rs); R[2] := SEL(qs = NULL, 0, 1);
q := REF(s.f); R[3] := SEL(q = NULL, 0, 1);
qf := REF(rf); R[4] := SEL(qf = NULL, 0, 1);
qst := REF(rst); R[5] := SEL(qst = NULL, 0, 1);
q := REF(e[1]); R[6] := SEL(q = NULL, 0, 1);
END_PROGRAM`),
    ).toEqual([1, 1, 1, 1, 1, 1, 1]);
  }, 60_000);

  it("is NULL in an argument, a result and REF=, and the target once bound", () => {
    expect(
      values(`FUNCTION F : INT VAR_INPUT q : REF_TO INT; END_VAR IF q = NULL THEN F := 3; END_IF; END_FUNCTION
FUNCTION_BLOCK B VAR PUBLIC rr : REFERENCE TO INT; END_VAR
METHOD PUBLIC M : REF_TO INT M := REF(rr); END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR R : ARRAY[0..3] OF DINT; rr : REFERENCE TO INT; b : B; q : REF_TO INT; i : INT := 8; END_VAR
R[0] := F(REF(rr)); R[1] := SEL(b.M() = NULL, 0, 1);
q := REF(i); q REF= rr; R[2] := SEL(q = NULL, 0, 1);
rr REF= i; q := REF(rr); R[3] := q^;
END_PROGRAM`),
    ).toEqual([3, 1, 1, 8]);
  }, 60_000);

  it("is NULL in an initial value", () => {
    const source = `FUNCTION_BLOCK FB_R VAR_OUTPUT r : REFERENCE TO INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_S VAR_INPUT rr : REFERENCE TO INT; END_VAR VAR PUBLIC q : REF_TO INT := REF(rr); END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL gfb : FB_R; gq : REF_TO INT := REF(gfb.r); gr : REFERENCE TO INT; g2 : REF_TO INT := REF(gr); END_VAR
PROGRAM Main
VAR_EXTERNAL gq : REF_TO INT; g2 : REF_TO INT; END_VAR
VAR R : ARRAY[0..4] OF DINT; b : FB_S; l : FB_R; lq : REF_TO INT := REF(l.r); i : INT := 6;
ri : REFERENCE TO INT := REF(i); q3 : REF_TO INT := REF(ri); END_VAR
R[0] := SEL(gq = NULL, 0, 1); R[1] := SEL(b.q = NULL, 0, 1); R[2] := SEL(lq = NULL, 0, 1);
R[3] := q3^; R[4] := SEL(g2 = NULL, 0, 1);
END_PROGRAM`;
    expect(warnings(source)).toEqual([]);
    expect(values(source)).toEqual([1, 1, 1, 6, 1]);
  }, 60_000);
});

describe("an untyped constant past its target in MAX, MIN and LIMIT", () => {
  const wraps = (value: string, type = "DINT"): string =>
    `The constant expression is ${value}, outside ${type} (${type === "INT" ? "-32768..32767" : "-2147483648..2147483647"}): it wraps`;
  const program = (body: string): string => `TYPE AL : DINT; END_TYPE
FUNCTION F : DINT VAR_INPUT a : DINT; END_VAR F := a; END_FUNCTION
PROGRAM Main VAR x : DINT; i : INT; al : AL; l : LINT; b : BOOL; END_VAR ${body} END_PROGRAM`;

  it.each([
    ["x := MAX(x, 10000000000);", wraps("10000000000")],
    ["x := MAX(IN1 := x, IN2 := 100000 * 100000);", wraps("10000000000")],
    ["x := MIN(x, -10000000000);", wraps("-10000000000")],
    ["x := LIMIT(0, 10000000000, x);", wraps("10000000000")],
    ["x := LIMIT(10000000000, x, 20000000000);", wraps("10000000000")],
    ["x := SEL(b, x, MAX(x, MIN(x, -10000000000)));", wraps("-10000000000")],
    ["al := MAX(al, 10000000000);", wraps("10000000000")],
    ["i := MAX(i, 40000);", wraps("40000", "INT")],
    ["x := F(MAX(x, 10000000000));", wraps("10000000000")],
  ])("warns: %s", (body, message) => {
    for (const options of [{}, IEC3, TWINCAT]) {
      expect(warnings(program(body), options)).toEqual([message]);
    }
  });

  it.each([
    "x := MIN(x, 10000000000);",
    "x := MAX(x, -10000000000);",
    "x := LIMIT(-10000000000, x, 10000000000);",
    "l := MAX(l, 10000000000);",
  ])("stays silent where the constant is never stored: %s", (body) => {
    expect(warnings(program(body))).toEqual([]);
  });
});

describe("a power in a constant expression", () => {
  it.skipIf(!hasGpp)(
    "is folded in ARRAY bounds, constants and enumeration values",
    () => {
      const source = `TYPE ST : STRUCT f : ARRAY[1..2**2] OF INT; END_STRUCT; E : (A := 2**2, B := EXPT(2,3), C); END_TYPE
VAR_GLOBAL CONSTANT GN : INT := 2 ** 3; END_VAR
FUNCTION_BLOCK FB VAR PUBLIC m : ARRAY[0..EXPT(IN1 := 2, IN2 := 2) - 1] OF INT; END_VAR
METHOD PUBLIC M1 : INT VAR z : ARRAY[0..GN ** 2] OF INT; END_VAR z[64] := 7; M1 := z[64]; END_METHOD END_FUNCTION_BLOCK
FUNCTION F : INT VAR_INPUT i : INT; END_VAR VAR l : ARRAY[0..2**2, -(2**1)..0] OF INT; END_VAR l[4, -2] := i; F := l[4, -2]; END_FUNCTION
PROGRAM Main
VAR CONSTANT N : INT := EXPT(2, 2); END_VAR
VAR R : ARRAY[0..5] OF DINT; f1 : FB; s : ST; x : ARRAY[0..N] OF INT; END_VAR
R[0] := A + B + C; s.f[4] := 3; R[1] := s.f[4]; R[2] := F(8); R[3] := f1.M1();
R[4] := UPPER_BOUND(f1.m, 1); R[5] := UPPER_BOUND(x, 1);
END_PROGRAM`;
      expect(values(source)).toEqual([21, 3, 8, 7, 3, 4]);
    },
    60_000,
  );

  it("is refused where it has no integer constant value", () => {
    const bound = (b: string): string[] =>
      messages(
        `PROGRAM Main VAR n : INT; a : ARRAY[0..${b}] OF INT; END_VAR END_PROGRAM`,
      );
    const not = (what: string): string[] => [
      `The bounds of an ARRAY must be integer constants: '${what}' is not a constant`,
    ];
    expect(bound("2**n")).toEqual(not("n"));
    expect(bound("EXPT(2, n)")).toEqual(not("n"));
    expect(bound("2**300")).toEqual(not("**"));
    expect(bound("0**-1")).toEqual(not("**"));
    expect(
      messages(`FUNCTION EXPT : INT VAR_INPUT a, b : INT; END_VAR EXPT := 1; END_FUNCTION
PROGRAM Main VAR a : ARRAY[0..EXPT(2, 2)] OF INT; END_VAR END_PROGRAM`),
    ).toEqual(not("EXPT(...)"));
  });
});

describe("an untyped constant expression as a FOR bound", () => {
  const loop = (type: string, bounds: string): string =>
    `PROGRAM Main VAR u : ${type}; i : INT; END_VAR FOR u := ${bounds} DO EXIT; END_FOR; END_PROGRAM`;
  it.each([
    ["ULINT", "0 TO 9223372036854775807 + 1"],
    ["ULINT", "1 + 1 TO (3 + 1) BY 1 + 1"],
    ["ULINT", "0 TO MAX(3, 4)"],
    ["ULINT", "0 TO 2**63"],
    ["UDINT", "0 TO 4294967294 + 1"],
  ])("fits its control variable without a warning: %s %s", (type, bounds) => {
    for (const options of [{}, IEC3, TWINCAT]) {
      expect(warnings(loop(type, bounds), options)).toEqual([]);
    }
  });

  it("warns outside the type, and for a signed variable", () => {
    const message = (type: string): string =>
      `FOR end value type INT is not compatible with control variable type ${type}`;
    expect(warnings(loop("UDINT", "0 TO 4294967295 + 1"))).toContain(
      message("UDINT"),
    );
    expect(warnings(loop("ULINT", "0 TO 3 - 4"))).toContain(message("ULINT"));
    expect(warnings(loop("ULINT", "0 TO i"))).toContain(message("ULINT"));
  });
});

describe("a call of the own body through THIS", () => {
  const RUN = `FUNCTION_BLOCK A VAR_INPUT a : INT; END_VAR VAR_OUTPUT q : INT; END_VAR VAR n : INT; END_VAR
METHOD PUBLIC M : INT THIS^(a := 3, q => M); END_METHOD
METHOD PUBLIC K : INT THIS^(a := 4); K := q; END_METHOD
METHOD PUBLIC E THIS^(); END_METHOD
n := n + 1; q := n * 10 + a;
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A SUPER^(); q := q + 1000; END_FUNCTION_BLOCK
PROGRAM Main VAR x : A; b : B; R : ARRAY[0..3] OF DINT; END_VAR
R[0] := x.M(); R[1] := x.K(); x.E(); R[2] := x.q; R[3] := b.M();
END_PROGRAM`;
  it.skipIf(!hasGpp)(
    "runs the body of the instance, a derived block's too",
    () => {
      for (const options of [{}, TWINCAT]) {
        expect(values(RUN, options)).toEqual([13, 24, 34, 1013]);
      }
      const standard = RUN.replace(/THIS\^/g, "THIS").replace(
        "SUPER^",
        "SUPER",
      );
      expect(values(standard, IEC3)).toEqual([13, 24, 34, 1013]);
    },
  );
  it("needs bare_self_caret for the caret", () => {
    expect(messages(RUN.replace("SUPER^();", ""), IEC3)).toEqual([
      "THIS^ needs the feature bare_self_caret",
      "THIS^ needs the feature bare_self_caret",
      "THIS^ needs the feature bare_self_caret",
    ]);
  });
  const OUTSIDE = "THIS exists only in a FUNCTION_BLOCK, which has instances";
  it.each([
    ["PROGRAM Main THIS^(); END_PROGRAM", OUTSIDE],
    ["PROGRAM Main IF TRUE THEN THIS^(i := 3); END_IF; END_PROGRAM", OUTSIDE],
    ["PROGRAM Main THIS(); END_PROGRAM", OUTSIDE],
    ["FUNCTION F : INT THIS^(); F := 1; END_FUNCTION", OUTSIDE],
    [
      "FUNCTION_BLOCK B VAR_INPUT i : INT; END_VAR METHOD PUBLIC M THIS(i := 'a'); END_METHOD END_FUNCTION_BLOCK",
      "Cannot assign STRING to INT",
    ],
  ])("is refused with one message: %s", (source, message) => {
    for (const options of [{}, IEC3, TWINCAT]) {
      expect(messages(source, options)).toContain(message);
      expect(
        messages(source, options).filter((m) => /Expected|Unexpected/.test(m)),
      ).toEqual([]);
    }
  });
});

describe("a chained assignment through THIS, SUPER and call results", () => {
  const BLOCKS = `FUNCTION_BLOCK A VAR PUBLIC s : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A VAR PUBLIC a, x, n : INT; ar : ARRAY[0..2] OF INT; END_VAR
PROPERTY PUBLIC P : INT GET P := a * 10; END_GET SET a := P; END_SET END_PROPERTY
METHOD PUBLIC Me : REFERENCE TO B n := n + 1; Me REF= THIS^; END_METHOD
METHOD PUBLIC Ix : INT n := n + 10; Ix := 1; END_METHOD
METHOD PUBLIC Ra : REFERENCE TO INT n := n + 100; Ra REF= a; END_METHOD
METHOD PUBLIC Pt : POINTER TO B n := n + 1000; Pt := THIS; END_METHOD
METHOD PUBLIC T1 x := THIS^.a := 4; END_METHOD
METHOD PUBLIC T2 THIS^.x := SUPER^.s := THIS^.a := x + 1; END_METHOD
METHOD PUBLIC T3 SUPER^.s := x := 9; END_METHOD
METHOD PUBLIC T4 THIS.P := x := 3; END_METHOD
END_FUNCTION_BLOCK
`;
  const main = (body: string): string =>
    `${BLOCKS}PROGRAM Main VAR R : ARRAY[0..5] OF DINT; b : B; x, y : INT; END_VAR
${body} END_PROGRAM`;

  it.skipIf(!hasGpp)(
    "stores the value in every target",
    () => {
      expect(
        values(
          main(`b.T1(); R[0] := b.a * 10 + b.x; b.T2(); R[1] := b.a * 100 + b.x * 10 + b.s;
b.T3(); R[2] := b.s * 10 + b.x; b.T4(); R[3] := b.a * 10 + b.x;`),
          TWINCAT,
        ),
      ).toEqual([44, 555, 99, 33, 0, 0]);
    },
    60_000,
  );

  it.skipIf(!hasGpp)(
    "runs each call once",
    () => {
      expect(
        values(
          main(`x := b.Me().a := 4; R[0] := x * 1000 + b.a * 100 + b.n; b.n := 0;
b.Me().P := x := 5; R[1] := x * 1000 + b.a * 100 + b.n; b.n := 0;
x := b.Me().ar[b.Ix()] := y := 7; R[2] := x * 100 + b.ar[1] * 10 + y; R[3] := b.n; b.n := 0;
x := b.Ra() := 8; R[4] := x * 1000 + b.n + b.a; b.n := 0;
x := b.Pt()^.a := y := 6; R[5] := x * 100 + b.a * 10 + y + b.n;`),
          TWINCAT,
        ),
      ).toEqual([4401, 5501, 777, 11, 8108, 1666]);
    },
    60_000,
  );

  it("is refused for a PROPERTY past the first target", () => {
    const later =
      "PROPERTY 'P' can only be the first target of a chained assignment; write an assignment of its own for it";
    for (const body of ["x := b.Me().P := 4;", "x := b.Pt()^.P := y := 4;"]) {
      expect(messages(main(body), TWINCAT)).toEqual([later]);
    }
    expect(
      messages(
        BLOCKS.replace("x := THIS^.a := 4;", "x := THIS^.P := 4;"),
        TWINCAT,
      ),
    ).toEqual([later]);
  });

  it("needs the feature chained_assignments", () => {
    const block = (body: string): string =>
      `FUNCTION_BLOCK B VAR a, x : INT; END_VAR METHOD PUBLIC M ${body} END_METHOD END_FUNCTION_BLOCK`;
    for (const body of ["x := THIS.a := 4;", "THIS.a := x := 4;"]) {
      expect(messages(block(body))).toEqual([]);
      expect(messages(block(body), IEC3)).toEqual([
        "Chained assignment needs the feature chained_assignments; write one assignment for each target",
      ]);
    }
  });
});

describe.skipIf(!hasGpp)("THIS as the value of a pointer PROPERTY", () => {
  it("is the instance's address in a GET, through a SET and an alias", () => {
    expect(
      values(
        `TYPE PB : POINTER TO B; END_TYPE
FUNCTION_BLOCK B VAR PUBLIC k : INT := 7; q : POINTER TO B; END_VAR
PROPERTY PUBLIC PP : POINTER TO B GET PP := THIS; END_GET SET q := PP; END_SET END_PROPERTY
PROPERTY PUBLIC PA : PB GET PA := THIS; END_GET END_PROPERTY
PROPERTY PUBLIC PV : PVOID GET PV := THIS; END_GET END_PROPERTY
METHOD PUBLIC W PP := THIS; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
PROPERTY PUBLIC PC : POINTER TO B GET PC := THIS; END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR R : ARRAY[0..4] OF DINT; b1 : B; c1 : C; p : POINTER TO B; END_VAR
p := b1.PP; R[0] := p^.k; p := b1.PA; R[1] := p^.k; b1.W(); R[2] := b1.q^.k;
p := c1.PC; R[3] := p^.k; R[4] := SEL(b1.PV = ADR(b1), 0, 1);
END_PROGRAM`,
        TWINCAT,
      ),
    ).toEqual([7, 7, 7, 7, 1]);
  }, 60_000);

  it("is so without the TwinCAT features", () => {
    expect(
      values(`FUNCTION_BLOCK B VAR PUBLIC k : INT := 7; END_VAR
PROPERTY PUBLIC PP : POINTER TO B GET PP := THIS; END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR R : ARRAY[0..0] OF DINT; b1 : B; p : POINTER TO B; END_VAR
p := b1.PP; R[0] := p^.k; END_PROGRAM`),
    ).toEqual([7]);
  }, 60_000);
});

describe("an output into a PROPERTY of a call result", () => {
  const BLOCK = `INTERFACE I PROPERTY PUBLIC PD : INT GET END_GET SET END_SET END_PROPERTY END_INTERFACE
TYPE S1 : STRUCT x : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK B IMPLEMENTS I VAR PUBLIC a, n : INT; s : S1; bo : BOOL; END_VAR
PROPERTY PUBLIC PD : INT GET PD := a * 10; END_GET SET a := PD; END_SET END_PROPERTY
PROPERTY PUBLIC PS : S1 GET PS := s; END_GET SET s := PS; END_SET END_PROPERTY
PROPERTY PUBLIC RO : INT GET RO := a; END_GET END_PROPERTY
METHOD PUBLIC Me : REFERENCE TO B n := n + 1; Me REF= THIS^; END_METHOD
METHOD PUBLIC Pt : POINTER TO B n := n + 1; Pt := THIS; END_METHOD
METHOD PUBLIC It : I n := n + 1; It := THIS^; END_METHOD
METHOD PUBLIC M : INT VAR_OUTPUT o : INT; END_VAR o := 33; M := 2; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK G VAR_OUTPUT o : INT; END_VAR o := 9; END_FUNCTION_BLOCK
`;
  const F = `FUNCTION F : INT VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; s : S1; END_VAR o := i + 4; F := i; s.x := 12; END_FUNCTION
`;
  const main = (body: string): string => `PROGRAM Main
VAR R : ARRAY[0..6] OF DINT; b1 : B; g1 : G; r1 : INT; END_VAR
${body} END_PROGRAM`;

  it.skipIf(!hasGpp)(
    "runs its SET once with the output's value",
    () => {
      expect(
        values(
          BLOCK +
            F +
            main(`r1 := F(i := 2, o => b1.Me().PD); R[0] := b1.a * 10 + b1.n;
F(i := 3, o => b1.Me().PD); R[1] := b1.a * 10 + b1.n;
r1 := b1.M(o => b1.Me().PD); R[2] := b1.a * 10 + b1.n;
r1 := F(i := 5, o => b1.Pt()^.PD, s => b1.Me().PS); R[3] := b1.a * 100 + b1.s.x;
IF F(i := 6, o => b1.It().PD) = 6 THEN R[4] := b1.a * 10 + b1.n; END_IF;
g1(o => b1.Me().PD); R[5] := b1.a * 10 + b1.n;
F(EN := FALSE, i := 1, o => b1.Me().PD); R[6] := b1.a;`),
          TWINCAT,
        ),
      ).toEqual([61, 72, 333, 912, 106, 97, 9]);
    },
    60_000,
  );

  it.skipIf(!hasGpp)(
    "does so for a library's FUNCTION",
    () => {
      const lib = compileStlib(
        [
          {
            source:
              "FUNCTION LF : INT VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := i + 4; LF := i; END_FUNCTION",
            fileName: "lf.st",
          },
        ],
        { name: "outlib", version: "1.0.0", namespace: "outlib" },
      );
      expect(lib.errors).toEqual([]);
      expect(
        values(
          BLOCK +
            main(
              "r1 := LF(i := 2, o => b1.Me().PD); R[0] := b1.a; R[1] := r1;",
            ),
          { ...TWINCAT, libraries: [lib.archive] },
        ),
      ).toEqual([6, 2, 0, 0, 0, 0, 0]);
    },
    60_000,
  );

  it("is refused without a SET", () => {
    expect(
      messages(BLOCK + F + main("r1 := F(i := 2, o => b1.Me().RO);"), TWINCAT),
    ).toEqual(["Property 'RO' of 'B' has no SET accessor"]);
  });
});
