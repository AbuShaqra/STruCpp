// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for HPR Venice Phase B2: globals sharing their TYPE/FB name build and
 * run, with type references and value/instance uses, directly and through a
 * library archive.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE E_step_init : (E_IDLE, E_RUN); END_TYPE
FUNCTION_BLOCK FB_HMI
VAR PUBLIC x : INT := 3; END_VAR
VAR_INPUT add : INT := 1; END_VAR
x := x + add;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_LogToFile
VAR PUBLIC y : INT := 4; END_VAR
METHOD Inc : INT
y := y + 1;
Inc := y;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : INT; b : BOOL; m : INT; END_VAR
GVL_Mode.e_step_init := E_step_init#E_RUN;
b := GVL_Mode.e_step_init = E_step_init#E_RUN;
fb_hmi(1);
GVL_System.fb_hmi(2);
m := fb_logToFile.Inc();
GVL_System.fb_logToFile.Inc();
r := GVL_Mode.e_step_init + GVL_System.fb_hmi.x + GVL_System.fb_logToFile.y;
END_PROGRAM`;

const GVL_MODE = `VAR_GLOBAL
e_step_init : E_step_init;
END_VAR`;
const GVL_SYSTEM = `VAR_GLOBAL
fb_hmi : FB_HMI;
fb_logToFile : FB_LogToFile;
END_VAR`;

const LIB = `TYPE E_step_init : (E_IDLE, E_RUN); END_TYPE
FUNCTION_BLOCK FB_HMI
VAR PUBLIC x : INT := 3; END_VAR
VAR_INPUT add : INT := 1; END_VAR
x := x + add;
END_FUNCTION_BLOCK
VAR_GLOBAL
  e_step_init : E_step_init;
  fb_hmi : FB_HMI;
END_VAR
FUNCTION LibBump : INT
fb_hmi.x := fb_hmi.x + 1;
LibBump := fb_hmi.x;
END_FUNCTION`;

const LIBRARY_PROGRAM = `PROGRAM Main
VAR e : E_step_init; f : FB_HMI; b : BOOL; r : INT; l : INT; END_VAR
e_step_init := E_step_init#E_RUN;
b := e_step_init = E_step_init#E_RUN;
fb_hmi(2);
l := LibBump();
e := e_step_init;
f := fb_hmi;
r := e_step_init + fb_hmi.x + l;
END_PROGRAM`;

describe.skipIf(!hasGpp)("HPR B2: global type/value names — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-hpr-b2-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs the three HPR patterns with type and value uses", () => {
    const r = compile(SOURCE, {
      headerFileName: "generated.hpp",
      fileName: "Main.st",
      features: ["+named_global_lists"],
      additionalSources: [
        {
          fileName: "GVL_Mode.st",
          source: GVL_MODE,
          globalListName: "GVL_Mode",
        },
        {
          fileName: "GVL_System.st",
          source: GVL_SYSTEM,
          globalListName: "GVL_System",
        },
      ],
    });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "hpr_b2_global_type_names",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.B.get() << " " << p.R.get() << " " << p.M.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("1 13 5");
  });

  it("runs a consumer using both a library's type and same-named global", () => {
    const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
      name: "hprb2",
      version: "1.0.0",
      namespace: "hprb2",
    });
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const r = compile(LIBRARY_PROGRAM, {
      headerFileName: "generated.hpp",
      libraries: [archive],
    });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "hpr_b2_library_global_type_names",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.B.get() << " " << p.R.get() << " " << p.L.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("1 13 6");
  });

  it("emits dependencies of same-named type/FB and global chunks", () => {
    const lib = compileStlib(
      [
        {
          source: `TYPE Inner : STRUCT v : INT := 5; END_STRUCT; END_TYPE
TYPE Outer : STRUCT i : Inner; END_STRUCT; END_TYPE
TYPE T1 : STRUCT n : INT := 9; END_STRUCT; END_TYPE
TYPE T2 : STRUCT a : T1; END_STRUCT; END_TYPE
TYPE T3 : STRUCT c : T2; END_STRUCT; END_TYPE
FUNCTION_BLOCK Base
VAR PUBLIC b : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_HMI EXTENDS Base
VAR PUBLIC h : INT := 3; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL
  outer : Outer;
  t3 : T3;
  fb_hmi : FB_HMI;
END_VAR`,
          fileName: "deps.st",
        },
      ],
      { name: "hprdeps", version: "1.0.0", namespace: "hprdeps" },
    );
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const r = compile(
      `PROGRAM Main
VAR o : Outer; h : FB_HMI; r : INT; END_VAR
outer.i.v := 11;
t3.c.a.n := 13;
fb_hmi.h := 17;
o := outer;
h := fb_hmi;
r := outer.i.v + t3.c.a.n + fb_hmi.h + fb_hmi.b;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [archive] },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("struct STRUCPP_MAY_ALIAS INNER");
    expect(r.headerCode).toContain("struct STRUCPP_MAY_ALIAS OUTER");
    expect(r.headerCode).toContain("struct STRUCPP_MAY_ALIAS T1");
    expect(r.headerCode).toContain("class BASE {");
    expect(r.headerCode).toContain("class FB_HMI : public BASE");
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "hpr_b2_dependency_chunks",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("48");
  });

  it("orders a global initializer after a same-named global it reads", () => {
    const lib = compileStlib(
      [
        {
          source: `TYPE T : INT; END_TYPE
FUNCTION Make : T
Make := 7;
END_FUNCTION
VAR_GLOBAL
  t : T := Make();
  b : T := t;
END_VAR`,
          fileName: "order.st",
        },
      ],
      { name: "hprord", version: "1.0.0", namespace: "hprord" },
    );
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const r = compile(`PROGRAM Main VAR x : INT; END_VAR x := b; END_PROGRAM`, {
      headerFileName: "generated.hpp",
      libraries: [archive],
    });
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("inline T T_ = MAKE();");
    expect(r.headerCode).toContain("inline T B = T_;");
    expect(r.headerCode.indexOf("inline T T_ = MAKE();")).toBeLessThan(
      r.headerCode.indexOf("inline T B = T_;"),
    );
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "hpr_b2_initializer_order",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.X.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("7");
  });

  it("runs an initializer typed literal beside same-named globals", () => {
    const r = compile(
      `TYPE T : (X, Y); END_TYPE
TYPE U : (A, B); END_TYPE
FUNCTION MakeTyped : T
MakeTyped := T#Y;
END_FUNCTION
FUNCTION MakeDot : U
MakeDot := U.A;
END_FUNCTION
VAR_GLOBAL
  t : T := MakeTyped();
  u : U := MakeDot();
END_VAR
PROGRAM Main
VAR b : BOOL; c : BOOL; END_VAR
b := t = T#Y;
c := u = U.A;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "hpr_b2_typed_literal_init",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.B.get() << p.C.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("11");
  });

  it("runs a runtime-colliding FB named like its global instance", () => {
    const r = compile(
      `FUNCTION_BLOCK Sub
VAR PUBLIC q : INT := 9; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL sub : Sub; END_VAR
PROGRAM Main
VAR f : Sub; r : INT; END_VAR
f := sub;
f();
r := sub.q + f.q;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("class SUB_ {");
    expect(r.headerCode).toContain("inline SUB_ SUB__{};");
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "hpr_b2_runtime_collision",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("18");
  });
});
