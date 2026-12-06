// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 15, run end to end through `--test`: a fault in a TEST body (or
 * SETUP) is the test's fault even when its TEARDOWN faults too; TEARDOWN's
 * fault is listed after it. A failed assertion is kept when TEARDOWN then
 * faults (it was dropped): the fault that ended the test comes first.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import { mkdtempSync, writeFileSync } from "fs";
import { resolve, join } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const DIR = mkdtempSync(join(tmpdir(), "strucpp-cli-teardown-fault-"));

function write(name: string, text: string): string {
  const file = join(DIR, name);
  writeFileSync(file, text, "utf-8");
  return file;
}

function run(args: string[]): { status: number; out: string } {
  const r = spawnSync("node", [CLI_PATH, ...args], {
    encoding: "utf-8",
    timeout: 120000,
  });
  return { status: r.status ?? -1, out: r.stdout };
}

interface Report {
  files: Array<{
    tests: Array<{
      name: string;
      status?: string;
      failures?: Array<{ line: number; message: string; assertion: string }>;
    }>;
  }>;
  summary: Record<string, number>;
}

const SOURCE = write(
  "src.st",
  `FUNCTION Twice : INT
VAR_INPUT a : INT; END_VAR
Twice := a * 2;
END_FUNCTION
`,
);

const TESTS = write(
  "teardown.test.st",
  `SETUP
VAR z, q : INT; END_VAR
END_SETUP
TEARDOWN
q := 10 / z;
END_TEARDOWN
TEST 'body faults'
q := 1 / z;
END_TEST
TEST 'asserts'
ASSERT_EQ(Twice(2), 5);
END_TEST
TEST 'passes'
ASSERT_TRUE(TRUE);
END_TEST
`,
);

const SETUP_FAULT = write(
  "setup.test.st",
  `SETUP
VAR z, q : INT; END_VAR
q := 3 / z;
END_SETUP
TEARDOWN
q := 4 / z;
END_TEARDOWN
TEST 'setup faults'
ASSERT_TRUE(TRUE);
END_TEST
`,
);

const SETUP_ASSERT = write(
  "setup-assert.test.st",
  `SETUP
VAR z, q : INT; END_VAR
ASSERT_EQ(z, 1);
END_SETUP
TEARDOWN
q := 10 / z;
END_TEARDOWN
TEST 'setup asserts'
ASSERT_TRUE(TRUE);
END_TEST
`,
);

describe.skipIf(!hasGpp)("S20 item 15: a TEARDOWN fault after another", () => {
  it("keeps the body's fault first and lists TEARDOWN's after it", () => {
    const r = run([SOURCE, "--test", TESTS, "--json"]);
    const report = JSON.parse(r.out) as Report;
    const tests = report.files[0]!.tests;
    expect(tests.map((t) => [t.name, t.status])).toEqual([
      ["body faults", "faulted"],
      ["asserts", "faulted"],
      ["passes", "faulted"],
    ]);
    expect(tests.map((t) => t.failures!.map((f) => f.message))).toEqual([
      [
        "Division by zero in TEST, line 8, task TEST 'body faults'",
        "Division by zero in TEARDOWN, line 5, task TEST 'body faults'",
      ],
      [
        "Division by zero in TEARDOWN, line 5, task TEST 'asserts'",
        "Twice(2) expected 5, got 4",
      ],
      ["Division by zero in TEARDOWN, line 5, task TEST 'passes'"],
    ]);
  });

  it("keeps a SETUP fault first too", () => {
    const r = run([SOURCE, "--test", SETUP_FAULT, "--json"]);
    const report = JSON.parse(r.out) as Report;
    expect(
      report.files[0]!.tests[0]!.failures!.map((f) => [f.assertion, f.line]),
    ).toEqual([
      ["EXCEPTION", 3],
      ["EXCEPTION", 6],
    ]);
  });

  it("runs TEARDOWN once after a failed SETUP assertion", () => {
    const r = run([SOURCE, "--test", SETUP_ASSERT, "--json"]);
    const report = JSON.parse(r.out) as Report;
    expect(
      report.files[0]!.tests[0]!.failures!.map((f) => [f.assertion, f.line]),
    ).toEqual([
      ["EXCEPTION", 6],
      ["ASSERT_EQ", 3],
    ]);
  });

  it("prints both faults in text mode", () => {
    const r = run([SOURCE, "--test", TESTS]);
    expect(r.out).toContain("Fault: Division by zero in TEARDOWN, line 5");
    expect(r.out).toContain(
      "[FAIL] body faults (exception: Division by zero in TEST, line 8",
    );
  });
});
