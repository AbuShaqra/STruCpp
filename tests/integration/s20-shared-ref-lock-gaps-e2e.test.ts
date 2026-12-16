// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (STRUCPP_THREADED): the forms item 39's shared-reference lock missed.
 * A local, FB-member or FB-input `REFERENCE TO` bound into a shared global
 * takes that global's lock on each access; a condition reads a shared
 * reference's binding once; a bit write or read through `ri` takes the
 * target's lock; an initial `REF(s)` binding keeps it; `ADR(gr.q)`, a
 * VAR_IN_OUT argument `gr.a` and `lr REF= gr` read gr's binding under its
 * lock. Built and run with two tasks; under ThreadSanitizer where g++ links it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {RUNTIME_INCLUDE_PATH, hasGpp, runProgram, runProgramMerged} from "./test-helpers.js";

const SOURCE = `TYPE ST : STRUCT a : DINT; q : DINT; arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
FUNCTION_BLOCK FBR
VAR_INPUT ri : REFERENCE TO ST; END_VAR
VAR m : REFERENCE TO ST; END_VAR
m REF= ri;
m.arr[1] := ri.q;
END_FUNCTION_BLOCK
FUNCTION Peek : DINT
VAR_IN_OUT v : DINT; END_VAR
Peek := v;
END_FUNCTION
CONFIGURATION Cfg
VAR_GLOBAL
  s : ST := (a := 1, q := 1, arr := [1, 0, 0]);
  s2 : ST := (a := 10, q := 10, arr := [10, 0, 0]);
  gr : REFERENCE TO ST;
  g0 : REFERENCE TO ST := REF(s);
  ri : REFERENCE TO DWORD;
  w : DWORD;
END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL s : ST; gr : REFERENCE TO ST; g0 : REFERENCE TO ST; ri : REFERENCE TO DWORD; w : DWORD; END_VAR
VAR lr : REFERENCE TO ST; lg : REFERENCE TO ST; f : FBR; mixed : BOOL; runs : DINT; x : DINT; b : BOOL; p : POINTER TO DINT; END_VAR
IF runs = 0 THEN gr REF= s; ri REF= w; lr REF= s; END_IF
runs := runs + 1;
lr.a := runs;
f(ri := lr);
IF gr.q <> gr.arr[0] THEN mixed := TRUE; END_IF
ri.1 := TRUE;
ri.1 := FALSE;
b := ri.3;
g0.arr[2] := runs;
p := ADR(gr.q);
x := Peek(gr.q);
lg REF= gr;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL s : ST; s2 : ST; gr : REFERENCE TO ST; w : DWORD; END_VAR
VAR flip : BOOL; lost : DINT; END_VAR
flip := NOT flip;
IF flip THEN gr REF= s2; ELSE gr REF= s; END_IF
s.a := 0;
s.arr[1] := 0;
s.arr[2] := 0;
w.2 := TRUE;
IF NOT w.2 THEN lost := lost + 1; END_IF
w.2 := FALSE;
w.3 := flip;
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
    std::printf("%d %d %d\\n", (int)g_config.IA.MIXED.get(), (int)g_config.IB.LOST.get(),
                (int)g_config.IA.RUNS.get());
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

/** `iec_ref_lock(<binding>, "<name>", <site>, …` as generated. */
const locked = (binding: string, name: string): RegExp =>
  new RegExp(
    `strucpp::iec_ref_lock\\(${binding.replace(/[()*\->]/g, "\\$&")}, "${name}", strucpp::iec_site\\{`,
  );

describe("S20 item 52: the shared-reference lock covers every access form", () => {
  it("locks local, member and input references, conditions, bits and bindings", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const all = r.headerCode + r.cppCode;
    // A local, an FB member and an FB input reference
    expect(r.cppCode).toMatch(locked("LR", "lr"));
    expect(r.cppCode).toMatch(locked("M", "m"));
    expect(r.cppCode).toMatch(locked("RI", "ri"));
    expect(r.cppCode).toContain("F.RI = ref_bind(LR);");
    // A condition reads the binding once
    expect(r.cppCode).toMatch(
      /if \(\[&\]\(\) \{ auto (__grb_\d+) = GR->read\(\); return strucpp::iec_ref_lock\(\1, "gr"[^\n]*strucpp::iec_ref_lock\(\1, "gr"/,
    );
    // A bit write and read through `ri`: under the target's lock
    expect(r.cppCode).toMatch(
      /strucpp::iec_ref_lock\(RI->read\(\), "ri", [^\n]*__glk->set\(/,
    );
    expect(r.cppCode).not.toContain("RI->with_lock([&](decltype(RI->read())");
    expect(r.cppCode).toContain('strucpp::iec_ref_read(RI->read(), "ri"');
    // An initial binding keeps the global's lock
    expect(all).toContain(
      "GlobalVar<IEC_REFERENCE_TO<ST>> G0{strucpp::iec_shared_ref<IEC_REFERENCE_TO<ST>>(S.value, S)};",
    );
    // ADR, a VAR_IN_OUT argument and REF= read the binding under its lock
    expect(r.cppCode).toMatch(/P = &\(strucpp::iec_ref\(GR->read\(\), "gr"/);
    expect(r.cppCode).toMatch(/PEEK\(strucpp::iec_ref\(GR->read\(\), "gr"/);
    expect(r.cppCode).toContain("LG.bind(GR->read());");
    expect(r.cppCode).not.toContain("GR->value");
  });

  it("reads a binding before another reference global's lock, and binds a local initial REF()", () => {
    const r = compile(`TYPE ST : STRUCT a : DINT; END_STRUCT END_TYPE
CONFIGURATION C
VAR_GLOBAL s : ST; gr : REFERENCE TO ST; gr2 : REFERENCE TO ST; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P1 WITH T : P;
END_RESOURCE
END_CONFIGURATION
PROGRAM P
VAR_EXTERNAL s : ST; gr : REFERENCE TO ST; gr2 : REFERENCE TO ST; END_VAR
VAR lr : REFERENCE TO ST := REF(s); END_VAR
gr2 REF= gr;
lr.a := 2;
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toMatch(
      /\{ auto (__grb_\d+) = GR->read\(\); GR2->with_lock\(\[&\]\(auto\* __glk\) \{ \(\*__glk\)\.bind\(\1\); \}\); \}/,
    );
    expect(r.cppCode).toContain(
      "LR(strucpp::iec_shared_ref<IEC_REFERENCE_TO<ST>>(S_ref->value, *S_ref))",
    );
    expect(r.cppCode).toMatch(locked("LR", "lr"));
  });

  it("leaves a unit that binds no reference into a CONFIGURATION global unchanged", () => {
    const r = compile(`TYPE ST : STRUCT a : DINT; END_STRUCT END_TYPE
PROGRAM P
VAR s : ST; lr : REFERENCE TO ST; x : DINT; END_VAR
lr REF= s;
lr.a := 2;
x := lr.a;
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).not.toContain("iec_ref_lock");
    expect(r.cppCode).toContain(
      'strucpp::iec_ref(LR, "lr", strucpp::iec_site{"P", 5}).A = 2;',
    );
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let dir: string;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-reflockgaps-"));
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    const build = (
      threaded: boolean,
      tsan: boolean,
      source = SOURCE,
      main = MAIN,
    ): string => {
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      fs.writeFileSync(path.join(dir, "generated.hpp"), r.headerCode);
      fs.writeFileSync(path.join(dir, "generated.cpp"), r.cppCode);
      fs.writeFileSync(path.join(dir, "main.cpp"), main);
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

    it("never mixes targets, loses a bit, races or deadlocks in a threaded build", () => {
      const out = build(true, hasTsan(dir));
      expect(out).not.toContain("ThreadSanitizer");
      expect(out.trim()).toBe("0 0 20001");
    }, 300000);

    it("builds and runs without STRUCPP_THREADED", () => {
      expect(build(false, false).trim()).toBe("0 0 20001");
    }, 300000);

    it("stores outputs captured through a local reference into the target", () => {
      const source = `TYPE ST : STRUCT a : DINT; b : DINT; c : DINT; END_STRUCT END_TYPE
FUNCTION_BLOCK FBT
VAR_OUTPUT q : DINT; END_VAR
q := 2;
END_FUNCTION_BLOCK
FUNCTION Fn : BOOL
VAR_OUTPUT o : DINT; END_VAR
o := 3;
END_FUNCTION
FUNCTION Bump : BOOL
VAR_IN_OUT v : DINT; END_VAR
v := v + 4;
END_FUNCTION
CONFIGURATION Cfg
VAR_GLOBAL s : ST; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL s : ST; END_VAR
VAR lr : REFERENCE TO ST; f : FBT; ok : BOOL; END_VAR
lr REF= s;
f(q => lr.a);
ok := Fn(o => lr.b);
ok := Bump(lr.c);
END_PROGRAM`;
      const main = `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g;
int main() {
    g.IA.run();
    auto s = strucpp::S.read();
    std::printf("%d %d %d\\n", (int)s.A.get(), (int)s.B.get(), (int)s.C.get());
    return 0;
}
`;
      const r = compile(source);
      expect(r.cppCode).toMatch(
        /strucpp::iec_ref_lock\(LR, "lr", [^\n]*\(\*__glk\)\.A = F\.Q; \}\);/,
      );
      expect(r.cppCode).toContain('FN(strucpp::iec_ref(LR, "lr"');
      for (const threaded of [true, false]) {
        expect(build(threaded, false, source, main).trim()).toBe("2 3 4");
      }
    }, 300000);
  });
});
