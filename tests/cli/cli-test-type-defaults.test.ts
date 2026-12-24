// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A TYPE's default in a test file names the globals, also where a SETUP or
 * TEST variable has a global's name; ADR of a number is refused there (g++).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "../integration/test-helpers.js";

const ROOT = path.resolve(__dirname, "../..");
const CLI = path.join(ROOT, "dist/node/cli.js");
const DIALECT = ["--dialect-file", path.join(ROOT, "dialects/twincat3.json")];

const LIBRARY = `VAR_GLOBAL CONSTANT LK : INT := 9; END_VAR
TYPE LT : INT := LK; LS1 : STRUCT z : INT := LK; w : ARRAY[0..1] OF LT; END_STRUCT END_TYPE
`;
const SOURCE = `VAR_GLOBAL CONSTANT K : INT := 7; END_VAR
TYPE
  T : STRUCT a : INT := K; b : INT := K + 1; END_STRUCT
  TI : INT := K * 2 + 1;
  TA : ARRAY[0..1] OF INT := [K, 2];
  TB : ARRAY[0..1] OF T := [(a := K), (b := K)];
  TC : T := (b := K + 3);
  TI2 : TI;
END_TYPE
PROGRAM Main VAR t1 : TI; END_VAR t1 := t1; END_PROGRAM
`;
const CONFIGURED = `TYPE TG : INT := G + 1; TH : ARRAY[0..1] OF INT := [G, G]; END_TYPE
PROGRAM Main VAR i : INT; END_VAR i := i; END_PROGRAM
CONFIGURATION C VAR_GLOBAL CONSTANT G : INT := 6; END_VAR
RESOURCE R ON P TASK T(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM M WITH T : Main; END_RESOURCE END_CONFIGURATION
`;
const TESTS = `SETUP
VAR LK : INT := 1; s1 : TI; END_VAR
s1 := s1;
END_SETUP
TEST 'hidden'
VAR K : INT := 3; t1 : TI; t2 : TI2; t3 : TA; t4 : TB; t5 : TC; l1 : LT; l2 : LS1; END_VAR
ASSERT_EQ(s1, 15);
ASSERT_EQ(t1, 15);
ASSERT_EQ(t2, 15);
ASSERT_EQ(t3[0], 7);
ASSERT_EQ(t4[0].a, 7);
ASSERT_EQ(t4[1].b, 7);
ASSERT_EQ(t5.b, 10);
ASSERT_EQ(l1, 9);
ASSERT_EQ(l2.w[1], 9);
END_TEST
TEST 'written beside defaults'
VAR K : INT := 3; t1 : ARRAY[0..1] OF TI := [K]; t2 : INT := K; t3 : ARRAY[0..1] OF T := [(a := K)];
  t4 : ARRAY[0..1, 0..1] OF TI := [[K], [K]]; t5 : ARRAY[0..2] OF LT := [2(K)]; END_VAR
ASSERT_EQ(t1[0], 3);
ASSERT_EQ(t1[1], 15);
ASSERT_EQ(t2, 3);
ASSERT_EQ(t3[0].a, 3);
ASSERT_EQ(t3[0].b, 8);
ASSERT_EQ(t3[1].a, 7);
ASSERT_EQ(t4[1, 0], 3);
ASSERT_EQ(t4[1, 1], 15);
ASSERT_EQ(t5[1], 3);
ASSERT_EQ(t5[2], 9);
END_TEST
TEST 'not hidden'
VAR t1 : TI; t2 : TA; END_VAR
ASSERT_EQ(t1, 15);
ASSERT_EQ(t2[0], 7);
END_TEST
`;

describe.skipIf(!hasGpp)("TYPE defaults in a test file", () => {
  let dir = "";
  const run = (args: string[]): string => {
    const r = spawnSync("node", [CLI, ...args], {
      cwd: dir,
      encoding: "utf-8",
      timeout: 120000,
    });
    return `${r.stdout}${r.stderr}`;
  };

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-test-defaults-"));
    fs.mkdirSync(path.join(dir, "libs"));
    fs.writeFileSync(path.join(dir, "lib.st"), LIBRARY);
    fs.writeFileSync(path.join(dir, "src.st"), SOURCE);
    fs.writeFileSync(path.join(dir, "defaults.test.st"), TESTS);
    fs.writeFileSync(path.join(dir, "cfg.st"), CONFIGURED);
    fs.writeFileSync(
      path.join(dir, "cfg.test.st"),
      "TEST 'a'\nVAR G : INT := 5; t : TG; h : TH; END_VAR\nASSERT_EQ(t, 7);\nASSERT_EQ(h[1], 6);\nASSERT_EQ(G, 5);\nEND_TEST\n",
    );
    fs.writeFileSync(
      path.join(dir, "adr.test.st"),
      "TEST 'adr'\nVAR p : POINTER TO INT := ADR(5); END_VAR\nASSERT_EQ(1, 1);\nEND_TEST\n",
    );
    run([
      "--compile-lib",
      "lib.st",
      "--lib-name",
      "LB",
      "-o",
      "libs",
      ...DIALECT,
    ]);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  it("read the globals past the test's own names", () => {
    expect(
      run(["src.st", "-L", "libs", "--test", "defaults.test.st", ...DIALECT]),
    ).toContain("3 tests, 3 passed, 0 failed");
  });

  it("read a CONFIGURATION's global past the test's own name", () => {
    expect(run(["cfg.st", "--test", "cfg.test.st", ...DIALECT])).toContain(
      "1 test, 1 passed, 0 failed",
    );
  });
  it("ADR of a number is refused", () => {
    expect(
      run(["src.st", "-L", "libs", "--test", "adr.test.st", ...DIALECT]),
    ).toContain(
      "2:27: error: ADR() requires a variable reference, not an expression",
    );
  });
});
