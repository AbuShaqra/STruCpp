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

// A CONFIGURATION global is described at its storage, as ADR(n) takes it:
// a write through `pvalue` reaches it (it was a copy, review of item 95)
const SHARED = `
FUNCTION F_Set : DINT
VAR_INPUT a : ANY; END_VAR
VAR pd : POINTER TO DINT; END_VAR
pd := a.pvalue;
F_Set := pd^;
pd^ := 7;
END_FUNCTION
FUNCTION_BLOCK FB_Set
VAR_INPUT v : ANY; END_VAR
VAR_OUTPUT got : DINT; END_VAR
VAR pd : POINTER TO DINT; END_VAR
METHOD Put : DINT
VAR_INPUT a : ANY; END_VAR
VAR p2 : POINTER TO DINT; END_VAR
p2 := a.pvalue;
Put := p2^;
p2^ := 42;
END_METHOD
pd := v.pvalue;
got := pd^;
pd^ := 99;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL n : DINT; END_VAR
VAR fb : FB_Set; o1, o2, o3, o4, o5, o6 : DINT; END_VAR
fb(v := n);
o1 := fb.got;
o2 := n;
o3 := F_Set(n);
o4 := n;
o5 := fb.Put(a := n);
o6 := n;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL n : DINT := 5; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

const SHARED_MAIN = `
#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.INST.run();
    auto& p = cfg.INST;
    std::cout << p.O1.get() << " " << p.O2.get() << " " << p.O3.get() << " "
              << p.O4.get() << " " << p.O5.get() << " " << p.O6.get() << std::endl;
    return 0;
}
`;

// A library block reached only through a library global and a library
// STRUCT's field (review of item 95: the descriptor TYPE was missing)
const REACHED_LIBRARY = `
FUNCTION_BLOCK FB_L
VAR_INPUT v : ANY; END_VAR
VAR_OUTPUT sz : DINT; END_VAR
METHOD M : DINT
VAR_INPUT a : ANY; END_VAR
M := a.diSize;
END_METHOD
sz := v.diSize;
END_FUNCTION_BLOCK
TYPE S_L : STRUCT f : FB_L; END_STRUCT END_TYPE
VAR_GLOBAL gL : FB_L; END_VAR
`;

const REACHED_PROGRAM = `
PROGRAM Main
VAR s : S_L; l : LREAL; i : INT; z1, z2, z3, z4, z5 : DINT; END_VAR
gL(v := l);
z1 := gL.sz;
z2 := gL.M(a := i);
s.f(v := i);
z3 := s.f.sz;
z4 := s.f.M(l);
gL.v := i;
gL();
z5 := gL.sz;
END_PROGRAM
`;

const REACHED_MAIN = `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.Z1.get() << " " << p.Z2.get() << " " << p.Z3.get() << " "
              << p.Z4.get() << " " << p.Z5.get() << std::endl;
    return 0;
}
`;

// A REFERENCE TO is described at its referent, as ADR(r) takes it, not at a
// copy of its value (review of item 95; the FUNCTION path too)
const REFERENCED = `
FUNCTION FN_W : DINT
VAR_INPUT v : ANY; END_VAR
VAR pd : POINTER TO DINT; END_VAR
pd := v.pvalue;
pd^ := 77;
FN_W := v.diSize;
END_FUNCTION
FUNCTION_BLOCK FB_W
VAR_INPUT v : ANY; END_VAR
VAR pd : POINTER TO DINT; END_VAR
pd := v.pvalue;
pd^ := 99;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL t : DINT; END_VAR
VAR fb : FB_W; r : REFERENCE TO DINT; loc : DINT; r2 : REFERENCE TO DINT; z : DINT; END_VAR
r REF= t;
z := FN_W(r);
r2 REF= loc;
fb(v := r2);
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL t : DINT; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

const REFERENCED_MAIN = `
#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.INST.run();
    auto& p = cfg.INST;
    std::cout << strucpp::T.value.get() << " " << p.Z.get() << " "
              << p.LOC.get() << std::endl;
    return 0;
}
`;

// CASE label lists longer than eight tokens (review of item 95: they did not parse)
const LABEL_LISTS = `
TYPE MyE : (A1, B1, C1, D1); END_TYPE
FUNCTION F_Class : DINT
VAR_INPUT v : ANY; END_VAR
CASE v.typeclass OF
  __SYSTEM.TYPE_CLASS.TYPE_INT, __SYSTEM.TYPE_CLASS.TYPE_DINT: F_Class := 1;
  __SYSTEM.TYPE_CLASS.TYPE_REAL, __SYSTEM.TYPE_CLASS.TYPE_LREAL: F_Class := 2;
ELSE
  F_Class := 3;
END_CASE
END_FUNCTION
PROGRAM Main
VAR i : INT; l : LREAL; b : BOOL; e : MyE := MyE.C1; o1, o2, o3, o4 : DINT; END_VAR
o1 := F_Class(i);
o2 := F_Class(l);
o3 := F_Class(b);
CASE e OF
  MyE.A1, MyE.B1, MyE.C1: o4 := 10;
  MyE.D1: o4 := 20;
END_CASE
END_PROGRAM
`;

const LABEL_LISTS_MAIN = `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.O1.get() << " " << p.O2.get() << " " << p.O3.get() << " "
              << p.O4.get() << std::endl;
    return 0;
}
`;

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

    it("describes a CONFIGURATION global at its storage: a write through it reaches it", () => {
      const result = compile(SHARED, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      expect(result.cppCode).toContain(
        "FB.V = strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_DINT, N->value);",
      );
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_any_fb_inputs_shared",
        mainCode: SHARED_MAIN,
      });
      console.log(`ANY of a CONFIGURATION global: ${stdout}`);
      expect(stdout).toBe("5 99 99 7 7 42");
    });

    it("wraps the arguments of a library block reached through a library global or STRUCT", () => {
      const lib = compileStlib(
        [{ source: REACHED_LIBRARY, fileName: "reached.st" }],
        { name: "any-reached-lib", version: "1.0.0", namespace: "any_reached" },
      );
      expect(lib.errors).toEqual([]);
      const libDir = path.join(tempDir, "any-reached-lib");
      fs.mkdirSync(libDir, { recursive: true });
      fs.writeFileSync(
        path.join(libDir, "any-reached-lib.stlib"),
        JSON.stringify(lib.archive),
      );
      const result = compile(REACHED_PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: discoverStlibs(libDir),
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_any_fb_inputs_reached",
        mainCode: REACHED_MAIN,
      });
      console.log(`ANY of a reached library block: ${stdout}`);
      expect(stdout).toBe("8 2 2 8 2");
    });

    it("describes a REFERENCE TO at its referent: a write through it reaches the variable", () => {
      const result = compile(REFERENCED, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      expect(result.cppCode).not.toContain("iec_ref_read");
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_any_fb_inputs_reference",
        mainCode: REFERENCED_MAIN,
      });
      console.log(`ANY of a REFERENCE TO: ${stdout}`);
      expect(stdout).toBe("77 4 99");
    });

    it("runs CASE label lists of TYPE_CLASS values and of enumeration values", () => {
      const result = compile(LABEL_LISTS, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_any_fb_inputs_label_lists",
        mainCode: LABEL_LISTS_MAIN,
      });
      console.log(`CASE label lists: ${stdout}`);
      expect(stdout).toBe("1 2 3 10");
    });
  },
);
