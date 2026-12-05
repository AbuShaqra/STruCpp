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
          message: `Division by zero in TEST 'faults "here"', line 8, task TEST 'faults "here"'`,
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
});
