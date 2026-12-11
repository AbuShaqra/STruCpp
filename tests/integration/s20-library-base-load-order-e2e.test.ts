// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 101): lib_n3 was built against lib_n1 and declares
 * FB_D3 EXTENDS FB_K; lib_n2, loaded earlier, also declares FB_K. A program
 * block extending FB_D3 must see lib_n1's FB_K (its input F_S), as the
 * generated C++ does, not lib_n2's (before, the named argument was refused
 * "FB_U has no input or output named F_S", inherited members of FB_U too).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const LIB_N1 = `FUNCTION_BLOCK FB_K
VAR_INPUT F_S : INT; END_VAR
METHOD GetF : INT
  GetF := F_S;
END_METHOD
END_FUNCTION_BLOCK
`;

const LIB_N2 = `FUNCTION_BLOCK FB_K
VAR_INPUT OTHER : INT; F_S : STRING(10); END_VAR
END_FUNCTION_BLOCK
`;

const LIB_N3 = `FUNCTION_BLOCK FB_D3 EXTENDS FB_K
END_FUNCTION_BLOCK
`;

/** lib_n1's FB_K again, with the FB_init the derived block's init arguments reach. */
const LIB_N1_FB_INIT = `FUNCTION_BLOCK FB_K
VAR_INPUT F_S : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; tag : INT; END_VAR
  F_S := tag;
  FB_init := TRUE;
END_METHOD
METHOD GetF : INT
  GetF := F_S;
END_METHOD
END_FUNCTION_BLOCK
`;

/** lib_n1's FB_K with an in-out; lib_n2's same-named block has a different one. */
const LIB_N1_INOUT = `FUNCTION_BLOCK FB_K
VAR_IN_OUT io_a : INT; END_VAR
END_FUNCTION_BLOCK
`;

const LIB_N2_INOUT = `FUNCTION_BLOCK FB_K
VAR_IN_OUT io_b : INT; END_VAR
END_FUNCTION_BLOCK
`;

/** A library block that cannot keep its C++ name (`ABS` becomes `ABS__L`), with an FB_init. */
const LIB_N1_RENAMED = `FUNCTION_BLOCK ABS
VAR_INPUT F_S : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; tag : INT; END_VAR
  F_S := tag;
  FB_init := TRUE;
END_METHOD
METHOD GetF : INT
  GetF := F_S;
END_METHOD
END_FUNCTION_BLOCK
`;

const LIB_N3_RENAMED = `FUNCTION_BLOCK FB_D3 EXTENDS ABS
END_FUNCTION_BLOCK
`;

const LIB_N1_RENAMED_INOUT = `FUNCTION_BLOCK ABS
VAR_IN_OUT io_a : INT; END_VAR
END_FUNCTION_BLOCK
`;

const LIB_N3_RENAMED_INOUT = `FUNCTION_BLOCK FB_D3 EXTENDS ABS
END_FUNCTION_BLOCK
`;

/** A three-hop chain: FB_X -> ABS (renamed) -> FB_BASE, with a shadow FB_BASE loaded first. */
const HOP_OWNER = `FUNCTION_BLOCK FB_BASE
VAR_INPUT B_M : INT; END_VAR
METHOD GetB : INT
  GetB := B_M;
END_METHOD
END_FUNCTION_BLOCK
`;

const HOP_SHADOW = `FUNCTION_BLOCK FB_BASE
VAR_INPUT S_M : INT; END_VAR
END_FUNCTION_BLOCK
`;

const HOP_N1 = `FUNCTION_BLOCK ABS EXTENDS FB_BASE
END_FUNCTION_BLOCK
`;

const HOP_N2 = `FUNCTION_BLOCK FB_X EXTENDS ABS
END_FUNCTION_BLOCK
`;

/** The inherited input through the named argument, read back by an inherited method. */
const NAMED = `PROGRAM Main
VAR u : FB_U; r : INT; END_VAR
  u(F_S := 3);
  r := u.GetF();
END_PROGRAM

FUNCTION_BLOCK FB_U EXTENDS FB_D3
END_FUNCTION_BLOCK
`;

/** The inherited input as a bare member of the derived block, read back by the base method. */
const MEMBER = `PROGRAM Main
VAR u : FB_U; r : INT; END_VAR
  u();
  r := u.GetF();
END_PROGRAM

FUNCTION_BLOCK FB_U EXTENDS FB_D3
  F_S := 4;
END_FUNCTION_BLOCK
`;

/** `SUPER^(...)` sets an input the base chain inherits from lib_n1's FB_K. */
const SUPER_CALL = `PROGRAM Main
VAR u : FB_U; r : INT; END_VAR
  u();
  r := u.GetF();
END_PROGRAM

FUNCTION_BLOCK FB_U EXTENDS FB_D3
  SUPER^(F_S := 5);
END_FUNCTION_BLOCK
`;

/** A variable's init argument reaches lib_n1's FB_init through the derived block. */
const FB_INIT = `PROGRAM Main
VAR u : FB_U(tag := 7); r : INT; END_VAR
  r := u.GetF();
END_PROGRAM

FUNCTION_BLOCK FB_U EXTENDS FB_D3
END_FUNCTION_BLOCK
`;

/** An inherited in-out binds by reference, even when a shadow library is loaded last. */
const IN_OUT = `PROGRAM Main
VAR u : FB_U; x : INT := 1; r : INT; END_VAR
  u(io_a := x);
  r := x;
END_PROGRAM

FUNCTION_BLOCK FB_U EXTENDS FB_D3
  io_a := 6;
END_FUNCTION_BLOCK
`;

/** An FB_init of a library block whose C++ name is not its declared name. */
const RENAMED_FB_INIT = `PROGRAM Main
VAR u : FB_U(tag := 7); r : INT; END_VAR
  r := u.GetF();
END_PROGRAM

FUNCTION_BLOCK FB_U EXTENDS FB_D3
END_FUNCTION_BLOCK
`;

/** The inherited in-out of a base whose C++ name is not its declared name. */
const RENAMED_IN_OUT = `PROGRAM Main
VAR u : FB_U; x : INT := 1; r : INT; END_VAR
  u(io_a := x);
  r := x;
END_PROGRAM

FUNCTION_BLOCK FB_U EXTENDS FB_D3
  io_a := 6;
END_FUNCTION_BLOCK
`;

/** `SUPER^(...)` across three hops, through a renamed intermediate block. */
const HOP_PROGRAM = `PROGRAM Main
VAR u : FB_U; r : INT; END_VAR
  u();
  r := u.GetB();
END_PROGRAM

FUNCTION_BLOCK FB_U EXTENDS FB_X
  SUPER^(B_M := 9);
END_FUNCTION_BLOCK
`;

/** A TEST-local instance: the test code generator must resolve the base too. */
const TEST_LOCAL_SOURCE = `FUNCTION_BLOCK FB_U EXTENDS FB_D3
  io_a := 6;
END_FUNCTION_BLOCK
`;

const TEST_LOCAL_IN_OUT = `TEST 'test-local in-out'
  VAR u : FB_U; x : INT := 1; END_VAR
  u(io_a := x);
  ASSERT_EQ(x, 6);
END_TEST
`;

const TEST_LOCAL_FB_INIT_SOURCE = `FUNCTION_BLOCK FB_U EXTENDS FB_D3
END_FUNCTION_BLOCK
`;

const TEST_LOCAL_FB_INIT = `TEST 'test-local FB_init'
  VAR u : FB_U(tag := 7); r : INT; END_VAR
  r := u.GetF();
  ASSERT_EQ(r, 7);
END_TEST
`;

/** Positional arguments bind base inputs first, as the checker matches them. */
const LIB_POS_BASE = `FUNCTION_BLOCK FB_K
VAR_INPUT F_S : INT; END_VAR
METHOD GetF : INT
  GetF := F_S;
END_METHOD
END_FUNCTION_BLOCK
`;

const LIB_POS_DER = `FUNCTION_BLOCK FB_D3 EXTENDS FB_K
VAR_INPUT D_IN : INT; END_VAR
METHOD GetD : INT
  GetD := D_IN;
END_METHOD
END_FUNCTION_BLOCK
`;

const POSITIONAL = `PROGRAM Main
VAR d : FB_D3; r1, r2 : INT; END_VAR
  d(7, 8);
  r1 := d.GetF();
  r2 := d.GetD();
END_PROGRAM
`;

const POSITIONAL_TEST = `TEST 'positional inherited inputs'
  VAR m : Main; END_VAR
  m();
  ASSERT_EQ(m.r1, 7);
  ASSERT_EQ(m.r2, 8);
END_TEST
`;

const testFile = (name: string, value: number): string => `TEST '${name}'
  VAR m : Main; END_VAR
  m();
  ASSERT_EQ(m.r, ${value});
END_TEST
`;

interface Report {
  files: Array<{ tests: Array<{ name: string; status: string }> }>;
  diagnostics: Array<{ line: number; column: number; message: string }>;
}

const FEATURE = ["--feature", "+library_namespaces"];

describe.skipIf(!hasGpp)(
  "S20 item 101: a library base found by load order",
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
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-101-"));
      const buildLib = (
        dirName: string,
        libName: string,
        text: string,
        deps: string[] = [],
        extra: string[] = [],
      ): void => {
        const src = source(`${dirName}.st`, text);
        fs.mkdirSync(path.join(dir, dirName));
        const built = cli([
          "--compile-lib",
          src,
          "-o",
          path.join(dir, dirName),
          "--lib-name",
          libName,
          ...extra,
          ...deps,
        ]);
        expect(built.stderr).toBe("");
        expect(built.status).toBe(0);
      };
      buildLib("lib_n1", "lib_n1", LIB_N1);
      buildLib("lib_n2", "lib_n2", LIB_N2);
      // lib_n3 is built against lib_n1 alone.
      buildLib("lib_n3", "lib_n3", LIB_N3, lib("lib_n1"));
      buildLib(
        "lib_n1_fi",
        "lib_n1",
        LIB_N1_FB_INIT,
        [],
        ["--feature", "+fb_init"],
      );
      buildLib("lib_n3_fi", "lib_n3", LIB_N3, lib("lib_n1_fi"), [
        "--feature",
        "+fb_init",
      ]);
      buildLib("lib_n1_io", "lib_n1", LIB_N1_INOUT);
      buildLib("lib_n2_io", "lib_n2", LIB_N2_INOUT);
      buildLib("lib_n3_io", "lib_n3", LIB_N3, lib("lib_n1_io"));
      buildLib(
        "lib_abs",
        "lib_abs",
        LIB_N1_RENAMED,
        [],
        ["--feature", "+fb_init"],
      );
      buildLib("lib_n3_abs", "lib_n3", LIB_N3_RENAMED, lib("lib_abs"), [
        "--feature",
        "+fb_init",
      ]);
      buildLib("lib_abs_io", "lib_abs", LIB_N1_RENAMED_INOUT);
      buildLib("lib_n3_abs_io", "lib_n3", LIB_N3_RENAMED_INOUT, [
        ...lib("lib_abs_io"),
      ]);
      buildLib("lib_hop_owner", "lib_owner", HOP_OWNER);
      buildLib("lib_hop_shadow", "lib_shadow", HOP_SHADOW);
      buildLib("lib_hop_n1", "lib_n1", HOP_N1, lib("lib_hop_owner"));
      buildLib("lib_hop_n2", "lib_n2", HOP_N2, lib("lib_hop_n1"));
      source("named.test.st", testFile("named F_S is 3", 3));
      source("member.test.st", testFile("bare F_S is 4", 4));
      source("super.test.st", testFile("SUPER F_S is 5", 5));
      source("fb_init.test.st", testFile("init tag is 7", 7));
      source("in_out.test.st", testFile("in-out io_a is 6", 6));
      source("hop.test.st", testFile("three-hop SUPER is 9", 9));
      source("test_local.st", TEST_LOCAL_SOURCE);
      source("test_local.test.st", TEST_LOCAL_IN_OUT);
      source("test_local_fb_init.st", TEST_LOCAL_FB_INIT_SOURCE);
      source("test_local_fb_init.test.st", TEST_LOCAL_FB_INIT);
      buildLib("lib_pos_base", "lib_n1", LIB_POS_BASE);
      buildLib("lib_pos_der", "lib_n3", LIB_POS_DER, lib("lib_pos_base"));
      source("positional.test.st", POSITIONAL_TEST);
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    /** lib_n2 first: its FB_K wins the bare name; lib_n3's base is lib_n1's. */
    const libs = (): string[] => [
      ...lib("lib_n2"),
      ...lib("lib_n3"),
      ...lib("lib_n1"),
    ];

    it("accepts the inherited input as a named argument and runs with 3", () => {
      const main = source("named.st", NAMED);
      const built = cli([
        main,
        ...FEATURE,
        ...libs(),
        "-o",
        path.join(dir, "named.cpp"),
        "--build",
      ]);
      expect(built.stdout + built.stderr).not.toContain("error");
      expect(built.status).toBe(0);

      const tested = cli([
        main,
        ...FEATURE,
        ...libs(),
        "--test",
        path.join(dir, "named.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["named F_S is 3", "passed"]]);
      expect(tested.status).toBe(0);
    });

    it("accepts the inherited input as a bare member and runs with 4", () => {
      const main = source("member.st", MEMBER);
      const tested = cli([
        main,
        ...FEATURE,
        ...libs(),
        "--test",
        path.join(dir, "member.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["bare F_S is 4", "passed"]]);
      expect(tested.status).toBe(0);
    });

    it("accepts SUPER^(...) of an inherited input and runs with 5", () => {
      const main = source("super.st", SUPER_CALL);
      const tested = cli([
        main,
        ...FEATURE,
        ...libs(),
        "--test",
        path.join(dir, "super.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["SUPER F_S is 5", "passed"]]);
      expect(tested.status).toBe(0);
    });

    it("accepts an init argument of the base's FB_init and runs with 7", () => {
      const main = source("fb_init.st", FB_INIT);
      // The owning library first and the shadowing one last (the opposite of
      // libs()): codegen's FB_init data must not be the last archive's.
      for (const order of [
        [lib("lib_n2"), lib("lib_n3_fi"), lib("lib_n1_fi")],
        [lib("lib_n1_fi"), lib("lib_n2"), lib("lib_n3_fi")],
      ]) {
        const tested = cli([
          main,
          ...FEATURE,
          "--feature",
          "+fb_init",
          ...order.flat(),
          "--test",
          path.join(dir, "fb_init.test.st"),
          "--json",
        ]);
        const report = JSON.parse(tested.stdout) as Report;
        expect(report.diagnostics).toEqual([]);
        expect(
          report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
        ).toEqual([["init tag is 7", "passed"]]);
        expect(tested.status).toBe(0);
      }
    });

    it("binds an inherited in-out by reference in both load orders", () => {
      const main = source("in_out.st", IN_OUT);
      // The shadowing library last is the order that failed when codegen took
      // the last archive's in-outs for the base.
      for (const order of [
        [lib("lib_n1_io"), lib("lib_n3_io"), lib("lib_n2_io")],
        [lib("lib_n2_io"), lib("lib_n3_io"), lib("lib_n1_io")],
      ]) {
        const tested = cli([
          main,
          ...FEATURE,
          ...order.flat(),
          "--test",
          path.join(dir, "in_out.test.st"),
          "--json",
        ]);
        const report = JSON.parse(tested.stdout) as Report;
        expect(report.diagnostics).toEqual([]);
        expect(
          report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
        ).toEqual([["in-out io_a is 6", "passed"]]);
        expect(tested.status).toBe(0);
      }
    });

    it("runs the FB_init of a library block under its recorded C++ name", () => {
      const main = source("renamed.st", RENAMED_FB_INIT);
      const tested = cli([
        main,
        ...FEATURE,
        "--feature",
        "+fb_init",
        ...lib("lib_n3_abs"),
        ...lib("lib_abs"),
        "--test",
        path.join(dir, "fb_init.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["init tag is 7", "passed"]]);
      expect(tested.status).toBe(0);
    });

    it("binds an in-out inherited through a renamed base by reference", () => {
      const main = source("renamed_in_out.st", RENAMED_IN_OUT);
      const tested = cli([
        main,
        ...FEATURE,
        ...lib("lib_n3_abs_io"),
        ...lib("lib_abs_io"),
        "--test",
        path.join(dir, "in_out.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["in-out io_a is 6", "passed"]]);
      expect(tested.status).toBe(0);
    });

    it("follows a three-hop chain through a renamed intermediate block", () => {
      const main = source("hop.st", HOP_PROGRAM);
      // The shadow FB_BASE is loaded first; the chain must reach lib_owner's.
      const tested = cli([
        main,
        ...FEATURE,
        ...lib("lib_hop_shadow"),
        ...lib("lib_hop_n2"),
        ...lib("lib_hop_n1"),
        ...lib("lib_hop_owner"),
        "--test",
        path.join(dir, "hop.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["three-hop SUPER is 9", "passed"]]);
      expect(tested.status).toBe(0);
    });

    it("resolves the base of a TEST-local instance", () => {
      const main = source("test_local.st", TEST_LOCAL_SOURCE);
      const tested = cli([
        main,
        ...FEATURE,
        // The shadowing library first: the flat path would take its io_b; the
        // symbol tables must reach the test code generator to pick io_a.
        ...lib("lib_n2_io"),
        ...lib("lib_n3_io"),
        ...lib("lib_n1_io"),
        "--test",
        path.join(dir, "test_local.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["test-local in-out", "passed"]]);
      expect(tested.status).toBe(0);
    });

    it("resolves the FB_init of a TEST-local instance", () => {
      const main = source("test_local_fb_init.st", TEST_LOCAL_FB_INIT_SOURCE);
      const tested = cli([
        main,
        ...FEATURE,
        "--feature",
        "+fb_init",
        // The shadow first: its FB_K has no FB_init, the recorded base does.
        ...lib("lib_n2"),
        ...lib("lib_n3_fi"),
        ...lib("lib_n1_fi"),
        "--test",
        path.join(dir, "test_local_fb_init.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["test-local FB_init", "passed"]]);
      expect(tested.status).toBe(0);
    });

    it("binds inherited inputs in positional order", () => {
      const main = source("positional.st", POSITIONAL);
      const tested = cli([
        main,
        ...FEATURE,
        ...lib("lib_pos_der"),
        ...lib("lib_pos_base"),
        "--test",
        path.join(dir, "positional.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["positional inherited inputs", "passed"]]);
      expect(tested.status).toBe(0);
    });
  },
);
