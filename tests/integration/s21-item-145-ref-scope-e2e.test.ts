// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 145: a local-only reference and a shared-global reference
 * in one program both build and run, including nested REF initializers.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, RUNTIME_INCLUDE_PATH, runProgram } from "./test-helpers.js";

const SOURCE = `TYPE SR : STRUCT r : REFERENCE TO DINT; x : DINT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
r := r + 3;
o := r;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBi
VAR_OUTPUT seen : DINT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; r : REFERENCE TO DINT; END_VAR
seen := r;
FB_init := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR x : DINT := 4; rl : REFERENCE TO DINT;
  s : SR := (r := REF(g), x := 0); f : FB := (r := REF(g));
  fi : FBi(r := REF(g));
  o : DINT; n : DINT; END_VAR
rl REF= x;
rl := rl + 1;
s.r := s.r + 7;
f();
o := f.o;
n := rl + s.r + o;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL g : DINT := 10; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION
`;

const MAIN = `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.P.run();
    std::printf("%d %d %d %d %d\\n", (int)g_config.P.X.get(),
                (int)g_config.P.G->read().get(), (int)g_config.P.O.get(),
                (int)g_config.P.N.get(), (int)g_config.P.FI.SEEN.get());
    return 0;
}
`;

describe.skipIf(!hasGpp)("S21 item 145: reference scope — g++ e2e", () => {
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-145-"));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("runs local and shared references with nested REF initializers", () => {
    const r = compile(SOURCE, {
      headerFileName: "generated.hpp",
      features: ["+fb_init"],
    });
    expect(r.errors).toEqual([]);
    const out = path.join(dir, "run");
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, "generated.hpp"), r.headerCode);
    fs.writeFileSync(path.join(out, "generated.cpp"), r.cppCode);
    fs.writeFileSync(path.join(out, "main.cpp"), MAIN);
    const exe = path.join(out, "run_bin");
    execSync(
      `g++ -std=c++17 -DSTRUCPP_THREADED -O1 -I"${RUNTIME_INCLUDE_PATH}" ` +
        `-I"${out}" "${path.join(out, "generated.cpp")}" ` +
        `"${path.join(out, "main.cpp")}" -o "${exe}" -pthread 2>&1`,
      { encoding: "utf-8" },
    );
    expect(runProgram(exe, { timeout: 240000 }).trim()).toBe("5 20 20 45 10");
  });
});
