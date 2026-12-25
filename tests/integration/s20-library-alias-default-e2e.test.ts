// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 102): a library alias TYPE's default is applied to a
 * program's variables. A constant default always worked; one that reads a
 * library global's member (`lg.q`) was dropped from the archive, so the
 * variable started at zero. The default is folded to the member's constant
 * initial value, so a consumer cannot capture a same-named object. A library
 * STRUCT field of a *constant* alias keeps its default; a field of a
 * global-reading alias still hits the library type-before-global ordering
 * (item 121's family).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const LIB = `FUNCTION_BLOCK FB_G
VAR q : INT := 7; END_VAR
END_FUNCTION_BLOCK

FUNCTION_BLOCK FB_L
VAR lt : LTIME := LTIME#2S; END_VAR
END_FUNCTION_BLOCK

FUNCTION_BLOCK FB_J
VAR q : INT := 99; END_VAR
END_FUNCTION_BLOCK

TYPE B2 : STRUCT q : INT := 7; END_STRUCT END_TYPE
TYPE D2 EXTENDS B2 : STRUCT s : INT; END_STRUCT END_TYPE

FUNCTION_BLOCK FB_I
VAR arr : ARRAY[0..1] OF INT := [1, 2]; lt : LTIME := LTIME#2S; END_VAR
END_FUNCTION_BLOCK

TYPE LColor : (Red, Green, Color); END_TYPE
FUNCTION_BLOCK FB_C
VAR color : LColor := LColor#Green; END_VAR
END_FUNCTION_BLOCK

TYPE LA : ARRAY[0..1] OF INT; END_TYPE
VAR_GLOBAL CONSTANT
  GA : LA := [5, 6];
END_VAR
TYPE LB : LA := GA; END_TYPE

VAR_GLOBAL
  lg : FB_G;
  lg2 : FB_L;
  lgd : D2;
  li : FB_I;
  lc : FB_C;
END_VAR

TYPE TI : INT := lg.q; END_TYPE
TYPE TC : INT := 5; END_TYPE
TYPE ST : STRUCT f : TC; END_STRUCT END_TYPE
TYPE TA : ARRAY[0..1] OF INT := [lg.q, 2]; END_TYPE
TYPE TR : INT(0..10) := lg.q; END_TYPE
TYPE ATT : TIME := lg2.lt; END_TYPE
TYPE T1 : INT := lgd.q; END_TYPE
TYPE T2 : ARRAY[0..1] OF INT := li.arr; END_TYPE
TYPE T3 : TIME := li.lt; END_TYPE
TYPE T4 : ARRAY[0..1] OF TIME := [li.lt, T#1s]; END_TYPE
TYPE TE2 : LColor := lc.color; END_TYPE
`;

const PROGRAM = `VAR_GLOBAL
  gg : TI;
END_VAR

PROGRAM Main
VAR
  g : TI;
  c : TC;
  s : ST;
  a : TA;
  t : TR;
  tm : ATT;
  t1 : T1;
  t2 : T2;
  t3 : T3;
  t4 : T4;
  arr : LB;
  r1, r2, r3, r4, r5, r6, r7, r8, r9, r10, r11 : INT;
END_VAR
  r1 := g;
  r2 := c;
  r3 := s.f;
  r4 := gg;
  r5 := a[0];
  r6 := t;
  r7 := t1;
  r8 := t2[1];
  r9 := TIME_TO_DINT(t3);
  r10 := TIME_TO_DINT(t4[0]);
  r11 := arr[0] + arr[1];
END_PROGRAM
`;

const SHADOW_PROGRAM = `PROGRAM Main
VAR
  lg : FB_J;
  g : TI;
  r : INT;
END_VAR
  r := g;
END_PROGRAM
`;

const SHADOW_TESTS = `TEST 'a local shadow does not capture the default'
  VAR m : Main; END_VAR
  m();
  ASSERT_EQ(m.r, 7);
END_TEST
`;

const TESTS = `TEST 'library alias defaults'
  VAR m : Main; END_VAR
  m();
  ASSERT_EQ(m.r1, 7);
  ASSERT_EQ(m.r2, 5);
  ASSERT_EQ(m.r3, 5);
  ASSERT_EQ(m.r4, 7);
  ASSERT_EQ(m.r5, 7);
  ASSERT_EQ(m.r6, 7);
  ASSERT_TRUE(m.tm = T#2S);
  ASSERT_EQ(m.r7, 7);
  ASSERT_EQ(m.r8, 2);
  ASSERT_EQ(m.r9, 2000);
  ASSERT_EQ(m.r10, 2000);
  ASSERT_EQ(m.r11, 11);
END_TEST
`;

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

describe.skipIf(!hasGpp)("S20 item 102: a library alias type's default", () => {
  let dir: string;
  const cli = (args: string[]) =>
    spawnSync("node", [CLI_PATH, ...args], {
      encoding: "utf-8",
      timeout: 300000,
    });

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-102-"));
    fs.writeFileSync(path.join(dir, "lib.st"), LIB);
    fs.writeFileSync(path.join(dir, "main.st"), PROGRAM);
    fs.writeFileSync(path.join(dir, "main.test.st"), TESTS);
    fs.writeFileSync(path.join(dir, "shadow.st"), SHADOW_PROGRAM);
    fs.writeFileSync(path.join(dir, "shadow.test.st"), SHADOW_TESTS);
    fs.mkdirSync(path.join(dir, "lib"));
    const built = cli([
      "--compile-lib",
      path.join(dir, "lib.st"),
      "-o",
      path.join(dir, "lib"),
      "--lib-name",
      "libx",
      "--no-default-libs",
      "--feature",
      "+struct_extends",
    ]);
    // T4 stores an LTIME in a TIME: the warning a variable of it gets
    expect(built.stderr.match(/(?:warning|error): .*/g)).toEqual([
      "warning: Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
    ]);
    expect(built.status).toBe(0);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("does not let a local shadow capture the default's global", () => {
    const tested = cli([
      path.join(dir, "shadow.st"),
      "--no-default-libs",
      "-L",
      path.join(dir, "lib"),
      "--test",
      path.join(dir, "shadow.test.st"),
      "--json",
    ]);
    const report = JSON.parse(tested.stdout) as Report;
    expect(errorsOf(report)).toEqual([]);
    expect(
      report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
    ).toEqual([["a local shadow does not capture the default", "passed"]]);
    expect(tested.status).toBe(0);
  });

  it("applies the library defaults and runs with the local, global, array, subrange, struct, TIME and EXTENDS defaults", () => {
    const archive = JSON.parse(
      fs.readFileSync(path.join(dir, "lib", "libx.stlib"), "utf-8"),
    ) as {
      manifest: {
        types: Array<{ name: string; defaultValue?: string }>;
      };
    };
    const defaults = new Map(
      archive.manifest.types.map((t) => [t.name.toUpperCase(), t.defaultValue]),
    );
    expect(defaults.get("TI")).toBe("7");
    expect(defaults.get("TC")).toBe("5");
    expect(defaults.get("TA")).toBe("[7, 2]");
    expect(defaults.get("TR")).toBe("7");
    expect(defaults.get("ATT")).toBe("LTIME_TO_TIME(LTIME#2S)");
    expect(defaults.get("T1")).toBe("7");
    expect(defaults.get("T2")).toBe("[1, 2]");
    expect(defaults.get("T3")).toBe("LTIME_TO_TIME(LTIME#2S)");
    expect(defaults.get("T4")).toBe("[LTIME_TO_TIME(LTIME#2S), T#1S]");

    const tested = cli([
      path.join(dir, "main.st"),
      "--no-default-libs",
      "-L",
      path.join(dir, "lib"),
      "--test",
      path.join(dir, "main.test.st"),
      "--json",
    ]);
    const report = JSON.parse(tested.stdout) as Report;
    expect(errorsOf(report)).toEqual([]);
    expect(
      report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
    ).toEqual([["library alias defaults", "passed"]]);
    expect(tested.status).toBe(0);
  });
});
