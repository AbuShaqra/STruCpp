// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Aliases of REFERENCE TO from a library and from the sources: arguments,
 * members and stores as with the inline spelling. Initial values of another
 * form for a library's types. A leading dot in a test file.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const ROOT = path.resolve(__dirname, "../..");
const CLI = path.join(ROOT, "dist/node/cli.js");
const PROFILE = path.join(ROOT, "dialects/twincat3.json");
const FEATURES = (
  JSON.parse(fs.readFileSync(PROFILE, "utf8")) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const TYPES = `TYPE SR : INT(0..10); RSR : REFERENCE TO SR; RI : REFERENCE TO INT; RB : REFERENCE TO BOOL; RRI : RI;
ST : STRUCT a : INT; b : INT; END_STRUCT; RST : REFERENCE TO ST; H : STRUCT s : RST; i : RI; END_STRUCT;
AR : ARRAY[0..1] OF INT; RAR : REFERENCE TO AR; AI : INT; EN : (Aa, Bb, Cc); REN : REFERENCE TO EN; AW : WORD; RW : REFERENCE TO AW; END_TYPE
FUNCTION GI : INT VAR_INPUT x : RI; END_VAR GI := x; END_FUNCTION
FUNCTION GB : INT VAR_INPUT x : RB; END_VAR GB := BOOL_TO_INT(x); END_FUNCTION
FUNCTION OE : INT VAR_OUTPUT a : EN; END_VAR a := Bb; END_FUNCTION
FUNCTION GA : INT VAR_INPUT x : RAR; END_VAR GA := x[1]; END_FUNCTION
FUNCTION_BLOCK B0 VAR_OUTPUT o : INT := 3; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK B1 EXTENDS B0 END_FUNCTION_BLOCK
TYPE AR1 : ARRAY[0..1] OF INT; AR2 : AR1; AR3 : AR2; SAR : STRUCT r : REFERENCE TO AR2; END_STRUCT RB0 : REFERENCE TO B0; AL1 : B1; END_TYPE
FUNCTION GF : INT VAR_INPUT x : RB0; END_VAR GF := x.o; x.o := 8; END_FUNCTION
FUNCTION_BLOCK FH VAR_INPUT s : RST; END_VAR END_FUNCTION_BLOCK
TYPE PAR : POINTER TO AR; RAI : REFERENCE TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION TI : INT VAR_INPUT x : REFERENCE TO INT; END_VAR TI := x; x := x + 1; END_FUNCTION
FUNCTION GT : INT VAR_INPUT x : RST; END_VAR GT := x.a; END_FUNCTION
FUNCTION GS : INT VAR_INPUT x : RSR; END_VAR GS := x; END_FUNCTION
FUNCTION_BLOCK FP VAR n : ST; k : INT := 6; END_VAR
PROPERTY PUBLIC S : ST GET S := n; END_GET END_PROPERTY
PROPERTY PUBLIC PP : POINTER TO INT GET PP := ADR(k); END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;
const PROPERTY =
  "REFERENCE TO input 'x' needs a variable to refer to, not the value a PROPERTY gives";

const library = (): StlibArchive => {
  const { archive, errors } = compileStlib(
    [{ fileName: "l.st", source: TYPES }],
    { name: "LR", version: "1.0.0", namespace: "lr", features: FEATURES },
  );
  expect(errors).toEqual([]);
  return archive;
};

describe.each(["sources", "library"])("types of the %s", (from) => {
  const build = (program: string): ReturnType<typeof compile> =>
    compile(from === "library" ? program : TYPES + program, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      ...(from === "library" ? { libraries: [library()] } : {}),
    });
  const errorsOf = (vars: string, body = ";"): string[] =>
    build(
      `PROGRAM Main VAR r : INT; ${vars} END_VAR ${body} END_PROGRAM`,
    ).errors.map((e) => e.message);

  it("arguments a REFERENCE TO alias does not take are refused", () => {
    expect(errorsOf("d : DINT;", "r := GI(d);")).toEqual([
      "REFERENCE TO INT cannot refer to a DINT variable",
    ]);
    expect(errorsOf("w : WORD;", "r := GB(w.0);")).toEqual([
      "REFERENCE TO input 'x' cannot be bound to a bit of a variable: a bit has no address of its own",
    ]);
  });

  it("an INT for a reference to a subrange, a member of a PROPERTY's value", () => {
    expect(errorsOf("i : INT;", "r := GS(i);")).toEqual([
      "REFERENCE TO SR cannot refer to an INT variable",
    ]);
    expect(errorsOf("f : FP;", "r := TI(f.S.a);")).toEqual([PROPERTY]);
    expect(errorsOf("i : INT; z : RSR;", "z REF= i;")).toEqual([
      "REFERENCE TO SR cannot refer to an INT variable",
    ]);
    expect(errorsOf("h : H;", "r := GT(h);")).toEqual([
      "REFERENCE TO ST cannot refer to a H variable",
    ]);
    for (const value of ["S.a", "THIS^.S.a", "SUPER^.S.a"]) {
      expect(
        build(
          `FUNCTION_BLOCK FD EXTENDS FP METHOD PUBLIC M : INT M := TI(${value}); END_METHOD END_FUNCTION_BLOCK PROGRAM Main VAR r : INT; f : FD; END_VAR r := f.M(); END_PROGRAM`,
        ).errors.map((e) => e.message),
      ).toEqual([PROPERTY]);
    }
  });

  it.each([
    [
      "s : ST := [5];",
      "A list [...] initialises an ARRAY, not a ST: write (name := value, ...)",
    ],
    [
      "s : ST := ((a := 5));",
      "(name := value, ...) takes no further parentheses",
    ],
    ["s : ST := EN.Bb;", "Cannot assign EN to ST"],
    ["s : ST := Bb;", "Cannot assign EN to ST"],
    ["a : AR := -1;", "Cannot assign a single value to an array"],
    ["a : AR := 1 + 2;", "Cannot assign a single value to an array"],
    ["s : ST; a : AR := s;", "Cannot assign a structure to an array"],
    [
      "i : INT; x : RAR REF= i;",
      "REFERENCE TO AR cannot refer to an INT variable",
    ],
  ])("%s", (vars, message) => {
    expect(errorsOf(vars)).toEqual([message]);
  });

  it("bits past the width of an alias are refused", () => {
    expect(errorsOf("w : AW;", "w.16 := TRUE;")).toEqual([
      "Bit index 16 is out of range for type AW (0..15)",
    ]);
  });

  describe.skipIf(!hasGpp)("run", () => {
    let dir = "";
    let pch = "";
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-refalias-"));
      pch = createPCH(dir);
    });
    afterAll(() => {
      if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
    });
    const run = (
      name: string,
      vars: string,
      body: string,
      before = "",
    ): string => {
      const result = build(
        `${before}PROGRAM Main VAR r : ARRAY[0..3] OF DINT; ${vars} END_VAR ${body} END_PROGRAM`,
      );
      expect(result.errors.map((e) => e.message)).toEqual([]);
      return compileAndRunStandalone({
        tempDir: dir,
        pchPath: pch,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: name,
        mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < 4; i++) std::cout << (long long)p.R[i].get() << " "; }\n`,
      }).trim();
    };

    it("members of a STRUCT and a block", () => {
      expect(
        run(
          "members",
          "e : ST := (a := 5); j : INT := 7; h : H; f : FH;",
          "h.s REF= e; h.i REF= j; r[0] := h.s.a; r[1] := h.i; h.s.a := 8; f(s := e); r[2] := f.s.a; h.i := 9; r[3] := j;",
        ),
      ).toBe("5 7 8 9");
    });

    it("what a pointer points to, pointers and arrays behind an alias", () => {
      expect(
        run(
          "pointers",
          "i : INT := 4; p : POINTER TO INT := ADR(i); f : FP; a : AR := [1, 2]; q : POINTER TO AR := ADR(a); x : REFERENCE TO PAR; y : RAI REF= a;",
          "r[0] := TI(p^) * 10 + i; r[1] := TI(f.PP^) + TI(f.PP^); x REF= q; r[2] := x^[1]; r[3] := y[0];",
        ),
      ).toBe("45 13 2 1");
    });

    it("an alias of an alias of an ARRAY in initial values", () => {
      expect(
        run(
          "arrays",
          "v : AR3; x : ARRAY[0..1] OF REFERENCE TO AR2 := [REF(v), REF(v)]; y : SAR := (r := REF(v));",
          "x[1][1] := 5; r[0] := v[1]; y.r[0] := 6; r[1] := v[0];",
        ),
      ).toBe("5 6 0 0");
    });

    it("an alias of a derived block for a reference to its base", () => {
      expect(
        run(
          "blocks",
          "a : AL1; p : POINTER TO AL1; z : RB0;",
          "r[0] := GF(a); r[1] := a.o; p := ADR(a); r[2] := GF(p^); z REF= a; z.o := 5; r[3] := a.o;",
        ),
      ).toBe("3 8 8 5");
    });

    it("an alias of a reference to an ARRAY as argument, constants as field defaults", () => {
      expect(
        run(
          "arrays",
          "a : AR := [1, 2]; z : RAR; h : HK;",
          "z REF= a; r[0] := GR(z); r[1] := h.d.a; r[2] := h.l[1].a;",
          "FUNCTION GR : INT VAR_INPUT x : RAR; END_VAR GR := GA(x); END_FUNCTION VAR_GLOBAL CONSTANT K : ST := (a := 3); K2 : ST := (a := 4); END_VAR TYPE HK : STRUCT d : ST := K; l : ARRAY[0..1] OF ST := [K, K2]; END_STRUCT END_TYPE ",
        ),
      ).toBe("2 3 4 0");
    });

    it("declarations, aliases of aliases, bits and enumeration outputs", () => {
      expect(
        run(
          "bindings",
          "b : AI := 6; x : RI REF= b; a : AR := [1, 2]; y : RAR REF= a; i : INT; z : RRI; q : RI; w : AW := 5; v : RW; e : EN; n : REN;",
          "z REF= b; q REF= z; r[0] := x + q; r[1] := y[1]; v REF= w; w.3 := v.0; v.1 := TRUE; r[2] := WORD_TO_INT(w); n REF= e; i := OE(a => n); r[3] := TO_INT(e);",
        ),
      ).toBe("12 2 15 1");
    });
  });

  it("a store through a reference to a subrange is checked", () => {
    const { cppCode, errors } = build(
      "PROGRAM Main VAR s : SR; z : RSR; i : INT := 12; END_VAR z REF= s; z := i; END_PROGRAM",
    );
    expect(errors).toEqual([]);
    expect(cppCode).toContain(
      '= strucpp::iec_subrange_store(I, ::strucpp::SR_MIN, ::strucpp::SR_MAX, "Z"',
    );
  });
});

it("a FUNCTION giving an alias of REFERENCE TO an enumeration takes its values", () => {
  expect(
    compile(
      `${TYPES}VAR_GLOBAL ge : EN; END_VAR FUNCTION HE : REN HE REF= ge; HE := Cc; END_FUNCTION PROGRAM Main VAR i : INT; END_VAR i := TO_INT(HE()); END_PROGRAM`,
      { features: FEATURES },
    ).errors.map((e) => e.message),
  ).toEqual([]);
});

it.skipIf(!hasGpp)(
  "a leading dot in a test file reaches a FUNCTION, an enumeration and its value",
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-dot-"));
    try {
      fs.writeFileSync(
        path.join(dir, "s.st"),
        `TYPE EN : (Aa, B1); END_TYPE
VAR_GLOBAL gx : INT := 3; END_VAR
{attribute 'qualified_only'}
VAR_GLOBAL q : INT; END_VAR
FUNCTION FN : INT FN := 4; END_FUNCTION
PROGRAM Main VAR i : INT; END_VAR i := i; END_PROGRAM
`,
      );
      fs.writeFileSync(
        path.join(dir, "s.test.st"),
        `TEST 'a'
VAR i : INT; e : EN; END_VAR
i := .FN(); ASSERT_EQ(i, 4);
e := .B1; ASSERT_EQ(TO_INT(e), 1);
e := Aa; e := .EN.B1; ASSERT_EQ(TO_INT(e), 1);
END_TEST
`,
      );
      const { stdout, stderr } = spawnSync(
        "node",
        [CLI, "s.st", "--test", "s.test.st", "--dialect-file", PROFILE],
        { cwd: dir, encoding: "utf8" },
      );
      expect(stdout + stderr).toContain("1 test, 1 passed, 0 failed");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
