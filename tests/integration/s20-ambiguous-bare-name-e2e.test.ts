// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 98): two libraries built with --compile-lib both declare
 * FB_S (feature library_namespaces on). A program naming FB_S bare gets
 * lib_a's, the first -L path's, with a warning naming both libraries, once
 * per POU; it builds and runs as before. Written `lib_a.FB_S` or
 * `lib_b.FB_S` it does not warn. A --test file naming FB_S and F_S bare, in
 * a VAR and in a TEST body, warns too and runs lib_a's.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");
const LIBS_DIR = path.resolve(__dirname, "../../libs");

const fbS = (body: string): string => `FUNCTION_BLOCK FB_S
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ${body};
END_FUNCTION_BLOCK
`;

const LIB_A = `${fbS("i + 1")}
FUNCTION F_S : INT
VAR_INPUT x : INT; END_VAR
F_S := x + 1;
END_FUNCTION
FUNCTION FA : INT
VAR_INPUT x : INT; END_VAR
VAR s : FB_S; END_VAR
s(i := x);
FA := s.o;
END_FUNCTION
`;

const LIB_B = `${fbS("i * 10")}
FUNCTION F_S : INT
VAR_INPUT x : INT; END_VAR
F_S := x * 10;
END_FUNCTION
FUNCTION FB_USE : INT
VAR_INPUT x : INT; END_VAR
VAR s : FB_S; END_VAR
s(i := x);
FB_USE := s.o;
END_FUNCTION
`;

/** s is lib_a's FB_S: 2 + 1; FB_USE(3) is lib_b's (3 * 10); FA(0) lib_a's (0 + 1). */
const BARE = `PROGRAM Main
VAR s : FB_S; s2 : FB_S; r : INT; END_VAR
s(i := 2);
s2(i := 0);
r := s.o + lib_b.FB_USE(3) + lib_a.FA(0);
END_PROGRAM
`;

const QUALIFIED = `PROGRAM Main
VAR s : lib_a.FB_S; t : lib_b.FB_S; r : INT; END_VAR
s(i := 2);
t(i := 3);
r := s.o + t.o;
END_PROGRAM
`;

const TESTS = `TEST 'r is 34'
  VAR m : Main; f : FB_S; END_VAR
  m();
  f(i := 1);
  ASSERT_EQ(m.r, 34);
  ASSERT_EQ(f.o, 2);
  ASSERT_EQ(F_S(4), 5);
END_TEST
`;

const WARNING =
  "'FB_S' is ambiguous: the libraries 'lib_a' and 'lib_b' declare it, and the bare name takes " +
  "the declaration of 'lib_a', the first loaded. Write lib_a.FB_S or lib_b.FB_S to choose one";

const ON = ["--feature", "+library_namespaces"];

describe("S20 item 98: a bare name two --compile-lib libraries declare", () => {
  let dir: string;
  const lib = (name: string): string[] => ["-L", path.join(dir, name)];
  const cli = (args: string[]) =>
    spawnSync("node", [CLI_PATH, ...args], {
      encoding: "utf-8",
      timeout: 300000,
    });
  const source = (name: string, text: string): string => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, text);
    return file;
  };
  const count = (text: string, part: string): number =>
    text.split(part).length - 1;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-ambiguous-"));
    for (const [name, src] of [
      ["lib_a", LIB_A],
      ["lib_b", LIB_B],
    ] as const) {
      const libSrc = source(`${name}.st`, src);
      fs.mkdirSync(path.join(dir, name));
      const built = cli([
        "--compile-lib",
        libSrc,
        "-o",
        path.join(dir, name),
        "--lib-name",
        name,
        "-L",
        LIBS_DIR,
      ]);
      expect(built.stderr).toBe("");
      expect(built.status).toBe(0);
    }
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("warns once for a bare FB_S, naming the library taken and the other", () => {
    const main = source("bare.st", BARE);
    const r = cli([
      main,
      ...ON,
      ...lib("lib_a"),
      ...lib("lib_b"),
      "-o",
      path.join(dir, "bare.cpp"),
    ]);
    expect(r.status).toBe(0);
    const out = r.stdout + r.stderr;
    expect(out).toContain(`bare.st:2:9: warning: ${WARNING}`);
    expect(count(out, "is ambiguous")).toBe(1);
  });

  it("does not warn for lib_a.FB_S and lib_b.FB_S", () => {
    const main = source("qualified.st", QUALIFIED);
    const r = cli([
      main,
      ...ON,
      ...lib("lib_a"),
      ...lib("lib_b"),
      "-o",
      path.join(dir, "qualified.cpp"),
    ]);
    expect(r.status).toBe(0);
    expect(r.stdout + r.stderr).not.toContain("is ambiguous");
  });

  it.skipIf(!hasGpp)(
    "runs a --test file naming FB_S bare, with the warning for the source and the test file",
    () => {
      const main = source("bare.st", BARE);
      const r = cli([
        main,
        ...ON,
        ...lib("lib_a"),
        ...lib("lib_b"),
        "--test",
        source("bare.test.st", TESTS),
      ]);
      const out = r.stdout + r.stderr;
      expect(out).toContain(`bare.st:2:9: warning: ${WARNING}`);
      expect(out).toContain(`bare.test.st:2:21: warning: ${WARNING}`);
      expect(out).toContain(
        `bare.test.st:7:13: warning: ${WARNING.replace(/FB_S/g, "F_S")}`,
      );
      expect(count(out, "is ambiguous")).toBe(3);
      expect(r.status).toBe(0);
      expect(out).toContain("1 passed");
    },
  );
});
