// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a conversion function given an ARRAY (`DINT_TO_INT(a)`, `TO_LINT(a)`)
 * is refused, where it failed g++; under --strict an ARRAY[*] of another
 * element type names the element conversion. An ARRAY of DINT stored in an
 * ARRAY[*] OF INT narrows each element. Built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const VLA = `FUNCTION F : INT
VAR_IN_OUT x : ARRAY[*] OF INT; END_VAR
VAR_INPUT a : ARRAY[0..2] OF DINT; END_VAR
x := a;
F := x[0] + x[1] + x[2];
END_FUNCTION
PROGRAM Main
VAR b : ARRAY[0..2] OF INT; d : ARRAY[0..2] OF DINT := [100000, 2, 3]; r : INT; END_VAR
r := F(b, d);
END_PROGRAM`;

function errors(source: string, strict = false): string[] {
  return compile(source, strict ? { strict: true } : {}).errors.map(
    (e) => `${e.line}:${e.column}: ${e.message}`,
  );
}

describe("S20 item 32: conversions of an ARRAY", () => {
  it("refuses a conversion function given an ARRAY, in every mode", () => {
    const src = `TYPE TA : ARRAY[0..1] OF DINT; END_TYPE
FUNCTION G : INT
VAR_IN_OUT x : ARRAY[*] OF DINT; END_VAR
G := DINT_TO_INT(x);
END_FUNCTION
PROGRAM Main
VAR b : ARRAY[0..2] OF INT; d : ARRAY[0..2] OF DINT; e : ARRAY[0..2] OF LINT; i : INT; t : TA; END_VAR
b := DINT_TO_INT(d);
e := TO_LINT(d);
i := DINT_TO_INT(t);
i := DINT_TO_INT(d[1]);
END_PROGRAM
`;
    const expected = [
      "4:18: Argument 'IN' of 'DINT_TO_INT' is an ARRAY: a conversion takes one value; convert each element",
      "8:18: Argument 'IN' of 'DINT_TO_INT' is an ARRAY: a conversion takes one value; convert each element",
      "9:14: Argument 'IN' of 'TO_LINT' is an ARRAY: a conversion takes one value; convert each element",
      "10:18: Argument 'IN' of 'DINT_TO_INT' is an ARRAY: a conversion takes one value; convert each element",
    ];
    expect(errors(src).sort()).toEqual([...expected].sort());
    expect(errors(src, true).sort()).toEqual([...expected].sort());
  });

  it("refuses one through a pointer and of a library ARRAY type, once", () => {
    const lib = compileStlib(
      [
        {
          source: "TYPE LArr : ARRAY[1..3] OF DINT; END_TYPE",
          fileName: "l.st",
        },
      ],
      { name: "arrconv-lib", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.success).toBe(true);
    const r = compile(
      `PROGRAM Main
VAR a : LArr; i : INT; p : POINTER TO ARRAY[1..3] OF DINT; END_VAR
i := DINT_TO_INT(a);
i := DINT_TO_INT(p^);
END_PROGRAM`,
      { libraries: [lib.archive!] },
    );
    expect(r.errors.map((e) => `${e.line}:${e.column}: ${e.message}`)).toEqual([
      "3:18: Argument 'IN' of 'DINT_TO_INT' is an ARRAY: a conversion takes one value; convert each element",
      "4:18: Argument 'IN' of 'DINT_TO_INT' is an ARRAY: a conversion takes one value; convert each element",
    ]);
    const twice = errors(`PROGRAM Main
VAR a : ARRAY[1..3] OF DINT; i : INT; END_VAR
i := DINT_TO_INT(a, 1);
END_PROGRAM`);
    expect(twice).toHaveLength(1);
    expect(twice[0]).not.toMatch(/is an ARRAY/);
  });

  it("names the element conversion for an ARRAY[*] under --strict", () => {
    expect(errors(VLA, true)).toEqual([
      "4:6: Implicit conversion of each element from DINT to INT is not allowed; convert each element with DINT_TO_INT",
    ]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-arrconv-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("narrows each element into an ARRAY[*] OF INT, with a warning", () => {
      const result = compile(VLA, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      expect(result.warnings.map((w) => w.message)).toEqual([
        "Implicit narrowing conversion from DINT to INT",
      ]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_array_conversion",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R.get() << " " << p.B[0].get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("-31067 -31072");
    });
  });
});
