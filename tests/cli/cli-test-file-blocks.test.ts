// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The blocks of a test file and the names in them: large variables, mocks
 * through a base block, the order of SETUP, TEARDOWN and TEST, library blocks
 * that lack their library, enumerations, constants and messages.
 */
import { afterAll, describe, expect, it } from "vitest";
import { spawn } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const DIR = mkdtempSync(join(tmpdir(), "strucpp-cli-test-blocks-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

let cases = 0;

interface Outcome {
  status: number;
  /** stdout and stderr. */
  text: string;
}

/** Run the CLI in `cwd`. */
function cli(cwd: string, args: string[]): Promise<Outcome> {
  return new Promise((done, failed) => {
    const child = spawn("node", [CLI_PATH, ...args], { cwd });
    let text = "";
    child.stdout.on("data", (d) => (text += String(d)));
    child.stderr.on("data", (d) => (text += String(d)));
    child.on("error", failed);
    child.on("close", (status) => done({ status: status ?? -1, text }));
  });
}

/** A new directory that holds `files`. */
function folder(files: Record<string, string>): string {
  const cwd = join(DIR, `c${cases++}`);
  mkdirSync(cwd);
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(cwd, name), text, "utf-8");
  }
  return cwd;
}

const test = (source: string, tests: string, ...args: string[]) =>
  cli(folder({ "s.st": source, "t.st": tests }), [
    "s.st",
    "--test",
    "t.st",
    ...args,
  ]);

/** Expect that all `count` tests passed. */
function expectPassed(outcome: Outcome, count: number): void {
  expect(outcome.text).toContain(`${count} passed, 0 failed`);
  expect(outcome.status).toBe(0);
}

const TIMEOUT = 120_000;

describe.skipIf(!hasGpp).concurrent("large variables of a test file", () => {
  const LARGE = `FUNCTION_BLOCK F VAR b : ARRAY[0..1200000] OF LREAL; END_VAR b[1] := 2.0; END_FUNCTION_BLOCK\n`;

  it(
    "of a TEST are kept off the stack",
    async () => {
      const outcome = await test(
        LARGE,
        `TEST 'block' VAR f : F; END_VAR f(); ASSERT_EQ(f.b[1], 2.0); END_TEST
TEST 'array' VAR a : ARRAY[0..1200000] OF LREAL := [3.0, 4.0]; b : ARRAY[0..1200000] OF LREAL; END_VAR
b := a; ASSERT_EQ(b[1], 4.0); ASSERT_EQ(b[2], 0.0); END_TEST`,
      );
      expectPassed(outcome, 2);
    },
    TIMEOUT,
  );

  it(
    "of SETUP are kept off the stack",
    async () => {
      const outcome = await test(
        LARGE,
        `SETUP VAR f : F; END_VAR f(); END_SETUP
TEARDOWN f(); END_TEARDOWN
TEST 'setup' ASSERT_EQ(f.b[1], 2.0); END_TEST`,
      );
      expectPassed(outcome, 1);
    },
    TIMEOUT,
  );
});
