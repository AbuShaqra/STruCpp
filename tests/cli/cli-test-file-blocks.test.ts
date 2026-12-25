// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The blocks of a test file and the names in them: large variables, mocks
 * through a base block, the order of SETUP, TEARDOWN and TEST, library blocks
 * that lack their library, enumerations, constants and messages.
 */
import { afterAll, describe, expect, it } from "vitest";
import { spawn } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const DIR = mkdtempSync(join(tmpdir(), "strucpp-cli-test-blocks-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

let cases = 0;

interface Outcome {
  status: number;
  /** stdout and stderr. */
  text: string;
}

/** Run the CLI in `cwd`. */
function cli(cwd: string, args: string[]): Promise<Outcome> {
  return new Promise((done, failed) => {
    const child = spawn("node", [CLI_PATH, ...args], { cwd });
    let text = "";
    child.stdout.on("data", (d) => (text += String(d)));
    child.stderr.on("data", (d) => (text += String(d)));
    child.on("error", failed);
    child.on("close", (status) => done({ status: status ?? -1, text }));
  });
}

/** A new directory that holds `files`. */
function folder(files: Record<string, string>): string {
  const cwd = join(DIR, `c${cases++}`);
  mkdirSync(cwd);
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(cwd, name), text, "utf-8");
  }
  return cwd;
}

const test = (source: string, tests: string, ...args: string[]) =>
  cli(folder({ "s.st": source, "t.st": tests }), [
    "s.st",
    "--test",
    "t.st",
    ...args,
  ]);

/** Expect that all `count` tests passed. */
function expectPassed(outcome: Outcome, count: number): void {
  expect(outcome.text).toContain(`${count} passed, 0 failed`);
  expect(outcome.status).toBe(0);
}

const TIMEOUT = 120_000;

describe.skipIf(!hasGpp).concurrent("large variables of a test file", () => {
  const LARGE = `FUNCTION_BLOCK F VAR b : ARRAY[0..1200000] OF LREAL; END_VAR b[1] := 2.0; END_FUNCTION_BLOCK\n`;

  it(
    "of a TEST are kept off the stack",
    async () => {
      const outcome = await test(
        LARGE,
        `TEST 'block' VAR f : F; END_VAR f(); ASSERT_EQ(f.b[1], 2.0); END_TEST
TEST 'array' VAR a : ARRAY[0..1200000] OF LREAL := [3.0, 4.0]; b : ARRAY[0..1200000] OF LREAL; END_VAR
b := a; ASSERT_EQ(b[1], 4.0); ASSERT_EQ(b[2], 0.0); END_TEST`,
      );
      expectPassed(outcome, 2);
    },
    TIMEOUT,
  );

  it(
    "of SETUP are kept off the stack",
    async () => {
      const outcome = await test(
        LARGE,
        `SETUP VAR f : F; END_VAR f(); END_SETUP
TEARDOWN f(); END_TEARDOWN
TEST 'setup' ASSERT_EQ(f.b[1], 2.0); END_TEST`,
      );
      expectPassed(outcome, 1);
    },
    TIMEOUT,
  );
});

describe.skipIf(!hasGpp).concurrent("MOCK through the base block", () => {
  const BLOCKS = `FUNCTION_BLOCK A VAR n : INT; END_VAR n := n + 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A VAR m : INT; END_VAR m := m + 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B VAR k : INT; END_VAR SUPER^(); k := k + 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK T EXTENDS TON VAR m : INT; END_VAR m := m + 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT AB VAR n : INT; END_VAR n := n + 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK AC EXTENDS AB VAR m : INT; END_VAR m := m + 1; END_FUNCTION_BLOCK
`;

  it(
    "mocks the instance, however it is named",
    async () => {
      const outcome = await test(
        BLOCKS,
        `TEST 'base' VAR b : B; r : REF_TO A; END_VAR r := REF(b); MOCK r^; r^(); b();
ASSERT_EQ(b.m, 0); MOCK_VERIFY_CALL_COUNT(r^, 2); MOCK_VERIFY_CALL_COUNT(b, 2); END_TEST
TEST 'derived' VAR b : B; r : REF_TO A; END_VAR r := REF(b); MOCK b; b(); MOCK_VERIFY_CALL_COUNT(r^, 1); END_TEST
TEST 'timer' VAR b : T; r : REF_TO TON; END_VAR r := REF(b); MOCK r^; r^(); ASSERT_EQ(b.m, 0); MOCK_VERIFY_CALL_COUNT(b, 1); END_TEST
TEST 'reference' VAR b : C; r : REFERENCE TO A; END_VAR r REF= b; MOCK r; r(); ASSERT_EQ(b.k, 0); MOCK_VERIFY_CALLED(b); END_TEST
TEST 'abstract' VAR b : AC; r : REF_TO AB; END_VAR r := REF(b); MOCK r^; r^(); ASSERT_EQ(b.m, 0); MOCK_VERIFY_CALLED(b); END_TEST
TEST 'not mocked' VAR b : C; END_VAR b(); ASSERT_EQ(b.n, 0); ASSERT_EQ(b.m, 1); ASSERT_EQ(b.k, 1); END_TEST`,
      );
      expectPassed(outcome, 6);
    },
    TIMEOUT,
  );

  it(
    "mocks library blocks and blocks that extend them",
    async () => {
      const cwd = folder({
        "l.st": `FUNCTION_BLOCK LA VAR_OUTPUT n : INT; END_VAR n := n + 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK LB EXTENDS LA VAR_OUTPUT m : INT; END_VAR
VAR x : INT; p : REF_TO INT := REF(x); END_VAR
VAR_TEMP t : INT; END_VAR SUPER^(); m := m + 1; END_FUNCTION_BLOCK`,
        "s.st": `FUNCTION_BLOCK D EXTENDS LB VAR_OUTPUT k : INT; END_VAR
VAR x2 : INT; p2 : REF_TO INT := REF(x2); END_VAR SUPER^(); k := k + 1; END_FUNCTION_BLOCK`,
        "t.st": `TEST 'library' VAR b : LB; r : REF_TO LA; END_VAR r := REF(b); MOCK r^; r^(); b();
ASSERT_EQ(b.m, 0); MOCK_VERIFY_CALL_COUNT(b, 2); END_TEST
TEST 'mixed' VAR b : D; r : REF_TO LA; q : REF_TO LB; END_VAR r := REF(b); q := REF(b); MOCK r^; r^(); q^();
ASSERT_EQ(b.k, 0); MOCK_VERIFY_CALL_COUNT(b, 2); MOCK_VERIFY_CALL_COUNT(q^, 2); END_TEST
TEST 'not mocked' VAR b : D; END_VAR b(); ASSERT_EQ(b.k, 1); ASSERT_EQ(b.m, 1); ASSERT_EQ(b.n, 1); END_TEST
TEST 'copied' VAR b, c : D; END_VAR MOCK b; c := b; c(); ASSERT_EQ(c.k, 0); MOCK_VERIFY_CALL_COUNT(c, 1); END_TEST`,
      });
      const built = await cli(cwd, [
        ..."--compile-lib l.st -o o --lib-name a".split(" "),
      ]);
      expect(built.status).toBe(0);
      expectPassed(await cli(cwd, "s.st --test t.st -L o".split(" ")), 4);
    },
    TIMEOUT,
  );
});

describe.concurrent("the order of a test file's blocks", () => {
  const F = `FUNCTION F : INT F := 1; END_FUNCTION\n`;

  it.skipIf(!hasGpp)(
    "is free",
    async () => {
      const outcome = await test(
        F,
        `TEST 'before' ASSERT_EQ(n, 1); n := 5; END_TEST
TEARDOWN n := 2; END_TEARDOWN
SETUP VAR n : INT; END_VAR n := 1; END_SETUP
TEST 'after' ASSERT_EQ(n, 1); END_TEST`,
      );
      expectPassed(outcome, 2);
    },
    TIMEOUT,
  );

  it(
    "names a second SETUP and a second TEARDOWN",
    async () => {
      const outcome = await test(
        F,
        `SETUP END_SETUP
TEARDOWN END_TEARDOWN
TEST 'a' END_TEST
setup END_SETUP
TEARDOWN END_TEARDOWN`,
      );
      expect(outcome.status).not.toBe(0);
      expect(outcome.text).toContain(
        "t.st:4:1: error: A test file has one SETUP: this is a second one",
      );
      expect(outcome.text).toContain(
        "t.st:5:1: error: A test file has one TEARDOWN: this is a second one",
      );
    },
    TIMEOUT,
  );
});

describe.concurrent("E.q beside a variable e : E in a test file", () => {
  const TYPES = `TYPE E : (q1, q2); END_TYPE\n`;

  it.skipIf(!hasGpp)(
    "is the value of the enumeration",
    async () => {
      const outcome = await test(
        TYPES,
        `SETUP VAR e : E; END_VAR e := E.q2; END_SETUP
TEARDOWN e := E.q1; END_TEARDOWN
TEST 'setup' ASSERT_EQ(e, E.q2); END_TEST
TEST 'statements' VAR e : E; END_VAR e := E.q2; ASSERT_EQ(E.q2, e);
IF e = E.q2 THEN e := E.q1; END_IF; CASE e OF E.q1: e := E.q2; END_CASE; ASSERT_EQ(e, q2); END_TEST
TEST 'initial value' VAR e : E := E.q2; END_VAR ASSERT_EQ(e, E#q2); END_TEST
TEST 'constant' VAR CONSTANT e : E := E.q2; END_VAR VAR x : E; END_VAR x := E.q1; ASSERT_NEQ(e, x); END_TEST`,
      );
      expectPassed(outcome, 4);
    },
    TIMEOUT,
  );

  it(
    "is refused where E has no such value or the variable has another name",
    async () => {
      const outcome = await test(
        TYPES,
        `TEST 'a' VAR e : E; x : E; END_VAR
e := E.q9;
e := x.q1;
END_TEST
TEST 'b' VAR e : INT; END_VAR
e := E.q1;
END_TEST`,
      );
      expect(outcome.status).not.toBe(0);
      expect(outcome.text).toContain("t.st:2:6: error: 'q9' is not a value");
      expect(outcome.text).toContain(
        "t.st:3:6: error: A variable of the enumeration 'E' has no member 'q1'",
      );
    },
    TIMEOUT,
  );
});

it.skipIf(!hasGpp)(
  "an initial value of a TEST reads a STRUCT and an ARRAY declared later",
  async () => {
    const outcome = await test(
      `TYPE P : STRUCT x : INT; y : INT; END_STRUCT; END_TYPE
TYPE AR : ARRAY[0..2] OF INT; END_TYPE
`,
      `TEST 'late' VAR p1 : P := (x := q.y, y := 2); q : P := (x := 1, y := 7);
a : AR := [b[1], 2, 3]; b : AR := [4, 5, 6]; END_VAR
ASSERT_EQ(p1.x, 7); ASSERT_EQ(a[0], 5); END_TEST`,
    );
    expectPassed(outcome, 1);
  },
  TIMEOUT,
);

describe.concurrent("a constant of a CONFIGURATION in a test's types", () => {
  const CONFIG = `PROGRAM P END_PROGRAM
CONFIGURATION C
VAR_GLOBAL CONSTANT c1 : INT := 2; END_VAR
VAR_GLOBAL v1 : INT := 2; END_VAR
RESOURCE R ON PLC
VAR_GLOBAL CONSTANT c2 : INT := 3; END_VAR
TASK T1(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P1 WITH T1 : P;
END_RESOURCE
END_CONFIGURATION
`;

  it.skipIf(!hasGpp)(
    "is a bound and a length",
    async () => {
      const outcome = await test(
        CONFIG,
        `SETUP VAR w : ARRAY[0..c1] OF INT; END_VAR w[2] := 4; END_SETUP
TEST 'names' VAR a : ARRAY[0..c1 * 2] OF INT; b : ARRAY[0..c2] OF INT; s : STRING[c1]; r : INT(0..c1) := c1; END_VAR
s := 'ab'; ASSERT_EQ(UPPER_BOUND(a, 1), 4); ASSERT_EQ(UPPER_BOUND(b, 1), 3);
ASSERT_EQ(UPPER_BOUND(w, 1), 2); ASSERT_EQ(w[2], 4); ASSERT_EQ(s, 'ab'); ASSERT_EQ(r, 2); END_TEST
TEST 'hides' VAR CONSTANT c1 : INT := 5; END_VAR VAR a : ARRAY[0..c1] OF INT; END_VAR ASSERT_EQ(UPPER_BOUND(a, 1), 5); END_TEST
TEST 'external' VAR_EXTERNAL CONSTANT c1 : INT; END_VAR VAR a : ARRAY[0..c1] OF INT; END_VAR ASSERT_EQ(UPPER_BOUND(a, 1), 2); END_TEST`,
      );
      expectPassed(outcome, 3);
    },
    TIMEOUT,
  );

  it(
    "is refused where it is a variable",
    async () => {
      const outcome = await test(
        CONFIG,
        `TEST 'a' VAR x : ARRAY[0..v1] OF INT; END_VAR END_TEST
TEST 'b' VAR c1 : INT; x : ARRAY[0..c1] OF INT; END_VAR END_TEST`,
      );
      expect(outcome.status).not.toBe(0);
      expect(outcome.text).toMatch(/t\.st:1:27: error: .*'v1' is not a const/);
      expect(outcome.text).toMatch(/t\.st:2:37: error: .*'c1' is not a const/);
    },
    TIMEOUT,
  );
});

it("--strict refuses the reserved names a test file declares", async () => {
  const files = [
    `FUNCTION F : INT F := 1; END_FUNCTION`,
    `SETUP VAR on : INT; END_VAR END_SETUP
TEST 'a' VAR step : INT; e : (move, other); END_VAR END_TEST`,
  ] as const;
  const strict = await test(...files, "--strict", "--list-tests");
  expect(strict.status).not.toBe(0);
  expect(strict.text).toContain("t.st:1:11: error: ON is a reserved name");
  expect(strict.text).toContain("t.st:2:14: error: STEP is a reserved name");
  expect(strict.text).toContain("t.st:2:31: error: MOVE is a reserved name");
  expect((await test(...files, "--list-tests")).status).toBe(0);
}, 120_000);

describe.concurrent("a library block whose own library is not loaded", () => {
  const LIBS = resolve(__dirname, "../../libs");
  const SOURCE = `FUNCTION F : INT F := FA2(); END_FUNCTION`;

  /** Run `tests` on `source` with library A, whose blocks need TON, and no TON. */
  async function runWithoutTon(
    source: string,
    tests: string,
  ): Promise<Outcome> {
    const cwd = folder({
      "l.st": `FUNCTION_BLOCK FA VAR_OUTPUT q : BOOL; END_VAR VAR f : TON; END_VAR f(IN := TRUE, PT := T#1s); q := f.Q; END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA VAR z : INT; END_VAR z := 1; END_FUNCTION_BLOCK
FUNCTION FA2 : INT FA2 := 4; END_FUNCTION
FUNCTION FA3 : BOOL VAR f : TON; END_VAR FA3 := f.Q; END_FUNCTION
VAR_GLOBAL gfa : FA; gn : INT := 3; END_VAR`,
      "s.st": source,
      "t.st": tests,
    });
    const built = await cli(cwd, [
      ..."--compile-lib l.st -o a --lib-name A -L".split(" "),
      LIBS,
    ]);
    expect(built.status).toBe(0);
    return cli(cwd, "s.st --test t.st -L a --no-default-libs".split(" "));
  }

  it.skipIf(!hasGpp)(
    "is left out where nobody uses it",
    async () => {
      const tests = `TEST 'a' ASSERT_EQ(F(), 4); ASSERT_EQ(FA2(), 4); ASSERT_EQ(gn, 3); END_TEST`;
      expectPassed(await runWithoutTon(SOURCE, tests), 1);
      // A TON of the sources comes after the library's classes
      const own = `FUNCTION_BLOCK TON VAR_INPUT IN : BOOL; PT : TIME; END_VAR
VAR_OUTPUT Q : BOOL; ET : TIME; END_VAR Q := IN; END_FUNCTION_BLOCK\n`;
      expectPassed(await runWithoutTon(own + SOURCE, tests), 1);
    },
    TIMEOUT,
  );

  it.each([
    ["a block", "VAR f : FB; END_VAR f();"],
    ["a FUNCTION", "VAR x : BOOL; END_VAR x := FA3();"],
    ["a global", "ASSERT_FALSE(gfa.q);"],
  ])(
    "is named where only the test uses it: %s",
    async (_what, body) => {
      const outcome = await runWithoutTon(SOURCE, `TEST 'a' ${body} END_TEST`);
      expect(outcome.status).not.toBe(0);
      expect(outcome.text).toContain(
        "needs 'TON' of library 'iec-standard-fb', which is not loaded: load 'iec-standard-fb' too",
      );
      expect(outcome.text).not.toContain("C++ compilation failed");
    },
    TIMEOUT,
  );
});

describe.concurrent("messages of a test file", () => {
  const SOURCE = `TYPE E : (q1, q2); END_TYPE
FUNCTION_BLOCK FD VAR_OUTPUT e : E := q2; x : INT; END_VAR
METHOD M : INT M := 1; END_METHOD
ACTION Act: x := 1; END_ACTION
END_FUNCTION_BLOCK
PROGRAM P VAR e : E := q2; t : LTIME := LTIME#1s; d : LDATE; b : FD; a : ARRAY[0..1] OF E := [q2, q2]; END_VAR ; END_PROGRAM
`;

  it.skipIf(!hasGpp)(
    "show the members of a PROGRAM by their type",
    async () => {
      const { text } = await test(
        SOURCE,
        `TEST '1' ASSERT_EQ(P.e, q1); END_TEST
TEST '2' ASSERT_EQ(P.t, LTIME#2s); END_TEST
TEST '3' ASSERT_EQ(P.d, LDATE#2020-01-01); END_TEST
TEST '4' ASSERT_EQ(P.b.e, q1); END_TEST
TEST '5' ASSERT_EQ(P.a[0], q1); END_TEST`,
      );
      expect(text).toContain("P.e expected q1, got q2");
      expect(text).toContain("P.t expected LTIME#2s, got LTIME#1s");
      expect(text).toContain(
        "P.d expected LDATE#2020-01-01, got LDATE#1970-01-01",
      );
      expect(text).toContain("P.b.e expected q1, got q2");
      expect(text).toContain("P.a[0] expected q1, got q2");
    },
    TIMEOUT,
  );

  it.skipIf(!hasGpp)(
    "leave the members of a PROGRAM usable, a REF_TO and a bit included",
    async () => {
      const outcome = await test(
        `FUNCTION_BLOCK FA VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR VAR x : INT; END_VAR x := i; o := x * 2; END_FUNCTION_BLOCK
PROGRAM MAIN VAR fa : FA; arr : ARRAY[0..1] OF FA; w : WORD; r : REF_TO INT; k : INT; END_VAR fa(i := k); END_PROGRAM`,
        `TEST 'a' VAR n : INT; END_VAR MAIN.k := 3; MAIN(); ASSERT_EQ(MAIN.fa.x, 3); MAIN.fa.x := 9; ASSERT_EQ(MAIN.fa.x, 9);
MAIN.arr[1](i := 4); ASSERT_EQ(MAIN.arr[1].o, 8); MAIN.w := 16#8; ASSERT_TRUE(MAIN.w.3);
MAIN.r := REF(MAIN.k); MAIN.r^ := 12; n := MAIN.k; ASSERT_EQ(n + MAIN.k, 24); END_TEST`,
      );
      expectPassed(outcome, 1);
    },
    TIMEOUT,
  );

  it.skipIf(!hasGpp)(
    "spell a library enumeration's values as its library does",
    async () => {
      const cwd = folder({
        "l.st": `TYPE LE : (q1, q2); END_TYPE\nFUNCTION LF : LE LF := q2; END_FUNCTION`,
        "s.st": "FUNCTION F : INT F := 1; END_FUNCTION",
        "t.st": "TEST 'a' ASSERT_EQ(LF(), q1); END_TEST",
      });
      await cli(cwd, "--compile-lib l.st -o o --lib-name a".split(" "));
      const { text } = await cli(cwd, "s.st --test t.st -L o".split(" "));
      expect(text).toContain("LF() expected q1, got q2");
    },
    TIMEOUT,
  );

  it(
    "give the errors in one round",
    async () => {
      const { text } = await test(
        SOURCE,
        `TEST 'a' VAR i : INT; END_VAR
ASSERT_TRUE(i);
zz := 1;
i := 'b';
i := zz.y;
EXIT;
CONTINUE;
END_TEST`,
      );
      const at = [...text.matchAll(/t\.st:(\d+):\d+: error/g)].map((m) => m[1]);
      expect(at.sort()).toEqual(["2", "3", "4", "5", "6", "7"]);
    },
    TIMEOUT,
  );

  it(
    "ask for the call of a METHOD or ACTION without parentheses",
    async () => {
      const { text } = await test(
        SOURCE,
        `SETUP VAR g : FD; END_VAR g.Act; END_SETUP
TEST 'a' VAR f : FD; END_VAR f.M; f.x; f.M; END_TEST`,
      );
      expect(text).toContain("t.st:1:27: error: 'Act' is an ACTION of 'FD'");
      const call = "error: 'M' is a METHOD of 'FD', not a variable: call it";
      expect(text).toContain(`t.st:2:30: ${call}`);
      expect(text).toContain(`t.st:2:40: ${call}`);
      expect(text).toContain("t.st:2:38: error: Unexpected `;`");
    },
    TIMEOUT,
  );

  it(
    "say that MOCK_FUNCTION takes no METHOD",
    async () => {
      const { text } = await test(
        SOURCE,
        `TEST 'a' VAR b : FD; END_VAR MOCK_FUNCTION b.M RETURNS 1; END_TEST`,
      );
      expect(text).toContain(
        "MOCK_FUNCTION takes the name of a FUNCTION, not a path: a METHOD cannot be mocked",
      );
    },
    TIMEOUT,
  );

  it(
    "write an enumeration's value as it is declared",
    async () => {
      const { text } = await test(
        SOURCE,
        `TEST 'a' VAR x : E; q1 : INT; END_VAR q1 := q1 + 1; x := x.q2; END_TEST`,
      );
      expect(text).toContain("write E#q1 for the enumerator");
      expect(text).toContain("write E#q2 for the value");
    },
    TIMEOUT,
  );
});
