// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 105): arrays bounded by a METHOD's, an accessor's, a base's,
 * a library base's and a CONFIGURATION's constants have those extents at run
 * time, where a same-named constant of another level has another value.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const LIB = `FUNCTION_BLOCK LB
VAR CONSTANT N : INT := 2; END_VAR
VAR x : INT; END_VAR
END_FUNCTION_BLOCK
`;

const SOURCE = `VAR_GLOBAL CONSTANT N : INT := 9; END_VAR
FUNCTION_BLOCK FB
VAR CONSTANT N : INT := 4; M : INT := N; END_VAR
METHOD PUBLIC own : INT
VAR CONSTANT N : INT := 7; END_VAR
VAR a : ARRAY[0..N] OF INT; END_VAR
a[7] := 70;
own := UPPER_BOUND(a, 1) + a[7];
END_METHOD
METHOD PUBLIC outer : INT
VAR CONSTANT N : INT := 1; END_VAR
VAR a : ARRAY[0..M] OF INT; END_VAR
outer := UPPER_BOUND(a, 1) + N;
END_METHOD
PROPERTY PUBLIC P : INT
GET
VAR CONSTANT N : INT := 6; END_VAR
VAR a : ARRAY[0..N] OF INT; END_VAR
P := UPPER_BOUND(a, 1);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS LB
VAR f : ARRAY[0..N] OF INT; END_VAR
VAR_OUTPUT ub : INT; END_VAR
ub := UPPER_BOUND(f, 1) * 10 + N;
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : FB; d : D; END_VAR
VAR_OUTPUT o, i, p, l : INT; END_VAR
o := u.own();
i := u.outer();
p := u.P;
d(ub => l);
END_PROGRAM
`;

const TESTS = `TEST 'bounds take the innermost constant'
VAR m : Main; END_VAR
m();
ASSERT_EQ(m.o, 77);
ASSERT_EQ(m.i, 5);
ASSERT_EQ(m.p, 6);
ASSERT_EQ(m.l, 22);
END_TEST
`;

const CONFIGURED = `CONFIGURATION CFG
VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
VAR_GLOBAL p : ARRAY[0..N] OF INT; s : STRING(N); END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL CONSTANT N : INT; END_VAR
VAR_EXTERNAL p : ARRAY[0..3] OF INT; s : STRING(3); END_VAR
VAR a : ARRAY[0..N] OF INT; END_VAR
p[3] := a[3];
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S20 item 105: constants in bounds — g++", () => {
  let dir = "";
  const cli = (...args: string[]): { status: number | null; out: string } => {
    const r = spawnSync("node", [CLI_PATH, ...args], {
      cwd: dir,
      encoding: "utf-8",
      timeout: 180_000,
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "s20-bound-scope-"));
    fs.writeFileSync(path.join(dir, "lib.st"), LIB);
    fs.writeFileSync(path.join(dir, "main.st"), SOURCE);
    fs.writeFileSync(path.join(dir, "main_test.st"), TESTS);
    fs.writeFileSync(path.join(dir, "cfg.st"), CONFIGURED);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("gives each array the extent of its own scope's constant", () => {
    const lib = cli(
      "--compile-lib",
      "lib.st",
      "-o",
      "libs",
      "--lib-name",
      "lb",
    );
    expect(lib.status, lib.out).toBe(0);
    const r = cli("main.st", "-L", "libs", "--test", "main_test.st");
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("1 passed");
  }, 240_000);

  it("builds a CONFIGURATION's globals bounded by its own constant", () => {
    const r = cli("cfg.st", "-o", "cfg.cpp");
    expect(r.status, r.out).toBe(0);
    const gpp = spawnSync(
      "g++",
      [
        "-std=c++17",
        "-fsyntax-only",
        `-I${path.resolve(__dirname, "../../src/runtime/include")}`,
        "cfg.cpp",
      ],
      { cwd: dir, encoding: "utf-8" },
    );
    expect(gpp.status, gpp.stderr).toBe(0);
  }, 120_000);
});
