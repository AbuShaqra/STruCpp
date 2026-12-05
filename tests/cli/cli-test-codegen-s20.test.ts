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
    message: string;
  }>;
}

function runTests(test: string): { status: number; report: Report } {
  const r = spawnSync(
    "node",
    [CLI_PATH, SOURCE, "--test", test, "--feature", "+fb_init", "--json"],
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
VAR_GLOBAL g : Counter(start := 4); off : Counter; pr : REFERENCE TO Counter; END_VAR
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
    expect(report.diagnostics).toEqual([]);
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

  for (const [form, decl, column, message] of [
    [
      "positional",
      "Counter(9)",
      18,
      "Init arguments must be named: write 'input := value'",
    ],
    [
      "misspelled",
      "Counter(strat := 9)",
      18,
      "'Counter' has no FB_init input 'STRAT'",
    ],
    ["undeclared", "Counter(start := nope)", 27, "Undeclared variable 'nope'"],
  ] as const) {
    it(`refuses a ${form} init argument before g++`, () => {
      const file = write(
        `${form}.test.st`,
        `TEST 't'\nVAR lc : ${decl}; END_VAR\nASSERT_EQ(lc.Count, 9);\nEND_TEST\n`,
      );
      const { status, report } = runTests(file);
      expect(report.diagnostics).toEqual([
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
