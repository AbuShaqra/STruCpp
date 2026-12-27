// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * MOCK_FUNCTION of a FUNCTION from a compiled library: named bare and through
 * its library, two libraries of one name, a project FUNCTION hiding it, every
 * kind of result, back to the real one in the next TEST, and what is refused.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { promisify } from "util";
import { compile } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp } from "./test-helpers.js";

const ROOT = path.resolve(__dirname, "../..");
const CLI = path.join(ROOT, "dist/node/cli.js");
const PROFILE = path.join(ROOT, "dialects/twincat3.json");
const INCLUDE = path.join(ROOT, "src/runtime/include");
const TIMEOUT = 180_000;
const run = promisify(execFile);

const LA = `TYPE ST_R : STRUCT a : INT; s : STRING(12); END_STRUCT END_TYPE
TYPE T_Alias : ST_R; END_TYPE
TYPE E_R : (eA, eB := 5, eC); END_TYPE
FUNCTION F_Same : INT VAR_INPUT n : INT; END_VAR F_Same := n + 100; END_FUNCTION
FUNCTION F_Inner : INT F_Inner := F_Same(1); END_FUNCTION
FUNCTION F_Str : STRING VAR_INPUT n : INT; END_VAR F_Str := 'real'; END_FUNCTION
FUNCTION F_Short : STRING(5) F_Short := 'real'; END_FUNCTION
FUNCTION F_Wide : WSTRING(20) F_Wide := "real"; END_FUNCTION
FUNCTION F_Struct : ST_R VAR_INPUT n : INT; END_VAR F_Struct.a := n; END_FUNCTION
FUNCTION F_Alias : T_Alias F_Alias.a := 3; END_FUNCTION
FUNCTION F_Enum : E_R F_Enum := E_R.eA; END_FUNCTION
FUNCTION F_Ptr : POINTER TO INT VAR_INPUT n : INT; END_VAR END_FUNCTION
FUNCTION F_Arr : ARRAY[1..3] OF INT F_Arr[3] := 1; END_FUNCTION
FUNCTION F_Ref : REFERENCE TO INT VAR_IN_OUT x : INT; END_VAR F_Ref REF= x; END_FUNCTION
FUNCTION F_Outs : BOOL VAR_IN_OUT io : INT; END_VAR VAR_OUTPUT o : INT; END_VAR io := 9; o := 8; END_FUNCTION
FUNCTION F_Void VAR_INPUT n : INT; END_VAR n := 1; END_FUNCTION
FUNCTION INTERNAL F_Int : INT F_Int := 1; END_FUNCTION
FUNCTION MID : INT VAR_INPUT q : INT; END_VAR MID := q; END_FUNCTION
FUNCTION_BLOCK FB_Same VAR_OUTPUT q : INT; END_VAR
METHOD PUBLIC M : INT M := 1; END_METHOD
q := F_Same(2);
END_FUNCTION_BLOCK
`;
const LB = `FUNCTION F_Same : INT VAR_INPUT n : INT; END_VAR F_Same := n + 200; END_FUNCTION
FUNCTION F_CallB : INT F_CallB := F_Same(3); END_FUNCTION
`;
/** Calls each library's F_Same. */
const TWO = `FUNCTION_BLOCK FB_Use VAR_OUTPUT a, b, bare, c : INT; f : FB_Same; END_VAR
a := La.F_Same(1); b := Lb.F_Same(1); bare := F_Same(1); c := F_CallB(); f();
END_FUNCTION_BLOCK
`;

let dir = "";
let n = 0;

/** Run `test` over `source` with both libraries, or only list its tests. */
async function testRun(
  source: string,
  test: string,
  { list = false, libs = ["la", "lb"] } = {},
): Promise<string> {
  const at = path.join(dir, `t${++n}`);
  fs.mkdirSync(at);
  fs.writeFileSync(path.join(at, "u.st"), source);
  fs.writeFileSync(path.join(at, "t.st"), test);
  const args = [
    CLI,
    path.join(at, "u.st"),
    ...libs.flatMap((l) => ["-L", path.join(dir, l)]),
    ...["--dialect-file", PROFILE, "--dialect", "twincat3"],
    ...["--cxx-flags", `-I "${INCLUDE}"`],
    ...(list ? ["--list-tests"] : []),
    ...["--test", path.join(at, "t.st")],
  ];
  const done = await run("node", args, { cwd: at }).catch(
    (e: { stdout: string; stderr: string }) => e,
  );
  return `${done.stdout}${done.stderr}`;
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mock-library-functions-"));
  await Promise.all(
    [
      ["La", LA],
      ["Lb", LB],
    ].map(async ([name, source]) => {
      const file = path.join(dir, `${name}.st`);
      fs.writeFileSync(file, source!);
      await run("node", [
        ...[
          CLI,
          "--compile-lib",
          file,
          "-o",
          path.join(dir, name!.toLowerCase()),
        ],
        ...["--lib-name", name!, "--lib-version", "1.0.0"],
        ...["--lib-namespace", name!],
        ...["--dialect-file", PROFILE, "--dialect", "twincat3"],
      ]);
    }),
  );
}, TIMEOUT);

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!hasGpp)("MOCK_FUNCTION of a library's FUNCTION", () => {
  it(
    "replaces the one named, for its own TEST only",
    async () => {
      const text = await testRun(
        TWO,
        `SETUP VAR u : FB_Use; END_VAR END_SETUP
TEST 'qualified' MOCK_FUNCTION La.F_Same RETURNS 1; u();
ASSERT_EQ(u.a, 1); ASSERT_EQ(u.b, 201); ASSERT_EQ(u.bare, 1); ASSERT_EQ(u.c, 203); ASSERT_EQ(u.f.q, 1); END_TEST
TEST 'other library' MOCK_FUNCTION lb.f_same RETURNS 2; u();
ASSERT_EQ(u.a, 101); ASSERT_EQ(u.b, 2); ASSERT_EQ(u.bare, 101); ASSERT_EQ(u.c, 2); ASSERT_EQ(u.f.q, 102); END_TEST
TEST 'bare' MOCK_FUNCTION f_same RETURNS 3; u();
ASSERT_EQ(u.a, 3); ASSERT_EQ(u.b, 201); ASSERT_EQ(u.bare, 3); END_TEST
TEST 'not left behind' u();
ASSERT_EQ(u.a, 101); ASSERT_EQ(u.b, 201); ASSERT_EQ(u.bare, 101); END_TEST
TEST 'a variable' VAR k : INT := 4; END_VAR MOCK_FUNCTION F_Same RETURNS k; k := 5; u();
ASSERT_EQ(u.a, 4); MOCK_FUNCTION F_Same RETURNS k; u(); ASSERT_EQ(u.a, 5); END_TEST
`,
      );
      expect(text).toContain("5 tests, 5 passed, 0 failed");
    },
    TIMEOUT,
  );

  it(
    "names a library only the test file names, and holds from SETUP",
    async () => {
      const text = await testRun(
        `FUNCTION_BLOCK FB_Use VAR_OUTPUT bare : INT; END_VAR bare := F_Same(1); END_FUNCTION_BLOCK`,
        `SETUP MOCK_FUNCTION Lb.F_Same RETURNS 2; END_SETUP
TEST 'a' VAR u : FB_Use; END_VAR u(); ASSERT_EQ(u.bare, 101); ASSERT_EQ(Lb.F_Same(1), 2); END_TEST
TEST 'b' ASSERT_EQ(Lb.F_Same(1), 2); END_TEST
`,
      );
      expect(text).toContain("2 tests, 2 passed, 0 failed");
    },
    TIMEOUT,
  );

  it(
    "leaves a project FUNCTION of the name alone, and that one the library's",
    async () => {
      const text = await testRun(
        `FUNCTION F_Same : INT VAR_INPUT n : INT; END_VAR F_Same := n + 300; END_FUNCTION
FUNCTION_BLOCK FB_Use VAR_OUTPUT a, bare, i : INT; END_VAR
a := La.F_Same(1); bare := F_Same(1); i := F_Inner();
END_FUNCTION_BLOCK`,
        `TEST 'own' VAR u : FB_Use; END_VAR MOCK_FUNCTION F_Same RETURNS 2; u();
ASSERT_EQ(u.bare, 2); ASSERT_EQ(u.a, 101); ASSERT_EQ(u.i, 101); END_TEST
TEST 'library' VAR u : FB_Use; END_VAR MOCK_FUNCTION La.F_Same RETURNS 4; u();
ASSERT_EQ(u.bare, 301); ASSERT_EQ(u.a, 4); ASSERT_EQ(u.i, 4); END_TEST
`,
        { libs: ["la"] },
      );
      expect(text).toContain("2 tests, 2 passed, 0 failed");
    },
    TIMEOUT,
  );

  it(
    "finds one that a variable of its name hides somewhere",
    async () => {
      const text = await testRun(
        `FUNCTION_BLOCK FB_Use VAR_OUTPUT a, b : INT; END_VAR VAR F_Same : INT; END_VAR
a := La.F_Same(1); b := Lb.F_Same(1);
END_FUNCTION_BLOCK`,
        `TEST 'a' VAR u : FB_Use; END_VAR MOCK_FUNCTION La.F_Same RETURNS 1; u(); ASSERT_EQ(u.a, 1); ASSERT_EQ(u.b, 201); END_TEST
TEST 'b' VAR u : FB_Use; END_VAR MOCK_FUNCTION Lb.F_Same RETURNS 2; u(); ASSERT_EQ(u.a, 101); ASSERT_EQ(u.b, 2); END_TEST
TEST 'bare' VAR u : FB_Use; END_VAR MOCK_FUNCTION F_Same RETURNS 3; u(); ASSERT_EQ(u.a, 3); ASSERT_EQ(u.b, 201); END_TEST
TEST 'own variable' VAR F_Same : INT; END_VAR MOCK_FUNCTION F_Same RETURNS 4; ASSERT_EQ(La.F_Same(1), 4); END_TEST
TEST 'plain calls' ASSERT_EQ(La.F_Same(1), 101); ASSERT_EQ(F_Same(1), 101); ASSERT_EQ(Lb.F_Same(1), 201); END_TEST
`,
      );
      expect(text).toContain("5 tests, 5 passed, 0 failed");
    },
    TIMEOUT,
  );

  it(
    "takes every kind of result",
    async () => {
      const text = await testRun(
        `FUNCTION_BLOCK FB_Use
VAR_OUTPUT s, sh : STRING; w : WSTRING; st : ST_R; al : T_Alias; e : E_R; p : POINTER TO INT; ar : ARRAY[1..3] OF INT; b : BOOL; o, m, r, io : INT; END_VAR
VAR x : INT := 1; END_VAR
s := F_Str(1); sh := F_Short(); w := F_Wide(); st := F_Struct(4); al := F_Alias(); e := F_Enum(); p := F_Ptr(1); ar := F_Arr();
io := 1; b := F_Outs(io, o => o); m := MID(3); r := F_Ref(x);
END_FUNCTION_BLOCK`,
        `SETUP VAR u : FB_Use; END_VAR END_SETUP
TEST 'mocked' VAR v : ST_R; k : INT := 7; arr : ARRAY[1..3] OF INT := [4, 5, 6]; END_VAR
v.a := 11; v.s := 'x';
MOCK_FUNCTION F_Str RETURNS 'mocked'; MOCK_FUNCTION F_Short RETURNS 'abcde'; MOCK_FUNCTION F_Wide RETURNS "wide";
MOCK_FUNCTION F_Struct RETURNS v; MOCK_FUNCTION F_Alias RETURNS v; MOCK_FUNCTION La.F_Enum RETURNS E_R.eB;
MOCK_FUNCTION F_Ptr RETURNS ADR(k); MOCK_FUNCTION F_Arr RETURNS arr; MOCK_FUNCTION F_Outs RETURNS TRUE;
MOCK_FUNCTION MID RETURNS 77; MOCK_FUNCTION F_Ref RETURNS k;
v.a := 12; u();
ASSERT_EQ(u.s, 'mocked'); ASSERT_EQ(u.sh, 'abcde'); ASSERT_EQ(u.w, "wide"); ASSERT_EQ(u.st.a, 11); ASSERT_EQ(u.st.s, 'x');
ASSERT_EQ(u.al.a, 11); ASSERT_EQ(u.e, E_R.eB); ASSERT_EQ(u.p^, 7); ASSERT_EQ(u.ar[3], 6); ASSERT_TRUE(u.b);
ASSERT_EQ(u.io, 1); ASSERT_EQ(u.o, 0); ASSERT_EQ(u.m, 77); ASSERT_EQ(u.r, 7);
END_TEST
TEST 'real' u();
ASSERT_EQ(u.s, 'real'); ASSERT_EQ(u.sh, 'real'); ASSERT_EQ(u.st.a, 4); ASSERT_EQ(u.al.a, 3); ASSERT_EQ(u.e, E_R.eA);
ASSERT_EQ(u.ar[3], 1); ASSERT_EQ(u.io, 9); ASSERT_EQ(u.o, 8); ASSERT_EQ(u.m, 3); ASSERT_EQ(u.r, 1);
END_TEST
`,
        { libs: ["la"] },
      );
      expect(text).toContain("2 tests, 2 passed, 0 failed");
    },
    TIMEOUT,
  );

  it(
    "asks to rebuild a library whose C++ it cannot hook",
    async () => {
      const file = path.join(dir, "la", "La.stlib");
      const archive = JSON.parse(fs.readFileSync(file, "utf8")) as StlibArchive;
      for (const chunk of archive.chunks) {
        if (chunk.name === "F_SAME") {
          chunk.cpp = chunk.cpp.replace(") {", ")\n{");
        }
      }
      fs.mkdirSync(path.join(dir, "old"));
      fs.writeFileSync(
        path.join(dir, "old", "La.stlib"),
        JSON.stringify(archive),
      );
      const text = await testRun(
        `FUNCTION_BLOCK FB_Use VAR_OUTPUT a : INT; END_VAR a := F_Same(1); END_FUNCTION_BLOCK`,
        `TEST 'a' MOCK_FUNCTION F_Same RETURNS 2; END_TEST`,
        { libs: ["old"] },
      );
      expect(text).toContain(
        "MOCK_FUNCTION: the compiled C++ of 'F_Same' from library 'La' cannot take the mock hook; rebuild the library with this compiler (--compile-lib)",
      );
    },
    TIMEOUT,
  );
});

describe("a MOCK_FUNCTION that is refused", () => {
  const COMPILER = "it is a standard function of the compiler";
  const PATH =
    "MOCK_FUNCTION takes the name of a FUNCTION, not a path: a METHOD cannot be mocked";
  it.concurrent.each([
    [
      "Nope",
      "MOCK_FUNCTION replaces a FUNCTION of the project or of a library; 'Nope' is none",
    ],
    [
      "FB_Same",
      "MOCK_FUNCTION replaces a FUNCTION of the project or of a library; 'FB_Same' is none",
    ],
    ["La.Nope", "Library La (namespace 'La') declares no 'NOPE'"],
    ["u.f.M", PATH],
    ["Zz.F", PATH],
    [
      "La.FB_Same",
      "'La.FB_Same' calls 'FB_Same' of library La, which is not a FUNCTION",
    ],
    [
      "F_Void",
      "FUNCTION 'F_Void' has no result: MOCK_FUNCTION has none to replace",
    ],
    ["La.F_Int", "INTERNAL FUNCTION 'F_Int' of library 'La' cannot be used"],
    ["LEN", `MOCK_FUNCTION cannot replace 'LEN': ${COMPILER}`],
    ["MEMCPY", `MOCK_FUNCTION cannot replace 'MEMCPY': ${COMPILER}`],
  ])(
    "%s",
    async (name, message) => {
      const text = await testRun(
        TWO,
        `TEST 'a' VAR u : FB_Use; END_VAR MOCK_FUNCTION ${name} RETURNS 1; END_TEST`,
        { list: true },
      );
      expect(text).toContain(`error: ${message}`);
      expect(text.match(/error:/g)).toHaveLength(1);
    },
    TIMEOUT,
  );

  it.concurrent.each([
    "FUNCTION_BLOCK F_Same END_FUNCTION_BLOCK",
    "PROGRAM F_Same END_PROGRAM",
    "TYPE F_Same : STRUCT a : INT; END_STRUCT END_TYPE",
    "VAR_GLOBAL F_Same : INT; END_VAR",
    "INTERFACE F_Same END_INTERFACE",
  ])(
    "bare beside the project's %s",
    async (declaration) => {
      const text = await testRun(
        `${declaration}\nFUNCTION F_Own : INT F_Own := 1; END_FUNCTION`,
        `TEST 'a' MOCK_FUNCTION F_Same RETURNS 1; END_TEST`,
        { list: true },
      );
      expect(text).toContain(
        "error: MOCK_FUNCTION replaces a FUNCTION of the project or of a library; 'F_Same' is none",
      );
    },
    TIMEOUT,
  );

  it(
    "checks the value as the FUNCTION's result",
    async () => {
      const text = await testRun(
        TWO,
        `TEST 'a' MOCK_FUNCTION F_Str RETURNS 5; END_TEST`,
        { list: true },
      );
      expect(text).toContain("error: Cannot assign");
    },
    TIMEOUT,
  );
});

it("a build without tests emits the library's C++ unchanged", () => {
  const archive = JSON.parse(
    fs.readFileSync(path.join(dir, "lb", "Lb.stlib"), "utf8"),
  ) as StlibArchive;
  const of = (isTestBuild: boolean): string => {
    const r = compile(
      "PROGRAM P VAR i : INT; END_VAR i := F_CallB(); END_PROGRAM",
      { libraries: [archive], isTestBuild },
    );
    expect(r.errors).toEqual([]);
    return r.headerCode + r.cppCode;
  };
  expect(of(false)).not.toContain("_mock");
  expect(of(true)).toContain("extern IEC_INT (*F_SAME_mock)();");
});
