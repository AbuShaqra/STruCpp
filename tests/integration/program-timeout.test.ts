// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A compiled test program runs under a hard timeout: a program that loops is
 * killed at the deadline (not left running after its test), and a runner that
 * is itself killed cannot orphan it (coreutils `timeout` outlives the runner;
 * not on Windows, where the program is started without it).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";
import { hasGpp, CXX_STD, runProgram, runProgramRaw } from "./test-helpers.js";

const LOOP = `int main() { for (;;) {} }\n`;

describe.skipIf(!hasGpp)("A compiled test program's timeout", () => {
  let dir: string;
  let bin: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-timeout-"));
    const src = path.join(dir, "loop.cpp");
    const extension = process.platform === "win32" ? ".exe" : "";
    bin = path.join(dir, `loop${process.pid}${extension}`);
    fs.writeFileSync(src, LOOP);
    const compile = spawnSync("g++", [`-std=${CXX_STD}`, src, "-o", bin], {
      encoding: "utf-8",
    });
    expect(compile.status).toBe(0);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("kills a program that does not finish", () => {
    const started = Date.now();
    expect(() => runProgram(bin, { timeout: 500 })).toThrow(
      /did not finish within 500 ms and was killed/,
    );
    // The timeout is not the program's lifetime: it was killed at the deadline
    expect(Date.now() - started).toBeLessThan(5000);
    // Nothing of it is left running
    const name = path.basename(bin);
    const left =
      process.platform === "win32"
        ? spawnSync("tasklist", ["/FI", `IMAGENAME eq ${name}`, "/NH"], {
            encoding: "utf-8",
          })
        : spawnSync("pgrep", ["-f", bin], { encoding: "utf-8" });
    expect(left.error).toBeUndefined();
    expect(left.stdout).not.toContain(name);
    if (process.platform !== "win32") expect(left.stdout.trim()).toBe("");
  });

  it("reports a timeout through runProgramRaw", () => {
    const run = runProgramRaw(bin, { timeout: 300 });
    expect(run.timedOut).toBe(true);
    expect(run.status === null || run.status !== 0).toBe(true);
  });
});
