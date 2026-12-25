// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: an enumeration value of the sources named like a constant given beside
 * them (`globalConstants`, a library's): the bare name means the value everywhere.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const { features } = JSON.parse(
  fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
) as { features: string[] };

const library = compileStlib(
  [
    {
      source: `FUNCTION LF : INT
VAR_INPUT x : INT; END_VAR
LF := x + LCON;
END_FUNCTION`,
      fileName: "l.st",
    },
  ],
  {
    name: "lib1",
    version: "1.0.0",
    namespace: "lib1",
    globalConstants: { LCON: 7 },
  },
);

const SOURCE = `TYPE E : (Z, A, B, LCON, D0); S1 : STRUCT e : E := B; END_STRUCT; END_TYPE
FUNCTION F : E
VAR_INPUT e : E := LCON; END_VAR
F := B;
IF e = LCON THEN F := LCON; END_IF
END_FUNCTION
PROGRAM Main
VAR e1 : E := B; s : S1; ar : ARRAY[0..B] OF INT; r1, r2, r3, r5 : INT; r4 : DINT; END_VAR
IF e1 = B AND s.e = B THEN r1 := 1; END_IF
CASE e1 OF A..B: r2 := 1; LCON: r2 := 2; END_CASE
IF F() = LCON AND F(e := B) = B THEN r3 := 1; END_IF
r4 := UPPER_BOUND(ar, 1);
r5 := LF(1);
END_PROGRAM
`;

const SETS = [
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["the TwinCAT set", { features }],
] as const;

const build = (
  source: string,
  globalConstants: Record<string, number>,
  options: object = {},
) =>
  compile(source, {
    ...options,
    globalConstants,
    libraries: [library.archive],
    headerFileName: "generated.hpp",
  });

describe("an enumeration value named like a constant of the build", () => {
  it("builds the library", () => {
    expect(library.errors).toEqual([]);
  });

  it.each(SETS)("says that it hides the constant, in %s", (_, options) => {
    const r = build(SOURCE, { B: 5 }, options);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => `${w.line}: ${w.message}`)).toEqual([
      "1: 'B' is a value of E and a constant given for this build (-D); the sources mean E#B by it: rename one of them",
    ]);
  });

  it("says nothing of a library's constant", () => {
    const r = build(SOURCE, {});
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("is read as an enumeration in a check too", () => {
    const source = SOURCE.replace("e1 : E := B", "x : BOOL := B; e1 : E := B");
    expect(build(source, { B: 1 }).errors.map((e) => e.message)).toEqual(
      build(source, {}).errors.map((e) => e.message),
    );
  });

  it("leaves the constant to the sources when only a qualified name reaches the value", () => {
    const r = build(
      `{attribute 'qualified_only'}
TYPE E : (A, B); END_TYPE
PROGRAM Main
VAR e1 : E; x : DINT; END_VAR
e1 := E.B; x := B;
END_PROGRAM
`,
      { B: 5 },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.cppCode).toContain("(::B)");
  });
});

describe.skipIf(!hasGpp)("built with g++", () => {
  let dir: string;
  let pch: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enum-constants-"));
    pch = createPCH(dir);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it.each(
    SETS.flatMap(([set, options], i) => [
      [`${set}, a library's`, options, {}, 8, `l${i}`] as const,
      [`${set}, given`, options, { B: 5, LCON: 9 }, 10, `g${i}`] as const,
    ]),
  )("runs in %s", (_, options, given, sum, testName) => {
    const r = build(SOURCE, given, options);
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << m.R1.get() << m.R2.get() << m.R3.get() << m.R4.get() << " "
            << m.R5.get() << std::endl;
}
`,
      testName,
    });
    expect(out.trim()).toBe(`1112 ${sum}`);
  });
});
