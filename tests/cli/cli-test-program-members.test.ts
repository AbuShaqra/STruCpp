// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A PROGRAM's members in a test file, by the PROGRAM's name (`MAIN.x`) and
 * through a variable of its type (`m.x`): typed stores, and calls of what the
 * PROGRAM has.
 */
import { afterAll, describe, expect, it } from "vitest";
import { spawn } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const TWINCAT = resolve(__dirname, "../../dialects/twincat3.json");
const DIR = mkdtempSync(join(tmpdir(), "strucpp-cli-test-program-members-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));
const TIMEOUT = 120000;

const SOURCE = `FUNCTION_BLOCK FB
VAR_INPUT v : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
  M := v;
END_METHOD
o := v;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR k : INT; f : FB; r : REF_TO INT; a : ARRAY[1..2] OF FB; w : WORD; END_VAR
ACTION Act:
  k := 50;
END_ACTION
k := k + 1;
END_PROGRAM
`;

let cases = 0;

/** The status and output of the test run of `tests`. */
function run(
  tests: string,
  ...args: string[]
): Promise<{ status: number; text: string }> {
  const cwd = join(DIR, `c${cases++}`);
  mkdirSync(cwd);
  writeFileSync(join(cwd, "s.st"), SOURCE, "utf-8");
  writeFileSync(join(cwd, "t.st"), tests, "utf-8");
  return new Promise((done, failed) => {
    const child = spawn("node", [CLI_PATH, "s.st", "--test", "t.st", ...args], {
      cwd,
    });
    let text = "";
    child.stdout.on("data", (d) => (text += String(d)));
    child.stderr.on("data", (d) => (text += String(d)));
    child.on("error", failed);
    child.on("close", (status) => done({ status: status ?? -1, text }));
  });
}

const PROFILES: Array<[string, string[]]> = [
  ["the default set", []],
  ["the TwinCAT set", ["--dialect-file", TWINCAT]],
];

describe.each(PROFILES)("a PROGRAM's members in a test, %s", (_, args) => {
  it(
    "refuses a store of another type, a missing callee and a missing bit",
    async () => {
      const outcome = await run(
        `SETUP VAR s : MAIN; END_VAR
MAIN.k := 'a';
s.nope();
END_SETUP
TEARDOWN
MAIN.k := 'a';
END_TEARDOWN
TEST 'x' VAR m : MAIN; am : ARRAY[1..2] OF MAIN; pm : POINTER TO MAIN; x : INT; END_VAR
MAIN.k := 'a';
m.k := 'a';
m.nope();
m.k();
am[1].nope();
pm^.nope();
x := m.nope();
MAIN.nope();
MAIN.k();
MAIN.f.nope();
MAIN.w.16 := TRUE;
MAIN.k := REF(x);
END_TEST`,
        ...args,
      );
      expect(outcome.status).not.toBe(0);
      const noNope = "PROGRAM MAIN has no method or action 'nope'";
      const uncallable = (path: string): string =>
        `Cannot call '${path}': it is a member that is not a function block instance, not a method`;
      const found = outcome.text
        .split("\n")
        .filter((line) => line.includes("error:"))
        .sort((a, b) => Number(a.split(":")[1]) - Number(b.split(":")[1]));
      expect(found).toEqual([
        "t.st:2:11: error: Cannot assign STRING to INT",
        `t.st:3:1: error: ${noNope}`,
        "t.st:6:11: error: Cannot assign STRING to INT",
        "t.st:9:11: error: Cannot assign STRING to INT",
        "t.st:10:8: error: Cannot assign STRING to INT",
        `t.st:11:1: error: ${noNope}`,
        `t.st:12:1: error: ${uncallable("m.k")}`,
        `t.st:13:7: error: ${noNope}`,
        `t.st:14:5: error: ${noNope}`,
        `t.st:15:6: error: ${noNope}`,
        `t.st:16:1: error: ${noNope}`,
        `t.st:17:1: error: ${uncallable("MAIN.k")}`,
        "t.st:18:8: error: Function block 'FB' has no method 'nope'",
        "t.st:19:1: error: Bit index 16 is out of range for type WORD (0..15)",
        "t.st:20:11: error: REF gives a 64-bit address, which INT cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT",
      ]);
    },
    TIMEOUT,
  );

  it.skipIf(!hasGpp)(
    "stores, reads and calls what the PROGRAM has",
    async () => {
      const outcome = await run(
        `TEST 'x' VAR m : MAIN; y : INT := 4; END_VAR
m.f(v := 3); MAIN.f(v := 4); m.a[1](v := 5); MAIN.a[2](v := 6);
ASSERT_EQ(m.f.o + MAIN.f.o + m.a[1].o + MAIN.a[2].o, 18);
m.Act(); MAIN.Act(); m(); MAIN();
ASSERT_EQ(MAIN.k, 51); ASSERT_EQ(m.k, 51);
ASSERT_EQ(m.f.M(), 3); ASSERT_EQ(MAIN.f.M(), 4);
MAIN.r := REF(y); m.r := MAIN.r; m.r^ := 9;
ASSERT_EQ(y, 9); ASSERT_EQ(MAIN.r^, 9);
MAIN.w.15 := TRUE; ASSERT_EQ(MAIN.w, WORD#16#8000);
END_TEST`,
        ...args,
      );
      expect(outcome.text).toContain("1 passed, 0 failed");
      expect(outcome.status).toBe(0);
    },
    TIMEOUT,
  );
});

it(
  "refuses a call on a PROGRAM variable of a PROGRAM too",
  async () => {
    const cwd = join(DIR, "pou");
    mkdirSync(cwd);
    writeFileSync(
      join(cwd, "p.st"),
      `${SOURCE}PROGRAM P2 VAR p : MAIN; END_VAR
p.nope();
END_PROGRAM
`,
      "utf-8",
    );
    const text = await new Promise<string>((done, failed) => {
      const child = spawn("node", [CLI_PATH, "p.st", "-o", "p.cpp"], { cwd });
      let out = "";
      child.stdout.on("data", (d) => (out += String(d)));
      child.stderr.on("data", (d) => (out += String(d)));
      child.on("error", failed);
      child.on("close", () => done(out));
    });
    expect(text).toContain(
      "p.st:17:1: error: PROGRAM MAIN has no method or action 'nope'",
    );
  },
  TIMEOUT,
);
