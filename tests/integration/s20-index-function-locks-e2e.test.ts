// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (STRUCPP_THREADED): an index of a composite shared global that calls a
 * user FUNCTION, METHOD or block reaching another shared global in its body
 * (`s.arr[F()]`, F reading s2 through VAR_EXTERNAL, directly or through G) is
 * read before the target's lock is taken, as one naming the global is (item
 * 53). A function reaching no global, and a recursive pair, stay in place.
 * Built and run with two tasks; under ThreadSanitizer where g++ links it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {RUNTIME_INCLUDE_PATH, hasGpp, runProgram, runProgramMerged} from "./test-helpers.js";

const SOURCE = `TYPE ST : STRUCT a : DINT; arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
FUNCTION G : DINT
VAR_EXTERNAL s2 : ST; END_VAR
G := s2.a;
END_FUNCTION
FUNCTION F : DINT
F := G();
END_FUNCTION
FUNCTION H : DINT
VAR_EXTERNAL s : ST; END_VAR
H := s.a;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_EXTERNAL s2 : ST; END_VAR
METHOD M : DINT
M := s2.a - 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Pure : DINT
VAR_INPUT v : DINT; END_VAR
Pure := LIMIT(0, v, 2);
END_FUNCTION
FUNCTION R1 : DINT
VAR_INPUT n : DINT; END_VAR
IF n > 0 THEN R1 := R2(n - 1); ELSE R1 := 2; END_IF
END_FUNCTION
FUNCTION R2 : DINT
VAR_INPUT n : DINT; END_VAR
R2 := R1(n);
END_FUNCTION
CONFIGURATION Cfg
VAR_GLOBAL
  s : ST := (a := 2);
  s2 : ST := (a := 1);
END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL s : ST; END_VAR
VAR x : DINT; runs : DINT; bad : DINT; fb : FB; END_VAR
runs := runs + 1;
s.arr[F()] := runs;
x := s.arr[G()];
IF x <> runs THEN bad := bad + 1; END_IF
IF s.arr[F()] <> runs THEN bad := bad + 1; END_IF
s.arr[fb.M()] := runs + 1;
IF s.arr[0] <> runs + 1 THEN bad := bad + 1; END_IF
s.arr[Pure(5)] := runs + 2;
s.arr[R1(3)] := s.arr[R1(3)] + 0;
IF s.arr[2] <> runs + 2 THEN bad := bad + 1; END_IF
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL s2 : ST; END_VAR
VAR x : DINT; END_VAR
s2.arr[H()] := 4;
x := s2.arr[H()];
END_PROGRAM
`;

const MAIN = `#include "generated.hpp"
#include <cstdio>
#include <thread>

strucpp::Configuration_CFG g_config;

int main() {
    g_config.IA.run();
#ifdef STRUCPP_THREADED
    std::thread ta([&] { for (int i = 0; i < 2000; ++i) g_config.IA.run(); });
    std::thread tb([&] { for (int i = 0; i < 2000; ++i) g_config.IB.run(); });
    ta.join();
    tb.join();
#else
    for (int i = 0; i < 2000; ++i) { g_config.IA.run(); g_config.IB.run(); }
#endif
    std::printf("%d %d %d\\n", (int)g_config.IA.RUNS.get(), (int)g_config.IA.BAD.get(), (int)g_config.IB.X.get());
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

/** Whether `code` runs a call matching `call` inside a `with_lock` of `outer`. */
function callsUnderLock(code: string, outer: string, call: RegExp): boolean {
  const open = new RegExp(`\\b${outer}->with_lock\\(`, "g");
  for (let m = open.exec(code); m !== null; m = open.exec(code)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < code.length && depth > 0; i++) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")") depth--;
    }
    if (call.test(code.slice(m.index + m[0].length, i))) return true;
  }
  return false;
}

describe("S20 item 64: an index calling a function that reaches another shared global is read before the target's lock", () => {
  it("evaluates such a call before the lock, directly and transitively", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    // F reaches s2 through G; G, FB.M and H directly
    for (const call of ["F\\(\\)", "G\\(\\)", "FB\\.M\\(\\)", "H\\(\\)"]) {
      expect(r.cppCode).toMatch(
        new RegExp(
          `const auto __gri_\\d+ = strucpp::iec_snapshot\\(${call.replace("FB", "\\w+")}\\);`,
        ),
      );
    }
    // No call reaching another global runs inside a target's lock
    expect(callsUnderLock(r.cppCode, "S", /\b(F|G)\(\)|\.M\(\)/)).toBe(false);
    expect(callsUnderLock(r.cppCode, "S2", /\bH\(\)/)).toBe(false);
    expect(callsUnderLock(r.cppCode, "S", /\bR1\(/)).toBe(true);
    expect(r.cppCode).toMatch(
      /const auto (__gri_\d+) = strucpp::iec_snapshot\(F\(\)\);\n[^\n]*\{\n[^\n]*auto (__gwv_\d+) = RUNS;\n[^\n]*S->with_lock\(\[&\]\(auto\* __glk\)\{ strucpp::iec_at\(\(\*__glk\)\.ARR, strucpp::iec_site\{"PA", \d+\}, \1\) = \2; \}\);/,
    );
    // A condition: read in a lambda, before the lock
    expect(r.cppCode).toMatch(
      /if \(\[&\]\(\) -> decltype\(auto\) \{ const auto (__gri_\d+) = strucpp::iec_snapshot\(F\(\)\); return S->with_lock\(\[&\]\(auto\* __glk\)\{ return strucpp::iec_at\(\(\*__glk\)\.ARR, strucpp::iec_site\{"PA", \d+\}, \1\); \}\); \}\(\) != RUNS\)/,
    );
  });

  it("leaves a function reaching no global, or a recursive pair, in place", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).not.toMatch(/iec_snapshot\((PURE|R1)\(/);
    expect(r.cppCode).toMatch(
      /S->with_lock\(\[&\]\(auto\* __glk\)\{ strucpp::iec_at\(\(\*__glk\)\.ARR, strucpp::iec_site\{"PA", \d+\}, PURE\(static_cast<IEC_DINT>\(5\)\)\) = __gwv_\d+; \}\);/,
    );
    expect(r.cppCode).toMatch(
      /S->with_lock\(\[&\]\(auto\* __glk\)\{ strucpp::iec_at\(\(\*__glk\)\.ARR, strucpp::iec_site\{"PA", \d+\}, R1\(static_cast<IEC_DINT>\(3\)\)\) = __gwv_\d+; \}\);/,
    );
  });

  it("leaves a call reaching only the target or a scalar global in place", () => {
    const r =
      compile(`TYPE ST : STRUCT a : DINT; arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
FUNCTION Own : DINT
VAR_EXTERNAL s : ST; END_VAR
Own := s.a;
END_FUNCTION
FUNCTION Sc : DINT
VAR_EXTERNAL k : DINT; END_VAR
Sc := k;
END_FUNCTION
CONFIGURATION C
VAR_GLOBAL s : ST; k : DINT; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P1 WITH T : P;
END_RESOURCE
END_CONFIGURATION
PROGRAM P
VAR_EXTERNAL s : ST; END_VAR
s.arr[Own()] := 1;
s.arr[Sc()] := 2;
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).not.toContain("__gri_");
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let dir: string;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-fnlock-"));
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    const build = (threaded: boolean, tsan: boolean): string => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      fs.writeFileSync(path.join(dir, "generated.hpp"), r.headerCode);
      fs.writeFileSync(path.join(dir, "generated.cpp"), r.cppCode);
      fs.writeFileSync(path.join(dir, "main.cpp"), MAIN);
      const exe = path.join(dir, threaded ? "t" : "u");
      execSync(
        `g++ -std=c++17 ${threaded ? "-DSTRUCPP_THREADED" : ""} ${tsan ? "-fsanitize=thread -g -O1" : "-O1"} ` +
          `-I"${RUNTIME_INCLUDE_PATH}" -I"${dir}" "${path.join(dir, "generated.cpp")}" ` +
          `"${path.join(dir, "main.cpp")}" -o "${exe}" -pthread 2>&1`,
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

    it("neither deadlocks nor inverts the lock order in a threaded build", () => {
      const out = build(true, hasTsan(dir));
      expect(out).not.toContain("ThreadSanitizer");
      expect(out.trim()).toBe("2001 0 4");
    }, 300000);

    it("builds and runs without STRUCPP_THREADED", () => {
      expect(build(false, false).trim()).toBe("2001 0 4");
    }, 300000);
  });
});
