// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 111: test-file calls that failed g++: an FB held in a STRUCT
 * (positional, nested, through a REFERENCE TO), `MAIN.FBS[1](...)`, a test
 * variable named like its FB type apart from case (`g : G`), and a plain
 * value passed to a library FUNCTION's explicit `__SYSTEM.AnyType` input.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import {
  buildPOUInfoFromAST,
  generateTestMain,
} from "../../src/backend/test-main-gen.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const SOURCE = `FUNCTION_BLOCK P
VAR_INPUT v : DINT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := v + 1;
END_FUNCTION_BLOCK
TYPE ST : STRUCT p : P; END_STRUCT END_TYPE
TYPE NS : STRUCT inner : ST; END_STRUCT END_TYPE
FUNCTION_BLOCK G
VAR_INPUT v : DINT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := v + 2;
END_FUNCTION_BLOCK
PROGRAM Main
VAR fbs : ARRAY[0..1] OF P; p : P; st : ST; END_VAR
fbs[1](4);
END_PROGRAM
`;

function testMainFor(source: string, test: string): string {
  const compiled = compile(source, {
    headerFileName: "generated.hpp",
    isTestBuild: true,
  });
  expect(compiled.errors.map((e) => e.message)).toEqual([]);
  const parsed = parseTestFile(test, "t.test.st");
  expect(parsed.errors).toEqual([]);
  const { pous } = buildPOUInfoFromAST(compiled.ast!);
  return generateTestMain([parsed.testFile!], {
    headerFileName: "generated.hpp",
    pous,
    ast: compiled.ast!,
    isTestBuild: true,
  });
}

describe("S21 item 111: test-file calls", () => {
  it("binds and calls an FB held in a STRUCT, nested and through a reference", () => {
    const main = testMainFor(
      SOURCE,
      `TEST 't'
VAR sa : ARRAY[0..1] OF ST; ns : NS; st : ST; rp : REFERENCE TO ST; END_VAR
sa[1].p(4);
ns.inner.p(7);
rp REF= st;
rp.p(3);
END_TEST
`,
    );
    expect(main).toContain(".P_.V = 4;");
    expect(main).toContain(".P_();");
    expect(main).toContain("NS_.INNER.P_.V = 7;");
    expect(main).toContain("IEC_REFERENCE_TO<ST> RP;");
    expect(main).toMatch(/iec_ref\(RP, "RP",[^)]*\)\.P_\(\);/);
    expect(main).not.toContain(".P(4)");
    expect(main).not.toContain(".P(7)");
  });

  it("calls an FB array element of a PROGRAM named in the test", () => {
    const main = testMainFor(
      SOURCE,
      `TEST 't'
MAIN.FBS[1](5);
ASSERT_EQ(MAIN.FBS[1].O, 6);
END_TEST
`,
    );
    expect(main).toMatch(/iec_at\(__test_program_MAIN\.FBS, [^;]+\)\.V = 5;/);
    expect(main).toMatch(/iec_at\(__test_program_MAIN\.FBS, [^;]+\)\(\);/);
    expect(main).not.toMatch(/\bMAIN\(5\)/);
  });

  it("resolves an FB member of a reached PROGRAM's struct", () => {
    const main = testMainFor(
      SOURCE,
      `TEST 't'
MAIN.ST.P(7);
ASSERT_EQ(MAIN.ST.P.O, 8);
END_TEST
`,
    );
    expect(main).toMatch(/__test_program_MAIN\.ST_\.P_\.V = 7;/);
    expect(main).toMatch(/__test_program_MAIN\.ST_\.P_\(\);/);
    expect(main).not.toContain(".P(7)");
  });

  it("mangles a test variable named like its FB type apart from case", () => {
    const main = testMainFor(
      SOURCE,
      `TEST 't'
VAR g : G; h : G; a : ARRAY[0..1] OF G; r : REFERENCE TO G; END_VAR
g(3);
h(4);
a[1](5);
r REF= g;
r(6);
END_TEST
`,
    );
    expect(main).toContain("G G_;");
    expect(main).toContain("G H;");
    expect(main).toContain("G_.V = 3;");
    expect(main).toContain("G_.ENO = true;");
    expect(main).toContain("IEC_REFERENCE_TO<G> R;");
    expect(main).toContain("R.bind(G_);");
  });

  it("keeps mangled names distinct from other locals and in MOCK paths", () => {
    const main = testMainFor(
      SOURCE,
      `SETUP
VAR g : G; g_ : DINT; END_VAR
g(3);
g_ := 9;
END_SETUP
TEST 't'
VAR h : G; h_ : DINT; END_VAR
MOCK g;
g(4);
h(5);
h_ := 1;
MOCK_VERIFY_CALLED(g);
ASSERT_EQ(g.o, 6);
END_TEST
`,
    );
    expect(main).toMatch(/G G__;/);
    expect(main).toMatch(/IEC_DINT G_;/);
    expect(main).toContain("s.G__.__mocked_ = true;");
    expect(main).toContain("s.G__.__mock_state_.call_count");
    expect(main).toContain("G H;");
    expect(main).toContain("IEC_DINT H_;");
    expect(main).toContain("s.G__.V = 4;");
    expect(main).toContain("H.V = 5;");
    expect(main).toContain("H_ = 1;");
    expect(main).toContain("iec_snapshot(s.G__.O)");
  });

  it("refuses a plain value passed to a library FUNCTION's explicit descriptor input", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION LSYS : INT
VAR_INPUT d : __SYSTEM.AnyType; END_VAR
LSYS := DINT_TO_INT(d.diSize);
END_FUNCTION
`,
          fileName: "sys.st",
        },
      ],
      { name: "syslib", version: "1.0.0", namespace: "syslib" },
    );
    expect(lib.errors).toEqual([]);
    const libraries: StlibArchive[] = [lib.archive];
    const compiled = compile(
      `PROGRAM Main
VAR i : INT; END_VAR
i := 1;
END_PROGRAM
`,
      { isTestBuild: true, libraries },
    );
    expect(compiled.errors).toEqual([]);
    const parsed = parseTestFile(
      `TEST 't'
VAR r : INT; END_VAR
r := LSYS(1);
r := LSYS(d := 1);
END_TEST
`,
      "t.test.st",
    );
    expect(parsed.errors).toEqual([]);
    const errors = analyzeTestFile(
      parsed.testFile!,
      compiled.symbolTables!,
      compiled.ast,
    ).errors.map((e) => e.message);
    expect(errors).toEqual([
      "Passing a value to the input 'd' of type __SYSTEM.AnyType is not supported in a test file yet",
      "Passing a value to the input 'd' of type __SYSTEM.AnyType is not supported in a test file yet",
    ]);
    const aliasLib = compileStlib(
      [
        {
          source: `TYPE D : __SYSTEM.AnyType; END_TYPE
FUNCTION SSYS : INT
VAR_INPUT d : D; END_VAR
SSYS := DINT_TO_INT(d.diSize);
END_FUNCTION
`,
          fileName: "alias.st",
        },
      ],
      { name: "aliaslib", version: "1.0.0", namespace: "aliaslib" },
    );
    expect(aliasLib.errors).toEqual([]);
    const aliasLibraries: StlibArchive[] = [aliasLib.archive];
    const source = compile(
      `PROGRAM Main
VAR i : DINT; n : INT; END_VAR
n := SSYS(d := i);
END_PROGRAM
`,
      { isTestBuild: true, libraries: aliasLibraries },
    );
    expect(source.errors.map((e) => e.message)).toEqual([
      "Cannot pass a value of type DINT to input 'D', which takes a STRUCT",
    ]);
    const aliasCompiled = compile(
      `PROGRAM Main
VAR i : INT; END_VAR
i := 1;
END_PROGRAM
`,
      { isTestBuild: true, libraries: aliasLibraries },
    );
    expect(aliasCompiled.errors).toEqual([]);
    const aliasParsed = parseTestFile(
      `TEST 't'
VAR x : INT; r : INT; END_VAR
r := SSYS(d := x);
r := SSYS(x);
END_TEST
`,
      "t.test.st",
    );
    expect(aliasParsed.errors).toEqual([]);
    expect(
      analyzeTestFile(
        aliasParsed.testFile!,
        aliasCompiled.symbolTables!,
        aliasCompiled.ast,
      ).errors.map((e) => e.message),
    ).toEqual([
      "Passing a value to the input 'D' of type __SYSTEM.AnyType is not supported in a test file yet",
      "Passing a value to the input 'D' of type __SYSTEM.AnyType is not supported in a test file yet",
    ]);
    const own = compile(
      `FUNCTION SSYS : INT
VAR_INPUT d : __SYSTEM.AnyType; END_VAR
SSYS := DINT_TO_INT(d.diSize);
END_FUNCTION
PROGRAM Main
VAR a : __SYSTEM.AnyType; z : INT; END_VAR
z := SSYS(d := a);
END_PROGRAM
`,
      { isTestBuild: true },
    );
    expect(own.errors).toEqual([]);
    const ownParsed = parseTestFile(
      `TEST 't'
VAR x : INT; r : INT; END_VAR
r := SSYS(d := x);
r := SSYS(x);
END_TEST
`,
      "t.test.st",
    );
    expect(
      analyzeTestFile(
        ownParsed.testFile!,
        own.symbolTables!,
        own.ast,
      ).errors.map((e) => e.message),
    ).toEqual([
      "Passing a value to the input 'd' of type __SYSTEM.AnyType is not supported in a test file yet",
      "Passing a value to the input 'd' of type __SYSTEM.AnyType is not supported in a test file yet",
    ]);
  });
});
