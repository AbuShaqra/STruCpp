// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 56): `--test --json` built with g++ and run. A TEST calls
 * PRIVATE, PROTECTED and inherited PROTECTED methods of the project's blocks
 * and reads and writes a PROGRAM's members by name (`MAIN.m`, `MAIN.fa._x`).
 * `MAIN.x` names one instance for the run, the one the project's code sees,
 * so a value carries to the next test as a global's does. A library block's
 * PRIVATE method is refused at analysis, before g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const LIB = `FUNCTION_BLOCK LibFB
METHOD PRIVATE LPriv : INT
LPriv := 1;
END_METHOD
END_FUNCTION_BLOCK
`;

const BLOCKS = `FUNCTION_BLOCK FB_Base
VAR _base : INT := 3; END_VAR
METHOD PROTECTED BaseProt : INT
BaseProt := _base + 10;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Inner
VAR _inner : INT := 4; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_A EXTENDS FB_Base
VAR _x : INT := 5; sub : FB_Inner; END_VAR
METHOD PRIVATE Priv : INT
Priv := 6;
END_METHOD
METHOD PROTECTED Prot : INT
Prot := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Reader
VAR_OUTPUT seen : INT; END_VAR
seen := MAIN.m;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR m : INT := 8; fa : FB_A; END_VAR
m := m + 1;
END_PROGRAM
`;

/** MAIN reached by name from FB_Reader and ReadM (feature program_methods). */
const REACHED = `${BLOCKS}FUNCTION ReadM : INT
ReadM := MAIN.m;
END_FUNCTION
`;

/** MAIN reached by no POU: the tests' MAIN is the test main's own instance. */
const UNREACHED = BLOCKS.replace("seen := MAIN.m;", "seen := 0;");

const METHODS_TEST = `TEST 'private and protected methods'
VAR a : FB_A; END_VAR
ASSERT_EQ(a.Priv(), 6);
ASSERT_EQ(a.Prot(), 7);
ASSERT_EQ(a.BaseProt(), 13);
ASSERT_EQ(a._base, 3);
ASSERT_EQ(a.sub._inner, 4);
END_TEST
`;

const PROGRAM_TEST = `TEST 'writes MAIN'
VAR r : FB_Reader; END_VAR
ASSERT_EQ(MAIN.m, 8);
MAIN.m := 9;
ASSERT_EQ(ReadM(), 9);
r();
ASSERT_EQ(r.seen, 9);
ASSERT_EQ(MAIN.fa._x, 5);
MAIN.fa._x := 1;
ASSERT_EQ(MAIN.fa.Priv(), 6);
ASSERT_EQ(MAIN.fa.BaseProt(), 13);
END_TEST
TEST 'sees what the previous test left'
ASSERT_EQ(MAIN.m, 9);
ASSERT_EQ(ReadM(), 9);
ASSERT_EQ(MAIN.fa._x, 1);
ASSERT_EQ(MAIN.fa.sub._inner, 4);
END_TEST
`;

const UNREACHED_TEST = `SETUP
MAIN.fa._base := 20;
END_SETUP
TEARDOWN
MAIN.m := MAIN.m + 100;
END_TEARDOWN
TEST 'first'
VAR p : MAIN; END_VAR
ASSERT_EQ(MAIN.m, 8);
ASSERT_EQ(MAIN.fa.BaseProt(), 30);
ASSERT_EQ(p.m, 8);
p.m := 50;
END_TEST
TEST 'second'
ASSERT_EQ(MAIN.m, 108);
END_TEST
`;

interface Report {
  files: Array<{ tests: Array<{ name: string; status: string }> }>;
  diagnostics: Array<{ line: number; column: number; message: string }>;
}

describe.skipIf(!hasGpp)("S20 item 56: test access, built and run", () => {
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-test-access-"));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** `--test --json` of `test` against `source`; the report and exit status. */
  function run(
    source: string,
    test: string,
    extra: string[] = [],
  ): { status: number; report: Report } {
    const src = path.join(dir, `src-${String(Math.random()).slice(2)}.st`);
    const tst = path.join(dir, `t-${String(Math.random()).slice(2)}.test.st`);
    fs.writeFileSync(src, source);
    fs.writeFileSync(tst, test);
    const r = spawnSync(
      "node",
      [CLI_PATH, src, ...extra, "--test", tst, "--json"],
      { encoding: "utf-8", timeout: 180000 },
    );
    return { status: r.status ?? -1, report: JSON.parse(r.stdout) as Report };
  }

  const statuses = (report: Report): string[][] =>
    report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status]));

  it("calls PRIVATE, PROTECTED and inherited methods", () => {
    const { status, report } = run(UNREACHED, METHODS_TEST);
    expect(report.diagnostics).toEqual([]);
    expect(statuses(report)).toEqual([
      ["private and protected methods", "passed"],
    ]);
    expect(status).toBe(0);
  });

  it("shares MAIN with the project's code, carrying state across tests", () => {
    const { status, report } = run(REACHED, PROGRAM_TEST, [
      "--feature",
      "+program_methods",
    ]);
    expect(report.diagnostics).toEqual([]);
    expect(statuses(report)).toEqual([
      ["writes MAIN", "passed"],
      ["sees what the previous test left", "passed"],
    ]);
    expect(status).toBe(0);
  });

  it("gives a MAIN no POU reaches one instance for the run", () => {
    const { status, report } = run(UNREACHED, UNREACHED_TEST);
    expect(report.diagnostics).toEqual([]);
    expect(statuses(report)).toEqual([
      ["first", "passed"],
      ["second", "passed"],
    ]);
    expect(status).toBe(0);
  });

  it("refuses a library block's PRIVATE method at analysis", () => {
    const libDir = path.join(dir, "lib");
    fs.mkdirSync(libDir, { recursive: true });
    const libSrc = path.join(dir, "lib.st");
    fs.writeFileSync(libSrc, LIB);
    const built = spawnSync(
      "node",
      [CLI_PATH, "--compile-lib", libSrc, "-o", libDir, "--lib-name", "plib"],
      { encoding: "utf-8", timeout: 180000 },
    );
    expect(built.status).toBe(0);
    const { status, report } = run(
      UNREACHED,
      `TEST 'lib'
VAR l : LibFB; END_VAR
ASSERT_EQ(l.LPriv(), 1);
END_TEST
`,
      ["-L", libDir],
    );
    expect(status).toBe(2);
    expect(
      report.diagnostics.map((d) => `${d.line}:${d.column} ${d.message}`),
    ).toEqual([
      "3:11 Cannot call PRIVATE method 'LPRIV' of library FUNCTION_BLOCK 'LIBFB' from a test; a test calls only the PUBLIC methods of a library block",
    ]);
  });
});
