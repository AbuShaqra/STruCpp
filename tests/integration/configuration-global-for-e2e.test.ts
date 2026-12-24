// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A FOR loop counts in the CONFIGURATION or RESOURCE global its control
 * variable names, through a VAR_EXTERNAL and through references bound to it.
 * A PROPERTY has no storage to count in and is refused.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const SOURCE = `TYPE SR : INT(0..20); END_TYPE
FUNCTION F : INT
VAR_EXTERNAL i : INT; END_VAR
FOR i := 1 TO 3 DO F := F + 1; END_FOR;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_EXTERNAL i : INT; END_VAR
VAR_IN_OUT x : INT; END_VAR
VAR_INPUT r : REFERENCE TO INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT
FOR i := 10 TO 1 BY -3 DO M := M + 1; END_FOR;
END_METHOD
ACTION A
FOR i := 1 TO 2 DO o := o + 1; END_FOR;
END_ACTION
o := 0;
FOR r := 1 TO 3 BY 1 DO o := o + 1; END_FOR;
FOR x := 1 TO 3 DO o := o + 1; END_FOR;
A();
END_FUNCTION_BLOCK
PROGRAM PA
VAR_EXTERNAL i : INT; s : SR; st : INT; rr : REFERENCE TO INT; u : USINT; END_VAR
VAR n : INT; k : INT; j : INT; m : INT; w : INT; b : FB; l : REFERENCE TO INT; END_VAR
FOR i := 1 TO 3 DO n := n + 1; END_FOR;
n := n * 10 + i;
FOR s := 1 TO 5 BY st DO k := k + 1; END_FOR;
k := k * 10 + s;
FOR rr := 2 TO 6 BY 2 DO j := j + 1; END_FOR;
j := j * 10 + rr;
m := F();
b(x := i, r := i);
m := m * 10 + b.o;
m := m * 10 + b.M();
l REF= i;
FOR u := 0 TO 4 DO
  FOR l := 1 TO 9 BY 1 DO w := w + 1; IF l = 2 THEN EXIT; END_IF; END_FOR;
END_FOR;
w := w * 10 + u;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL i : INT; s : SR; st : INT := 2; q : INT; rr : REFERENCE TO INT := REF(q); END_VAR
RESOURCE R ON PLC
VAR_GLOBAL RETAIN u : USINT; END_VAR
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
`;

describe.skipIf(!hasGpp)("FOR over a shared global — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-cfgfor-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("counts in the global", () => {
    const result = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "cfg_for",
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.IA.run();
    auto& p = cfg.IA;
    std::cout << p.N.get() << " " << p.K.get() << " " << p.J.get() << " "
              << p.M.get() << " " << p.W.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout.trim()).toBe("34 37 38 384 105");
  });

  it("counts in the global from a test file", () => {
    const run = runE2ETestPipeline({
      sourceST: SOURCE,
      testST: `TEST 'loop'
VAR n : INT; END_VAR
FOR i := 1 TO 3 DO n := n + 1; END_FOR
ASSERT_EQ(n, 3);
ASSERT_EQ(i, 4);
END_TEST
`,
      testFileName: "loop.st",
      passSourceAst: true,
    });
    expect(run.stdout).toContain("1 passed, 0 failed");
  });
});

describe("FOR over a PROPERTY", () => {
  const block = (body: string): string => `FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY PUBLIC X : INT
GET
FOR X := 1 TO 3 DO v := v; END_FOR
END_GET
SET
v := X;
END_SET
END_PROPERTY
METHOD PUBLIC T : INT
${body}
FOR X := 1 TO 3 DO T := T + 1; END_FOR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FA
VAR z : INT; END_VAR
z := 1;
END_FUNCTION_BLOCK
`;
  const messages = (source: string): string[] =>
    compile(source).errors.map((e) => e.message);

  it("is refused in the block and a derived one", () => {
    expect(messages(block(""))).toEqual([
      expect.stringContaining("FOR control variable 'X' is a PROPERTY"),
    ]);
    expect(
      messages(
        block("VAR X : INT; END_VAR").replace(
          "z := 1;",
          "FOR X := 1 TO 3 DO z := 1; END_FOR",
        ),
      ),
    ).toEqual([
      expect.stringContaining("FOR control variable 'X' is a PROPERTY"),
    ]);
  });

  it("is a variable where a local or the accessor's value has the name", () => {
    expect(messages(block("VAR X : INT; END_VAR"))).toEqual([]);
  });
});
