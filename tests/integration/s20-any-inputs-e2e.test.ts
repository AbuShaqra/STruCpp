// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a FUNCTION with an ANY / ANY_NUM input receives the descriptor
 * `__SYSTEM.AnyType` of its argument (type class, address, size), from the
 * sources and from a compiled .stlib. Built with g++ and run: each call prints
 * the type class, the size and the value read through `pvalue`, for an INT,
 * an LREAL, a STRING(10), a DINT and a STRING(5) variable (a constant is
 * refused, user 2026-12-08: tests/semantic/s20-any-inputs.test.ts).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBRARY = `
FUNCTION F_Desc : STRING(80)
VAR_INPUT v : ANY; END_VAR
VAR
  pi : POINTER TO INT;
  pd : POINTER TO DINT;
  pr : POINTER TO LREAL;
  ps : POINTER TO STRING;
  txt : STRING(40);
END_VAR
CASE v.typeclass OF
  __SYSTEM.TYPE_CLASS.TYPE_INT: pi := v.pvalue; txt := INT_TO_STRING(pi^);
  __SYSTEM.TYPE_CLASS.TYPE_DINT: pd := v.pvalue; txt := DINT_TO_STRING(pd^);
  __SYSTEM.TYPE_CLASS.TYPE_LREAL: pr := v.pvalue; txt := LREAL_TO_STRING(pr^);
  __SYSTEM.TYPE_CLASS.TYPE_STRING: ps := v.pvalue; txt := ps^;
ELSE
  txt := '?';
END_CASE
F_Desc := CONCAT(CONCAT(DWORD_TO_STRING(TO_DWORD(v.typeclass)), ' '),
  CONCAT(CONCAT(DINT_TO_STRING(v.diSize), ' '), txt));
END_FUNCTION
FUNCTION F_Num : STRING(80)
VAR_INPUT n : ANY_NUM; END_VAR
F_Num := F_Desc(n);
END_FUNCTION
`;

const PROGRAM = `
PROGRAM Main
VAR
  i : INT := -7;
  l : LREAL := 2.5;
  s : STRING(10) := 'abc';
  k : DINT := 100000;
  s5 : STRING(5) := 'hello';
  o1, o2, o3, o4, o5 : STRING(80);
END_VAR
o1 := F_Desc(i);
o2 := F_Num(l);
o3 := F_Desc(v := s);
o4 := F_Num(k);
o5 := F_Desc(s5);
END_PROGRAM
`;

const MAIN = `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.O1.get().c_str() << "|" << p.O2.get().c_str() << "|"
              << p.O3.get().c_str() << "|" << p.O4.get().c_str() << "|"
              << p.O5.get().c_str() << std::endl;
    return 0;
}
`;

// TYPE_INT 7, TYPE_DINT 8, TYPE_LREAL 15, TYPE_STRING 16; a STRING(n) is n + 1 bytes
const EXPECTED = "7 2 -7|15 8 2.5|16 11 abc|8 4 100000|16 6 hello";

describe.skipIf(!hasGpp)("S20 item 93: ANY inputs, built and run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-any-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("passes each argument's descriptor to a FUNCTION of the sources", () => {
    const result = compile(LIBRARY + PROGRAM, {
      headerFileName: "generated.hpp",
    });
    expect(result.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "s20_any_inputs_source",
      mainCode: MAIN,
    });
    console.log(`ANY inputs (sources): ${stdout}`);
    expect(stdout).toBe(EXPECTED);
  });

  it("passes each argument's descriptor to a FUNCTION of a .stlib", () => {
    const lib = compileStlib([{ source: LIBRARY, fileName: "any.st" }], {
      name: "any-lib",
      version: "1.0.0",
      namespace: "any_lib",
    });
    expect(lib.errors).toEqual([]);
    expect(lib.success).toBe(true);
    const libDir = path.join(tempDir, "any-lib");
    fs.mkdirSync(libDir, { recursive: true });
    fs.writeFileSync(
      path.join(libDir, "any-lib.stlib"),
      JSON.stringify(lib.archive),
    );
    const result = compile(PROGRAM, {
      headerFileName: "generated.hpp",
      libraries: discoverStlibs(libDir),
    });
    expect(result.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "s20_any_inputs_stlib",
      mainCode: MAIN,
    });
    console.log(`ANY inputs (.stlib): ${stdout}`);
    expect(stdout).toBe(EXPECTED);
  });
});
