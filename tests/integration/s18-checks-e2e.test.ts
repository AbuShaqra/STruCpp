// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch C and the two upstream conformance ports, built with g++ and run:
 * a METHOD's ARRAY result viewed by an ARRAY[*] input, an untyped bit constant
 * in arithmetic under --strict, LIMIT with MN > MX, a string literal wider than
 * 254, and the start-up fault text of a never-bound reference in an FB member's
 * initial value.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S18 batch C e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s18c-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const main = (field: string): string => `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.${field} << std::endl;
    return 0;
}
`;

  function run(
    source: string,
    field: string,
    options: Partial<CompileOptions> = {},
  ): string {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "s18c",
      mainCode: main(field),
    });
  }

  it("views a METHOD's ARRAY result while the call runs", () => {
    const out = run(
      `TYPE Arr : ARRAY[1..3] OF INT; END_TYPE
FUNCTION_BLOCK FB
METHOD M : Arr
  M[1] := 1; M[2] := 2; M[3] := 3;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
F := a[2];
END_FUNCTION
PROGRAM MAIN
VAR fb : FB; out : INT; END_VAR
out := F(fb.M());
END_PROGRAM`,
      "OUT",
    );
    expect(out).toBe("2");
  });

  it("computes an untyped bit constant in arithmetic under --strict", () => {
    const out = run(
      `PROGRAM MAIN
VAR d : DINT; out : DINT; END_VAR
d := 0;
out := (SHL(1, 4) OR 1) + d;
END_PROGRAM`,
      "OUT",
      { strict: true },
    );
    expect(out).toBe("17");
  });

  it("limits as MIN(MAX(IN, MN), MX) when MN > MX, same and mixed types", () => {
    const out = run(
      `PROGRAM MAIN
VAR mn : INT := 3; lo : INT := 0; hi : INT := 5; mxd : DINT := 1;
limLo, limHi : INT; limMix : DINT; out : LINT; END_VAR
limLo := LIMIT(mn, lo, mxd);
limHi := LIMIT(mn, hi, mxd);
limMix := LIMIT(mn, lo, mxd);
out := limLo * 100 + limHi * 10 + limMix;
END_PROGRAM`,
      "OUT",
    );
    expect(out).toBe("111");
  });

  it("sizes a string literal operand to the literal", () => {
    const long = "a".repeat(300);
    const z = "z".repeat(300);
    const out = run(
      `PROGRAM MAIN
VAR l, lc, lm : LINT; sv : STRING := 'abc'; out : LINT; END_VAR
l := LEN('${long}');
lc := LEN(CONCAT('${long}', 'x'));
lm := LEN(MAX('${z}', sv));
out := lc * 1000000 + lm * 1000 + l;
END_PROGRAM`,
      "OUT",
    );
    // The literal keeps its 300 chars beside a STRING(254) variable, where
    // the old cast to IEC_STRING cut it to 254 before the CONCAT / MAX.
    // 301 = 300 + 'x'; 300 = the longer 'z' literal winning the MAX.
    expect(out).toBe("301300300");
  });

  it("limits STRINGs as MIN(MAX(IN, MN), MX) when MN > MX", () => {
    const out = run(
      `PROGRAM MAIN
VAR out : BOOL; END_VAR
out := LIMIT('z', 'm', 'a') = 'a';
END_PROGRAM`,
      "OUT",
    );
    expect(out).toBe("1");
  });

  it("names a never-bound FB member reference as declared at start-up", () => {
    const result = compile(
      `FUNCTION_BLOCK Inner
VAR_OUTPUT v : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Outer
VAR_OUTPUT r : REFERENCE TO Inner; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : Outer; x : INT := f.r.v; END_VAR
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      expect.stringContaining("REFERENCE TO 'f.r'"),
    ]);
    expect(() =>
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s18c_ref",
        mainCode: `int main() { static strucpp::Program_MAIN p; p.run(); return 0; }`,
      }),
    ).toThrow(/Unbound REFERENCE TO f\.r in MAIN, line 8/);
  });
});
