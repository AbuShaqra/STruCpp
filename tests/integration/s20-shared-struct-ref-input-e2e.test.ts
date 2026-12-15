// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a CONFIGURATION global, or a member or element of a composite one,
 * given straight to a `REFERENCE TO` input (`f(r := s)`, `f(ri := s.inner)`,
 * `f(ri := s.arr[i])`, `f(rn := gn)`, `FN(r := s)`, `f.M(s.inner)`, a library
 * FB's input or METHOD's) binds to the global's storage and keeps its lock, as
 * `lr REF= s; f(r := lr)` does (g++ failed on `ref_bind` of the copy
 * `with_lock` returns). A unit whose only binding of a shared global is such
 * an argument reaches its references through iec_ref_lock. Built and run
 * plain and with STRUCPP_THREADED.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import {RUNTIME_INCLUDE_PATH, hasGpp, runProgram, runProgramMerged} from "./test-helpers.js";

const LIBRARY = `TYPE LIN : STRUCT a : DINT; END_STRUCT END_TYPE
FUNCTION_BLOCK LibBump
VAR_INPUT r : REFERENCE TO LIN; END_VAR
VAR i : DINT; END_VAR
METHOD Add : DINT
VAR_INPUT q : REFERENCE TO LIN; END_VAR
q.a := q.a + 7;
Add := q.a;
END_METHOD
FOR i := 1 TO 50 DO
  r.a := r.a + 1;
END_FOR
END_FUNCTION_BLOCK
`;

const TYPES = `TYPE TS : STRUCT x : DINT; inner : LIN; arr : ARRAY[0..1] OF LIN; END_STRUCT END_TYPE
`;

const VALUES = `${TYPES}FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO TS; ri : REFERENCE TO LIN; rn : REFERENCE TO INT; p : REF_TO TS; END_VAR
IF __ISVALIDREF(r) THEN r.x := r.x + 1; END_IF;
IF __ISVALIDREF(ri) THEN ri.a := ri.a + 10; END_IF;
IF __ISVALIDREF(rn) THEN rn := rn + 100; END_IF;
IF p <> 0 THEN p^.x := p^.x + 1000; END_IF;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FM
METHOD M : DINT
VAR_INPUT r : REFERENCE TO LIN; END_VAR
r.a := r.a + 3;
M := r.a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FN : DINT
VAR_INPUT r : REFERENCE TO TS; END_VAR
r.x := r.x + 5;
FN := r.x;
END_FUNCTION
CONFIGURATION Cfg
VAR_GLOBAL s : TS; gn : INT := 1; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL s : TS; gn : INT; END_VAR
VAR f : FB; fm : FM; lb : LibBump; i : INT := 1; k : DINT; m : DINT; END_VAR
f(r := s);
f(ri := s.inner);
f(ri := s.arr[i]);
f(rn := gn);
f(p := REF(s));
k := FN(r := s);
k := k + FN(s);
m := fm.M(r := s.inner);
m := m + fm.M(s.arr[0]);
lb(r := s.arr[0]);
m := m + lb.Add(q := s.inner) + lb.Add(s.arr[1]);
END_PROGRAM
`;

const VALUES_MAIN = `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.IA.run();
    auto s = strucpp::S.read();
    std::printf("%d %d %d %d %d %d %d\\n", (int)s.X.get(), (int)s.INNER.A.get(),
                (int)s.ARR[1].A.get(), (int)s.ARR[0].A.get(), (int)strucpp::GN.read().get(),
                (int)g_config.IA.K.get(), (int)g_config.IA.M.get());
    return 0;
}
`;

/** Two tasks; PA's only binding of s is an argument, PB writes s directly. */
const TASKS = `${TYPES}FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO TS; END_VAR
VAR i : DINT; END_VAR
FOR i := 1 TO 50 DO
  r.x := r.x + 1;
END_FOR
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL s : TS; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL s : TS; END_VAR
VAR f : FB; lb : LibBump; runs : DINT; END_VAR
f(r := s);
lb(r := s.inner);
runs := runs + 1;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL s : TS; END_VAR
VAR runs : DINT; END_VAR
s.x := s.x + 1;
s.inner.a := s.inner.a + 1;
runs := runs + 1;
END_PROGRAM
`;

const TASKS_MAIN = `#include "generated.hpp"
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
    std::printf("%d %d %d %d\\n", (int)g_config.IA.RUNS.get(), (int)g_config.IB.RUNS.get(),
                (int)s.X.get(), (int)s.INNER.A.get());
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

/** Compile options with the library archive of LIBRARY. */
function options(): Parameters<typeof compile>[1] & object {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "reflib",
    version: "1.0.0",
    namespace: "reflib",
  });
  expect(lib.errors).toEqual([]);
  return { libraries: [lib.archive], headerFileName: "generated.hpp" };
}

describe("S20 item 68: a shared global given to a REFERENCE TO input", () => {
  it("binds the global's storage with its lock", () => {
    const r = compile(VALUES, options());
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "F.R = strucpp::iec_shared_ref<decltype(F.R)>(S->value, *S);",
    );
    expect(r.cppCode).toContain(
      "F.RI = strucpp::iec_shared_ref<decltype(F.RI)>(S->value.INNER, *S);",
    );
    expect(r.cppCode).toContain(
      'F.RI = strucpp::iec_shared_ref<decltype(F.RI)>(strucpp::iec_at(S->value.ARR, strucpp::iec_site{"PA", 33}, I), *S);',
    );
    expect(r.cppCode).toContain(
      "F.RN = strucpp::iec_shared_ref<decltype(F.RN)>(GN->value, *GN);",
    );
    expect(r.cppCode).toContain(
      "FN(strucpp::iec_shared_ref<IEC_REFERENCE_TO<TS>>(S->value, *S))",
    );
    expect(r.cppCode).not.toContain("ref_bind(S->");
  });

  it("makes a unit whose only binding is an argument lock-capable", () => {
    const r = compile(TASKS, options());
    expect(r.errors).toEqual([]);
    const all = r.headerCode + r.cppCode;
    expect(all).toMatch(
      /strucpp::iec_ref_lock\(R, "R", strucpp::iec_site\{"FB"/,
    );
    expect(r.warnings.filter((w) => /not serialized/.test(w.message))).toEqual(
      [],
    );
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let dir: string;
    let tsan = false;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-refinput-"));
      tsan = hasTsan(dir);
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    const build = (
      source: string,
      main: string,
      threaded: boolean,
      sanitize: boolean,
    ): string => {
      const sub = path.join(dir, `${threaded ? "t" : "u"}${main.length}`);
      fs.mkdirSync(sub, { recursive: true });
      const r = compile(source, options());
      expect(r.errors).toEqual([]);
      fs.writeFileSync(path.join(sub, "generated.hpp"), r.headerCode);
      fs.writeFileSync(path.join(sub, "generated.cpp"), r.cppCode);
      fs.writeFileSync(path.join(sub, "main.cpp"), main);
      const exe = path.join(sub, "run");
      execSync(
        `g++ -std=c++17 ${threaded ? "-DSTRUCPP_THREADED" : ""} ${sanitize ? "-fsanitize=thread -g -O1" : "-O1"} ` +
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

    // f's inputs stay bound across its calls: x: +1 by each of 5 calls, +1000,
    // +5 by each FN (k: 1010 + 1015); inner: +10, M +3, Add +7; arr[1]: +10 by
    // 3 calls, Add +7; arr[0]: M +3, LibBump +50; gn: 1 + 100 by 2 calls;
    // m: 13 + 3 + 20 + 37
    for (const threaded of [false, true]) {
      it(`writes through each input to the global (${threaded ? "threaded" : "plain"})`, () => {
        expect(build(VALUES, VALUES_MAIN, threaded, false).trim()).toBe(
          "1015 20 37 53 201 2025 73",
        );
      }, 120000);
    }

    it("runs two tasks without deadlock (plain)", () => {
      expect(build(TASKS, TASKS_MAIN, false, false).trim()).toBe(
        "2000 2000 102000 102000",
      );
    }, 240000);

    it("runs two tasks without deadlock or race (threaded)", () => {
      const out = build(TASKS, TASKS_MAIN, true, tsan);
      expect(out).not.toContain("ThreadSanitizer");
      expect(out.trim()).toMatch(/^2000 2000 \d+ \d+$/);
    }, 300000);
  });
});
