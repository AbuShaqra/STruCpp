// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 91): two libraries built with --compile-lib both declare
 * FB_S, and a third declares A_TRIG, which the bundled oscat-basic declares.
 * Without the feature library_namespaces each is refused, naming the name and
 * both libraries, in a plain and a --test build; oscat-basic, which the CLI
 * adds by default, with how to leave it out. With it, a program needing
 * one library's FB_S builds, runs and passes a --test file (before, a --test
 * build emitted both: g++ redefinition). One needing both builds and passes a
 * --test file too: lib_b's FB_S is renamed (item 92).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");
const LIBS_DIR = path.resolve(__dirname, "../../libs");

const LIB_A = `FUNCTION_BLOCK FB_S
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK

FUNCTION FA : INT
VAR_INPUT x : INT; END_VAR
VAR s : FB_S; END_VAR
s(i := x);
FA := s.o;
END_FUNCTION
`;

const LIB_B = `FUNCTION_BLOCK FB_S
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i * 10;
END_FUNCTION_BLOCK

FUNCTION FB_USE : INT
VAR_INPUT x : INT; END_VAR
VAR s : FB_S; END_VAR
s(i := x);
FB_USE := s.o;
END_FUNCTION
`;

const LIB_TRIG = `FUNCTION_BLOCK A_TRIG
VAR_INPUT IN : BOOL; END_VAR
VAR_OUTPUT Q : BOOL; END_VAR
Q := IN;
END_FUNCTION_BLOCK
`;

const program = (body: string): string => `PROGRAM Main
VAR r : INT; t : TON; END_VAR
${body}
t(IN := TRUE, PT := T#1S);
END_PROGRAM
`;

const ONE = program("r := lib_b.FB_USE(3);");
const BOTH = program("r := lib_a.FA(1) + lib_b.FB_USE(3);");
const PLAIN = program("r := 30;");

const TESTS = `TEST 'r is 30'
  VAR m : Main; END_VAR
  m();
  ASSERT_EQ(m.r, 30);
END_TEST
`;

/** FA(1) is lib_a's FB_S (1 + 1), FB_USE(3) lib_b's (3 * 10). */
const BOTH_TESTS = `TEST 'r is 32'
  VAR m : Main; END_VAR
  m();
  ASSERT_EQ(m.r, 32);
END_TEST
`;

const ON = ["--feature", "+library_namespaces"];

const DUP_AB =
  "error: 'FB_S' is declared by the libraries 'lib_a' and 'lib_b': two libraries cannot " +
  "declare one name unless the feature library_namespaces is on.";

interface Report {
  files: Array<{ tests: Array<{ name: string; status: string }> }>;
  diagnostics: Array<{ line: number; column: number; message: string }>;
}

describe.skipIf(!hasGpp)(
  "S20 item 91: two non-bundled libraries declaring one name",
  () => {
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

    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-dup-"));
      for (const [name, src] of [
        ["lib_a", LIB_A],
        ["lib_b", LIB_B],
        ["lib_trig", LIB_TRIG],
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
      source("main.test.st", TESTS);
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    it("refuses two libraries' FB_S without the feature, plain and --test", () => {
      const main = source("one.st", ONE);
      const plain = cli([
        main,
        ...lib("lib_a"),
        ...lib("lib_b"),
        "-o",
        path.join(dir, "off.cpp"),
      ]);
      expect(plain.status).not.toBe(0);
      expect(plain.stdout + plain.stderr).toContain(DUP_AB);
      expect(plain.stdout + plain.stderr).not.toContain("added by default");
      const tested = cli([
        main,
        ...lib("lib_a"),
        ...lib("lib_b"),
        "--test",
        path.join(dir, "main.test.st"),
      ]);
      expect(tested.status).not.toBe(0);
      expect(tested.stdout + tested.stderr).toContain(DUP_AB);
      expect(tested.stdout + tested.stderr).not.toContain("redefinition");
    });

    it("refuses a library's A_TRIG beside oscat-basic's, plain and --test", () => {
      const main = source("plain.st", PLAIN);
      const message =
        "error: 'A_TRIG' is declared by the libraries 'oscat-basic' and 'lib_trig': two " +
        "libraries cannot declare one name unless the feature library_namespaces is on. " +
        "Rename it in one of them, or load only one. 'oscat-basic' is added by default from the " +
        "bundled libraries: --no-default-libs leaves all of them out (add back those you need " +
        "with -L <folder>)";
      const plain = cli([
        main,
        ...lib("lib_trig"),
        "-o",
        path.join(dir, "t.cpp"),
      ]);
      expect(plain.status).not.toBe(0);
      expect(plain.stdout + plain.stderr).toContain(message);
      const tested = cli([
        main,
        ...lib("lib_trig"),
        "--test",
        path.join(dir, "main.test.st"),
      ]);
      expect(tested.status).not.toBe(0);
      expect(tested.stdout + tested.stderr).toContain(message);
    });

    it("with the feature, builds and tests a program needing one library's FB_S", () => {
      const main = source("one.st", ONE);
      const out = path.join(dir, "on");
      fs.mkdirSync(out);
      const built = cli([
        main,
        ...ON,
        ...lib("lib_a"),
        ...lib("lib_b"),
        "-o",
        path.join(out, "one.cpp"),
        "--build",
      ]);
      expect(built.stdout + built.stderr).not.toContain("error");
      expect(built.status).toBe(0);
      const header = fs.readFileSync(path.join(out, "one.hpp"), "utf-8");
      expect(header.match(/class FB_S\s*[{:]/g)).toHaveLength(1);
      const tested = cli([
        main,
        ...ON,
        ...lib("lib_a"),
        ...lib("lib_b"),
        "--test",
        path.join(dir, "main.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["r is 30", "passed"]]);
      expect(tested.status).toBe(0);
    });

    it("with the feature, a --test build beside oscat-basic's A_TRIG builds", () => {
      const main = source("plain.st", PLAIN);
      const tested = cli([
        main,
        ...ON,
        ...lib("lib_trig"),
        "--test",
        path.join(dir, "main.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["r is 30", "passed"]]);
      expect(tested.status).toBe(0);
    });

    it("with the feature, builds and tests a program needing both (item 92), plain and --test", () => {
      const main = source("both.st", BOTH);
      const out = path.join(dir, "both");
      fs.mkdirSync(out);
      const plain = cli([
        main,
        ...ON,
        ...lib("lib_a"),
        ...lib("lib_b"),
        "-o",
        path.join(out, "both.cpp"),
        "--build",
      ]);
      expect(plain.stdout + plain.stderr).not.toContain("error");
      expect(plain.status).toBe(0);
      // lib_b's FB_S is renamed beside lib_a's
      const header = fs.readFileSync(path.join(out, "both.hpp"), "utf-8");
      expect(header.match(/class FB_S\s*[{:]/g)).toHaveLength(1);
      expect(header.match(/class FB_S__LIB_B\s*[{:]/g)).toHaveLength(1);
      const tests = source("both.test.st", BOTH_TESTS);
      const tested = cli([
        main,
        ...ON,
        ...lib("lib_a"),
        ...lib("lib_b"),
        "--test",
        tests,
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["r is 32", "passed"]]);
      expect(tested.status).toBe(0);
    });
  },
);
