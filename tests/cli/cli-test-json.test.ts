/**
 * `--test --json`, `--list-tests` and test-mode internal access at the CLI:
 * one machine-readable report, TEST declaration lines, failures and faulted
 * tests, and a TEST reading an internal FB variable that normal code cannot.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { spawnSync } from "child_process";
import { mkdtempSync, writeFileSync, existsSync } from "fs";
import { resolve, join } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const DIR = mkdtempSync(join(tmpdir(), "strucpp-cli-test-json-"));

function write(name: string, text: string): string {
  const file = join(DIR, name);
  writeFileSync(file, text, "utf-8");
  return file;
}

function run(args: string[]): { status: number; out: string; err: string } {
  const r = spawnSync("node", [CLI_PATH, ...args], {
    encoding: "utf-8",
    timeout: 120000,
  });
  return { status: r.status ?? -1, out: r.stdout, err: r.stderr };
}

const SOURCE = write(
  "counter.st",
  `FUNCTION_BLOCK Counter
VAR_INPUT reset : BOOL; END_VAR
VAR_OUTPUT count : INT; END_VAR
VAR PROTECTED _count : INT; END_VAR
IF reset THEN _count := 0; ELSE _count := _count + 1; END_IF;
count := _count;
END_FUNCTION_BLOCK
`,
);
const TEST = write(
  "counter.test.st",
  `SETUP
VAR c : Counter; END_VAR
END_SETUP
TEST 'counts each call'
    c(reset := FALSE);
    ASSERT_EQ(c.count, 1);
END_TEST
TEST 'fails'
    c(reset := FALSE);
    ASSERT_EQ(c.count, 9);
END_TEST
TEST 'reads internal state'
    c._count := 4;
    ASSERT_EQ(c._count, 4);
    c(reset := FALSE);
    ASSERT_EQ(c.count, 5);
END_TEST
`,
);

beforeAll(() => {
  if (!existsSync(CLI_PATH)) {
    throw new Error(`CLI not built: ${CLI_PATH} not found.`);
  }
});

describe("--list-tests", () => {
  it("lists each TEST with its declaration line, without g++", () => {
    const r = run([SOURCE, "--test", TEST, "--list-tests", "--json"]);
    expect(r.status).toBe(0);
    const report = JSON.parse(r.out) as {
      files: Array<{
        path: string;
        tests: Array<{ name: string; line: number }>;
      }>;
      summary: { tests: number };
    };
    expect(report.summary.tests).toBe(3);
    expect(report.files[0]!.path.endsWith("counter.test.st")).toBe(true);
    expect(report.files[0]!.tests.map((t) => [t.name, t.line])).toEqual([
      ["counts each call", 4],
      ["fails", 8],
      ["reads internal state", 12],
    ]);
  });
});

describe("shared rules", () => {
  it("does not treat the internal member as accessible in normal code", () => {
    const normal = write(
      "normal.st",
      `PROGRAM Main
VAR c : Counter; n : INT; END_VAR
n := c._count;
END_PROGRAM
`,
    );
    const r = run([SOURCE, normal, "--check"]);
    expect(r.status).toBe(1);
    expect(r.err).toContain(
      "'_count' is an internal variable of FUNCTION_BLOCK 'Counter'",
    );
  });

  it("still refuses a library FB's internal member from a test", () => {
    const lib = write(
      "lib.test.st",
      `TEST 'lib internal'
VAR t : R_TRIG; END_VAR
    t.M := TRUE;
END_TEST
`,
    );
    const r = run([SOURCE, "--test", lib, "--list-tests", "--json"]);
    expect(r.status).toBe(2);
    const report = JSON.parse(r.out) as {
      diagnostics: Array<{ message: string }>;
    };
    expect(report.diagnostics.map((d) => d.message).join("\n")).toContain(
      "'M' is an internal variable of FUNCTION_BLOCK 'R_TRIG'",
    );
  });

  it("reports a compile failure as exit 2 with diagnostics", () => {
    const bad = write(
      "bad.test.st",
      `TEST 'bad'
    ASSERT_EQ(1);
END_TEST
`,
    );
    const r = run([SOURCE, "--test", bad, "--list-tests", "--json"]);
    expect(r.status).toBe(2);
    const report = JSON.parse(r.out) as { diagnostics: unknown[] };
    expect(report.diagnostics.length).toBeGreaterThan(0);
  });

  it("keeps two same-basename test files apart", () => {
    const one = join(DIR, "a", "collide.test.st");
    const two = join(DIR, "b", "collide.test.st");
    require("fs").mkdirSync(join(DIR, "a"), { recursive: true });
    require("fs").mkdirSync(join(DIR, "b"), { recursive: true });
    writeFileSync(one, "TEST 'one'\nEND_TEST\n", "utf-8");
    writeFileSync(two, "TEST 'two'\nEND_TEST\n", "utf-8");
    const r = run([
      SOURCE,
      "--test",
      one,
      "--test",
      two,
      "--list-tests",
      "--json",
    ]);
    expect(r.status).toBe(0);
    const report = JSON.parse(r.out) as {
      files: Array<{ path: string; tests: Array<{ name: string }> }>;
      summary: { tests: number };
    };
    expect(report.files.map((f) => f.tests.map((t) => t.name))).toEqual([
      ["one"],
      ["two"],
    ]);
    expect(report.summary.tests).toBe(2);
  });
});

describe.skipIf(!hasGpp)("--test --json", () => {
  it("reports passed, failed and internal-access tests in one document", () => {
    const r = run([SOURCE, "--test", TEST, "--json"]);
    expect(r.status).toBe(1);
    const report = JSON.parse(r.out) as {
      version: number;
      files: Array<{
        tests: Array<{
          name: string;
          status: string;
          line: number;
          failures: Array<{ line: number; assertion: string; message: string }>;
        }>;
      }>;
      summary: { passed: number; failed: number };
    };
    expect(report.version).toBe(2);
    const tests = report.files[0]!.tests;
    expect(tests.map((t) => [t.name, t.status])).toEqual([
      ["counts each call", "passed"],
      ["fails", "failed"],
      ["reads internal state", "passed"],
    ]);
    expect(tests[1]!.failures[0]).toMatchObject({
      line: 10,
      assertion: "ASSERT_EQ",
    });
    expect(report.summary).toMatchObject({ passed: 2, failed: 1 });
  });

  it("reports a run-time fault as faulted", () => {
    const fault = write(
      "fault.test.st",
      `TEST 'faults'
VAR n : INT; END_VAR
    n := 1 / 0;
END_TEST
`,
    );
    const r = run([SOURCE, "--test", fault, "--json"]);
    expect(r.status).toBe(1);
    const report = JSON.parse(r.out) as {
      files: Array<{ tests: Array<{ status: string }> }>;
    };
    expect(report.files[0]!.tests[0]!.status).toBe("faulted");
    const failures = (
      report.files[0]!.tests[0] as unknown as {
        failures: Array<{ line: number }>;
      }
    ).failures;
    expect(failures[0]!.line).toBe(3);
  });
});
