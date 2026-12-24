// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Running the test binary of `--test`: the results of the tests that finished
 * are kept when a later one crashes or never ends, and that one is named.
 */

import { spawnSync } from "node:child_process";
import type { TestFile } from "../testing/test-model.js";

/** Seconds a test run may take unless `--test-timeout` says otherwise. */
export const DEFAULT_TEST_TIMEOUT = 30;

/** Longest `--test-timeout`: what a timer of 32-bit milliseconds holds. */
const MAX_TEST_TIMEOUT = 2_147_483;

/** The seconds `--test-timeout <text>` gives (0: no limit), or undefined when it is no such number. */
export function parseTestTimeout(text: string | undefined): number | undefined {
  if (text === undefined || !/^\d+(\.\d+)?$/.test(text)) return undefined;
  const seconds = Number(text);
  return seconds <= MAX_TEST_TIMEOUT ? seconds : undefined;
}

/** What the test binary left. */
export interface TestProcessResult {
  exitCode: number;
  stdout: string;
  /** Why the run ended before its last test did. */
  ended?: string;
}

/** Run the test binary for at most `timeout` seconds (0: no limit). */
export function runTestBinary(
  binaryPath: string,
  json: boolean,
  timeout: number,
): TestProcessResult {
  const run = spawnSync(binaryPath, [json ? "--json" : "--progress"], {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: Infinity,
    ...(timeout > 0
      ? { timeout: Math.max(1, Math.round(timeout * 1000)) }
      : {}),
  });
  const stdout = run.stdout ?? "";
  const failure = run.error as NodeJS.ErrnoException | undefined;
  if (failure?.code === "ETIMEDOUT") {
    return {
      exitCode: 1,
      stdout,
      ended: `the test run took longer than its limit of ${timeout} s, which --test-timeout <seconds> sets`,
    };
  }
  if (failure !== undefined) {
    return { exitCode: 1, stdout, ended: failure.message };
  }
  if (run.signal !== null) {
    return { exitCode: 1, stdout, ended: crashText(run.signal) };
  }
  const status = run.status ?? 1;
  return status === 0 || status === 1
    ? { exitCode: status, stdout }
    : {
        exitCode: 1,
        stdout,
        ended: `crashed with exit code ${status}`,
      };
}

/** A crash by `signal`, with the usual cause of a bad memory access. */
function crashText(signal: string): string {
  return signal === "SIGSEGV" || signal === "SIGBUS"
    ? `crashed with signal ${signal}: a wild pointer or endless recursion`
    : `crashed with signal ${signal}`;
}

/** What a progress line of the test binary starts with (iec_test.hpp). */
const PROGRESS_MARK = "\x1e";

/** A line of the text report that says which test of the file starts. */
const PROGRESS_LINE = new RegExp(`^${PROGRESS_MARK}\\d+\\r?\\n`, "gm");

/**
 * The text report without its progress lines; after a run that ended early,
 * with the test it ended in and how many were not run.
 */
export function testTextReport(
  testFiles: readonly TestFile[],
  { stdout, ended }: TestProcessResult,
): string {
  let started = 0;
  const text = stdout.replace(PROGRESS_LINE, () => {
    started++;
    return "";
  });
  if (ended === undefined) return text;
  const tests = testFiles.flatMap((file) => file.testCases);
  const running = tests[started - 1];
  const left = tests.length - started;
  return [
    text === "" || text.endsWith("\n") ? text : `${text}\n`,
    running === undefined
      ? `The test run ended early: ${ended}\n`
      : `  [FAIL] ${running.name} (${ended})\n`,
    left > 0
      ? `\n${left} ${left === 1 ? "test was" : "tests were"} not run\n`
      : "",
  ].join("");
}

/** One test file's JSON line as the test binary prints it. */
export interface TestBinaryRun {
  file?: string;
  results?: Array<{
    name: string;
    line?: number;
    status?: string;
    passed?: boolean;
    failures?: Array<{
      assertType?: string;
      detail?: string;
      line?: number;
      message?: string;
    }>;
  }>;
}

/** True for an object whose `file` (if any) is a string and `results` (if any) an array. */
function isTestBinaryRun(value: unknown): value is TestBinaryRun {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const run = value as { file?: unknown; results?: unknown };
  return (
    (run.file === undefined || typeof run.file === "string") &&
    (run.results === undefined || Array.isArray(run.results))
  );
}

/** A report line; one the run ended in holds the results of the tests that finished. */
function parseRun(text: string): TestBinaryRun | undefined {
  for (const candidate of [text, `${text}]}`]) {
    try {
      const run: unknown = JSON.parse(candidate);
      if (isTestBinaryRun(run)) return run;
    } catch {
      // Not a whole document
    }
  }
  return undefined;
}

/** One test of the `--test --json` report. */
export interface ReportedTest {
  name: string;
  line: number;
  status: string;
  durationMs: number;
  failures: Array<{ line: number; message: string; assertion: string }>;
}

/**
 * The line a run-time fault names as its site. The name of the task follows
 * it, which for a test is any text.
 */
function faultLine(text: string): number {
  const task = text.indexOf(", task ");
  const site = task < 0 ? text : text.slice(0, task);
  const found = /, line (\d+)$/.exec(site);
  return found ? Number(found[1]) : 0;
}

/**
 * The tests of each file, from the lines the test binary prints; undefined
 * when it printed none and did not end early.
 */
export function reportedTests(
  testFiles: readonly TestFile[],
  { stdout, ended }: TestProcessResult,
): Array<{ path: string; tests: ReportedTest[] }> | undefined {
  const runs = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .flatMap((line) => parseRun(line) ?? []);
  if (runs.length === 0 && ended === undefined) return undefined;
  let running = ended;
  return testFiles.map((tf) => {
    const results = runs.find((r) => r.file === tf.fileName)?.results ?? [];
    const tests = results.map((result, i): ReportedTest => {
      const declared = tf.testCases[i];
      return {
        name: result.name,
        line: result.line ?? declared?.sourceSpan.startLine ?? 0,
        status: result.status ?? (result.passed === true ? "passed" : "failed"),
        durationMs: 0,
        failures: (result.failures ?? []).map((f) => {
          const text = [f.detail, f.message].filter((x) => x).join(": ");
          return {
            line: f.line || faultLine(text),
            message: text,
            assertion: f.assertType ?? "",
          };
        }),
      };
    });
    // The run ended in the first test without a result; none after it ran
    for (const tc of tf.testCases.slice(
      ended === undefined ? Infinity : tests.length,
    )) {
      const line = tc.sourceSpan.startLine;
      tests.push({
        name: tc.name,
        line,
        status: running === undefined ? "skipped" : "faulted",
        durationMs: 0,
        failures:
          running === undefined
            ? []
            : [{ line, message: running, assertion: "EXCEPTION" }],
      });
      running = undefined;
    }
    return { path: tf.fileName, tests };
  });
}
