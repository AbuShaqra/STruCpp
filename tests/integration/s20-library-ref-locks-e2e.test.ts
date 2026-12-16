// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (STRUCPP_THREADED): a library compiled on its own is always
 * lock-capable. Its FB's input and member `REFERENCE TO`s reach their target
 * through iec_ref_lock, so a reference the program bound into a shared
 * CONFIGURATION global takes that global's lock inside the library too. Each
 * access is locked, not each statement, so a threaded run may lose an
 * increment but never races. Built and run with two tasks; under
 * ThreadSanitizer where g++ links it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import {RUNTIME_INCLUDE_PATH, hasGpp, runProgram, runProgramMerged} from "./test-helpers.js";

const LIBRARY = `TYPE LST : STRUCT a : DINT; b : DINT; END_STRUCT END_TYPE
FUNCTION_BLOCK LibBump
VAR_INPUT r : REFERENCE TO LST; END_VAR
VAR m : REFERENCE TO LST; i : DINT; END_VAR
m REF= r;
FOR i := 1 TO 50 DO
  r.a := r.a + 1;
  m.b := m.b + 1;
END_FOR
END_FUNCTION_BLOCK
`;

const PROGRAM = `CONFIGURATION Cfg
VAR_GLOBAL s : LST; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL s : LST; END_VAR
VAR lr : REFERENCE TO LST; f : LibBump; END_VAR
lr REF= s;
f(r := lr);
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL s : LST; END_VAR
s.a := s.a + 1;
s.b := s.b + 1;
END_PROGRAM
`;

const MAIN = `#include "generated.hpp"
#include <cstdio>
#include <thread>

strucpp::Configuration_CFG g_config;

int main() {
#ifdef STRUCPP_THREADED
    std::thread ta([&] { for (int i = 0; i < 2000; ++i) g_config.IA.run(); });
    std::thread tb([&] { for (int i = 0; i < 2000; ++i) g_config.IB.run(); });
    ta.join();
    tb.join();
#else
    for (int i = 0; i < 2000; ++i) { g_config.IA.run(); g_config.IB.run(); }
#endif
    auto s = strucpp::S.read();
    std::printf("%d %d\\n", (int)s.A.get(), (int)s.B.get());
    return 0;
}
`;

/** Whether g++ links a -fsanitize=thread program here. */
function hasTsan(dir: string): boolean {
  const probe = path.join(dir, "tsan_probe.cpp");
  fs.writeFileSync(probe, "int main() { return 0; }\n");
  try {
    execSync(
      `g++ -fsanitize=thread "${probe}" -o "${path.join(dir, "tsan_probe")}" 2>&1`,
    );
    runProgram(path.join(dir, "tsan_probe"), { timeout: 120000 });
    return true;
  } catch {
    return false;
  }
}

/** The library archive of LIBRARY. */
function library(): Parameters<typeof compile>[1] & object {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "reflib",
    version: "1.0.0",
    namespace: "reflib",
  });
  expect(lib.errors).toEqual([]);
  return { libraries: [lib.archive], headerFileName: "generated.hpp" };
}

describe("S20 item 60: a library's references are always lock-capable", () => {
  it("reaches input and member references through iec_ref_lock", () => {
    const r = compile(PROGRAM, library());
    expect(r.errors).toEqual([]);
    const all = r.headerCode + r.cppCode;
    expect(all).toMatch(/strucpp::iec_ref_lock\(R, "r", strucpp::iec_site\{/);
    expect(all).toMatch(/strucpp::iec_ref_lock\(M, "m", strucpp::iec_site\{/);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let dir: string;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-libreflock-"));
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    const build = (threaded: boolean, tsan: boolean): string => {
      const sub = path.join(dir, threaded ? "threaded" : "plain");
      fs.mkdirSync(sub, { recursive: true });
      const r = compile(PROGRAM, library());
      expect(r.errors).toEqual([]);
      fs.writeFileSync(path.join(sub, "generated.hpp"), r.headerCode);
      fs.writeFileSync(path.join(sub, "generated.cpp"), r.cppCode);
      fs.writeFileSync(path.join(sub, "main.cpp"), MAIN);
      const exe = path.join(sub, "run");
      execSync(
        `g++ -std=c++17 ${threaded ? "-DSTRUCPP_THREADED" : ""} ${tsan ? "-fsanitize=thread -g -O1" : "-O1"} ` +
          `-I"${RUNTIME_INCLUDE_PATH}" -I"${sub}" "${path.join(sub, "generated.cpp")}" ` +
          `"${path.join(sub, "main.cpp")}" -o "${exe}" -pthread 2>&1`,
        { encoding: "utf-8" },
      );
      return runProgramMerged(exe, {
        timeout: 240000,
        env: {
          ...process.env,
          TSAN_OPTIONS: "halt_on_error=0 detect_deadlocks=1",
        },
      });
    };

    it("races on no field in a threaded build", () => {
      const out = build(true, hasTsan(dir));
      expect(out).not.toContain("ThreadSanitizer");
      expect(out.trim()).toMatch(/^\d+ \d+$/);
    }, 300000);

    it("builds and runs without STRUCPP_THREADED", () => {
      expect(build(false, false).trim()).toBe("102000 102000");
    }, 300000);
  });
});
