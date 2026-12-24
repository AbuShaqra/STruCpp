// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of values the generated C++ must get right: how often a default is
 * evaluated, which variable a METHOD's VAR_EXTERNAL names, and THIS as an address.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const messages = (
  source: string,
  options: Record<string, unknown> = {},
): string[] => compile(source, options).errors.map((e) => e.message);

const COUNTED = `VAR_GLOBAL cnt : INT; gr : INT := 7; END_VAR
FUNCTION NX : INT VAR_EXTERNAL cnt : INT; END_VAR cnt := cnt + 1; NX := cnt; END_FUNCTION
TYPE AL : INT := NX(); SR : INT(0..100) := NX(); A2 : AL;
S : STRUCT a : AL; END_STRUCT; S2 : STRUCT a : SR; END_STRUCT; S3 : STRUCT a : A2; END_STRUCT; END_TYPE
`;

/** PROGRAM Main with each value of `calls`, then the count of NX calls it took. */
const counting = (declarations: string, calls: readonly string[]): string =>
  `${COUNTED}${declarations}
PROGRAM Main VAR_EXTERNAL cnt : INT; END_VAR
VAR R : ARRAY[0..${calls.length * 2 - 1}] OF INT; b : B; END_VAR
${calls.map((c, i) => `cnt := 0; R[${2 * i}] := ${c}; R[${2 * i + 1}] := cnt;`).join("\n")}
END_PROGRAM`;

describe.skipIf(!hasGpp)("values of the generated C++ (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-generated-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  let programs = 0;
  /** The elements of `R` after one run of PROGRAM Main. */
  const values = (
    source: string,
    options: Record<string, unknown> = {},
  ): number[] => {
    const r = compile(source, { ...options, headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `generated_${programs++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  for (auto& v : p.R) std::cout << static_cast<long long>(v.get()) << " ";
}
`,
    })
      .trim()
      .split(/\s+/)
      .map(Number);
  };

  describe("a TYPE's default that calls a FUNCTION", () => {
    it("is not evaluated for an input with a default of its own", () => {
      expect(
        values(
          counting(
            `FUNCTION FA : INT VAR_INPUT x : AL := gr; END_VAR FA := x; END_FUNCTION
FUNCTION FS : INT VAR_INPUT x : SR := gr; END_VAR FS := x; END_FUNCTION
FUNCTION_BLOCK B
METHOD PUBLIC M : INT VAR_INPUT x : AL := gr; END_VAR M := x; END_METHOD
METHOD PUBLIC H : INT VAR_INPUT x : AL := THIS.Q(); END_VAR H := x; END_METHOD
METHOD PUBLIC Q : INT Q := 5; END_METHOD
END_FUNCTION_BLOCK`,
            ["FA()", "FS()", "b.M()", "b.H()", "FA(3)"],
          ),
        ),
      ).toEqual([7, 0, 7, 0, 7, 0, 5, 0, 3, 0]);
    }, 60_000);

    it("is evaluated once where it applies", () => {
      expect(
        values(
          counting(
            `FUNCTION FA : INT VAR_INPUT x : AL; END_VAR FA := x; END_FUNCTION
FUNCTION F1 : INT VAR s : S; END_VAR F1 := s.a; END_FUNCTION
FUNCTION F2 : INT VAR s : S2; END_VAR F2 := s.a; END_FUNCTION
FUNCTION F3 : INT VAR s : S3; END_VAR F3 := s.a; END_FUNCTION
FUNCTION_BLOCK B
METHOD PUBLIC M : INT VAR_INPUT x : AL; END_VAR M := x; END_METHOD
END_FUNCTION_BLOCK`,
            ["FA()", "F1()", "F2()", "F3()", "b.M()"],
          ),
        ),
      ).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
    }, 60_000);
  });

  describe("a METHOD's VAR_EXTERNAL named as a variable of its block", () => {
    it("is the global, and the block's variable elsewhere", () => {
      expect(
        values(`TYPE V : STRUCT x : INT; END_STRUCT; END_TYPE
VAR_GLOBAL g : INT := 5; ga : ARRAY[0..1] OF INT := [1, 2]; v : V := (x := 3); i : INT; k : INT := 30; END_VAR
VAR_GLOBAL CONSTANT C : INT := 77; END_VAR
FUNCTION_BLOCK Sum VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := o + i; END_FUNCTION_BLOCK
VAR_GLOBAL su : Sum; END_VAR
FUNCTION_BLOCK B
VAR_INPUT g : INT := 50; END_VAR VAR_IN_OUT k : INT; END_VAR
VAR ga : ARRAY[0..1] OF INT := [10, 20]; v : V := (x := 33); i : INT := 9; C : INT := 1; su : Sum; END_VAR
METHOD PUBLIC M1 : INT VAR_EXTERNAL g : INT; END_VAR g := g + 1; M1 := g; END_METHOD
METHOD PUBLIC M2 : INT VAR_EXTERNAL ga : ARRAY[0..1] OF INT; END_VAR ga[0] := ga[0] + 1; M2 := ga[0]; END_METHOD
METHOD PUBLIC M3 : INT VAR_EXTERNAL g : INT; END_VAR VAR x : INT := g; END_VAR M3 := x; END_METHOD
METHOD PUBLIC M4 : INT VAR_EXTERNAL v : V; END_VAR v.x := v.x + 1; M4 := v.x; END_METHOD
METHOD PUBLIC M5 : INT VAR_EXTERNAL i : INT; END_VAR FOR i := 1 TO 3 DO M5 := M5 + i; END_FOR; M5 := THIS.i * 10 + M5; END_METHOD
METHOD PUBLIC M6 : INT VAR_EXTERNAL CONSTANT C : INT; END_VAR M6 := C; END_METHOD
METHOD PUBLIC M7 : INT VAR_EXTERNAL k : INT; END_VAR k := k + 1; M7 := k; END_METHOD
METHOD PUBLIC M8 : INT VAR_EXTERNAL su : Sum; END_VAR su(i := 4); M8 := su.o; END_METHOD
METHOD PUBLIC Own : INT Own := g + ga[0] + v.x + i + C + su.o; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR R : ARRAY[0..9] OF INT; b : B; kk : INT := 2; END_VAR
b(k := kk);
R[0] := b.M1(); R[1] := b.M2(); R[2] := b.M3(); R[3] := b.M4(); R[4] := b.M5();
R[5] := b.M6(); R[6] := b.M7(); R[7] := b.M8(); R[8] := b.Own(); R[9] := kk;
END_PROGRAM`),
      ).toEqual([6, 2, 6, 4, 96, 77, 31, 4, 103, 2]);
    }, 60_000);

    it("is the global in a PROGRAM's METHOD", () => {
      expect(
        values(
          `VAR_GLOBAL g : INT := 5; END_VAR
PROGRAM Main VAR R : ARRAY[0..1] OF INT; g : INT := 90; END_VAR
METHOD PUBLIC PM : INT VAR_EXTERNAL g : INT; END_VAR g := g + 1; PM := g; END_METHOD
R[0] := PM(); R[1] := g;
END_PROGRAM`,
          { features: TWINCAT },
        ),
      ).toEqual([6, 90]);
    }, 60_000);

    it("is the global of a CONFIGURATION", () => {
      expect(
        values(`FUNCTION_BLOCK B VAR g : INT := 50; END_VAR
METHOD PUBLIC M : INT VAR_EXTERNAL g : INT; END_VAR g := g + 1; M := g; END_METHOD
METHOD PUBLIC O : INT O := g; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR R : ARRAY[0..1] OF INT; b : B; END_VAR
R[0] := b.M(); R[1] := b.O();
END_PROGRAM
CONFIGURATION c VAR_GLOBAL g : INT := 5; END_VAR
RESOURCE r ON PLC TASK t(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM m WITH t : Main; END_RESOURCE
END_CONFIGURATION`),
      ).toEqual([6, 50]);
    }, 60_000);

    it("is the global in a test file's run", () => {
      const result = runE2ETestPipeline({
        sourceST: `VAR_GLOBAL g : INT := 5; END_VAR
FUNCTION_BLOCK B VAR g : INT := 50; END_VAR
METHOD PUBLIC M : INT VAR_EXTERNAL g : INT; END_VAR g := g + 1; M := g; END_METHOD
METHOD PUBLIC O : INT O := g; END_METHOD
END_FUNCTION_BLOCK`,
        testST: `TEST 'the global'
VAR b : B; END_VAR
ASSERT_EQ(b.M(), 6);
ASSERT_EQ(b.O(), 50);
END_TEST`,
        testFileName: "externals.st",
        isTestBuild: true,
      });
      expect(result.stdout).toContain("[PASS] the global");
      expect(result.exitCode).toBe(0);
    }, 60_000);
  });

  it("builds a list of STRUCTs beside a variable named as the STRUCT", () => {
    expect(
      values(`TYPE V : STRUCT x : INT; END_STRUCT; AV : ARRAY[1..2] OF V;
AD : ARRAY[1..2] OF V := [(x := 3), (x := 4)];
H : STRUCT v : INT; a : AV := [(x := 5), (x := 6)]; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_OUTPUT v : INT; a : AV := [(x := 1), (x := 2)]; END_VAR F := a[2].x; END_FUNCTION
FUNCTION_BLOCK B VAR v : INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT v : INT; a : AV := [(x := 9), (x := 10)]; END_VAR M := a[2].x; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR R : ARRAY[0..4] OF INT; v : INT := 1; a : AV := [(x := 7), (x := 8)]; d : AD; h : H; b : B; END_VAR
R[0] := a[2].x; R[1] := d[2].x; R[2] := h.a[1].x; R[3] := F(); R[4] := b.M(v := 1);
END_PROGRAM`),
    ).toEqual([8, 4, 5, 2, 10]);
  }, 60_000);

  describe("a bare THIS as an address", () => {
    /** The result of `body` in a METHOD of `b` (a = 11, c.a = 4), with `o` the address of `c`. */
    const self = (...bodies: string[]): string => `FUNCTION_BLOCK B
VAR a : INT := 4; e : INT := 6; END_VAR
METHOD PUBLIC Start a := 11; END_METHOD
${bodies
  .map(
    (body, i) => `METHOD PUBLIC M${i} : INT
VAR_INPUT o : POINTER TO B; END_VAR
VAR p : POINTER TO B; pi : POINTER TO INT; t : BOOL := TRUE; END_VAR
${body}
END_METHOD`,
  )
  .join("\n")}
END_FUNCTION_BLOCK
PROGRAM Main VAR R : ARRAY[0..${bodies.length - 1}] OF INT; END_VAR
VAR_TEMP b : B; c : B; END_VAR
${bodies.map((_, i) => `b.Start(); R[${i}] := b.M${i}(ADR(c));`).join("\n")}
END_PROGRAM`;

    it("copies, sets and compares the instance's memory", () => {
      const source = self(
        "MEMCPY(o, THIS, SIZEOF(THIS^)); M0 := o^.a; o^.a := 4;",
        "MEMMOVE(o, (THIS), SIZEOF(THIS^)); M1 := o^.a; o^.a := 4;",
        "MEMCPY(THIS, o, SIZEOF(THIS^)); M2 := a;",
        "M3 := SEL(MEMCMP(THIS, ADR(THIS^), SIZEOF(THIS^)) = 0, 0, 1);",
        "MEMCPY(o, THIS + 0, SIZEOF(THIS^)); M4 := o^.a; o^.a := 4;",
      );
      for (const options of [{}, { features: TWINCAT }]) {
        expect(values(source, options)).toEqual([11, 11, 4, 1, 11]);
      }
    }, 60_000);

    it("is selected beside a pointer", () => {
      expect(
        values(
          self(
            "p := SEL(t, o, THIS); M0 := p^.a;",
            "p := MUX(1, o, THIS); M1 := p^.a;",
            "p := SEL(t, o, ADR(THIS^)); M2 := p^.a;",
            "pi := ADR(e); pi := SEL(t, pi, ADR(THIS.a)); M3 := pi^;",
            "p := SEL(t, THIS, o); M4 := p^.a;",
          ),
        ),
      ).toEqual([11, 11, 11, 11, 4]);
    }, 60_000);
  });
});

describe("a bare THIS as an address", () => {
  const block = (body: string): string =>
    `FUNCTION_BLOCK B VAR a : INT; END_VAR
METHOD PUBLIC M : INT VAR_IN_OUT o : B; END_VAR ${body} END_METHOD
END_FUNCTION_BLOCK`;
  const DISPATCH = /overwrites its hidden dispatch data/;

  it("warns only of a write that breaks the instance", () => {
    const warnings = (body: string): string[] =>
      compile(block(body)).warnings.map((w) => w.message);
    expect(warnings("MEMSET(THIS, 0, SIZEOF(THIS^));")).toEqual([
      expect.stringMatching(DISPATCH),
    ]);
    expect(
      warnings("MEMCPY(ADR(o), THIS, SIZEOF(THIS^));").filter((w) =>
        DISPATCH.test(w),
      ),
    ).toEqual([]);
  });

  it("is refused in arithmetic without pointer_to", () => {
    for (const body of ["a := THIS + 1;", "a := 2 * THIS;"]) {
      expect(messages(block(body), { dialect: "iec-3" })).toEqual([
        expect.stringContaining("which arithmetic cannot take"),
      ]);
    }
  });
});
