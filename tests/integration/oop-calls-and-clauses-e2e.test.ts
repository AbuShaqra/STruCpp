// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the forms beside the refused ones that must keep working: aliases of
 * blocks and INTERFACEs in EXTENDS and IMPLEMENTS, derived instances given to
 * a VAR_IN_OUT, named and positional METHOD arguments. g++ and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const BASE = `INTERFACE I
METHOD M : INT
VAR_INPUT a : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
VAR n : INT := 10; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT a : INT; END_VAR
n := n + a; M := n;
END_METHOD
METHOD PUBLIC O : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
O := a; q := a * 2;
END_METHOD
END_FUNCTION_BLOCK
TYPE TA : FA; TB : TA; TI : I; END_TYPE
FUNCTION Bump : INT
VAR_IN_OUT p : FA; END_VAR
Bump := p.M(1);
END_FUNCTION
FUNCTION Through : INT
VAR_IN_OUT p : I; END_VAR
Through := p.M(2);
END_FUNCTION
`;
const USE = `INTERFACE J EXTENDS TI
END_INTERFACE
FUNCTION_BLOCK FB EXTENDS TB
METHOD PUBLIC OVERRIDE M : INT
VAR_INPUT a : INT; END_VAR
M := SUPER.M(a) + 100; n := n + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC IMPLEMENTS J
METHOD PUBLIC M : INT
VAR_INPUT a : INT; END_VAR
M := a + 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FD IMPLEMENTS TI
METHOD PUBLIC ABSTRACT M : INT
VAR_INPUT a : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FE EXTENDS FD
METHOD PUBLIC OVERRIDE M : INT
VAR_INPUT a : INT; END_VAR
M := a + 50;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : FB; c : FC; e : FE; it : I; r1, r2, r3, r4, r5, r6, q1, q2 : INT; END_VAR
r1 := Bump(b);
r2 := Through(b);
it := c; r3 := it.M(1);
it := e; r4 := it.M(1);
r5 := b.O(3, q1);
r6 := b.O(q => q2, a := 4);
END_PROGRAM
`;

describe.skipIf(!hasGpp)("calls and clauses of blocks that build", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-oopclause-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    name: string,
    source: string,
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
strucpp::Program_MAIN p;
p.run();
${["R1", "R2", "R3", "R4", "R5", "R6", "Q1", "Q2"].map((v) => `std::cout << " " << static_cast<long long>(p.${v});`).join("\n")}
}
`,
    }).trim();
  };
  // n: 10+1 -> 111, then 12+2 -> 114
  const EXPECTED = "111 114 8 51 3 4 6 8";

  it("in one source", () => {
    expect(run("oopclause_src", BASE + USE)).toBe(EXPECTED);
  });

  it("with the base, its aliases and the INTERFACE in a library", () => {
    const built = compileStlib([{ source: BASE, fileName: "lib.st" }], {
      name: "lib",
      version: "1.0.0",
      namespace: "lib",
    });
    expect(built.errors).toEqual([]);
    const archive = loadStlibArchive(
      JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
    );
    expect(run("oopclause_lib", USE, [archive])).toBe(EXPECTED);
  });
});
