// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (STRUCPP_THREADED): an index of a composite shared global that reads
 * another one (`s.arr[s2.a]`) is read before the target's lock is taken, so
 * no task holds one global's lock while taking another's. Two tasks doing
 * `s.arr[s2.a]` and `s2.arr[s.a]` deadlocked before. Covers stores, reads,
 * nested and multi-dimensional subscripts, `s.sa[s2.a].f`, a call index, a
 * bit write and the IF/CASE/WHILE/FOR/REPEAT conditions. Built and run with
 * two tasks; under ThreadSanitizer where g++ links it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {RUNTIME_INCLUDE_PATH, hasGpp, runProgram, runProgramMerged} from "./test-helpers.js";

const SOURCE = `TYPE ST2 : STRUCT f : DINT; g : DWORD; END_STRUCT END_TYPE
TYPE ST : STRUCT a : DINT; b : DINT; arr : ARRAY[0..2] OF DINT; m : ARRAY[0..2, 0..2] OF DINT; sa : ARRAY[0..2] OF ST2; END_STRUCT END_TYPE
FUNCTION Clamp : DINT
VAR_INPUT v : DINT; END_VAR
Clamp := LIMIT(0, v, 2);
END_FUNCTION
CONFIGURATION Cfg
VAR_GLOBAL
  s : ST := (a := 1, b := 2);
  s2 : ST := (a := 2, b := 1);
END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL s : ST; s2 : ST; END_VAR
VAR x : DINT; runs : DINT; i : DINT; bad : DINT; END_VAR
runs := runs + 1;
s.arr[s2.a] := runs MOD 3;
x := s.arr[s2.a];
s.arr[s2.arr[s2.b]] := 2;
s.m[s2.a, s2.b] := runs;
x := s.m[s2.b, s2.a];
s.sa[s2.a].f := runs;
x := s.sa[s2.b].f;
s.arr[Clamp(s2.a)] := 1;
s.arr[ABS(s2.a) - 1] := 0;
s.sa[s2.a].g.3 := TRUE;
IF s.sa[s2.a].f <> runs THEN bad := bad + 1; END_IF
CASE s.arr[s2.b] OF 0: x := 0; ELSE x := 1; END_CASE
i := 0;
WHILE s.arr[s2.b] < 0 AND i < 1 DO i := i + 1; END_WHILE
FOR i := s.arr[s2.b] TO s.arr[s2.b] DO x := i; END_FOR
REPEAT i := i + 1; UNTIL s.arr[s2.b] >= -1 END_REPEAT
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL s : ST; s2 : ST; END_VAR
VAR x : DINT; END_VAR
s2.arr[s.a] := 1;
x := s2.arr[s.a];
s2.arr[s.arr[s.b]] := 0;
s2.m[s.a, s.b] := 5;
x := s2.m[s.b, s.a];
s2.sa[s.a].f := 1;
x := s2.sa[s.b].f;
s2.arr[Clamp(s.a)] := 2;
s2.sa[s.a].g.3 := FALSE;
IF s2.sa[s.a].f > 100 THEN x := 0; END_IF
CASE s2.arr[s.b] OF 0: x := 0; ELSE x := 1; END_CASE
WHILE s2.arr[s.b] < 0 DO x := 0; END_WHILE
FOR x := s2.arr[s.b] TO s2.arr[s.b] DO s2.b := 1; END_FOR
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
    std::printf("%d %d\\n", (int)g_config.IA.RUNS.get(), (int)g_config.IA.BAD.get());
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

/** Whether `code` takes `inner`'s lock inside a `with_lock` of `outer`. */
function nests(code: string, outer: string, inner: string): boolean {
  const open = new RegExp(`\\b${outer}->with_lock\\(`, "g");
  for (let m = open.exec(code); m !== null; m = open.exec(code)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < code.length && depth > 0; i++) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")") depth--;
    }
    const body = code.slice(m.index + m[0].length, i);
    if (new RegExp(`\\b${inner}->with_lock\\(`).test(body)) return true;
  }
  return false;
}

describe("S20 item 53: an index reading another shared global is read before the target's lock", () => {
  it("never takes one global's lock inside another's", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(nests(r.cppCode, "S", "S2")).toBe(false);
    expect(nests(r.cppCode, "S2", "S")).toBe(false);
    // A store: the index into a copy, then the target's lock
    expect(r.cppCode).toMatch(
      /const auto (__gri_\d+) = strucpp::iec_snapshot\(S2->with_lock\(\[&\]\(auto\* __glk\)\{ return \(\*__glk\)\.A; \}\)\);\n[^\n]*\{\n[^\n]*auto (__gwv_\d+) = RUNS % 3;\n[^\n]*S->with_lock\(\[&\]\(auto\* __glk\)\{ strucpp::iec_at\(\(\*__glk\)\.ARR, strucpp::iec_site\{"PA", \d+\}, \1\) = \2; \}\);/,
    );
    // A condition: read in a lambda, before the lock
    expect(r.cppCode).toMatch(
      /if \(\[&\]\(\) -> decltype\(auto\) \{ const auto (__gri_\d+) = strucpp::iec_snapshot\(S2->with_lock\(\[&\]\(auto\* __glk\)\{ return \(\*__glk\)\.A; \}\)\); return S->with_lock\(\[&\]\(auto\* __glk\)\{ return strucpp::iec_at\(\(\*__glk\)\.SA, strucpp::iec_site\{"PA", \d+\}, \1\)\.F; \}\); \}\(\) != RUNS\)/,
    );
  });

  it("took the other global's lock inside the target's before", () => {
    const code =
      'S->with_lock([&](auto* __glk){ strucpp::iec_at((*__glk).ARR, strucpp::iec_site{"PA", 1}, S2->with_lock([&](auto* __glk){ return (*__glk).A; })) = 1; });';
    expect(nests(code, "S", "S2")).toBe(true);
  });

  it("leaves an index reading the target itself or a scalar global in place", () => {
    const r =
      compile(`TYPE ST : STRUCT a : DINT; arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
CONFIGURATION C
VAR_GLOBAL s : ST; k : DINT; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P1 WITH T : P;
END_RESOURCE
END_CONFIGURATION
PROGRAM P
VAR_EXTERNAL s : ST; k : DINT; END_VAR
s.arr[s.a] := 1;
s.arr[k] := 2;
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).not.toContain("__gri_");
    expect(r.cppCode).toContain(
      'S->with_lock([&](auto* __glk){ strucpp::iec_at((*__glk).ARR, strucpp::iec_site{"P", 11}, S->with_lock([&](auto* __glk){ return (*__glk).A; })) = __gwv_0; });',
    );
    expect(r.cppCode).toContain(
      'S->with_lock([&](auto* __glk){ strucpp::iec_at((*__glk).ARR, strucpp::iec_site{"P", 12}, K->read()) = __gwv_1; });',
    );
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let dir: string;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-indexlock-"));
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
      expect(out.trim()).toBe("2001 0");
    }, 300000);

    it("builds and runs without STRUCPP_THREADED", () => {
      expect(build(false, false).trim()).toBe("2001 0");
    }, 300000);
  });
});
