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
    ["TEST 'a' MOCK; END_TEST", "Expected `Identifier`, found `;`"],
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
