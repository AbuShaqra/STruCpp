// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The feature var_stat: VAR_STAT variables keep their value between calls and
 * are one for all instances. Refusals, a library, and g++ runs.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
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

const errorsOf = (
  source: string,
  options: { features?: string[]; dialect?: string } = { features: FEATURES },
): string[] => compile(source, options).errors.map((e) => e.message);

const withFunction = (declarations: string, body = ""): string =>
  `VAR_GLOBAL g : INT; END_VAR
VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
FUNCTION H : INT
END_FUNCTION
FUNCTION F : INT
VAR_INPUT x : INT; END_VAR
${declarations}
${body}
END_FUNCTION
PROGRAM Main
F(1);
END_PROGRAM
`;

describe("VAR_STAT in the checker", () => {
  it.each([
    "VAR_STAT n : INT; END_VAR",
    "VAR_STAT n : INT := K + 2 * 3; END_VAR",
    "VAR_STAT CONSTANT n : INT := 4; END_VAR",
    "VAR_STAT n : INT; p : POINTER TO INT := ADR(n); END_VAR",
    "VAR_STAT a : ARRAY[0..2] OF INT := [1, 2, K]; END_VAR",
  ])("takes %s with var_stat only", (declarations) => {
    expect(errorsOf(withFunction(declarations))).toEqual([]);
    const needs = "VAR_STAT needs the feature var_stat";
    for (const options of [
      { features: FEATURES.filter((f) => f !== "+var_stat") },
      { dialect: "iec-3" },
      {},
    ]) {
      const errors = errorsOf(withFunction(declarations), options);
      expect(errors.some((e) => e.startsWith(needs))).toBe(true);
    }
  });

  it.each([
    ["x", "'x'"],
    ["g + 1", "'g'"],
    ["H()", "'H'"],
  ])("refuses the initial value %s", (value, part) => {
    expect(
      errorsOf(withFunction(`VAR_STAT n : INT := ${value}; END_VAR`)),
    ).toEqual([
      `The initial value of the VAR_STAT variable 'n' must be a constant: ${part} is not`,
    ]);
  });

  it("refuses RETAIN, a PROGRAM and an instance with FB_init", () => {
    expect(errorsOf(withFunction("VAR_STAT RETAIN n : INT; END_VAR"))).toEqual([
      "VAR_STAT cannot be RETAIN or PERSISTENT",
    ]);
    expect(
      errorsOf(
        "PROGRAM Main\nVAR_STAT n : INT; END_VAR\nn := 1;\nEND_PROGRAM\n",
      ),
    ).toEqual([
      "VAR_STAT is allowed only in a FUNCTION, a FUNCTION_BLOCK, a METHOD or a property accessor",
    ]);
    expect(
      errorsOf(`FUNCTION_BLOCK FA
METHOD FB_init : BOOL
VAR_INPUT bInitRetains, bInCopyCode : BOOL; k : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_STAT a : FA(k := 1); END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`),
    ).toEqual(["FB_init of 'a' is not supported yet: it is in VAR_STAT"]);
  });
});

const LIBRARY = `TYPE LA_S : STRUCT a : INT := 4; b : ARRAY[0..2] OF INT := [7, 8, 9]; END_STRUCT END_TYPE
FUNCTION LA_F : INT
VAR_STAT n : INT := 5; END_VAR
VAR_STAT CONSTANT K : INT := 2; END_VAR
VAR l : INT := n; END_VAR
n := n + K; LA_F := l;
END_FUNCTION
FUNCTION LA_Nx : INT
VAR_STAT i : INT; END_VAR
LA_Nx := i; i := i + 1;
END_FUNCTION
TYPE LA_E : INT (E0, E1, E2); END_TYPE
FUNCTION_BLOCK LA_T
VAR z : INT; END_VAR
z := z + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_B
VAR_STAT CONSTANT K : INT := 3; END_VAR
VAR_STAT n, m : INT := K; st : LA_S; p : POINTER TO INT := ADR(st.b[1]); f : LA_T; END_VAR
VAR_OUTPUT own : INT; pp : POINTER TO INT := ADR(own); END_VAR
VAR a : ARRAY[0..K] OF INT; END_VAR
METHOD Me : INT
VAR_STAT c : INT; END_VAR
c := c + 1; m := m + 1; Me := c;
END_METHOD
PROPERTY Q : INT
GET
VAR_STAT g : INT := 100; END_VAR
g := g + 1; Q := g;
END_GET
END_PROPERTY
n := n + 1; own := own + 1; pp^ := pp^ + 1; p^ := p^ + 1; a[K] := K;
END_FUNCTION_BLOCK
`;
const SOURCE = `FUNCTION_BLOCK BD EXTENDS LA_B
METHOD Z : INT
n := n + 10; Z := SUPER^.n + THIS^.m;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION IO : INT
VAR_IN_OUT x : LA_E; END_VAR
x := E2;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..10] OF INT; a, b : LA_B; c : LA_B; d : BD; ar : ARRAY[0..3] OF INT; END_VAR
r[0] := LA_F(); r[1] := LA_F(); r[2] := LA_F(); a(); b(); a(); c := a; b();
r[3] := d.Z(); r[4] := a.Me() * 10 + b.Me(); r[5] := a.Q; r[6] := b.Q; r[7] := d.Z(); r[8] := a.pp^ * 10 + c.pp^;
IO(ar[LA_Nx()]); r[9] := LA_Nx(); r[10] := ar[LA_Nx()] + LA_Nx();
END_PROGRAM
`;

describe.skipIf(!hasGpp)("VAR_STAT at run time (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-static-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(["in the sources", "in a library"])(
    "keeps the values between calls, one for all instances, %s",
    (where) => {
      const libraries: StlibArchive[] = [];
      if (where === "in a library") {
        const built = compileStlib([{ fileName: "LA.st", source: LIBRARY }], {
          name: "LA",
          version: "1.0.0",
          namespace: "la",
          features: FEATURES,
        });
        expect(built.errors).toEqual([]);
        libraries.push(
          loadStlibArchive(
            JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
          ),
        );
      }
      const r = compile(libraries.length > 0 ? SOURCE : LIBRARY + SOURCE, {
        features: FEATURES,
        headerFileName: "generated.hpp",
        libraries,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `static_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 11; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("5 7 9 20 12 101 102 32 44 1 3");
    },
    180_000,
  );
});
