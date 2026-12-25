// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 5, end to end through `--test --json` with g++: a TEST-local FB
 * instance runs its FB_init, init arguments in a test file are checked as a
 * POU's, and a property is read through a global REFERENCE TO.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import { mkdtempSync, writeFileSync } from "fs";
import { resolve, join } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const DIR = mkdtempSync(join(tmpdir(), "strucpp-cli-test-codegen-s20-"));

function write(name: string, text: string): string {
  const file = join(DIR, name);
  writeFileSync(file, text, "utf-8");
  return file;
}

interface Report {
  files: Array<{
    tests: Array<{
      name: string;
      status?: string;
      failures?: Array<{ message: string }>;
    }>;
  }>;
  diagnostics: Array<{
    file: string;
    line: number;
    column: number;
    severity: string;
    message: string;
  }>;
}

/** The errors of a report; its warnings are listed beside them. */
const errorsOf = (report: Report) =>
  report.diagnostics.filter((d) => d.severity !== "warning");

function runTests(
  test: string,
  source = SOURCE,
  extra: string[] = [],
): { status: number; report: Report } {
  const r = spawnSync(
    "node",
    [
      CLI_PATH,
      source,
      ...extra,
      "--test",
      test,
      "--feature",
      "+fb_init",
      "--json",
    ],
    { encoding: "utf-8", timeout: 180000 },
  );
  return { status: r.status ?? -1, report: JSON.parse(r.stdout) as Report };
}

const SOURCE = write(
  "src.st",
  `FUNCTION_BLOCK Counter
VAR_OUTPUT Count : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; start : INT; END_VAR
Count := start;
END_METHOD
PROPERTY IsOn : BOOL
GET
IsOn := Count > 0;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL g : Counter(start := 4); off : Counter; pr : REFERENCE TO Counter; td : INT; END_VAR
PROGRAM MAIN
VAR on : BOOL; END_VAR
pr REF= g;
on := pr.IsOn;
END_PROGRAM
`,
);

describe.skipIf(!hasGpp)("S20 item 5: test codegen under g++", () => {
  it("runs FB_init for SETUP and TEST locals and reads a property through a global reference", () => {
    const { status, report } = runTests(
      write(
        "run.test.st",
        `SETUP
VAR sc : Counter(start := 7); END_VAR
END_SETUP
TEST 'setup local'
ASSERT_EQ(sc.Count, 7);
END_TEST
TEST 'test local'
VAR lc : Counter(start := 9); n : INT := 2; lm : Counter(start := n); END_VAR
ASSERT_EQ(lc.Count, 9);
ASSERT_EQ(lm.Count, 2);
END_TEST
TEST 'global reference'
pr REF= g;
ASSERT_TRUE(pr.IsOn);
ASSERT_EQ(pr.Count, 4);
pr REF= off;
ASSERT_FALSE(pr.IsOn);
END_TEST
TEST 'program reads through it'
VAR m : MAIN; END_VAR
m();
ASSERT_TRUE(m.on);
END_TEST
`,
      ),
    );
    expect(errorsOf(report)).toEqual([]);
    expect(
      report.files[0]!.tests.map((t) => [t.name, t.status, t.failures]),
    ).toEqual([
      ["setup local", "passed", []],
      ["test local", "passed", []],
      ["global reference", "passed", []],
      ["program reads through it", "passed", []],
    ]);
    expect(status).toBe(0);
  });

  it("runs a TEST's FB_init after all its VARs, and SETUP's after all of SETUP's", () => {
    const { status, report } = runTests(
      write(
        "order.test.st",
        `SETUP
VAR sa : Counter(start := sb); sb : INT := 3; END_VAR
END_SETUP
TEST 'order'
VAR a : Counter(start := b); b : INT := 5; END_VAR
ASSERT_EQ(a.Count, 5);
ASSERT_EQ(sa.Count, 3);
END_TEST
`,
      ),
    );
    expect(errorsOf(report)).toEqual([]);
    expect(report.files[0]!.tests.map((t) => t.status)).toEqual(["passed"]);
    expect(status).toBe(0);
  });

  it("names TEST or SETUP for a fault in a local's FB_init or initial value, and runs TEARDOWN", () => {
    const messages = (file: string): Array<[string, string | undefined]> =>
      runTests(file).report.files[0]!.tests.map((t) => [
        t.name,
        t.failures?.[0]?.message,
      ]);
    expect(
      messages(
        write(
          "fault.test.st",
          `SETUP
VAR sv : INT; END_VAR
END_SETUP
TEARDOWN
td := td + 1;
END_TEARDOWN
TEST 'fb_init'
VAR lc : Counter(start := 10 / sv); END_VAR
ASSERT_TRUE(TRUE);
END_TEST
TEST 'initial value'
VAR q : INT := 10 / sv; END_VAR
ASSERT_TRUE(TRUE);
END_TEST
TEST 'teardown ran for both'
ASSERT_EQ(td, 2);
END_TEST
`,
        ),
      ),
    ).toEqual([
      ["fb_init", "Division by zero in TEST, line 8, task TEST 'fb_init'"],
      [
        "initial value",
        "Division by zero in TEST, line 12, task TEST 'initial value'",
      ],
      ["teardown ran for both", undefined],
    ]);
    expect(
      messages(
        write(
          "setup-fault.test.st",
          `SETUP
VAR sv : INT; lc : Counter(start := 10 / sv); END_VAR
END_SETUP
TEST 't'
ASSERT_TRUE(TRUE);
END_TEST
`,
        ),
      ),
    ).toEqual([["t", "Division by zero in SETUP, line 2, task TEST 't'"]]);
    expect(
      messages(
        write(
          "setup-init-fault.test.st",
          `SETUP
VAR sv : INT;
q : INT := 10 / sv; END_VAR
END_SETUP
TEST 't'
ASSERT_TRUE(TRUE);
END_TEST
`,
        ),
      ),
    ).toEqual([["t", "Division by zero in SETUP, line 3, task TEST 't'"]]);
  });

  it("reaches a global REFERENCE TO from a library base's subclass unless the base declares its name", () => {
    const libDir = join(DIR, "lib");
    const lib = spawnSync(
      "node",
      [
        CLI_PATH,
        "--compile-lib",
        write(
          "libbase.st",
          `TYPE Pt : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK LibBase
VAR_OUTPUT gr : Pt; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LibNone
VAR_OUTPUT y : INT; END_VAR
END_FUNCTION_BLOCK
`,
        ),
        "-o",
        libDir,
        "--lib-name",
        "libbase",
      ],
      { encoding: "utf-8", timeout: 120000 },
    );
    expect(lib.status).toBe(0);
    const { status, report } = runTests(
      write(
        "libbase.test.st",
        `TEST 'member'
VAR d : D; END_VAR
d();
ASSERT_EQ(d.gr.x, 5);
ASSERT_EQ(gp.x, 0);
END_TEST
TEST 'global'
VAR dn : DN; END_VAR
gr REF= gp;
dn();
ASSERT_EQ(gp.x, 7);
END_TEST
`,
      ),
      write(
        "derived.st",
        `VAR_GLOBAL gp : Pt; gr : REFERENCE TO Pt; END_VAR
FUNCTION_BLOCK D EXTENDS LibBase
gr.x := 5;
END_FUNCTION_BLOCK
FUNCTION_BLOCK DN EXTENDS LibNone
gr.x := 7;
END_FUNCTION_BLOCK
`,
      ),
      ["-L", libDir],
    );
    expect(errorsOf(report)).toEqual([]);
    expect(report.files[0]!.tests.map((t) => t.status)).toEqual([
      "passed",
      "passed",
    ]);
    expect(status).toBe(0);
  });

  for (const [form, decl, column, message] of [
    [
      "surplus positional",
      "Counter(9, 8)",
      21,
      "Too many init arguments: FB_init takes 1",
    ],
    [
      "misspelled",
      "Counter(strat := 9)",
      18,
      "'Counter' has no FB_init input 'strat'",
    ],
    ["undeclared", "Counter(start := nope)", 27, "Undeclared variable 'nope'"],
  ] as const) {
    it(`refuses a ${form} init argument before g++`, () => {
      const file = write(
        `${form}.test.st`,
        `TEST 't'\nVAR lc : ${decl}; END_VAR\nASSERT_EQ(lc.Count, 9);\nEND_TEST\n`,
      );
      const { status, report } = runTests(file);
      expect(errorsOf(report)).toEqual([
        {
          file,
          line: 2,
          column,
          severity: "error",
          message,
        },
      ]);
      expect(status).toBe(2);
    });
  }
});
