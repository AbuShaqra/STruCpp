// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Feature unused_declarations in --check and --test: a test file's names count as used. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI = resolve(__dirname, "../../dist/node/cli.js");
let dir = "";
const run = (args: string[]): { status: number; out: string } => {
  const r = spawnSync("node", [CLI, ...args], {
    cwd: dir,
    encoding: "utf-8",
    timeout: 50000,
  });
  return { status: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
};
const FEATURE = ["--feature", "+unused_declarations"];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "strucpp-unused-"));
  writeFileSync(
    join(dir, "main.st"),
    `FUNCTION_BLOCK Broken
VAR i : INT; END_VAR
i := nope;
END_FUNCTION_BLOCK
FUNCTION Twice : INT
VAR_INPUT x : INT; END_VAR
Twice := x * 2;
END_FUNCTION
PROGRAM Main
VAR n : INT; END_VAR
n := 1;
END_PROGRAM
`,
  );
  writeFileSync(
    join(dir, "twice.test.st"),
    "TEST 'twice'\nASSERT_EQ(Twice(x := 2), 4);\nEND_TEST\n",
  );
  writeFileSync(
    join(dir, "broken.test.st"),
    "TEST 'broken'\nVAR b : Broken; END_VAR\nb();\nEND_TEST\n",
  );
});
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("--feature +unused_declarations", () => {
  it("--check reports the error as a warning", () => {
    const r = run(["--check", "main.st", ...FEATURE]);
    expect(r.status).toBe(0);
    expect(r.out).toContain("0 error(s), 1 warning(s)");
    expect(run(["--check", "main.st"]).status).toBe(1);
  });

  it("--test refuses a broken block its test uses", () => {
    const r = run(["main.st", "--test", "broken.test.st", ...FEATURE]);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("Undeclared variable 'nope'");
    expect(r.out).not.toContain("so it is not compiled");
  });

  it.skipIf(!hasGpp)(
    "--test runs beside a broken block it does not use",
    () => {
      const r = run(["main.st", "--test", "twice.test.st", ...FEATURE]);
      expect(r.out).toContain("1 passed");
      expect(r.status).toBe(0);
    },
  );
});
