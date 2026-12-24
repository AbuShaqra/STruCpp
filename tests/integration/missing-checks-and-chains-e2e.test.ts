// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Checks of indices, lists, DREF operands, in/outs that are only read,
 * instances that end with a call and FB_init reads through a METHOD; the
 * debug entries of a PROGRAM held as a member; the time of long chains.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import {
  compileAndRunStandalone,
  compileWithGpp,
  createPCH,
  hasGpp,
} from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const SETS = {
  default: {},
  twincat3: {
    dialectFiles: [
      fileURLToPath(new URL("../../dialects/twincat3.json", import.meta.url)),
    ],
    dialectIO: nodeDialectIO,
  },
  strict: { strict: true },
} satisfies Record<string, Options>;
type SetName = keyof typeof SETS;
const VENDOR: SetName[] = ["default", "twincat3"];

const build = (source: string, set: SetName = "default") =>
  compile(source, { headerFileName: "generated.hpp", ...SETS[set] });
const errorsOf = (...args: Parameters<typeof build>): string[] =>
  build(...args).errors.map((e) => e.message);
const warningsOf = (...args: Parameters<typeof build>): string[] => {
  const r = build(...args);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return r.warnings.map((w) => w.message);
};
const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-missing-checks-"));
  if (hasGpp) pchPath = createPCH(tempDir);
});
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

/** The members `results` of Main after one run. */
const run = (results: string[], ...args: Parameters<typeof build>): string => {
  const r = build(...args);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `t${count++}`,
    mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${results.map((n) => `+p.${n}.get()`).join(' << " " << ')};
}
`,
  });
};

describe("a long chain of constants", () => {
  const terms = (n: number, term: string, op: string): string =>
    Array<string>(n).fill(term).join(op);

  // Evaluating the left side anew at each operator takes about a minute here
  it("compiles in a time that grows with its length", () => {
    const sum = terms(8000, "1", " + ");
    const start = performance.now();
    for (const source of [
      main(`n : INT := ${sum};`, ""),
      main("d : DINT;", `d := TO_DINT(${sum});`),
      `${main("", "")}VAR_GLOBAL CONSTANT K : INT := ${sum}; END_VAR\n`,
    ]) {
      expect(errorsOf(source)).toEqual([]);
    }
    expect(performance.now() - start).toBeLessThan(25_000);
  }, 120_000);

  it("still refuses a BOOL in it, and takes 0 and 1 beside one", () => {
    expect(warningsOf(main("b : BOOL; i : INT;", "i := 1 + 1 + b;"))).toEqual([
      expect.stringContaining("'+' takes numbers, and a BOOL is none"),
    ]);
    expect(warningsOf(main("b : BOOL;", "b := b = (0 + 1);"))).toEqual([]);
    expect(warningsOf(main("b : BOOL;", "b := b = (1 + 1);"))).toEqual([
      expect.stringContaining("a BOOL is no INT"),
    ]);
  });
});

describe("an index on a value that is no ARRAY", () => {
  const FB = `FUNCTION_BLOCK FB
VAR v : INT; a : A2; END_VAR
PROPERTY PUBLIC PP : INT GET PP := v; END_GET END_PROPERTY
PROPERTY PUBLIC PA : A2 GET PA := a; END_GET END_PROPERTY
METHOD PUBLIC M : INT M := @; END_METHOD
END_FUNCTION_BLOCK
TYPE A2 : ARRAY[0..1] OF INT := [3, 4]; END_TYPE
`;
  const message = (name: string): string =>
    `Cannot index '${name}': a value of type 'INT' is not an ARRAY`;

  it.each(VENDOR)("is refused for a variable and a PROPERTY (%s)", (set) => {
    expect(errorsOf(main("i : INT;", "i[1] := 3;"), set)).toEqual([
      message("i"),
    ]);
    expect(
      errorsOf(
        FB.replace("@", "1") + main("f : FB; n : INT;", "n := f.PP[0];"),
        set,
      ),
    ).toEqual([message("f.PP")]);
    expect(
      errorsOf(FB.replace("@", "PP[0]") + main("f : FB;", "f.M();"), set),
    ).toEqual([message("PP")]);
  });

  it.skipIf(!hasGpp)("is taken for a PROPERTY of an ARRAY type", () => {
    const source =
      FB.replace("@", "PA[0]") +
      main("f : FB; n : INT; m : INT;", "n := f.PA[1]; m := f.M();");
    expect(run(["N", "M"], source)).toBe("4 3");
  });
});

describe("a list with more values than the ARRAY holds", () => {
  it.each(VENDOR)("is refused in an assignment (%s)", (set) => {
    expect(
      errorsOf(main("a : ARRAY[0..1] OF INT;", "a := [1, 2, 3];"), set),
    ).toEqual([
      "Initializer for 'a' has 3 values but the array holds 2. The extra values would be discarded.",
    ]);
  });
});

describe("a VAR_IN_OUT for a VAR_IN_OUT CONSTANT", () => {
  const block = (own: string): string => `INTERFACE I1
METHOD M : INT
VAR_IN_OUT CONSTANT a : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I1
METHOD M : INT
${own} a : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
${main("f : F; k : INT;", "f.M(a := k);")}`;
  const derived = (own: string): string => `FUNCTION_BLOCK B
METHOD M : INT
VAR_IN_OUT CONSTANT a : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
METHOD OVERRIDE M : INT
${own} a : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
${main("f : D; k : INT;", "f.M(a := k);")}`;
  const text = (method: string, other: string): string =>
    `Parameter 'a' of method 'M' of FUNCTION_BLOCK '${method}' is VAR_IN_OUT, but VAR_IN_OUT CONSTANT in ${other}: the method may store into a variable a caller passes to be read only; declare it VAR_IN_OUT CONSTANT`;

  it.each(VENDOR)("warns, for an INTERFACE and an override (%s)", (set) => {
    expect(warningsOf(block("VAR_IN_OUT"), set)).toEqual([
      text("F", "interface 'I1'"),
    ]);
    expect(warningsOf(derived("VAR_IN_OUT"), set)).toEqual([
      text("D", "the method of 'B' it overrides"),
    ]);
  });

  it("is an error under --strict", () => {
    expect(errorsOf(block("VAR_IN_OUT"), "strict")).toContain(
      text("F", "interface 'I1'"),
    );
  });

  it("says nothing for the same section, or a CONSTANT for a VAR_IN_OUT", () => {
    expect(warningsOf(block("VAR_IN_OUT CONSTANT"))).toEqual([]);
    expect(warningsOf(derived("VAR_IN_OUT CONSTANT"))).toEqual([]);
    const narrower = block("VAR_IN_OUT CONSTANT").replace(
      "VAR_IN_OUT CONSTANT a",
      "VAR_IN_OUT a",
    );
    expect(warningsOf(narrower)).toEqual([]);
  });
});

describe("an FB_init that calls an instance set up after it", () => {
  const source = (body: string, order = "aa : A; gg : G;"): string =>
    `FUNCTION_BLOCK N
VAR z : INT := 1; END_VAR
METHOD PUBLIC GetZ : INT GetZ := z; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK G
VAR v : INT := 7; c : INT; inner : N; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := 9;
END_METHOD
METHOD PUBLIC Get : INT Get := THIS^.Own(); END_METHOD
METHOD PUBLIC Own : INT Own := v; c := c + 1; END_METHOD
METHOD PUBLIC Lazy : INT IF v = 7 THEN v := 8; END_IF Lazy := v; END_METHOD
METHOD PUBLIC Other : INT Other := c; END_METHOD
PROPERTY PUBLIC PP : INT GET PP := v; END_GET END_PROPERTY
c := v;
END_FUNCTION_BLOCK
FUNCTION FG : INT FG := gg.Get(); END_FUNCTION
FUNCTION_BLOCK A
VAR w : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
${body}
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL ${order} END_VAR
${main("x : INT;", "x := gg.Get();")}`;
  const STALE =
    "The FB_init of 'aa' reads 'gg.v' before the FB_init of 'gg', declared after it, sets it: it reads the initial value; declare 'gg' first";
  const stale = (...args: Parameters<typeof source>): string[] =>
    warningsOf(source(...args), "twincat3").filter((w) =>
      w.startsWith("The FB_init"),
    );

  it.each([
    ["a METHOD", "w := gg.Get();"],
    ["a PROPERTY", "w := gg.PP;"],
    ["its body", "gg();"],
    ["a FUNCTION", "w := FG();"],
  ])("warns where %s reads what its FB_init sets", (_what, body) => {
    expect(stale(body)).toEqual([STALE]);
  });

  it.each([
    ["reads another member", "w := gg.Other();"],
    ["reads a member's own", "w := gg.inner.GetZ();"],
    ["may set it itself", "w := gg.Lazy();"],
    ["was called after one that may set it", "gg.Lazy(); w := gg.Get();"],
  ])("says nothing where the METHOD %s", (_what, body) => {
    expect(stale(body)).toEqual([]);
  });

  it("says nothing where the instance is declared before", () => {
    expect(stale("w := gg.Get();", "gg : G; aa : A;")).toEqual([]);
  });
});

describe("a PROGRAM held as a member, in the debug table", () => {
  const source = `PROGRAM Q
VAR n : INT; END_VAR VAR RETAIN k : INT; END_VAR VAR_TEMP t : INT; END_VAR
n := n + 1;
END_PROGRAM
TYPE S : STRUCT p : Q; k : INT; END_STRUCT; AQ : ARRAY[0..1] OF Q; END_TYPE
FUNCTION_BLOCK H VAR hq : Q; END_VAR hq(); END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S; q : Q; a : AQ; h : H; END_VAR
s.p(); q(); a[1](); h();
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM p1 WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

  it("lists its variables, a RETAIN one as retained", () => {
    const r = build(source);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([]);
    const leaves = r.debugMap!.leaves.map(
      (l) => `${l.path}${l.retain ? "*" : ""}`,
    );
    expect(leaves).toEqual([
      ...["P1.S.P.N", "P1.S.P.K*", "P1.S.K", "P1.Q.N", "P1.Q.K*"],
      ...["P1.A[0].N", "P1.A[0].K*", "P1.A[1].N", "P1.A[1].K*"],
      ...["P1.H.HQ.N", "P1.H.HQ.K*"],
    ]);
  });

  it.skipIf(!hasGpp).each([
    ["", "s.p();"],
    [" where code names the PROGRAM", "Q.n := 5; s.p();"],
  ])("builds%s", (_what, body) => {
    const r = build(source.replace("s.p();", body));
    expect(r.errors).toEqual([]);
    const built = compileWithGpp({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.debugTableCpp!,
      testName: `debug${count++}`,
    });
    expect(built.error ?? "").toBe("");
    expect(built.success).toBe(true);
  });
});

describe("DREF", () => {
  const TYPES = `TYPE S : STRUCT k : INT; r : REF_TO INT; END_STRUCT; E : (e1, e2); END_TYPE
INTERFACE I1 END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I1 VAR v : INT; END_VAR END_FUNCTION_BLOCK
`;
  const VARS =
    "n : INT; k : INT := 5; b : BOOL; st : STRING; f : FB; i : I1; s : S; a : ARRAY[0..1] OF INT; e : E; rr : REFERENCE TO INT;";

  it.each(VENDOR)("refuses an operand that is no address (%s)", (set) => {
    for (const [operand, what] of [
      ["1", "INT"],
      ["k", "INT"],
      ["k + 1", "INT"],
      ["b", "BOOL"],
      ["NULL", "NULL"],
      ["'abc'", "STRING"],
      ["s.k", "INT"],
      ["e", "E"],
      ["i", "I1"],
      ["f", "an instance of FB"],
      ["a", "an ARRAY"],
      ["rr", "a REFERENCE TO, dereferenced implicitly"],
    ]) {
      expect(
        errorsOf(TYPES + main(VARS, `n := DREF(${operand});`), set),
      ).toEqual([`DREF takes a POINTER TO or REF_TO; its argument is ${what}`]);
    }
  });

  it.skipIf(!hasGpp).each(VENDOR)("reads through each address (%s)", (set) => {
    const source =
      TYPES +
      main(
        `${VARS} pt : POINTER TO INT; r : REF_TO INT; pp : POINTER TO POINTER TO INT; pa : POINTER TO ARRAY[0..1] OF INT; x : INT; y : INT; z : INT; q : INT;`,
        `a[0] := 1; a[1] := 2; pt := ADR(k); r := REF(k); s.r := r; pp := ADR(pt); pa := ADR(a);
n := DREF(pt) + DREF(r) * 10 + DREF(s.r) * 100;
x := DREF(ADR(k)) + DREF(REF(k)) * 10;
y := DREF(DREF(pp)); pt := DREF(pp); z := DREF(ADR(a[0]) + SIZEOF(INT));
a := DREF(pa); q := DREF((pt));`,
      );
    expect(run(["N", "X", "Y", "Z", "Q"], source, set)).toBe("555 55 5 2 5");
  });

  it("gives the type of what the address is of", () => {
    const vars =
      "a : ARRAY[0..1] OF INT; k : INT; st : STRING; pt : POINTER TO INT;";
    for (const operand of ["ADR(k)", "ADR(k) + 2", "REF(k)", "pt", "pt + 2"]) {
      expect(errorsOf(main(vars, `st := DREF(${operand});`))).toEqual([
        "Cannot assign INT to STRING",
      ]);
    }
    expect(errorsOf(main(vars, "k := DREF(ADR(a));"))).toHaveLength(1);
  });

  it.skipIf(!hasGpp)("tells an address it gives from a number", () => {
    const source = main(
      "n : INT; k : INT := 5; r : REF_TO INT; rr : REF_TO REF_TO INT; w : LWORD; ok : BOOL;",
      "r := REF(k); rr := REF(r); n := DREF(rr); w := DREF(rr); ok := w <> 0;",
    );
    expect(warningsOf(source)).toEqual([
      expect.stringMatching(
        /^A REF_TO value gives a 64-bit address, which INT/,
      ),
    ]);
    expect(run(["OK"], source)).toBe("1");
  });
});

describe("an interface result given an instance of the call", () => {
  const PARTS = `INTERFACE I1
METHOD R : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK FF1 IMPLEMENTS I1
VAR v : INT := 5; END_VAR
METHOD R : INT R := v; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gf : FF1; END_VAR
`;
  const refused = (holder: string): string =>
    `'${holder}' cannot refer to 'f', which ends with this call: the caller would use an instance that no longer exists; return an instance that lives on (a VAR_IN_OUT, a global or a member of a FUNCTION_BLOCK)`;
  const fn = (body: string): string =>
    `${PARTS}FUNCTION L : I1
VAR f : FF1; h : I1; n : INT; END_VAR
${body}
END_FUNCTION
${main("q : I1; r : INT;", "q := L(); r := q.R();")}`;

  it.each(VENDOR)("is refused for a FUNCTION (%s)", (set) => {
    for (const body of [
      "L := f;",
      "IF f.R() = 5 THEN L := f; END_IF",
      "h := f; L := h;",
      "L := f; RETURN; L := gf;",
      "IF f.R() = 5 THEN L := f; ELSE L := gf; END_IF",
      "L := gf; IF f.R() = 5 THEN L := f; RETURN; END_IF L := gf;",
    ]) {
      expect(errorsOf(fn(body), set)).toEqual([refused("L")]);
    }
  });

  it("is refused for an output, a METHOD and a PROPERTY", () => {
    const source = `${PARTS}FUNCTION L : INT
VAR_OUTPUT o : I1; END_VAR
VAR f : FF1; END_VAR
o := f;
END_FUNCTION
FUNCTION_BLOCK K
METHOD PUBLIC M : I1 VAR f : FF1; END_VAR M := f; END_METHOD
PROPERTY PUBLIC P : I1 GET VAR f : FF1; END_VAR P := f; END_GET END_PROPERTY
END_FUNCTION_BLOCK
${main("k1 : K;", "k1();")}`;
    expect(errorsOf(source).sort()).toEqual(["M", "P", "o"].map(refused));
  });

  it
    .skipIf(!hasGpp)
    .each([
      ["L := f; L := gf;"],
      ["h := f; h := gf; L := h;"],
      ["h := gf; IF f.R() = 5 THEN L := h; END_IF"],
      ["L := f; IF f.R() = 5 THEN L := gf; ELSE L := gf; END_IF"],
      ["L := f; CASE f.R() OF 5: L := gf; ELSE L := gf; END_CASE"],
      ["IF f.R() = 6 THEN L := gf; RETURN; END_IF L := f; L := gf;"],
      ["L := f; IF f.R() = 6 THEN RETURN; END_IF L := gf;"],
      [
        "WHILE n < 2 DO IF n = 1 THEN L := gf; ELSE L := f; END_IF n := n + 1; END_WHILE",
      ],
    ])("is taken where the caller gets one that lives on: %s", (body) => {
    expect(run(["R"], fn(body))).toBe("5");
  });
});
