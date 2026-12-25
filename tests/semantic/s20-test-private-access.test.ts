// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 56, analysis: a TEST, SETUP or TEARDOWN calls PRIVATE and
 * PROTECTED methods of the project's blocks (inherited ones included) and
 * reaches a PROGRAM's members by name (`MAIN.m`, `MAIN.fa._x`); a library
 * block's non-public methods and internals stay refused.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const LIB = `FUNCTION_BLOCK LibFB
VAR _n : INT := 2; END_VAR
METHOD PRIVATE LPriv : INT
LPriv := 1;
END_METHOD
METHOD PROTECTED LProt : INT
LProt := 1;
END_METHOD
METHOD PUBLIC LPub : INT
LPub := 1;
END_METHOD
METHOD INTERNAL LOwn : INT
LOwn := 1;
END_METHOD
END_FUNCTION_BLOCK`;

const SOURCE = `FUNCTION_BLOCK FB_Base
VAR _base : INT := 3; END_VAR
METHOD PROTECTED BaseProt : INT
BaseProt := _base + 10;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Inner
VAR _inner : INT := 4; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_A EXTENDS FB_Base
VAR _x : INT := 5; sub : FB_Inner; END_VAR
METHOD PRIVATE Priv : INT
Priv := 6;
END_METHOD
METHOD PROTECTED Prot : INT
Prot := 7;
END_METHOD
PROPERTY PRIVATE PP : INT
GET PP := _x; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_L EXTENDS LibFB
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR_EXTERNAL g : INT; END_VAR
VAR m : INT := 8; fa : FB_A; l : LibFB; END_VAR
m := g;
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL g : INT := 4; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms);
PROGRAM inst WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION`;

let archive: StlibArchive | undefined;
function library(): StlibArchive {
  if (archive === undefined) {
    const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
      name: "s20-56-lib",
      version: "1.0.0",
      namespace: "strucpp",
    });
    expect(lib.success).toBe(true);
    archive = lib.archive!;
  }
  return archive;
}

/** The messages analysis reports for `test` against SOURCE (and the library). */
function errorsOf(test: string, features: string[] = []): string[] {
  const result = compile(SOURCE, {
    headerFileName: "generated.hpp",
    libraries: [library()],
    features,
  });
  expect(result.errors).toEqual([]);
  const parsed = parseTestFile(test, "t.test.st", { features });
  expect(parsed.errors).toEqual([]);
  return analyzeTestFile(
    parsed.testFile!,
    result.symbolTables!,
    result.ast,
  ).errors.map((e) => `${e.line}:${e.column} ${e.message}`);
}

describe("S20 item 56: non-public methods in a test", () => {
  it("calls PRIVATE, PROTECTED and inherited PROTECTED methods", () => {
    expect(
      errorsOf(`TEST 'm'
VAR a : FB_A; END_VAR
ASSERT_EQ(a.Priv(), 6);
ASSERT_EQ(a.Prot(), 7);
ASSERT_EQ(a.BaseProt(), 13);
ASSERT_EQ(a.PP, 5);
ASSERT_EQ(a.sub._inner, 4);
END_TEST`),
    ).toEqual([]);
  });

  it("refuses a library block's PRIVATE and PROTECTED methods, also inherited", () => {
    expect(
      errorsOf(`TEST 'lib'
VAR l : LibFB; d : FB_L; n : INT; END_VAR
n := l.LPriv();
n := l.LProt() + d.LProt();
n := l.LPub() + d.LPub();
n := l.LOwn() + d.LOwn();
END_TEST`),
    ).toEqual([
      "3:6 Cannot call PRIVATE method 'LPriv' of library FUNCTION_BLOCK 'LibFB' from a test; a test calls only the PUBLIC methods of a library block",
      "4:6 Cannot call PROTECTED method 'LProt' of library FUNCTION_BLOCK 'LibFB' from a test; a test calls only the PUBLIC methods of a library block",
      "4:18 Cannot call PROTECTED method 'LProt' of library FUNCTION_BLOCK 'LibFB' from a test; a test calls only the PUBLIC methods of a library block",
      "6:6 Cannot call INTERNAL method 'LOwn' of library FUNCTION_BLOCK 'LibFB' from a test; a test calls only the PUBLIC methods of a library block",
      "6:17 Cannot call INTERNAL method 'LOwn' of library FUNCTION_BLOCK 'LibFB' from a test; a test calls only the PUBLIC methods of a library block",
    ]);
  });
});

describe("S20 item 56: a PROGRAM's members by name in a test", () => {
  it("reads and writes MAIN's members and their internals", () => {
    expect(
      errorsOf(`SETUP
MAIN.m := 1;
END_SETUP
TEARDOWN
MAIN.fa._x := 0;
END_TEARDOWN
TEST 'main'
ASSERT_EQ(MAIN.m, 1);
MAIN.m := 9;
MAIN.fa._x := 1;
MAIN.fa._base := 2;
ASSERT_EQ(MAIN.fa.sub._inner, 4);
ASSERT_EQ(MAIN.fa.Priv(), 6);
ASSERT_EQ(MAIN.fa.BaseProt(), 12);
END_TEST`),
    ).toEqual([]);
  });

  it("reads them with program_methods too", () => {
    expect(
      errorsOf(
        `TEST 'main'
MAIN.fa._x := 1;
ASSERT_EQ(MAIN.fa._x, 1);
ASSERT_EQ(MAIN.m, 8);
END_TEST`,
        ["+program_methods"],
      ),
    ).toEqual([]);
  });

  it("refuses an unknown member, a VAR_EXTERNAL and a library block's internals", () => {
    expect(
      errorsOf(`TEST 'errs'
VAR n : INT; END_VAR
n := MAIN.zz;
n := MAIN.g;
n := MAIN.l._n;
n := MAIN.l.LPriv();
END_TEST`),
    ).toEqual([
      "3:6 PROGRAM MAIN has no variable 'ZZ'",
      "4:6 'g' is a VAR_EXTERNAL of PROGRAM MAIN; a test names the global itself",
      "5:6 '_n' is an internal variable of FUNCTION_BLOCK 'LibFB' and cannot be accessed from outside",
      "6:13 Cannot call PRIVATE method 'LPriv' of library FUNCTION_BLOCK 'LibFB' from a test; a test calls only the PUBLIC methods of a library block",
    ]);
  });

  it("keeps the refusal of MAIN.m in the project's code without program_methods", () => {
    const result = compile(
      `PROGRAM MAIN
VAR m : INT; END_VAR
m := 1;
END_PROGRAM
FUNCTION F : INT
F := MAIN.m;
END_FUNCTION`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      "Cannot access members of program 'MAIN' directly — declare a variable of type 'MAIN' first.",
    ]);
  });
});
