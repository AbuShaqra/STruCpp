// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: uses of a `REFERENCE TO` member a base FB declares that failed g++
 * where an own reference built — a method call `rf.M(5)`, an FB call
 * `rf(i := 21)`, a VAR_IN_OUT argument `tk.Take(t := rf)`, `CONCAT(rstr, 'b')`
 * of a REFERENCE TO STRING, and a library base's private `VAR rp` — now reach
 * the bound object, for an in-unit or a library base. `SUPER^.rf.P` is kept
 * as a guard.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BASES = `FUNCTION_BLOCK LocFB
VAR_INPUT i : INT; END_VAR
VAR v : INT; END_VAR
PROPERTY P : INT
GET P := v; END_GET
SET v := P; END_SET
END_PROPERTY
METHOD M : INT
VAR_INPUT k : INT; END_VAR
v := v + k;
M := v;
END_METHOD
v := v + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Taker
METHOD Take : INT
VAR_IN_OUT t : LocFB; END_VAR
t.P := t.P + 100;
Take := t.P;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base0
VAR_INPUT rf : REFERENCE TO LocFB; rstr : REFERENCE TO STRING; END_VAR
VAR rp : REFERENCE TO LocFB; END_VAR
END_FUNCTION_BLOCK`;

const derived = (body: string): string => `FUNCTION_BLOCK D EXTENDS Base0
VAR_OUTPUT o : INT; END_VAR
VAR tk : Taker; s : STRING; END_VAR
${body}
END_FUNCTION_BLOCK
PROGRAM Main
VAR l : LocFB; st : STRING := 'a'; d : D; r : INT; END_VAR
d.rf REF= l;
d.rstr REF= st;
d();
r := d.o;
END_PROGRAM`;

const CASES: Array<[string, string, string]> = [
  ["a method call", "o := rf.M(5);", "5"],
  ["an FB call", "rf(i := 21);\no := rf.P;", "21"],
  ["a VAR_IN_OUT argument", "o := tk.Take(t := rf);", "100"],
  ["CONCAT of a REFERENCE TO STRING", "s := CONCAT(rstr, 'b');\no := LEN(s);", "2"],
  ["a base's private VAR", "rp REF= rf;\nrp.P := 3;\no := rp.P;", "3"],
  ["SUPER^.rf.P", "SUPER^.rf.P := 6;\no := rf.P;", "6"],
];

const MAIN = `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R.get() << std::endl;
    return 0;
}
`;

describe("S20 item 51: uses of an inherited REFERENCE TO", () => {
  it("wraps the inherited reference as an own one", () => {
    const result = compile(`${BASES}\n${derived("o := rf.M(5);")}`);
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toMatch(/iec_ref\(RF, "rf", [^)]*\)\)?\.M\(5\)/);
    expect(result.cppCode).not.toMatch(/\bRF\.M\(5\)/);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    let archive: StlibArchive;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-inhuses-"));
      pchPath = createPCH(tempDir);
      const lib = compileStlib([{ source: BASES, fileName: "lib.st" }], {
        name: "lb",
        version: "1.0.0",
        namespace: "lb",
      });
      expect(lib.errors).toEqual([]);
      archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const run = (
      source: string,
      name: string,
      libraries: StlibArchive[],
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
        mainCode: MAIN,
      });
    };

    it.each(CASES)("%s, base in the unit", (_name, body, expected) => {
      const id = `s20_inhuses_unit_${CASES.findIndex((c) => c[1] === body)}`;
      expect(run(`${BASES}\n${derived(body)}`, id, [])).toBe(expected);
    });

    it.each(CASES)("%s, base in a library", (_name, body, expected) => {
      const id = `s20_inhuses_lib_${CASES.findIndex((c) => c[1] === body)}`;
      expect(run(derived(body), id, [archive])).toBe(expected);
    });
  });
});
