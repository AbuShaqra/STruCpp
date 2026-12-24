// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Test files: a TEST or SETUP assigns to the VAR_OUTPUTs of an instance it MOCKs, and what that leaves behind. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const ROOT = path.resolve(__dirname, "../..");
const CLI = path.join(ROOT, "dist/node/cli.js");
const TWINCAT = ["--dialect-file", path.join(ROOT, "dialects/twincat3.json")];

let dir: string;
let files = 0;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-mocked-outputs-"));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(source: string, test: string, args: string[]): string {
  const n = files++;
  const st = path.join(dir, `p${n}.st`);
  const tests = path.join(dir, `t${n}.st`);
  fs.writeFileSync(st, source);
  fs.writeFileSync(tests, test);
  const done = spawnSync(
    process.execPath,
    [CLI, st, ...args, "--test", tests],
    { encoding: "utf8" },
  );
  return done.stdout + done.stderr;
}

const errorsOf = (test: string, args = TWINCAT): string[] =>
  [...run(SOURCE, test, args).matchAll(/:(\d+):\d+: error: (.*)/g)].map(
    (m) => `${m[1]}: ${m[2]}`,
  );

const SOURCE = `TYPE T : STRUCT v : INT := 4; END_STRUCT; E : (Red, Green, Blue); END_TYPE
FUNCTION_BLOCK Base VAR_OUTPUT inherited : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Sensor EXTENDS Base
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT value : INT := 1; arr : ARRAY[0..2] OF INT; st : T; txt : STRING; e1 : E; w : WORD; END_VAR
value := 7;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Ctrl
VAR s : Sensor; axes : ARRAY[0..2] OF Sensor; t1 : TON; END_VAR
VAR_OUTPUT o : INT; tq : BOOL; END_VAR
s(); t1(IN := TRUE, PT := T#1s); o := s.value + axes[1].value; tq := t1.Q;
END_FUNCTION_BLOCK
FUNCTION Give : BOOL VAR_OUTPUT x : INT; END_VAR x := 3; END_FUNCTION
VAR_GLOBAL gc : Ctrl; ga : ARRAY[0..1] OF Sensor; END_VAR
PROGRAM Main VAR fa : Ctrl; END_VAR fa(); END_PROGRAM
`;

const RUN = `SETUP
VAR sc : Ctrl; END_VAR
MOCK sc.s; sc.s.value := 11;
MOCK gc.t1;
END_SETUP
TEST 'outputs are set'
VAR c : Ctrl; i : INT; loc : Sensor; END_VAR
MOCK c.s; MOCK c.t1; MOCK loc;
loc.value := 3; ASSERT_EQ(loc.value, 3);
c.s.value := 80; c.s.arr[2] := 5; c.s.st.v := 9; c.s.txt := 'abc'; c.s.e1 := Blue; c.s.w.3 := TRUE; c.s.inherited := 12;
c.t1.Q := TRUE;
c();
ASSERT_EQ(c.o, 81); ASSERT_TRUE(c.tq);
ASSERT_EQ(c.s.arr[2], 5); ASSERT_EQ(c.s.st.v, 9); ASSERT_EQ(c.s.txt, 'abc'); ASSERT_EQ(c.s.e1, Blue);
ASSERT_EQ(c.s.w, 8); ASSERT_EQ(c.s.inherited, 12);
sc(); ASSERT_EQ(sc.o, 12);
FOR i := 0 TO 2 DO MOCK gc.axes[i]; gc.axes[i].value := i + 20; gc.axes[i].st.v := i; END_FOR;
ASSERT_EQ(gc.axes[2].value, 22);
MOCK gc.s; gc.s.txt := 'zz'; gc.s.value := 6; gc.s.value := 7;
MOCK ga[1]; IF TRUE THEN ga[1].value := 10; END_IF; ASSERT_EQ(ga[1].value, 10);
gc.t1.Q := TRUE; ASSERT_TRUE(gc.t1.Q);
END_TEST
TEST 'the former values are back'
ASSERT_EQ(gc.s.value, 1); ASSERT_EQ(gc.s.txt, ''); ASSERT_EQ(gc.axes[2].value, 1); ASSERT_EQ(gc.axes[2].st.v, 4);
ASSERT_EQ(ga[1].value, 1); ASSERT_FALSE(gc.t1.Q);
END_TEST
TEST 'a body run after the mock keeps what it stores'
gc(); ASSERT_EQ(gc.s.value, 7);
END_TEST
TEST 'as its value now'
ASSERT_EQ(gc.s.value, 7); MOCK gc.s; gc.s.value := 50;
END_TEST
TEST 'which is the former one'
ASSERT_EQ(gc.s.value, 7);
END_TEST
`;

describe.skipIf(!hasGpp)("outputs of a mocked instance", () => {
  it.each([
    ["the default set", []],
    ["TwinCAT", TWINCAT],
    ["iec-3", ["--dialect", "iec-3"]],
  ])(
    "are set and taken back: %s",
    (_, args) => {
      expect(run(SOURCE, RUN, args)).toContain("5 tests, 5 passed, 0 failed");
    },
    120_000,
  );

  it("through a pointer, a REFERENCE TO and a PROGRAM, and after a fault or a deletion", () => {
    const source = SOURCE.replace(
      "FUNCTION_BLOCK Sensor",
      "{attribute 'enable_dynamic_creation'}\nFUNCTION_BLOCK Sensor",
    );
    const test = `TEST 'set'
VAR p : POINTER TO Ctrl; r : REFERENCE TO Sensor; n : POINTER TO Sensor; END_VAR
p := ADR(gc); r REF= ga[0]; n := __NEW(Sensor);
MOCK p^.s; p^.s.value := 5; ASSERT_EQ(gc.s.value, 5);
MOCK r; r.value := 6; ASSERT_EQ(ga[0].value, 6);
MOCK Main.fa.s; Main.fa.s.value := 70; Main.fa(); ASSERT_EQ(Main.fa.o, 71);
MOCK n^; n^.value := 4; __DELETE(n);
END_TEST
TEST 'back'
ASSERT_EQ(gc.s.value, 1); ASSERT_EQ(ga[0].value, 1); ASSERT_EQ(Main.fa.s.value, 1);
END_TEST
TEST 'faults'
VAR a : ARRAY[0..1] OF INT; i : INT := 5; END_VAR
MOCK gc.s; gc.s.value := 9; a[i] := 1;
END_TEST
TEST 'back after the fault'
ASSERT_EQ(gc.s.value, 1);
END_TEST
`;
    const out = run(source, test, TWINCAT);
    expect(out).toMatch(/\[PASS\] back\r?\n/);
    expect(out).toContain("[PASS] back after the fault");
    expect(out).toContain("4 tests, 3 passed, 1 failed");
  }, 120_000);
});

describe("an output that no MOCK opens", () => {
  const refused = (name: string, block: string, instance?: string): string =>
    `'${name}' is a VAR_OUTPUT of FUNCTION_BLOCK '${block}'; from outside it can be read, not written` +
    (instance === undefined ? "" : `; a test sets it after 'MOCK ${instance}'`);

  it("is refused with the MOCK that opens it", () => {
    expect(
      errorsOf(`SETUP
VAR sc : Ctrl; END_VAR
sc.s.value := 1;
END_SETUP
TEARDOWN
sc.s.value := 1;
END_TEARDOWN
TEST 'a'
VAR c : Ctrl; i : INT; END_VAR
c.o := 1;
c.axes[1].st.v := 1;
gc.t1.Q := TRUE;
Main.fa.o := 1;
MOCK ga[1];
ga[0].value := 1;
ga[1].value := 1;
MOCK c;
c.o := 1;
c.s.value := 1;
END_TEST
TEST 'the MOCK of another test'
ga[1].value := 1;
END_TEST
TEST 'before the MOCK'
gc.o := 1;
MOCK gc;
END_TEST
`),
    ).toEqual([
      `3: ${refused("value", "Sensor", "sc.s")}`,
      `6: ${refused("value", "Sensor")}`,
      `10: ${refused("o", "Ctrl", "c")}`,
      `11: ${refused("st", "Sensor", "c.axes[1]")}`,
      `12: ${refused("Q", "TON", "gc.t1")}`,
      `13: ${refused("o", "Ctrl", "Main.fa")}`,
      `15: ${refused("value", "Sensor", "ga[0]")}`,
      `19: ${refused("value", "Sensor", "c.s")}`,
      `22: ${refused("value", "Sensor", "ga[1]")}`,
      `25: ${refused("o", "Ctrl", "gc")}`,
    ]);
  });

  it("stays refused as the target of an output, and a library block's internals too", () => {
    const errors = errorsOf(`TEST 'a'
VAR c : Ctrl; t : TON; END_VAR
MOCK c; MOCK t;
Give(x => c.o);
t.STATE := 1;
END_TEST
`);
    expect(errors[0]).toBe(`4: ${refused("o", "Ctrl")}`);
    expect(errors.some((e) => e.startsWith("5: "))).toBe(true);
  });

  it("is refused in a program, whose text names no MOCK", () => {
    const out = run(
      `${SOURCE}PROGRAM P2 VAR c : Ctrl; END_VAR c.o := 1; END_PROGRAM`,
      "TEST 'a' ASSERT_TRUE(TRUE); END_TEST",
      TWINCAT,
    );
    expect(out).toContain(refused("o", "Ctrl"));
    expect(out).not.toContain("MOCK");
  });
});
