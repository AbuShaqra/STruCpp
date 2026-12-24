/**
 * The `--test` run end to end: initial values, mocks, the clock, assertions of
 * long integers, and the report of a run that ends early.
 */
import { afterAll, describe, expect, it } from "vitest";
import { spawn } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const TWINCAT = resolve(__dirname, "../../dialects/twincat3.json");
const DIR = mkdtempSync(join(tmpdir(), "strucpp-cli-test-values-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

let cases = 0;

interface Outcome {
  status: number;
  stdout: string;
  stderr: string;
}

/** Run the CLI in a directory of its own that holds `files`. */
function run(files: Record<string, string>, args: string[]): Promise<Outcome> {
  const cwd = join(DIR, `c${cases++}`);
  mkdirSync(cwd);
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(cwd, name), text, "utf-8");
  }
  return new Promise((done, failed) => {
    const child = spawn("node", [CLI_PATH, ...args], { cwd });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += String(d)));
    child.stderr.on("data", (d) => (stderr += String(d)));
    child.on("error", failed);
    child.on("close", (status) =>
      done({ status: status ?? -1, stdout, stderr }),
    );
  });
}

const test = (source: string, tests: string, ...args: string[]) =>
  run({ "s.st": source, "t.st": tests }, ["s.st", "--test", "t.st", ...args]);

interface Report {
  files: Array<{
    tests: Array<{
      name: string;
      status: string;
      failures: Array<{ line: number; message: string; assertion: string }>;
    }>;
  }>;
  summary: Record<string, number>;
}

const SN = `FUNCTION_BLOCK Sn
VAR_OUTPUT v : INT := 7; END_VAR
v := 1;
END_FUNCTION_BLOCK
`;

describe.concurrent.skipIf(!hasGpp)("test runs", { timeout: 180000 }, () => {
  it("orders the initial values of SETUP and TEST variables by what they read", async () => {
    const { stdout, stderr } = await test(
      "FUNCTION_BLOCK Si VAR_INPUT v : INT; END_VAR END_FUNCTION_BLOCK",
      `SETUP VAR
  b : INT := a + 1; a : INT := 5;
  c : STRING := d; d : STRING := 'hello';
  e : INT := f[1]; f : ARRAY[0..1] OF INT := [5, 6];
  s : STRING := 'x';
END_VAR END_SETUP
TEST 'setup' ASSERT_EQ(b, 6); ASSERT_EQ(c, 'hello'); ASSERT_EQ(e, 6); END_TEST
TEST 'itself' VAR z : INT := z + 1; END_VAR ASSERT_EQ(z, 1); END_TEST
TEST 'hides' VAR s : STRING := s; END_VAR ASSERT_EQ(s, ''); END_TEST
TEST 'local' VAR b : INT := a + 1; a : INT := 9; x : Si := (v := y); y : INT := q; q : INT := 3; END_VAR
  ASSERT_EQ(b, 10); ASSERT_EQ(x.v, 3);
END_TEST
TEST 'reference' VAR r : REFERENCE TO INT REF= t; u : INT := r; t : INT := 8; END_VAR
  ASSERT_EQ(u, 8); r := 4; ASSERT_EQ(t, 4);
END_TEST`,
    );
    expect(stderr).toBe("");
    expect(stdout).toContain("5 tests, 5 passed, 0 failed");
  });

  it("mocks members of a PROGRAM, globals and references, for one test", async () => {
    const { stdout, stderr } = await test(
      `${SN}
TYPE ST : STRUCT f : Sn; END_STRUCT; END_TYPE
VAR_GLOBAL sn : Sn; gs : Sn; gst : ST; rr : REFERENCE TO Sn REF= gs; END_VAR
PROGRAM M VAR fa : Sn; END_VAR fa(); gs(); END_PROGRAM
FUNCTION_BLOCK Holder VAR r : REFERENCE TO Sn; END_VAR VAR_INPUT x : BOOL; END_VAR r(); END_FUNCTION_BLOCK`,
      `TEST 'program' MOCK M.fa; M(); M(); MOCK_VERIFY_CALLED(M.fa); MOCK_VERIFY_CALL_COUNT(M.fa, 2); ASSERT_EQ(M.fa.v, 7); END_TEST
TEST 'program after' M(); ASSERT_EQ(M.fa.v, 1); END_TEST
TEST 'global' MOCK sn; sn(); MOCK_VERIFY_CALLED(sn); ASSERT_EQ(sn.v, 7); END_TEST
TEST 'global after' sn(); ASSERT_EQ(sn.v, 1); END_TEST
TEST 'count' VAR m1 : M; END_VAR MOCK gs; m1(); MOCK_VERIFY_CALL_COUNT(gs, 1); END_TEST
TEST 'count again' VAR m1 : M; END_VAR MOCK gs; m1(); MOCK_VERIFY_CALL_COUNT(gs, 1); END_TEST
TEST 'struct' MOCK gst.f; gst.f(); MOCK_VERIFY_CALLED(gst.f); END_TEST
TEST 'global reference' MOCK rr; rr(); MOCK_VERIFY_CALLED(gs); MOCK_VERIFY_CALLED(rr); END_TEST
TEST 'reference' VAR f : Sn; a : REFERENCE TO Sn; END_VAR a REF= f; MOCK a; a(); MOCK_VERIFY_CALLED(f); END_TEST
TEST 'reference member' VAR f : Sn; h : Holder; END_VAR h.r REF= f; MOCK h.r; h(); MOCK_VERIFY_CALLED(f); END_TEST
TEST 'not mocked now' sn(); MOCK_VERIFY_CALLED(sn); END_TEST`,
    );
    expect(stderr).toBe("");
    expect(stdout).toContain("11 tests, 10 passed, 1 failed");
    expect(stdout).toContain("[FAIL] not mocked now");
  });

  it("mocks a global named by its list, and runs a file given twice once", async () => {
    const { stdout, stderr } = await run(
      {
        "s.st": `${SN}FUNCTION FF : INT FF := 1; END_FUNCTION`,
        "g.st": "VAR_GLOBAL f : Sn; n : INT := 4; END_VAR",
        "t.st": `TEST 'a' VAR n : INT; f : INT; END_VAR
MOCK GVL.f; GVL.f(); MOCK_VERIFY_CALLED(GVL.f); MOCK_VERIFY_CALL_COUNT(GVL.f, GVL.n - 3);
MOCK_FUNCTION FF RETURNS GVL.n; ASSERT_EQ(FF(), 4); ASSERT_EQ(GVL.f.v, 7);
END_TEST`,
      },
      // prettier-ignore
      ["s.st", "g.st", "--global-list", "g.st=GVL", "--dialect-file", TWINCAT,
        "--dialect", "twincat3", "--test", "t.st", "./t.st"],
    );
    expect(stderr).not.toContain("error");
    expect(stdout).toContain("1 test, 1 passed, 0 failed");
  });

  it("compares counts and integers exactly, and keeps the clock going forward", async () => {
    const { stdout } = await test(
      SN,
      `TEST 'near' VAR a : LINT := 9007199254740993; n : LINT := -1; u : ULINT := 18446744073709551615; END_VAR
  ASSERT_NEAR(a, LINT#9007199254740992, 1); ASSERT_NEAR(n, 1, 2); ASSERT_NEAR(1.5, 1, 0.5);
  ASSERT_NEAR(5, 6, 1.5); ASSERT_NEAR(u, u, 0);
END_TEST
TEST 'not near' VAR a : LINT := 9007199254740993; END_VAR ASSERT_NEAR(a, LINT#9007199254740992, 0); END_TEST
TEST 'signs' VAR n : LINT := -1; u : ULINT := 18446744073709551615; END_VAR ASSERT_NEAR(n, u, 5); END_TEST
TEST 'count' VAR f : Sn; END_VAR MOCK f; f(); MOCK_VERIFY_CALL_COUNT(f, 1); MOCK_VERIFY_CALL_COUNT(f, 4294967297); END_TEST
TEST 'back' VAR t : LINT := -5; END_VAR ADVANCE_TIME(T#5ms); ADVANCE_TIME(t); END_TEST
TEST 'far' VAR t : ULINT := 18446744073709551615; END_VAR ADVANCE_TIME(t); END_TEST
TEST 'end' VAR t : LINT := 9223372036854775807; END_VAR ADVANCE_TIME(t); ADVANCE_TIME(1); END_TEST`,
    );
    expect(stdout).toContain("[PASS] near");
    expect(stdout).toContain("7 tests, 1 passed, 6 failed");
    expect(stdout).toContain("f call count expected 4294967297, got 1");
    expect(stdout).toContain(
      "[FAIL] back (exception: ADVANCE_TIME takes no negative duration in TEST, line 8, task TEST 'back')",
    );
    expect(stdout).toContain(
      "[FAIL] far (exception: ADVANCE_TIME goes past the end of the clock's range in TEST, line 9",
    );
    expect(stdout).toContain("[FAIL] end (exception: ADVANCE_TIME goes past");
  });

  const RECURSION = `FUNCTION Rec : INT VAR_INPUT n : INT; END_VAR Rec := Rec(n + 1) + 1; END_FUNCTION`;
  const CRASH = `TEST 'ok' END_TEST
TEST 'bad' ASSERT_EQ(1, 2); END_TEST
TEST 'crash' ASSERT_EQ(Rec(1), 1); END_TEST
TEST 'after' END_TEST`;

  it("keeps the results before a crash, in text", async () => {
    const { status, stdout } = await test(RECURSION, CRASH);
    expect(status).toBe(1);
    expect(stdout).toContain("[PASS] ok");
    expect(stdout).toContain("[FAIL] bad");
    expect(stdout).toMatch(/\[FAIL\] crash \(crashed with /);
    expect(stdout).toContain("1 test was not run");
    expect(stdout).not.toContain("\x1e");
  });

  it("keeps the results before a crash, in JSON", async () => {
    const { status, stdout } = await test(RECURSION, CRASH, "--json");
    expect(status).toBe(1);
    const report = JSON.parse(stdout) as Report;
    expect(report.files[0]!.tests.map((t) => t.status)).toEqual([
      "passed",
      "failed",
      "faulted",
      "skipped",
    ]);
    expect(report.files[0]!.tests[2]!.failures).toMatchObject([
      { line: 3, assertion: "EXCEPTION" },
    ]);
    expect(report.summary).toMatchObject({ tests: 4, faulted: 1, skipped: 1 });
  });

  it("names the test that reached the time limit", async () => {
    const { status, stdout } = await test(
      SN,
      `TEST 'ok' END_TEST
TEST 'endless' VAR i : INT; END_VAR WHILE TRUE DO i := 1; END_WHILE; END_TEST`,
      "--test-timeout",
      "1.5",
    );
    expect(status).toBe(1);
    expect(stdout).toContain("[PASS] ok");
    expect(stdout).toContain(
      "[FAIL] endless (the test run took longer than its limit of 1.5 s, which --test-timeout <seconds> sets)",
    );
  });

  it("takes more than 1 MB of values, each shortened in its message", async () => {
    const tests = Array.from(
      { length: 60 },
      (_, i) => `TEST 't${i}' ASSERT_EQ(Fill(), 'x'); END_TEST`,
    );
    const { stdout } = await test(
      `FUNCTION Fill : STRING[60000] VAR i : INT; END_VAR
Fill := 'abcdefghijklmnopqrstuvwxyz'; FOR i := 1 TO 10 DO Fill := CONCAT(Fill, Fill); END_FOR; END_FUNCTION`,
      tests.join("\n"),
    );
    expect(stdout).toContain("60 tests, 0 passed, 60 failed");
    expect(stdout).toContain("... (26626 bytes)");
  });

  it("does not take a fault's line from the test's name", async () => {
    const { stdout } = await test(
      "INTERFACE I1 METHOD M END_METHOD END_INTERFACE FUNCTION D : INT VAR_INPUT n : INT; END_VAR\nD := 1 / n; END_FUNCTION",
      `TEST 'see, line 77' VAR p : I1; END_VAR p.M(); END_TEST
TEST 'see, line 78' ASSERT_EQ(D(0), 1); END_TEST`,
      "--json",
    );
    const report = JSON.parse(stdout) as Report;
    expect(
      report.files[0]!.tests.map((t) => t.failures.map((f) => f.line)),
    ).toEqual([[0], [2]]);
  });

  it("builds an ARRAY of a PROGRAM with a VAR_EXTERNAL", async () => {
    const { stdout, stderr } = await test(
      `PROGRAM PP VAR_EXTERNAL g : INT; END_VAR VAR k : INT; END_VAR g := g + 1; k := k + 1; END_PROGRAM
CONFIGURATION C VAR_GLOBAL g : INT; END_VAR RESOURCE R ON PLC TASK T(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM p1 WITH T : PP; END_RESOURCE END_CONFIGURATION`,
      `SETUP VAR a : ARRAY[0..1] OF PP; END_VAR END_SETUP
TEST 'a' a[1](); a[0](); a[1](); ASSERT_EQ(g, 3); ASSERT_EQ(a[1].k, 2); END_TEST
TEST 'b' VAR b : ARRAY[0..1, 0..2] OF PP; c : ARRAY[0..1] OF PP := [(k := 5), (k := 7)]; END_VAR
b[1, 1](); c[1](); ASSERT_EQ(c[1].k, 8); ASSERT_EQ(g, 5); END_TEST`,
    );
    expect(stderr).toBe("");
    expect(stdout).toContain("2 tests, 2 passed, 0 failed");
  });
});

describe.concurrent("test file refusals", { timeout: 60000 }, () => {
  /** The `line: message` of each error; no C++ is built. */
  async function errors(source: string, tests: string): Promise<string[]> {
    const { stderr, stdout } = await test(source, tests, "--gpp", "g++");
    expect(stdout).toBe("");
    return [...stderr.matchAll(/^\S+?:(\d+):\d+: error: (.*)$/gm)].map(
      (m) => `${m[1]}: ${m[2]}`,
    );
  }

  it("refuses to mock what is no instance of a FUNCTION_BLOCK", async () => {
    const wants = "takes an instance of a FUNCTION_BLOCK";
    expect(
      await errors(
        `TYPE ST : STRUCT q : INT; END_STRUCT; END_TYPE INTERFACE IF1 END_INTERFACE
FUNCTION_BLOCK Sn VAR_OUTPUT v : INT; END_VAR METHOD PUBLIC Meth END_METHOD v := 1; END_FUNCTION_BLOCK
PROGRAM M VAR k : INT; END_VAR k := 1; END_PROGRAM FUNCTION Fun : INT Fun := 1; END_FUNCTION`,
        `TEST 'a' VAR f : Sn; i : INT; a : ARRAY[0..2] OF Sn; p : REF_TO Sn; m1 : M; s : ST; itf : IF1; END_VAR
MOCK ghost;
MOCK i;
MOCK a;
MOCK p;
MOCK m1;
MOCK M;
MOCK Sn;
MOCK f.x;
MOCK f.Meth;
MOCK s.zz;
MOCK itf;
MOCK M.nope;
MOCK_VERIFY_CALLED(f.v);
MOCK_VERIFY_CALLED(Fun);
MOCK_VERIFY_CALL_COUNT(s, 1);
END_TEST`,
      ),
    ).toEqual([
      "2: Undeclared variable 'ghost'",
      `3: MOCK ${wants}; 'i' is of type INT`,
      `4: MOCK ${wants}; 'a' is an ARRAY`,
      `5: MOCK ${wants}; 'p' is a REF_TO`,
      `6: MOCK ${wants}; 'm1' is a PROGRAM`,
      `7: MOCK ${wants}; 'M' is a PROGRAM`,
      `8: MOCK ${wants}; 'Sn' is the FUNCTION_BLOCK itself, not an instance of it`,
      `9: MOCK ${wants}; FUNCTION_BLOCK 'Sn' has no variable 'x'`,
      `10: MOCK ${wants}; FUNCTION_BLOCK 'Sn' has no variable 'Meth'`,
      `11: MOCK ${wants}; STRUCT 'ST' has no member 'zz'`,
      `12: MOCK ${wants}; 'itf' is an INTERFACE variable`,
      "13: PROGRAM M has no variable 'NOPE'",
      `14: MOCK_VERIFY_CALLED ${wants}; 'f.v' is of type INT`,
      "15: 'Fun' names a function; call it with 'FUN(...)'",
      `16: MOCK_VERIFY_CALL_COUNT ${wants}; 's' is a STRUCT`,
    ]);
  });

  it("refuses a constant ADVANCE_TIME that is negative or too long", async () => {
    const negative =
      "ADVANCE_TIME takes no negative duration: the clock only goes forward";
    expect(
      await errors(
        SN,
        `TEST 'a'
ADVANCE_TIME(0);
ADVANCE_TIME(3 - 4);
ADVANCE_TIME(-1000000);
ADVANCE_TIME(LTIME#-5ms);
ADVANCE_TIME(ULINT#18446744073709551615);
END_TEST`,
      ).then((found) => found.sort()),
    ).toEqual([
      `3: ${negative}`,
      `4: ${negative}`,
      `5: ${negative}`,
      "6: ADVANCE_TIME takes at most 9223372036854775807 ns, the range of an LTIME",
    ]);
  });

  it("refuses a name as repetition count and a METHOD's variable", async () => {
    const repetition =
      "Cannot call 'K': a value of type 'INT' is not a function block instance; a repetition count is an unsigned integer literal";
    const variable =
      "'M' is a METHOD or ACTION of 'B', whose variables cannot be accessed from outside ('M.q')";
    const B =
      "FUNCTION_BLOCK B METHOD PUBLIC M : INT VAR q : INT; END_VAR q := 3; M := q; END_METHOD END_FUNCTION_BLOCK";
    const [list, inTest, member, inBody] = await Promise.all([
      errors(
        `VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
VAR_GLOBAL b : ARRAY[1..3] OF INT := [K(7)]; END_VAR
PROGRAM P VAR b : ARRAY[1..3] OF INT := [1, 2(K(7))]; END_VAR END_PROGRAM`,
        "TEST 'a' END_TEST",
      ),
      errors(
        SN,
        `SETUP VAR CONSTANT K : INT := 3; END_VAR
VAR b : ARRAY[1..3] OF INT := [K(7)]; END_VAR END_SETUP TEST 'a' END_TEST`,
      ),
      errors(
        B,
        `TEST 'a' VAR b1 : B; a : ARRAY[0..1] OF B; END_VAR
ASSERT_EQ(b1.M.q, 3);
b1.M.q := 3;
ASSERT_EQ(a[1].M.q, 3); END_TEST`,
      ),
      errors(
        `${B}
PROGRAM P VAR b1 : B; x : INT; END_VAR
x := b1.M.q; END_PROGRAM`,
        "TEST 'a' END_TEST",
      ),
    ]);
    expect(list.sort()).toEqual([`2: ${repetition}`, `3: ${repetition}`]);
    expect(inTest).toEqual([`2: ${repetition}`]);
    expect(member).toEqual([
      `2: ${variable}`,
      `3: ${variable}`,
      `4: ${variable}`,
    ]);
    expect(inBody).toEqual([`3: ${variable}`]);
  });

  it("refuses a TYPE and an ARRAY OF ARRAY that hold a PROGRAM", async () => {
    const P = "PROGRAM PP VAR k : INT; END_VAR k := k + 1; END_PROGRAM";
    const why =
      "cannot hold the PROGRAM 'PP'; declare a variable or a plain ARRAY of it";
    const [types, nested] = await Promise.all([
      errors(
        `${P}
TYPE A : ARRAY[0..1] OF PP; END_TYPE
TYPE S : STRUCT p : PP; END_STRUCT; END_TYPE`,
        "TEST 'a' END_TEST",
      ),
      errors(
        P,
        "TEST 'a' VAR b : ARRAY[0..1] OF ARRAY[1..2] OF PP; END_VAR END_TEST",
      ),
    ]);
    expect(types).toEqual([`2: TYPE 'A' ${why}`, `3: TYPE 'S' ${why}`]);
    expect(nested).toEqual([`1: An ARRAY OF ARRAY ${why}`]);
  });

  it("names the FUNCTION of the sources that a library FUNCTION of a test needs", async () => {
    const library = `FUNCTION LF : INT VAR_INPUT i : INT; END_VAR LF := i * 2; END_FUNCTION
FUNCTION LGet : INT LGet := LF(2); END_FUNCTION`;
    const built = await run({ "l.st": library }, [
      "--compile-lib",
      "l.st",
      "--lib-name",
      "mylib",
      "-o",
      join(DIR, "lib"),
    ]);
    expect(built.status).toBe(0);
    const { stderr } = await test(
      "FUNCTION LF : INT VAR_INPUT i : INT; END_VAR LF := i * 3; END_FUNCTION",
      "TEST 'a' ASSERT_EQ(LGet(), 4); END_TEST",
      "-L",
      join(DIR, "lib"),
    );
    expect(stderr).toContain(
      "s.st:1:1: error: 'LF' is declared here and also by library 'mylib', where 'LGet', which this program uses, depends on it. Rename the declaration.",
    );
  });
});
