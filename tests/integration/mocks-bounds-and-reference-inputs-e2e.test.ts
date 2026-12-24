// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Test files: a mocked result is checked against the FUNCTION's subrange, a
 * repeated CASE label warns, a value of an inline and a declared enumeration
 * is its target's. Bounds: an element of a constant ARRAY of an enumeration
 * left out of the list, bit operations of integers under iec-3. A REFERENCE TO
 * input takes no value (a PROPERTY's, an FB_init argument).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const ROOT = path.resolve(__dirname, "../..");
const CLI = path.join(ROOT, "dist/node/cli.js");
const PROFILE = path.join(ROOT, "dialects/twincat3.json");
const FEATURES = (
  JSON.parse(fs.readFileSync(PROFILE, "utf8")) as { features: string[] }
).features
  // Its blocks and STRUCTs have no enable_dynamic_creation
  .filter((f) => f !== "dynamic_creation_attribute")
  .map((f) => `+${f.replace(/^\+/, "")}`);

const errorsOf = (source: string): string[] =>
  compile(source, { features: FEATURES }).errors.map((e) => e.message);

const REFERENCES = `VAR_GLOBAL gx : INT := 7; END_VAR
FUNCTION FV : INT FV := 7; END_FUNCTION
FUNCTION_BLOCK FP VAR n : INT := 7; END_VAR
PROPERTY PUBLIC Q : INT GET Q := n; END_GET END_PROPERTY
PROPERTY PUBLIC RQ : REFERENCE TO INT GET RQ REF= n; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FI VAR m : INT; END_VAR
METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; a : REFERENCE TO INT; END_VAR m := a; END_METHOD
METHOD PUBLIC G : INT G := m; END_METHOD
END_FUNCTION_BLOCK
FUNCTION FF : INT VAR_INPUT a : REFERENCE TO INT; END_VAR FF := a; END_FUNCTION
`;
const EXPRESSION =
  "REFERENCE TO input 'a' needs a variable to refer to, not an expression";
const PROPERTY =
  "REFERENCE TO input 'a' needs a variable to refer to, not the value a PROPERTY gives";

describe("a value given to a REFERENCE TO input", () => {
  it.each([
    ["p.Q", PROPERTY],
    ["FV()", EXPRESSION],
    ["5", EXPRESSION],
    ["gx + 1", EXPRESSION],
  ])("%s is refused", (value, message) => {
    for (const [decl, body] of [
      [`f : FI(a := ${value});`, "i := f.G();"],
      ["", `i := FF(${value});`],
      ["f : POINTER TO FI;", `f := __NEW(FI(a := ${value}));`],
    ]) {
      expect(
        errorsOf(
          `${REFERENCES}PROGRAM Main VAR i : INT; p : FP; ${decl} END_VAR ${body} END_PROGRAM`,
        ),
      ).toEqual([message]);
    }
  });

  it.each([
    ["RQ", []],
    ["SUPER^.RQ", []],
    ["THIS^.RQ", []],
    ["Q", [PROPERTY]],
    ["SUPER^.Q", [PROPERTY]],
  ])("a block's own %s", (value, messages) => {
    expect(
      errorsOf(
        `${REFERENCES}FUNCTION_BLOCK FD EXTENDS FP METHOD PUBLIC M : INT M := FF(${value}); END_METHOD END_FUNCTION_BLOCK PROGRAM Main VAR i : INT; d : FD; END_VAR i := d.M(); END_PROGRAM`,
      ),
    ).toEqual(messages);
  });
});

describe("bit operations of integers in bounds", () => {
  const program = (bound: string): string =>
    `PROGRAM Main VAR CONSTANT K : INT := 1; U : UINT := 1; W : WORD := 1; END_VAR VAR a : ARRAY[0..${bound}] OF INT; END_VAR a[0] := 1; END_PROGRAM`;
  const iec = (bound: string): string[] =>
    compile(program(bound), { dialect: "iec-3" }).errors.map((e) => e.message);

  it("iec-3 refuses them, as in a statement", () => {
    expect(iec("SHL(K, 2)")).toEqual([
      "SHL takes a bit string (ANY_BIT, IEC 61131-3 Table 30), not INT; convert it with INT_TO_WORD",
    ]);
    expect(iec("K AND 3")).toEqual([
      "AND takes bit strings or BOOL (ANY_BIT, IEC 61131-3 Table 31), not INT; convert it with INT_TO_WORD or the like",
    ]);
    expect(iec("U AND 3")).toEqual([
      "AND takes bit strings or BOOL (ANY_BIT, IEC 61131-3 Table 31), not UINT; convert it with UINT_TO_WORD or the like",
    ]);
  });

  it("comparisons are BOOL", () => {
    for (const bound of [
      "SEL(K > 0 AND K < 5, 3, 4)",
      "SEL((K > 0) OR (U > 0), 3, 4)",
    ]) {
      expect(iec(bound)).toEqual([]);
    }
  });

  it("bit strings are accepted there, integers in the other dialects", () => {
    for (const bound of ["SHL(U, 2)", "ROL(W, 1)", "W AND 3", "NOT W"]) {
      expect(iec(bound)).toEqual([]);
    }
    expect(errorsOf(program("SHL(K, 2)"))).toEqual([]);
    expect(errorsOf(program("K AND 3"))).toEqual([]);
  });
});

describe("a base's inputs", () => {
  it("SUPER^(zz := ) names no input", () => {
    expect(
      errorsOf(
        "FUNCTION_BLOCK FA VAR_INPUT x : INT; END_VAR END_FUNCTION_BLOCK FUNCTION_BLOCK FC EXTENDS FA SUPER^(x := , zz := ); END_FUNCTION_BLOCK PROGRAM Main VAR c : FC; END_VAR c(); END_PROGRAM",
      ),
    ).toEqual(["The base 'FA' of 'FC' has no input or output named 'zz'"]);
  });

  it("a library's VAR_INPUT CONSTANT is read-only in a derived block", () => {
    const { archive, errors } = compileStlib(
      [
        {
          fileName: "l.st",
          source:
            "FUNCTION_BLOCK FA VAR_INPUT CONSTANT x : INT := 7; END_VAR END_FUNCTION_BLOCK",
        },
      ],
      { name: "LW", version: "1.0.0", namespace: "lw", features: FEATURES },
    );
    expect(errors).toEqual([]);
    const program = (body: string): string[] =>
      compile(
        `FUNCTION_BLOCK FC EXTENDS FA ${body} END_FUNCTION_BLOCK PROGRAM Main VAR c : FC; a : FA; END_VAR c(); a(x := 3); END_PROGRAM`,
        { features: FEATURES, libraries: [archive] },
      ).errors.map((e) => e.message);
    expect(program("x := 3;")).toEqual([
      "Cannot assign to CONSTANT variable 'x'",
    ]);
    expect(program(";")).toEqual([]);
    // The call gives the input, as `a(x := 3)` does
    expect(program("SUPER^(x := 3);")).toEqual([]);
  });
});

describe.skipIf(!hasGpp)("run", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-mocks-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (name: string, source: string, count: number): string => {
    const result = compile(source, {
      features: FEATURES,
      headerFileName: "generated.hpp",
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < ${count}; i++) std::cout << (long long)p.R[i].get() << " "; }\n`,
    }).trim();
  };

  const runTests = (source: string, test: string): string => {
    const work = fs.mkdtempSync(path.join(dir, "t-"));
    fs.writeFileSync(
      path.join(work, "s.st"),
      `${source}\nPROGRAM Main VAR i : INT; END_VAR i := i; END_PROGRAM\n`,
    );
    fs.writeFileSync(path.join(work, "s.test.st"), test);
    const { stdout, stderr } = spawnSync(
      "node",
      [CLI, "s.st", "--test", "s.test.st", "--dialect-file", PROFILE],
      { cwd: work, encoding: "utf8" },
    );
    return stdout + stderr;
  };

  it("an element left out of a constant list starts with its enumeration's default", () => {
    expect(
      run(
        "bounds",
        `TYPE E1 : (Aa := 4, Bb, Cc); E2 : (Dd, Ee, Ff) := Ff; E3 : E1 := Bb; S1 : STRUCT e : E1; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K1 : ARRAY[0..2] OF E1 := [Bb]; K2 : ARRAY[0..2] OF E2 := [Dd]; K3 : ARRAY[0..2] OF E3 := [Aa]; KS : S1; END_VAR
PROGRAM Main VAR r : ARRAY[0..5] OF DINT;
a : ARRAY[0..K1[1]] OF BYTE; b : ARRAY[0..K2[1]] OF BYTE; c : ARRAY[0..K3[1]] OF BYTE; d : ARRAY[0..KS.e] OF BYTE; END_VAR
r[0] := TO_DINT(SIZEOF(a)); r[1] := TO_DINT(SIZEOF(b)); r[2] := TO_DINT(SIZEOF(c)); r[3] := TO_DINT(SIZEOF(d));
r[4] := TO_DINT(K2[1]); r[5] := TO_DINT(K3[1]);
END_PROGRAM`,
        6,
      ),
    ).toBe("5 3 6 5 2 5");
  });

  it("a TYPE's own default gives the members left out", () => {
    expect(
      run(
        "type-defaults",
        `TYPE E1 : (Aa := 4, Bb, Cc); S1 : STRUCT e : E1; i : INT := 3; END_STRUCT; S3 : S1 := (e := Cc, i := 7); S4 : S3; END_TYPE
VAR_GLOBAL CONSTANT K : ARRAY[0..1] OF S4 := [(e := Aa)]; END_VAR
PROGRAM Main VAR r : ARRAY[0..3] OF DINT; a : ARRAY[0..K[1].e] OF BYTE; b : ARRAY[0..K[1].i] OF BYTE; END_VAR
r[0] := TO_DINT(SIZEOF(a)); r[1] := TO_DINT(K[1].e); r[2] := TO_DINT(SIZEOF(b)); r[3] := K[1].i;
END_PROGRAM`,
        4,
      ),
    ).toBe("7 6 8 7");
  });

  it("an accessor gives its own name to a REFERENCE TO input", () => {
    expect(
      run(
        "setter",
        `${REFERENCES}FUNCTION_BLOCK FS VAR n : INT; END_VAR
PROPERTY PUBLIC Q : INT GET Q := n; END_GET SET n := FF(Q); END_SET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR r : ARRAY[0..0] OF DINT; f : FS; END_VAR f.Q := 9; r[0] := f.Q; END_PROGRAM`,
        1,
      ),
    ).toBe("9");
  });

  it("references given to FB_init, a queried interface behind a reference", () => {
    expect(
      run(
        "references",
        `${REFERENCES}INTERFACE IQ EXTENDS __SYSTEM.IQueryInterface METHOD K : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FQ IMPLEMENTS IQ METHOD PUBLIC K : INT K := 9; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR r : ARRAY[0..2] OF DINT; p : FP; f : FI(a := p.RQ); g : FI(a := gx); b : FQ; q : IQ; q2 : IQ; rq : REFERENCE TO IQ; END_VAR
r[0] := f.G(); r[1] := g.G(); q := b; rq REF= q2;
IF __QUERYINTERFACE(q, rq) THEN r[2] := q2.K(); END_IF
END_PROGRAM`,
        3,
      ),
    ).toBe("7 7 9");
  });

  it("a mocked result outside the FUNCTION's subrange faults", () => {
    const output = runTests(
      "TYPE SR : INT(0..9); END_TYPE FUNCTION FR : SR FR := 3; END_FUNCTION FUNCTION FC : INT FC := FR(); END_FUNCTION",
      `TEST 'inside'
MOCK_FUNCTION FR RETURNS 8;
ASSERT_EQ(FC(), 8);
END_TEST
TEST 'outside'
VAR n : INT := 11; END_VAR
MOCK_FUNCTION FR RETURNS n;
ASSERT_EQ(FC(), 11);
END_TEST
`,
    );
    expect(output).toContain("[PASS] inside");
    expect(output).toContain("Value 11 outside 0..9 stored in FR");
    expect(output).toContain("2 tests, 1 passed, 1 failed");
  });

  it("a repeated CASE label warns in a test", () => {
    const output = runTests(
      "",
      `TEST 'a'
VAR i : INT := 1; END_VAR
CASE i OF 1: i := 2; 1: i := 3; END_CASE
ASSERT_EQ(i, 2);
END_TEST
`,
    );
    expect(output).toContain(
      "s.test.st:3:22: warning: The CASE label 1 repeats a value of another label: its statements never run",
    );
    expect(output).toContain("1 test, 1 passed, 0 failed");
  });

  it("a test variable named like the enumeration leaves its value bare", () => {
    const output = runTests(
      "TYPE Mode : (Off, On); END_TYPE VAR_GLOBAL gm : Mode; END_VAR",
      `TEST 'a'
VAR x : (Zz, On) := Zz; mode : INT; END_VAR
gm := On;
ASSERT_EQ(TO_INT(gm), 1);
END_TEST
`,
    );
    expect(output).toContain("1 test, 1 passed, 0 failed");
  });

  it("a value of an inline and a declared enumeration is its target's", () => {
    const output = runTests(
      "TYPE E1 : (Aa, Bb, Cc); E2 : (Bb, Dd); SE : STRUCT e : E1; END_STRUCT END_TYPE FUNCTION FE : INT VAR_INPUT e : E1; END_VAR FE := TO_INT(e); END_FUNCTION",
      `SETUP
VAR y : (Cc, Qq); g : E1; END_VAR
g := Cc; y := Cc;
END_SETUP
TEST 'a'
VAR x : (Bb, Zz) := Zz; e : E1 := Bb; s : SE := (e := Bb); a : ARRAY[0..1] OF E1 := [Bb, Aa]; END_VAR
ASSERT_EQ(TO_INT(g), 2);
ASSERT_EQ(TO_INT(y), 0);
ASSERT_EQ(TO_INT(e), 1);
ASSERT_EQ(TO_INT(s.e), 1);
ASSERT_EQ(TO_INT(a[0]), 1);
ASSERT_EQ(FE(Bb), 1);
x := Bb;
ASSERT_EQ(TO_INT(x), 0);
CASE e OF Bb: x := Zz; END_CASE
ASSERT_EQ(TO_INT(x), 1);
END_TEST
`,
    );
    expect(output).toContain("1 test, 1 passed, 0 failed");
    expect(output).not.toContain("warning");
  });
});
