// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 160: variables, properties and methods named Task, Ref
 * and OVERRIDE, an INTERNAL method, and REF() beside names that hide it in
 * generated C++ build and run with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK FB
VAR PUBLIC xTask : INT; xRef : INT; xOverride : INT; Ref : INT; END_VAR
PROPERTY Task : INT
GET Task := xTask; END_GET
SET xTask := Task; END_SET
END_PROPERTY
PROPERTY OVERRIDE : INT
GET OVERRIDE := xOverride; END_GET
SET xOverride := OVERRIDE; END_SET
END_PROPERTY
METHOD INTERNAL Sum : INT
Sum := xTask + xRef + xOverride + Ref;
END_METHOD
METHOD PUBLIC CallSum : INT
CallSum := Sum();
END_METHOD
METHOD Ref : INT
Ref := 6;
END_METHOD
METHOD LocalRefValue : INT
VAR local : INT; r : REF_TO INT; END_VAR
local := xRef;
r := REF(local);
LocalRefValue := r^;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; Task : INT; Ref : INT; OVERRIDE : INT; p : REF_TO INT; w : INT; out : INT; END_VAR
Task := 1; Ref := 2; OVERRIDE := 3;
fb.Task := 4; fb.xRef := 5; fb.xOverride := 6; fb.Ref := 7;
w := 8; p := REF(w);
out := fb.CallSum() + fb.Task + fb.Ref() + fb.LocalRefValue() + p^ + Task + Ref + OVERRIDE;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 160: keyword names and METHOD INTERNAL — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-160-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs a program using contextual names, REF() and an INTERNAL method", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "keyword_names_method_internal",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("51");
    });

    it("runs calls to a FUNCTION and an own METHOD named Ref", () => {
      const source = `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 2;
END_FUNCTION
FUNCTION_BLOCK F
VAR PUBLIC n : INT; END_VAR
METHOD Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a + n;
END_METHOD
METHOD PUBLIC Use : INT
VAR local : INT; END_VAR
local := 4;
Use := Ref(local) + Ref(local + 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : F; x : INT; w : INT; END_VAR
x := 5;
f.n := 3;
w := Ref(x) + Ref(x + 1) + f.Use();
END_PROGRAM
`;
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "ref_named_callables",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.W.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("37");
    });

    it("calls an inherited METHOD named Ref when the base FB is C++-renamed", () => {
      const source = `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_FUNCTION
FUNCTION_BLOCK ABS
VAR n : INT := 3; END_VAR
METHOD Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a + n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS ABS
METHOD PUBLIC Use : INT
VAR local : INT; END_VAR
local := 1;
Use := Ref(local);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; w : INT; END_VAR
w := d.Use() + Ref(2);
END_PROGRAM
`;
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "inherited_ref_renamed_base",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.W.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("24");
    });

    it("calls an own METHOD named Ref from a property getter", () => {
      const source = `FUNCTION_BLOCK FB
VAR n : INT := 2; x : INT; END_VAR
METHOD Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_METHOD
PROPERTY P : INT
GET P := Ref(n); END_GET
SET x := Ref(P); END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; w : INT; END_VAR
fb.P := 3;
w := fb.P;
END_PROGRAM
`;
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "ref_property_getter",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.W.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("20");
    });

    it("invokes FB instances named Ref even when a FUNCTION Ref exists", () => {
      const source = `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_FUNCTION
FUNCTION_BLOCK Sub
VAR PUBLIC y : INT; END_VAR
y := y + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR Ref : Sub; END_VAR
METHOD PUBLIC Use : INT
Ref();
Use := Ref.y + 100;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR Ref : Sub; h : Holder; w : INT; END_VAR
Ref();
w := Ref.y + h.Use();
END_PROGRAM
`;
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "ref_fb_instance",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.W.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("102");
    });

    it("lowers a property getter calling a REFERENCE TO function", () => {
      const source = `FUNCTION Ref : INT
VAR_INPUT a : REFERENCE TO INT; END_VAR
Ref := a;
END_FUNCTION
FUNCTION_BLOCK FB
VAR PUBLIC x : INT := 5; END_VAR
PROPERTY P : INT
GET P := Ref(x); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; w : INT; END_VAR
w := f.P;
END_PROGRAM
`;
      const r = compile(source, {
        headerFileName: "generated.hpp",
        features: ["+reference_to"],
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "ref_reference_to_getter",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.W.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("5");
    });

    it("runs a test file calling a FUNCTION named Ref", () => {
      const { stdout, exitCode } = runE2ETestPipeline({
        sourceST: `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 2;
END_FUNCTION
FUNCTION_BLOCK Sub
VAR PUBLIC y : INT; END_VAR
y := y + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT; END_VAR
x := 1;
END_PROGRAM
`,
        testST: `TEST 'ref'
VAR x : INT; w : INT; END_VAR
x := 4;
w := Ref(x);
ASSERT_EQ(w, 8);
END_TEST
TEST 'fb_ref'
VAR Ref : Sub; END_VAR
Ref();
ASSERT_EQ(Ref.y, 1);
END_TEST
TEST 'scalar_ref'
VAR Ref : INT; x : INT; w : INT; END_VAR
Ref := 3;
x := 2;
w := Ref(x);
ASSERT_EQ(w, 4);
END_TEST
`,
        passSourceAst: true,
      });
      expect(exitCode).toBe(0);
      expect(stdout).toContain("[PASS] ref");
      expect(stdout).toContain("[PASS] fb_ref");
      expect(stdout).toContain("[PASS] scalar_ref");
    });
  },
);
