// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 104): a library's named ARRAY TYPE is known as an array by a
 * consumer — element typing, bounds and REF — and valid element access,
 * copies and a same-array REF build and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const LIB = `TYPE GA : ARRAY[0..1] OF INT; END_TYPE
TYPE GAA : GA; END_TYPE
VAR_GLOBAL
  gl : GA;
END_VAR
`;

const REFUSED = `PROGRAM Main
VAR
  y : STRING(10);
  b : ARRAY[0..2] OF INT;
  aa : ARRAY[0..1] OF GA;
  rss : REF_TO INT;
END_VAR
  y := gl[0];
  gl := b;
  rss := REF(aa);
END_PROGRAM
`;

const VALID = `PROGRAM Main
VAR
  x, y : INT;
  a : GA;
  aa : GAA;
  r : REF_TO GA;
  b : ARRAY[0..1] OF INT;
END_VAR
  gl[0] := 3;
  gl[1] := 4;
  a := gl;
  aa[0] := 1;
  r := REF(a);
  y := r^[0] + r^[1];
  b := gl;
  x := b[0] + y;
END_PROGRAM
`;

const TESTS = `TEST 'library array type'
  VAR m : Main; END_VAR
  m();
  ASSERT_EQ(m.y, 7);
  ASSERT_EQ(m.x, 10);
END_TEST
`;

interface Report {
  files: Array<{ tests: Array<{ name: string; status: string }> }>;
  diagnostics: Array<{ line: number; column: number; message: string }>;
}

describe("S20 item 104: a library's named ARRAY TYPE", () => {
  let dir: string;
  const cli = (args: string[]) =>
    spawnSync("node", [CLI_PATH, ...args], {
      encoding: "utf-8",
      timeout: 300000,
    });
  const lib = (): string[] => ["-L", path.join(dir, "libg")];

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-104-"));
    fs.mkdirSync(path.join(dir, "src"));
    fs.mkdirSync(path.join(dir, "libg"));
    fs.writeFileSync(path.join(dir, "src", "lib.st"), LIB);
    fs.writeFileSync(path.join(dir, "refused.st"), REFUSED);
    fs.writeFileSync(path.join(dir, "valid.st"), VALID);
    fs.writeFileSync(path.join(dir, "valid.test.st"), TESTS);
    const built = cli([
      "--compile-lib",
      path.join(dir, "src", "lib.st"),
      "-o",
      path.join(dir, "libg"),
      "--lib-name",
      "libg",
      "--no-default-libs",
    ]);
    expect(built.stderr).toBe("");
    expect(built.status).toBe(0);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("types, bounds-checks and REF-checks a library array type", () => {
    const built = cli([
      path.join(dir, "refused.st"),
      "-o",
      path.join(dir, "refused.cpp"),
      "--no-default-libs",
      ...lib(),
    ]);
    expect(built.status).not.toBe(0);
    const text = built.stdout + built.stderr;
    expect(text).toContain("Cannot assign INT to STRING");
    expect(text).toContain(
      "Cannot store ARRAY[0..2] OF INT in a variable of type ARRAY[0..1] OF INT; the bounds differ",
    );
    expect(text).toContain(
      "Cannot assign a REF_TO of an ARRAY to REF_TO INT: a REF_TO of an ARRAY is not a REF_TO of its element",
    );
    expect(fs.existsSync(path.join(dir, "refused.cpp"))).toBe(false);
  });

  describe.skipIf(!hasGpp)("valid library arrays", () => {
    it("builds and runs element access, copies and a same-array REF", () => {
      const tested = cli([
        path.join(dir, "valid.st"),
        "--no-default-libs",
        ...lib(),
        "--test",
        path.join(dir, "valid.test.st"),
        "--json",
      ]);
      const report = JSON.parse(tested.stdout) as Report;
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["library array type", "passed"]]);
      expect(tested.status).toBe(0);
    });
  });
});
