// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of the values ARRAYs and STRUCTs take: subrange checks of initial
 * values, lists and copies, and the defaults of what an initializer omits.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const SETS: Array<[string, Record<string, unknown>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", { features: FEATURES }],
];

const library = (source: string): StlibArchive => {
  const built = compileStlib([{ fileName: "la.st", source }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
    stNamespace: "LA",
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
};

describe.skipIf(!hasGpp)("values of ARRAYs and STRUCTs (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-values-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  let programs = 0;
  const build = (
    source: string,
    mainCode: string,
    options: Record<string, unknown>,
  ): string => {
    const r = compile(source, { ...options, headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `values_${programs++}`,
      mainCode: `#include <iostream>\nint main() {\n${mainCode}\n}\n`,
    }).trim();
  };

  /** What each FUNCTION_BLOCK, built and run once, faults with ("ok" for none). */
  const faults = (
    source: string,
    blocks: readonly string[],
    options: Record<string, unknown> = {},
  ): string[] =>
    build(
      source,
      blocks
        .map(
          (b) =>
            `  try { strucpp::${b} f; f(); std::cout << "ok\\n"; } catch (const std::exception& e) { std::cout << e.what() << "\\n"; }`,
        )
        .join("\n"),
      options,
    ).split("\n");

  /** The elements of `r` after one run of PROGRAM Main. */
  const values = (
    source: string,
    options: Record<string, unknown> = {},
  ): string =>
    build(
      source,
      `  strucpp::Program_MAIN p; p.run();
  for (auto& v : p.R) std::cout << static_cast<long long>(v.get()) << " ";`,
      options,
    );

  const SUBRANGES = `TYPE SR : INT(1..5); SW : INT(1..9); S : STRUCT a : SR; b : ARRAY[0..1] OF SR; END_STRUCT;
T : ARRAY[0..1] OF SR; A : ARRAY[0..1] OF INT; END_TYPE
FUNCTION FL : INT VAR_INPUT n : INT; END_VAR VAR x : SR := n; END_VAR FL := x; END_FUNCTION
FUNCTION FO : INT VAR_OUTPUT q : INT; END_VAR q := 9; END_FUNCTION
FUNCTION FW : INT VAR_OUTPUT q : SW; END_VAR q := 9; END_FUNCTION
FUNCTION FA : A FA[0] := 1; FA[1] := 9; END_FUNCTION
`;
  const block = (name: string, vars: string, body = ""): string =>
    `FUNCTION_BLOCK ${name} VAR n : INT := 9; ${vars} END_VAR\n${body}\nEND_FUNCTION_BLOCK\n`;

  it.each(SETS)(
    "faults at an initial value outside its subrange (%s)",
    (_, options) => {
      const cases: Array<[string, string]> = [
        ["x : SR := n;", "X"],
        ["x : S := (a := n);", "X.A"],
        ["x : S := (b := [1, n]);", "X.B"],
        ["x : ARRAY[0..1] OF SR := [1, n];", "X"],
        ["x : ARRAY[0..1,0..1] OF SR := [[1, 1], [2, n]];", "X"],
        ["x : ARRAY[0..1] OF T := [[1, 1], [2, n]];", "X"],
        ["x : ARRAY[0..1] OF S := [(a := 1), (a := n)];", "X.A"],
        ["a : ARRAY[0..1] OF INT := [1, 9]; x : ARRAY[0..1] OF SR := a;", "X"],
        ["x, y : SR := (n);", "X, Y"],
      ];
      const source = cases.map(([vars], i) => block(`FB${i}`, vars)).join("");
      expect(
        faults(
          SUBRANGES +
            source +
            block("FBL", "r : INT;", "r := FL(9);") +
            block(
              "FBK",
              "m : INT := 3; x : SR := m; y : S := (a := m, b := [m]); z : ARRAY[0..1] OF SR := [m, m];",
            ),
          [...cases.map((_c, i) => `FB${i}`), "FBL", "FBK"],
          options,
        ),
      ).toEqual([
        ...cases.map(
          ([, name], i) =>
            `Value 9 outside 1..5 stored in ${name} in FB${i}, line ${7 + 3 * i}`,
        ),
        "Value 9 outside 1..5 stored in X in FL, line 3",
        "ok",
      ]);
    },
    180_000,
  );

  it.each(SETS)(
    "faults at a list, a captured output and a returned ARRAY (%s)",
    (_, options) => {
      const cases: Array<[string, string, string]> = [
        ["x : ARRAY[0..1] OF SR;", "x := [1, n];", "X"],
        ["x : S;", "x.b := ([1, n]);", "X.B"],
        ["x : SR;", "FO(q => x);", "X"],
        ["x : ARRAY[0..1] OF SR;", "FO(q => x[1]);", "X"],
        ["x : S;", "FW(q => x.a);", "X.A"],
        ["x : ARRAY[0..1] OF SR;", "x := FA();", "X"],
      ];
      const got = faults(
        SUBRANGES +
          cases.map(([v, body], i) => block(`FB${i}`, v, body)).join("") +
          block(
            "FBK",
            "m : INT := 3; x : ARRAY[0..1] OF SR; y : SR;",
            "x := [m, m]; x := x;",
          ),
        [...cases.map((_c, i) => `FB${i}`), "FBK"],
        options,
      );
      expect(got).toEqual([
        ...cases.map(
          ([, , name], i) =>
            `Value 9 outside 1..5 stored in ${name} in FB${i}, line ${8 + 3 * i}`,
        ),
        "ok",
      ]);
    },
    180_000,
  );

  it.each(SETS.filter(([name]) => name !== "iec-3"))(
    "faults at a copied in/out, a PROPERTY's SET and SEL (%s)",
    (_, options) => {
      const source = `${SUBRANGES}FUNCTION IO : INT VAR_IN_OUT q : INT; END_VAR q := 9; END_FUNCTION
FUNCTION IR : INT VAR_IN_OUT q : SR; END_VAR IR := q; END_FUNCTION
FUNCTION_BLOCK BR VAR_IN_OUT q : SR; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK P VAR m : INT; k : T; END_VAR
PROPERTY PS : SR GET PS := 1; END_GET SET m := PS; END_SET END_PROPERTY
PROPERTY PT : T GET PT := k; END_GET SET k := PT; END_SET END_PROPERTY
END_FUNCTION_BLOCK
${block("FB0", "x : SR;", "IO(q := x);")}${block("FB1", "", "IR(q := n);")}${block("FB2", "b : BR;", "b(q := n);")}
${block("FB3", "f : P;", "f.PS := n;")}${block("FB4", "f : P; a : A := [1, 9];", "f.PT := a;")}`;
      const got = faults(source, ["FB0", "FB1", "FB2", "FB3", "FB4"], options);
      expect(got.map((l) => l.replace(/ in \w+(\.\w+)?, line.*/, ""))).toEqual(
        ["X", "Q", "Q", "PS", "PT"].map(
          (name) => `Value 9 outside 1..5 stored in ${name}`,
        ),
      );
    },
    180_000,
  );

  it("faults for a library's subranges, blocks and FUNCTIONs", () => {
    const la =
      library(`TYPE LSR : INT(1..5); LS : STRUCT a : LSR; b : ARRAY[0..1] OF LSR; END_STRUCT; END_TYPE
FUNCTION LF : INT VAR_INPUT n : INT; END_VAR VAR x : LSR := n; END_VAR LF := x; END_FUNCTION
FUNCTION LO : INT VAR_OUTPUT q : INT; END_VAR q := 9; END_FUNCTION
FUNCTION_BLOCK LP VAR m : INT; END_VAR
PROPERTY P : LSR GET P := 1; END_GET SET m := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`);
    const got = faults(
      block("FB0", "x : LS := (a := n);") +
        block("FB1", "x : LS := (b := [n]);") +
        block("FB2", "x : ARRAY[0..1] OF LSR := [n];") +
        block("FB3", "x : LSR;", "LO(q => x);") +
        block("FB4", "f : LP;", "f.P := n;") +
        block("FB5", "r : INT;", "r := LF(9);"),
      ["FB0", "FB1", "FB2", "FB3", "FB4", "FB5"],
      { libraries: [la] },
    );
    expect(got.map((l) => l.replace(/ in \w+(\.\w+)?, line.*/, ""))).toEqual(
      ["X.A", "X.B", "X", "X", "P", "X"].map(
        (name) => `Value 9 outside 1..5 stored in ${name}`,
      ),
    );
  }, 180_000);

  it("faults in a test file's declarations and statements", () => {
    const { stdout } = runE2ETestPipeline({
      sourceST: SUBRANGES,
      testST: `TEST 'a' VAR n : INT := 9; x : SR := n; END_VAR ASSERT_EQ(1, 1); END_TEST
TEST 'b' VAR n : INT := 9; x : S := (a := n); END_VAR ASSERT_EQ(1, 1); END_TEST
TEST 'c' VAR n : INT := 9; x : ARRAY[0..1] OF SR := [n]; END_VAR ASSERT_EQ(1, 1); END_TEST
TEST 'd' VAR n : INT := 9; x : ARRAY[0..1] OF SR; END_VAR x := [1, n]; ASSERT_EQ(1, 1); END_TEST
TEST 'e' VAR x : SR; END_VAR FO(q => x); ASSERT_EQ(1, 1); END_TEST
TEST 'f' VAR n : INT := 3; x : ARRAY[0..1] OF SR := [n]; END_VAR ASSERT_EQ(x[0], 3); END_TEST
`,
      passSourceAst: true,
    });
    const name = (n: string, line: number): string =>
      `Value 9 outside 1..5 stored in ${n} in TEST, line ${line}`;
    expect(stdout).toContain(name("X", 1));
    expect(stdout).toContain(name("X.A", 2));
    expect(stdout).toContain(name("X", 3));
    expect(stdout).toContain(name("X", 4));
    expect(stdout).toContain(name("X", 5));
    expect(stdout).toContain("[PASS] f");
  }, 180_000);

  it("reads a returned REFERENCE TO and constants into subrange places", () => {
    expect(
      values(
        `${SUBRANGES}VAR_GLOBAL CONSTANT K : INT := 3; KS : SR := K; END_VAR
VAR_GLOBAL g : INT := 4; gs : SR := g; END_VAR
FUNCTION FR : REFERENCE TO INT FR REF= g; END_FUNCTION
PROGRAM Main
VAR x : SR := FR(); a : ARRAY[0..KS] OF SR := [FR(), 1]; r : ARRAY[0..4] OF INT; END_VAR
r[0] := x; r[1] := a[0]; r[2] := KS; r[3] := gs; r[4] := a[3];
END_PROGRAM
`,
      ),
    ).toBe("4 4 3 4 1");
  }, 180_000);
});
