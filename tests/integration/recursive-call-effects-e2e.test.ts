// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a call of a recursive FUNCTION or METHOD that writes nothing beyond
 * itself leaves the other arguments where they are; one that writes a global
 * anywhere in its cycle has the earlier arguments read first.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const DECLARATIONS = `VAR_GLOBAL gx : INT; END_VAR
FUNCTION_BLOCK Obj
VAR k : INT := 4; END_VAR
METHOD PUBLIC Own : INT VAR_INPUT n : INT; END_VAR
IF n <= 0 THEN Own := k; ELSE Own := Own(n - 1) + 1; END_IF;
END_METHOD
METHOD PUBLIC EvenR : INT VAR_INPUT n : INT; END_VAR
EvenR := k; IF n > 0 THEN EvenR := OddR(n - 1); END_IF;
END_METHOD
METHOD PUBLIC OddR : INT VAR_INPUT n : INT; END_VAR
OddR := 1; IF n > 0 THEN OddR := EvenR(n - 1); END_IF;
END_METHOD
METHOD PUBLIC EvenW : INT VAR_INPUT n : INT; END_VAR
IF n > 0 THEN EvenW := OddW(n - 1); END_IF;
END_METHOD
METHOD PUBLIC OddW : INT VAR_INPUT n : INT; END_VAR
IF n > 0 THEN OddW := EvenW(n - 1); END_IF; gx := gx + 1;
END_METHOD
METHOD PUBLIC Count : INT VAR_INPUT n : INT; END_VAR
IF n > 0 THEN Count := Count(n - 1); END_IF; k := k + 1; Count := k;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION RF : INT VAR_INPUT n : INT; END_VAR
IF n > 0 THEN RF := RF(n - 1) + 1; END_IF; END_FUNCTION
FUNCTION WF : INT VAR_INPUT n : INT; END_VAR
IF n > 0 THEN WF := WF(n - 1) + 1; END_IF; gx := gx + 1; END_FUNCTION
FUNCTION G : INT VAR_INPUT a : INT; b : INT; END_VAR
G := a * 100 + b; END_FUNCTION
`;

const program = (body: string): ReturnType<typeof compile> => {
  const result = compile(
    `${DECLARATIONS}PROGRAM Main
VAR o : Obj; r1 : INT; r2 : INT; r3 : INT; r4 : INT; r5 : INT; r6 : INT; END_VAR
${body}
END_PROGRAM`,
    { headerFileName: "generated.hpp" },
  );
  expect(result.errors).toEqual([]);
  return result;
};

describe("arguments beside a recursive call (codegen)", () => {
  it.each(["o.Own(3)", "o.EvenR(3)", "o.OddR(3)", "RF(3)"])(
    "reads the other argument in place: %s",
    (call) => {
      expect(program(`r1 := G(gx, ${call});`).cppCode).not.toContain(
        "iec_snapshot(",
      );
    },
  );

  it.each([
    "G(gx, o.EvenW(3))",
    "G(gx, o.OddW(3))",
    "G(gx, WF(3))",
    "G(o.k, o.Count(3))",
  ])("reads the other argument first: %s", (call) => {
    expect(program(`r1 := ${call};`).cppCode).toContain("iec_snapshot(");
  });

  // The verdict on a cycle does not depend on where it is entered first
  it("knows each body of a cycle whichever is called first", () => {
    const one = program("r1 := G(gx, o.OddW(3)); r2 := G(gx, o.EvenW(3));");
    const two = program("r1 := G(gx, o.EvenW(3)); r2 := G(gx, o.OddW(3));");
    for (const { cppCode } of [one, two]) {
      expect(cppCode.match(/iec_snapshot\(/g)).toHaveLength(2);
    }
  });
});

const MAIN = `#include <iostream>
#include "generated.hpp"
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  std::cout << p.R1 << " " << p.R2 << " " << p.R3 << " " << p.R4 << " "
            << p.R5 << " " << p.R6 << std::endl;
}
`;

describe.skipIf(!hasGpp)("arguments beside a recursive call (run)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-receff-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("evaluates the arguments left to right", () => {
    const result = program(`r1 := G(gx, o.Own(3)); r2 := G(gx, o.EvenW(3));
r3 := G(gx, WF(2)); r4 := G(gx, o.EvenR(2)); r5 := G(o.k, o.Count(1));
r6 := G(gx, RF(2));`);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode: MAIN,
      testName: "receff",
    });
    // gx: 0, 0, then 2 after EvenW(3), 5 after WF(2); k: 4
    expect(out).toBe("7 0 202 504 406 502");
  });
});
