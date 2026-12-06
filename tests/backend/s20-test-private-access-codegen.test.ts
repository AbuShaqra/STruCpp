// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 56, code generation: a test build declares every method public
 * (other builds keep the declared C++ access), and `MAIN.x` in a test names
 * the header's shared instance when the project reaches MAIN by name, else
 * one instance the test main declares.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import {
  buildPOUInfoFromAST,
  generateTestMain,
} from "../../src/backend/test-main-gen.js";

const BLOCKS = `FUNCTION_BLOCK FB_A
VAR _x : INT := 5; END_VAR
METHOD PRIVATE Priv : INT
Priv := 6;
END_METHOD
METHOD PROTECTED Prot : INT
Prot := 7;
END_METHOD
METHOD Pub : INT
Pub := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR m : INT := 8; fa : FB_A; END_VAR
m := m;
END_PROGRAM
`;

/** The header's FB_A class, from its declaration to its end. */
function classOf(header: string): string {
  const start = header.indexOf("class FB_A");
  return header.slice(start, header.indexOf("};", start));
}

describe("S20 item 56: method access in the generated header", () => {
  it("keeps PRIVATE and PROTECTED in a build that is no test build", () => {
    const result = compile(BLOCKS, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const fb = classOf(result.headerCode);
    expect(fb).toMatch(/private:\n\s+virtual IEC_INT PRIV\(\);/);
    expect(fb).toMatch(/protected:\n\s+virtual IEC_INT PROT\(\);/);
  });

  it("declares every method public in a test build", () => {
    const result = compile(BLOCKS, {
      headerFileName: "generated.hpp",
      isTestBuild: true,
    });
    expect(result.errors).toEqual([]);
    const fb = classOf(result.headerCode);
    expect(fb).not.toContain("private:");
    expect(fb).not.toContain("protected:");
    expect(fb).toContain("virtual IEC_INT PRIV();");
    expect(fb).toContain("virtual IEC_INT PROT();");
  });
});

/** The test main for `test` against `source`. */
function testMainFor(
  source: string,
  test: string,
  features: string[] = [],
): string {
  const compiled = compile(source, {
    headerFileName: "generated.hpp",
    isTestBuild: true,
    features,
  });
  expect(compiled.errors.map((e) => e.message)).toEqual([]);
  const parsed = parseTestFile(test, "t.test.st", { features });
  expect(parsed.errors).toEqual([]);
  const { pous } = buildPOUInfoFromAST(compiled.ast!);
  return generateTestMain([parsed.testFile!], {
    headerFileName: "generated.hpp",
    pous,
    ast: compiled.ast!,
    isTestBuild: true,
  });
}

const TEST = `TEST 't'
VAR p : MAIN; END_VAR
MAIN.m := 9;
MAIN.fa._x := 1;
ASSERT_EQ(MAIN.fa.Priv(), 6);
ASSERT_EQ(p.m, 8);
END_TEST
`;

describe("S20 item 56: MAIN.x in a test main", () => {
  it("declares one instance of a program the project does not reach by name", () => {
    const code = testMainFor(BLOCKS, TEST);
    expect(code).toContain("inline Program_MAIN __test_program_MAIN;");
    expect(code).toContain("__test_program_MAIN.M = 9;");
    expect(code).toContain("__test_program_MAIN.FA._X = 1;");
    expect(code).toContain("__test_program_MAIN.FA.PRIV()");
    // `p : MAIN` stays an instance of its own
    expect(code).toContain("Program_MAIN P;");
    expect(code).not.toContain("__program_MAIN");
  });

  it("names the header's instance when the project reaches MAIN by name", () => {
    const code = testMainFor(
      `${BLOCKS}FUNCTION ReadM : INT
ReadM := MAIN.m;
END_FUNCTION
`,
      TEST,
      ["+program_methods"],
    );
    expect(code).toContain("__program_MAIN.M = 9;");
    expect(code).toContain("__program_MAIN.FA._X = 1;");
    expect(code).toContain("Program_MAIN& P = __program_MAIN;");
    expect(code).not.toContain("__test_program_MAIN");
  });

  it("binds the test main's instance to the CONFIGURATION globals it reaches", () => {
    const code = testMainFor(
      `PROGRAM MAIN
VAR_EXTERNAL g : INT; END_VAR
VAR m : INT; END_VAR
m := g;
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL g : INT := 4; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms);
PROGRAM inst WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION
`,
      `TEST 't'
MAIN.m := 2;
END_TEST
`,
    );
    expect(code).toMatch(
      /inline Program_MAIN __test_program_MAIN\(&strucpp::\w+\);/,
    );
  });
});
