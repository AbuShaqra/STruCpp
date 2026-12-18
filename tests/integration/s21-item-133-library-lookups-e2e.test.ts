// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S21 item 133): the same library in two `-L` folders builds once; a
 * library TIME array alias/nested default runs with LTIME elements converted;
 * a library base found through a shadowing archive keeps its member C++ names;
 * a test file wraps an inherited library METHOD's ANY input.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
    stNamespace: name,
    dependencies,
  });
  expect(r.errors).toEqual([]);
  return r.archive;
};

describe.skipIf(!hasGpp)("S21 item 133: library lookups and archives", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-133-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    names: string[],
    options: { libraries?: StlibArchive[]; features?: string[] } = {},
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: options.libraries ?? [],
      features: options.features ?? [],
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s21_133_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${names.map((m) => `(long long)p.${m}`).join(` << " " << `)} << std::endl;
    return 0;
}
`,
    });
  };

  it("builds a library present in two folders once", () => {
    const dir = fs.mkdtempSync(path.join(tempDir, "dup-"));
    const src = path.join(dir, "dup.st");
    fs.writeFileSync(
      src,
      `FUNCTION F_ADD : INT
VAR_INPUT a : INT; b : INT; END_VAR
F_ADD := a + b;
END_FUNCTION
`,
    );
    const one = path.join(dir, "one");
    const two = path.join(dir, "two");
    fs.mkdirSync(one);
    fs.mkdirSync(two);
    const built = spawnSync(
      "node",
      [
        CLI_PATH,
        "--compile-lib",
        src,
        "-o",
        one,
        "--lib-name",
        "dup",
        "--no-default-libs",
      ],
      { encoding: "utf-8", timeout: 300000 },
    );
    expect(built.stderr).toBe("");
    expect(built.status).toBe(0);
    fs.copyFileSync(path.join(one, "dup.stlib"), path.join(two, "dup.stlib"));
    const main = path.join(dir, "main.st");
    const tests = path.join(dir, "main.test.st");
    fs.writeFileSync(
      main,
      `PROGRAM Main
VAR r : INT; END_VAR
r := F_ADD(1, 2);
END_PROGRAM
`,
    );
    fs.writeFileSync(
      tests,
      `TEST 'duplicate library loads once'
VAR m : Main; END_VAR
m();
ASSERT_EQ(m.r, 3);
END_TEST
`,
    );
    const tested = spawnSync(
      "node",
      [
        CLI_PATH,
        main,
        "--no-default-libs",
        "-L",
        one,
        "-L",
        two,
        "--test",
        tests,
        "--json",
      ],
      { encoding: "utf-8", timeout: 300000 },
    );
    const report = JSON.parse(tested.stdout) as {
      diagnostics: Array<{ message: string }>;
      files: Array<{ tests: Array<{ name: string; status: string }> }>;
    };
    expect(report.diagnostics).toEqual([]);
    expect(
      report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
    ).toEqual([["duplicate library loads once", "passed"]]);
    expect(tested.status).toBe(0);
  });

  it("runs TIME ARRAY alias and nested defaults with their LTIME leaves converted", () => {
    const lib = library(
      "tarr",
      `VAR_GLOBAL CONSTANT
  KT : LTIME := LTIME#2S;
END_VAR
TYPE LA : ARRAY[0..1] OF TIME; END_TYPE
TYPE LB : LA := [KT, T#1S]; END_TYPE
TYPE LN : ARRAY[0..1] OF ARRAY[0..1] OF TIME := [[LTIME#3S, T#4S], [KT, LTIME#5S]]; END_TYPE
TYPE LNA : LN := [[LTIME#6S, T#7S], [KT, LTIME#8S]]; END_TYPE
`,
    );
    const out = run(
      `PROGRAM Main
VAR a : LB; n : LN; na : LNA; R1, R2, R3, R4 : DINT; END_VAR
R1 := TIME_TO_DINT(a[0]);
R2 := TIME_TO_DINT(a[1]);
R3 := TIME_TO_DINT(n[1][0]);
R4 := TIME_TO_DINT(na[0][1]);
END_PROGRAM
`,
      ["R1", "R2", "R3", "R4"],
      { libraries: [lib] },
    );
    expect(out).toBe("2000 1000 2000 7000");
  });

  it("keeps a library base's recorded member names and the derived rename", () => {
    const owner = library(
      "lib_n1",
      `TYPE X : INT; END_TYPE
FUNCTION_BLOCK FB_K
VAR X : X; END_VAR
END_FUNCTION_BLOCK`,
    );
    const shadow = library(
      "lib_n2",
      `FUNCTION_BLOCK FB_K
VAR other : INT; END_VAR
END_FUNCTION_BLOCK`,
    );
    const der = library(
      "lib_n3",
      "FUNCTION_BLOCK FB_D3 EXTENDS FB_K END_FUNCTION_BLOCK",
      [owner],
    );
    const out = run(
      `FUNCTION_BLOCK FB_U EXTENDS FB_D3
VAR X_ : INT := 7; END_VAR
METHOD SetBase : INT
  X := 5;
  SetBase := 0;
END_METHOD
METHOD GetBase : INT
  GetBase := X;
END_METHOD
METHOD GetOwn : INT
  GetOwn := X_;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : FB_U; R1, R2, R3 : INT; END_VAR
u();
R1 := u.SetBase();
R2 := u.GetBase();
R3 := u.GetOwn();
END_PROGRAM
`,
      ["R1", "R2", "R3"],
      { libraries: [shadow, der, owner], features: ["+library_namespaces"] },
    );
    expect(out).toBe("0 5 7");
  });

  it("qualifies a library METHOD a member hides through the recorded base library", () => {
    const owner = library(
      "lib_n1",
      `FUNCTION_BLOCK FB_A
VAR_OUTPUT Res : INT := 5; END_VAR
METHOD Twice : INT
  Twice := Res * 2;
END_METHOD
END_FUNCTION_BLOCK`,
    );
    const shadow = library(
      "lib_n2",
      `FUNCTION_BLOCK FB_A
VAR_OUTPUT Other : INT; END_VAR
END_FUNCTION_BLOCK`,
    );
    const der = library(
      "lib_n3",
      `FUNCTION_BLOCK FB_B EXTENDS FB_A
VAR_OUTPUT Twice : INT; END_VAR
  Twice := Res * 3;
END_FUNCTION_BLOCK`,
      [owner],
    );
    const out = run(
      `FUNCTION_BLOCK FB_C EXTENDS FB_B
VAR_OUTPUT got : INT; END_VAR
METHOD Probe : INT
  Probe := Twice();
END_METHOD
  SUPER^();
  got := Twice();
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : FB_C; R1, R2 : INT; END_VAR
c();
R1 := c.got;
R2 := c.Probe();
END_PROGRAM
`,
      ["R1", "R2"],
      { libraries: [shadow, der, owner], features: ["+library_namespaces"] },
    );
    expect(out).toBe("10 10");
  });

  it("wraps an inherited library METHOD's ANY input in a test file", () => {
    const owner = library(
      "lib_n1",
      `FUNCTION_BLOCK FB_K
METHOD M : INT
VAR_INPUT a : ANY; END_VAR
  M := 7;
END_METHOD
END_FUNCTION_BLOCK`,
    );
    const shadow = library(
      "lib_n2",
      `FUNCTION_BLOCK FB_K
METHOD M : INT
VAR_INPUT b : INT; END_VAR
  M := 9;
END_METHOD
END_FUNCTION_BLOCK`,
    );
    const der = library(
      "lib_n3",
      "FUNCTION_BLOCK FB_D3 EXTENDS FB_K END_FUNCTION_BLOCK",
      [owner],
    );
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `FUNCTION_BLOCK FB_U EXTENDS FB_D3
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : INT; END_VAR
END_PROGRAM
`,
      testST: `TEST 'inherited ANY method'
VAR u : FB_U; r, x : INT; END_VAR
u();
x := 3;
r := u.M(x);
ASSERT_EQ(r, 7);
END_TEST
`,
      testFileName: "s21_133_any.test.st",
      isTestBuild: true,
      compileOptions: {
        libraries: [shadow, der, owner],
        features: ["+library_namespaces"],
      },
      testFeatures: ["+library_namespaces"],
      passSourceAst: true,
      tempDirPrefix: "strucpp-s21-133-any-",
    });
    expect(exitCode, stdout).toBe(0);
    expect(stdout).toContain("[PASS] inherited ANY method");
  });
});
