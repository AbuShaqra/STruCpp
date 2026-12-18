// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 150: a named `:=` assignment to a VAR_OUTPUT is refused,
 * while an output capture `=>` and a named input still compile and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const VALID = `FUNCTION AddOut : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT sum : INT; END_VAR
sum := a + 1;
AddOut := a;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_OUTPUT q : INT; END_VAR
METHOD M : INT
VAR_OUTPUT r : INT; END_VAR
r := 4;
M := r;
END_METHOD
q := 9;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; x, s, qv, mv, rv : INT; END_VAR
x := AddOut(a := 4, sum => s);
f(q => qv);
mv := f.M(r => rv);
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 150: VAR_OUTPUT capture — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-150-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("refuses := on an output and runs => captures and named inputs", () => {
    const bad = compile(
      `${VALID.replace("mv := f.M(r => rv);", "mv := f.M(r := 5);")}`,
      { headerFileName: "generated.hpp" },
    );
    expect(bad.errors.map((e) => e.message)).toEqual([
      "'r' is a VAR_OUTPUT: capture it with '=>'",
    ]);

    const r = compile(VALID, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "output_store",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.X.get() << " " << p.S.get() << " "
              << p.QV.get() << " " << p.MV.get() << " " << p.RV.get()
              << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("4 5 9 4 4");
  });
});
