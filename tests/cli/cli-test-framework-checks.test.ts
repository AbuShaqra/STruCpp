/**
 * Test files: the words of the test syntax as names, nested mock statements,
 * mocked array elements, the declarations a test may hold, and the texts and
 * exit codes of a refused or failed run (built with g++ and run).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
let DIR = "";
let count = 0;

interface Run {
  status: number;
  out: string;
  err: string;
  cwd: string;
}

/** Runs the CLI on s.st, in a folder of its own holding `files`. */
function cli(files: Record<string, string>, args: string[]): Promise<Run> {
  const cwd = join(DIR, String(count++));
  mkdirSync(cwd);
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(cwd, name), text);
  }
  return new Promise((done) => {
    execFile(
      "node",
      [CLI_PATH, "s.st", ...args],
      { cwd, encoding: "utf-8", timeout: 110000 },
      (error, out, err) => {
        const code = error === null ? 0 : error.code;
        done({ status: typeof code === "number" ? code : -1, out, err, cwd });
      },
    );
  });
}

const test = (source: string, tests: string, ...flags: string[]) =>
  cli({ "s.st": source, "t.st": tests }, ["--test", "t.st", ...flags]);

const SENSOR = `FUNCTION_BLOCK Sn VAR_OUTPUT v : INT := 7; END_VAR v := 1; END_FUNCTION_BLOCK
`;

beforeAll(() => {
  if (!existsSync(CLI_PATH)) throw new Error(`CLI not built: ${CLI_PATH}`);
  DIR = mkdtempSync(join(tmpdir(), "strucpp-test-framework-checks-"));
});
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

describe.skipIf(!hasGpp)("words of the test syntax as names", () => {
  it("names members, methods, globals and variables", async () => {
    const r = await test(
      `FUNCTION_BLOCK B
VAR_INPUT test : INT; mock : INT; END_VAR
VAR_OUTPUT end_test : INT; assert_eq : INT; END_VAR
METHOD PUBLIC Setup : INT Setup := test * 4; END_METHOD
end_test := test; assert_eq := mock;
END_FUNCTION_BLOCK
VAR_GLOBAL mock : INT; returns : INT; teardown : BOOL; END_VAR
FUNCTION Advance_Time : INT Advance_Time := 9; END_FUNCTION
`,
      `SETUP
VAR setup, test : INT := 2; END_VAR
; setup := 5;
END_SETUP
TEARDOWN
setup := 1; teardown := FALSE;
END_TEARDOWN
TEST 'a'
VAR b1 : B; r : INT; mock_function : ARRAY[0..1] OF INT; mock : INT; END_VAR
b1(test := test, mock := 3, end_test => r);
ASSERT_EQ(r, 2); ASSERT_EQ(b1.end_test, 2); ASSERT_EQ(b1.assert_eq, 3);
ASSERT_EQ(b1.Setup(), 8);
b1.test := 4; ASSERT_EQ(b1.test, 4);
returns := mock + 1; ASSERT_EQ(returns, 1);
mock_function[1] := 4; ASSERT_EQ(mock_function[1] + setup, 9);
teardown := TRUE; IF teardown AND (mock = 0) THEN mock := 4; ELSE mock := 5; END_IF;
CASE mock OF 4: ASSERT_EQ(1, 1); test := 3; 5: mock := 1; ELSE ADVANCE_TIME(1); END_CASE;
ASSERT_EQ(test, 3);
FOR mock := 1 TO test DO r := mock; END_FOR; ASSERT_EQ(r, 3);
r := Advance_Time(); ASSERT_EQ(r, 9);
END_TEST
`,
    );
    expect(r.out + r.err).toContain("1 test, 1 passed, 0 failed");
  }, 120000);

  it("names what a mock statement and a type name", async () => {
    const r = await test(
      `${SENSOR}TYPE Test : (green, red); END_TYPE
FUNCTION Setup : INT Setup := 1; END_FUNCTION
FUNCTION Returns : INT Returns := 1; END_FUNCTION
`,
      `TEST 'a'
VAR mock : Sn; test : Sn; c : Test; d : Test := red; END_VAR
MOCK mock; mock(); MOCK test; test();
MOCK_VERIFY_CALLED(mock); MOCK_VERIFY_CALL_COUNT(test, 1);
MOCK_FUNCTION Setup RETURNS 4; ASSERT_EQ(Setup(), 4);
MOCK_FUNCTION Returns RETURNS 5; ASSERT_EQ(Returns(), 5);
c := d; ASSERT_EQ(c, Test#red);
END_TEST
`,
    );
    expect(r.out + r.err).toContain("1 test, 1 passed, 0 failed");
  }, 120000);
});

describe("words of the test syntax in an unfinished test file", () => {
  it.each([
    [
      "TEST 'a' MOCK; END_TEST",
      "Expected the name of an instance after `MOCK`, found `;`",
    ],
    ["TEST 'a' ADVANCE_TIME(); END_TEST", "`ADVANCE_TIME` needs the time"],
    [
      "TEST 'a' IF TRUE THEN ASSERT_EQ 1, 2; END_IF; END_TEST",
      "Expected `(` after `ASSERT_EQ`, found `1`",
    ],
    ["TEST 'a' VAR b1 : INT; END_VAR b1 b1; END_TEST", "identifier `b1`"],
    [
      "TEST 'a' VAR x : INT; END_VAR x := 1\nEND_TEST",
      "Expected `Semicolon`, found `END_TEST`",
    ],
    [
      "SETUP VAR x : INT; END_VAR x :=\nEND_SETUP",
      "Unexpected `END_SETUP` after `:=`",
    ],
  ])("%s", async (tests, message) => {
    const r = await test("FUNCTION F : INT F := 1; END_FUNCTION", tests);
    expect(r.status).toBe(1);
    expect(r.err).toContain(message);
  });
});

describe.skipIf(!hasGpp)("mock statements", () => {
  it("stand inside IF, CASE and loops", async () => {
    const r = await test(
      `${SENSOR}FUNCTION Fu : INT Fu := 1; END_FUNCTION
`,
      `TEST 'a' VAR f : Sn; k : INT; END_VAR
FOR k := 1 TO 3 DO IF k = 2 THEN MOCK f; END_IF; f(); END_FOR;
CASE k OF 4: MOCK_FUNCTION Fu RETURNS k; MOCK_VERIFY_CALLED(f); END_CASE;
WHILE k > 0 DO MOCK_VERIFY_CALL_COUNT(f, 2); k := 0; END_WHILE;
ASSERT_EQ(Fu(), 4);
END_TEST
TEST 'b' ASSERT_EQ(Fu(), 1); END_TEST
TEST 'c' VAR f : Sn; END_VAR IF TRUE THEN MOCK_VERIFY_CALLED(f); END_IF; END_TEST
`,
    );
    expect(r.out).toContain("[PASS] a");
    expect(r.out).toContain("[PASS] b");
    expect(r.out).toContain("MOCK_VERIFY_CALLED(f) expected TRUE, got FALSE");
  }, 120000);

  it("name an element of an ARRAY, and a path through one", async () => {
    const r = await test(
      `${SENSOR}FUNCTION_BLOCK C VAR ar : ARRAY[0..1] OF Sn; s2 : Sn; END_VAR ar[0](); ar[1](); s2(); END_FUNCTION_BLOCK
PROGRAM M VAR fa : Sn; fr : ARRAY[0..1] OF Sn; END_VAR fa(); fr[0](); fr[1](); END_PROGRAM
`,
      `SETUP VAR sa : ARRAY[0..1] OF Sn; i : INT := 1; END_VAR MOCK sa[i]; END_SETUP
TEST 'a' VAR c1 : C; cs : ARRAY[1..2] OF C; m1 : M; END_VAR
MOCK c1.ar[1]; MOCK cs[2].s2; MOCK cs[2].ar[0]; MOCK m1.fr[1];
c1(); cs[1](); cs[2](); m1(); sa[0](); sa[1]();
ASSERT_EQ(c1.ar[1].v, 7); ASSERT_EQ(c1.ar[0].v, 1);
ASSERT_EQ(cs[2].s2.v, 7); ASSERT_EQ(cs[1].s2.v, 1);
ASSERT_EQ(cs[2].ar[0].v, 7); ASSERT_EQ(cs[2].ar[1].v, 1);
ASSERT_EQ(sa[0].v, 1); ASSERT_EQ(sa[1].v, 7);
MOCK_VERIFY_CALLED(sa[1]); MOCK_VERIFY_CALL_COUNT(cs[2].s2, 1); MOCK_VERIFY_CALLED(m1.fr[1]);
END_TEST
TEST 'b' VAR f : ARRAY[0..1] OF Sn; END_VAR MOCK_VERIFY_CALLED(f [ 1 ]); END_TEST
`,
    );
    expect(r.out).toContain("[PASS] a");
    expect(r.out).toContain("MOCK_VERIFY_CALLED(f[1]) expected TRUE");
  }, 120000);

  it("name an instance behind a pointer, an alias and an array of arrays, nested too", async () => {
    const r = await test(
      `${SENSOR}TYPE Ar : ARRAY[0..1] OF Sn; A2 : ARRAY[0..1, 0..1] OF Sn; Pt : REF_TO Sn; AA : ARRAY[0..1] OF Ar;
St : STRUCT a : ARRAY[0..1] OF Sn; p : REF_TO Sn; END_STRUCT; END_TYPE
`,
      `TEST 'a' VAR f : Sn; p : REF_TO Sn; q : Pt; s : St; b : A2; c : AA; ap : ARRAY[0..1] OF REF_TO Sn; k : INT; END_VAR
p := REF(f); q := p; s.p := p; ap[1] := p;
IF TRUE THEN k := 1; MOCK p^; MOCK c[1][k]; k := 0; END_IF;
FOR k := 0 TO 1 DO MOCK b[k, 1]; MOCK s.a[k]; END_FOR;
MOCK_VERIFY_CALL_COUNT(q^, 0);
p^(); c[1][1](); c[0][1](); b[1, 1](); b[0, 0](); s.a[1]();
MOCK_VERIFY_CALL_COUNT(f, 1); MOCK_VERIFY_CALL_COUNT(s.p^, 1); MOCK_VERIFY_CALL_COUNT(ap[1]^, 1);
MOCK_VERIFY_CALLED(c[1][1]); MOCK_VERIFY_CALLED(b[1, 1]); MOCK_VERIFY_CALLED(s.a[1]);
ASSERT_EQ(f.v, 7); ASSERT_EQ(c[1][1].v, 7); ASSERT_EQ(c[0][1].v, 1); ASSERT_EQ(b[0, 0].v, 1);
END_TEST
`,
    );
    expect(r.out + r.err).toContain("1 test, 1 passed, 0 failed");
  }, 120000);

  it("refuse a step the path cannot take, once", async () => {
    const r = await test(
      `${SENSOR}TYPE St : STRUCT a : ARRAY[0..1] OF Sn; p : REF_TO Sn; END_STRUCT; END_TYPE
`,
      `TEST 'a' VAR f : Sn; s : St; b : ARRAY[0..1, 0..1] OF Sn; i : INT; END_VAR
MOCK i[1];
MOCK f^;
MOCK b[1];
MOCK s.p.v;
MOCK s . a [ 1 ] . v;
IF TRUE THEN MOCK s.p; END_IF;
END_TEST
`,
    );
    const wants = "MOCK takes an instance of a FUNCTION_BLOCK";
    expect(
      [...r.err.matchAll(/^t\.st:(\d+):\d+: error: (.*)$/gm)].map(
        (m) => `${m[1]}: ${m[2]}`,
      ),
    ).toEqual([
      `2: ${wants}; 'i' is of type INT, which has no element to mock`,
      `3: ${wants}; 'f' is an instance of a FUNCTION_BLOCK, which cannot be dereferenced`,
      `4: ${wants}; 'b[1]' is an ARRAY`,
      `5: ${wants}; 's.p' is a REF_TO, which has no member to mock`,
      `6: ${wants}; 's.a[1].v' is of type INT`,
      `7: ${wants}; 's.p' is a REF_TO`,
    ]);
  });

  it("refuse what is no instance of a FUNCTION_BLOCK", async () => {
    const r = await test(
      `FUNCTION_BLOCK Sn VAR_OUTPUT v : INT; END_VAR METHOD PUBLIC Me : INT Me := 1; END_METHOD END_FUNCTION_BLOCK
PROGRAM M VAR fa : Sn; END_VAR fa(); END_PROGRAM
`,
      `TEST 'a' VAR i : INT; a : ARRAY[0..2] OF Sn; b : ARRAY[0..2] OF INT; p : REF_TO Sn; f : Sn; m1 : M; t : TON; END_VAR
MOCK f; MOCK t;
MOCK i;
IF TRUE THEN MOCK a; END_IF;
MOCK b[1];
MOCK p;
MOCK m1;
MOCK Sn;
MOCK f.Me;
MOCK_VERIFY_CALLED(f.v);
END_TEST
`,
    );
    expect(r.status).toBe(1);
    const lines = [
      ...r.err.matchAll(/^t\.st:(\d+):\d+: error: \S+ takes an/gm),
    ];
    expect(lines.map((m) => Number(m[1]))).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe.skipIf(!hasGpp)("values of a test", () => {
  it("are shown in a failure as their type writes them", async () => {
    const r = await test(
      `TYPE E : (ea, Eb := 5); E3 : E; LT : LTIME; END_TYPE
FUNCTION_BLOCK B VAR_OUTPUT k : (red, Green); END_VAR END_FUNCTION_BLOCK
`,
      `TEST 'a' VAR r : REAL := 0.1; END_VAR ASSERT_EQ(r, REAL#0.10000001); END_TEST
TEST 'b' VAR r : REAL := 0.3; END_VAR ASSERT_EQ(r, 0.3); END_TEST
TEST 'c' VAR r : REAL := 16777216.0; END_VAR ASSERT_EQ(r, 16777217.5); END_TEST
TEST 'd' VAR r : LREAL := 0.1; END_VAR ASSERT_EQ(r + 0.2, 0.3); END_TEST
TEST 'e' VAR r : REAL := 0.3; END_VAR ASSERT_NEAR(r, 0.3, 0); END_TEST
TEST 'f' VAR b : BOOL; END_VAR ASSERT_EQ(b, TRUE); END_TEST
TEST 'g' VAR a : LTIME := LTIME#1s; END_VAR ASSERT_EQ(a, LTIME#2s3ns); END_TEST
TEST 'h' VAR a : LDATE := LDATE#2020-01-01; END_VAR ASSERT_EQ(a, LDATE#2020-01-02); END_TEST
TEST 'i' VAR a : LTOD := LTOD#11:00:00; END_VAR ASSERT_EQ(a, LTOD#12:00:00); END_TEST
TEST 'j' VAR a : LDT := LDT#2020-01-01-12:00:00; END_VAR ASSERT_GT(a, LDT#2020-01-01-13:00:00); END_TEST
TEST 'k' VAR e : E := Eb; END_VAR ASSERT_EQ(e, ea); END_TEST
TEST 'l' VAR e : E3; END_VAR ASSERT_NEQ(e, ea); END_TEST
TEST 'm' VAR e : (One, two); END_VAR ASSERT_EQ(e, two); END_TEST
TEST 'n' VAR b1 : B; END_VAR ASSERT_EQ(b1.k, Green); END_TEST
TEST 'o' VAR l : LT; END_VAR ASSERT_EQ(l, LTIME#5ms); END_TEST
`,
    );
    const shown = [...r.out.matchAll(/ASSERT_\w+ failed: (.*)/g)];
    expect(shown.map((m) => m[1])).toEqual([
      "r expected 0.10000001, got 0.1",
      "r expected 0.3, got 0.30000001192092896",
      "r expected 16777217.5, got 16777216",
      "r + 0.2 expected 0.3, got 0.30000000000000004",
      "r expected 0.3 +/- 0, got 0.30000001192092896",
      "b expected TRUE, got FALSE",
      "a expected LTIME#2s3ns, got LTIME#1s",
      "a expected LDATE#2020-01-02, got LDATE#2020-01-01",
      "a expected LTOD#12:00:00, got LTOD#11:00:00",
      "a expected > LDT#2020-01-01-13:00:00, got LDT#2020-01-01-12:00:00",
      "e expected ea, got Eb",
      "e should not equal ea",
      "e expected two, got One",
      "b1.k expected Green, got red",
      "l expected LTIME#5ms, got LTIME#0ms",
    ]);
  }, 120000);

  it("start from the default of an alias or a subrange", async () => {
    const r = await test(
      `TYPE E : (ea, Eb := 5); E3 : E; LT : LTIME; SB : INT(3..10); END_TYPE
`,
      `SETUP VAR se : E3; sl : LT; ss : SB; END_VAR END_SETUP
TEST 'a' VAR e : E3; l : LT; s : SB; q : INT(2..5); END_VAR
ASSERT_EQ(se, ea); ASSERT_EQ(sl, LTIME#0s); ASSERT_EQ(ss, 3);
ASSERT_EQ(e, ea); ASSERT_EQ(l, LTIME#0s); ASSERT_EQ(s, 3); ASSERT_EQ(q, 2);
END_TEST
`,
    );
    expect(r.out + r.err).toContain("1 test, 1 passed, 0 failed");
  }, 120000);
});

/** The errors and warnings of a run, as `line: message`. */
const messages = (r: Run): string[] =>
  [...r.err.matchAll(/^t\.st:(\d+):\d+: (?:error|warning): (.*)$/gm)].map(
    (m) => `${m[1]}: ${m[2]}`,
  );

describe("variable sections of a test file", () => {
  it("are checked as a POU's", async () => {
    const r = await test(
      `TYPE AV : ARRAY[*] OF INT; END_TYPE
VAR_GLOBAL g1 : INT := 4; END_VAR
`,
      `SETUP VAR PUBLIC sp : INT; END_VAR
VAR RETAIN CONSTANT src : INT := 1; END_VAR END_SETUP
TEST 'a' VAR a : ARRAY[*] OF INT; END_VAR
VAR b : AV; END_VAR
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
VAR_GLOBAL g : INT; END_VAR
VAR_EXTERNAL g1 : INT := 4; END_VAR
VAR_TEMP RETAIN t : INT; END_VAR
END_TEST
`,
    );
    expect(r.status).toBe(1);
    const parameters = "it has no caller; declare the variables in VAR";
    expect(messages(r)).toEqual([
      "1: PUBLIC applies only to a VAR section of a FUNCTION_BLOCK, not to VAR here",
      "2: Variable cannot be both RETAIN and CONSTANT",
      "3: 'a' is a variable-length ARRAY[*] in TEST 'a': it needs fixed bounds there",
      "4: 'b' is a variable-length ARRAY[*] in TEST 'a': it needs fixed bounds there",
      `5: VAR_INPUT is not allowed in TEST 'a': ${parameters}`,
      `6: VAR_OUTPUT is not allowed in TEST 'a': ${parameters}`,
      `7: VAR_IN_OUT is not allowed in TEST 'a': ${parameters}`,
      "8: VAR_GLOBAL is not allowed in TEST 'a': a test names a global of the sources directly",
      "9: VAR_EXTERNAL 'g1' cannot have an initial value: the VAR_GLOBAL it names has it",
      "10: VAR_TEMP cannot be RETAIN",
    ]);
  });

  it.skipIf(!hasGpp)(
    "hold VAR, VAR_TEMP, VAR_EXTERNAL, CONSTANT and RETAIN",
    async () => {
      const r = await test(
        "VAR_GLOBAL g1 : INT := 4; END_VAR",
        `TEST 'a' VAR_EXTERNAL g1 : INT; END_VAR
VAR_TEMP t : INT := 2; END_VAR VAR RETAIN r : INT := 3; END_VAR
VAR CONSTANT c : INT := 4; END_VAR VAR a : ARRAY[1..c] OF INT; END_VAR
a[c] := t + r; ASSERT_EQ(a[4], 5); ASSERT_EQ(g1, 4);
END_TEST
`,
      );
      expect(r.out + r.err).toContain("1 test, 1 passed, 0 failed");
    },
    120000,
  );
});

describe.skipIf(!hasGpp)("rules of a POU in a test", () => {
  it("warn of a name that is a variable's and an enumerator's", async () => {
    const r = await test(
      "TYPE E : (ea, eb, ec); END_TYPE",
      `TEST 'a' VAR ea : INT := 1; ec : INT; e1 : E; e2 : E := E#ec; k : INT; END_VAR
e1 := ea;
CASE e2 OF
ec: k := 5; END_CASE;
ASSERT_EQ(e1, eb); ASSERT_EQ(k, 5);
END_TEST
`,
    );
    expect(r.out).toContain("1 test, 1 passed, 0 failed");
    const found = messages(r);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(/^2: 'ea' names both .* it means the variable/);
    expect(found[1]).toMatch(/^4: 'ec' names both .* it means the enumerator/);
  }, 120000);

  it("check the arguments of a PROGRAM called by its name", async () => {
    const program = `PROGRAM P VAR_INPUT q : INT; END_VAR VAR_IN_OUT g : INT; END_VAR g := q; END_PROGRAM
`;
    const [bound, wrong, strict] = await Promise.all([
      test(
        program,
        `TEST 'a' VAR i : INT; j : REAL; END_VAR
P(q := 3, g := i); ASSERT_EQ(i, 3);
P(q := 4, g := j); ASSERT_EQ(j, 4.0);
P(q := 5, g := i);
P(q := 6);
ASSERT_EQ(i, 6);
END_TEST
`,
      ),
      test(
        program,
        `TEST 'a' VAR s : STRING; i : INT; END_VAR
P(g := 3);
P(q := s, g := i);
END_TEST
`,
      ),
      test(program, "TEST 'a' P(); END_TEST", "--dialect", "iec-3"),
    ]);
    expect(bound.out).toContain("1 test, 1 passed, 0 failed");
    expect(messages(bound)).toContain(
      "5: VAR_IN_OUT 'g' is not assigned in this call; the call keeps the binding of the previous call",
    );
    expect(wrong.status).toBe(1);
    expect(messages(wrong)).toEqual([
      "2: VAR_IN_OUT 'g' must be bound to a variable, not a literal",
      "3: Cannot assign STRING to INT",
    ]);
    expect(messages(strict)).toEqual([
      "1: VAR_IN_OUT 'g' is not assigned in this call",
    ]);
  }, 120000);

  it("ADVANCE_TIME takes a subrange of an integer", async () => {
    const r = await test(
      `TYPE SB : INT(0..10); SA : SB; EN : (e1, e2); END_TYPE
`,
      `TEST 'a' VAR x : SB := 5; y : SA := 2; z : INT(1..4); a : ARRAY[0..1] OF SB; END_VAR
ADVANCE_TIME(x); ADVANCE_TIME(y); ADVANCE_TIME(z); ADVANCE_TIME(a[1]);
ADVANCE_TIME(999992); ASSERT_EQ(TIME(), T#1ms);
END_TEST
`,
    );
    expect(r.out + r.err).toContain("1 test, 1 passed, 0 failed");
  }, 120000);
});

describe.skipIf(!hasGpp)("comments between /* and */", () => {
  it("nest and stand anywhere in ST, IL and a test file", async () => {
    const [st, il] = await Promise.all([
      test(
        `/* head /* nested */ still ' " (* */
FUNCTION F : INT /* a */ F := 1 /* two
lines; END_FUNCTION */ + 2; // x /* not open
(* /* *) END_FUNCTION
FUNCTION G : INT VAR s : STRING := '/* no */'; END_VAR G := LEN(s); /**/ END_FUNCTION
`,
        `TEST 'a' /* b ' */ VAR /* c */ i /* d */ : INT; END_VAR
ASSERT_EQ(F() /* x */ , 3); ASSERT_EQ(G(), 8); ASSERT_EQ(10 / 2 * 3, 15);
ASSERT_EQ(i /* seen */ + 1, 2);
END_TEST
`,
      ),
      test(
        `FUNCTION_BLOCK F
VAR_INPUT a : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
/* first
LD 5 */
LD a /* ADD 5 */
ADD 2 /* multi
ADD 100
*/
ADD 3 (* c /* *)
ST o
END_FUNCTION_BLOCK
`,
        "TEST 'a' VAR f1 : F; END_VAR f1(a := 1); ASSERT_EQ(f1.o, 6); END_TEST",
        "--dialect",
        "iec-3",
      ),
    ]);
    // The operand's text leaves its comment out
    expect(st.out).toContain("i + 1 expected 2, got 1");
    expect(st.out.match(/failed:/g)).toHaveLength(1);
    expect(il.out).toContain("1 test, 1 passed, 0 failed");
  }, 120000);

  it("are refused when not closed", async () => {
    const r = await cli(
      { "s.st": "FUNCTION F : INT F := 1; END_FUNCTION\n  /* open /* */\n" },
      ["-o", "s.cpp"],
    );
    expect(r.status).toBe(1);
    expect(r.err).toContain("s.st:2:3: error: Unclosed block comment");
  });
});

describe("the options and the exit code of a test run", () => {
  const SOURCE = "FUNCTION Fn : INT Fn := 1; END_FUNCTION\n";
  const PASS = "TEST 'a' ASSERT_EQ(Fn(), 1); END_TEST\n";
  const run = (tests: string, ...args: string[]) =>
    cli({ "s.st": SOURCE, "t.st": tests }, args);
  const report = (r: Run): string[] =>
    (
      JSON.parse(r.out) as { diagnostics: Array<{ message: string }> }
    ).diagnostics.map((d) => d.message);

  it("refuse --test without a file, and write nothing", async () => {
    const r = await run(PASS, "--test");
    expect(r.status).toBe(2);
    expect(r.err).toContain("--test needs a test file");
    expect(existsSync(join(r.cwd, "s.cpp"))).toBe(false);
  });

  it.each(["", "SETUP VAR a : INT; END_VAR END_SETUP\n"])(
    "fail where no file holds a TEST: %j",
    async (tests) => {
      const message = "Error: No test cases found in test files";
      const [text, json, list] = await Promise.all([
        run(tests, "--test", "t.st"),
        run(tests, "--test", "t.st", "--json"),
        run(tests, "--test", "t.st", "--list-tests"),
      ]);
      expect([text.status, json.status, list.status]).toEqual([1, 2, 2]);
      expect(text.err).toContain(message);
      expect(list.err).toContain(message);
      expect(report(json)).toEqual([message]);
    },
  );

  it.each([
    ["--strictt", "error: unknown option '--strictt'"],
    ["--dialect=iec-3", "an option's value is the next argument"],
    ["-O2", "an option's value is the next argument"],
  ])("refuse the unknown option %s", async (option, message) => {
    const r = await run(PASS, "--test", "t.st", option);
    expect(r.status).toBe(2);
    expect(r.err).toContain(message);
  });

  it("give a JSON report where the compiler or the dialect is missing", async () => {
    const [gpp, dialect] = await Promise.all([
      run(PASS, "--test", "t.st", "--json", "--gpp", "no-such-gpp"),
      run(PASS, "--test", "t.st", "--json", "--dialect", "nope"),
    ]);
    expect([gpp.status, dialect.status]).toEqual([2, 2]);
    expect(report(gpp)).toEqual(["compiler 'no-such-gpp' not found"]);
    expect(report(dialect)[0]).toContain("unknown dialect 'nope'");
  });

  it.skipIf(!hasGpp)(
    "give the first error of g++ in the report",
    async () => {
      const r = await cli(
        {
          "s.st":
            "FUNCTION Fn : INT VAR i : INT; END_VAR {external no_such_name(); } Fn := i; END_FUNCTION\n",
          "t.st": PASS,
        },
        ["--test", "t.st", "--json"],
      );
      expect(r.status).toBe(2);
      expect(report(r)[0]).toMatch(
        /^C\+\+ compilation failed: \S+: error: .*no_such_name/,
      );
    },
    120000,
  );
});
