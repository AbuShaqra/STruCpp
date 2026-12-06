// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (STRUCPP_THREADED): a CONFIGURATION `REFERENCE TO` global bound to
 * another shared global reached it without that global's lock, and read its
 * binding once per access, so `gr.q + gr.a` could add fields of two globals
 * while another task rebound it. Now the reference keeps the bound global's
 * lock (`iec_bind_shared`), each access takes it (`iec_ref_lock`), and a
 * statement reads the binding once. A shared global's lock is recursive, so
 * `s.arr[s.a]` no longer deadlocks. Built and run; under ThreadSanitizer where
 * g++ links it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, RUNTIME_INCLUDE_PATH } from "./test-helpers.js";

const SOURCE = `TYPE ST : STRUCT a : DINT; q : DINT; arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL
  s : ST := (a := 1, q := 1);
  s2 : ST := (a := 10, q := 10);
  gr : REFERENCE TO ST;
  ri : REFERENCE TO DINT;
  n : DINT;
END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL s : ST; gr : REFERENCE TO ST; ri : REFERENCE TO DINT; n : DINT; END_VAR
VAR x : DINT; mixed : BOOL; runs : DINT; END_VAR
IF runs = 0 THEN gr REF= s; ri REF= n; END_IF
runs := runs + 1;
x := gr.q + gr.a;
mixed := mixed OR (x <> 2 AND x <> 20);
gr.arr[1] := gr.q;
ri := ri + 1;
s.arr[s.a] := s.a;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL s : ST; s2 : ST; gr : REFERENCE TO ST; n : DINT; END_VAR
VAR flip : BOOL; END_VAR
flip := NOT flip;
IF flip THEN gr REF= s2; ELSE gr REF= s; END_IF
n := n + 1;
s.arr[0] := gr.a;
END_PROGRAM
`;

const MAIN = `#include "generated.hpp"
#include <cstdio>
#include <thread>

strucpp::Configuration_CFG g_config;

int main() {
    g_config.IA.run();
#ifdef STRUCPP_THREADED
    std::thread ta([&] { for (int i = 0; i < 20000; ++i) g_config.IA.run(); });
    std::thread tb([&] { for (int i = 0; i < 20000; ++i) g_config.IB.run(); });
    ta.join();
    tb.join();
#else
    for (int i = 0; i < 20000; ++i) { g_config.IA.run(); g_config.IB.run(); }
#endif
    std::printf("%d %d\\n", (int)g_config.IA.MIXED.get(), (int)g_config.IA.RUNS.get());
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
    execSync(`"${path.join(dir, "tsan_probe")}"`);
    return true;
  } catch {
    return false;
  }
}

describe("S20 item 39: a shared REFERENCE TO takes its target's lock", () => {
  it("binds with the global's lock and reads the binding once per statement", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "strucpp::iec_bind_shared((*__glk), S->value, *S)",
    );
    expect(r.cppCode).toContain(
      "strucpp::iec_bind_shared((*__glk), N->value, *N)",
    );
    const sum =
      /auto (__grb_\d+) = GR->read\(\);\n\s*X = strucpp::iec_add<DINT_t>\(\{strucpp::iec_ref_lock\(\1, "gr", strucpp::iec_site\{[^}]*\}, \[&\]\(auto\* __glk\)\{ return \(\*__glk\)\.Q; \}\), strucpp::iec_ref_lock\(\1, /;
    expect(r.cppCode).toMatch(sum);
    expect(r.cppCode).toMatch(
      /auto (__grb_\d+) = RI->read\(\);\n\s*strucpp::iec_ref_store\(\1, "ri", [^;]*strucpp::iec_ref_read\(\1, "ri"/,
    );
  });

  it("leaves a REFERENCE TO an FB unlocked, reading its binding once for a call", () => {
    const r = compile(`FUNCTION_BLOCK FBT
VAR_INPUT k : DINT; END_VAR
VAR_OUTPUT q : DINT; END_VAR
q := k * 2;
END_FUNCTION_BLOCK
CONFIGURATION C
VAR_GLOBAL gf : REFERENCE TO FBT; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P1 WITH T : P;
END_RESOURCE
END_CONFIGURATION
PROGRAM P
VAR_EXTERNAL gf : REFERENCE TO FBT; END_VAR
VAR f : FBT; x : DINT; END_VAR
gf REF= f;
gf(k := 4);
x := gf.q;
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("(*__glk).bind(F)");
    expect(r.cppCode).toMatch(
      /auto (__grb_\d+) = GF->read\(\);\n(\s*strucpp::iec_ref\(\1, "gf"[^\n]*\n){3}/,
    );
    expect(r.cppCode).not.toContain("iec_ref_lock");
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let dir: string;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-reflock-"));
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
      return execSync(`"${exe}" 2>&1`, {
        encoding: "utf-8",
        timeout: 240000,
        env: {
          ...process.env,
          TSAN_OPTIONS: "halt_on_error=0 detect_deadlocks=1",
        },
      });
    };

    it("never mixes two targets, races or deadlocks in a threaded build", () => {
      const out = build(true, hasTsan(dir));
      expect(out).not.toContain("ThreadSanitizer");
      expect(out.trim()).toBe("0 20001");
    }, 300000);

    it("names an unbound shared reference and its line in the fault (item 40)", () => {
      const r = compile(
        `CONFIGURATION C
VAR_GLOBAL ri : REFERENCE TO INT; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P1 WITH T : P;
END_RESOURCE
END_CONFIGURATION
PROGRAM P
VAR_EXTERNAL ri : REFERENCE TO INT; END_VAR
VAR x : INT; END_VAR
x := ri + 1;
END_PROGRAM`,
        { headerFileName: "unbound.hpp" },
      );
      expect(r.errors).toEqual([]);
      fs.writeFileSync(path.join(dir, "unbound.hpp"), r.headerCode);
      fs.writeFileSync(path.join(dir, "unbound.cpp"), r.cppCode);
      fs.writeFileSync(
        path.join(dir, "unbound_main.cpp"),
        `#include "unbound.hpp"\nstrucpp::Configuration_C g;\nint main() { g.P1.run(); return 0; }\n`,
      );
      const exe = path.join(dir, "unbound");
      execSync(
        `g++ -std=c++17 -I"${RUNTIME_INCLUDE_PATH}" -I"${dir}" "${path.join(dir, "unbound.cpp")}" ` +
          `"${path.join(dir, "unbound_main.cpp")}" -o "${exe}" 2>&1`,
      );
      let output = "";
      try {
        execSync(`"${exe}" 2>&1`, { encoding: "utf-8", stdio: "pipe" });
      } catch (e) {
        output = String((e as { stdout?: string }).stdout);
      }
      expect(output).toMatch(/Unbound REFERENCE TO ri in P, line 11/);
    }, 300000);

    it("builds and runs without STRUCPP_THREADED", () => {
      expect(build(false, false).trim()).toBe("0 20001");
    }, 300000);
  });
});
