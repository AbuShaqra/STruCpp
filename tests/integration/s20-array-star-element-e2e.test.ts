// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 103): a named `ARRAY[*]` type used as an ARRAY element is
 * refused instead of lowered to its element type and failing g++; a VLA
 * parameter and an array of a fixed named ARRAY type still build and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const REFUSED = `TYPE T : ARRAY[*] OF INT; END_TYPE

PROGRAM Main
VAR
  a : ARRAY[0..1] OF T;
END_VAR
END_PROGRAM
`;

const VALID = `TYPE A1 : ARRAY[0..1] OF INT; END_TYPE

FUNCTION F : INT
VAR_IN_OUT x : ARRAY[*] OF INT; END_VAR
  F := x[0];
END_FUNCTION

PROGRAM Main
VAR
  b : ARRAY[0..1] OF A1;
  r : INT;
END_VAR
  b[0][0] := 5;
  b[0][1] := 6;
  r := F(b[0]) + b[0][1];
END_PROGRAM
`;

const TEST_SOURCE = `TYPE T : ARRAY[*] OF INT; END_TYPE

PROGRAM Main
VAR
  n : INT;
END_VAR
  n := 1;
END_PROGRAM
`;

const TEST_LOCAL = `TEST 'test-local VLA element'
  VAR a : ARRAY[0..1] OF T; n : INT; END_VAR
  n := 1;
  ASSERT_EQ(n, 1);
END_TEST
`;

const TESTS = `TEST 'array of a fixed named array and a VLA view'
  VAR m : Main; END_VAR
  m();
  ASSERT_EQ(m.r, 11);
END_TEST
`;

interface Report {
  files: Array<{ tests: Array<{ name: string; status: string }> }>;
  diagnostics: Array<{ line: number; column: number; message: string }>;
}

describe("S20 item 103: a named ARRAY[*] as an ARRAY element", () => {
  let dir: string;
  const cli = (args: string[]) =>
    spawnSync("node", [CLI_PATH, ...args], {
      encoding: "utf-8",
      timeout: 300000,
    });
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-103-"));
    fs.writeFileSync(path.join(dir, "refused.st"), REFUSED);
    fs.writeFileSync(path.join(dir, "valid.st"), VALID);
    fs.writeFileSync(path.join(dir, "valid.test.st"), TESTS);
    fs.writeFileSync(path.join(dir, "test-source.st"), TEST_SOURCE);
    fs.writeFileSync(path.join(dir, "test-local.st"), TEST_LOCAL);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("refuses the element instead of emitting a wrong C++ type", () => {
    const built = cli([
      path.join(dir, "refused.st"),
      "-o",
      path.join(dir, "refused.cpp"),
    ]);
    expect(built.status).not.toBe(0);
    expect(built.stdout + built.stderr).toContain(
      "'a' is an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
    );
    expect(fs.existsSync(path.join(dir, "refused.cpp"))).toBe(false);
  });

  it("refuses a TEST-local array of a named ARRAY[*]", () => {
    const tested = cli([
      path.join(dir, "test-source.st"),
      "--test",
      path.join(dir, "test-local.st"),
    ]);
    expect(tested.status).not.toBe(0);
    expect(tested.stdout + tested.stderr).toContain(
      "'a' is an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
    );
  });

  describe.skipIf(!hasGpp)("valid arrays", () => {
    it("builds and runs an array of a fixed named ARRAY type and a VLA view", () => {
      const tested = cli([
        path.join(dir, "valid.st"),
        "--test",
        path.join(dir, "valid.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["array of a fixed named array and a VLA view", "passed"]]);
      expect(tested.status).toBe(0);
    });
  });
});
