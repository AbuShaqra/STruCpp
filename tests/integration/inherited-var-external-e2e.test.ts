// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A block reaches the CONFIGURATION globals its bases name in VAR_EXTERNAL
 * blocks: in its body, methods, actions, properties and initial values.
 * A method's own variable of the name hides the global. Through THIS, SUPER
 * or an instance a VAR_EXTERNAL is no member.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE S : STRUCT i : INT; w : WORD; END_STRUCT END_TYPE
FUNCTION_BLOCK FA
VAR_EXTERNAL en1 : BOOL; c : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
VAR_EXTERNAL st : S; arr : ARRAY[0..2] OF INT; rf : REFERENCE TO INT; END_VAR
VAR_EXTERNAL CONSTANT k : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FB
VAR_OUTPUT o : INT; q : BOOL; p2 : INT; rr : INT; z : INT; ini : INT := k; y : INT; h : INT; sl : INT; END_VAR
PROPERTY PR : INT
GET
PR := c + arr[1];
END_GET
SET
c := PR;
END_SET
END_PROPERTY
METHOD M : INT
c := c + 1; st.i := st.i + 1; st.w.3 := TRUE; M := c;
END_METHOD
METHOD H1 : INT
VAR c : INT := 7; rf : INT := 2; END_VAR
c := c + rf; H1 := c;
END_METHOD
ACTION AC
arr[c] := arr[c] + 5;
END_ACTION
IF en1 THEN o := 1; ELSE o := 2; END_IF;
q := NOT en1;
arr[1] := 3;
p2 := M() + PR;
rf := rf + 4; rr := rf;
z := SEL(en1, 5, 6) + k;
AC();
PR := 2;
h := H1();
FOR c := 1 TO 3 DO y := y + 1; END_FOR;
y := y*10 + c;
END_FUNCTION_BLOCK
PROGRAM PA
VAR_EXTERNAL c : INT; arr : ARRAY[0..2] OF INT; st : S; END_VAR
VAR f : FC; ar : INT; i : INT; w : WORD; END_VAR
f(); ar := arr[0]*100+arr[1]*10+arr[2]; i := st.i; w := st.w;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL en1 : BOOL; c : INT; st : S; arr : ARRAY[0..2] OF INT; g : INT := 1; rf : REFERENCE TO INT := REF(g); END_VAR
VAR_GLOBAL CONSTANT k : INT := 10; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
`;

describe.skipIf(!hasGpp)("inherited VAR_EXTERNAL — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-inhext-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("reads and writes the global", () => {
    const result = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "inherited_external",
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.IA.run();
    auto& p = cfg.IA;
    auto& f = p.F;
    std::cout << f.O.get() << " " << f.Q.get() << " " << f.P2.get() << " "
              << f.RR.get() << " " << f.Z.get() << " " << f.INI.get() << " "
              << f.Y.get() << " " << f.H.get() << " " << p.AR.get() << " "
              << p.I.get() << " " << p.W.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout.trim()).toBe("2 1 5 5 15 10 34 9 80 1 8");
  });
});

describe("VAR_EXTERNAL as a member", () => {
  for (const [form, owner] of [
    ["o := THIS.c;", "FA"],
    ["THIS.c := 3;", "FA"],
    ["o := SUPER.c;", "FA"],
    ["THIS.rf := 3;", "FB"],
  ] as const) {
    it(`refuses ${form}`, () => {
      const { errors } = compile(SOURCE.replace("arr[1] := 3;", form));
      expect(errors.map((e) => e.message)).toEqual([
        expect.stringContaining(
          `is a VAR_EXTERNAL of FUNCTION_BLOCK '${owner}': a global`,
        ),
      ]);
    });
  }
});
