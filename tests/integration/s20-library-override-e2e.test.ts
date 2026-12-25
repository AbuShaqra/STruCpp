// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 91): a user library built with --compile-lib declares
 * MC_Power (bundled in plcopen-softmotion) and R_TRIG (bundled in
 * iec-standard-fb, where CTU holds one). The program uses both and CTU; the
 * user's declarations win with a warning naming both libraries, the bundled
 * CTU runs on the user's R_TRIG, the binary runs, and a --test file MOCKs an
 * instance of the overriding MC_Power. A library whose R_TRIG lacks Q is
 * refused once the program uses CTU, and builds when it does not.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp, runProgramRaw } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");
const LIBS_DIR = path.resolve(__dirname, "../../libs");

const MOCKS = `FUNCTION_BLOCK MC_Power
VAR_IN_OUT Axis : AXIS_REF_SM3; END_VAR
VAR_INPUT Enable : BOOL; END_VAR
VAR_OUTPUT Status : BOOL; Calls : INT; END_VAR
Status := Enable;
Calls := Calls + 1;
END_FUNCTION_BLOCK

FUNCTION_BLOCK R_TRIG
VAR_INPUT CLK : BOOL; END_VAR
VAR_OUTPUT Q : BOOL; Edges : INT; END_VAR
VAR prev : BOOL; END_VAR
Q := CLK AND NOT prev;
prev := CLK;
IF Q THEN Edges := Edges + 1; END_IF
END_FUNCTION_BLOCK
`;

const BAD = `FUNCTION_BLOCK R_TRIG
VAR_INPUT CLK : BOOL; END_VAR
VAR_OUTPUT Pulse : BOOL; END_VAR
Pulse := CLK;
END_FUNCTION_BLOCK
`;

const SOURCE = `PROGRAM Main
VAR
  ax : AXIS_REF_SM3; p : MC_Power; c : CTU; r : R_TRIG;
  x : BOOL; calls : INT; cv : INT; edges : INT;
END_VAR
x := NOT x;
p(Axis := ax, Enable := TRUE);
c(CU := x, PV := 100);
r(CLK := x);
calls := p.Calls;
cv := c.CV;
edges := r.Edges;
END_PROGRAM

CONFIGURATION Cfg
RESOURCE Res ON PLC
  TASK T (INTERVAL := T#10ms, PRIORITY := 1);
  PROGRAM Inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

const TESTS = `TEST 'user blocks run'
  VAR m : Main; END_VAR
  m(); m(); m();
  ASSERT_EQ(m.p.Calls, 3);
  ASSERT_TRUE(m.p.Status);
  ASSERT_EQ(m.c.CV, 2);
  ASSERT_EQ(m.r.Edges, 2);
END_TEST

TEST 'mock the overriding MC_Power'
  VAR m : Main; END_VAR
  MOCK m.p;
  m(); m();
  MOCK_VERIFY_CALL_COUNT(m.p, 2);
  ASSERT_EQ(m.p.Calls, 0);
  ASSERT_FALSE(m.p.Status);
END_TEST

TEST 'mock the user R_TRIG inside the bundled CTU'
  VAR m : Main; END_VAR
  MOCK m.c.CU_T;
  m(); m(); m();
  MOCK_VERIFY_CALLED(m.c.CU_T);
  ASSERT_EQ(m.c.CV, 0);
  ASSERT_EQ(m.r.Edges, 2);
END_TEST
`;

const WARNINGS = [
  "'MC_Power' from library 'motion_mocks' replaces the one in the bundled library 'plcopen-softmotion'",
  "'R_TRIG' from library 'motion_mocks' replaces the one in the bundled library 'iec-standard-fb'",
];

interface Report {
  files: Array<{ tests: Array<{ name: string; status: string }> }>;
  diagnostics: Array<{
    line: number;
    column: number;
    severity: string;
    message: string;
  }>;
}

/** The errors of a report; its warnings are listed beside them. */
const errorsOf = (report: Report) =>
  report.diagnostics.filter((d) => d.severity !== "warning");

describe.skipIf(!hasGpp)(
  "S20 item 91: a user library replaces bundled blocks",
  () => {
    let dir: string;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-override-"));
      for (const [name, src] of [
        ["motion_mocks", MOCKS],
        ["trig_bad", BAD],
      ] as const) {
        const libSrc = path.join(dir, `${name}.st`);
        fs.writeFileSync(libSrc, src);
        fs.mkdirSync(path.join(dir, name));
        const built = spawnSync(
          "node",
          [
            CLI_PATH,
            "--compile-lib",
            libSrc,
            "-o",
            path.join(dir, name),
            "--lib-name",
            name,
            "-L",
            LIBS_DIR,
          ],
          { encoding: "utf-8", timeout: 180000 },
        );
        expect(built.stderr).toBe("");
        expect(built.status).toBe(0);
      }
      fs.writeFileSync(path.join(dir, "main.st"), SOURCE);
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    const cli = (args: string[]) =>
      spawnSync("node", [CLI_PATH, ...args], {
        encoding: "utf-8",
        timeout: 300000,
      });

    it("builds and runs the program on the user's blocks, with a warning each", () => {
      const out = path.join(dir, "out");
      fs.mkdirSync(out);
      const r = cli([
        path.join(dir, "main.st"),
        "-L",
        path.join(dir, "motion_mocks"),
        "-o",
        path.join(out, "prog.cpp"),
        "--build",
      ]);
      expect(r.status).toBe(0);
      const text = r.stdout + r.stderr;
      for (const w of WARNINGS) expect(text).toContain(`warning: ${w}`);
      const header = fs.readFileSync(path.join(out, "prog.hpp"), "utf-8");
      expect(header.match(/class MC_POWER\s*[{:]/g)).toHaveLength(1);
      expect(header.match(/class R_TRIG\s*[{:]/g)).toHaveLength(1);
      // The REPL the build links: four cycles, then the program's values
      const run = runProgramRaw(path.join(out, "prog"), {
        input: "run 4\nget INST.CALLS\nget INST.CV\nget INST.EDGES\nquit\n",
        timeout: 60000,
      });
      expect(run.stdout).toMatch(/CALLS\D*4\b/);
      expect(run.stdout).toMatch(/CV\D*2\b/);
      expect(run.stdout).toMatch(/EDGES\D*2\b/);
    });

    it("runs a --test file that MOCKs the overriding blocks", () => {
      const tst = path.join(dir, "main.test.st");
      fs.writeFileSync(tst, TESTS);
      const r = cli([
        path.join(dir, "main.st"),
        "-L",
        path.join(dir, "motion_mocks"),
        "--test",
        tst,
        "--json",
      ]);
      const report = JSON.parse(r.stdout) as Report;
      expect(errorsOf(report)).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([
        ["user blocks run", "passed"],
        ["mock the overriding MC_Power", "passed"],
        ["mock the user R_TRIG inside the bundled CTU", "passed"],
      ]);
      expect(r.status).toBe(0);
    });

    it("refuses CTU on an R_TRIG without Q, and builds without CTU", () => {
      const out = path.join(dir, "bad");
      fs.mkdirSync(out);
      const refused = cli([
        path.join(dir, "main.st"),
        "-L",
        path.join(dir, "trig_bad"),
        "-o",
        path.join(out, "main.cpp"),
      ]);
      expect(refused.status).not.toBe(0);
      expect(refused.stdout + refused.stderr).toContain(
        "error: 'CTU' of the bundled library 'iec-standard-fb', which this program uses, " +
          "needs 'R_TRIG' of the bundled library 'iec-standard-fb', which library 'trig_bad' " +
          "replaces with a declaration it cannot use: output 'Q' is missing.",
      );
      const src = path.join(dir, "no-ctu.st");
      fs.writeFileSync(
        src,
        `PROGRAM Main
VAR r : R_TRIG; t : TON; END_VAR
r(CLK := TRUE);
t(IN := r.Pulse, PT := T#1S);
END_PROGRAM
`,
      );
      const tst = path.join(dir, "no-ctu.test.st");
      fs.writeFileSync(
        tst,
        `TEST 'pulse'
  VAR m : Main; END_VAR
  m();
  ASSERT_TRUE(m.r.Pulse);
  ASSERT_FALSE(m.t.Q);
END_TEST
`,
      );
      const built = cli([
        src,
        "-L",
        path.join(dir, "trig_bad"),
        "-o",
        path.join(out, "no-ctu.cpp"),
        "--build",
      ]);
      expect(built.status).toBe(0);
      const tested = cli([
        src,
        "-L",
        path.join(dir, "trig_bad"),
        "--test",
        tst,
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(errorsOf(report)).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["pulse", "passed"]]);
    });
  },
);
