// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 90): `--test --json` built with g++ and run. MOCK,
 * MOCK_VERIFY_CALLED and MOCK_VERIFY_CALL_COUNT on instances of library
 * function blocks: TON and CTU from the bundled library, the R_TRIG inside
 * CTU, a project block extending TON (its SUPER^() call skipped) and a TOF
 * inside it, and blocks of a user library built with --compile-lib: one held
 * in another library block that a project block holds, one extending another.
 * A mocked block keeps its outputs; a METHOD call on it still runs. A library
 * whose compiled C++ the test build cannot instrument is refused before g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const LIB = `FUNCTION_BLOCK LM_Power
VAR_INPUT Enable : BOOL; END_VAR
VAR_OUTPUT Status : BOOL; Calls : INT; END_VAR
Status := Enable;
Calls := Calls + 1;
END_FUNCTION_BLOCK

FUNCTION_BLOCK LM_AxisBase
VAR_INPUT Go : BOOL; END_VAR
VAR_OUTPUT Pos : INT; END_VAR
METHOD Jog : INT
VAR_INPUT d : INT; END_VAR
Pos := Pos + d;
Jog := Pos;
END_METHOD
Pos := Pos + 10;
END_FUNCTION_BLOCK

FUNCTION_BLOCK LM_Axis EXTENDS LM_AxisBase
VAR_OUTPUT Ready : BOOL; END_VAR
VAR power : LM_Power; END_VAR
power(Enable := Go);
Ready := power.Status;
SUPER^();
END_FUNCTION_BLOCK
`;

const SOURCE = `FUNCTION_BLOCK FB_X EXTENDS TON
VAR_OUTPUT n : INT; END_VAR
VAR inner : TOF; END_VAR
n := n + 1;
inner(IN := IN, PT := T#1S);
SUPER^();
END_FUNCTION_BLOCK

FUNCTION_BLOCK FB_Cell
VAR_OUTPUT done : BOOL; END_VAR
VAR axis : LM_Axis; END_VAR
axis(Go := TRUE);
done := axis.Ready;
END_FUNCTION_BLOCK

PROGRAM Main
VAR t : TON; c : CTU; x : FB_X; cell : FB_Cell; a : LM_Axis; b : LM_AxisBase; r : INT; END_VAR
t(IN := TRUE, PT := T#0S);
c(CU := TRUE, PV := 3);
x(IN := TRUE, PT := T#0S);
cell();
a(Go := TRUE);
b(Go := TRUE);
r := a.Jog(d := 1);
END_PROGRAM
`;

const TESTS = `TEST 'no mock'
  VAR m : Main; END_VAR
  m(); m();
  ASSERT_TRUE(m.t.Q);
  ASSERT_EQ(m.c.CV, 1);
  ASSERT_EQ(m.x.n, 2);
  ASSERT_TRUE(m.x.Q);
  ASSERT_TRUE(m.cell.done);
  ASSERT_EQ(m.a.Pos, 22);
  ASSERT_EQ(m.b.Pos, 20);
END_TEST

TEST 'mock TON keeps outputs'
  VAR m : Main; END_VAR
  m(); m();
  MOCK m.t;
  m(); m();
  MOCK_VERIFY_CALL_COUNT(m.t, 2);
  ASSERT_TRUE(m.t.Q);
  ASSERT_EQ(m.t.ET, T#0S);
END_TEST

TEST 'mock CTU and its inner R_TRIG'
  VAR m : Main; END_VAR
  MOCK m.c.CU_T;
  m();
  MOCK_VERIFY_CALL_COUNT(m.c.CU_T, 1);
  ASSERT_EQ(m.c.CV, 0);
  ASSERT_FALSE(m.c.Q);
END_TEST

TEST 'mock project FB extending TON'
  VAR m : Main; END_VAR
  MOCK m.x;
  m();
  MOCK_VERIFY_CALL_COUNT(m.x, 1);
  ASSERT_EQ(m.x.n, 0);
  ASSERT_FALSE(m.x.Q);
END_TEST

TEST 'mock library instance inside project FB extending TON'
  VAR m : Main; END_VAR
  MOCK m.x.inner;
  m(); m();
  MOCK_VERIFY_CALL_COUNT(m.x.inner, 2);
  ASSERT_EQ(m.x.n, 2);
  ASSERT_TRUE(m.x.Q);
END_TEST

TEST 'mock user library FB nested in library FB in project FB'
  VAR m : Main; END_VAR
  MOCK m.cell.axis.power;
  m();
  MOCK_VERIFY_CALL_COUNT(m.cell.axis.power, 1);
  ASSERT_FALSE(m.cell.done);
  ASSERT_EQ(m.cell.axis.power.Calls, 0);
  ASSERT_EQ(m.cell.axis.Pos, 10);
END_TEST

TEST 'mock derived library FB skips its body and SUPER'
  VAR m : Main; END_VAR
  MOCK m.a;
  m();
  MOCK_VERIFY_CALL_COUNT(m.a, 1);
  ASSERT_FALSE(m.a.Ready);
  ASSERT_EQ(m.a.Pos, 1);
END_TEST

TEST 'mock library base FB'
  VAR m : Main; END_VAR
  MOCK m.b;
  m();
  MOCK_VERIFY_CALLED(m.b);
  ASSERT_EQ(m.b.Pos, 0);
  ASSERT_EQ(m.a.Pos, 11);
END_TEST
`;

interface Report {
  files: Array<{ tests: Array<{ name: string; status: string }> }>;
  diagnostics: Array<{ line: number; column: number; message: string }>;
}

describe.skipIf(!hasGpp)("S20 item 90: MOCK of library FB instances", () => {
  let dir: string;
  let libDir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-mock-lib-"));
    libDir = path.join(dir, "lib");
    fs.mkdirSync(libDir);
    const libSrc = path.join(dir, "motion.st");
    fs.writeFileSync(libSrc, LIB);
    const built = spawnSync(
      "node",
      [CLI_PATH, "--compile-lib", libSrc, "-o", libDir, "--lib-name", "motion"],
      { encoding: "utf-8", timeout: 180000 },
    );
    expect(built.status).toBe(0);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** `--test --json` of `test` against SOURCE with the library in `lib`. */
  function run(test: string, lib: string): { status: number; report: Report } {
    const src = path.join(dir, `src-${String(Math.random()).slice(2)}.st`);
    const tst = path.join(dir, `t-${String(Math.random()).slice(2)}.test.st`);
    fs.writeFileSync(src, SOURCE);
    fs.writeFileSync(tst, test);
    const r = spawnSync(
      "node",
      [CLI_PATH, src, "-L", lib, "--test", tst, "--json"],
      { encoding: "utf-8", timeout: 180000 },
    );
    return { status: r.status ?? -1, report: JSON.parse(r.stdout) as Report };
  }

  it("mocks bundled, user-library, nested and extended library blocks", () => {
    const { status, report } = run(TESTS, libDir);
    expect(report.diagnostics).toEqual([]);
    expect(
      report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
    ).toEqual([
      ["no mock", "passed"],
      ["mock TON keeps outputs", "passed"],
      ["mock CTU and its inner R_TRIG", "passed"],
      ["mock project FB extending TON", "passed"],
      ["mock library instance inside project FB extending TON", "passed"],
      ["mock user library FB nested in library FB in project FB", "passed"],
      ["mock derived library FB skips its body and SUPER", "passed"],
      ["mock library base FB", "passed"],
    ]);
    expect(status).toBe(0);
  });

  it("refuses a MOCK of a library block whose C++ cannot take the hooks", () => {
    const foreign = path.join(dir, "foreign");
    fs.mkdirSync(foreign);
    const archive = JSON.parse(
      fs.readFileSync(path.join(libDir, "motion.stlib"), "utf-8"),
    ) as { chunks: Array<{ name: string; cpp: string }> };
    for (const chunk of archive.chunks) {
      if (chunk.name === "LM_POWER") {
        chunk.cpp = chunk.cpp.replace("operator()() {", "operator() () {");
      }
    }
    fs.writeFileSync(
      path.join(foreign, "motion.stlib"),
      JSON.stringify(archive),
    );
    const { status, report } = run(
      `TEST 'foreign'
VAR m : Main; END_VAR
MOCK m.cell.axis.power;
m();
END_TEST
TEST 'unmocked'
VAR m : Main; END_VAR
m(); m();
ASSERT_TRUE(m.cell.done);
END_TEST
`,
      foreign,
    );
    expect(status).toBe(2);
    expect(
      report.diagnostics.map((d) => `${d.line}:${d.column} ${d.message}`),
    ).toEqual([
      "3:1 MOCK: 'm.cell.axis.power' is an instance of 'LM_POWER' from library 'motion', whose compiled C++ this compiler cannot give the mock hooks; rebuild the library with this compiler (--compile-lib)",
    ]);
    // Without the MOCK the same archive builds and runs
    const plain = run(
      `TEST 'unmocked'
VAR m : Main; END_VAR
m(); m();
ASSERT_TRUE(m.cell.done);
END_TEST
`,
      foreign,
    );
    expect(plain.report.diagnostics).toEqual([]);
    expect(plain.status).toBe(0);
  });
});
