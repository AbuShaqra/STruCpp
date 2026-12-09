// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: an ANY input of a FUNCTION_BLOCK and of a METHOD (an INTERFACE's
 * too) receives the descriptor `__SYSTEM.AnyType` of its argument, from the
 * sources and from a compiled .stlib. Built with g++ and run: each result
 * prints the type class, the size and the value read through `pvalue`. The
 * instance keeps the descriptor, which points at the caller's variable, until
 * the next call or store sets it. A derived block reads the input it inherits.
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
INTERFACE I_Show
METHOD Show : STRING(80)
VAR_INPUT a : ANY; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Desc IMPLEMENTS I_Show
VAR_INPUT v : ANY; END_VAR
VAR_OUTPUT txt : STRING(80); END_VAR
METHOD Show : STRING(80)
VAR_INPUT a : ANY; END_VAR
VAR
  pi : POINTER TO INT;
  pd : POINTER TO DINT;
  pr : POINTER TO LREAL;
  ps : POINTER TO STRING;
  t : STRING(40);
END_VAR
CASE a.typeclass OF
  __SYSTEM.TYPE_CLASS.TYPE_INT: pi := a.pvalue; t := INT_TO_STRING(pi^);
  __SYSTEM.TYPE_CLASS.TYPE_DINT: pd := a.pvalue; t := DINT_TO_STRING(pd^);
  __SYSTEM.TYPE_CLASS.TYPE_LREAL: pr := a.pvalue; t := LREAL_TO_STRING(pr^);
  __SYSTEM.TYPE_CLASS.TYPE_STRING: ps := a.pvalue; t := ps^;
ELSE
  t := '?';
END_CASE
Show := CONCAT(CONCAT(DWORD_TO_STRING(TO_DWORD(a.typeclass)), ' '),
  CONCAT(CONCAT(DINT_TO_STRING(a.diSize), ' '), t));
END_METHOD
txt := Show(v);
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Num
VAR_INPUT n : ANY_NUM; END_VAR
VAR_OUTPUT size : DINT; END_VAR
METHOD Twice : DINT
VAR_INPUT k : ANY_INT; END_VAR
Twice := k.diSize * 2;
END_METHOD
size := n.diSize;
END_FUNCTION_BLOCK
`;

const PROGRAM = `
FUNCTION_BLOCK FB_Der EXTENDS FB_Desc
txt := CONCAT('d ', Show(v));
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  fb : FB_Desc;
  d : FB_Der;
  nb : FB_Num;
  it : I_Show;
  i : INT := -7;
  l : LREAL := 2.5;
  s : STRING(10) := 'abc';
  k : DINT := 100000;
  s5 : STRING(5) := 'hello';
  o1, o2, o3, o4, o5, o6 : STRING(80);
  z1, z2 : DINT;
END_VAR
fb(v := i);
o1 := fb.txt;
fb.v := l;
fb();
o2 := fb.txt;
o3 := fb.Show(a := s);
it := fb;
o4 := it.Show(k);
d(v := s5);
o5 := d.txt;
l := 7.5;
fb();
o6 := fb.txt;
nb(n := l);
z1 := nb.size;
z2 := nb.Twice(k := i);
END_PROGRAM
`;

const MAIN = `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.O1.get().c_str() << "|" << p.O2.get().c_str() << "|"
              << p.O3.get().c_str() << "|" << p.O4.get().c_str() << "|"
              << p.O5.get().c_str() << "|" << p.O6.get().c_str() << "|"
              << p.Z1.get() << "|" << p.Z2.get() << std::endl;
    return 0;
}
`;

// TYPE_INT 7, TYPE_DINT 8, TYPE_LREAL 15, TYPE_STRING 16; a STRING(n) is n + 1
// bytes. o6: the instance still describes `l`, which the program changed.
const EXPECTED =
  "7 2 -7|15 8 2.5|16 11 abc|8 4 100000|d 16 6 hello|15 8 7.5|8|4";

describe.skipIf(!hasGpp)(
  "S20 item 95: ANY inputs of FBs and METHODs, built and run",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-anyfb-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("passes each argument's descriptor to an FB and a METHOD of the sources", () => {
      const result = compile(LIBRARY + PROGRAM, {
        headerFileName: "generated.hpp",
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_any_fb_inputs_source",
        mainCode: MAIN,
      });
      console.log(`ANY FB inputs (sources): ${stdout}`);
      expect(stdout).toBe(EXPECTED);
    });

    it("passes each argument's descriptor to an FB and a METHOD of a .stlib", () => {
      const lib = compileStlib([{ source: LIBRARY, fileName: "anyfb.st" }], {
        name: "any-fb-lib",
        version: "1.0.0",
        namespace: "any_fb_lib",
      });
      expect(lib.errors).toEqual([]);
      expect(lib.success).toBe(true);
      expect(lib.archive.formatVersion).toBe(3);
      const libDir = path.join(tempDir, "any-fb-lib");
      fs.mkdirSync(libDir, { recursive: true });
      fs.writeFileSync(
        path.join(libDir, "any-fb-lib.stlib"),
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
        testName: "s20_any_fb_inputs_stlib",
        mainCode: MAIN,
      });
      console.log(`ANY FB inputs (.stlib): ${stdout}`);
      expect(stdout).toBe(EXPECTED);
    });
  },
);
