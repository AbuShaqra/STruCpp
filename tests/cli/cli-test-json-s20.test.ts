/**
 * S20 item 4: the `--test --json` report as its plan describes it. Assertion
 * operands are spelled as written, a fault in a TEST/SETUP/TEARDOWN body names
 * that section, a renamed FUNCTION faults under its ST name, and `diagnostics`
 * is always present.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { spawnSync } from "child_process";
import { mkdtempSync, writeFileSync, existsSync } from "fs";
import { resolve, join } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const DIR = mkdtempSync(join(tmpdir(), "strucpp-cli-test-json-s20-"));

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
  version: number;
  files: Array<{
    tests: Array<{
      name: string;
      status?: string;
      failures?: Array<{ line: number; message: string; assertion: string }>;
    }>;
  }>;
  diagnostics: unknown[];
  summary: Record<string, number>;
}

const SOURCE = write(
  "src.st",
  `FUNCTION_BLOCK Counter
VAR_OUTPUT Count : INT; END_VAR
Count := Count + 1;
END_FUNCTION_BLOCK
FUNCTION Div : INT
VAR_INPUT a, b : INT; END_VAR
Div := a / b;
END_FUNCTION
`,
);
const TEST = write(
  "t.test.st",
  `TEST 'counts'
VAR c : Counter; END_VAR
c();
ASSERT_EQ(c.Count,   2);
END_TEST
TEST 'faults "here"'
VAR z, q : INT; END_VAR
q := 10 / z;
END_TEST
TEST 'faults in function'
VAR q : INT; END_VAR
q := Div(1, 0);
END_TEST
`,
);
const SETUP_FAULT = write(
  "s.test.st",
  `SETUP
VAR z, q : INT; END_VAR
q := 10 / z;
END_SETUP
TEST 'never runs its body'
ASSERT_TRUE(TRUE);
END_TEST
`,
);

const TEARDOWN = write(
  "teardown.test.st",
  `SETUP
VAR z, q : INT; END_VAR
END_SETUP
TEARDOWN
q := 10 / z;
END_TEARDOWN
TEST 'passes'
ASSERT_TRUE(TRUE);
END_TEST
`,
);
const COMMENTS = write(
  "comments.test.st",
  `TEST 'multi-line operand with comments'
VAR c : Counter; END_VAR
c();
ASSERT_TRUE(c.Count = 5 (* not "this" (* nested (* deeper *) *) either *)
    // nor this
    AND TRUE);
END_TEST
`,
);
const MOCKS = write(
  "mocks.test.st",
  `TEST 'mock count'
VAR ctl : Ctrl; n : INT := 2; END_VAR
MOCK ctl.mySensor;
ctl();
MOCK_VERIFY_CALL_COUNT(ctl.mySensor, n + 1);
END_TEST
TEST 'mock called'
VAR ctl : Ctrl; END_VAR
MOCK ctl.mySensor;
MOCK_VERIFY_CALLED(ctl.mySensor);
END_TEST
`,
);
const MOCK_SOURCE = write(
  "mocks.st",
  `FUNCTION_BLOCK Sensor
VAR_OUTPUT v : INT; END_VAR
v := 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Ctrl
VAR PUBLIC mySensor : Sensor; END_VAR
mySensor();
END_FUNCTION_BLOCK
`,
);
const BROKEN = write(
  "broken.st",
  "FUNCTION_BLOCK Broken\nx := ;\nEND_FUNCTION_BLOCK\n",
);

beforeAll(() => {
  if (!existsSync(CLI_PATH)) {
    throw new Error(`CLI not built: ${CLI_PATH} not found.`);
  }
});

describe("S20 item 4: --list-tests --json", () => {
  it("carries an empty diagnostics list on success", () => {
    const r = run([SOURCE, "--test", TEST, "--list-tests", "--json"]);
    expect(r.status).toBe(0);
    const report = JSON.parse(r.out) as Report;
    expect(report.version).toBe(2);
    expect(report.diagnostics).toEqual([]);
    expect(report.summary).toEqual({ files: 1, tests: 3 });
  });
});

describe("S20 item 4: a failed run's report", () => {
  it("has every key, with the reason in diagnostics", () => {
    const r = run([BROKEN, "--test", TEST, "--json"]);
    expect(r.status).toBe(2);
    const report = JSON.parse(r.out) as Report;
    expect(Object.keys(report)).toEqual([
      "version",
      "files",
      "diagnostics",
      "summary",
    ]);
    expect(report.files).toEqual([]);
    expect(report.diagnostics.length).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasGpp)("S20 item 4: --test --json", () => {
  it("spells operands as written and names each fault's site", () => {
    const r = run([SOURCE, "--test", TEST, "--json"]);
    expect(r.status).toBe(1);
    const report = JSON.parse(r.out) as Report;
    expect(report.diagnostics).toEqual([]);
    const failures = report.files[0]!.tests.map((t) => t.failures);
    expect(failures).toEqual([
      [
        {
          line: 4,
          message: "c.Count expected 2, got 1",
          assertion: "ASSERT_EQ",
        },
      ],
      [
        {
          line: 8,
          message: `Division by zero in TEST, line 8, task TEST 'faults "here"'`,
          assertion: "EXCEPTION",
        },
      ],
      [
        {
          line: 7,
          message:
            "Division by zero in DIV, line 7, task TEST 'faults in function'",
          assertion: "EXCEPTION",
        },
      ],
    ]);
    expect(report.summary).toEqual({
      files: 1,
      tests: 3,
      passed: 0,
      failed: 1,
      skipped: 0,
      faulted: 2,
    });
  });

  it("names SETUP as the site of a fault there", () => {
    const r = run([SOURCE, "--test", SETUP_FAULT, "--json"]);
    const report = JSON.parse(r.out) as Report;
    const message = report.files[0]!.tests[0]!.failures![0]!.message;
    expect(message).toContain("Division by zero in SETUP, line 3");
  });

  it("drops comments from a multi-line operand", () => {
    const r = run([SOURCE, "--test", COMMENTS, "--json"]);
    const report = JSON.parse(r.out) as Report;
    expect(report.files[0]!.tests[0]!.failures!.map((f) => f.message)).toEqual([
      "c.Count = 5 AND TRUE expected TRUE, got FALSE",
    ]);
  });

  it("names TEARDOWN as the site of a fault there", () => {
    const r = run([SOURCE, "--test", TEARDOWN, "--json"]);
    const report = JSON.parse(r.out) as Report;
    expect(report.files[0]!.tests[0]!.failures!.map((f) => f.message)).toEqual([
      "Division by zero in TEARDOWN, line 5, task TEST 'passes'",
    ]);
  });

  it("spells a mock check's instance path as written", () => {
    const r = run([MOCK_SOURCE, "--test", MOCKS, "--json"]);
    const report = JSON.parse(r.out) as Report;
    expect(
      report.files[0]!.tests.map((t) =>
        t.failures!.map((f) => [f.assertion, f.message]),
      ),
    ).toEqual([
      [["ASSERT_EQ", "ctl.mySensor call count expected 3, got 1"]],
      [
        [
          "ASSERT_TRUE",
          "MOCK_VERIFY_CALLED(ctl.mySensor) expected TRUE, got FALSE",
        ],
      ],
    ]);
  });
});
